// 서버 로그인. 무작위 토큰을 쿠키로 주고 DB에는 해시만 남긴다.
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { z } from 'zod';
import type { AuthAdapter } from '../core/api/app.ts';
import { readBody, writeAudit } from '../core/api/kit.ts';
import type { Env } from '../core/api/kit.ts';
import { weakPassword } from '../core/auth/password.ts';
import { ApiError, badRequest } from '../core/context.ts';
import type { AppContext } from '../core/context.ts';
import { buildSession } from '../core/services/session.ts';
import { findUser } from '../core/services/users.ts';
import { setSetting } from '../core/sys/schema.ts';
import { newToken, sha256 } from './crypto.ts';

const COOKIE = 'rm_session';
/** 쓰지 않으면 끊기는 시간과, 계속 써도 다시 로그인해야 하는 기간 */
const IDLE_MS = 12 * 3600_000;
const MAX_MS = 14 * 86_400_000;
const WINDOW_MS = 10 * 60_000;

/** 실패 횟수를 10분 동안 센다. 프로세스 하나를 전제로 메모리에 둔다 */
class Limiter {
  private hits = new Map<string, number[]>();
  private clock: () => number;
  constructor(clock: () => number) { this.clock = clock; }
  private recent(key: string): number[] { return (this.hits.get(key) ?? []).filter((t) => t > this.clock() - WINDOW_MS); }
  blocked(key: string, max: number): boolean { return this.recent(key).length >= max; }
  /** 맞는지 확인하기 전에 먼저 한 번 센다. 그래야 한꺼번에 보낸 요청도 한도를 넘지 못한다. 맞았으면 돌려준 함수를 불러 물린다 */
  take(...keys: string[]): () => void {
    const at = this.clock();
    if (this.hits.size > 10_000) for (const k of [...this.hits.keys()]) if (!this.recent(k).length) this.hits.delete(k);
    for (const k of keys) this.hits.set(k, [...this.recent(k), at]);
    return () => { for (const k of keys) { const xs = this.recent(k); const i = xs.indexOf(at); if (i >= 0) this.hits.set(k, xs.toSpliced(i, 1)); } };
  }
  reset(key: string): void { this.hits.delete(key); }
}

const LoginBody = z.object({ login: z.string().trim().min(1).max(100), password: z.string().min(1).max(500) });
const SetupBody = z.object({ code: z.string().trim().max(50), login: z.string().trim().regex(/^[A-Za-z0-9._@-]{3,50}$/, '아이디는 영문, 숫자, 점, 밑줄, @만 써서 3자 이상으로 정해 주세요.'), name: z.string().trim().min(1, '이름을 적어 주세요.').max(50), password: z.string(), groupName: z.string().trim().max(50).optional() });
const PasswordBody = z.object({ current: z.string().max(500), next: z.string().max(500) });
const DemoUserBody = z.object({ userId: z.string().max(100) });

export function serverAuth(ctx: AppContext, opts: { trustProxy: boolean; setupCode: () => string | null; clock?: () => number }): AuthAdapter {
  const clock = opts.clock ?? Date.now;
  const limiter = new Limiter(clock);
  let dummy: Promise<string> | null = null;
  const sys = ctx.sys;

  const ip = (c: Context<Env>): string => {
    if (opts.trustProxy) { const f = c.req.header('x-forwarded-for')?.split(',')[0].trim(); if (f) return f; }
    try { return getConnInfo(c).remote.address ?? ''; } catch { return ''; }
  };
  const secure = (c: Context<Env>): boolean => (opts.trustProxy && c.req.header('x-forwarded-proto') === 'https') || new URL(c.req.url).protocol === 'https:';
  const start = (c: Context<Env>, userId: string): void => {
    const token = newToken();
    const now = clock();
    sys.run('DELETE FROM sessions WHERE CAST(expires_at AS INTEGER) < :now', { now });
    sys.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip) VALUES (:t, :u, :c, :e, :ip)', { t: sha256(token), u: userId, c: String(now), e: String(now + IDLE_MS), ip: ip(c) });
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: MAX_MS / 1000 });
  };
  const sessionRow = (c: Context<Env>) => {
    const token = getCookie(c, COOKIE);
    return token ? sys.get<{ token_hash: string; user_id: string; created_at: string; expires_at: string }>('SELECT * FROM sessions WHERE token_hash = :t', { t: sha256(token) }) : undefined;
  };

  return {
    ip,
    async current(c) {
      const s = sessionRow(c);
      if (!s) return null;
      const now = clock();
      if (Number(s.expires_at) < now || Number(s.created_at) + MAX_MS < now) { sys.run('DELETE FROM sessions WHERE token_hash = :t', { t: s.token_hash }); return null; }
      // 요청마다 쓰지 않도록 30분에 한 번만 늘린다
      if (Number(s.expires_at) - now < IDLE_MS - 1_800_000) sys.run('UPDATE sessions SET expires_at = :e WHERE token_hash = :t', { e: String(now + IDLE_MS), t: s.token_hash });
      return findUser(sys, s.user_id);
    },
    mount(app) {
      app.post('/api/login', async (c) => {
        const { login, password } = await readBody(c, LoginBody);
        const from = ip(c);
        const keys: [string, number][] = [[`a:${from}|${login.toLowerCase()}`, 5], [`i:${from}`, 30], [`l:${login.toLowerCase()}`, 25]];
        if (keys.some(([k, max]) => limiter.blocked(k, max))) throw new ApiError(429, '로그인에 여러 번 실패했습니다. 10분 뒤에 다시 시도해 주세요.', 'too_many');
        const undo = limiter.take(...keys.map(([k]) => k));
        const row = sys.get<{ id: string; name: string; pass_hash: string | null }>('SELECT id, name, pass_hash FROM users WHERE lower(login) = lower(:login) AND active = 1', { login });
        // 없는 아이디도 같은 시간이 걸리게 해 아이디가 있는지 알 수 없게 한다
        dummy ??= ctx.hashPassword(newToken());
        const ok = await ctx.verifyPassword(password, row?.pass_hash ?? await dummy);
        if (!row?.pass_hash || !ok) {
          writeAudit(ctx, null, from, '로그인 실패', login.slice(0, 100));
          throw new ApiError(401, '아이디나 비밀번호가 맞지 않습니다.', 'login');
        }
        undo();
        limiter.reset(keys[0][0]);
        start(c, row.id);
        sys.run('UPDATE users SET last_login_at = :at WHERE id = :id', { at: ctx.now(), id: row.id });
        writeAudit(ctx, row, from, '로그인');
        return c.json(buildSession(ctx, findUser(sys, row.id)));
      });

      // 가상 자료일 때만 비밀번호 없이 사용자를 골라 들어간다. 실제 자료 서버에는 이 길이 없다
      if (ctx.demoData) {
        app.post('/api/demo/user', async (c) => {
          const { userId } = await readBody(c, DemoUserBody);
          const user = findUser(sys, userId);
          if (!user) throw badRequest('고를 수 없는 사용자입니다. 화면을 새로 고쳐 주세요.');
          const old = sessionRow(c);
          if (old) sys.run('DELETE FROM sessions WHERE token_hash = :t', { t: old.token_hash });
          start(c, user.id);
          writeAudit(ctx, user, ip(c), '역할 바꿔 보기');
          return c.json(buildSession(ctx, user));
        });
      }

      app.post('/api/logout', (c) => {
        const s = sessionRow(c);
        if (s) sys.run('DELETE FROM sessions WHERE token_hash = :t', { t: s.token_hash });
        deleteCookie(c, COOKIE, { path: '/' });
        return c.json({ ok: true });
      });

      app.post('/api/setup', async (c) => {
        const b = await readBody(c, SetupBody);
        const from = ip(c);
        const want = opts.setupCode();
        if (!want || Number(sys.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n)) throw new ApiError(409, '이미 설정을 마쳤습니다. 로그인해 주세요.', 'conflict');
        if (limiter.blocked(`s:${from}`, 5)) throw new ApiError(429, '여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요.', 'too_many');
        if (sha256(b.code.toUpperCase()) !== sha256(want)) { limiter.take(`s:${from}`); throw badRequest('설정 코드가 맞지 않습니다. 서버를 켠 화면에 나온 코드를 확인해 주세요.'); }
        const bad = weakPassword(b.password, b.login);
        if (bad) throw badRequest(bad);
        const id = ctx.newId('user');
        const hash = await ctx.hashPassword(b.password);
        sys.tx(() => {
          if (Number(sys.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n)) throw new ApiError(409, '이미 설정을 마쳤습니다. 로그인해 주세요.', 'conflict');
          sys.run("INSERT INTO users (id, login, name, role, scope, pass_hash, created_at, last_login_at) VALUES (:id, :login, :name, 'admin', '[\"*\"]', :hash, :at, :at)", { id, login: b.login, name: b.name, hash, at: ctx.now() });
          if (b.groupName) setSetting(sys, 'groupName', b.groupName);
        });
        start(c, id);
        writeAudit(ctx, { id, name: b.name }, from, '첫 관리자 등록', b.login);
        return c.json(buildSession(ctx, findUser(sys, id)));
      });

      app.put('/api/me/password', async (c) => {
        const s = sessionRow(c);
        const user = await this.current(c);
        if (!s || !user) throw new ApiError(401, '로그인이 필요합니다.', 'unauthorized');
        const { current, next } = await readBody(c, PasswordBody);
        const key = `p:${user.id}`;
        if (limiter.blocked(key, 5)) throw new ApiError(429, '여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요.', 'too_many');
        const undo = limiter.take(key);
        const row = sys.get<{ pass_hash: string }>('SELECT pass_hash FROM users WHERE id = :id', { id: user.id });
        if (!row || !await ctx.verifyPassword(current, row.pass_hash)) throw badRequest('지금 비밀번호가 맞지 않습니다.');
        undo();
        const bad = weakPassword(next, user.login);
        if (bad) throw badRequest(bad);
        sys.run('UPDATE users SET pass_hash = :h WHERE id = :id', { h: await ctx.hashPassword(next), id: user.id });
        // 다른 기기의 로그인은 모두 끊는다
        sys.run('DELETE FROM sessions WHERE user_id = :u AND token_hash <> :t', { u: user.id, t: s.token_hash });
        writeAudit(ctx, user, ip(c), '비밀번호 변경');
        return c.json({ ok: true });
      });
    },
  };
}
