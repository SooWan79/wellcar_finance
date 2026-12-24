// 사용자에게 알림함으로 알린다. link는 화면 주소(#alert-A-10001, #doc-…, #connect-…, #alerts?status=…)만 쓴다.
import type { AppContext } from '../context.ts';
import type { Role, User } from '../types.ts';
import { allowedCodes, entityTree } from '../scope.ts';
import { listUsers } from './users.ts';

export type NoticeKind = '알림' | '배정' | '소명' | '데이터' | '증빙' | '보고서';
export interface NewNotice { kind: NoticeKind; title: string; body?: string | null; link?: string | null }

/** 이 법인을 볼 수 있는 사용자. 조회 전용은 roles에 적었을 때만 */
export function usersFor(ctx: AppContext, entity: string, roles: Role[] = ['admin', 'risk', 'entity']): User[] {
  const tree = entityTree(ctx.mart);
  return listUsers(ctx.sys).filter((u) => u.active && roles.includes(u.role) && allowedCodes(tree, u).includes(entity));
}

export function notifyUsers(ctx: AppContext, userIds: string[], n: NewNotice): void {
  for (const id of new Set(userIds)) ctx.sys.run('INSERT INTO notifications (user_id, at, kind, title, body, link) VALUES (:id, :at, :kind, :title, :body, :link)', { id, at: ctx.now(), kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null });
}
