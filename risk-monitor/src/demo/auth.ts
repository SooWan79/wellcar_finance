// 데모 링크의 로그인. 비밀번호 없이 역할을 골라 들어간다.
import { z } from 'zod';
import type { AuthAdapter } from '../core/api/app.ts';
import { readBody, writeAudit } from '../core/api/kit.ts';
import { badRequest } from '../core/context.ts';
import type { AppContext } from '../core/context.ts';
import { buildSession } from '../core/services/session.ts';
import { findUser, listUsers } from '../core/services/users.ts';

const KEY = 'rm-demo-user';
const LOGGED_OUT = '-';
const Body = z.object({ userId: z.string().max(100) });

export function demoAuth(ctx: AppContext): AuthAdapter {
  let picked: string | null = null;
  try { picked = sessionStorage.getItem(KEY); } catch { /* 저장소를 쓸 수 없으면 이번 화면에서만 기억한다 */ }
  const remember = (id: string): void => { picked = id; try { sessionStorage.setItem(KEY, id); } catch { /* 위와 같음 */ } };
  /** 처음에는 모든 메뉴가 보이는 관리자로 들어간다 */
  const current = () => {
    if (picked === LOGGED_OUT) return null;
    const known = picked ? findUser(ctx.sys, picked) : null;
    return known ?? listUsers(ctx.sys).find((u) => u.active && u.role === 'admin') ?? null;
  };

  return {
    current: async () => current(),
    ip: () => '데모',
    mount(app) {
      app.post('/api/demo/user', async (c) => {
        const { userId } = await readBody(c, Body);
        const user = findUser(ctx.sys, userId);
        if (!user) throw badRequest('고를 수 없는 사용자입니다. 화면을 새로 고쳐 주세요.');
        remember(user.id);
        writeAudit(ctx, user, '데모', '역할 바꿔 보기');
        return c.json(buildSession(ctx, user));
      });
      app.post('/api/logout', (c) => { remember(LOGGED_OUT); return c.json({ ok: true }); });
      app.post('/api/login', () => { throw badRequest('데모에서는 아래에서 역할을 골라 들어갑니다.'); });
      app.post('/api/setup', () => { throw badRequest('데모에서는 설정할 것이 없습니다.'); });
      app.put('/api/me/password', () => { throw badRequest('데모에서는 비밀번호를 쓰지 않습니다.'); });
    },
  };
}
