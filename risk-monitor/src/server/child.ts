// 본체와 떨어져 도는 작업 프로세스. 'query'는 사용자 SQL을 읽기 전용으로, 'detect'는 탐지를, 'preview'는 기준을 바꾸기 전의 계산을 맡는다.
// 스레드가 아니라 프로세스인 까닭: SQLite가 한 문장을 도는 중에는 스레드를 끊을 수 없지만 프로세스는 바로 끊을 수 있다.
import { randomUUID } from 'node:crypto';
import { openNodeDb } from '../core/db/node.ts';
import { explainSqlError, runUserSql } from '../core/ask/execute.ts';
import type { ExecuteOptions } from '../core/ask/execute.ts';
import { runDetection } from '../core/detect/engine.ts';
import type { AppContext, DetectOptions } from '../core/context.ts';
import { publicError } from '../core/api/kit.ts';
import { runPreview } from '../core/services/preview.ts';
import type { PreviewJob } from '../core/services/preview.ts';
import { makeClock } from './clock.ts';

export type QueryJob = { id: number; sql: string; opts: ExecuteOptions };
export type DetectJob = { id: number; opts: Omit<DetectOptions, 'onEvent'>; frozenDay: string | null };
export type PreviewTask = { id: number; job: PreviewJob; frozenDay: string | null };

const [role, martFile, sysFile] = process.argv.slice(2);
const send = (m: unknown): void => { process.send?.(m); };
// 본체가 사라지면 함께 끝낸다
process.on('disconnect', () => process.exit(0));

if (role === 'query') {
  const mart = openNodeDb(martFile, { readOnly: true });
  // 큰 정렬이나 묶기로 메모리를 다 쓰지 못하게 한다
  mart.exec('PRAGMA query_only = 1; PRAGMA temp_store = FILE; PRAGMA hard_heap_limit = 536870912;');
  process.on('message', (m: QueryJob) => {
    try { send({ id: m.id, ok: true, result: runUserSql(mart, m.sql, m.opts) }); } catch (e) { send({ id: m.id, ok: false, message: explainSqlError(e) }); }
  });
} else if (role === 'preview') {
  const mart = openNodeDb(martFile, { readOnly: true });
  const sys = openNodeDb(sysFile);
  process.on('message', (m: PreviewTask) => {
    // 이 계산에 쓰는 것만 채운다
    const ctx = { mart, sys, ...makeClock(m.frozenDay), query: (sql: string, o: ExecuteOptions) => Promise.resolve().then(() => runUserSql(mart, sql, o)) } as unknown as AppContext;
    runPreview(ctx, m.job).then((result) => send({ id: m.id, ok: true, result }), (e: unknown) => {
      const p = publicError(e);
      if (p.code === 'internal') console.error(e);
      send({ id: m.id, ok: false, ...p });
    });
  });
} else {
  const mart = openNodeDb(martFile);
  const sys = openNodeDb(sysFile);
  process.on('message', (m: DetectJob) => {
    const clock = makeClock(m.frozenDay);
    const env = { mart, sys, now: clock.now, today: clock.today, newId: (p: string) => `${p}-${randomUUID().slice(0, 8)}` };
    runDetection(env, { ...m.opts, onEvent: (event) => send({ id: m.id, event }) }).then(
      (summary) => send({ id: m.id, ok: true, result: summary }),
      (e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        console.error(e);
        sys.run("UPDATE detect_runs SET status = '실패', finished_at = :at, error = :error WHERE status = '실행중'", { at: clock.now(), error: message });
        send({ id: m.id, ok: false, message: `탐지를 끝내지 못했습니다. (${message})` });
      },
    );
  });
}
send({ ready: true });
