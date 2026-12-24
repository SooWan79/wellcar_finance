// 가상 그룹 전체(자료 7만여 건, 탐지, 석 달치 처리 이력)를 채운 앱. 만드는 데 5초쯤 걸려 한 번 만든 것을 임시 폴더에 두고 나눠 쓴다.
// 앱마다 복사본을 열므로 시험끼리 서로 영향을 주지 않는다. 데모를 만드는 코드가 바뀌면 새로 만든다.
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openNodeDb } from '../../src/core/db/node.ts';
import type { Db } from '../../src/core/db/types.ts';
import { bootDemo } from '../../src/core/demo/boot.ts';
import { callable } from './app.ts';
import type { AppOptions, TestApp } from './app.ts';
import { TODAY } from './fixture.ts';

const BOOT = join(import.meta.dirname, '../../src/core/demo/boot.ts');
const NAMES = ['mart.db', 'system.db'] as const;
const CLOCK = '10:20:00';

/** boot.ts가 불러오는 파일들의 내용으로 이름을 짓는다. 상관없는 파일을 고쳤을 때는 다시 만들지 않는다 */
function sourceHash(today: string): string {
  const seen = new Map<string, string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    const text = readFileSync(file, 'utf8');
    seen.set(file, text);
    for (const m of text.matchAll(/^(?:import|export)(?! type)[^;]*? from '(\.[^']+)'/gm)) walk(join(dirname(file), m[1]));
  };
  walk(BOOT);
  const h = createHash('sha256').update(today);
  for (const [f, text] of [...seen].sort(([x], [y]) => (x < y ? -1 : 1))) h.update(f).update(text);
  return h.digest('hex').slice(0, 16);
}

/** 한 시간 넘은 것은 지운다. 코드를 고칠 때마다 20MB씩 쌓인다 */
function sweep(root: string, keep: string): void {
  for (const n of readdirSync(root)) {
    const dir = join(root, n);
    try { if (dir !== keep && Date.now() - statSync(dir).mtimeMs > 3_600_000) rmSync(dir, { recursive: true, force: true }); } catch { /* 다른 시험이 먼저 지웠다 */ }
  }
}

async function snapshot(today: string): Promise<string> {
  const root = join(tmpdir(), 'rm-demo');
  mkdirSync(root, { recursive: true });
  const dir = join(root, sourceHash(today));
  if (existsSync(dir)) return dir;
  sweep(root, dir);
  const work = mkdtempSync(join(root, 'work-'));
  const [mart, sys] = NAMES.map((n) => openNodeDb(join(work, n)));
  let n = 0;
  await bootDemo({ mart, sys, today, now: () => `${today} ${CLOCK}`, newId: (p) => { n += 1; return `${p}-${String(n).padStart(5, '0')}`; }, seal: (s) => `sealed:${btoa(encodeURIComponent(s))}`, hash: async (s) => `h:${s}`, password: 'demo-pass-1' });
  // 한 파일로 모아야 복사할 수 있다
  for (const db of [mart, sys]) { db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;'); db.close(); }
  // 다른 시험이 먼저 만들었으면 그것을 쓴다
  try { renameSync(work, dir); } catch { rmSync(work, { recursive: true, force: true }); }
  return dir;
}

export interface DemoApp extends Pick<TestApp, 'ctx' | 'call' | 'lines'> { mart: Db; sys: Db; close(): void }

/** 사용자는 admin, risk, kr10(전자와 그 아래, 리스크 관리자), kr20~kr60(각 계열사), vn11(베트남), audit(조회 전용), null(로그인 안 함) */
export async function demoApp(o: AppOptions & { today?: string } = {}): Promise<DemoApp> {
  const today = o.today ?? TODAY;
  const from = await snapshot(today);
  const dir = mkdtempSync(join(tmpdir(), 'rm-app-'));
  for (const n of NAMES) copyFileSync(join(from, n), join(dir, n));
  const [mart, sys] = NAMES.map((n) => openNodeDb(join(dir, n)));
  const env = { mart, sys, now: () => `${today} ${CLOCK}`, today: () => today, newId: (p: string) => `${p}-${randomUUID().slice(0, 8)}` };
  const close = (): void => { try { mart.close(); sys.close(); } catch { /* 이미 닫았다 */ } rmSync(dir, { recursive: true, force: true }); };
  process.once('exit', close);
  return { mart, sys, ...callable(env, { demoData: true, ...o }), close };
}
