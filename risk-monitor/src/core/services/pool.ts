// 회사별 리스크 Pool: 지금 상태 계산, 추천, 바꾸기, 통제기술서(엑셀) 만들고 읽기
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../context.ts';
import type { EntityNode, PoolChange, PoolImportResult, PoolImportRow, PoolIndicator, PoolItem, PoolSummary, PoolView, Recommendation, Ref } from '../api/contract.ts';
import type { Level, LibraryRisk, Severity, User, ValueFormat } from '../types.ts';
import { ENTITY_TYPE_LABEL, LEVEL_LABEL, SEVERITY_LABEL } from '../types.ts';
import { guardSql } from '../ask/sqlguard.ts';
import { can } from '../auth/permissions.ts';
import type { SheetData } from '../connect/xlsx-write.ts';
import { DETECTORS, INDICATORS } from '../detect/catalog.ts';
import { DetectConfig } from '../detect/config.ts';
import type { CustomIndicator } from '../detect/config.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import { josa } from '../format.ts';
import { INDUSTRY_NAME, LIB_PROCESSES, PROCESS_NAME } from '../library/axes.ts';
import { riskMap } from '../library/index.ts';
import { recommendFor, scoreRisk } from '../pool/recommend.ts';
import { getSetting, setSetting } from '../sys/schema.ts';
import { addMonths, monthOf } from '../time.ts';
import { score } from './library.ts';
import { usersFor } from './notify.ts';
import { userNames } from './users.ts';

interface PoolRow {
  entity_code: string; risk_id: string; status: '적용' | '제외'; likelihood: number | null; impact: number | null; owner_id: string | null; note: string | null;
  source: string | null; reason: string | null; added_at: string | null; updated_at: string | null;
}

// ───────────── 지금 상태 모으기 ─────────────

interface Meta { id: string; name: string; kind: 'RULE' | 'AI'; unit: string; format: ValueFormat; tables: string[] }
const BASE_META: Meta[] = [
  ...INDICATORS.map((x): Meta => ({ id: x.id, name: x.name, kind: 'RULE', unit: x.unit, format: x.format, tables: x.tables })),
  ...DETECTORS.map((x): Meta => ({ id: x.id, name: x.name, kind: 'AI', unit: '건', format: 'int', tables: x.tables })),
];
function customMeta(c: CustomIndicator): Meta {
  let tables: string[] = [];
  try { tables = guardSql(c.sql, { codes: [], pii: false }).tables.filter((t) => TABLE[t]?.group !== 'RESULT'); } catch { /* 표를 알 수 없으면 자료 점검만 건너뛴다 */ }
  return { id: c.id, name: c.name, kind: 'RULE', unit: '건', format: 'int', tables };
}

/** 한 지표가 이 법인에서 지금 어떤지 */
interface Signal { value: number | null; level: Level; open: number; /** 열린 알림 가운데 가장 높은 심각도와 그 건수 */ worst: Severity | null; worstCount: number; seen: boolean }
const QUIET: Signal = { value: null, level: 0, open: 0, worst: null, worstCount: 0, seen: false };

interface Snapshot {
  cfg: DetectConfig;
  risks: Map<string, LibraryRisk>;
  metas: Map<string, Meta>;
  rows: Map<string, PoolRow[]>;
  signal(id: string, entity: string): Signal;
  ready(table: string, entity: string): boolean;
}

/** 이 표에서 한 법인의 행을 고르는 조건. e는 entities */
const ownRows = (table: string): string => (hasEntity(TABLE[table]) ? 't.entity_code = e.entity_code' : table === 'holidays' ? 't.country = e.country' : '1 = 1');

/** 그 법인의 자료가 들어와 있는 표인지 */
function readyIn(ctx: AppContext, tables: Iterable<string>, codes: string[]): (table: string, entity: string) => boolean {
  const filled = new Set<string>();
  for (const t of tables) {
    for (const r of ctx.mart.all<{ c: string }>(`SELECT e.entity_code AS c FROM entities e WHERE e.entity_code IN (SELECT value FROM json_each(:codes)) AND EXISTS (SELECT 1 FROM ${t} t WHERE ${ownRows(t)})`, { codes: JSON.stringify(codes) })) filled.add(`${t}|${r.c}`);
  }
  // 사고가 없었던 법인의 사고 표처럼, 수집을 마쳤는데 해당하는 행이 없을 수도 있다
  for (const r of ctx.sys.all<{ target: string; c: string }>(`SELECT m.target, c.entity_code AS c FROM connector_mappings m JOIN connectors c ON c.id = m.connector_id
    WHERE c.last_sync_at IS NOT NULL AND m.updated_at <= c.last_sync_at AND json_extract(m.mapping, '$.enabled') = 1`)) filled.add(`${r.target}|${r.c}`);
  return (table, entity) => filled.has(`${table}|${entity}`);
}

function snapshot(ctx: AppContext, tree: EntityNode[], codes: string[]): Snapshot {
  const { mart, sys } = ctx;
  const p = { codes: JSON.stringify(codes) };
  const cfg = new DetectConfig(sys, tree);
  const risks = riskMap(sys);
  const metas = new Map([...BASE_META, ...cfg.customs.map(customMeta)].map((m) => [m.id, m]));
  const rows = new Map<string, PoolRow[]>();
  const tables = new Set<string>();
  for (const r of sys.all<PoolRow>('SELECT entity_code, risk_id, status, likelihood, impact, owner_id, note, source, reason, added_at, updated_at FROM pool_items WHERE entity_code IN (SELECT value FROM json_each(:codes))', p)) {
    const risk = risks.get(r.risk_id);
    if (!risk) continue;
    rows.set(r.entity_code, [...(rows.get(r.entity_code) ?? []), r]);
    for (const id of linksOf(risk)) for (const t of metas.get(id)?.tables ?? []) tables.add(t);
  }

  const signals = new Map<string, Signal>();
  // 비율형 지표는 끝난 달까지만 값이 있다. 두 달보다 오래된 값은 지금 상태로 보지 않는다
  const from = addMonths(monthOf(ctx.today()), -2);
  for (const k of mart.all<{ entity_code: string; indicator_id: string; value: number; level: Level }>('SELECT entity_code, indicator_id, max(month) AS month, value, level FROM kri_values WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND month >= :from GROUP BY entity_code, indicator_id', { ...p, from })) {
    signals.set(`${k.entity_code}|${k.indicator_id}`, { ...QUIET, value: k.value, level: k.level, seen: true });
  }
  for (const a of mart.all<{ entity_code: string; indicator_id: string; severity: Severity; n: number }>("SELECT entity_code, indicator_id, severity, count(*) AS n FROM risk_alerts WHERE status <> '종결' AND entity_code IN (SELECT value FROM json_each(:codes)) GROUP BY entity_code, indicator_id, severity ORDER BY severity", p)) {
    const key = `${a.entity_code}|${a.indicator_id}`;
    const s = signals.get(key) ?? QUIET;
    signals.set(key, { ...s, open: s.open + a.n, worst: a.severity, worstCount: a.n });
  }

  const ready = readyIn(ctx, tables, codes);
  return {
    cfg, risks, metas, rows,
    signal: (id, entity) => signals.get(`${entity}|${id}`) ?? QUIET, ready,
  };
}

const linksOf = (r: LibraryRisk): string[] => [...r.indicators, ...r.detectors];

// ───────────── 현재 점수 ─────────────

/** 1~25점을 넷으로 나눈다. 16점은 발생가능성과 영향이 모두 4점인 경우다 */
export const BANDS: [min: number, level: Level][] = [[16, 3], [10, 2], [5, 1], [1, 0]];
export const poolLevel = (n: number): Level => BANDS.find(([min]) => n >= min)?.[1] ?? 0;

export const SCORING = '현재 점수는 발생가능성과 영향을 곱한 값입니다. 발생가능성은 연결된 지표 가운데 가장 나쁜 상태에 맞춰 조정합니다. 위험이면 2점, 경고면 1점 올리고, 주의면 그대로 두며, 연결된 지표가 모두 정상이면 1점 내립니다. '
  + '아직 닫지 않은 알림이 있으면 그 심각도도 지표 상태로 봅니다. 지표가 없거나 점검할 자료가 없으면 고유위험을 그대로 씁니다. 16점부터 위험, 10점부터 경고, 5점부터 주의입니다.';

type Linked = PoolIndicator & { signal: Signal; works: boolean };
const stateOf = (x: Linked): number => Math.max(x.level, x.signal.worst ? x.signal.worst - 1 : 0);
const kindName = (x: Linked): string => (x.kind === 'AI' ? '탐지기' : '지표');

/** 연결된 지표의 지금 상태로 발생가능성을 고쳐 현재 점수를 낸다. 규칙은 SCORING에 적은 그대로다 */
function assess(likelihood: number, impact: number, linked: Linked[]): { current: number; reason: string } {
  const keep = (reason: string) => ({ current: likelihood * impact, reason });
  if (!linked.length) return keep('연결된 지표가 없어 고유위험을 그대로 썼습니다. 담당자가 직접 평가해야 하는 항목입니다.');
  // 끈 지표라도 사람이 처리하고 있는 알림이 남아 있으면 아직 끝난 문제가 아니다
  const known = linked.filter((x) => (x.works && x.signal.seen) || x.signal.open > 0);
  if (!known.length) {
    return keep(linked.some((x) => x.works) ? '아직 이 항목의 지표를 점검하지 않아 고유위험을 그대로 썼습니다. 탐지를 실행하면 점수에 반영합니다.'
      : `${linked.some((x) => x.enabled) ? '지표에 필요한 자료가 아직 없어' : '연결된 지표가 켜져 있지 않아'} 고유위험을 그대로 썼습니다.`);
  }
  const top = known.reduce((a, b) => (stateOf(b) > stateOf(a) || (stateOf(b) === stateOf(a) && b.open > a.open) ? b : a));
  const state = stateOf(top);
  if (state === 0 && known.length < linked.length) return keep(`점검한 지표는 정상이지만 연결된 ${linked.length}개 가운데 ${linked.length - known.length}개를 점검하지 못해 발생가능성을 내리지 않았습니다.`);
  const next = Math.min(5, Math.max(1, likelihood + (state === 3 ? 2 : state === 2 ? 1 : state === 1 ? 0 : -1)));
  const cause = state === 0 ? `연결된 지표 ${linked.length === 1 ? `'${top.name}'${josa(top.name, '이', '가').slice(top.name.length)}` : `${linked.length}개가 모두`} 정상이어서`
    : top.level === state ? `'${top.name}' ${josa(kindName(top), '이', '가')} ${LEVEL_LABEL[state as Level]} 단계여서`
      : `'${top.name}' ${kindName(top)}에 아직 닫지 않은 ${SEVERITY_LABEL[top.signal.worst as Severity]} 알림이 ${top.signal.worstCount}건 있어`;
  const effect = next > likelihood ? `발생가능성을 ${likelihood}점에서 ${next}점으로 올려 계산했습니다.`
    : next < likelihood ? `발생가능성을 ${likelihood}점에서 ${next}점으로 내려 계산했습니다.`
      : state === 1 ? `발생가능성을 내리지 않고 ${likelihood}점 그대로 계산했습니다.` : `발생가능성이 이미 가장 ${state ? '높은 5점' : '낮은 1점'}이라 그대로 계산했습니다.`;
  return { current: next * impact, reason: `${cause} ${effect}` };
}

// ───────────── 보기 ─────────────

function itemsOf(s: Snapshot, e: EntityNode, names: Map<string, string>): PoolItem[] {
  const items = (s.rows.get(e.entity_code) ?? []).map((r): PoolItem => {
    const risk = s.risks.get(r.risk_id) as LibraryRisk;
    const likelihood = r.likelihood ?? risk.likelihood;
    const impact = r.impact ?? risk.impact;
    const linked = linksOf(risk).flatMap((id): Linked[] => {
      const m = s.metas.get(id);
      if (!m) return []; // 나중에 지운 직접 만든 지표
      const signal = s.signal(id, e.entity_code);
      const enabled = s.cfg.active(id, e.entity_code);
      const ready = m.tables.every((t) => s.ready(t, e.entity_code));
      return [{ id, name: m.name, kind: m.kind, level: signal.level, open: signal.open, value: signal.value, unit: m.unit, format: m.format, enabled, ready, signal, works: enabled && ready && e.status === '운영' }];
    });
    const works = linked.filter((x) => x.works).length;
    const { current, reason } = r.status === '제외' ? { current: likelihood * impact, reason: '이 법인에서는 보지 않기로 한 항목이라 고유위험을 그대로 보여 줍니다.' } : assess(likelihood, impact, linked);
    return {
      risk, status: r.status, likelihood, impact, inherent: likelihood * impact, current, level: poolLevel(current), current_reason: reason,
      owner_id: r.owner_id, owner_name: r.owner_id ? names.get(r.owner_id) ?? null : null, note: r.note, source: r.source ?? '직접', reason: r.reason, added_at: r.added_at ?? '',
      indicators: linked.map(({ signal: _, works: __, ...x }) => x), open: linked.reduce((n, x) => n + x.open, 0),
      coverage: works === 0 ? 'manual' : works < linked.length ? 'partial' : 'auto',
    };
  });
  return items.sort((a, b) => Number(a.status === '제외') - Number(b.status === '제외') || b.current - a.current || b.inherent - a.inherent || a.risk.id.localeCompare(b.risk.id));
}

/** 상시 점검(auto)에는 일부 자료가 없는 항목도 넣는다. 그래서 auto + manual = total이다 */
function summaryOf(ctx: AppContext, e: EntityNode, s: Snapshot, all: PoolItem[]): PoolSummary {
  const items = all.filter((x) => x.status === '적용');
  const manual = items.filter((x) => x.coverage === 'manual').length;
  const open = new Map(items.flatMap((x) => x.indicators).map((x) => [x.id, x.open]));
  // 항목을 빼면 그 행이 없어지므로 고친 때를 따로 적어 둔다
  const times = [getSetting<string | null>(ctx.sys, touchedKey(e.entity_code), null), ...(s.rows.get(e.entity_code) ?? []).map((r) => r.updated_at ?? r.added_at)].filter((t) => t != null).sort();
  return {
    entity_code: e.entity_code, short_name: e.short_name, entity_type: e.entity_type, industry: e.industry, status: e.status, total: items.length, auto: items.length - manual, manual,
    high: items.filter((x) => x.level === 3).length, open: [...open.values()].reduce((a, b) => a + b, 0), updated_at: times.at(-1) ?? null,
  };
}
const touchedKey = (code: string): string => `poolUpdated:${code}`;

export function summaries(ctx: AppContext, tree: EntityNode[], codes: string[]): PoolSummary[] {
  const s = snapshot(ctx, tree, codes);
  const names = new Map<string, string>();
  return tree.filter((e) => codes.includes(e.entity_code)).map((e) => summaryOf(ctx, e, s, itemsOf(s, e, names)));
}

function readinessOf(ctx: AppContext, s: Snapshot, e: EntityNode, items: PoolItem[]): PoolView['readiness'] {
  const need = new Map<string, Set<string>>();
  for (const x of items) if (x.status === '적용') for (const i of x.indicators) for (const t of s.metas.get(i.id)?.tables ?? []) if (t !== 'entities') need.set(t, (need.get(t) ?? new Set()).add(i.id));
  return [...need].map(([table, ids]) => {
    const t = TABLE[table];
    const from = `FROM ${table} t JOIN entities e ON e.entity_code = :code WHERE ${ownRows(table)}`;
    const rows = Number(ctx.mart.get<{ n: number }>(`SELECT count(*) AS n ${from}`, { code: e.entity_code })?.n ?? 0);
    // 예정된 점검이나 다음 달 휴일처럼 앞날의 자료는 '마지막 날짜'로 보지 않는다
    const last = rows && t.dateColumn ? ctx.mart.get<{ d: string | null }>(`SELECT max(t.${t.dateColumn}) AS d ${from} AND t.${t.dateColumn} <= :until`, { code: e.entity_code, until: `${ctx.today()} 23:59:59` })?.d ?? null : null;
    return { table, label: t.label, rows, last: last?.slice(0, 10) ?? null, needed: ids.size, ready: s.ready(table, e.entity_code) };
  }).sort((a, b) => Number(a.rows > 0) - Number(b.rows > 0) || b.needed - a.needed || a.label.localeCompare(b.label));
}

export function poolView(ctx: AppContext, tree: EntityNode[], e: EntityNode, user: User, change?: PoolChange): PoolView {
  const s = snapshot(ctx, tree, [e.entity_code]);
  const items = itemsOf(s, e, userNames(ctx.sys));
  return {
    entity: e, items, summary: summaryOf(ctx, e, s, items), readiness: readinessOf(ctx, s, e, items),
    owners: ownersOf(ctx, e.entity_code), canEdit: can(user.role, 'pool.edit'), scoring: SCORING, ...(change ? { change } : {}),
  };
}
/** 담당자는 이 법인의 알림을 처리할 수 있는 사람이어야 한다. 탐지가 새 알림을 그 사람에게 배정한다 */
const ownersOf = (ctx: AppContext, code: string): Ref[] => usersFor(ctx, code).map((u) => ({ id: u.id, name: u.name }));

// ───────────── 추천 ─────────────

export function recommend(ctx: AppContext, tree: EntityNode[], e: EntityNode): Recommendation[] {
  const have = new Map(ctx.sys.all<PoolRow>('SELECT risk_id, status FROM pool_items WHERE entity_code = :c', { c: e.entity_code }).map((r) => [r.risk_id, r.status]));
  const risks = riskMap(ctx.sys);
  const metas = new Map([...BASE_META, ...new DetectConfig(ctx.sys, tree).customs.map(customMeta)].map((m) => [m.id, m]));
  const needs = (r: LibraryRisk): string[] => [...new Set(linksOf(r).flatMap((id) => metas.get(id)?.tables ?? []))];
  const ready = readyIn(ctx, new Set([...risks.values()].flatMap(needs)), [e.entity_code]);
  return recommendFor(e, [...risks.values()]).map(({ risk, score: points, reasons, mandatory }) => {
    const need = needs(risk);
    const missing = need.filter((t) => !ready(t, e.entity_code)).map((t) => TABLE[t].label);
    const data = !need.length ? [] : [missing.length ? `${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ` 외 ${missing.length - 2}개` : ''} 자료를 연결해야 모든 지표를 점검할 수 있음` : '점검에 필요한 자료가 이 법인에 이미 들어와 있음'];
    const status = have.get(risk.id);
    return { risk, score: points, reasons: [...reasons, ...data], inPool: status === '적용', mandatory, ...(status === '제외' ? { excluded: true } : {}) };
  });
}

// ───────────── 바꾸기 ─────────────

/** 고친 뒤 다시 올린 엑셀과 글자 그대로 견줄 수 있게, 엑셀이 지우거나 바꾸는 글자를 저장할 때 미리 정리한다 */
function cleanNote(v: string | null | undefined): string | null {
  // eslint-disable-next-line no-control-regex
  const s = (v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').trim();
  if (s.length > 500) throw badRequest('메모는 500자 이하로 적어 주세요.');
  return s || null;
}

const find = (ctx: AppContext, code: string): Map<string, PoolRow> => new Map(ctx.sys.all<PoolRow>('SELECT * FROM pool_items WHERE entity_code = :code', { code }).map((r) => [r.risk_id, r]));

type Fields = Pick<PoolRow, 'status' | 'likelihood' | 'impact' | 'owner_id' | 'note'>;
interface Count { added: number; updated: number; removed: number }

/** 바꾸기 앞뒤로 도는 지표를 견주어, 새로 켜지거나 꺼진 것을 알려 준다. 바뀐 것이 없으면 고친 때를 남기지 않는다 */
function change(ctx: AppContext, tree: EntityNode[], e: EntityNode, run: (w: Writer) => void): PoolChange {
  const on = (): Map<string, Ref> => {
    const cfg = new DetectConfig(ctx.sys, tree);
    if (e.status !== '운영') return new Map();
    return new Map([...BASE_META, ...cfg.customs].filter((m) => cfg.active(m.id, e.entity_code)).map((m) => [m.id, { id: m.id, name: m.name }]));
  };
  return ctx.sys.tx(() => {
    const before = on();
    const w = new Writer(ctx, e.entity_code);
    run(w);
    const { added, updated, removed } = w.count;
    if (!added && !updated && !removed) return { ...w.count, on: [], off: [] };
    setSetting(ctx.sys, touchedKey(e.entity_code), ctx.now());
    const after = on();
    return { ...w.count, on: [...after.values()].filter((x) => !before.has(x.id)), off: [...before.values()].filter((x) => !after.has(x.id)) };
  });
}

class Writer {
  readonly count: Count = { added: 0, updated: 0, removed: 0 };
  readonly rows: Map<string, PoolRow>;
  private ctx: AppContext;
  private code: string;
  constructor(ctx: AppContext, code: string) { this.ctx = ctx; this.code = code; this.rows = find(ctx, code); }

  add(risk: LibraryRisk, by: string, o: Partial<Fields> & { source: string; reason: string | null }): void {
    this.ctx.sys.run(`INSERT INTO pool_items (entity_code, risk_id, status, likelihood, impact, owner_id, note, source, reason, added_by, added_at, updated_at)
      VALUES (:code, :risk, :status, :likelihood, :impact, :owner, :note, :source, :reason, :by, :at, :at)`, {
      code: this.code, risk: risk.id, status: o.status ?? '적용', likelihood: o.likelihood ?? risk.likelihood, impact: o.impact ?? risk.impact, owner: o.owner_id ?? null, note: o.note ?? null, source: o.source, reason: o.reason, by, at: this.ctx.now(),
    });
    this.count.added += 1;
  }
  /** 실제로 달라진 것이 있을 때만 쓴다 */
  update(old: PoolRow, next: Partial<Fields>): boolean {
    const to: Fields = { status: old.status, likelihood: old.likelihood, impact: old.impact, owner_id: old.owner_id, note: old.note, ...next };
    if ((Object.keys(to) as (keyof Fields)[]).every((k) => to[k] === old[k])) return false;
    this.ctx.sys.run('UPDATE pool_items SET status = :status, likelihood = :likelihood, impact = :impact, owner_id = :owner_id, note = :note, updated_at = :at WHERE entity_code = :code AND risk_id = :risk', { ...to, at: this.ctx.now(), code: this.code, risk: old.risk_id });
    this.count.updated += 1;
    return true;
  }
  remove(id: string): void {
    this.count.removed += this.ctx.sys.run('DELETE FROM pool_items WHERE entity_code = :code AND risk_id = :id', { code: this.code, id }).changes;
  }
}

export const ADD_SOURCES = ['추천', '직접'] as const;

export function addRisks(ctx: AppContext, tree: EntityNode[], e: EntityNode, user: User, ids: string[], source: (typeof ADD_SOURCES)[number]): PoolChange {
  const risks = riskMap(ctx.sys);
  const unknown = ids.filter((id) => !risks.has(id));
  if (unknown.length) throw badRequest(`라이브러리에 없는 리스크입니다: ${unknown.slice(0, 3).map((s) => s.slice(0, 40)).join(', ')}`);
  return change(ctx, tree, e, (w) => {
    for (const id of new Set(ids)) {
      const old = w.rows.get(id);
      const risk = risks.get(id) as LibraryRisk;
      // 남아 있던 메모는 제외한 까닭이라 다시 적용하면 맞지 않는다
      if (old) { if (old.status === '제외') w.update(old, { status: '적용', note: null }); } else w.add(risk, user.id, { source, reason: source === '추천' ? scoreRisk(e, risk).reasons.slice(0, 2).join(', ') || null : null });
    }
  });
}

/** 원본에서 제외한 항목은 그 회사의 사정이므로 가져오지 않는다. 담당자도 가져오지 않는다 */
export function copyPool(ctx: AppContext, tree: EntityNode[], e: EntityNode, user: User, from: EntityNode, mode: 'merge' | 'replace'): PoolChange {
  if (from.entity_code === e.entity_code) throw badRequest('다른 법인을 골라 주세요.');
  const risks = riskMap(ctx.sys);
  const source = [...find(ctx, from.entity_code).values()].filter((r) => r.status === '적용' && risks.has(r.risk_id));
  if (!source.length) throw badRequest(`${from.entity_name}의 Pool이 비어 있어 가져올 항목이 없습니다.`);
  return change(ctx, tree, e, (w) => {
    if (mode === 'replace') for (const id of w.rows.keys()) if (!source.some((r) => r.risk_id === id)) w.remove(id);
    for (const r of source) {
      const old = w.rows.get(r.risk_id);
      const { likelihood, impact, note } = r;
      // 이 법인을 보는 사람이 원본 법인은 못 볼 수 있어 어디에서 가져왔는지는 작업 기록에만 남긴다
      if (!old) w.add(risks.get(r.risk_id) as LibraryRisk, user.id, { likelihood, impact, note, source: '복사', reason: '다른 법인의 Pool에서 가져온 항목' });
      else if (mode === 'replace') w.update(old, { status: '적용', likelihood, impact, note });
    }
  });
}

export interface ItemPatch { status?: '적용' | '제외'; likelihood?: number; impact?: number; owner_id?: string | null; note?: string | null }

export function updateItem(ctx: AppContext, tree: EntityNode[], e: EntityNode, riskId: string, p: ItemPatch): { before: Fields; after: Partial<Fields>; change: PoolChange } {
  const old = find(ctx, e.entity_code).get(riskId);
  if (!old) throw notFound('이 법인의 Pool에 없는 리스크입니다.');
  const next: Partial<Fields> = {};
  if (p.likelihood !== undefined) next.likelihood = score('발생가능성', p.likelihood);
  if (p.impact !== undefined) next.impact = score('영향', p.impact);
  if (p.owner_id !== undefined) {
    next.owner_id = p.owner_id || null;
    if (next.owner_id && next.owner_id !== old.owner_id && !ownersOf(ctx, e.entity_code).some((o) => o.id === next.owner_id)) throw badRequest('담당자는 이 법인을 맡은 사용자 가운데에서 골라 주세요.');
  }
  if (p.note !== undefined) next.note = cleanNote(p.note);
  Object.assign(next, statusChange(old, p.status, next.note));
  const { status, likelihood, impact, owner_id, note } = old;
  return { before: { status, likelihood, impact, owner_id, note }, after: next, change: change(ctx, tree, e, (w) => { w.update(old, next); }) };
}

/** 제외하려면 까닭을 새로 적어야 하고, 다시 적용하면 그 까닭을 지운다. note가 undefined면 메모를 건드리지 않은 것이다 */
function statusChange(old: PoolRow | undefined, status: PoolRow['status'] | undefined, note: string | null | undefined): Partial<Fields> {
  const to = status ?? old?.status ?? '적용';
  if (to === '제외' && !(old?.status === '제외' && note === undefined) && !note) throw badRequest('제외하려면 이 법인에서 보지 않는 까닭을 메모에 적어 주세요.');
  if (to === '적용' && old?.status === '제외' && note === undefined) return { status: to, note: null };
  return { status: to };
}

export const removeItems = (ctx: AppContext, tree: EntityNode[], e: EntityNode, ids: string[]): PoolChange => change(ctx, tree, e, (w) => { for (const id of new Set(ids)) w.remove(id); });

export const IMPORT_LIMIT = 500;

/** 엑셀에서 읽은 행을 반영한다. 빈 칸은 바꾸지 않고, 파일에 없는 항목도 그대로 둔다. 틀린 행은 건너뛰고 까닭을 돌려준다 */
export function importRows(ctx: AppContext, tree: EntityNode[], e: EntityNode, user: User, rows: PoolImportRow[]): Omit<PoolImportResult, 'view'> & { change: PoolChange } {
  if (rows.length > IMPORT_LIMIT) throw badRequest(`한 번에 ${IMPORT_LIMIT}행까지 올릴 수 있습니다. 지금 파일은 ${rows.length}행입니다.`);
  const risks = riskMap(ctx.sys);
  const byNumber = new Map([...risks.keys()].map((id) => [idKey(id), id]));
  const unknown = new Set<string>();
  const errors: NonNullable<PoolImportResult['errors']> = [];
  const seen = new Set<string>();
  let unchanged = 0;
  const done = change(ctx, tree, e, (w) => {
    for (const [i, r] of rows.entries()) {
      const raw = r.risk_id.normalize('NFKC').trim().slice(0, 60);
      const id = byNumber.get(idKey(raw));
      if (raw && !id) { unknown.add(raw); continue; }
      try {
        if (!id) throw badRequest('리스크 번호가 비어 있습니다.');
        if (seen.has(id)) throw badRequest('같은 번호가 앞에 이미 있습니다. 한 행만 남겨 주세요.');
        seen.add(id);
        const old = w.rows.get(id);
        const status = r.status?.trim() || undefined;
        if (status && status !== '적용' && status !== '제외') throw badRequest("적용 여부는 '적용'이나 '제외'로 적어 주세요.");
        const note = cleanNote(r.note) ?? undefined;
        const next: Partial<Fields> = { ...(note === undefined ? {} : { note }) };
        for (const [k, label] of [['likelihood', '발생가능성'], ['impact', '영향']] as const) if (r[k] != null && r[k] !== '') next[k] = score(label, typeof r[k] === 'string' ? numberOf(r[k]) : r[k]);
        // 제외한 까닭을 그대로 둔 채 '적용'으로만 바꾼 행은 까닭을 지운다
        const kept = old?.status === '제외' && status === '적용' && note === old.note;
        if (kept) delete next.note;
        Object.assign(next, statusChange(old, status as PoolRow['status'] | undefined, kept ? undefined : note));
        if (!old) w.add(risks.get(id) as LibraryRisk, user.id, { ...next, source: '엑셀', reason: '엑셀로 올린 항목' });
        else if (!w.update(old, next)) unchanged += 1;
      } catch (err) {
        if (!(err instanceof Error) || err.name !== 'ApiError') throw err;
        errors.push({ row: i + 1, risk_id: id ?? raw, message: err.message });
      }
    }
  });
  return { added: done.added, updated: done.updated, unknown: [...unknown], unchanged, errors, change: done };
}

/** 대소문자, 띄어쓰기, 번호 앞의 0이 달라도 같은 리스크로 본다. R-P2P-1 = r-p2p-01 */
const idKey = (id: string): string => id.normalize('NFKC').toUpperCase().replace(/\s/g, '').replace(/[‐-―−]/g, '-').replace(/-0+(?=\d+$)/, '-');
/** '4', '04', '4점', '４'를 숫자로. 읽을 수 없으면 NaN */
const numberOf = (s: string): number => { const m = /^0*(\d+)(?:\.0+)?점?$/.exec(s.normalize('NFKC').trim()); return m ? Number(m[1]) : NaN; };

// ───────────── 통제기술서(엑셀) ─────────────

const COL = { id: '리스크 번호', status: '적용 여부', likelihood: '발생가능성(1~5)', impact: '영향도(1~5)', note: '메모' } as const;
const COVERAGE: Record<PoolItem['coverage'], string> = { auto: '지표로 상시 점검', partial: '일부만 상시 점검', manual: '담당자가 직접 평가' };
const numbered = (v: string[]): string | null => (v.length ? v.map((s, i) => (v.length > 1 ? `${i + 1}) ${s}` : s)).join(' \n') : null);

export function rcmSheet(v: PoolView): SheetData[] {
  const columns: [string, number, (x: PoolItem) => string | number | null][] = [
    [COL.id, 13, (x) => x.risk.id], ['리스크 이름', 30, (x) => x.risk.name], ['업무 프로세스', 16, (x) => PROCESS_NAME[x.risk.process]], ['세부 업무', 18, (x) => x.risk.subprocess || null], ['리스크 유형', 13, (x) => x.risk.type],
    ['리스크 설명', 50, (x) => x.risk.statement], ['원인', 40, (x) => numbered(x.risk.causes)], ['예상되는 영향', 40, (x) => numbered(x.risk.impacts)],
    ['통제 활동', 50, (x) => numbered(x.risk.controls.map((c) => `${c.name} (${c.type}, ${c.method})`))],
    [COL.likelihood, 16, (x) => x.likelihood], [COL.impact, 13, (x) => x.impact], ['고유위험 점수', 14, (x) => x.inherent], ['현재 점수', 11, (x) => x.current], ['현재 단계', 11, (x) => LEVEL_LABEL[x.level]],
    ['담당자', 14, (x) => x.owner_name], ['점검 방식', 18, (x) => COVERAGE[x.coverage]], ['연결 지표', 34, (x) => numbered(x.indicators.map((i) => `${i.name} (${i.id})`))], ['열린 알림', 11, (x) => x.open],
    ['근거 규정', 34, (x) => numbered(x.risk.regulations)], [COL.status, 11, (x) => x.status], [COL.note, 40, (x) => x.note], ['담은 날', 12, (x) => x.added_at.slice(0, 10) || null],
  ];
  const e = v.entity;
  const guide: (string | number | null)[][] = [
    ['안내', '대상 법인', `${e.entity_name} (${e.entity_code}, ${ENTITY_TYPE_LABEL[e.entity_type]}, ${INDUSTRY_NAME[e.industry]})`],
    ['안내', '고칠 수 있는 열', `${COL.likelihood}, ${COL.impact}, ${COL.status}, ${COL.note}만 읽습니다. 나머지 열은 참고용이라 고쳐도 반영하지 않습니다.`],
    ['안내', '항목 더하기', '새 줄에 라이브러리의 리스크 번호만 적어도 됩니다. 점수를 비우면 라이브러리 점수를 씁니다.'],
    ['안내', '빈 칸과 빠진 줄', '빈 칸은 바꾸지 않습니다. 줄을 지워도 Pool에서 빠지지 않습니다. 빼려면 화면에서 빼거나 적용 여부를 제외로 바꿔 주세요.'],
    ['안내', '담당자', '담당자는 화면에서 정합니다.'],
    ['안내', '현재 점수', SCORING],
    [COL.status, '적용', '이 법인에서 관리하는 리스크입니다. 연결된 지표로 날마다 점검합니다.'],
    [COL.status, '제외', '검토했지만 이 법인에는 맞지 않는 리스크입니다. 메모에 까닭을 적어야 합니다.'],
    ...['5년에 한 번도 일어나기 어렵습니다.', '몇 년에 한 번 일어날 수 있습니다.', '1년에 한 번쯤 일어날 수 있습니다.', '1년에 여러 번 일어날 수 있습니다.', '거의 달마다 일어날 수 있습니다.'].map((d, i) => [COL.likelihood, i + 1, d]),
    ...['업무에 거의 지장이 없습니다.', '한 부서 안에서 해결할 수 있습니다.', '법인의 손익이나 일정에 영향을 줍니다.', '법인의 재무제표나 대외 신뢰에 큰 영향을 줍니다.', '그룹 전체의 손실, 제재, 인명 피해로 이어질 수 있습니다.'].map((d, i) => [COL.impact, i + 1, d]),
    ...BANDS.map(([min, level], i) => ['현재 단계', LEVEL_LABEL[level], `${min}점부터 ${i ? BANDS[i - 1][0] - 1 : 25}점까지입니다.`]),
    ...LIB_PROCESSES.map((p) => ['업무 프로세스', p.name, p.desc]),
  ];
  return [
    { name: '통제기술서', columns: columns.map(([header, width]) => ({ header, width })), rows: v.items.map((x) => columns.map(([, , get]) => get(x))) },
    { name: '작성 안내', columns: [{ header: '구분', width: 18 }, { header: '값', width: 22 }, { header: '설명', width: 100 }], rows: guide },
  ];
}

type SheetRow = Record<string, unknown>;
const ALIASES: Record<keyof typeof COL, string[]> = {
  id: ['리스크번호', '리스크id', '리스크코드', 'riskid', 'risk_id'], status: ['적용여부', '상태', 'status'], likelihood: ['발생가능성', '발생가능성점수', 'likelihood'], impact: ['영향도', '영향점수', 'impact'], note: ['메모', '비고', 'note'],
};
/** 열 이름에서 띄어쓰기와 괄호 안 설명을 뗀다 */
const headKey = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\(.*?\)|\s/g, '');
const finder = (rows: SheetRow[], k: keyof typeof COL): string | undefined => {
  const heads = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return heads.find((h) => ALIASES[k].includes(headKey(h)));
};

/** 올린 파일의 여러 시트 가운데 통제기술서를 고른다 */
export const pickRcm = <T extends { rows: SheetRow[] }>(sheets: T[]): T | undefined => sheets.find((s) => finder(s.rows, 'id'));

/** 엑셀 한 시트의 행에서 올릴 값만 꺼낸다. 값이 맞는지는 서버가 행마다 따진다 */
export function parseRcm(rows: SheetRow[]): PoolImportRow[] {
  const id = finder(rows, 'id');
  if (!id) throw badRequest(`'${COL.id}' 열을 찾지 못했습니다. 내려받은 통제기술서의 첫 줄에 있는 열 이름을 그대로 두고 올려 주세요.`);
  const [status, likelihood, impact, note] = (['status', 'likelihood', 'impact', 'note'] as const).map((k) => finder(rows, k));
  const text = (r: SheetRow, k: string | undefined): string | null => (k === undefined || r[k] == null ? null : String(r[k]).trim() || null);
  const num = (r: SheetRow, k: string | undefined): number | string | null => { const s = text(r, k); if (s == null) return null; const n = numberOf(s); return Number.isNaN(n) ? s : n; };
  return rows.filter((r) => Object.values(r).some((v) => v != null && String(v).trim() !== ''))
    .map((r) => ({ risk_id: text(r, id) ?? '', likelihood: num(r, likelihood), impact: num(r, impact), note: text(r, note), status: text(r, status) }));
}
