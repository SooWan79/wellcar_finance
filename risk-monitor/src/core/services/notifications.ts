// 알림함. 쌓는 일은 notify.ts가, 꺼내고 읽음으로 바꾸는 일은 여기서 한다. 모든 함수는 자기 것만 다룬다.
import type { AppContext } from '../context.ts';
import type { Notice } from '../api/contract.ts';
import { allowedCodes, entityTree } from '../scope.ts';
import { listUsers } from './users.ts';

const SHOWN = 50;

export const listNotices = (ctx: AppContext, userId: string): Notice[] =>
  ctx.sys.all<Omit<Notice, 'read'> & { read_at: string | null }>('SELECT id, at, kind, title, body, link, read_at FROM notifications WHERE user_id = :u ORDER BY at DESC, id DESC LIMIT :n', { u: userId, n: SHOWN })
    .map(({ read_at, ...n }) => ({ ...n, read: read_at != null }));

/** ids가 null이면 모두 읽음으로 바꾼다. 남은 안 읽은 수를 돌려준다 */
export function markRead(ctx: AppContext, userId: string, ids: number[] | null): number {
  ctx.sys.run(`UPDATE notifications SET read_at = :at WHERE user_id = :u AND read_at IS NULL${ids ? ' AND id IN (SELECT value FROM json_each(:ids))' : ''}`, { at: ctx.now(), u: userId, ids: JSON.stringify(ids) });
  return Number(ctx.sys.get<{ n: number }>('SELECT count(*) AS n FROM notifications WHERE user_id = :u AND read_at IS NULL', { u: userId })?.n ?? 0);
}

/** 볼 수 있는 법인이 줄어든 사람의 알림함에서, 이제 볼 수 없는 건을 가리키는 소식을 지운다 */
export function dropHidden(ctx: AppContext, userIds: string[]): void {
  const tree = entityTree(ctx.mart);
  const sources: [string, (id: string) => { e: string | null } | undefined][] = [
    ['#alert-', (id) => ctx.mart.get('SELECT entity_code AS e FROM risk_alerts WHERE alert_id = :id', { id })],
    ['#doc-', (id) => ctx.sys.get('SELECT entity_code AS e FROM docs WHERE id = :id', { id })],
    ['#connect-', (id) => ctx.sys.get('SELECT entity_code AS e FROM connectors WHERE id = :id', { id })],
  ];
  // 멈춘 사람도 나중에 다시 쓰게 되면 같은 알림함을 보므로 함께 정리한다
  for (const user of listUsers(ctx.sys).filter((u) => userIds.includes(u.id))) {
    const mine = new Set(allowedCodes(tree, user));
    if (mine.size === tree.length) continue;
    for (const n of ctx.sys.all<{ id: number; link: string }>("SELECT id, link FROM notifications WHERE user_id = :u AND link LIKE '#%-%'", { u: user.id })) {
      const from = sources.find(([prefix]) => n.link.startsWith(prefix));
      const code = from?.[1](n.link.slice(from[0].length))?.e;
      if (code && !mine.has(code)) ctx.sys.run('DELETE FROM notifications WHERE id = :id', { id: n.id });
    }
  }
}
