// 풀어 낸 질문을 SQL로 조립한다. 화면에 그대로 보이고 사람이 고쳐 쓰는 글이라 읽기 쉬운 모양으로 만든다.
import type { ChartSpec, ResultSet, ValueFormat } from '../types.ts';
import type { ResultColumn } from '../api/contract.ts';
import type { DetectConfig } from '../detect/config.ts';
import { addDays, monthOf } from '../time.ts';
import { CURRENCY, BASES, COND, DIMS, MEASURES, VALUES, timeDims } from './semantic.ts';
import type { Base, Col, DimKey, Measure } from './semantic.ts';
import type { Limit, Plan } from './plan.ts';
import { isTime } from './plan.ts';
import { earlier, periodShort } from './period.ts';
import type { Period } from './period.ts';
import { lit, ruleBase, ruleSql } from './rules.ts';

export interface CompileEnv {
  today: string;
  /** 볼 수 있는 법인 가운데 이번에 물은 범위 */
  codes: string[];
  /** 담당자 번호와 이름 */
  users: Map<string, string>;
  cfg: () => DetectConfig;
}
export interface MeasureCol { name: string; key: string; format: ValueFormat; /** 견줄 기간의 값, 비중처럼 곁들인 열 */ role: 'main' | 'prev' | 'delta' | 'share' | 'part'; label: string }
export interface Compiled {
  sql: string;
  hints: Record<string, Partial<Omit<ResultColumn, 'name'>>>;
  dims: { key: DimKey; name: string }[];
  measures: MeasureCol[];
  limit: number;
  /** 줄 수를 자르기 전의 건수와 합계. 열 이름은 n, total */
  totals: string | null;
  /** 내역에서 금액이 있는 열. 잘리지 않은 내역이면 합계를 따로 묻지 않고 여기서 더한다 */
  amountAt?: number;
}
/** 조건을 걸 수 없는 자료일 때 */
export class PlanError extends Error {}

export const LIST_LIMIT = 200;
const q = (name: string): string => (/^[가-힣A-Za-z_][가-힣A-Za-z0-9_]*$/.test(name) ? name : `"${name}"`);
const ORDERED: DimKey[] = ['weekday', 'hour', 'severity', 'grade'];
/** 값이 비어 있을 수 있는 기준에 보일 말 */
const BLANK: Partial<Record<DimKey, string>> = { assignee: '담당자 없음', approver: '승인자 없음', item: '품목 정보 없음', item_group: '품목 정보 없음', contract_method: '발주 정보 없음', dept: '부서 정보 없음', verdict: '아직 끝나지 않음' };
/** 카드 내역과 건수는 취소한 결제와 취소 전표를 모두 뺀다. 합계만 음수 전표를 더해 상쇄한다 */
const LIST_WHERE: Record<string, string> = { card_transactions: "t.approval_status <> '취소' AND t.amount_krw > 0" };
/** 법인마다 따로 있지만 몇 곳뿐이라 열 개에서 자르지 않는 기준 */
const FEW = new Set<DimKey>(['warehouse', 'line', 'site']);
/** 법인마다 마지막으로 결산한 달이 다르다 */
const PER_ENTITY_LATEST = new Set(['monthly_financials']);

/** 뜻 사전에 없는 측정값: 'avg:지급액'처럼 건당 평균을 낸 것, 지표로 찾은 건의 건수와 금액 */
export function measureOf(key: string, base: string): Measure {
  if (key === 'rule_count') return { key, label: '건수', words: [], base, sql: 'COUNT(*)', format: 'int', desc: '지표의 조건에 맞는 건의 수입니다.' };
  if (key === 'rule_amount') return { key, label: '관련 금액', words: [], base, sql: `SUM(${ruleBase(base.slice(5)).amount ?? '0'})`, format: 'krw', desc: '지표의 조건에 맞는 건의 금액 합계입니다.' };
  if (key.startsWith('avg:')) { const m = MEASURES[key.slice(4)]; return { ...m, key, label: `평균 ${m.label}`, sql: m.sql.replace(/^SUM/, 'AVG'), ratio: true, desc: `${m.label}의 한 건 평균입니다.`, parts: [['건수', 'COUNT(*)', 'int']] }; }
  if (key.startsWith('count:')) { const m = MEASURES[key.slice(6)]; return { ...m, key, label: '건수', sql: 'COUNT(*)', format: 'int', ratio: undefined, parts: undefined, once: undefined, desc: `${m.label}에 해당하는 건의 수입니다.` }; }
  return MEASURES[key];
}
export const measuresOf = (p: Plan): Measure[] => p.measures.map((k) => measureOf(k, p.base));

/** 기간을 만기나 기한으로 재는 물음에서 볼 날짜 */
export const DUE: Record<string, { sql: string; label: string }> = { contracts: { sql: 'ct.end_date', label: '끝나는 날' }, ap_invoices: { sql: 'i.due_date', label: '지급 기일' }, ar_invoices: { sql: 'r.due_date', label: '회수 기일' }, risk_alerts: { sql: 'a.due_date', label: '처리 기한' }, safety_inspections: { sql: 'sp.planned_date', label: '점검 예정일' } };

/** '가장 오래된'을 어느 날짜로 잴지. 받을 돈과 줄 돈은 기한부터, 나머지는 자료의 날짜부터 잰다 */
export const AGE: Record<string, string> = { ar_invoices: 'r.due_date', ap_invoices: 'i.due_date', user_accounts: 'ua.last_login_date', employees: 'u.hire_date' };

/** 날짜를 따로 재는 측정값이면 시간 기준도 그 날짜로 바꾼다 */
export function baseOf(p: Pick<Plan, 'base' | 'rule' | 'due'>, m?: Measure): Base {
  const id = p.base.startsWith('rule:') ? p.base.slice(5) : null;
  const b = id ? ruleBase(id, m?.rule?.amount) : BASES[p.base];
  const d = p.due && DUE[p.base] ? { ...DUE[p.base], type: 'date' as const } : m?.date;
  return d ? { ...b, date: d.sql, dateType: d.type, dateLabel: d.label, dims: { ...b.dims, ...timeDims(d.sql, d.type) } } : b;
}
/** 지표의 기준값으로 돌릴 때 법인마다 다른 기준을 지킨다 */
function ruleCte(id: string, over: Record<string, number>, env: CompileEnv): string {
  const cfg = env.cfg();
  const groups = new Map<string, string[]>();
  for (const c of env.codes) { const k = JSON.stringify({ ...cfg.get(id, c).params, ...over }); groups.set(k, [...(groups.get(k) ?? []), c]); }
  const parts = [...groups].map(([k, codes]) => ruleSql(id, JSON.parse(k), env.today, groups.size > 1 ? codes : null));
  if (parts.length === 1) return parts[0];
  return parts.map((s, i) => `SELECT * FROM (\n${s}\n) g${i + 1}`).join('\nUNION ALL\n');
}

class Query {
  base: Base;
  env: CompileEnv;
  joins = new Set<string>();
  where: string[] = [];
  constructor(base: Base, env: CompileEnv) { this.base = base; this.env = env; if (base.where) this.where.push(base.where); }
  need(keys: string[] | undefined): void {
    for (const k of keys ?? []) { this.need(this.base.joins[k]?.needs); this.joins.add(k); }
  }
  fill(sql: string, n?: number): string { return sql.replace(/\{today\}/g, lit(this.env.today)).replace(/\{n\}/g, String(n ?? '')); }
  dim(d: DimKey): Col {
    const c = this.base.dims[d];
    if (!c) throw new PlanError(`${this.base.noun} 자료는 ${DIMS[d].label}별로 나눌 수 없습니다.`);
    this.need(c.joins);
    if (d === 'assignee' && this.env.users.size) return { ...c, sql: `CASE ${c.sql} ${[...this.env.users].slice(0, 200).map(([id, name]) => `WHEN ${lit(id)} THEN ${lit(name)}`).join(' ')} END`, key: c.sql };
    return c;
  }
  /** 보일 값과 묶을 열쇠 */
  shown(d: DimKey): string { const c = this.dim(d); const b = BLANK[d]; return b && !isMaster(this.base, d) ? `coalesce(${c.sql}, '${b}')` : c.sql; }
  period(p: Period): void {
    const { date, dateType } = this.base;
    if (!date) return;
    if (dateType === 'month') { const [a, b] = [monthOf(p.from), monthOf(p.to)]; this.where.push(a === b ? `${date} = ${lit(a)}` : `${date} BETWEEN ${lit(a)} AND ${lit(b)}`); return; }
    if (dateType === 'datetime') { this.where.push(`${date} >= ${lit(p.from)} AND ${date} < ${lit(addDays(p.to, 1))}`); return; }
    this.where.push(p.from === p.to ? `${date} = ${lit(p.from)}` : `${date} BETWEEN ${lit(p.from)} AND ${lit(p.to)}`);
  }
  from(): string {
    const { base } = this;
    return [`FROM ${base.table.startsWith('rule:') ? 'hits' : base.table} ${base.a}`, ...[...this.joins].map((k) => base.joins[k].sql)].join('\n');
  }
  cond(): string { return this.where.length ? `\nWHERE ${[...new Set(this.where)].map((w) => (/ OR /.test(w) && !/^\(.*\)$/s.test(w) ? `(${w})` : w)).join('\n  AND ')}` : ''; }
}
const isMaster = (b: Base, d: DimKey): boolean => !b.dims[d]?.joins;

const num = (v: number): string => String(v);
function limitSql(expr: string, l: Limit): string {
  const out: string[] = [];
  if (l.min != null) out.push(`${expr} ${l.minStrict ? '>' : '>='} ${num(l.min)}`);
  if (l.max != null) out.push(`${expr} ${l.maxStrict ? '<' : '<='} ${num(l.max)}`);
  return out.join(' AND ');
}

/** 조건을 뺄 것(skip)은 비중을 구할 때 분모에 남기려고 따로 뗀 조건이다 */
function filters(p: Plan, x: Query, m: Measure | undefined, period: Period | null, opt: { list?: boolean; skipConds?: boolean } = {}): void {
  const { base } = x;
  const mw = opt.list && LIST_WHERE[base.table] && (!m || m.key === 'card') ? LIST_WHERE[base.table] : m?.where;
  if (mw) x.where.push(x.fill(mw));
  x.need(m?.joins);
  if (p.entities.length) x.where.push(`${base.a}.entity_code IN (${p.entities.map(lit).join(', ')})`);
  if (p.etype) { x.need(['e']); x.where.push(p.etype === 'KR' ? "e.country = 'KR'" : `e.entity_type = ${lit(p.etype)}`); }
  if (base.table === 'risk_scores') { const all = !p.dims.includes('process') && !p.values.some((v) => v.dim === 'process'); x.where.push(all ? "rs.process = 'ALL'" : "rs.process <> 'ALL'"); }
  if (period) x.period(period);
  if (m?.latest && !p.dims.some(isTime) && base.date && !(period && monthOf(period.from) === monthOf(period.to))) {
    const col = base.date.split('.')[1];
    const inner = [...(PER_ENTITY_LATEST.has(base.table) ? [`z.entity_code = ${base.a}.entity_code`] : []), ...(base.table === 'kri_values' && m.where ? [m.where.replace(/kv\./g, 'z.')] : []),
      ...(period ? [base.dateType === 'month' ? `z.${col} BETWEEN ${lit(monthOf(period.from))} AND ${lit(monthOf(period.to))}` : `z.${col} BETWEEN ${lit(period.from)} AND ${lit(period.to)}`] : [])];
    x.where.push(`${base.date} = (SELECT MAX(z.${col}) FROM ${base.table} z${inner.length ? ` WHERE ${inner.join(' AND ')}` : ''})`);
  }
  if (!opt.skipConds) for (const w of condSql(p, x)) x.where.push(w);
  for (const n of p.names) {
    const c = x.dim(n.dim);
    x.where.push(n.names.length === 1 ? `${c.sql} = ${lit(n.names[0])}` : `${c.sql} IN (${n.names.map(lit).join(', ')})`);
  }
  for (const l of p.limits) {
    if (l.on === 'row') { if (!base.amount) throw new PlanError(`${base.noun} 자료에는 건별 금액이 없어 금액으로 고를 수 없습니다.`); x.where.push(limitSql(base.amount, l)); }
    if (l.on === 'value' && m?.row) x.where.push(limitSql(m.row, l));
  }
}

/** 조건과 정해진 값. 같은 기준의 값이 여럿이면 하나라도 맞으면 된다 */
function condSql(p: Plan, x: Query): string[] {
  const out: string[] = [];
  const { table, noun } = x.base;
  for (const c of p.conds) {
    const on = COND[c.key].on[table];
    if (!on) throw new PlanError(`${noun} 자료에는 '${COND[c.key].label.replace('{n}', String(c.n ?? COND[c.key].n ?? ''))}'이라는 조건을 걸 수 없습니다.`);
    x.need(on.joins);
    if (on.sql) out.push(x.fill(on.sql, c.n ?? COND[c.key].n));
  }
  const by = new Map<string, (string | number)[]>();
  for (const v of p.values) {
    const on = VALUES.find((w) => w.dim === v.dim && w.value === v.value && w.on[table])?.on[table];
    if (!on) {
      // 지표로 찾은 결과는 보이는 열로 고른다
      const col = x.base.dims[v.dim];
      if (!col) throw new PlanError(`${noun} 자료에서는 '${v.say}'만 골라 볼 수 없습니다.`);
      x.need(col.joins);
      by.set(col.sql, [...(by.get(col.sql) ?? []), v.value]);
      continue;
    }
    x.need(on.joins);
    by.set(on.sql, [...(by.get(on.sql) ?? []), v.value]);
  }
  for (const [sql, vs] of by) out.push(vs.length === 1 ? `${sql} = ${lit(vs[0])}` : `${sql} IN (${vs.map(lit).join(', ')})`);
  return out;
}

const additive = (m: Measure): boolean => /^(SUM\(|COUNT\(\*\))/.test(m.sql) && !m.ratio;
/** SUM(…)의 안쪽 */
const inner = (m: Measure): string => (m.sql === 'COUNT(*)' ? '1' : m.sql.slice(4, -1));
const canCount = (m: Measure, b: Base): boolean => m.sql.startsWith('SUM(') && m.format === 'krw' && b.dateType !== 'month' && !m.once && !m.rule && /SUM\([a-z0-9]+\.\w+\)/.test(m.sql);

/** 비중이 전체 가운데 이 조건의 몫을 묻는 것인지, 묶음마다의 몫을 묻는 것인지 */
export const shareOfCond = (p: Plan): boolean => p.share === true && (p.conds.length > 0 || p.values.length > 0) && (!p.dims.length || p.dims.every((d) => isTime(d) || d === 'entity' || d === 'country' || d === 'dept'));

export function compile(p: Plan, env: CompileEnv): Compiled {
  const codes = env.codes.filter((c) => !p.entities.length || p.entities.includes(c));
  const wide = codes.length > 1;
  const ms = measuresOf(p);
  const hints: Compiled['hints'] = {};
  const withs: string[] = [];
  const ruleId = p.base.startsWith('rule:') ? p.base.slice(5) : null;
  if (ruleId) withs.push(`hits AS (\n${ruleCte(ruleId, p.rule?.id === ruleId ? p.rule.params : ms[0]?.rule?.params ?? {}, { ...env, codes })}\n)`);
  const head = (sql: string): string => (withs.length ? `WITH ${withs.join(',\n')}\n${sql}` : sql);

  // ───── 내역 ─────
  if (p.kind === 'list') {
    const m = ms[0];
    const base = baseOf(p, m);
    const x = new Query(base, env);
    x.need(base.listJoins);
    filters(p, x, m, p.period, { list: true });
    const cols = [...base.list];
    if (wide && !p.entities.some((_, __, a) => a.length === 1)) cols.splice(base.date && cols[0].includes(base.date.split('.')[1]) ? 1 : 0, 0, 'e.short_name AS 법인');
    const extra = (sql: string, label: string, format: ValueFormat): void => { cols.splice(Math.max(2, cols.length - 1), 0, `${sql} AS ${q(label)}`); hints[label] = { format }; };
    if (m?.row && !cols.includes(m.row)) extra(/[*/]/.test(m.row) ? `round(${m.row})` : m.row, m.key === 'overdue_ar' ? '못 받은 금액' : m.label, m.format);
    // 통화를 가려 물었으면 그 통화로 얼마였는지도 보여 준다
    const cur = p.values.some((v) => v.dim === 'currency') || p.conds.some((c) => c.key === 'foreign') ? CURRENCY.find(([t]) => t === base.table)?.[1] : undefined;
    if (cur && base.table !== 'fx_exposures') cols.splice(Math.max(2, cols.length - 1), 0, `${cur}.currency`, `${cur}.amount`);
    const due = p.conds.some((c) => c.key.startsWith('overdue')) || m?.key === 'overdue_ar' || m?.key === 'late_inspection';
    const dueCol = { ap_invoices: 'i.due_date', ar_invoices: 'r.due_date', safety_inspections: 'sp.planned_date', risk_alerts: 'a.due_date', contracts: 'ct.end_date' }[base.table];
    if (due && dueCol) extra(`CAST(julianday(${lit(env.today)}) - julianday(${dueCol}) AS INTEGER)`, '지난 날수', 'days');
    const limit = Math.min(p.top ?? LIST_LIMIT, 1000);
    const money = m?.row ?? base.amount;
    const date = base.date ? `${base.date} DESC` : null;
    const age = AGE[base.table] ?? base.date;
    const order = p.sort === 'oldest' && age ? age : p.sort === 'recent' || !money ? (base.order && p.sort !== 'recent' ? base.order : date) : p.sort === 'desc' ? `${money} DESC` : p.sort === 'asc' ? `${money}` : base.order ?? date;
    const sql = head(`SELECT ${cols.join(', ')}\n${x.from()}${x.cond()}\nORDER BY ${order ?? cols[0].split(' AS ')[0]}\nLIMIT ${limit}`);
    const t = new Query(base, env);
    filters(p, t, m, p.period, { list: true });
    // 알림의 금액은 같은 거래가 겹치고 비율형 지표의 잔액도 섞여 있어 그대로 더하지 않는다
    const sum = !money || !base.amount || base.table === 'risk_alerts' ? null : m?.row && m.format === 'krw' && !m.ratio ? m.row : base.amount;
    const amountAt = cols.findIndex((c) => c.split(' AS ')[0] === sum);
    return { sql, hints, dims: [], measures: [], limit, ...(amountAt >= 0 ? { amountAt } : {}), totals: head(`SELECT COUNT(*) AS n${sum ? `, SUM(${sum}) AS total` : ''}\n${t.from()}${t.cond()}`) };
  }

  // ───── 합계 ─────
  const dims: Compiled['dims'] = p.dims.map((key) => ({ key, name: DIMS[key].label }));
  const cols: MeasureCol[] = [];
  const main = ms[0];
  const ofCond = shareOfCond(p) && additive(main);
  const local = wide && p.dims.some((d) => DIMS[d].local) && !p.dims.includes('entity');
  const sameWhere = ms.every((m) => m.base === main.base && m.where === main.where && m.date === main.date && !m.once) && !p.compare;
  const time = p.dims.filter(isTime);
  const others = p.dims.filter((d) => !isTime(d));

  const block = (m: Measure, period: Period | null): { x: Query; keys: string[]; shown: string[] } => {
    const base = baseOf({ ...p, base: ruleId ? p.base : m.base }, m);
    const x = new Query(base, env);
    const shown = p.dims.map((d) => x.shown(d));
    if (local) { x.need(['e']); shown.push('e.short_name'); }
    const keys = p.dims.flatMap((d) => { const c = x.dim(d); return [...(c.key ? c.key.split(', ') : []), c.sql]; });
    if (local) keys.push('e.short_name');
    filters(p, x, m, period, { skipConds: ofCond });
    return { x, keys: [...new Set(keys)], shown };
  };
  /** 값이 많은 기준을 날짜와 함께 볼 때는 큰 것 몇 개만 남긴다 */
  const narrow = (m: Measure, period: Period | null, x: Query): void => {
    if (!time.length || others.length !== 1 || ['entity', 'country', 'etype', 'severity', 'process', 'source', 'weekday'].includes(others[0])) return;
    const y = block(m, period);
    const key = y.x.dim(others[0]);
    const k = key.key ?? key.sql;
    y.x.where.push(`${key.sql} IS NOT NULL`);
    x.where.push(`(${k}) IN (\n    SELECT ${k} ${y.x.from().replace(/\n/g, ' ')}${y.x.cond().replace(/\n\s*/g, ' ')}\n    GROUP BY ${k} ORDER BY ${m.sql} ${p.sort === 'asc' ? 'ASC' : 'DESC'} LIMIT ${p.top ?? 5}\n  )`);
  };
  const names = [...dims.map((d) => d.name), ...(local ? ['법인'] : [])];
  const put = (c: MeasureCol): string => { cols.push(c); hints[c.name] = { format: c.format, label: c.label }; return q(c.name); };
  let body: string;
  let orderBy = '';
  /** '상위 5개 달'처럼 시간 기준만 두고 순위를 물었을 때 */
  const bestTimes = !!p.top && !others.length;
  const having = p.limits.filter((l) => l.on === 'group' || l.on === 'count');
  const wanted = p.sort === 'asc' ? 'ASC' : 'DESC';
  const rank = (name: string): string => `${q(name)} ${wanted}`;

  if (sameWhere) {
    const { x, keys, shown } = block(main, p.period);
    narrow(main, p.period, x);
    const select = shown.map((s, i) => `${s} AS ${q(names[i])}`);
    if (ofCond) {
      const y = new Query(x.base, env);
      const cond = condSql(p, y).map((w) => (/ OR /.test(w) ? `(${w})` : w)).join(' AND ');
      y.joins.forEach((k) => x.need([k]));
      const v = inner(main);
      const part = put({ name: `해당 ${main.label}`, key: main.key, format: main.format, role: 'part', label: `해당 ${main.label}` });
      select.push(`SUM(CASE WHEN ${cond} THEN ${v} ELSE 0 END) AS ${part}`, `${main.sql} AS ${put({ name: `전체 ${main.label}`, key: main.key, format: main.format, role: 'part', label: `전체 ${main.label}` })}`);
      const name = put({ name: '비중', key: main.key, format: 'pct', role: 'main', label: '비중' });
      select.push(`100.0 * SUM(CASE WHEN ${cond} THEN ${v} ELSE 0 END) / ${main.sql} AS ${name}`);
    } else {
      for (const m of ms) select.push(`${m.sql} AS ${put({ name: m.label, key: m.key, format: m.format, role: 'main', label: m.label })}`);
      if (p.share && additive(main) && others.length) select.push(`100.0 * ${main.sql} / SUM(${main.sql}) OVER (${time.length ? `PARTITION BY ${x.dim(time[0]).sql}` : ''}) AS ${put({ name: '비중', key: main.key, format: 'pct', role: 'share', label: '비중' })}`);
      if (ms.length === 1 && main.parts) for (const [label, sql, format] of main.parts) select.push(`${sql} AS ${put({ name: label, key: main.key, format, role: 'part', label })}`);
      else if (ms.length === 1 && !p.share && others.length && !time.length && canCount(main, x.base)) select.push(`COUNT(*) AS ${put({ name: '건수', key: main.key, format: 'int', role: 'part', label: '건수' })}`);
    }
    const hav = having.map((l) => limitSql(l.on === 'count' ? 'COUNT(*)' : main.sql, l));
    body = `SELECT ${select.join(', ')}\n${x.from()}${x.cond()}${keys.length ? `\nGROUP BY ${keys.join(', ')}` : ''}${hav.length ? `\nHAVING ${hav.join(' AND ')}` : ''}`;
    if (dims.length) {
      const natural = p.dims.filter((d) => isTime(d) || (ORDERED.includes(d) && !p.sort && !p.top)).map((d) => x.dim(d).key ?? x.dim(d).sql);
      orderBy = [...(!bestTimes && (time.length || !p.sort) ? natural : []), rank(ofCond ? '비중' : main.label)].join(', ');
    }
  } else {
    // 표나 기간이 다른 값은 따로 구해 같은 기준끼리 붙인다
    const pieces: { m: Measure; period: Period | null; col: MeasureCol }[] = [];
    if (p.compare && p.period) {
      const before = earlier(p.period, p.compare);
      const [a, b] = [periodShort(p.period), periodShort(before)];
      for (const m of ms) {
        const tag = ms.length > 1 ? `${m.label} ` : '';
        pieces.push({ m, period: p.period, col: { name: `${tag}${a}`, key: m.key, format: m.format, role: 'main', label: `${tag}${a}` } });
        pieces.push({ m, period: before, col: { name: `${tag}${b}`, key: m.key, format: m.format, role: 'prev', label: `${tag}${b}` } });
      }
    } else for (const m of ms) pieces.push({ m, period: p.period, col: { name: m.label, key: m.key, format: m.format, role: 'main', label: m.label } });
    const n = names.length;
    const parts = pieces.map(({ m, period }, i) => {
      const { x, keys, shown } = block(m, period);
      if (i === 0 || !time.length) narrow(m, period, x);
      const ids = p.dims.map((d) => { const c = x.dim(d); return c.key ? c.key.split(', ').join(" || '|' || ") : c.sql; });
      const vals = pieces.map((_, j) => `${j === i ? (m.once ? 'SUM(once_krw)' : m.sql) : 'NULL'}${i === 0 ? ` AS v${j + 1}` : ''}`);
      const lead = (a: string[], b: string[]): string[] => [...a.map((s, j) => `${s}${i === 0 ? ` AS d${j + 1}` : ''}`), ...b.map((s, j) => `${s}${i === 0 ? ` AS k${j + 1}` : ''}`)];
      if (m.once) {
        const inn = [...shown.map((s, j) => `${s} AS s${j + 1}`), ...ids.map((s, j) => `${s} AS t${j + 1}`), `${m.once.row} AS once_krw`];
        return `  SELECT ${[...lead(shown.map((_, j) => `s${j + 1}`), ids.map((_, j) => `t${j + 1}`)), ...vals].join(', ')}\n  FROM (SELECT ${inn.join(', ')}\n    ${x.from().replace(/\n/g, '\n    ')}${x.cond().replace(/\n/g, '\n    ')}\n    GROUP BY ${[...keys, ...m.once.by.split(', ')].join(', ')}) o${dims.length ? `\n  GROUP BY ${[...shown.map((_, j) => `s${j + 1}`), ...ids.map((_, j) => `t${j + 1}`)].join(', ')}` : ''}`;
      }
      return `  SELECT ${[...lead(shown, ids), ...vals].join(', ')}\n  ${x.from().replace(/\n/g, '\n  ')}${x.cond().replace(/\n/g, '\n  ')}${keys.length ? `\n  GROUP BY ${keys.join(', ')}` : ''}`;
    });
    const select = names.map((d, i) => `d${i + 1} AS ${q(d)}`);
    const val = (j: number): string => (pieces[j].m.ratio || pieces[j].m.latest ? `MAX(v${j + 1})` : `coalesce(MAX(v${j + 1}), 0)`);
    pieces.forEach((x, j) => { select.push(`${val(j)} AS ${put(x.col)}`); });
    if (p.compare && p.period && ms.length === 1) {
      const pct = !main.ratio;
      const name = put({ name: pct ? '증감' : '차이', key: main.key, format: main.format === 'pct' ? 'num' : main.format, role: 'delta', label: main.format === 'pct' ? '차이(%포인트)' : pct ? '증감' : '차이' });
      select.push(`${val(0)} - ${val(1)} AS ${name}`);
      if (pct) select.push(`100.0 * (${val(0)} - ${val(1)}) / nullif(MAX(v2), 0) AS ${put({ name: '증감률', key: main.key, format: 'pct', role: 'part', label: '증감률' })}`);
    }
    const having2 = having.map((l) => limitSql(val(0), l));
    const group = [...names.map((_, i) => `d${i + 1}`), ...dims.map((_, i) => `k${i + 1}`)];
    body = `SELECT ${select.join(', ')}\nFROM (\n${parts.join('\n  UNION ALL\n')}\n) z${n ? `\nGROUP BY ${group.join(', ')}` : ''}${having2.length ? `\nHAVING ${having2.join(' AND ')}` : ''}`;
    if (n) {
      const natural = p.dims.map((d, i) => (isTime(d) || (ORDERED.includes(d) && !p.sort && !p.top) ? `k${i + 1}` : '')).filter(Boolean);
      const delta = p.sort === 'delta_up' || p.sort === 'delta_down';
      orderBy = [...(!bestTimes && (time.length || !p.sort) ? natural : []), delta ? `${main.ratio ? '차이' : '증감'} ${p.sort === 'delta_up' ? 'DESC' : 'ASC'}` : rank(cols[0].name)].join(', ');
    }
  }
  const limit = time.length && !bestTimes ? 500 : p.top ?? (p.sort && !having.length && others.some((d) => (DIMS[d].local && !FEW.has(d)) || d === 'merchant' || d === 'account') ? 10 : 100);
  const sql = head(`${body}${dims.length ? `\nORDER BY ${orderBy}\nLIMIT ${limit}` : ''}`);

  // 자르기 전의 합계. 더할 수 없는 비율도 같은 식으로 전체 값을 구한다
  let totals: string | null = null;
  if (dims.length && !main.perEntity && main.key !== 'risk_score' && !main.once && !having.length && !(main.latest && time.length)) {
    const x = new Query(baseOf({ ...p, base: ruleId ? p.base : main.base }, main), env);
    filters({ ...p, dims: [] }, x, main, p.period, { skipConds: ofCond });
    let expr = main.sql;
    if (ofCond) { const cond = condSql(p, x).map((w) => (/ OR /.test(w) ? `(${w})` : w)).join(' AND '); expr = `100.0 * SUM(CASE WHEN ${cond} THEN ${inner(main)} ELSE 0 END) / ${main.sql}`; }
    totals = head(`SELECT COUNT(*) AS n, ${expr} AS total\n${x.from()}${x.cond()}`);
  }
  return { sql, hints, dims: [...dims, ...(local ? [{ key: 'entity' as DimKey, name: '법인' }] : [])], measures: cols, limit, totals };
}

/** 묶은 기준과 결과의 모양에 맞는 차트 */
export function chartFor(p: Plan, c: Compiled, r: ResultSet): ChartSpec {
  const mains = c.measures.filter((m) => m.role === 'main' || m.role === 'prev');
  if (p.kind === 'list' || !r.rows.length) return { type: 'table' };
  const first = mains[0];
  if (!p.dims.length) return { type: 'number', y: c.measures.slice(0, 4).map((m) => m.name), format: first.format };
  const y = mains.filter((m) => m.format === first.format).slice(0, 4).map((m) => m.name);
  const time = c.dims.find((d) => isTime(d.key));
  const other = c.dims.filter((d) => !isTime(d.key) && !(d.key === 'entity' && !p.dims.includes('entity')));
  const uniq = (name: string): number => new Set(r.rows.map((x) => x[r.columns.indexOf(name)])).size;
  if (time) {
    const n = uniq(time.name);
    const type = n >= 5 ? 'line' : 'bar';
    if (!other.length) return { type, x: time.name, y, format: first.format };
    if (other.length === 1 && n > 1 && uniq(other[0].name) <= 8) return { type, x: time.name, y: [first.name], series: other[0].name, format: first.format };
    return { type: 'table' };
  }
  if (r.rows.length < 2) return { type: 'table' };
  if (other.length === 1) return r.rows.length > 40 ? { type: 'table' } : { type: ORDERED.includes(other[0].key) || (y.length > 1 && r.rows.length <= 8) ? 'bar' : 'hbar', x: other[0].name, y, format: first.format };
  if (other.length === 2 && uniq(other[0].name) <= 16 && uniq(other[1].name) <= 24) return { type: 'heat', x: other[1].name, y: [first.name], series: other[0].name, format: first.format };
  return { type: 'table' };
}
