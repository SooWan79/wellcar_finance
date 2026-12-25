// 브라우저 안에서 서버와 같은 API를 돌리는 환경
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { createApp } from '../core/api/app.ts';
import { runUserSql, explainSqlError } from '../core/ask/execute.ts';
import { GuardError } from '../core/ask/sqlguard.ts';
import type { AppContext } from '../core/context.ts';
import { badRequest } from '../core/context.ts';
import { openSqlJsDb } from '../core/db/sqljs.ts';
import { bootDemo } from '../core/demo/boot.ts';
import { runDetection } from '../core/detect/engine.ts';
import { getSetting } from '../core/sys/schema.ts';
import { nowKst, todayKst } from '../core/time.ts';
import type { LlmProvider } from '../core/llm/types.ts';
import { demoAuth } from './auth.ts';
import { browserOcr, fitImage } from './ocr.ts';
import { browserPdf } from './pdf.ts';
import { keep, loadSaved } from './store.ts';

declare const __BUILD__: string;
export type Report = (p: { done: number; total: number; label: string }) => void;

/** 화면이 그려질 틈을 준다. setTimeout과 달리 가려진 탭에서도 느려지지 않는다 */
const pause = (): Promise<void> => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
const changes = (db: { get<T>(sql: string): T | undefined }): number => Number(db.get<{ n: number }>('SELECT total_changes() AS n')?.n ?? 0);

export async function startDemo(llm: () => LlmProvider | null, report: Report): Promise<(path: string, init?: RequestInit) => Promise<Response>> {
  const SQL = await initSqlJs();
  const saved = await loadSaved(__BUILD__);
  const mart = openSqlJsDb(SQL, saved?.mart);
  const sys = openSqlJsDb(SQL, saved?.sys);

  let day = saved ? mart.get<{ value: string }>("SELECT value FROM mart_meta WHERE key = 'today'")?.value ?? todayKst() : todayKst();
  /** 자료를 만든 날에 시계를 맞춘다. 며칠 뒤에 다시 열어도 '오늘' 자료가 있다 */
  const now = (): string => `${day} ${nowKst().slice(11)}`;
  const newId = (p: string): string => `${p}-${crypto.randomUUID().slice(0, 8)}`;
  const seal = (s: string): string => `demo:${encodeURIComponent(s)}`;

  // 자료를 만들고, 탐지하고, 저장하는 일은 한 번에 하나씩만 한다
  let chain: Promise<unknown> = Promise.resolve();
  const alone = <T,>(work: () => Promise<T>): Promise<T> => { const p = chain.then(work); chain = p.catch(() => {}); return p; };

  const boot = async (onProgress?: Report): Promise<void> => {
    day = todayKst();
    await bootDemo({ mart, sys, today: day, now, newId, seal, hash: async () => '', password: '', onProgress, pause });
  };

  const ctx: AppContext = {
    mode: 'demo', demoData: true, mart, sys, now, today: () => day, newId,
    llm: () => (getSetting(sys, 'llm', { enabled: true }).enabled ? llm() : null),
    ocr: browserOcr(), pdf: browserPdf(), fitImage,
    query: async (sql, o) => { await pause(); try { return runUserSql(mart, sql, { ...o, maxCost: 2e7 }); } catch (e) { throw new GuardError(explainSqlError(e)); } },
    detect: (opts) => alone(() => runDetection({ mart, sys, now, today: () => day, newId, pause }, opts)),
    seal, unseal: (s) => decodeURIComponent(s.slice(5)),
    hashPassword: async () => '', verifyPassword: async () => false,
    drivers: { available: () => [], open: async () => { throw badRequest('데모에서는 바깥 DB에 접속하지 않습니다.'); } },
    webhook: async () => {},
    resetDemo: (onProgress) => alone(() => boot(onProgress)),
  };
  if (!saved) await alone(() => boot(report));

  // 바뀐 쪽만 저장한다. 처음 만든 상태도 저장해 두면 다음에는 바로 열린다
  let base = saved ? { mart: changes(mart), sys: changes(sys) } : { mart: -1, sys: -1 };
  let last = saved ? { mart: saved.mart, sys: saved.sys } : null;
  const save = (): Promise<void> => alone(async () => {
    const martNew = !last || changes(mart) !== base.mart;
    const sysNew = !last || changes(sys) !== base.sys;
    if (!martNew && !sysNew) return;
    const next = { mart: martNew || !last ? mart.bytes() : last.mart, sys: sysNew || !last ? sys.bytes() : last.sys };
    // 내보내면 연결이 새로 열려 바뀐 횟수도 처음부터 센다
    base = { mart: changes(mart), sys: changes(sys) };
    if (await keep({ build: __BUILD__, savedAt: Date.now(), ...next })) last = next; else last = { mart: new Uint8Array(), sys: new Uint8Array() };
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number): void => { clearTimeout(timer); timer = setTimeout(() => void save(), ms); };
  if (!saved) later(4000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') later(0); });

  const app = createApp(ctx, demoAuth(ctx));
  return async (path, init) => {
    const r = await app.request(path, init);
    if (init?.method && init.method !== 'GET') later(3000);
    return r;
  };
}
