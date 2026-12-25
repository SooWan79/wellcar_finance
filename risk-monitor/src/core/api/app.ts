// API 조립. 서버와 브라우저 데모가 같은 앱을 쓴다.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppContext } from '../context.ts';
import { ApiError, forbidden } from '../context.ts';
import type { User } from '../types.ts';
import { publicError, treeOf, worthLogging } from './kit.ts';
import type { Env } from './kit.ts';
import { buildSession } from '../services/session.ts';
import { mountRoutes } from './routes/index.ts';

/** 로그인 처리는 환경마다 다르다. 서버는 쿠키, 데모는 고른 사용자 */
export interface AuthAdapter {
  current(c: Context<Env>): Promise<User | null>;
  /** 접속한 주소(감사 기록용) */
  ip?(c: Context<Env>): string;
  /** 로그인·로그아웃 같은 공개 경로를 붙인다 */
  mount(app: Hono<Env>, ctx: AppContext): void;
}

export function createApp(ctx: AppContext, auth: AuthAdapter): Hono<Env> {
  const app = new Hono<Env>();
  app.onError((e, c) => {
    const p = publicError(e);
    if (worthLogging(p)) console.error(e);
    return c.json({ error: { code: p.code, message: p.message } }, p.status as ContentfulStatusCode);
  });
  app.notFound((c) => c.json({ error: { code: 'not_found', message: '없는 주소입니다.' } }, 404));

  app.use('/api/*', async (c, next) => {
    c.set('ctx', ctx);
    c.set('ip', auth.ip?.(c) ?? '');
    // 다른 사이트가 사용자의 쿠키로 요청을 보내지 못하게 한다. 이 헤더는 같은 출처의 화면만 붙일 수 있다
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('x-requested-with') !== 'risk-monitor') throw forbidden('허용되지 않은 요청입니다.');
    await next();
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  app.get('/api/session', async (c) => c.json(buildSession(ctx, await auth.current(c))));
  auth.mount(app, ctx);

  // 여기부터는 로그인해야 한다
  app.use('/api/*', async (c, next) => {
    const user = await auth.current(c);
    if (!user) throw new ApiError(401, '로그인이 필요합니다.', 'unauthorized');
    c.set('user', user);
    c.set('tree', treeOf(ctx));
    await next();
  });
  mountRoutes(app);
  return app;
}
