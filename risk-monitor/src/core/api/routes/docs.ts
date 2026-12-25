// 증빙 대사 화면의 경로
import { z } from 'zod';
import { allow, assertEntity, audit, intQuery, listQuery, myCodes, ndjson, readBody, router, scopeCodes } from '../kit.ts';
import type { Ctx } from '../kit.ts';
import { can } from '../../auth/permissions.ts';
import type { DocEvent, DocKind } from '../contract.ts';
import { DOC_KINDS, kindLabel } from '../../docs/kinds.ts';
import * as S from '../../services/docs.ts';

export const docs = router();

const kind = z.enum(DOC_KINDS as [DocKind, ...DocKind[]]);
const entity = z.string().max(20);
const note = z.string().trim().max(1000, '1,000자까지 적을 수 있습니다.').nullish();
/** 이유를 적지 않고 누를 때는 본문이 없을 수 있다 */
const noteOf = async (c: Ctx): Promise<string | null> => ((await c.req.text()).trim() ? (await readBody(c, z.object({ note }))).note || null : null);

const viewer = (c: Ctx): S.Viewer => ({ user: c.get('user'), codes: myCodes(c), tree: c.get('tree') });
const target = (c: Ctx, v: S.Viewer) => S.findDoc(c.get('ctx'), v, c.req.param('id') ?? '');

docs.get('/', (c) => {
  const scope = c.req.query('scope');
  return c.json(S.listDocs(c.get('ctx'), viewer(c), { codes: scopeCodes(c), whole: !scope || scope === 'ALL', status: listQuery(c, 'status'), kind: listQuery(c, 'kind'), q: (c.req.query('q') ?? '').trim().slice(0, 100), page: intQuery(c, 'page', 1, 1, 100_000), size: intQuery(c, 'size', 30, 1, 100) }));
});

// 올려 볼 문서라 올릴 수 있는 사람에게만 준다. 문서에는 계좌번호가 그대로 적혀 있다
docs.get('/samples', (c) => c.json(can(c.get('user').role, 'doc.act') ? S.samplesFor(c.get('ctx'), scopeCodes(c)) : []));

docs.post('/', allow('doc.act'), async (c) => {
  const b = await readBody(c, z.object({ name: z.string().max(1000), mime: z.string().max(200).nullish(), data: z.string(), entity_code: entity.nullish(), kind: kind.nullish(), sampleId: z.string().max(50).nullish() }));
  if (b.entity_code) assertEntity(c, b.entity_code);
  const v = viewer(c);
  const f = S.prepare(c.get('ctx'), v.codes, { name: b.name, data: b.data, entity_code: b.entity_code || null, kind: b.kind ?? null, sampleId: b.sampleId || null });
  // 화면을 닫아도 끝까지 읽어 저장한다. 휴대폰으로 찍고 다른 화면으로 가는 일이 많다
  return ndjson<DocEvent>(c, async (send) => {
    const { doc, repeated } = await S.upload(c.get('ctx'), v, f, (text) => send({ t: 'stage', text }));
    if (!repeated) audit(c, '증빙 올리기', doc.id, { 이름: doc.name, 종류: doc.kind_label, 법인: doc.entity_code, 결과: doc.status, 읽은방법: doc.engine });
    send({ t: 'done', doc });
  });
});

docs.get('/:id', (c) => { const v = viewer(c); return c.json(S.detailOf(c.get('ctx'), v, target(c, v))); });

docs.get('/:id/file', (c) => {
  const v = viewer(c);
  const f = S.fileOf(c.get('ctx'), v, target(c, v));
  const ascii = f.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  return c.body(f.data as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': f.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    'Content-Disposition': `${f.inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    // PDF는 브라우저의 보기 도구가 sandbox 안에서 열리지 않아 스크립트만 막는다
    'Content-Security-Policy': f.type === 'application/pdf' ? "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
});

docs.put('/:id/fields', allow('doc.act'), async (c) => {
  const v = viewer(c);
  const r = target(c, v);
  const b = await readBody(c, z.object({ fields: z.record(z.string().max(40), z.union([z.string().max(500), z.number(), z.null()])), kind: kind.optional(), entity_code: entity.optional() }));
  if (b.entity_code) assertEntity(c, b.entity_code);
  const { doc, changed } = S.editDoc(c.get('ctx'), v, r, b);
  audit(c, '증빙 항목 고치기', r.id, { 항목: changed, ...(b.kind ? { 종류: kindLabel(b.kind) } : {}), ...(b.entity_code ? { 법인: b.entity_code } : {}), 결과: doc.status });
  return c.json(doc);
});

docs.post('/:id/match', allow('doc.act'), async (c) => {
  const v = viewer(c);
  const r = target(c, v);
  const b = await readBody(c, z.object({ ref_type: z.string().max(50), ref_id: z.string().max(100), entity_code: entity.optional() }));
  const doc = S.chooseMatch(c.get('ctx'), v, r, b);
  audit(c, '증빙 대사할 거래 고르기', r.id, { 원장: b.ref_type, 번호: b.ref_id, 법인: doc.entity_code, 결과: doc.status });
  return c.json(doc);
});

docs.post('/:id/confirm', allow('doc.act'), async (c) => {
  const v = viewer(c);
  const r = target(c, v);
  const why = await noteOf(c);
  const { doc, done } = S.confirmDoc(c.get('ctx'), v, r, why);
  if (done) audit(c, '증빙 확인', r.id, { 앞상태: r.status, 이유: why });
  return c.json(doc);
});

docs.post('/:id/alert', allow('doc.act'), async (c) => {
  const v = viewer(c);
  const r = target(c, v);
  const why = await noteOf(c);
  const { doc, alertId, created } = S.raiseAlert(c.get('ctx'), v, r, why);
  if (created || r.alert_id !== alertId) audit(c, '증빙을 알림으로 남기기', r.id, { 알림: alertId, 새로만듦: created });
  return c.json(doc);
});

docs.delete('/:id', allow('doc.act'), (c) => {
  const v = viewer(c);
  const r = target(c, v);
  S.removeDoc(c.get('ctx'), v, r);
  audit(c, '증빙 삭제', r.id, { 이름: r.name, 법인: r.entity_code });
  return c.json({ ok: true });
});
