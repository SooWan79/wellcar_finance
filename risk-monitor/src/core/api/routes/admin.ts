// 관리 화면과 알림함의 경로
import { z } from 'zod';
import { allow, audit, intQuery, readBody, router } from '../kit.ts';
import { can } from '../../auth/permissions.ts';
import { ROLE_LABEL } from '../../types.ts';
import type { Role } from '../../types.ts';
import * as S from '../../services/admin.ts';
import { listNotices, markRead } from '../../services/notifications.ts';

export const admin = router();

const word = z.string().max(200, '200자 안으로 적어 주세요.');
const password = z.string().max(500, '비밀번호가 너무 깁니다.');
const user = z.object({ login: word, name: word, title: word.nullish(), role: z.enum(Object.keys(ROLE_LABEL) as [Role, ...Role[]], '역할을 목록에서 골라 주세요.'), scope: z.array(z.string().max(20)).max(1000) });
const settings = z.object({
  groupName: word, alertWindowDays: z.number(), detectAt: word.nullable(), notifySeverity: z.number(), webhookUrl: z.string().max(1000, '웹훅 주소가 너무 깁니다.').nullable(),
  llm: z.object({ enabled: z.boolean(), sendRows: z.boolean() }).partial(), maskPii: z.boolean(),
}).partial() as unknown as z.ZodType<S.SettingsInput>;

admin.get('/users', allow('user.manage'), (c) => c.json(S.userRows(c.get('ctx'))));

admin.post('/users', allow('user.manage'), async (c) => {
  const row = await S.createUser(c.get('ctx'), await readBody(c, user.extend({ password })));
  audit(c, '사용자 추가', row.name, { 아이디: row.login, 역할: ROLE_LABEL[row.role], '볼 수 있는 법인': row.scope_label });
  return c.json(row);
});

admin.put('/users/:id', allow('user.manage'), async (c) => {
  const { row, changes } = S.updateUser(c.get('ctx'), c.get('user'), c.req.param('id'), await readBody(c, user.extend({ active: z.boolean() }).partial()));
  if (Object.keys(changes).length) audit(c, '사용자 수정', row.name, { ...changes, ...(changes['아이디'] ? {} : { 아이디: row.login }) });
  return c.json(row);
});

admin.post('/users/:id/password', allow('user.manage'), async (c) => {
  const u = await S.resetPassword(c.get('ctx'), c.req.param('id'), (await readBody(c, z.object({ password }))).password);
  audit(c, '비밀번호 다시 정함', u.name, { 아이디: u.login });
  return c.json({ ok: true, self: u.id === c.get('user').id });
});

admin.get('/settings', (c) => c.json(S.settingsOf(c.get('ctx'), can(c.get('user').role, 'setting.edit'))));

admin.put('/settings', allow('setting.edit'), async (c) => {
  const out = S.saveSettings(c.get('ctx'), await readBody(c, settings));
  if (Object.keys(out.changes).length) audit(c, '설정 변경', null, out.changes);
  return c.json(out.settings);
});

admin.get('/audit', allow('audit.view'), (c) => c.json(S.auditPage(c.get('ctx'), c.get('user'), c.get('tree'), (c.req.query('q') ?? '').trim().slice(0, 100), intQuery(c, 'page', 1, 1, 1_000_000), intQuery(c, 'size', 50, 1, 200))));

admin.get('/notifications', (c) => c.json(listNotices(c.get('ctx'), c.get('user').id)));

admin.post('/notifications/read', async (c) => {
  const { ids } = await readBody(c, z.object({ ids: z.array(z.number().int()).max(1000).nullish() }));
  return c.json({ ok: true, unread: markRead(c.get('ctx'), c.get('user').id, ids ?? null) });
});
