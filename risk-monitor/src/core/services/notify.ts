// 사용자에게 알림함으로 알린다. link는 화면 주소(#alert-A-10001, #doc-…, #connect-…, #alerts?status=…)만 쓴다.
import type { AppContext } from '../context.ts';
import type { EntityNode } from '../api/contract.ts';
import type { AlertRow, User } from '../types.ts';
import { SEVERITY_LABEL } from '../types.ts';
import { can } from '../auth/permissions.ts';
import { int, won } from '../format.ts';
import { allowedCodes, entityTree } from '../scope.ts';
import { getSetting, setSetting } from '../sys/schema.ts';
import { listUsers } from './users.ts';

export type NoticeKind = '알림' | '배정' | '소명' | '데이터' | '증빙' | '보고서';
export interface NewNotice { kind: NoticeKind; title: string; body?: string | null; link?: string | null }

/** 이 사람이 알림과 리스크를 맡을 수 있는 법인. 쓰지 않는 계정과 조회만 하는 사람은 없다 */
export const takingCodes = (tree: EntityNode[], u: User): string[] => (u.active && can(u.role, 'alert.act') ? allowedCodes(tree, u) : []);

/** 이 법인의 알림을 맡을 수 있는 사용자. 사람이 담당자를 고를 때도, 점검이 담당자를 정할 때도 이 가운데서 고른다 */
export function usersFor(ctx: Pick<AppContext, 'mart' | 'sys'>, entity: string): User[] {
  const tree = entityTree(ctx.mart);
  return listUsers(ctx.sys).filter((u) => takingCodes(tree, u).includes(entity));
}

export function notifyUsers(ctx: Pick<AppContext, 'sys' | 'now'>, userIds: string[], n: NewNotice): void {
  for (const id of new Set(userIds)) ctx.sys.run('INSERT INTO notifications (user_id, at, kind, title, body, link) VALUES (:id, :at, :kind, :title, :body, :link)', { id, at: ctx.now(), kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null });
}

/** 시스템이 저절로 하는 일이 잘못됐을 때 관리자에게 알린다. 백업, 예약 점검, 웹훅이 함께 쓴다 */
export function tellAdmins(ctx: Pick<AppContext, 'sys' | 'now'>, n: Omit<NewNotice, 'kind'>): void {
  notifyUsers(ctx, listUsers(ctx.sys).filter((u) => u.active && u.role === 'admin').map((u) => u.id), { kind: '데이터', ...n });
}

/** 새로 생긴 심각한 알림을 사내 메신저 같은 곳으로 보낸다. 보내지 못하면 하루에 한 번까지 관리자에게 알린다 */
export async function announce(ctx: Pick<AppContext, 'mart' | 'sys' | 'now' | 'today' | 'webhook'>, since: string): Promise<void> {
  const rows = ctx.mart.all<AlertRow & { short_name: string }>("SELECT a.*, e.short_name FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code WHERE a.updated_at >= :since AND a.status = '신규' AND a.severity >= :min ORDER BY a.severity DESC, a.amount_krw DESC", { since, min: getSetting(ctx.sys, 'notifySeverity', 4) });
  if (!rows.length) return;
  const lines = rows.slice(0, 10).map((a) => `[${SEVERITY_LABEL[a.severity]}] ${a.short_name}: ${a.title}${a.amount_krw ? ` (${won(a.amount_krw)})` : ''}`);
  const more = rows.length > 10 ? [`그 밖에 ${rows.length - 10}건이 더 있습니다.`] : [];
  try {
    await ctx.webhook({ text: [`확인이 필요한 알림 ${rows.length}건이 새로 생겼습니다.`, ...lines, ...more].join('\n'), alerts: rows.slice(0, 10).map((a) => ({ id: a.alert_id, entity: a.entity_code, severity: a.severity, title: a.title, amount_krw: a.amount_krw })) });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error('웹훅을 보내지 못했습니다.', why);
    if (getSetting(ctx.sys, 'webhookTold', '') === ctx.today()) return;
    setSetting(ctx.sys, 'webhookTold', ctx.today());
    tellAdmins(ctx, { title: '웹훅으로 보내지 못했습니다', body: `새 알림 ${int(rows.length)}건을 사내 메신저로 보내지 못했습니다. ${why} 관리의 설정에서 받을 주소를 확인해 주세요. 알림은 알림 목록에 그대로 있습니다.`, link: '#admin?tab=settings' });
  }
}
