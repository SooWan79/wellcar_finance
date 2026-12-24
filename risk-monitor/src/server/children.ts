// 작업 프로세스를 띄우고 일을 나눠 준다
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { ApiError } from '../core/context.ts';
import { GuardError } from '../core/ask/sqlguard.ts';
import type { ExecuteOptions } from '../core/ask/execute.ts';
import type { ResultSet } from '../core/types.ts';
import type { RunEvent, RunSummary } from '../core/api/contract.ts';
import type { DetectJob, QueryJob } from './child.ts';

type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string } | { id: number; event: RunEvent } | { ready: true };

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

/** 탐지 실행기. 한 번에 하나씩 차례로 돌린다 */
export class DetectRunner {
  private child: ChildProcess | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private files: { mart: string; sys: string };
  constructor(files: { mart: string; sys: string }) { this.files = files; }

  run(job: Omit<DetectJob, 'id'>, onEvent?: (e: RunEvent) => void): Promise<RunSummary> {
    const next = this.chain.then(() => this.once(job, onEvent));
    this.chain = next.catch(() => {});
    return next;
  }
  private once(job: Omit<DetectJob, 'id'>, onEvent?: (e: RunEvent) => void): Promise<RunSummary> {
    if (!this.child?.connected) {
      const p = launch(['detect', this.files.mart, this.files.sys], 1536);
      p.on('exit', () => { if (this.child === p) this.child = null; });
      this.child = p;
    }
    const p = this.child;
    this.seq += 1;
    const id = this.seq;
    return new Promise((ok, no) => {
      const off = () => { p.off('message', onMessage); p.off('exit', onExit); };
      const onExit = () => { off(); no(new ApiError(500, '탐지 작업이 도중에 멈췄습니다. 다시 실행해 주세요.', 'detect')); };
      const onMessage = (m: Reply) => {
        if (!('id' in m) || m.id !== id) return;
        if ('event' in m) { onEvent?.(m.event); return; }
        off();
        if (m.ok) ok(m.result as RunSummary); else no(new ApiError(500, m.message, 'detect'));
      };
      p.on('message', onMessage);
      p.on('exit', onExit);
      p.send({ id, ...job } satisfies DetectJob);
    });
  }
  close(): void { this.child?.kill(); this.child = null; }
}
