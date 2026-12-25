// 증빙 대사: 올린 문서를 읽고, 원장과 견준 결과를 저장하고, 사람이 고치고 확인하고 알림으로 남기는 일
import type { DocDetail, DocField, DocItem, DocKind, DocSample, EntityNode, Page } from '../api/contract.ts';
import { badRequest, conflict, forbidden, notFound } from '../context.ts';
import type { AppContext } from '../context.ts';
import { can } from '../auth/permissions.ts';
import type { CompareEnv, Finding } from '../docs/compare.ts';
import { evaluate, plainNo } from '../docs/evaluate.ts';
import type { DocState, EvaluateOptions, Evaluation, Target } from '../docs/evaluate.ts';
import { extractText } from '../docs/extract.ts';
import { FILE, fromBase64, served, sha256, sniff } from '../docs/files.ts';
import { DATE_KEY, KINDS, fieldSpec, formatOf, kindLabel } from '../docs/kinds.ts';
import { REF_TABLES, findRef } from '../docs/match.ts';
import { readDocument } from '../docs/read.ts';
import type { Reading } from '../docs/read.ts';
import { docSamples } from '../docs/samples.ts';
import { cleanValue, digitsOf } from '../docs/values.ts';
import type { Db, Params, SqlValue } from '../db/types.ts';
import { maskPii } from '../db/functions.ts';
import { dateKo, josa } from '../format.ts';
import type { Evidence, Fact, Severity, User } from '../types.ts';
import { addEvent, createAlert } from './new-alert.ts';
import { seesPii, shownValue } from './pii.ts';
import { userNames } from './users.ts';

interface DocRow { id: string; name: string; mime: string; kind: DocKind; entity_code: string | null; status: DocDetail['status']; engine: DocDetail['engine']; payload: string; ref_type: string | null; ref_id: string | null; alert_id: string | null; uploaded_by: string; uploaded_at: string }

/** docs.payload에 넣는 것 */
interface Payload extends DocState, Pick<Evaluation, 'match' | 'candidates' | 'findings' | 'mismatches' | 'party' | 'amount_krw' | 'date' | 'twin'> {
  engine_label: string;
  /** 읽을 때 알게 된 것(첨부를 읽었다, 흐리다). 사람이 항목을 고치면 지운다 */
  notes: Finding[];
  edited: string[];
  /** 올린 사람이 고른 법인 */
  home: string | null;
  /** 사람이 고른 원장 건 */
  chosen: Target | null;
  plainNo: string | null;
  confirmed?: { by: string; at: string; note: string | null };
  sample?: DocSample;
}

export interface Viewer { user: User; codes: string[]; tree: EntityNode[] }
/** 그룹 전체를 보는 사람. 법인을 알 수 없는 문서까지 본다 */
const seesAll = (v: Viewer): boolean => v.codes.length === v.tree.length;
const VISIBLE = '(d.entity_code IN (SELECT value FROM json_each(:codes)) OR (d.entity_code IS NULL AND (:all = 1 OR d.uploaded_by = :me)))';
const visible = (v: Viewer): Params => ({ codes: JSON.stringify(v.codes), all: seesAll(v) ? 1 : 0, me: v.user.id });
const envOf = (ctx: Pick<AppContext, 'mart' | 'sys' | 'today'>, tree: EntityNode[]): CompareEnv => ({ mart: ctx.mart, sys: ctx.sys, today: ctx.today(), tree });

// ───────────── 저장 ─────────────

const stateOf = (p: Payload): DocState => ({ kind: p.kind, values: p.values, alts: p.alts, confidence: p.confidence, lines: p.lines });

/** 대사 결과를 저장할 모양으로 옮긴다 */
function settle(p: Omit<Payload, keyof Evaluation | 'plainNo'> & DocState, e: Evaluation): { payload: Payload; columns: Params } {
  const { status, entity_code, ...rest } = e;
  const payload: Payload = { ...p, ...rest, plainNo: plainNo({ ...p, values: e.values }) };
  return { payload, columns: { kind: p.kind, entity: entity_code, status: payload.confirmed ? '확인 완료' : status, payload: JSON.stringify(payload), rt: e.match?.ref_type ?? null, ref: e.match?.ref_id ?? null } };
}

export interface NewDoc { id: string; name: string; mime: string; reading: Reading; home: string | null; codes: string[]; by: string; at: string; file?: { hash: string; data: Uint8Array }; sample?: DocSample }

/** 읽은 결과를 대사해 한 건으로 저장한다. 데모 자료도 이 길로 만든다 */
export function saveDoc(env: CompareEnv, n: NewDoc): void {
  const r = n.reading;
  const state: DocState = { kind: r.kind, values: r.values, alts: r.alts, confidence: r.confidence, lines: r.lines };
  const e = evaluate(env, state, { codes: n.codes, home: n.home, by: n.by });
  const { columns } = settle({ ...state, engine_label: r.engine_label, notes: r.notes, edited: [], home: n.home, chosen: null, ...(n.sample ? { sample: n.sample } : {}) }, e);
  env.sys.tx(() => {
    env.sys.run(`INSERT INTO docs (id, name, mime, engine, uploaded_by, uploaded_at, updated_at, kind, entity_code, status, payload, ref_type, ref_id)
      VALUES (:id, :name, :mime, :engine, :by, :at, :at, :kind, :entity, :status, :payload, :rt, :ref)`, { id: n.id, name: n.name, mime: n.mime, engine: r.engine, by: n.by, at: n.at, ...columns });
    env.sys.run('INSERT INTO doc_files (doc_id, hash, raw_text, data) VALUES (:id, :hash, :raw, :data)', { id: n.id, hash: n.file?.hash ?? null, raw: r.raw_text, data: n.file?.data ?? null });
  });
}

/** 이 증빙으로 만든 알림이 있으면 그 이력에 증빙이 어떻게 되었는지 남긴다. 알림을 닫을지는 맡은 사람이 정한다 */
function tellAlert(ctx: AppContext, v: Viewer, row: DocRow, note: string): void {
  const a = row.alert_id ? ctx.mart.get<{ alert_id: string; entity_code: string }>('SELECT alert_id, entity_code FROM risk_alerts WHERE alert_id = :id', { id: row.alert_id }) : undefined;
  if (a) addEvent(ctx, a, v.user.name, '첨부', note);
}
const NOW_IS: Record<Evaluation['status'], string> = {
  일치: '이제 원장과 일치합니다.', 불일치: '이제 원장과 다른 점이 있습니다.', '확인 필요': '이제 원장과 다른 값은 없지만 함께 확인할 것이 있습니다.',
  '원장 없음': '이제 원장에서 같은 거래를 찾지 못합니다.', 실패: '이제 원장과 견줄 항목이 없습니다.',
};

/** did는 무엇을 했는지. '증빙을 고쳐'처럼 뒷말이 이어지게 적는다 */
function update(ctx: AppContext, v: Viewer, row: DocRow, p: Payload, did: string): void {
  const o: EvaluateOptions = { codes: v.codes, home: p.home, chosen: p.chosen, id: row.id, by: row.uploaded_by };
  const e = evaluate(envOf(ctx, v.tree), stateOf(p), o);
  ctx.sys.run('UPDATE docs SET kind = :kind, entity_code = :entity, status = :status, payload = :payload, ref_type = :rt, ref_id = :ref, updated_at = :at WHERE id = :id', { id: row.id, at: ctx.now(), ...settle(p, e).columns });
  if (e.status !== row.status) tellAlert(ctx, v, row, `${did} ${NOW_IS[e.status]}`);
}

const drop = (sys: Db, id: string): void => sys.tx(() => { sys.run('DELETE FROM docs WHERE id = :id', { id }); sys.run('DELETE FROM doc_files WHERE doc_id = :id', { id }); });

// ───────────── 꺼내기 ─────────────

const COLUMNS = 'd.id, d.name, d.mime, d.kind, d.entity_code, d.status, d.engine, d.payload, d.ref_type, d.ref_id, d.alert_id, d.uploaded_by, d.uploaded_at';

/** 볼 수 없는 문서는 없는 것과 똑같이 답한다 */
export function findDoc(ctx: AppContext, v: Viewer, id: string): DocRow {
  const r = ctx.sys.get<DocRow>(`SELECT ${COLUMNS} FROM docs d WHERE d.id = :id AND ${VISIBLE}`, { id, ...visible(v) });
  if (!r) throw notFound('찾는 문서가 없습니다.');
  return r;
}

function itemOf(r: DocRow, p: Payload, v: Viewer, names: Map<string, string>): DocItem {
  return {
    id: r.id, name: r.name, mime: r.mime, kind: r.kind, kind_label: kindLabel(r.kind), entity_code: r.entity_code, short_name: v.tree.find((e) => e.entity_code === r.entity_code)?.short_name ?? null,
    status: r.status, party: p.party, amount_krw: p.amount_krw, mismatches: p.mismatches, uploaded_at: r.uploaded_at, uploaded_by: names.get(r.uploaded_by) ?? r.uploaded_by, alert_id: r.alert_id,
  };
}

export interface DocQuery { codes: string[]; whole: boolean; status: string[]; kind: string[]; q: string; page: number; size: number }
export function listDocs(ctx: AppContext, v: Viewer, q: DocQuery): Page<DocItem> {
  // 법인을 하나 골라 보고 있으면 법인을 모르는 문서는 빼고 보인다
  const where = [q.whole ? VISIBLE : 'd.entity_code IN (SELECT value FROM json_each(:codes))'];
  if (q.status.length) where.push('d.status IN (SELECT value FROM json_each(:status))');
  if (q.kind.length) where.push('d.kind IN (SELECT value FROM json_each(:kind))');
  if (q.q) where.push("(instr(lower(d.name), :q) > 0 OR instr(lower(coalesce(json_extract(d.payload, '$.party'), '')), :q) > 0 OR instr(lower(coalesce(d.ref_id, '')), :q) > 0)");
  const params: Params = { ...visible(v), codes: JSON.stringify(q.codes), status: JSON.stringify(q.status), kind: JSON.stringify(q.kind), q: q.q.toLowerCase(), limit: q.size, offset: (q.page - 1) * q.size };
  const from = `FROM docs d WHERE ${where.join(' AND ')}`;
  const total = Number(ctx.sys.get<{ n: number }>(`SELECT count(*) AS n ${from}`, params)?.n ?? 0);
  const names = userNames(ctx.sys);
  const rows = ctx.sys.all<DocRow>(`SELECT ${COLUMNS} ${from} ORDER BY d.uploaded_at DESC, d.rowid DESC LIMIT :limit OFFSET :offset`, params);
  return { rows: rows.map((r) => itemOf(r, JSON.parse(r.payload) as Payload, v, names)), total, page: q.page, size: q.size };
}

/** 계좌번호가 적힌 문서의 원본은 올린 사람과 개인정보를 볼 수 있는 사람만 연다 */
const opensFile = (ctx: AppContext, v: Viewer, r: DocRow, p: Payload): boolean => seesPii(ctx, v.user) || r.uploaded_by === v.user.id || (r.kind !== 'bankbook' && !p.values.account);

const ACCOUNT_LINE = /계\s?좌|account|a\/c|iban|stk|t[aà]i kho[aả]n|账\s?号|帐\s?号/i;
const CONTACT = /[\w.+-]+@[\w-]+\.[\w.-]+|(?<!\d)0\d{1,2}[-. ]\d{3,4}[-. ]\d{4}(?!\d)/g;
/** 계좌가 적힌 줄의 긴 숫자, 이 문서의 계좌번호로 읽은 숫자, 메일 주소와 전화번호를 가린다 */
function maskText(text: string, account: string): string {
  const own = digitsOf(account);
  return text.split('\n').map((l) => l.replace(/\d(?:[ -]?\d){7,}/g, (n) => (ACCOUNT_LINE.test(l) || (own && digitsOf(n) === own) ? String(maskPii(n)) : n)).replace(CONTACT, (x) => String(maskPii(x)))).join('\n');
}

export function detailOf(ctx: AppContext, v: Viewer, r: DocRow): DocDetail {
  const p = JSON.parse(r.payload) as Payload;
  const pii = seesPii(ctx, v.user);
  const shown = (key: string, x: SqlValue): SqlValue => { const s = fieldSpec(r.kind, key)?.pii; return s ? shownValue(s[0], s[1], x, pii) : x; };
  const file = ctx.sys.get<{ raw: string | null; n: number }>('SELECT raw_text AS raw, data IS NOT NULL AS n FROM doc_files WHERE doc_id = :id', { id: r.id });
  const cur = typeof p.values.currency === 'string' ? p.values.currency : 'KRW';
  const fields: DocField[] = KINDS[r.kind].fields.filter((f) => !f.optional || p.values[f.key] != null)
    .map((f) => ({ key: f.key, label: f.label, value: shown(f.key, p.values[f.key] ?? null), format: formatOf(f, cur), confidence: p.values[f.key] == null ? 0 : (p.confidence[f.key] ?? 100), ...(p.edited.includes(f.key) ? { edited: true } : {}) }));
  const account = p.sample?.data.account;
  const names = userNames(ctx.sys);
  const acts = can(v.user.role, 'doc.act');
  return {
    ...itemOf(r, p, v, names), engine: r.engine, engine_label: p.engine_label, fields, lines: p.lines, raw_text: file?.raw == null ? null : pii ? file.raw : maskText(file.raw, String(p.values.account ?? '')),
    match: p.match && { ...p.match, rows: p.match.rows.map((x) => ({ ...x, doc: shown(x.key, x.doc), erp: shown(x.key, x.erp) })) },
    // 올린 사람이 더 넓은 법인을 볼 수 있었을 때 찾은 후보가 섞여 있을 수 있다
    candidates: p.candidates.filter((x) => v.codes.includes(x.entity_code)),
    findings: [...p.notes, ...p.findings].map(({ level, text }) => ({ level, text })),
    has_file: !!file?.n && opensFile(ctx, v, r, p), canAct: acts, canDelete: acts && !r.alert_id && (r.uploaded_by === v.user.id || v.user.role === 'admin'),
    ...(p.sample ? { sample: typeof account === 'string' && !pii ? { ...p.sample, data: { ...p.sample.data, account: String(maskPii(account)) } } : p.sample } : {}),
    ...(p.confirmed ? { confirmed: { ...p.confirmed, by: names.get(p.confirmed.by) ?? p.confirmed.by } } : {}),
  };
}
const reload = (ctx: AppContext, v: Viewer, id: string): DocDetail => detailOf(ctx, v, findDoc(ctx, v, id));

export function fileOf(ctx: AppContext, v: Viewer, r: DocRow): { data: Uint8Array; name: string; type: string; inline: boolean } {
  const f = ctx.sys.get<{ data: Uint8Array | null }>('SELECT data FROM doc_files WHERE doc_id = :id', { id: r.id });
  if (!f?.data) throw notFound('이 문서에는 원본 파일이 없습니다.');
  if (!opensFile(ctx, v, r, JSON.parse(r.payload) as Payload)) throw forbidden('계좌번호가 적힌 문서라, 올린 사람과 개인정보를 볼 수 있는 사람만 원본을 열 수 있습니다.');
  return { data: f.data, name: r.name, ...served(r.mime) };
}

/** 데모 문서. 원장에서 뽑은 거래라 볼 수 있는 법인의 것만 준다. 계좌번호는 손에 든 종이에 적힌 값이므로 가리지 않는다 */
export const samplesFor = (ctx: AppContext, codes: string[]): DocSample[] => (ctx.demoData ? docSamples(ctx.mart, ctx.today()).filter((s) => codes.includes(s.entity_code)) : []);

// ───────────── 올리기 ─────────────

export interface UploadInput { name: string; data: string; entity_code: string | null; kind: DocKind | null; sampleId: string | null }
export interface Prepared { name: string; type: ReturnType<typeof sniff>; data: Uint8Array; kind: DocKind | null; home: string | null; sample: DocSample | null; note: Finding | null }

/** 읽기 전에 바로 돌려보낼 수 있는 잘못을 먼저 가린다 */
export function prepare(ctx: AppContext, codes: string[], b: UploadInput): Prepared {
  const name = (b.name.split(/[/\\]/).pop() ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 200) || '이름 없는 파일';
  if (b.sampleId && !ctx.demoData) throw badRequest('데모 문서는 데모에서만 올릴 수 있습니다.');
  const sample = b.sampleId ? samplesFor(ctx, codes).find((s) => s.id === b.sampleId) ?? null : null;
  if (b.sampleId && !sample) throw badRequest('찾는 데모 문서가 없습니다. 목록을 새로 고쳐 주세요.');
  const data = fromBase64(b.data);
  const type = sniff(data, name);
  // 이름만 사진인 파일은 메일로 받은 가짜 증빙일 수 있어 알려 준다
  const said = /\.(png|jpe?g|webp|gif|pdf|xlsx)$/i.exec(name)?.[1].toLowerCase().replace('jpg', 'jpeg');
  const note: Finding | null = said && said !== type ? { level: 1, text: `파일 이름은 ${said}인데 실제 내용은 ${FILE[type].label}입니다. 어디에서 받은 파일인지 확인해 주세요.` } : null;
  return { name, type, data, kind: b.kind && b.kind !== 'unknown' ? b.kind : null, home: b.entity_code ?? sample?.entity_code ?? null, sample, note };
}

export async function upload(ctx: AppContext, v: Viewer, f: Prepared, stage: (text: string) => void): Promise<{ doc: DocDetail; repeated: boolean }> {
  const hash = await sha256(f.data);
  const again = (): DocRow | undefined => ctx.sys.get<DocRow>(`SELECT ${COLUMNS} FROM doc_files x JOIN docs d ON d.id = x.doc_id WHERE x.hash = :hash AND ${VISIBLE} ORDER BY d.status = '실패', d.uploaded_at LIMIT 1`, { hash, ...visible(v) });
  const known = (r: DocRow): { doc: DocDetail; repeated: boolean } => {
    const who = r.uploaded_by === v.user.id ? '' : `${userNames(ctx.sys).get(r.uploaded_by) ?? '다른 사람'} 님이 `;
    return { doc: { ...detailOf(ctx, v, r), notice: `${dateKo(r.uploaded_at, ctx.today())}에 ${who}이미 올린 파일입니다. 새로 만들지 않고 그때 대사한 결과를 보여 드립니다.` }, repeated: true };
  };
  const old = again();
  // 읽지 못했던 파일은 모델이나 글자 인식을 연결한 뒤 다시 올려 볼 수 있다
  if (old && old.status !== '실패') return known(old);

  const reading = await readDocument(ctx, f, stage);
  if (f.note) reading.notes = [f.note, ...reading.notes];
  stage('원장에서 같은 거래를 찾고 있습니다.');
  // 읽는 동안 같은 파일이 또 들어왔을 수 있다(두 번 누름)
  const twin = again();
  if (twin && twin.status !== '실패') return known(twin);
  if (old && !old.alert_id && old.uploaded_by === v.user.id) drop(ctx.sys, old.id);
  const id = ctx.newId('doc');
  saveDoc(envOf(ctx, v.tree), { id, name: f.name, mime: FILE[f.type].mime, reading, home: f.home, codes: v.codes, by: v.user.id, at: ctx.now(), file: { hash, data: f.data } });
  return { doc: reload(ctx, v, id), repeated: false };
}

// ───────────── 사람이 하는 일 ─────────────

const HINT: Record<string, string> = { date: '2026-12-03처럼', datetime: '2026-12-03 18:30처럼', money: '45,200처럼 숫자로', qty: '120처럼 숫자로', account: '숫자 여섯 자리 이상으로', currency: 'KRW, USD처럼 세 글자로', code: '빠진 글자 없이' };

export function editDoc(ctx: AppContext, v: Viewer, r: DocRow, b: { fields: Record<string, string | number | null>; kind?: DocKind; entity_code?: string }): { doc: DocDetail; changed: string[] } {
  let p = JSON.parse(r.payload) as Payload;
  const pii = seesPii(ctx, v.user);
  const kind = b.kind ?? p.kind;
  if (kind !== p.kind) {
    const raw = ctx.sys.get<{ t: string | null }>('SELECT raw_text AS t FROM doc_files WHERE doc_id = :id', { id: r.id })?.t;
    // 종류를 바꾸면 읽어 둔 글에서 그 종류의 항목을 다시 뽑고, 사람이 고친 값은 지킨다
    const x = raw && kind !== 'unknown' ? extractText(raw, kind) : null;
    const keep = Object.fromEntries(Object.entries(p.values).filter(([k, val]) => val != null && (fieldSpec(kind, k) || k === 'currency') && (p.edited.includes(k) || !(k in (x?.values ?? {})))));
    p = { ...p, kind, values: { ...x?.values, ...keep }, confidence: { ...x?.confidence, ...Object.fromEntries(Object.keys(keep).map((k) => [k, p.confidence[k] ?? 100])) }, alts: x?.alts ?? {}, lines: x?.lines.length ? x.lines : p.lines, edited: p.edited.filter((k) => fieldSpec(kind, k)), chosen: null };
  }
  const values = { ...p.values };
  const alts = { ...p.alts };
  const confidence = { ...p.confidence };
  const edited = new Set(p.edited);
  const changed: string[] = [];
  for (const [key, input] of Object.entries(b.fields)) {
    const spec = fieldSpec(kind, key);
    if (!spec) throw badRequest(`${kindLabel(kind)}에는 '${key.slice(0, 40)}' 항목이 없습니다.`);
    // 가려진 계좌번호를 그대로 돌려보낸 것은 고친 것이 아니다
    if (spec.pii && !pii && String(input ?? '').includes('*')) continue;
    const v1 = cleanValue(spec.type, key, input);
    if (v1 == null && input != null && String(input).trim()) throw badRequest(`${spec.label}: ${josa(`'${String(input).slice(0, 40)}'`, '을', '를')} 읽지 못했습니다. ${HINT[spec.type] ?? '두 글자 이상으로'} 적어 주세요.`);
    if (v1 === (values[key] ?? null)) continue;
    values[key] = v1;
    delete alts[key];
    confidence[key] = 100;
    edited.add(key);
    changed.push(key);
  }
  const home = b.entity_code ?? p.home;
  const { confirmed: _, ...rest } = p;
  const next: Payload = { ...rest, values, alts, confidence, edited: [...edited], notes: changed.length || kind !== r.kind ? [] : p.notes, home, chosen: b.entity_code && p.chosen?.entity_code !== b.entity_code ? null : p.chosen };
  // 아무것도 바꾸지 않았으면 확인 완료를 풀지 않는다
  if (!changed.length && kind === r.kind && home === p.home) return { doc: detailOf(ctx, v, r), changed };
  update(ctx, v, r, next, '증빙을 고쳐');
  return { doc: reload(ctx, v, r.id), changed };
}

export function chooseMatch(ctx: AppContext, v: Viewer, r: DocRow, b: { ref_type: string; ref_id: string; entity_code?: string }): DocDetail {
  const p = JSON.parse(r.payload) as Payload;
  if (!REF_TABLES[p.kind].includes(b.ref_type)) throw badRequest(`${kindLabel(p.kind)}는 이 원장과 견줄 수 없습니다.`);
  const known = p.candidates.find((x) => x.ref_type === b.ref_type && x.ref_id === b.ref_id && (!b.entity_code || x.entity_code === b.entity_code));
  const wanted = b.entity_code ? [b.entity_code] : [known?.entity_code, r.entity_code, ...v.codes].filter((x): x is string => !!x);
  const target = wanted.filter((c) => v.codes.includes(c)).map((entity_code) => ({ ref_type: b.ref_type, ref_id: b.ref_id, entity_code })).find((t) => findRef(ctx.mart, t.ref_type, t.ref_id, [t.entity_code], ctx.today()).length > 0);
  if (!target) throw notFound('찾는 거래가 없습니다.');
  const { confirmed: _, ...rest } = p;
  update(ctx, v, r, { ...rest, chosen: target }, '증빙과 견줄 거래를 바꿔');
  return reload(ctx, v, r.id);
}

export function confirmDoc(ctx: AppContext, v: Viewer, r: DocRow, note: string | null): { doc: DocDetail; done: boolean } {
  if (r.status === '확인 완료') return { doc: detailOf(ctx, v, r), done: false };
  if (r.status === '실패') throw badRequest('읽은 항목이 없어 확인을 마칠 수 없습니다. 항목을 적어 원장과 견준 뒤 확인해 주세요.');
  if (r.status !== '일치' && !note) throw badRequest(r.status === '불일치' ? '원장과 다른 점이 있는 문서입니다. 그래도 괜찮은 이유를 적어 주세요.' : r.status === '확인 필요' ? '함께 확인할 것이 있는 문서입니다. 확인한 내용을 적어 주세요.' : '원장에서 찾지 못한 문서입니다. 확인을 마치는 이유를 적어 주세요.');
  const p = JSON.parse(r.payload) as Payload;
  p.confirmed = { by: v.user.id, at: ctx.now(), note };
  ctx.sys.run("UPDATE docs SET status = '확인 완료', payload = :payload, updated_at = :at WHERE id = :id", { id: r.id, payload: JSON.stringify(p), at: ctx.now() });
  tellAlert(ctx, v, r, `증빙 확인을 마쳤습니다.${note ? ` 적은 이유: ${note}` : ''}`);
  return { doc: reload(ctx, v, r.id), done: true };
}

export function removeDoc(ctx: AppContext, v: Viewer, r: DocRow): void {
  if (r.uploaded_by !== v.user.id && v.user.role !== 'admin') throw forbidden('올린 사람과 관리자만 지울 수 있습니다.');
  if (r.alert_id) throw conflict(`알림 ${r.alert_id}의 근거로 쓰인 문서라 지울 수 없습니다.`);
  drop(ctx.sys, r.id);
}

// ───────────── 알림 ─────────────

/** 무엇이 다른지에 따른 심각도. 계좌가 다르면 돈이 엉뚱한 곳으로 나갈 수 있어 가장 높다 */
function severityOf(p: Payload, materiality: number): Severity {
  if (p.findings.some((f) => f.critical)) return 4;
  const top = Math.max(0, ...p.findings.map((f) => f.level));
  if (top >= 3) return 3;
  const total = p.match?.rows.find((x) => (x.key === 'total' || x.key === 'amount') && x.verdict === '불일치');
  const gap = total && typeof total.doc === 'number' && typeof total.erp === 'number' && total.erp ? Math.abs(Math.abs(total.doc / total.erp) - 1) * Math.abs(p.amount_krw ?? 0) : 0;   // 취소 전표의 금액은 음수라 크기로 견준다
  if (materiality && gap >= materiality) return 3;
  return p.mismatches ? 2 : 1;
}

function titleOf(p: Payload): string {
  const what = `${p.party ? `${p.party} ` : ''}${kindLabel(p.kind)}`;
  if (!p.match) return `원장에서 찾지 못한 ${what}`;
  if (p.findings.some((f) => f.row === 'account')) return `${what}의 계좌번호가 등록된 계좌와 다릅니다`;
  const bad = p.match.rows.filter((x) => x.verdict === '불일치').map((x) => x.label);
  return bad.length ? `${what}의 ${josa(bad.slice(0, 2).join(', '), '이', '가')} 원장과 다릅니다` : p.mismatches ? `${what}에 확인할 것이 있습니다` : `${what} 확인`;
}

export function raiseAlert(ctx: AppContext, v: Viewer, r: DocRow, note: string | null): { doc: DocDetail; alertId: string; created: boolean } {
  if (r.status === '실패') throw badRequest('읽은 항목이 없어 알림을 만들 수 없습니다. 항목을 적어 원장과 견준 뒤 만들어 주세요.');
  if (!r.entity_code) throw badRequest('어느 법인의 문서인지 먼저 골라 주세요.');
  const p = JSON.parse(r.payload) as Payload;
  const plain = (key: string, x: string | number | null): string | number | null => (fieldSpec(p.kind, key)?.pii ? (maskPii(x) as string | null) : x);
  const cur = typeof p.values.currency === 'string' ? p.values.currency : 'KRW';
  // 알림은 개인정보를 볼 수 없는 사람도 본다. 계좌번호는 처음부터 가려서 남긴다
  const facts: Fact[] = [
    { label: '문서', value: `${kindLabel(p.kind)}, ${r.name}` }, ...(p.match ? [{ label: '견준 원장', value: p.match.title }] : []),
    ...(p.match ? p.match.rows.filter((x) => x.verdict === '불일치' || x.key === DATE_KEY[p.kind]).flatMap((x): Fact[] => [
      { label: `문서의 ${x.label}`, value: plain(x.key, x.doc), format: x.format, flag: x.verdict === '불일치' }, { label: `원장의 ${x.label}`, value: plain(x.key, x.erp), format: x.format },
    ]) : KINDS[p.kind].fields.filter((f) => p.values[f.key] != null).map((f): Fact => ({ label: f.label, value: plain(f.key, p.values[f.key]), format: formatOf(f, cur) }))),
  ];
  const evidence: Evidence = { facts, docId: r.id };
  const worst = p.findings.filter((f) => f.level >= 2).slice(0, 2).map((f) => f.text);
  const made = createAlert(ctx, v.user, {
    entity_code: r.entity_code, source: 'DOC', indicator_id: `DOC-${p.kind}`, indicator_name: `${kindLabel(p.kind)} 대사`, process: KINDS[p.kind].process,
    severity: severityOf(p, v.tree.find((e) => e.entity_code === r.entity_code)?.materiality_krw ?? 0), title: titleOf(p), summary: worst.length ? worst.join(' ') : p.match?.summary ?? '',
    event_date: p.date && p.date <= ctx.today() ? p.date : ctx.today(), amount_krw: p.amount_krw, party: p.party,
    // 원장에 없는 문서도 같은 문서로 알림이 두 번 생기지 않게 문서 번호를 가리킨다
    ref_type: p.match?.ref_type ?? 'custom', ref_id: p.match?.ref_id ?? r.id, evidence,
  });
  if (note && (made.created || r.alert_id !== made.alert_id)) addEvent(ctx, { alert_id: made.alert_id, entity_code: r.entity_code }, v.user.name, '의견', note);
  ctx.sys.run('UPDATE docs SET alert_id = :alert, updated_at = :at WHERE id = :id', { id: r.id, alert: made.alert_id, at: ctx.now() });
  return { doc: reload(ctx, v, r.id), alertId: made.alert_id, created: made.created };
}
