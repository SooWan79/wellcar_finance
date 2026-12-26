// 데이터 연결 화면의 경로
import { z } from 'zod';
import { allow, assertEntity, audit, myCodes, ndjson, readBody, router, scopeCodes } from '../kit.ts';
import type { Ctx } from '../kit.ts';
import type { ConnectorView, SyncEvent } from '../contract.ts';
import { can } from '../../auth/permissions.ts';
import { badRequest, notFound } from '../../context.ts';
import { CONNECTOR_KINDS } from '../../connect/kinds.ts';
import { TRANSFORM_LABEL } from '../../connect/transform.ts';
import { SOURCE_TABLES } from '../../dict/tables.ts';
import type { ConnectorKind, TableMapping, TransformName } from '../../connect/types.ts';
import * as S from '../../services/connectors.ts';

export const connectors = router();

const kind = z.enum(CONNECTOR_KINDS.map((k) => k.kind) as [ConnectorKind, ...ConnectorKind[]]);
const config = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]).optional());
const secret = z.string().max(5000).nullish();
const body = z.object({ entity_code: z.string(), name: z.string(), kind, config, secret, schedule: z.string().nullish() });

const names = z.string().max(300);
const filter = z.array(z.object({ column: names, values: z.array(z.string().max(300)).max(200), skip: z.array(z.string().max(300)).max(500).optional() })).max(20).optional();
const mapping: z.ZodType<TableMapping> = z.object({
  target: names, source: names, more: z.array(names).max(50).optional(), mode: z.enum(['replace', 'append']), watermarkColumn: names.optional(), enabled: z.boolean(), origin: z.string().max(50).optional(), filter, whole: z.boolean().optional(),
  lookups: z.array(z.object({ source: names, more: z.array(names).max(50).optional(), as: names.optional(), on: z.record(names, names), sum: z.array(names).optional(), filter, required: z.boolean().optional() })).max(10).optional(),
  pair: z.object({ entry: z.array(names).min(1).max(4), debit: names, credit: names, side: z.object({ column: names, debit: names, credit: names }).optional(), down: z.boolean().optional() }).optional(), once: z.boolean().optional(),
  columns: z.record(names, z.object({
    from: z.array(names).max(10).optional(), value: z.union([z.string().max(500), z.number()]).nullish(), transform: z.enum(Object.keys(TRANSFORM_LABEL) as [TransformName, ...TransformName[]]).optional(),
    codes: z.record(z.string().max(300), z.string().max(300)).optional(), confidence: z.number().optional(), factor: z.number().positive().max(1e12).optional(), prefix: z.string().max(20).optional(), order: z.enum(['ymd', 'mdy', 'dmy']).optional(), clock: z.enum(['hms', 'hm']).optional(), dots: z.enum(['group', 'decimal']).optional(),
  })),
});

/** 볼 수 없는 법인의 연결은 없는 것처럼 답한다 */
function mine(c: Ctx, id: string): S.ConnectorRow {
  const r = S.findConnector(c.get('ctx'), id);
  if (!myCodes(c).includes(r.entity_code)) throw notFound('찾는 연결이 없습니다.');
  return r;
}
const target = (c: Ctx): S.ConnectorRow => mine(c, c.req.param('id') ?? '');
const show = (c: Ctx, r: S.ConnectorRow) => c.json(S.viewOf(c.get('ctx'), r, c.get('tree')));
/** 접속 설정은 수집을 맡은 사람에게만 보낸다. 나머지는 상태만 알면 된다 */
const visible = (c: Ctx, v: ConnectorView): ConnectorView => (can(c.get('user').role, 'connector.sync') ? v : { ...v, config: {}, endpoint: '' });
/** 작업 기록에 남길 값. 비밀번호는 바꿨는지만 적는다 */
const trace = (r: S.ConnectorRow, changed: boolean) => ({ 연결: r.id, 법인: r.entity_code, 종류: r.kind, 비밀번호: changed ? '바꿈' : '그대로', 예약: r.schedule });

connectors.get('/', (c) => c.json({ items: S.listConnectors(c.get('ctx'), scopeCodes(c), c.get('tree')).map((v) => visible(c, v)), kinds: CONNECTOR_KINDS }));

connectors.post('/', allow('connector.edit'), async (c) => {
  const b = await readBody(c, body);
  assertEntity(c, b.entity_code);
  if (b.kind === 'file') throw badRequest('파일 연결은 파일을 올리면 만들어집니다.');
  const r = S.createConnector(c.get('ctx'), b, c.get('user'));
  audit(c, '연결 추가', r.name, trace(r, !!b.secret));
  return show(c, r);
});

connectors.post('/test', allow('connector.edit'), async (c) => {
  const b = await readBody(c, z.object({ id: z.string().nullish(), entity_code: z.string().optional(), kind, config, secret }));
  if (b.entity_code) assertEntity(c, b.entity_code);
  const r = await S.testConnection(c.get('ctx'), b, b.id ? mine(c, b.id) : null);
  audit(c, '연결 시험', b.id ?? b.kind, { 결과: r.ok ? '성공' : '실패', 주소: String(b.config.host ?? b.config.url ?? '').slice(0, 200).replace(/\/\/[^/@]*@/, '//') });
  return c.json(r);
});

connectors.post('/upload', allow('connector.edit'), async (c) => {
  const b = await readBody(c, z.object({ entity_code: z.string(), name: z.string(), files: z.array(z.object({ name: z.string(), data: z.string() })) }));
  assertEntity(c, b.entity_code);
  const r = await S.uploadFiles(c.get('ctx'), b, c.get('user'));
  audit(c, '파일 올리기', r.row.name, { 연결: r.row.id, 법인: r.row.entity_code, 파일: b.files.map((f) => f.name.slice(0, 200)) });
  return c.json({ ...S.viewOf(c.get('ctx'), r.row, c.get('tree')), fresh: r.fresh, hidden: r.hidden });
});

/** 파일 이름은 주소와 같이 수집을 맡은 사람만 본다 */
const detail = (c: Ctx, r: S.ConnectorRow) => { const { files, ...d } = S.detailOf(c.get('ctx'), r, c.get('tree')); return c.json({ ...d, connector: visible(c, d.connector), ...(files && can(c.get('user').role, 'connector.sync') ? { files } : {}) }); };
connectors.get('/:id', (c) => detail(c, target(c)));

connectors.delete('/:id/files', allow('connector.edit'), (c) => {
  const r = target(c);
  const name = c.req.query('name') ?? '';
  S.dropFile(c.get('ctx'), r, name);
  audit(c, '올린 파일 지우기', r.name, { 연결: r.id, 파일: name.slice(0, 200) });
  return detail(c, S.findConnector(c.get('ctx'), r.id));
});

connectors.put('/:id', allow('connector.edit'), async (c) => {
  const old = target(c);
  const b = await readBody(c, body.partial({ entity_code: true, kind: true }));
  const r = S.updateConnector(c.get('ctx'), old, { ...b, entity_code: b.entity_code ?? old.entity_code, kind: b.kind ?? old.kind });
  audit(c, '연결 수정', r.name, trace(r, !!b.secret));
  return show(c, r);
});

connectors.delete('/:id', allow('connector.edit'), (c) => {
  const r = target(c);
  S.removeConnector(c.get('ctx'), r);
  audit(c, '연결 삭제', r.name, { 연결: r.id, 법인: r.entity_code });
  return c.json({ ok: true });
});

// 원천의 값 표본에는 계좌번호 같은 것이 있어 개인정보를 볼 수 있는 사람에게만 보낸다
connectors.get('/:id/tables', allow('connector.sync'), async (c) => c.json(await S.sourceTables(c.get('ctx'), target(c))));
connectors.get('/:id/columns', allow('connector.sync'), async (c) => {
  const cols = await S.sourceColumns(c.get('ctx'), target(c), c.req.query('table') ?? '');
  return c.json(can(c.get('user').role, 'pii') ? cols : cols.map(({ sample: _, ...x }) => x));
});

connectors.post('/:id/automap', allow('connector.edit'), async (c) => {
  const r = target(c);
  const b = await readBody(c, z.object({ tables: z.array(z.string()).max(1000).optional(), target: z.enum(SOURCE_TABLES.map((t) => t.name) as [string, ...string[]]).optional() }));
  return c.json(await S.suggestMappings(c.get('ctx'), r, b.tables, b.target));
});

connectors.put('/:id/mappings', allow('connector.edit'), async (c) => {
  const r = target(c);
  const b = await readBody(c, z.object({ mappings: z.array(mapping).max(100) }));
  S.saveMappings(c.get('ctx'), r, b.mappings);
  audit(c, '맞춘 표 저장', r.name, { 연결: r.id, 표: b.mappings.filter((m) => m.enabled).map((m) => m.target) });
  return detail(c, r);
});

connectors.post('/:id/unused', allow('connector.edit'), async (c) => {
  const r = target(c);
  const b = await readBody(c, z.object({ sheets: z.array(names).min(1).max(500), off: z.boolean() }));
  S.setUnused(c.get('ctx'), r, b.sheets, b.off);
  audit(c, b.off ? '시트 쓰지 않기' : '시트 다시 보기', r.name, { 연결: r.id, 시트: b.sheets.slice(0, 20) });
  return c.json({ ok: true });
});

connectors.post('/:id/review', allow('connector.sync'), async (c) => {
  const r = target(c);
  const b = await readBody(c, z.object({ mappings: z.array(mapping).max(100), company: z.string().trim().max(100).optional() }));
  return c.json(await S.reviewMappings(c.get('ctx'), r, b.mappings, can(c.get('user').role, 'pii'), b.company));
});

connectors.post('/:id/preview', allow('connector.sync'), async (c) => {
  const r = target(c);
  const b = await readBody(c, z.object({ mapping }));
  return c.json(await S.preview(c.get('ctx'), r, b.mapping, can(c.get('user').role, 'pii')));
});

connectors.post('/:id/sync', allow('connector.sync'), async (c) => {
  const r = target(c);
  const b = await readBody(c, z.object({ allowDrop: z.boolean().optional(), full: z.boolean().optional() }));
  // 화면을 닫아도 수집은 끝까지 한다
  return ndjson<SyncEvent>(c, async (send) => { await S.syncConnector(c.get('ctx'), r.id, { by: c.get('user'), ip: c.get('ip'), trigger: '직접 실행', allowDrop: b.allowDrop, full: b.full, send }); });
});
