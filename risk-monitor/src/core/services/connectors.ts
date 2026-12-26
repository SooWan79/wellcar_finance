// 데이터 연결의 저장, 시험, 매핑, 수집. 화면 경로와 예약 실행이 함께 쓴다.
import type { ConnectorDetail, ConnectorView, EntityNode, FreshSheet, Kin, LoadCheck, MapReview, ResultColumn, SourceFile, SyncEvent, SyncRun } from '../api/contract.ts';
import { writeAudit } from '../api/kit.ts';
import type { AppContext } from '../context.ts';
import { ApiError, badRequest, conflict, notFound } from '../context.ts';
import type { Db, SqlValue } from '../db/types.ts';
import { OWNER_COLUMN } from '../dict/ddl.ts';
import { SOURCE_TABLES, TABLE, formatOf, hasEntity } from '../dict/tables.ts';
import { int, josa } from '../format.ts';
import { allowedCodes, entityTree } from '../scope.ts';
import { setSetting } from '../sys/schema.ts';
import type { User } from '../types.ts';
import { can } from '../auth/permissions.ts';
import { listUsers } from './users.ts';
import { automap, guessTarget } from '../connect/automap.ts';
import { askCompany, awaySheets, companiesIn, companyValues, recode, respell } from '../connect/company.ts';
import type { Company } from '../connect/company.ts';
import { unreadRows } from '../connect/unread.ts';
import { settleClocks, settleDates, withOrders } from '../connect/dates.ts';
import { plainNumbers } from '../connect/dots.ts';
import { FILE_LIMIT, FILE_TYPES, extension, openFiles, readFiles } from '../connect/files.ts';
import type { UploadedFile } from '../connect/files.ts';
import { dropSheets, kinOf, sourcesOf } from '../connect/heads.ts';
import type { Heads } from '../connect/heads.ts';
import { KIND, SECRET_BOUND, endpointOf } from '../connect/kinds.ts';
import { joinedRows } from '../connect/reader.ts';
import { openSample } from '../connect/sample.ts';
import { syncAll } from '../connect/sync.ts';
import type { OtherSource, Tally, Watermark } from '../connect/sync.ts';
import { columnNeeds } from '../connect/needs.ts';
import { canMake } from '../connect/made.ts';
import { pairMarks } from '../connect/marks.ts';
import type { MemoryTable } from '../connect/memory.ts';
import { parseDate, toText } from '../connect/parse.ts';
import { canHold, isPaired, wordsOf } from '../connect/lines.ts';
import { totalsIn } from '../connect/totals.ts';
import { compileRow, rateFinder, styleOf } from '../connect/transform.ts';
import type { ConnectorConfig, ConnectorKind, SourceColumn, SourceConnection, SourceTable, TableMapping } from '../connect/types.ts';
import { addDays } from '../time.ts';

export interface ConnectorRow {
  id: string; entity_code: string; name: string; kind: ConnectorKind; config: string; secret: string | null; schedule: string | null; status: ConnectorView['status']; message: string | null;
  last_test_at: string | null; last_sync_at: string | null; created_by: string | null; created_at: string; unused: string | null; gone: string | null;
}
export interface ConnectorInput { entity_code: string; name: string; kind: ConnectorKind; config: ConnectorConfig; secret?: string | null; schedule?: string | null }

/** 화면이 한 번에 보여 줄 수 있는 표의 수 */
const MAX_TABLES = 5000;
const PREVIEW_ROWS = 20;
const DEMO_ONLY = '데모에서는 접속하지 않습니다. 설치판에서 쓸 수 있습니다.';

// ───────────── 예약 ─────────────
// schedule은 세 가지다: '매일 05:00'(한국 시각), '매시간', null(직접 실행만)

export function checkSchedule(s: string | null | undefined): string | null {
  if (!s) return null;
  if (s === '매시간' || /^매일 ([01]\d|2[0-3]):[0-5]\d$/.test(s)) return s;
  throw badRequest("수집 예약은 '매일 05:00'이나 '매시간'으로 적어 주세요.");
}

/** 마지막으로 시도한 때 다음의 실행 시각 'YYYY-MM-DD HH:MM:SS' */
export function nextRun(schedule: string | null, last: string): string | null {
  if (!schedule) return null;
  const [day, time] = [last.slice(0, 10), last.slice(11, 19)];
  if (schedule === '매시간') { const h = Number(time.slice(0, 2)) + 1; return h > 23 ? `${addDays(day, 1)} 00:00:00` : `${day} ${String(h).padStart(2, '0')}:00:00`; }
  const at = `${schedule.slice(-5)}:00`;
  return time < at ? `${day} ${at}` : `${addDays(day, 1)} ${at}`;
}

// ───────────── 저장과 보기 ─────────────

/** 이 프로세스에서 지금 수집하고 있는 연결 */
const running = new WeakMap<Db, Set<string>>();
const runningIn = (sys: Db): Set<string> => { let s = running.get(sys); if (!s) { s = new Set(); running.set(sys, s); } return s; };

export function findConnector(ctx: AppContext, id: string): ConnectorRow {
  const r = ctx.sys.get<ConnectorRow>('SELECT * FROM connectors WHERE id = :id', { id });
  if (!r) throw notFound('찾는 연결이 없습니다.');
  return r;
}
const mappingsOf = (ctx: AppContext, id: string): TableMapping[] => {
  const order = SOURCE_TABLES.map((t) => t.name);
  return ctx.sys.all<{ mapping: string }>('SELECT mapping FROM connector_mappings WHERE connector_id = :id', { id }).map((r) => JSON.parse(r.mapping) as TableMapping).sort((a, b) => order.indexOf(a.target) - order.indexOf(b.target));
};
const lastTry = (ctx: AppContext, c: ConnectorRow): string => ctx.sys.get<{ at: string | null }>('SELECT max(started_at) AS at FROM sync_runs WHERE connector_id = :id', { id: c.id })?.at ?? c.created_at;

/** 이 연결이 넣어 둔 행 수. 견본 연결은 주인이 적히지 않은 행을 제 것으로 본다 */
function rowsOf(ctx: AppContext, c: ConnectorRow, target: string): number {
  const own = c.kind === 'sample' || !ctx.sys.get("SELECT 1 AS x FROM connectors WHERE kind = 'sample' LIMIT 1");
  return Number(ctx.mart.get<{ n: number }>(`SELECT count(*) AS n FROM ${TABLE[target].name} x WHERE ${hasEntity(TABLE[target]) ? 'x.entity_code = :e' : '1 = 1'} AND (x.${OWNER_COLUMN} = :id${own ? ` OR x.${OWNER_COLUMN} IS NULL` : ''})`, { e: c.entity_code, id: c.id })?.n ?? 0);
}

/** 같은 법인에서 지금도 그 표를 받고 있는 다른 연결 */
function othersOf(ctx: AppContext, c: ConnectorRow): Map<string, (OtherSource & { kind: ConnectorKind })[]> {
  const out = new Map<string, (OtherSource & { kind: ConnectorKind })[]>();
  for (const r of ctx.sys.all<{ id: string; name: string; kind: ConnectorKind; target: string }>(`SELECT c.id, c.name, c.kind, m.target FROM connectors c JOIN connector_mappings m ON m.connector_id = c.id
    WHERE c.entity_code = :e AND c.id <> :id AND c.last_sync_at IS NOT NULL AND json_extract(m.mapping, '$.enabled') = 1 ORDER BY c.created_at, c.id`, { e: c.entity_code, id: c.id })) {
    // 견본 연결끼리는 같은 가상 자료를 되돌려 읽으므로 겹쳐도 된다
    if (c.kind === 'sample' && r.kind === 'sample') continue;
    out.set(r.target, [...(out.get(r.target) ?? []), { id: r.kind === 'sample' ? '' : r.id, name: r.name, kind: r.kind }]);
  }
  return out;
}

/** 올린 뒤 아직 수집하지 않은 파일. 받는 표에 쓰는 것만 본다. 수집은 시작할 때 있던 파일만 읽으므로 끝난 때가 아니라 시작한 때와 견준다 */
function waitingOf(ctx: AppContext, c: ConnectorRow): string[] {
  if (c.kind !== 'file' || !c.last_sync_at) return [];
  const from = ctx.sys.get<{ at: string | null }>("SELECT max(started_at) AS at FROM sync_runs WHERE connector_id = :id AND status IN ('완료', '주의')", { id: c.id })?.at ?? '';
  return filesOf(ctx, c).filter((f) => f.used.length && f.uploaded_at > from).map((f) => f.name);
}
/** 화면에 보일 상태와 까닭. 접속이 되거나 파일을 올린 것만으로는 자료를 잘 받고 있다고 하지 않는다 */
export function stateOf(ctx: AppContext, c: ConnectorRow): Pick<ConnectorView, 'status' | 'message' | 'waiting'> {
  // 수집하던 서버가 꺼지면 '수집중'이 그대로 남는다
  if (c.status === '수집중' && !runningIn(ctx.sys).has(c.id)) return { status: '오류', message: '수집이 끝나기 전에 서버가 멈췄습니다. 기존 자료는 그대로입니다. 다시 수집해 주세요.', waiting: 0 };
  if (c.status === '정상' && !c.last_sync_at) return { status: '미확인', message: c.message, waiting: 0 };
  const files = c.status === '정상' || c.status === '주의' ? waitingOf(ctx, c) : [];
  if (files.length) return { status: '주의', message: `올린 파일 ${int(files.length)}개를 아직 수집하지 않았습니다(${files.slice(0, 3).join(', ')}${files.length > 3 ? ' 등' : ''}). 수집해야 새 자료가 들어옵니다.`, waiting: files.length };
  return { status: c.status, message: c.message, waiting: 0 };
}
export const connectorsIn = (ctx: AppContext, codes: string[]): ConnectorRow[] => ctx.sys.all<ConnectorRow>('SELECT * FROM connectors WHERE entity_code IN (SELECT value FROM json_each(:codes)) ORDER BY created_at, id', { codes: JSON.stringify(codes) });

export function viewOf(ctx: AppContext, c: ConnectorRow, tree: EntityNode[]): ConnectorView {
  const config = JSON.parse(c.config) as ConnectorConfig;
  const mappings = mappingsOf(ctx, c.id).filter((m) => m.enabled);
  const rows = c.last_sync_at ? mappings.reduce((n, m) => n + rowsOf(ctx, c, m.target), 0) : 0;
  return {
    id: c.id, entity_code: c.entity_code, short_name: tree.find((e) => e.entity_code === c.entity_code)?.short_name ?? c.entity_code, name: c.name, kind: c.kind, kind_label: KIND[c.kind].label, endpoint: endpointOf(c.kind, config), config, has_secret: !!c.secret,
    schedule: c.schedule, ...stateOf(ctx, c), last_test_at: c.last_test_at, last_sync_at: c.last_sync_at,
    mapped: mappings.length, rows, next_sync_at: mappings.length ? nextRun(c.schedule, lastTry(ctx, c)) : null,
  };
}

export const listConnectors = (ctx: AppContext, codes: string[], tree: EntityNode[]): ConnectorView[] => {
  const order = new Map(codes.map((c, i) => [c, i]));
  return connectorsIn(ctx, codes)
    .sort((a, b) => order.get(a.entity_code)! - order.get(b.entity_code)!).map((c) => viewOf(ctx, c, tree));
};

export function detailOf(ctx: AppContext, c: ConnectorRow, tree: EntityNode[]): ConnectorDetail {
  const busy = runningIn(ctx.sys).has(c.id);
  const runs = ctx.sys.all<{ id: string; started_at: string; finished_at: string | null; status: SyncRun['status']; tables: string | null; checks: string | null; error: string | null }>('SELECT * FROM sync_runs WHERE connector_id = :id ORDER BY started_at DESC, rowid DESC LIMIT 20', { id: c.id })
    .map((r): SyncRun => ({ id: r.id, started_at: r.started_at, finished_at: r.finished_at, status: r.status === '수집중' && !busy ? '실패' : r.status, tables: JSON.parse(r.tables ?? '[]'), checks: JSON.parse(r.checks ?? '[]'), error: r.error ?? (r.status === '수집중' && !busy ? '수집이 끝나기 전에 서버가 멈췄습니다.' : null) }));
  return { connector: viewOf(ctx, c, tree), mappings: mappingsOf(ctx, c.id), runs, ...(c.kind === 'file' ? { files: filesOf(ctx, c) } : {}) };
}

/** 정해진 입력 칸만 남긴다. 비밀번호 칸은 여기 들어오지 못한다 */
export function cleanConfig(kind: ConnectorKind, raw: ConnectorConfig): ConnectorConfig {
  const out: ConnectorConfig = {};
  for (const f of KIND[kind].fields) {
    if (f.type === 'password') continue;
    let v = raw[f.key];
    if (typeof v === 'string') v = v.trim();
    if (v === undefined || v === '') v = f.default;
    if (v === undefined) { if (f.required) throw badRequest(`${josa(f.label, '을', '를')} 적어 주세요.`); continue; }
    if (f.type === 'number') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 65535) throw badRequest(`${josa(f.label, '은', '는')} 1부터 65535 사이의 숫자여야 합니다.`);
      out[f.key] = n;
      continue;
    }
    const s = String(v);
    if (f.options && !f.options.includes(s)) throw badRequest(`${josa(f.label, '을', '를')} 목록에서 골라 주세요.`);
    if (s.length > (f.type === 'textarea' ? 20_000 : 500)) throw badRequest(`${josa(f.label, '이', '가')} 너무 깁니다.`);
    // eslint-disable-next-line no-control-regex
    if (f.type === 'text' && /[\u0000-\u001f]/.test(s)) throw badRequest(`${f.label}에 쓸 수 없는 글자가 있습니다.`);
    out[f.key] = s;
  }
  if (kind === 'rest') {
    let u: URL;
    try { u = new URL(String(out.url)); } catch { throw badRequest('기본 주소는 https://로 시작하는 주소여야 합니다.'); }
    if (u.username || u.password) throw badRequest('주소 안에 아이디나 비밀번호를 넣지 말고 인증 칸에 적어 주세요.');
  }
  return out;
}

/**
 * 비밀번호를 비워 보내면 저장된 것을 쓴다. 다만 접속하는 곳이나 사용자가 달라졌으면 다시 입력하게 한다.
 * 그러지 않으면 주소만 자기 서버로 바꿔 저장된 비밀번호를 받아 낼 수 있다.
 */
function secretFor(ctx: AppContext, old: ConnectorRow | null, kind: ConnectorKind, config: ConnectorConfig, secret: string | null | undefined): string | null {
  if (secret) return secret;
  if (!old?.secret) return null;
  const was = JSON.parse(old.config) as ConnectorConfig;
  if (old.kind !== kind || SECRET_BOUND.some((k) => String(was[k] ?? '') !== String(config[k] ?? ''))) throw badRequest('접속 주소나 사용자를 바꾸면 비밀번호를 다시 입력해야 합니다.');
  return unsealed(ctx, old.secret);
}
function unsealed(ctx: AppContext, sealed: string): string {
  try { return ctx.unseal(sealed); } catch { throw badRequest('저장된 비밀번호를 풀지 못했습니다. 연결 설정에서 비밀번호를 다시 입력해 주세요.'); }
}
const cleanName = (s: string): string => { const n = s.trim(); if (!n || n.length > 100) throw badRequest('연결 이름은 1자에서 100자 사이로 적어 주세요.'); return n; };

export function createConnector(ctx: AppContext, input: ConnectorInput, by: User | null): ConnectorRow {
  const config = cleanConfig(input.kind, input.config);
  const name = cleanName(input.name);
  const id = ctx.newId('CN');
  const test = testedIn(ctx.sys).get(testKey(input.kind, input.entity_code, config, input.secret));
  ctx.sys.run('INSERT INTO connectors (id, entity_code, name, kind, config, secret, schedule, status, message, last_test_at, created_by, created_at) VALUES (:id, :entity, :name, :kind, :config, :secret, :schedule, :status, :message, :test, :by, :at)', {
    id, entity: input.entity_code, name, kind: input.kind, config: JSON.stringify(config), secret: input.secret ? ctx.seal(input.secret) : null, schedule: checkSchedule(input.schedule), status: '미확인', message: test?.message ?? null, test: test?.at ?? null, by: by?.id ?? null, at: ctx.now(),
  });
  return findConnector(ctx, id);
}

export function updateConnector(ctx: AppContext, c: ConnectorRow, input: ConnectorInput): ConnectorRow {
  if (input.entity_code !== c.entity_code || input.kind !== c.kind) throw badRequest('법인과 연결 종류는 바꿀 수 없습니다. 새 연결을 만들어 주세요.');
  const config = cleanConfig(c.kind, input.config);
  // 파일 이름 목록은 화면이 고치는 값이 아니다
  if (c.kind === 'file') config.files = (JSON.parse(c.config) as ConnectorConfig).files;
  const secret = secretFor(ctx, c, c.kind, config, input.secret);
  // 앞의 코드로 거르던 표가 남으면 다른 회사의 자료를 계속 받는다
  const [was, code] = [companyOf(c), companyIn(config)];
  if (was !== code) {
    if (runningIn(ctx.sys).has(c.id)) throw conflict('자료를 받고 있어 회사 코드를 바꿀 수 없습니다. 끝난 뒤 다시 해 주세요.');
    saveMappings(ctx, c, mappingsOf(ctx, c.id).map((m) => recode(m, was, code)), { sure: true });
  }
  ctx.sys.run('UPDATE connectors SET name = :name, config = :config, secret = :secret, schedule = :schedule WHERE id = :id', { id: c.id, name: cleanName(input.name), config: JSON.stringify(config), secret: input.secret ? ctx.seal(input.secret) : secret ? c.secret : null, schedule: checkSchedule(input.schedule) });
  return findConnector(ctx, c.id);
}

export function removeConnector(ctx: AppContext, c: ConnectorRow): void {
  if (runningIn(ctx.sys).has(c.id)) throw conflict('지금 수집하고 있어 지울 수 없습니다. 끝난 뒤 다시 해 주세요.');
  ctx.sys.tx(() => {
    for (const t of ['connector_mappings', 'sync_runs', 'upload_files']) ctx.sys.run(`DELETE FROM ${t} WHERE connector_id = :id`, { id: c.id });
    ctx.sys.run('DELETE FROM connectors WHERE id = :id', { id: c.id });
  });
}

// ───────────── 원천 열기 ─────────────

async function open(ctx: AppContext, c: { id: string | null; entity_code: string; kind: ConnectorKind; config: ConnectorConfig }, secret: string | null): Promise<SourceConnection> {
  if (c.kind === 'sample') {
    const e = ctx.mart.get<{ entity_code: string; erp_system: string | null; parent_code: string | null }>('SELECT entity_code, erp_system, parent_code FROM entities WHERE entity_code = :e', { e: c.entity_code });
    if (!e) throw notFound('등록되지 않은 법인입니다.');
    return openSample(ctx.mart, e);
  }
  if (c.kind === 'file') {
    const files = ctx.sys.all<{ name: string; data: unknown }>('SELECT name, data FROM upload_files WHERE connector_id = :id ORDER BY name', { id: c.id }).map((f): UploadedFile => ({ name: f.name, data: f.data as Uint8Array }));
    if (!files.length) throw badRequest('올린 파일이 없습니다. CSV나 엑셀 파일을 먼저 올려 주세요.');
    return openFiles(files);
  }
  if (ctx.mode === 'demo') throw badRequest(DEMO_ONLY);
  if (!ctx.drivers.available().includes(c.kind)) throw badRequest(`이 서버에서는 ${KIND[c.kind].label} 연결을 쓸 수 없습니다.`);
  return ctx.drivers.open(c.kind, c.config, secret);
}

/** 연결을 열어 일을 하고 꼭 닫는다 */
export async function withSource<T>(ctx: AppContext, c: ConnectorRow, work: (s: SourceConnection) => Promise<T>): Promise<T> {
  const s = await open(ctx, { ...c, config: JSON.parse(c.config) as ConnectorConfig }, c.secret ? unsealed(ctx, c.secret) : null);
  try { return await work(s); } finally { await s.close(); }
}

/** 저장하기 전에 성공한 접속 시험. 같은 설정으로 저장하면 그 시각을 옮겨 적는다 */
const tested = new WeakMap<Db, Map<string, { at: string; message: string }>>();
const testedIn = (sys: Db): Map<string, { at: string; message: string }> => { let m = tested.get(sys); if (!m) { m = new Map(); tested.set(sys, m); } return m; };
/** 비밀번호를 기억해 두지 않으려고 짧은 값으로 줄여 견준다 */
function testKey(kind: ConnectorKind, entity: string, config: ConnectorConfig, secret: string | null | undefined): string {
  let h = 2166136261;
  for (const ch of secret ?? '') h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return JSON.stringify([kind, entity, config, h]);
}

export interface TestResult { ok: boolean; version?: string; message: string; ms: number }

/** 저장하지 않은 설정으로도 시험한다. saved를 주면 비어 있는 비밀번호를 저장된 것으로 채운다 */
export async function testConnection(ctx: AppContext, input: { kind: ConnectorKind; config: ConnectorConfig; secret?: string | null; entity_code?: string }, saved: ConnectorRow | null): Promise<TestResult> {
  const from = Date.now();
  let result: TestResult;
  try {
    if (ctx.mode === 'demo' && !KIND[input.kind].demo) throw badRequest(DEMO_ONLY);
    const config = cleanConfig(input.kind, input.config);
    const secret = secretFor(ctx, saved, input.kind, config, input.secret);
    const entity_code = saved?.entity_code ?? input.entity_code;
    if (!entity_code && input.kind === 'sample') throw badRequest('법인을 먼저 골라 주세요.');
    const s = await open(ctx, { id: saved?.id ?? null, entity_code: entity_code ?? '', kind: input.kind, config }, secret);
    try {
      const { version } = await s.ping();
      const n = (await s.tables()).length;
      result = { ok: true, version, message: n ? `접속했습니다. ${version}에서 표 ${n}개를 읽을 수 있습니다.` : '접속했지만 읽을 수 있는 표가 없습니다. 스키마 이름과 조회 권한을 확인해 주세요.', ms: 0 };
      if (!saved && entity_code) {
        const kept = testedIn(ctx.sys);
        if (kept.size >= 50) kept.delete(kept.keys().next().value!);
        kept.set(testKey(input.kind, entity_code, config, input.secret), { at: ctx.now(), message: result.message });
      }
    } finally { await s.close(); }
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(e);
    result = { ok: false, message: e instanceof ApiError ? e.message : '접속하는 중에 문제가 생겼습니다. 설정을 확인하고 다시 해 주세요.', ms: 0 };
  }
  result.ms = Date.now() - from;
  // 저장된 설정 그대로 시험했을 때만 결과를 남긴다
  if (saved && !input.secret && sameConfig(saved, input)) {
    ctx.sys.run("UPDATE connectors SET last_test_at = :at, status = CASE WHEN status = '수집중' THEN status WHEN :ok = 1 THEN CASE WHEN status IN ('미확인', '오류') THEN '정상' ELSE status END ELSE '오류' END, message = :message WHERE id = :id", { id: saved.id, at: ctx.now(), ok: result.ok ? 1 : 0, message: result.message });
  }
  return result;
}
function sameConfig(saved: ConnectorRow, input: { kind: ConnectorKind; config: ConnectorConfig }): boolean {
  if (saved.kind !== input.kind) return false;
  try {
    const { files: _, ...was } = JSON.parse(saved.config) as ConnectorConfig;
    return JSON.stringify(was) === JSON.stringify(cleanConfig(input.kind, input.config));
  } catch { return false; }
}

// ───────────── 파일 올리기 ─────────────

function fromBase64(s: string): Uint8Array {
  let bin: string;
  try { bin = atob(s.replace(/^data:[^,]*,/, '')); } catch { throw badRequest('파일을 읽지 못했습니다. 다시 올려 주세요.'); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** 시트의 이름은 파일 이름에서 확장자를 뺀 것이라 '지급내역.csv'와 '지급내역.xlsx'가 서로를 가린다. 뒤에 올린 것은 이름에 종류를 붙여 따로 둔다 */
function tellKinds(files: UploadedFile[], stored: string[]): UploadedFile[] {
  const taken = new Map(stored.map((name) => [stem(name), name]));
  return files.map((f) => {
    const type = extension(f.name);
    const apart = `${stem(f.name)}(${type}).${type}`;
    const hit = taken.get(stem(f.name));
    const name = taken.has(stem(apart)) ? apart : !hit ? f.name : extension(hit) === type ? hit : apart;
    taken.set(stem(name), name);
    return { ...f, name };
  });
}

/**
 * 같은 법인에 같은 이름의 파일 연결이 있으면 매핑은 그대로 두고 파일만 새것으로 바꾼다. 달마다 새 파일을 올리는 회사를 위해서다.
 * 이름이 같아도 앞 파일의 거래가 새 파일의 기간에 거의 다 들어 있지 않으면 바꾸지 않고 함께 둔 채 어떻게 할지 묻는다. 지난달 거래가 사라지면 그 알림까지 닫힌다
 */
export async function uploadFiles(ctx: AppContext, input: { entity_code: string; name: string; files: { name: string; data: string }[] }, by: User | null): Promise<{ row: ConnectorRow; fresh: FreshSheet[]; /** 읽지 않은 숨긴 시트 */ hidden: string[] }> {
  if (!input.files.length) throw badRequest('파일을 하나 이상 골라 주세요.');
  if (input.files.length > 20) throw badRequest('파일은 한 번에 20개까지 올릴 수 있습니다.');
  let files = input.files.map((f): UploadedFile => {
    const name = f.name.split(/[/\\]/).pop()!.normalize('NFC').trim().slice(0, 200);
    if (!FILE_TYPES.includes(extension(name))) throw badRequest(`${name}: CSV, TSV, TXT, XLSX 파일만 올릴 수 있습니다. 옛 엑셀(xls)은 xlsx로 저장해 주세요.`);
    if (f.data.length > FILE_LIMIT * 1.4) throw badRequest(`${name}: 파일 하나는 20MB까지 올릴 수 있습니다. 기간을 나눠 올려 주세요.`);
    const data = fromBase64(f.data);
    if (data.length > FILE_LIMIT) throw badRequest(`${name}: 파일 하나는 20MB까지 올릴 수 있습니다. 기간을 나눠 올려 주세요.`);
    if (!data.length) throw badRequest(`${name}: 빈 파일입니다.`);
    return { name, data };
  });
  if (new Set(files.map((f) => f.name)).size < files.length) throw badRequest('이름이 같은 파일이 있습니다. 이름을 다르게 해 주세요.');
  const name = cleanName(input.name);
  const same = ctx.sys.get<ConnectorRow>("SELECT * FROM connectors WHERE entity_code = :e AND kind = 'file' AND name = :name", { e: input.entity_code, name });
  files = tellKinds(files, same ? fileList(ctx, same).map((f) => f.name) : []);
  const hidden: string[] = [];
  let tables = await readFiles(files, hidden);
  if (!tables.length) throw badRequest('파일에서 표를 찾지 못했습니다. 열 이름이 적힌 줄과 그 아래의 자료가 있는지 확인해 주세요.');

  const apart = same ? await otherPeriods(ctx, same, files, tables) : new Map<string, Apart>();
  if (apart.size) {
    files = files.map((f) => ({ ...f, name: apart.get(f.name)?.name ?? f.name }));
    tables = await readFiles(files);
  }
  const row = ctx.sys.tx(() => {
    const c = same ?? createConnector(ctx, { entity_code: input.entity_code, name, kind: 'file', config: {} }, by);
    for (const f of files) {
      ctx.sys.run('DELETE FROM upload_files WHERE connector_id = :c AND name = :name', { c: c.id, name: f.name });
      ctx.sys.run('INSERT INTO upload_files (id, connector_id, name, data, uploaded_at) VALUES (:id, :c, :name, :data, :at)', { id: ctx.newId('UF'), c: c.id, name: f.name, data: f.data, at: ctx.now() });
    }
    const all = ctx.sys.all<{ name: string }>('SELECT name FROM upload_files WHERE connector_id = :c ORDER BY name', { c: c.id }).map((r) => r.name);
    const config = { ...(JSON.parse(c.config) as ConnectorConfig), files: all.join(', ') };
    ctx.sys.run("UPDATE connectors SET config = :config, status = CASE WHEN status = '수집중' THEN status ELSE '정상' END, message = :message, last_test_at = :at WHERE id = :id", { id: c.id, config: JSON.stringify(config), message: `파일 ${files.length}개에서 표 ${tables.length}개를 읽었습니다.`, at: ctx.now() });
    return findConnector(ctx, c.id);
  });
  const fresh = await freshSheets(ctx, row, tables.map((t) => t.name));
  for (const [file, x] of apart) for (const f of fresh) if (stem(f.table.split('/')[0]) === stem(x.name)) f.apart = { file, was: x.was, now: x.now };
  return { row, fresh, hidden };
}

const stem = (file: string): string => file.replace(/\.(csv|tsv|txt|xlsx)$/i, '');
/** 이 파일에서 나온 시트인지. 엑셀에 시트가 여럿이면 '파일/시트'다 */
const sheetOf = (file: string) => (sheet: string): boolean => sheet === stem(file) || sheet.startsWith(`${stem(file)}/`);
const fileList = (ctx: AppContext, c: ConnectorRow) => ctx.sys.all<{ name: string; size: number; uploaded_at: string }>('SELECT name, length(data) AS size, uploaded_at FROM upload_files WHERE connector_id = :id ORDER BY name', { id: c.id });
const filesOf = (ctx: AppContext, c: ConnectorRow): SourceFile[] => { const list = mappingsOf(ctx, c.id).filter((m) => m.enabled); return fileList(ctx, c).map((f) => ({ ...f, used: list.filter((m) => sourcesOf(m).some(sheetOf(f.name))).map((m) => m.target) })); };

/** 올린 파일 하나를 지운다. 이 파일에서 받던 표는 남은 파일만 읽는다. 이미 받은 자료는 다음 수집 때 빠진다 */
export function dropFile(ctx: AppContext, c: ConnectorRow, given: string): void {
  // 맥에서 온 이름은 한글이 자모로 풀려 있다
  const name = given.normalize('NFC');
  const files = c.kind === 'file' ? fileList(ctx, c).map((f) => f.name) : [];
  if (!files.includes(name)) throw notFound('찾는 파일이 없습니다. 이미 지웠을 수 있습니다.');
  if (files.length === 1) throw badRequest('하나뿐인 파일은 지울 수 없습니다. 새 파일을 먼저 올리거나 연결을 지워 주세요.');
  if (runningIn(ctx.sys).has(c.id)) throw conflict('자료를 받고 있습니다. 끝난 뒤 다시 해 주세요.');
  const gone = sheetOf(name);
  const next = mappingsOf(ctx, c.id).map((m) => dropSheets(m, gone));
  const lost = (m: TableMapping): boolean => !m.source || !!m.lookups?.some((l) => !l.source);
  const stuck = next.filter((m) => m.enabled && lost(m));
  if (stuck.length) throw badRequest(`이 파일을 지우면 ${stuck.map((m) => TABLE[m.target].label).join(', ')}에 받을 자료가 없습니다. 같은 이름의 새 파일을 올려 바꾸거나, 열 맞추기에서 그 표를 먼저 빼 주세요.`);
  ctx.sys.tx(() => {
    ctx.sys.run('DELETE FROM upload_files WHERE connector_id = :id AND name = :name', { id: c.id, name });
    const config = { ...(JSON.parse(c.config) as ConnectorConfig), files: files.filter((f) => f !== name).join(', ') };
    ctx.sys.run('UPDATE connectors SET config = :config, unused = :unused WHERE id = :id', { id: c.id, config: JSON.stringify(config), unused: listed(listOf(c.unused).filter((x) => !gone(x))) });
  });
  // 받지 않기로 꺼 둔 표는 파일과 함께 빠지지만, 이미 받은 자료는 그대로 둔다
  saveMappings(ctx, c, next.filter((m) => !lost(m)), { sure: true, keepRows: true });
}

/** 이름들을 적어 둔 칸. 비었으면 null */
const listOf = (text: string | null): string[] => (text ? JSON.parse(text) as string[] : []);
const listed = (list: string[]): string | null => (list.length ? JSON.stringify([...new Set(list)]) : null);

/** 받는 표와 같은 자료로 보이지만 쓰지 않기로 한 시트를 적어 둔다. 적어 두지 않으면 수집할 때마다 빠졌다고 알린다 */
export function setUnused(ctx: AppContext, c: ConnectorRow, sheets: string[], off: boolean): void {
  const now = listOf(findConnector(ctx, c.id).unused).filter((x) => !sheets.includes(x));
  ctx.sys.run('UPDATE connectors SET unused = :unused WHERE id = :id', { id: c.id, unused: listed(off ? [...now, ...sheets] : now) });
}

/** 이미 받는 표와 같은 자료로 보이지만 받지 않은 파일. 수집은 잘 끝나도 이 파일의 거래는 점검하지 않으므로 알린다. 이름이 다른 회사인 시트는 읽지 않는 것이 맞으므로 그렇다고만 적는다 */
async function leftOut(s: SourceConnection, mappings: TableMapping[], unused: string[], who: Company): Promise<LoadCheck[]> {
  const tables = await s.tables();
  const used = new Set([...mappings.flatMap(sourcesOf), ...unused]);
  const heads = await headsOf(s, tables);
  const away = awayIn(heads, who);
  const rest = tables.filter((t) => !used.has(t.name) && t.rows !== 0);
  const others = rest.filter((t) => away.has(t.name)).map((t) => `'${t.name}'`);
  const missed = rest.filter((t) => !away.has(t.name)).flatMap((t): LoadCheck[] => {
    const { same: [same], like } = kinsOf(mappings, heads, t.name);
    const say = (target: string, detail: string): LoadCheck[] => [{ table: target, label: TABLE[target].label, name: '받지 않은 파일', status: '주의', detail }];
    if (same) return say(same.target, `${josa(`'${t.name}'`, '은', '는')} 지금 받는 ${josa(`'${same.source}'`, '과', '와')} 열 이름이 같지만 어디에 쓸지 정하지 않아 읽지 않았습니다. '맞춘 표 고치기'에서 '함께 받기'나 '쓰지 않기'를 눌러 주세요.`);
    return like ? say(like.target, `${josa(`'${t.name}'`, '은', '는')} ${josa(`'${like.source}'`, '과', '와')} 같은 자료로 보이지만 ${josa(like.lack.join(', '), '이', '가')} 없어 함께 받지 않았습니다. 이 파일만 새 연결로 올리고, 여기에 올린 것은 지워 주세요.`) : [];
  });
  return [...missed, ...(others.length ? [{ table: '', label: '파일', name: '다른 회사의 시트', status: '통과' as const, detail: `이름에 다른 회사가 적힌 ${josa(`${others.slice(0, 4).join(', ')}${others.length > 4 ? ` 등 ${int(others.length)}개` : ''}`, '은', '는')} 읽지 않았습니다.` }] : [])];
}
interface Apart { name: string; was: string; now: string }
const months = (p: [string, string]): string => [...new Set(p.map((d) => d.slice(0, 7)))].join('~');

/** 앞 파일의 거래가 이만큼은 새 파일의 기간 안에 있어야 고쳐 내려받은 같은 파일로 보고 바꾼다 */
const COVERED = 0.9;
/** 이름이 같은 앞 파일과 기간이 다른 파일과, 함께 둘 때 쓸 이름('지급내역 2026-12.csv'). 새것만 더하는 표는 앞 파일이 없어도 자료가 남으므로 그냥 바꾼다 */
async function otherPeriods(ctx: AppContext, c: ConnectorRow, files: UploadedFile[], tables: MemoryTable[]): Promise<Map<string, Apart>> {
  const out = new Map<string, Apart>();
  const list = mappingsOf(ctx, c.id).filter((m) => m.enabled && m.mode === 'replace');
  const style = styleOf(entityOf(ctx, c.entity_code));
  for (const f of files) {
    const of = tables.filter((t) => t.name === stem(f.name) || t.name.startsWith(`${stem(f.name)}/`));
    // 전표일자는 함께 읽는 머리 시트에 적혀 있기도 하다('머리.전표일자')
    const uses = of.flatMap((t) => list.flatMap((m) => {
      const x = m.columns[TABLE[m.target].dateColumn ?? ''];
      const from = x?.from?.[0];
      if (!from) return [];
      const head = m.lookups?.find((l) => [l.source, ...(l.more ?? [])].includes(t.name) && from.startsWith(`${l.as ?? l.source}.`));
      const column = [m.source, ...(m.more ?? [])].includes(t.name) ? from : head && from.slice((head.as ?? head.source).length + 1);
      return column && t.columns.some((k) => k.name === column) ? [{ t, column, order: x.order }] : [];
    }));
    const old = uses.length ? ctx.sys.get<{ data: unknown }>('SELECT data FROM upload_files WHERE connector_id = :c AND name = :name', { c: c.id, name: f.name }) : undefined;
    if (!old) continue;
    const was = new Map((await readFiles([{ name: f.name, data: old.data as Uint8Array }])).map((t) => [t.name, t]));
    const days = (t: MemoryTable | undefined, u: (typeof uses)[number]): string[] => (t?.rows ?? []).flatMap((r) => parseDate(r[u.column], { ...style, order: u.order }) || []).sort();
    const known = uses.map((u): [string[], string[]] => [days(was.get(u.t.name), u), days(u.t, u)]).filter(([a, b]) => a.length && b.length);
    // 시트가 여럿이면 기간을 아는 시트가 모두 다른 기간일 때만 다른 기간의 파일로 본다
    if (!known.length || known.some(([a, b]) => a.filter((d) => d >= b[0] && d <= b.at(-1)!).length >= a.length * COVERED)) continue;
    const span = (i: 0 | 1): string => months([known.map((p) => p[i][0]).sort()[0], known.map((p) => p[i].at(-1)!).sort().at(-1)!]);
    out.set(f.name, { name: `${stem(f.name)} ${span(1)}.${extension(f.name)}`, was: span(0), now: span(1) });
  }
  return out;
}

/** 올린 시트 가운데 아직 어느 표에도 쓰이지 않는 것. 열 이름이 이미 맞춘 표와 같으면 그 표를 함께 알려 준다 */
async function freshSheets(ctx: AppContext, c: ConnectorRow, uploaded: string[]): Promise<FreshSheet[]> {
  const mappings = mappingsOf(ctx, c.id);
  if (!mappings.length) return [];
  return withSource(ctx, c, async (s) => {
    const used = new Set([...mappings.flatMap(sourcesOf), ...listOf(c.unused)]);
    const tables = await s.tables();
    const heads = await headsOf(s, tables);
    const away = awayIn(heads, whoOf(ctx, c));
    return tables.filter((t) => uploaded.includes(t.name) && !used.has(t.name)).map((t): FreshSheet => ({ table: t.name, rows: Number(t.rows ?? 0), ...(away.has(t.name) ? { same: [], away: true } : kinsOf(mappings, heads, t.name)) }));
  });
}
const headsOf = async (s: SourceConnection, tables: SourceTable[]): Promise<Heads> => {
  const heads: Heads = new Map();
  for (const table of tables) heads.set(table.name, { table, names: (await s.columns(table.name)).map((x) => x.name) });
  return heads;
};
/** 이름을 보면 다른 회사의 것인 시트. 이어 받으라고 권하지 않는다 */
const awayIn = (heads: Heads, who: Company): Set<string> => awaySheets([...heads].filter(([, h]) => h.table.kind === 'sheet').map(([name, h]) => ({ name, head: [...h.names].sort().join('\n') })), who);
/** 이어 받을 수 있는 표와, 같은 자료로 보이지만 읽는 열이 없어 이어 받을 수 없는 표 */
function kinsOf(mappings: TableMapping[], heads: Heads, sheet: string): Kin {
  const kin = kinOf(mappings, heads, sheet);
  const like = kin.find((k) => k.lack.length);
  return { same: kin.filter((k) => !k.lack.length).map(({ target, source, extra }) => ({ target, source, ...(extra.length ? { extra } : {}) })), ...(like ? { like: { target: like.target, source: like.source, lack: like.lack } } : {}) };
}

// ───────────── 표와 매핑 ─────────────

const entityOf = (ctx: AppContext, code: string) => {
  const e = ctx.mart.get<{ entity_code: string; currency: string; timezone: string; country: string; entity_name: string; short_name: string | null }>("SELECT entity_code, coalesce(currency, 'KRW') AS currency, coalesce(timezone, 'Asia/Seoul') AS timezone, coalesce(country, 'KR') AS country, entity_name, short_name FROM entities WHERE entity_code = :code", { code });
  if (!e) throw notFound('등록되지 않은 법인입니다.');
  const rivals = ctx.mart.all<{ entity_name: string; short_name: string | null }>('SELECT entity_name, short_name FROM entities WHERE entity_code <> :code', { code }).flatMap((x) => [x.entity_name, x.short_name]);
  return { ...e, names: [e.entity_name, e.short_name].filter((x): x is string => !!x), /** 등록해 둔 다른 법인의 이름들 */ rivals: rivals.filter((x): x is string => !!x) };
};
const companyIn = (config: ConnectorConfig): string | undefined => { const v = config.company; return v ? String(v) : undefined; };
const companyOf = (c: ConnectorRow): string | undefined => companyIn(JSON.parse(c.config) as ConnectorConfig);
/** 이 연결이 읽을 회사를 가려내는 데 쓰는 것 모두 */
const whoOf = (ctx: AppContext, c: ConnectorRow): Company => { const { names, rivals } = entityOf(ctx, c.entity_code); return { code: companyOf(c), names, rivals }; };

export const sourceTables = (ctx: AppContext, c: ConnectorRow): Promise<SourceTable[]> => withSource(ctx, c, async (s) => (await s.tables()).slice(0, MAX_TABLES));
export const sourceColumns = (ctx: AppContext, c: ConnectorRow, table: string): Promise<SourceColumn[]> => withSource(ctx, c, (s) => s.columns(table));
export const suggestMappings = (ctx: AppContext, c: ConnectorRow, only?: string[], to?: string): Promise<TableMapping[]> => withSource(ctx, c, (s) => automap(s, { entity: entityOf(ctx, c.entity_code), company: companyOf(c), only, to }));

/** 수집하기 전에 매핑이 말이 되는지 본다 */
export function checkMapping(m: TableMapping): void {
  const t = SOURCE_TABLES.find((x) => x.name === m.target);
  if (!t) throw badRequest('수집할 수 없는 표가 들어 있습니다. 표를 다시 골라 주세요.');
  for (const name of Object.keys(m.columns)) if (!t.columns.some((c) => c.name === name)) throw badRequest(`${t.label} 표에 '${name}' 열이 없습니다.`);
  const has = (name: string): boolean => { const x = m.columns[name]; return !!x && (!!x.from?.length || (x.value != null && x.value !== '') || x.transform === 'fx_krw'); };
  const empty = t.columns.filter((c) => c.name !== 'entity_code' && (t.key.includes(c.name) || c.required) && !has(c.name));
  if (m.enabled && empty.length) throw badRequest(`${t.label}에 넣을 열 가운데 ${josa(empty.map((c) => c.label).join(', '), '이', '가')} 비어 있습니다. 원천 열을 골라 주세요.`);
  if (m.enabled && m.mode === 'append' && !m.watermarkColumn) throw badRequest(`${t.label}에서 새것을 가려낼 열을 골라 주세요.`);
  for (const [name, x] of Object.entries(m.columns)) {
    const label = t.columns.find((c) => c.name === name)!.label;
    if (x.transform === 'made') {
      if (!canMake(t, name) || m.pair) throw badRequest(`${t.label}의 ${josa(label, '은', '는')} 지어 붙일 수 없습니다. 원천 열을 골라 주세요.`);
      // 똑같은 거래가 두 건이면 나온 차례로 번호를 가른다. 그 가운데 뒤의 것만 읽으면 앞의 것과 번호가 같아진다
      if (m.mode === 'append' && !x.from?.includes(m.watermarkColumn!)) throw badRequest(`${josa(label, '을', '를')} 지어 붙일 때 새것을 가려낼 열은 번호를 짓는 데 쓴 열(${x.from?.join(', ')})만 고를 수 있습니다. 다른 열을 쓰려면 '전부 새로 받기'로 바꿔 주세요.`);
    } else if ((x.transform === 'side' || x.transform === 'either' || x.transform === 'fx_either') && x.from?.length !== 2) throw badRequest(`${t.label}의 ${josa(label, '은', '는')} 출금 열과 입금 열을 모두 골라 주세요.`);
  }
  const names = (m.lookups ?? []).map((l) => l.as ?? l.source);
  if (new Set(names).size < names.length) throw badRequest(`${t.label}에 같은 표를 두 번 붙이려면 별명을 다르게 적어 주세요.`);
  if ((m.lookups ?? []).some((l) => !Object.keys(l.on).length)) throw badRequest(`${t.label}에 붙일 표를 잇는 열이 비어 있습니다.`);
  const made = Object.values(m.columns).flatMap((x) => x.from ?? []).find((f) => isPaired(f));
  if (!m.pair) { if (made) throw badRequest(`${t.label}에서 '${made}'는 차변 줄과 대변 줄을 묶을 때만 고를 수 있습니다. 원천 열을 다시 골라 주세요.`); return; }
  const { debit, credit, side, down, entry } = m.pair;
  if (m.target !== 'journal_entries') throw badRequest(`차변 줄과 대변 줄을 묶는 것은 ${TABLE.journal_entries.label}에서만 할 수 있습니다.`);
  if (!entry.length || !debit || !credit || (side && (!side.column || !wordsOf(side.debit).length || !wordsOf(side.credit).length || wordsOf(side.debit).some((v) => wordsOf(side.credit).includes(v))))) throw badRequest('차변 줄과 대변 줄을 묶으려면 전표번호와 금액이 적힌 열을 골라 주세요. 차변인지 대변인지 적힌 열을 골랐으면 두 값도 서로 다르게 적어 주세요.');
  const wrong = Object.entries(m.columns).find(([name, x]) => (x.from ?? []).slice(0, 1).some((f) => !canHold(m, name, f)));
  if (wrong) throw badRequest(`차변 줄과 대변 줄을 묶을 때 ${t.columns.find((c) => c.name === wrong[0])!.label}에는 '${wrong[1].from![0]}'를 넣을 수 없습니다. 열을 다시 골라 주세요.`);
  if (m.mode !== 'append') return;
  // 줄마다 다른 열로 새것을 가려내면 전표의 일부만 읽어 차변과 대변이 맞지 않게 된다
  if (down) throw badRequest('전표번호가 첫 줄에만 있는 분개장은 새것만 가려 읽을 수 없습니다. 전부 새로 받기로 바꿔 주세요.');
  if (!pairMarks(m).includes(m.watermarkColumn!)) throw badRequest('차변 줄과 대변 줄을 묶을 때 새것을 가려낼 열은 전표일자, 전표번호, 입력일시만 고를 수 있습니다.');
}

/** 원천을 어떻게 읽는지. 확신과 이름만 다른 매핑은 같은 것이다. 날짜 순서와 시각의 자릿수를 어림해 적어 둔 것, 읽지 않기로 확인한 값도 보지 않는다 */
function readsAs(m: TableMapping): string {
  const { origin: _origin, enabled: _enabled, whole: _whole, columns, filter, ...rest } = m;
  const plain = (x: unknown): unknown => (Array.isArray(x) ? x.map(plain) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== false && !(Array.isArray(v) && !v.length)).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, plain(v)])) : x);
  return JSON.stringify(plain({ ...rest, filter: filter?.map(({ skip: _skip, ...f }) => f), columns: Object.fromEntries(Object.entries(columns).map(([k, { confidence, order, clock: _clock, ...x }]) => [k, { ...x, ...(order && (confidence ?? 100) >= 80 ? { order } : {}) }])) }));
}

export function saveMappings(ctx: AppContext, c: ConnectorRow, mappings: TableMapping[], o: { /** 사람이 고친 것이 아니어서 다시 살피지 않는다 */ sure?: boolean; /** 빠진 표의 자료를 지우지 않는다 */ keepRows?: boolean } = {}): void {
  // 수집이 끝나면 읽던 곳의 기준값을 적는다. 그 사이에 읽는 곳을 바꾸면 새 원천의 자료를 이미 받은 것으로 본다
  if (runningIn(ctx.sys).has(c.id)) throw conflict('자료를 받고 있어 저장할 수 없습니다. 끝난 뒤 다시 저장해 주세요.');
  if (!o.sure) mappings.forEach(checkMapping);
  if (new Set(mappings.map((m) => m.target)).size < mappings.length) throw badRequest('표준 표 하나에는 원천 표를 하나만 이을 수 있습니다.');
  const old = new Map(ctx.sys.all<{ target: string; mapping: string; watermark: string | null; tally: string | null }>('SELECT target, mapping, watermark, tally FROM connector_mappings WHERE connector_id = :id', { id: c.id }).map((r) => [r.target, r]));
  const now = new Set(mappings.map((m) => m.target));
  const used = new Set(mappings.flatMap(sourcesOf));
  const row = findConnector(ctx, c.id);
  const gone = [...listOf(row.gone), ...(o.keepRows ? [] : old.keys())].filter((t) => !now.has(t));
  ctx.sys.tx(() => {
    ctx.sys.run('UPDATE connectors SET unused = :unused, gone = :gone WHERE id = :id', { id: c.id, unused: listed(listOf(row.unused).filter((x) => !used.has(x))), gone: listed(gone) });
    ctx.sys.run('DELETE FROM connector_mappings WHERE connector_id = :id', { id: c.id });
    for (const m of mappings) {
      // 읽는 곳이나 기준 열이 바뀌면 지난 기준값은 뜻이 없다. 금액 열이나 단위를 고쳤을 때도 앞서 받은 것이 틀린 값으로 남지 않게 처음부터 다시 받는다
      const was = old.get(m.target);
      const keep = !!was && readsAs(JSON.parse(was.mapping) as TableMapping) === readsAs(m);
      ctx.sys.run('INSERT INTO connector_mappings (connector_id, target, mapping, watermark, tally, updated_at) VALUES (:id, :target, :mapping, :watermark, :tally, :at)', { id: c.id, target: m.target, mapping: JSON.stringify(m), watermark: keep ? was.watermark : null, tally: keep ? was.tally : null, at: ctx.now() });
    }
  });
}

/** 코드값을 살펴볼 때 읽는 행 수. 큰 원천을 끝까지 읽지 않는다 */
const LOOK_ROWS = 5000;
const LOOK_VALUES = 40;
/** 읽을지 말지 사람이 고를 수 있는 값의 수 */
const CHOICES = 200;

/** 저장하기 전에 사람이 확인할 것: 모르는 코드값, 잇지 않은 원천 표, 함께 채우는 다른 연결, 열마다 기대는 지표. code는 화면에서 골랐지만 아직 연결에 저장하지 않은 회사 코드 */
export async function reviewMappings(ctx: AppContext, c: ConnectorRow, mappings: TableMapping[], pii: boolean, code?: string): Promise<MapReview> {
  const e = entityOf(ctx, c.entity_code);
  const others = othersOf(ctx, c);
  return withSource(ctx, c, async (s) => {
    const used = new Set(mappings.flatMap(sourcesOf));
    const tables = await s.tables();
    const values: MapReview['values'] = {};
    const company: MapReview['company'] = {};
    const plants: MapReview['plants'] = {};
    const companies: MapReview['companies'] = {};
    const unread: MapReview['unread'] = {};
    const who = { ...whoOf(ctx, c), ...(code ? { code } : {}) };
    for (const given of mappings.filter((x) => x.enabled && TABLE[x.target])) {
      try {
        const m = await respell(s, given, who.code);
        const note = await askCompany(s, m, who);
        if (note) (companyValues(m).length ? plants : company)[m.target] = note;
        const list = await companiesIn(s, m);
        if (list.length) companies[m.target] = list.slice(0, CHOICES);
        const rows = await unreadRows(s, m, mappings);
        if (rows.length) unread[m.target] = rows.map((x) => ({ ...x, values: x.values.slice(0, CHOICES) }));
      } catch (err) { if (!(err instanceof ApiError)) throw err; }
    }
    for (const m of mappings) {
      // 출금 열과 입금 열로 가른 값은 우리가 정한 말이라 물어볼 것이 없다
      const cols = TABLE[m.target]?.columns.filter((x) => x.enum && x.name !== 'entity_code' && m.columns[x.name]?.from?.length && m.columns[x.name].transform !== 'side') ?? [];
      if (!m.enabled || !cols.length) continue;
      const isTotal = totalsIn(TABLE[m.target], m);
      const seen = new Map(cols.map((x) => [x.name, new Map<string, number>()]));
      try {
        for await (const part of joinedRows(s, m, { batch: LOOK_ROWS, limit: LOOK_ROWS })) {
          for (const [i, get] of part.rows.entries()) if (m.once || !isTotal(get, part.mains[i])) for (const x of cols) {
            const list = m.columns[x.name].from!.map((f) => toText(get(f)) ?? '');
            if (list.every((v) => !v)) continue;
            const v = list.join('|').slice(0, 300);
            const n = seen.get(x.name)!;
            n.set(v, (n.get(v) ?? 0) + 1);
          }
        }
      } catch (err) { if (!(err instanceof ApiError)) throw err; continue; } // 열이 사라진 표는 미리 보기가 까닭을 알린다
      values[m.target] = Object.fromEntries(cols.filter((x) => pii || !x.pii).map((x) => [x.name, [...seen.get(x.name)!].sort((a, b) => b[1] - a[1]).slice(0, LOOK_VALUES).map(([value, n]) => ({ value, n }))]));
    }
    // DB의 표는 수만 개일 수 있어 열까지 견주지 않는다
    const heads = c.kind === 'file' ? await headsOf(s, tables) : new Map() as Heads;
    const away = awayIn(heads, who);
    const off = new Set(listOf(c.unused));
    return {
      values, company, plants, companies, unread, needs: columnNeeds(), currency: e.currency,
      unused: tables.filter((t) => !used.has(t.name)).slice(0, 500).map((t) => ({ name: t.name, label: t.label, rows: t.rows ?? null, guess: guessTarget(t), ...(off.has(t.name) ? { off: true } : {}), ...(away.has(t.name) ? { away: true } : heads.size ? kinsOf(mappings, heads, t.name) : {}) })),
      shared: Object.fromEntries([...others].map(([target, list]) => [target, list.map((x) => x.name)])),
    };
  });
}

export interface Preview { columns: ResultColumn[]; rows: SqlValue[][]; issues: string[] }

export function preview(ctx: AppContext, c: ConnectorRow, given: TableMapping, pii: boolean): Promise<Preview> {
  checkMapping({ ...given, enabled: true });
  const t = TABLE[given.target];
  const issues = new Map<string, { n: number; example: string }>();
  const entity = entityOf(ctx, c.entity_code);
  return withSource(ctx, c, async (raw) => {
    const m = await respell(raw, given, companyOf(c));
    const { source: s } = await plainNumbers(raw, m, entity.country);
    const settled = await settleClocks(s, t, withOrders(m, await settleDates(s, t, m, entity.country)));
    const convert = compileRow(t, settled.columns, {
      entity, rate: rateFinder(ctx.mart.all('SELECT month, currency, rate_krw FROM fx_rates')),
      issue: (text, example = '') => { const x = issues.get(text); if (x) x.n += 1; else issues.set(text, { n: 1, example: example.slice(0, 40) }); },
    });
    const isTotal = totalsIn(t, m);
    const shown = t.columns.map((col, i) => ({ col, i })).filter(({ col }) => m.columns[col.name] || col.name === 'entity_code');
    const rows: SqlValue[][] = [];
    for await (const part of joinedRows(s, m, { batch: PREVIEW_ROWS, limit: PREVIEW_ROWS })) {
      for (const [i, get] of part.rows.entries()) {
        if (!m.once && isTotal(get, part.mains[i])) continue;
        rows.push(convert(get));
      }
    }
    const notes = [...issues].map(([text, x]) => `${text}. ${x.n}건이며 예를 들면 '${x.example}'입니다.`);
    const loose = await askCompany(s, m, whoOf(ctx, c));
    if (loose) notes.unshift(loose);
    if (!rows.length) notes.push('조건에 맞는 자료가 없습니다. 원천 표와 회사 코드를 확인해 주세요.');
    for (const { col, i } of shown) if (rows.length && (col.required || t.key.includes(col.name)) && rows.some((r) => r[i] == null)) notes.push(`${josa(col.label, '이', '가')} 비어 있는 행이 있습니다. 이런 행은 수집할 때 건너뜁니다.`);
    const mask = (v: SqlValue): SqlValue => ctx.mart.get<{ v: SqlValue }>('SELECT mask_pii(:v) AS v', { v })?.v ?? null;
    return { columns: shown.map(({ col }) => ({ name: col.name, label: col.label, format: formatOf(col.type) })), rows: rows.map((r) => shown.map(({ col, i }) => (col.pii && !pii ? mask(r[i]) : r[i]))), issues: notes };
  });
}

// ───────────── 수집 ─────────────

/** 자료를 가져와 표준 표를 바꾸고, 그 법인의 위험을 다시 탐지한다 */
export async function syncConnector(ctx: AppContext, id: string, o: { by?: User | null; ip?: string | null; trigger: '직접 실행' | '예약'; /** 자료가 크게 줄어든 것을 사람이 확인했다 */ allowDrop?: boolean; /** 새것만 더하는 표도 처음부터 다시 받는다 */ full?: boolean; send?: (e: SyncEvent) => void }): Promise<SyncRun> {
  const send = o.send ?? (() => {});
  const c = findConnector(ctx, id);
  const busy = runningIn(ctx.sys);
  if (busy.has(id)) throw conflict('이미 수집하고 있습니다. 끝난 뒤 다시 해 주세요.');
  const mappings = mappingsOf(ctx, id).filter((m) => m.enabled);
  if (!mappings.length) throw badRequest('이어 놓은 표가 없습니다. 표 맞추기에서 받을 표를 골라 저장한 뒤 수집해 주세요.');
  busy.add(id);
  const run: SyncRun = { id: ctx.newId('SY'), started_at: ctx.now(), finished_at: null, status: '수집중', tables: [], checks: [], error: null };
  try {
    ctx.sys.run("INSERT INTO sync_runs (id, connector_id, started_at, status) VALUES (:id, :c, :at, '수집중')", { id: run.id, c: id, at: run.started_at });
    ctx.sys.run("UPDATE connectors SET status = '수집중', message = NULL WHERE id = :id", { id });
    send({ t: 'stage', text: '원천에 접속하고 있습니다.', done: 0, total: mappings.length + 1 });
    try {
      const kept = ctx.sys.all<{ target: string; watermark: string; tally: string | null }>('SELECT target, watermark, tally FROM connector_mappings WHERE connector_id = :id AND watermark IS NOT NULL', { id });
      const marks = new Map(kept.map((r) => [r.target, JSON.parse(r.watermark) as Watermark]));
      const tallies = new Map(kept.flatMap((r) => (r.tally ? [[r.target, JSON.parse(r.tally) as Tally] as const] : [])));
      const [out, left] = await withSource(ctx, c, async (source) => [
        await syncAll({ drop: listOf(c.gone), mart: ctx.mart, src: c.kind === 'sample' ? null : c.id, others: othersOf(ctx, c), allowDrop: o.allowDrop, runId: run.id, entity: entityOf(ctx, c.entity_code), company: companyOf(c), source, mappings, watermarks: marks, tallies, full: o.full, today: ctx.today(), send }),
        c.kind === 'file' ? await leftOut(source, mappingsOf(ctx, id), listOf(c.unused), whoOf(ctx, c)) : [],
      ] as const);
      Object.assign(run, { status: out.status === '완료' && left.some((x) => x.status === '주의') ? '주의' : out.status, tables: out.tables, checks: [...out.checks, ...left], error: out.error });
      for (const [target, w] of out.watermarks) ctx.sys.run('UPDATE connector_mappings SET watermark = :w, tally = :tally WHERE connector_id = :id AND target = :target', { id, target, w: JSON.stringify(w), tally: out.tallies.has(target) ? JSON.stringify(out.tallies.get(target)) : null });
      if (out.status !== '실패' && c.gone) ctx.sys.run('UPDATE connectors SET gone = NULL WHERE id = :id', { id });
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      Object.assign(run, { status: '실패', error: e instanceof ApiError ? e.message : '수집하는 중에 문제가 생겼습니다. 기존 자료는 그대로 두었습니다.' });
    }
    if (run.status !== '실패') {
      setSetting(ctx.sys, 'asOf', ctx.now());
      send({ t: 'stage', text: '새 자료로 위험을 다시 탐지하고 있습니다.', done: mappings.length + 1, total: mappings.length + 1 });
      try {
        const { lost } = await ctx.detect({ trigger: '데이터 수집', codes: [c.entity_code], by: o.by ?? null });
        // 원천에서 자료를 지웠거나 파일을 잘못 바꾼 것이다. 알림이 말없이 줄지 않게 알린다
        if (lost) {
          run.checks.push({ table: '', label: '알림', name: '자료가 없어진 알림', status: '주의', detail: `가리키던 자료가 원장에서 없어져 알림 ${int(lost)}건을 닫았습니다. 원천에서 자료를 정리한 것이 아니라면 받은 파일과 거르는 조건을 확인해 주세요. 자료가 다시 들어오면 알림도 다시 엽니다.` });
          if (run.status === '완료') run.status = '주의';
        }
      } catch (e) {
        console.error(e);
        run.status = '주의';
        run.error = '자료는 모두 넣었지만 위험 탐지를 끝내지 못했습니다. 탐지를 따로 실행해 주세요.';
      }
    }
    run.finished_at = ctx.now();
    const warn = run.checks.filter((x) => x.status === '주의').length;
    const message = run.error ?? (warn ? `수집했습니다. 확인할 점검 결과가 ${warn}건 있습니다.` : '수집했습니다. 점검을 모두 통과했습니다.');
    ctx.sys.run('UPDATE sync_runs SET finished_at = :at, status = :status, tables = :tables, checks = :checks, error = :error WHERE id = :id', { id: run.id, at: run.finished_at, status: run.status, tables: JSON.stringify(run.tables), checks: JSON.stringify(run.checks), error: run.error });
    ctx.sys.run(`UPDATE connectors SET status = :status, message = :message${run.status === '실패' ? '' : ', last_sync_at = :at'} WHERE id = :id`, { id, at: run.finished_at, status: run.status === '완료' ? '정상' : run.status === '주의' ? '주의' : '오류', message });
    if (run.status === '실패') notifyFailure(ctx, c, message);
    writeAudit(ctx, o.by ?? null, o.ip ?? null, '자료 수집', c.name, { 연결: id, 방법: o.trigger, ...(o.allowDrop ? { 확인: '줄어든 자료로 바꿈' } : o.full ? { 확인: '처음부터 다시 받음' } : {}), 결과: run.status, 건수: run.tables.reduce((n, t) => n + t.written, 0) });
    send({ t: 'done', run });
    return run;
  } finally { busy.delete(id); }
}

function notifyFailure(ctx: AppContext, c: ConnectorRow, body: string): void {
  const tree = entityTree(ctx.mart);
  const name = tree.find((e) => e.entity_code === c.entity_code)?.short_name ?? c.entity_code;
  for (const u of listUsers(ctx.sys)) {
    if (!u.active || !can(u.role, 'connector.sync') || !allowedCodes(tree, u).includes(c.entity_code)) continue;
    ctx.sys.run('INSERT INTO notifications (user_id, at, kind, title, body, link) VALUES (:user, :at, :kind, :title, :body, :link)', { user: u.id, at: ctx.now(), kind: '데이터', title: `${name}의 '${c.name}' 자료 수집에 실패했습니다`, body, link: `#connect-${c.id}` });
  }
}

/** 예약 시각이 지난 연결을 차례로 수집하고, 실행한 수를 돌려준다. 실패한 연결도 다음 예약 때까지 다시 하지 않는다 */
export async function runDueSyncs(ctx: AppContext): Promise<number> {
  const now = ctx.now();
  const due = ctx.sys.all<ConnectorRow>('SELECT * FROM connectors WHERE schedule IS NOT NULL ORDER BY created_at, id').filter((c) => {
    const next = nextRun(c.schedule, lastTry(ctx, c));
    return next != null && next <= now && !runningIn(ctx.sys).has(c.id) && mappingsOf(ctx, c.id).some((m) => m.enabled);
  });
  // 하나가 잘못돼도 나머지는 수집한다
  for (const c of due) { try { await syncConnector(ctx, c.id, { trigger: '예약' }); } catch (e) { console.error(`예약 수집 실패(${c.id})`, e); } }
  return due.length;
}
