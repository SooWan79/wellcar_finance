// 리스크 알림 화면의 경로
import { z } from 'zod';
import { allow, assertEntity, audit, intQuery, listQuery, ndjson, readBody, router, scopeCodes } from '../kit.ts';
import type { Ctx } from '../kit.ts';
import type { ExplainEvent } from '../contract.ts';
import { ALERT_STATUSES } from '../../types.ts';
import type { AlertStatus, ProcessCode, Severity } from '../../types.ts';
import { alertDetail, checkDate, findAlert, listAlerts } from '../../services/alerts.ts';
import type { AlertOrder } from '../../services/alert-items.ts';
import * as Act from '../../services/alerts-act.ts';
import { explainAlert } from '../../services/explain.ts';

export const alerts = router();

const PROCESSES = ['P2P', 'O2C', 'R2R', 'INV', 'TRY', 'HRM', 'CRD', 'ITG', 'CTR', 'CMP', 'EHS', 'SUB'] as const satisfies readonly ProcessCode[];
const status = z.enum(ALERT_STATUSES as [AlertStatus, ...AlertStatus[]], '처리 상태를 확인해 주세요.');
const verdict = z.enum(['정탐', '오탐', '예외승인'], '정탐, 오탐, 예외승인 가운데 하나를 골라 주세요.').nullish();
const optional = (max: number) => z.string().trim().max(max, `${max.toLocaleString('ko-KR')}자 안으로 적어 주세요.`).nullish().transform((v) => v || null);
const required = (label: string, max: number) => z.string({ error: `${label} 적어 주세요.` }).trim().min(1, `${label} 적어 주세요.`).max(max, `${label} ${max.toLocaleString('ko-KR')}자 안으로 적어 주세요.`);
const id = z.string().min(1).max(100);

const change = z.object({ status, verdict, note: optional(2000), due_date: optional(10), from: status.optional() });
const comment = z.object({ note: required('내용을', 4000), kind: z.enum(['의견', '소명']).default('의견'), relay: z.object({ from: optional(60) }).nullish() });
const bulk = z.object({ ids: z.array(id).min(1, '알림을 하나 이상 골라 주세요.').max(Act.BULK_MAX, `한 번에 ${Act.BULK_MAX}건까지 처리할 수 있습니다.`), status: status.optional(), verdict, note: optional(2000), assignee_id: id.nullable().optional() });
const created = z.object({
  entity_code: id, process: z.enum(PROCESSES, '업무 프로세스를 골라 주세요.'), severity: z.number().int().min(1).max(4).transform((n) => n as Severity),
  title: required('제목을', 200), summary: required('설명을', 2000), amount_krw: z.number().min(0, '금액은 0 이상이어야 합니다.').max(1e15, '금액이 너무 큽니다.').nullish(), party: optional(200), ref_type: optional(60), ref_id: optional(200),
});

const idOf = (c: Ctx): string => c.req.param('id') ?? '';
const detail = (c: Ctx, alertId: string) => c.json(alertDetail(c.get('ctx'), c.get('tree'), c.get('user'), alertId));
const who = (c: Ctx) => [c.get('ctx'), c.get('tree'), c.get('user')] as const;

alerts.get('/', (c) => {
  const text = (k: string) => c.req.query(k)?.trim().slice(0, 200) || undefined;
  const date = (k: string) => { const v = text(k); return v ? checkDate(v, '기간은') : undefined; };
  const sort = text('sort');
  return c.json(listAlerts(...who(c), scopeCodes(c), {
    process: listQuery(c, 'process'), severity: listQuery(c, 'severity').map(Number), source: listQuery(c, 'source'), status: listQuery(c, 'status'), indicator: listQuery(c, 'indicator'), entity: listQuery(c, 'entity'),
    q: text('q'), from: date('from'), to: date('to'), assignee: text('assignee'), party: text('party'), ids: listQuery(c, 'ids'), related: text('related'),
  }, intQuery(c, 'page', 1, 1, 1_000_000), intQuery(c, 'size', 50, 1, 200), sort === 'recent' || sort === 'amount' ? sort : 'priority' satisfies AlertOrder));
});

alerts.post('/', allow('alert.act'), async (c) => {
  const b = await readBody(c, created as z.ZodType<Act.ManualAlert>);
  assertEntity(c, b.entity_code);
  const made = Act.registerAlert(c.get('ctx'), c.get('user'), b);
  audit(c, '알림 직접 등록', made, { 법인: b.entity_code, 제목: b.title });
  return detail(c, made);
});

alerts.post('/bulk', allow('alert.act'), async (c) => {
  const b = await readBody(c, bulk as z.ZodType<Act.BulkChange>);
  const { ids, skipped } = Act.changeMany(...who(c), b);
  if (ids.length) audit(c, '알림 일괄 처리', `${ids.length}건`, { ...(b.status ? { 상태: b.status } : {}), ...(b.verdict ? { 결과: b.verdict } : {}), ...(b.assignee_id !== undefined ? { 담당자: b.assignee_id ?? '없음' } : {}), 알림: ids, 건너뜀: skipped });
  return c.json({ updated: ids.length, skipped });
});

alerts.get('/:id', (c) => detail(c, idOf(c)));

alerts.post('/:id/status', allow('alert.act'), async (c) => {
  findAlert(...who(c), idOf(c));
  const { from, ...b } = await readBody(c, change as z.ZodType<Act.StatusChange & { from?: AlertStatus }>);
  Act.changeStatus(...who(c), idOf(c), b, from);
  audit(c, '알림 처리', idOf(c), { 상태: b.status, ...(b.verdict ? { 결과: b.verdict } : {}) });
  return detail(c, idOf(c));
});

alerts.post('/:id/comment', allow('alert.act'), async (c) => {
  findAlert(...who(c), idOf(c));
  const b = await readBody(c, comment as z.ZodType<Act.NewComment>);
  const moved = Act.addComment(...who(c), idOf(c), b);
  const relay = b.kind === '소명' ? b.relay : null;
  audit(c, relay ? '받은 소명 등록' : b.kind === '소명' ? '소명 등록' : '의견 등록', idOf(c), moved || relay ? { ...(moved ? { 상태: '소명완료' } : {}), ...(relay ? { '답한 사람': relay.from } : {}) } : null);
  return detail(c, idOf(c));
});

alerts.post('/:id/assign', allow('alert.act'), async (c) => {
  findAlert(...who(c), idOf(c));
  const { userId } = await readBody(c, z.object({ userId: id.nullable() }));
  if (Act.assignAlert(...who(c), idOf(c), userId)) audit(c, '알림 배정', idOf(c), { 담당자: userId ?? '없음' });
  return detail(c, idOf(c));
});

// 글로 풀어 주기만 하고 아무것도 바꾸지 않으므로 조회 전용 사용자도 쓸 수 있다
alerts.post('/:id/explain', (c) => {
  findAlert(...who(c), idOf(c));
  return ndjson<ExplainEvent>(c, (send, signal) => explainAlert(...who(c), idOf(c), send, signal));
});
