// 작업 프로세스를 띄우고 일을 나눠 준다
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { ApiError } from '../core/context.ts';
import type { AppContext } from '../core/context.ts';
import { GuardError } from '../core/ask/sqlguard.ts';
import type { ExecuteOptions } from '../core/ask/execute.ts';
import { closeRuns } from '../core/services/detectors.ts';
import type { ResultSet } from '../core/types.ts';
import type { IndicatorPreview, RunEvent, RunSummary } from '../core/api/contract.ts';
import type { DetectJob, PreviewTask, QueryJob } from './child.ts';

type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string; status?: number; code?: string } | { id: number; event: RunEvent } | { ready: true };

const launch = (args: string[], heapMb: number): ChildProcess => fork(join(import.meta.dirname, 'child.ts'), args, {
  execArgv: ['--disable-warning=ExperimentalWarning', `--max-old-space-size=${heapMb}`], serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});

/** 사용자 SQL 실행기. 정한 시간을 넘으면 그 프로세스를 끊고 새로 띄운다 */
export class QueryRunner {
  private idle: ChildProcess[] = [];
  private live = new Set<ChildProcess>();
  private waiting: (() => void)[] = [];
  private seq = 0;
  private closed = false;
  private opts: { mart: string; size: number; timeoutMs: number };
  constructor(opts: { mart: string; size?: number; timeoutMs: number }) {
    this.opts = { mart: opts.mart, size: opts.size ?? 2, timeoutMs: opts.timeoutMs };
    this.spawn();
  }

  private spawn(): void {
    const p = launch(['query', this.opts.mart], 512);
    this.live.add(p);
    this.idle.push(p);
    p.on('exit', () => { this.live.delete(p); this.idle = this.idle.filter((x) => x !== p); });
  }
  private async take(): Promise<ChildProcess> {
    for (;;) {
      if (this.closed) throw new ApiError(503, '서버를 끄는 중입니다.', 'closing');
      const p = this.idle.pop();
      if (p?.connected) return p;
      if (this.live.size < this.opts.size) { this.spawn(); continue; }
      if (this.waiting.length >= 40) throw new ApiError(503, '질문이 많이 밀려 있습니다. 잠시 뒤 다시 해 주세요.', 'busy');
      await new Promise<void>((r) => { this.waiting.push(r); });
    }
  }
  private next(): void { this.waiting.shift()?.(); }

  async run(sql: string, o: ExecuteOptions & { timeoutMs?: number }): Promise<ResultSet> {
    const p = await this.take();
    this.seq += 1;
    const id = this.seq;
    const { timeoutMs, ...opts } = o;
    try {
      return await new Promise<ResultSet>((ok, no) => {
        const stop = (e: Error, kill: boolean) => { clearTimeout(timer); p.off('message', onMessage); p.off('exit', onExit); if (kill) { this.live.delete(p); p.kill('SIGKILL'); } no(e); };
        const timer = setTimeout(() => stop(new GuardError('시간이 너무 오래 걸려 멈췄습니다. 기간이나 법인을 좁혀 주세요.'), true), timeoutMs ?? this.opts.timeoutMs);
        const onExit = () => stop(new GuardError('질문을 처리하다 메모리가 모자라 멈췄습니다. 결과를 더 좁혀 주세요.'), false);
        const onMessage = (m: Reply) => {
          if (!('id' in m) || m.id !== id || !('ok' in m)) return;
          clearTimeout(timer); p.off('message', onMessage); p.off('exit', onExit);
          this.idle.push(p);
          if (m.ok) ok(m.result as ResultSet); else no(new GuardError(m.message));
        };
        p.on('message', onMessage);
        p.on('exit', onExit);
        p.send({ id, sql, opts } satisfies QueryJob);
      });
    } finally { this.next(); }
  }
  close(): void { this.closed = true; for (const p of this.live) p.kill(); while (this.waiting.length) this.next(); }
}

interface JobKind {
  role: 'detect' | 'preview';
  heapMb: number;
  /** 프로세스가 도중에 죽었을 때 알릴 말 */
  died: string;
  /** 이보다 오래 걸리면 끊고 알린다. label은 그때 하던 일 */
  limit: { ms: number; message: (label: string | null) => string };
}

/** 일감을 하나씩 차례로 맡는 프로세스. 도중에 죽으면 다음 일감에서 새로 띄운다 */
class JobRunner<J extends { id: number }, R> {
  private child: ChildProcess | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private closed = false;
  private kind: JobKind;
  private files: { mart: string; sys: string };
  constructor(kind: JobKind, files: { mart: string; sys: string }) { this.kind = kind; this.files = files; }

  run(job: Omit<J, 'id'>, onEvent?: (e: RunEvent) => void): Promise<R> {
    const next = this.chain.then(() => this.once(job, onEvent));
    this.chain = next.catch(() => {});
    return next;
  }
  private once(job: Omit<J, 'id'>, onEvent?: (e: RunEvent) => void): Promise<R> {
    const { role, heapMb, died, limit } = this.kind;
    if (!this.child?.connected) {
      const c = launch([role, this.files.mart, this.files.sys], heapMb);
      c.on('exit', () => { if (this.child === c) this.child = null; });
      this.child = c;
    }
    const p = this.child;
    this.seq += 1;
    const id = this.seq;
    return new Promise((ok, no) => {
      let label: string | null = null;
      const timer = setTimeout(() => { off(); this.child = null; p.kill('SIGKILL'); no(new ApiError(503, limit.message(label), role)); }, limit.ms);
      const off = () => { clearTimeout(timer); p.off('message', onMessage); p.off('exit', onExit); };
      const onExit = () => { off(); no(new ApiError(500, this.closed ? '서버가 꺼져 중단됐습니다.' : died, role)); };
      const onMessage = (m: Reply) => {
        if (!('id' in m) || m.id !== id) return;
        if ('event' in m) { if (m.event.t === 'progress') label = m.event.label; onEvent?.(m.event); return; }
        off();
        // 저장 공간이 차는 것 같은 오류 뒤에는 열어 둔 DB를 믿을 수 없다. 다음 일감은 새 프로세스가 맡는다
        if (!m.ok && (m.status ?? 500) >= 500) { this.child = null; p.kill(); }
        if (m.ok) ok(m.result as R); else no(new ApiError(m.status ?? 500, m.message, m.code ?? role));
      };
      p.on('message', onMessage);
      p.on('exit', onExit);
      p.send({ id, ...job });
    });
  }
  close(): void { this.closed = true; this.child?.kill(); this.child = null; }
}

type Files = { mart: string; sys: string };
/** 탐지 실행기. 끝나지 않는 지표 하나가 그날 점검과 다음 점검까지 붙잡지 않게 시간을 넉넉히 정해 둔다 */
export const detectRunner = (files: Files, ms = 30 * 60_000) => new JobRunner<DetectJob, RunSummary>({
  role: 'detect', heapMb: 1536, died: '점검하던 프로그램이 도중에 멈췄습니다. 다시 실행해 주세요.',
  limit: { ms, message: (label) => `점검이 ${Math.max(1, Math.round(ms / 60_000))}분 안에 끝나지 않아 멈췄습니다.${label ? ` '${label}' 단계에서 멈췄습니다. 직접 만든 지표라면 조건을 줄이거나 지운 뒤 다시 실행해 주세요.` : ' 다시 실행해 주세요.'}` },
}, files);
/** 점검을 맡기고, 프로그램이 죽거나 멈추면 누가 시작했든 '실행중' 기록을 실패로 바꾼다. 저장 공간이 차서 바꾸지 못하면 될 때까지 되풀이한다 */
export async function runDetect(ctx: Pick<AppContext, 'sys' | 'now'>, runner: ReturnType<typeof detectRunner>, job: Omit<DetectJob, 'id'>, onEvent?: (e: RunEvent) => void): Promise<RunSummary> {
  try { return await runner.run(job, onEvent); } catch (e) {
    const at = ctx.now();
    const close = (before: string | null): void => { try { closeRuns(ctx, e instanceof Error ? e.message : String(e), before); } catch { setTimeout(() => { close(at); }, 5000).unref(); } };
    close(null);
    throw e;
  }
}
/** 기준을 바꾸기 전에 세어 보는 계산 */
export const previewRunner = (files: Files, ms = 60_000) => new JobRunner<PreviewTask, IndicatorPreview>({
  role: 'preview', heapMb: 1024, died: '미리 계산하다 멈췄습니다. 다시 시도해 주세요.', limit: { ms, message: () => '자료가 많아 미리 계산하지 못했습니다. 저장한 뒤 점검을 돌리면 결과를 볼 수 있습니다.' },
}, files);
