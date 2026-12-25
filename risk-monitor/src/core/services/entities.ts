// 법인 등록과 수정, 법인별 현황. 상위 법인을 바꾸면 하위까지 보이는 권한도 함께 바뀐다.
import type { AppContext } from '../context.ts';
import { badRequest, conflict, forbidden, notFound } from '../context.ts';
import type { EntityNode, EntityRow, Ref } from '../api/contract.ts';
import type { Db } from '../db/types.ts';
import { FULL_YEAR } from '../calendar/holidays.ts';
import { TABLE, SOURCE_TABLES, hasEntity } from '../dict/tables.ts';
import { INDUSTRIES, INDUSTRY_NAME } from '../library/axes.ts';
import { dec, int, josa, won } from '../format.ts';
import { allowedCodes, descendants, entityTree } from '../scope.ts';
import type { Entity, EntityType, IndustryCode, Level, User } from '../types.ts';
import { ENTITY_TYPE_LABEL } from '../types.ts';
import { dropHidden } from './notifications.ts';
import { seedHolidays } from './setup.ts';
import { listUsers } from './users.ts';

// ───────────── 현황 ─────────────

const DATA_TABLES = SOURCE_TABLES.filter(hasEntity).map((t) => t.name);
const ENDS = DATA_TABLES.map((t) => `SELECT (SELECT min(rowid) FROM ${t}) || '-' || (SELECT max(rowid) FROM ${t}) AS k`).join(' UNION ALL ');
interface Counted { version: string; ends: (string | null)[]; tables: Map<string, number>[] }
const counted = new WeakMap<Db, Counted>();

/**
 * 표마다 법인별 행 수를 센다. 자료가 수백만 행이면 세는 데 오래 걸려, 바뀐 표만 다시 센다.
 * 새 행은 늘 맨 뒤에 붙으므로 처음과 끝 행 번호로 알고, 지우기만 한 경우는 수집 기록으로, 자료를 새로 만든 경우는 스키마 번호로 안다.
 */
function rowCounts(ctx: AppContext): Map<string, number>[] {
  const schema = ctx.mart.get<{ schema_version: number }>('PRAGMA schema_version')?.schema_version;
  const sync = ctx.sys.get<{ k: string }>("SELECT count(*) || '|' || coalesce(max(finished_at), '') AS k FROM sync_runs WHERE finished_at IS NOT NULL")?.k;
  const version = `${schema}|${sync}`;
  const ends = ctx.mart.all<{ k: string | null }>(ENDS).map((r) => r.k);
  const old = counted.get(ctx.mart);
  const same = old?.version === version ? old : null;
  const tables = DATA_TABLES.map((t, i) => (same && same.ends[i] === ends[i] ? same.tables[i]
    : new Map(ctx.mart.all<{ e: string; n: number }>(`SELECT entity_code AS e, count(*) AS n FROM ${t} GROUP BY entity_code`).map((r) => [r.e, Number(r.n)]))));
  counted.set(ctx.mart, { version, ends, tables });
  return tables;
}

/** 연결이 여럿이면 가장 먼저 봐야 할 상태를 보인다 */
const STATUS_ORDER = ['오류', '주의', '수집중', '미확인', '정상'];

export function entityRows(ctx: AppContext, nodes: EntityNode[]): EntityRow[] {
  const by = <T extends { e: string }>(db: Db, sql: string): Map<string, T> => new Map(db.all<T>(sql).map((r) => [r.e, r]));
  const open = by<{ e: string; n: number }>(ctx.mart, "SELECT entity_code AS e, count(*) AS n FROM risk_alerts WHERE status <> '종결' GROUP BY entity_code");
  const score = by<{ e: string; score: number; level: number }>(ctx.mart, "SELECT entity_code AS e, score, level, max(score_date) FROM risk_scores WHERE process = 'ALL' GROUP BY entity_code");
  const pool = by<{ e: string; n: number }>(ctx.sys, "SELECT entity_code AS e, count(*) AS n FROM pool_items WHERE status = '적용' GROUP BY entity_code");
  const links = by<{ e: string; n: number; statuses: string; last: string | null }>(ctx.sys, 'SELECT entity_code AS e, count(*) AS n, group_concat(DISTINCT status) AS statuses, max(last_sync_at) AS last FROM connectors GROUP BY entity_code');
  const tables = rowCounts(ctx);
  // 창립기념일 같은 하루짜리 행만 있는 해는 휴일 자료가 있는 것으로 보지 않는다
  const holidays = by<{ e: string; y: number }>(ctx.mart, `SELECT country AS e, max(y) AS y FROM (SELECT country, CAST(substr(holiday_date, 1, 4) AS INTEGER) AS y FROM holidays GROUP BY 1, 2 HAVING count(*) >= ${FULL_YEAR}) GROUP BY country`);
  return nodes.map((e) => {
    const c = e.entity_code;
    const own = tables.map((t) => t.get(c) ?? 0);
    const link = links.get(c);
    const has = link?.statuses.split(',') ?? [];
    // 열린 알림이 하나도 없으면 오늘 점수 행이 없고 지난 점수만 남아 있다
    const s = open.has(c) ? score.get(c) : undefined;
    return {
      ...e, score: s?.score ?? 0, level: (s?.level ?? 0) as Level, open: open.get(c)?.n ?? 0, risks: pool.get(c)?.n ?? 0,
      connectors: link?.n ?? 0, connector_status: STATUS_ORDER.find((x) => has.includes(x)) ?? null, last_sync_at: link?.last ?? null,
      tables: own.filter(Boolean).length, rows: own.reduce((a, b) => a + b, 0), holiday_year: holidays.get(e.country)?.y ?? null,
    };
  });
}

// ───────────── 입력 확인 ─────────────

export type EntityInput = { [K in keyof Entity]?: Entity[K] | null };
const STATUSES: Entity['status'][] = ['운영', '준비', '중단'];
const MAX_MONEY = 1e15;

const need = <T>(v: T | null | undefined, label: string): T => { if (v == null || v === '') throw badRequest(`${josa(label, '을', '를')} 적어 주세요.`); return v; };
function text(v: string | null | undefined, label: string, max: number): string {
  const s = need(v?.trim(), label);
  // eslint-disable-next-line no-control-regex
  if (s.length > max || /[\u0000-\u001f]/.test(s)) throw badRequest(`${josa(label, '은', '는')} 줄바꿈 없이 ${max}자 안으로 적어 주세요.`);
  return s;
}
function money(v: number | null | undefined, label: string): number {
  const n = need(v, label);
  if (!Number.isInteger(n) || n < 1 || n > MAX_MONEY) throw badRequest(`${josa(label, '은', '는')} 1원 이상의 정수로 적어 주세요.`);
  return n;
}
function pick<T extends string>(v: T | null | undefined, label: string, list: readonly T[]): T {
  const s = need(v, label);
  if (!list.includes(s)) throw badRequest(`${josa(label, '을', '를')} 목록에서 골라 주세요.`);
  return s;
}
function timezone(v: string | null | undefined): string {
  const s = text(v, '시간대', 50);
  try { if (/^[+-]/.test(s)) throw new RangeError(); new Intl.DateTimeFormat('en', { timeZone: s }); } catch { throw badRequest('시간대는 Asia/Seoul처럼 지역 이름으로 적어 주세요.'); }
  return s;
}
/** 지금 쓰이는 통화인지. 목록을 주지 않는 오래된 브라우저에서는 모양만 본다 */
const realCurrency = (code: string): boolean => Intl.supportedValuesOf?.('currency').includes(code) ?? true;
function countryName(code: string): string {
  try { const n = new Intl.DisplayNames(['ko'], { type: 'region', fallback: 'none' }).of(code); if (n) return n; } catch { /* 아래에서 안내한다 */ }
  throw badRequest('국가 이름을 적어 주세요.');
}

/** 한 법인의 값을 모두 갖춘 모양으로 다듬는다. 상위 법인은 나무를 봐야 해서 따로 확인한다 */
function clean(x: EntityInput): Entity {
  const code = need(x.entity_code, '법인코드');
  // ALL은 '전체'를 뜻하는 말로 쓴다
  if (!/^[A-Z0-9]{2,10}$/.test(code) || code === 'ALL') throw badRequest(code === 'ALL' ? "'ALL'은 전체를 뜻하는 말이라 법인코드로 쓸 수 없습니다." : '법인코드는 영문 대문자와 숫자로 2자에서 10자 사이로 적어 주세요.');
  const entity_type = pick(x.entity_type, '법인 유형', Object.keys(ENTITY_TYPE_LABEL) as EntityType[]);
  const country = need(x.country, '국가 코드');
  if (!/^[A-Z]{2}$/.test(country)) throw badRequest('국가 코드는 KR, VN처럼 영문 대문자 두 글자로 적어 주세요.');
  if (entity_type === 'DOMESTIC' && country !== 'KR') throw badRequest('국내 계열사는 국가가 대한민국(KR)이어야 합니다. 다른 나라에 있으면 해외법인을 골라 주세요.');
  if (entity_type === 'OVERSEAS' && country === 'KR') throw badRequest('해외법인은 국가가 대한민국(KR)이 아니어야 합니다. 국내에 있으면 국내 계열사를 골라 주세요.');
  const currency = need(x.currency, '통화');
  if (!/^[A-Z]{3}$/.test(currency)) throw badRequest('통화는 KRW, USD처럼 영문 대문자 세 글자로 적어 주세요.');
  if (!realCurrency(currency)) throw badRequest(`${josa(`'${currency}'`, '은', '는')} 지금 쓰이는 통화가 아닙니다. KRW, USD, EUR처럼 그 법인이 장부에 쓰는 통화를 적어 주세요.`);
  const pct = x.ownership_pct ?? 100;
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw badRequest('지분율은 0에서 100 사이로 적어 주세요.');
  const entity_name = text(x.entity_name, '법인명', 60);
  return {
    entity_code: code, entity_name, short_name: text(x.short_name || entity_name, '짧은 이름', 60), entity_type, parent_code: x.parent_code || null,
    country, country_name: x.country_name?.trim() ? text(x.country_name, '국가 이름', 30) : countryName(country), currency,
    industry: pick(x.industry, '업종', INDUSTRIES.map((i) => i.code) as IndustryCode[]), erp_system: x.erp_system?.trim() ? text(x.erp_system, 'ERP 이름', 60) : null,
    ownership_pct: pct, timezone: timezone(x.timezone), approval_limit_krw: money(x.approval_limit_krw, '전결 한도'), materiality_krw: money(x.materiality_krw, '중요성 금액'),
    status: pick(x.status ?? '준비', '운영 상태', STATUSES),
  };
}

const COLUMNS = TABLE.entities.columns.map((c) => c.name) as (keyof Entity)[];
const save = (db: Db, e: Entity): void => { db.insertMany('entities', COLUMNS, [COLUMNS.map((c) => e[c])], 'replace'); };

/** 볼 수 없는 법인은 없는 법인과 똑같이 답한다 */
function visible(tree: EntityNode[], user: User, code: string): EntityNode {
  const e = tree.find((x) => x.entity_code === code);
  if (!e || !allowedCodes(tree, user).includes(code)) throw notFound('찾는 법인이 없습니다.');
  return e;
}
function checkParent(tree: EntityNode[], user: User, parent: string): void {
  if (!allowedCodes(tree, user).includes(parent)) throw badRequest('고른 상위 법인을 찾을 수 없습니다. 볼 수 있는 법인 가운데에서 골라 주세요.');
}

// ───────────── 등록, 수정, 삭제 ─────────────

const node = (ctx: AppContext, code: string): EntityRow => entityRows(ctx, entityTree(ctx.mart).filter((e) => e.entity_code === code))[0];

export function createEntity(ctx: AppContext, user: User, input: EntityInput): EntityRow {
  const e = clean(input);
  ctx.mart.tx(() => {
    const tree = entityTree(ctx.mart);
    if (tree.some((x) => x.entity_code === e.entity_code)) throw conflict('이미 쓰고 있는 법인코드입니다. 다른 코드를 적어 주세요.');
    if (!tree.length) {
      if (e.parent_code || e.entity_type !== 'HQ') throw badRequest('처음에는 최상위 회사를 등록해야 합니다. 유형은 본사(지주)로 고르고 상위 법인은 비워 주세요.');
      if (user.role !== 'admin' && !user.scope.includes('*')) throw forbidden();
    } else {
      if (!e.parent_code) throw badRequest('상위 법인을 골라 주세요. 최상위 회사는 하나만 둘 수 있습니다.');
      if (e.entity_type === 'HQ') throw badRequest('본사(지주) 유형은 최상위 회사 하나만 쓸 수 있습니다.');
      checkParent(tree, user, e.parent_code);
    }
    save(ctx.mart, e);
    seedHolidays(ctx.mart, e.country);
  });
  return node(ctx, e.entity_code);
}

export interface EntityChange { row: EntityRow; before: Entity; after: Entity; access: { gained: Ref[]; lost: Ref[] } | null }

export function updateEntity(ctx: AppContext, user: User, code: string, input: EntityInput): EntityChange {
  const out = ctx.mart.tx(() => {
    const tree = entityTree(ctx.mart);
    const node = visible(tree, user, code);
    const before = Object.fromEntries(COLUMNS.map((c) => [c, node[c]])) as unknown as Entity;
    if (input.entity_code && input.entity_code !== code) throw badRequest('법인코드는 바꿀 수 없습니다. 자료와 알림이 이 코드로 이어져 있습니다.');
    const sent = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    // 국가만 바꾸고 이름을 보내지 않았으면 이름도 새 국가에 맞춘다
    if (sent.country && sent.country !== before.country && !('country_name' in sent)) sent.country_name = null;
    const after = clean({ ...before, ...sent });
    const root = before.parent_code === null;
    if (root !== (after.entity_type === 'HQ')) throw badRequest(root ? '최상위 회사의 유형은 본사(지주)여야 합니다.' : '본사(지주) 유형은 최상위 회사 하나만 쓸 수 있습니다.');
    if (after.parent_code !== before.parent_code) {
      if (root) throw badRequest('최상위 회사는 다른 법인 아래로 옮길 수 없습니다.');
      if (!after.parent_code) throw badRequest('최상위 회사는 하나만 둘 수 있습니다. 상위 법인을 골라 주세요.');
      checkParent(tree, user, after.parent_code);
      if (after.parent_code === code) throw badRequest('자기 자신을 상위 법인으로 둘 수 없습니다.');
      if (descendants(tree, code).includes(after.parent_code)) throw badRequest('이 법인의 하위 법인을 상위로 둘 수 없습니다. 하위 법인을 먼저 다른 곳으로 옮겨 주세요.');
    }
    save(ctx.mart, after);
    if (after.country !== before.country) seedHolidays(ctx.mart, after.country);
    return { before, after, tree };
  });
  const access = out.before.parent_code === out.after.parent_code ? null : accessChange(ctx, out.tree, code);
  return { row: node(ctx, code), before: out.before, after: out.after, access };
}

/** 법인을 옮긴 뒤 이 법인과 그 아래를 볼 수 있는 사람이 어떻게 달라졌는지 셈하고, 못 보게 된 사람의 알림함을 정리한다 */
function accessChange(ctx: AppContext, was: EntityNode[], code: string): { gained: Ref[]; lost: Ref[] } {
  const now = entityTree(ctx.mart);
  const part = descendants(was, code);
  const sees = (tree: EntityNode[], u: User): number => { const mine = new Set(allowedCodes(tree, u)); return part.filter((c) => mine.has(c)).length; };
  const users = listUsers(ctx.sys).map((u) => ({ id: u.id, name: u.name, active: u.active, before: sees(was, u), after: sees(now, u) }));
  dropHidden(ctx, users.filter((u) => u.after < u.before).map((u) => u.id));
  const refs = (hit: (u: { before: number; after: number }) => boolean): Ref[] => users.filter((u) => u.active && hit(u)).map(({ id, name }) => ({ id, name }));
  return { gained: refs((u) => u.after > u.before), lost: refs((u) => u.after < u.before) };
}

/** 자료, 알림, 연결, Pool이 하나도 없을 때만 지운다. 이 법인만 따로 정해 둔 지표 기준과 사용자 범위도 함께 정리한다 */
export function removeEntity(ctx: AppContext, user: User, code: string): { entity: Entity; users: Ref[] } {
  const count = (db: Db, sql: string): number => Number(db.get<{ n: number }>(sql, { code })?.n ?? 0);
  return ctx.sys.tx(() => ctx.mart.tx(() => {
    const tree = entityTree(ctx.mart);
    const e = visible(tree, user, code);
    if (e.parent_code === null) throw badRequest('최상위 회사는 지울 수 없습니다.');
    const kids = tree.filter((x) => x.parent_code === code).length;
    const rows = DATA_TABLES.map((t) => count(ctx.mart, `SELECT count(*) AS n FROM ${t} WHERE entity_code = :code`)).filter(Boolean);
    const alerts = count(ctx.mart, 'SELECT count(*) AS n FROM risk_alerts WHERE entity_code = :code');
    const links = count(ctx.sys, 'SELECT count(*) AS n FROM connectors WHERE entity_code = :code');
    const pool = count(ctx.sys, 'SELECT count(*) AS n FROM pool_items WHERE entity_code = :code');
    const docs = count(ctx.sys, 'SELECT count(*) AS n FROM docs WHERE entity_code = :code');
    const left = [
      kids && `하위 법인 ${kids}곳`, rows.length && `표 ${rows.length}개에 든 자료 ${int(rows.reduce((a, b) => a + b, 0))}건`, alerts && `알림 ${int(alerts)}건`,
      links && `데이터 연결 ${links}개`, pool && `리스크 Pool 항목 ${pool}개`, docs && `증빙 ${int(docs)}건`,
    ].filter(Boolean);
    if (left.length) throw conflict(`${josa(e.entity_name, '은', '는')} 아직 지울 수 없습니다. ${josa(left.join(', '), '이', '가')} 남아 있습니다. 탐지만 멈추려면 운영 상태를 중단으로 바꿔 주세요.`);
    ctx.mart.run('DELETE FROM entities WHERE entity_code = :code', { code });
    for (const t of ['kri_values', 'risk_scores']) ctx.mart.run(`DELETE FROM ${t} WHERE entity_code = :code`, { code });
    for (const t of ['indicator_config', 'detector_feedback']) ctx.sys.run(`DELETE FROM ${t} WHERE entity_code = :code`, { code });
    // 나중에 같은 코드로 다른 법인을 등록했을 때 예전 담당자에게 저절로 보이지 않게 한다
    const users = listUsers(ctx.sys).filter((u) => u.scope.includes(code));
    for (const u of users) ctx.sys.run('UPDATE users SET scope = :scope WHERE id = :id', { id: u.id, scope: JSON.stringify(u.scope.filter((c) => c !== code)) });
    return { entity: e, users: users.map(({ id, name }) => ({ id, name })) };
  }));
}

// ───────────── 작업 기록에 남길 말 ─────────────

const LABEL: Record<Exclude<keyof Entity, 'entity_code'>, string> = {
  entity_name: '법인명', short_name: '짧은 이름', entity_type: '유형', parent_code: '상위 법인', country: '국가 코드', country_name: '국가', currency: '통화', industry: '업종', erp_system: 'ERP',
  ownership_pct: '지분율', timezone: '시간대', approval_limit_krw: '전결 한도', materiality_krw: '중요성 금액', status: '운영 상태',
};

/** 바뀐 항목만 '무엇에서 무엇으로'로 적는다. 바뀐 것이 없으면 null */
export function entityTrace(ctx: AppContext, c: EntityChange): Record<string, unknown> | null {
  const names = new Map(entityTree(ctx.mart).map((e) => [e.entity_code, e.short_name]));
  const say = (k: keyof Entity, e: Entity): string => {
    const v = e[k];
    if (v == null) return '없음';
    if (k === 'parent_code') return names.get(String(v)) ?? String(v);
    if (k === 'entity_type') return ENTITY_TYPE_LABEL[e.entity_type];
    if (k === 'industry') return INDUSTRY_NAME[e.industry];
    if (k === 'ownership_pct') return `${dec(Number(v), 2)}%`;
    return typeof v === 'number' ? won(v) : v;
  };
  const changes = (Object.keys(LABEL) as (keyof typeof LABEL)[]).filter((k) => c.before[k] !== c.after[k])
    .map((k) => [LABEL[k], `${say(k, c.before)}에서 ${josa(say(k, c.after), '으로', '로')}`] as const);
  if (!changes.length) return null;
  return {
    법인: c.after.entity_code, ...Object.fromEntries(changes),
    ...(c.access?.gained.length ? { '새로 보게 된 사람': c.access.gained.map((u) => u.name) } : {}), ...(c.access?.lost.length ? { '더는 보지 못하는 사람': c.access.lost.map((u) => u.name) } : {}),
  };
}
