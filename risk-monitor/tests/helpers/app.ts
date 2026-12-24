// API 시험용 앱. 메모리 DB와 고른 사용자로 요청을 보낸다.
import { createApp } from '../../src/core/api/app.ts';
import { findUser } from '../../src/core/services/users.ts';
import type { AppContext, OcrProvider, PdfProvider } from '../../src/core/context.ts';
import type { ConnectorDrivers } from '../../src/core/connect/types.ts';
import type { LlmProvider } from '../../src/core/llm/types.ts';
import type { Role } from '../../src/core/types.ts';
import { runDetection } from '../../src/core/detect/engine.ts';
import { runUserSql } from '../../src/core/ask/execute.ts';
import { TODAY, fixture } from './fixture.ts';
import type { Fixture } from './fixture.ts';
import type { EngineEnv } from '../../src/core/detect/engine.ts';

export interface TestApp extends Fixture {
  ctx: AppContext;
  /** user는 'admin' | 'risk' | 'kr10'(누리벨전자와 그 아래만) | 'vn11' | 'audit' | null(로그인 안 함) */
  call<T = any>(user: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; json: T; headers: Headers }>;
  /** NDJSON 응답을 줄 단위로 읽는다 */
  lines<T = any>(user: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; events: T[] }>;
}

const USERS: [string, string, Role, string[]][] = [
  ['admin', '관리자', 'admin', ['*']], ['risk', '리스크팀', 'risk', ['*']], ['kr10', '전자 담당', 'entity', ['KR10']], ['vn11', '베트남 담당', 'entity', ['VN11']], ['audit', '감사', 'auditor', ['*']],
];

export interface AppOptions { mode?: 'server' | 'demo'; demoData?: boolean; llm?: LlmProvider | null; ocr?: OcrProvider | null; pdf?: PdfProvider | null; drivers?: ConnectorDrivers }

export function testApp(o: AppOptions & { today?: string } = {}): TestApp {
  const f = fixture(o.today ?? TODAY);
  for (const [id, name, role, scope] of USERS) f.sys.run("INSERT INTO users (id, login, name, role, scope, active, created_at) VALUES (:id, :id, :name, :role, :scope, 1, '2026-01-01')", { id, name, role, scope: JSON.stringify(scope) });
  return { ...f, ...callable(f.env, o) };
}

/** DB 둘과 시계를 받아 요청을 보낼 수 있는 앱을 만든다 */
export function callable(env: EngineEnv, o: AppOptions): Pick<TestApp, 'ctx' | 'call' | 'lines'> {
  const { mart, sys } = env;
  const ctx: AppContext = {
    mode: o.mode ?? 'server', demoData: o.demoData ?? o.mode === 'demo', mart, sys, now: env.now, today: env.today, newId: env.newId,
    llm: () => o.llm ?? null, ocr: o.ocr ?? null, pdf: o.pdf ?? null,
    query: async (sql, q) => runUserSql(mart, sql, q),
    detect: (d) => runDetection(env, d),
    seal: (s) => `sealed:${btoa(encodeURIComponent(s))}`, unseal: (s) => decodeURIComponent(atob(s.slice(7))),
    hashPassword: async (s) => `h:${s}`, verifyPassword: async (s, h) => h === `h:${s}`,
    drivers: o.drivers ?? { available: () => [], open: async () => { throw new Error('드라이버가 없습니다'); } },
    webhook: async () => {},
  };
  const app = createApp(ctx, { current: async (c) => { const id = c.req.header('x-user'); return id ? findUser(sys, id) : null; }, mount: () => {} });
  const send = async (user: string | null, method: string, path: string, body?: unknown): Promise<Response> => app.request(path, {
    method, headers: { 'x-requested-with': 'risk-monitor', 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    ctx,
    async call(user, method, path, body) {
      const r = await send(user, method, path, body);
      const t = await r.text();
      let json: any = null;
      try { json = t ? JSON.parse(t) : null; } catch { json = t; }
      return { status: r.status, json, headers: r.headers };
    },
    async lines(user, method, path, body) {
      const r = await send(user, method, path, body);
      const t = await r.text();
      return { status: r.status, events: t.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
    },
  };
}
