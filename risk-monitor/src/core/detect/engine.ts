// 탐지 실행. Rule 지표와 AI 탐지기를 돌려 알림, 지표 값, 위험도 점수를 갱신한다.
import type { Db, Row, SqlValue } from '../db/types.ts';
import type { DetectOptions } from '../context.ts';
import type { RunSummary } from '../api/contract.ts';
import type { AlertSource, AlertStatus, Entity, Evidence, Level, ProcessCode, Severity, ValueFormat } from '../types.ts';
import { SCORE_FROM, SEVERITY_LABEL } from '../types.ts';
import { DETECTOR, DETECTORS, INDICATOR } from './catalog.ts';
import { keepScans, sourcesIn, sqlTables, without } from './ready.ts';
import type { Gap, Inputs } from './ready.ts';
import { DetectConfig, levelOf } from './config.ts';
import { ALL_RULES } from './rules/index.ts';
import { DETECTOR_IMPLS } from './ai/index.ts';
import type { AiFinding } from './ai/types.ts';
import type { MetricRule, ParamValues, Rule, RuleHit, RuleRow } from './rules/types.ts';
import { entityTree } from '../scope.ts';
import { addDays, addMonths, monthEnd, monthOf, monthStart, monthsBetween } from '../time.ts';
import { getSetting } from '../sys/schema.ts';
import { guardSql } from '../ask/sqlguard.ts';
import { TABLE, TABLES, column, describeColumn, hasEntity } from '../dict/tables.ts';
import { bindVoucher, pairRange, sameRef, voucherNo } from '../dict/voucher.ts';
import { isState, parseRef } from './refs.ts';
import { int, josa, show, won } from '../format.ts';
import { DISK_FULL, diskFull } from '../db/full.ts';
import { allRisks, risksByIndicator } from '../library/index.ts';
import { usersFor } from '../services/notify.ts';

export interface EngineEnv {
  mart: Db;
  sys: Db;
  now(): string;
  today(): string;
  newId(prefix: string): string;
  /** 화면이 멈추지 않게 사이사이 양보한다. 서버 작업 스레드에서는 비워 둔다 */
  pause?: () => Promise<void>;
}

/** 이번 실행에서 잡힌 한 건 */
interface Caught {
  entity: string; indicator: string; name: string; process: ProcessCode; source: AlertSource;
  ref_type: string; ref_id: string; event_date: string; severity: Severity; score: number; hit: RuleHit; evidence: Judged;
}
/**
 * AI 알림에는 담당자의 판단을 배우기 전 점수(raw), 그때의 다른 기준값(basis), 판단의 바탕이 된 자료의 지문(mark)과 함께 본 다른 자료(also)를 남긴다.
 * 다시 점검해 잡히지 않을 때 점수가 흔들린 것인지, 기준이 바뀐 것인지, 자료가 바뀐 것인지 가리는 데 쓴다.
 */
type Judged = Evidence & { raw?: number; basis?: ParamValues; mark?: string; also?: AiFinding['also']; /** 알림을 잡을 때 빼고 본 행('연결|표') */ blind?: string[] };
const gapKey = (g: Gap): string => `${g.src}|${g.table}`;

const WEIGHT: Record<number, number> = { 1: 1, 2: 3, 3: 7, 4: 15 };
/** 심각도별 처리 기한(일) */
export const DUE_DAYS: Record<Severity, number> = { 4: 3, 3: 7, 2: 14, 1: 30 };
/** 지표 값 계산에 쓰는 완결된 달 수 */
const MONTHS = 13;
/** 위험도 흐름을 그리는 주 수 */
const WEEKS = 12;

export const scoreLevel = (s: number): Level => (s >= SCORE_FROM[3] ? 3 : s >= SCORE_FROM[2] ? 2 : s >= SCORE_FROM[1] ? 1 : 0);
/** 법인 점수는 가장 위험한 업무의 점수다. 알림을 모두 더하면 큰 법인은 늘 100에 가깝고, 평균을 내면 한 곳에 몰린 위험이 묻힌다 */
export const entityScore = (byProcess: number[]): number => Math.max(0, ...byProcess);
/** 미해결 알림의 심각도와 경과일로 0~100점을 매긴다. 많아질수록 100에 가까워지지만 넘지 않는다 */
export function riskScore(items: { severity: number; age: number }[]): number {
  let s = 0;
  for (const x of items) s += (WEIGHT[x.severity] ?? 1) * (x.age <= 30 ? 1 : x.age <= 60 ? 0.6 : x.age <= 90 ? 0.3 : 0.15);
  return Math.round(100 * (1 - Math.exp(-s / 30)));
}

/** 규칙 SQL에 법인 조건과 전표의 합계를 끼운다 */
export const bindScope = (sql: string): string => bindVoucher(sql).replace(/\{scope:(\w+)\}/g, (_, a: string) => `${a}.entity_code IN (SELECT entity_code FROM run_scope)`);
/** 화면에 보여 줄 때는 읽기 쉬운 말로 */
export const displaySql = (sql: string): string => sql.replace(/\{voucher:(\w+)\}(?= AS)/g, '$1.amount_krw /* 여러 줄인 전표는 그 합계 */').replace(/\{voucher:(\w+)\}/g, '$1.amount_krw').replace(/\{scope:(\w+)\}/g, (_, a: string) => `${a}.entity_code IN (/* 지표를 켠 법인 */)`).trim();

const sqlParams = (p: ParamValues): Record<string, SqlValue> => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Array.isArray(v) ? JSON.stringify(v) : v]));

/** 어제까지 끝난 마지막 달. 자료는 전날까지 들어온다 */
export const endedMonth = (today: string): string => (monthEnd(monthOf(today)) >= today ? addMonths(monthOf(today), -1) : monthOf(today));

/**
 * 비율형 지표가 낸 행에 값과 단계를 붙인다. latest는 알림을 낼 행으로, 법인마다 값이 있는 마지막 달이다.
 * 지난달 자료가 아직 없을 때 앞 달의 문제가 풀린 것처럼 알림이 닫히지 않게 한 달 앞까지 본다.
 */
export function metricValues<T extends { row: RuleRow }>(rule: MetricRule, rows: T[], levelAt: (entity: string, value: number) => Level, ended: string): (T & { value: number; level: Level; latest: boolean })[] {
  const out = rows.flatMap((r) => {
    const value = Number(r.row.value);
    if (r.row.value == null || !Number.isFinite(value)) return [];
    const level = levelAt(r.row.entity_code, value);
    return level === 0 && rule.pending?.(r.row) ? [] : [{ ...r, value, level }];
  });
  const last = new Map<string, string>();
  for (const { row } of out) if (row.month >= addMonths(ended, -1) && row.month > (last.get(row.entity_code) ?? '')) last.set(row.entity_code, row.month);
  return out.map((r) => ({ ...r, latest: r.row.month === last.get(r.row.entity_code) }));
}

/** 규칙이 쓰는 임시 표를 준비한다 */
export function prepareTemp(db: Db, today: string): void {
  db.exec('CREATE TEMP TABLE IF NOT EXISTS run_scope (entity_code TEXT PRIMARY KEY); CREATE TEMP TABLE IF NOT EXISTS run_months (month TEXT PRIMARY KEY, month_start TEXT, month_end TEXT, from3 TEXT); DELETE FROM run_months;');
  const last = endedMonth(today);
  for (const m of monthsBetween(addMonths(last, 1 - MONTHS), last)) {
    db.run('INSERT INTO run_months VALUES (:m, :s, :e, :f)', { m, s: monthStart(m), e: monthEnd(m), f: monthStart(addMonths(m, -2)) });
  }
}
function setScope(db: Db, codes: string[]): void {
  db.exec('DELETE FROM run_scope');
  for (const c of codes) db.run('INSERT OR IGNORE INTO run_scope VALUES (:c)', { c });
}

/** 규칙 하나를 한 묶음의 법인에 돌린다(미리 보기에서도 쓴다). gaps는 빼고 볼 행이다 */
export function runRule(db: Db, rule: Rule, codes: string[], params: ParamValues, today: string, gaps: Gap[] = []): RuleRow[] {
  setScope(db, codes);
  return oneVoucher(without(db, gaps, () => db.all<RuleRow>(bindScope(rule.sql), { today, ...sqlParams(params) })));
}

/** 계정의 짝마다 나뉜 전표는 금액이 가장 큰 짝 하나로 알린다. 규칙은 짝의 금액(pair_krw)과 함께 전표의 합계를 낸다 */
function oneVoucher(rows: RuleRow[]): RuleRow[] {
  if (rows[0]?.ref_type !== 'journal_entries') return rows;
  const best = new Map<string, RuleRow>();
  const size = (r: RuleRow): number => Math.abs(Number(r.pair_krw ?? r.__amount ?? 0));
  for (const r of rows) {
    const key = `${r.entity_code}|${voucherNo(String(r.ref_id))}`;
    const had = best.get(key);
    const siblings = had ? Number(had.siblings) + 1 : 0;
    best.set(key, had && size(had) >= size(r) ? { ...had, siblings } : { ...r, siblings });
  }
  return [...best.values()];
}

const lastDay = (d: unknown): string => String(d ?? '').slice(0, 10);

/** 담당자가 문제가 아니라고 닫은 유형은 다음부터 20점씩 낮추고, 문제로 확인한 유형은 8점씩 올린다 */
export function learnedScore(sys: Db): (detector: string, f: Pick<AiFinding, 'entity_code' | 'pattern' | 'score'>) => number {
  const add = new Map<string, number>();
  for (const r of sys.all<{ k: string; verdict: string; n: number }>("SELECT detector_id || '|' || entity_code || '|' || pattern AS k, verdict, count(*) AS n FROM detector_feedback GROUP BY 1, 2")) add.set(r.k, (add.get(r.k) ?? 0) + r.n * (r.verdict === '정탐' ? 8 : -20));
  return (id, f) => Math.max(0, Math.min(100, Math.round(f.score) + (add.get(`${id}|${f.entity_code}|${f.pattern}`) ?? 0)));
}

/** 직접 만든 지표가 한 번에 낼 수 있는 건수. 만들 때도 같은 수로 막는다 */
export const CUSTOM_MAX = 500;

/** 질문에서 만든 지표: 결과 한 줄이 알림 한 건이 된다 */
function customRows(db: Db, sql: string, codes: string[], id: string, today: string): RuleRow[] {
  const g = guardSql(sql, { codes, pii: false });
  const { columns, rows, truncated } = db.raw(g.sql, {}, CUSTOM_MAX);
  // 앞의 500건만 보고 판단하면 잘린 거래의 알림이 조건이 풀린 것처럼 닫힌다
  if (truncated) throw new Error(`조건에 맞는 건이 ${int(CUSTOM_MAX)}건을 넘어 이번에는 계산하지 않았고, 앞서 만든 알림은 그대로 두었습니다. 금액이나 기간 조건을 더해 지표를 다시 만들어 주세요.`);
  const keyed = TABLES.filter((t) => !t.hidden && t.group !== 'RESULT').map((t) => ({ t, key: t.key[t.key.length - 1] })).find((x) => x.key !== 'entity_code' && columns.includes(x.key) && g.tables.includes(x.t.name));
  const dateCol = columns.find((c) => ['date', 'datetime'].includes(describeColumn(c).format));
  const moneyCol = columns.find((c) => describeColumn(c).format === 'krw');
  const ent = columns.indexOf('entity_code');
  if (ent < 0) throw new Error('결과에 entity_code 열이 있어야 지표로 쓸 수 있습니다.');
  return oneVoucher(rows.map((r, i) => {
    const o: RuleRow = Object.fromEntries(columns.map((c, k) => [c, r[k]]));
    o.ref_type = keyed ? keyed.t.name : 'custom';
    o.ref_id = keyed ? String(o[keyed.key]) : `${id}:${r.map((v) => String(v ?? '')).join('|').slice(0, 80) || i}`;
    o.event_date = (dateCol && lastDay(o[dateCol])) || today;
    o.__amount = moneyCol ? Number(o[moneyCol]) : null;
    o.__columns = columns;
    return o;
  }));
}

export async function runDetection(env: EngineEnv, opts: DetectOptions): Promise<RunSummary> {
  const runId = env.newId('run');
  try { return await detect(env, opts, runId); } catch (e) {
    const error = diskFull(e) ? DISK_FULL : `점검하는 중에 문제가 생겼습니다. (${e instanceof Error ? e.message : String(e)})`;
    try { env.sys.run("UPDATE detect_runs SET status = '실패', finished_at = :at, error = :error WHERE id = :id", { id: runId, at: env.now(), error }); } catch { /* 이것까지 적지 못하면 부른 쪽이 나중에 고친다 */ }
    throw e;
  }
}

async function detect(env: EngineEnv, opts: DetectOptions, runId: string): Promise<RunSummary> {
  const { mart, sys } = env;
  const t0 = Date.now();
  const today = env.today();
  const started = env.now();
  const tree = entityTree(mart);
  const entities: Entity[] = tree.filter((e) => e.status === '운영' && (!opts.codes || opts.codes.includes(e.entity_code)));
  const codes = entities.map((e) => e.entity_code);
  const byCode = new Map(entities.map((e) => [e.entity_code, e]));
  const cfg = new DetectConfig(sys, tree);
  const windowDays = getSetting(sys, 'alertWindowDays', 90);
  const alertFrom = addDays(today, -windowDays);
  // 처음 채울 때는 12주 전에 살아 있었을 알림까지 만든다. 최근 것만 만들면 위험도가 0에서 치솟은 것처럼 그려진다
  const makeFrom = opts.backdate ? addDays(alertFrom, -7 * WEEKS) : alertFrom;
  const histFrom = monthStart(addMonths(monthOf(today), -(MONTHS - 1)));
  const histMonths = monthsBetween(histFrom, today);

  const by_name = opts.by?.name ?? null;
  sys.run("INSERT INTO detect_runs (id, started_at, trigger, scope, status, stats) VALUES (:id, :at, :trigger, :scope, '실행중', :stats)", { id: runId, at: started, trigger: opts.trigger, scope: JSON.stringify(opts.codes ?? ['*']), stats: JSON.stringify({ by_name }) });

  const want = (id: string) => !opts.only || opts.only.includes(id);
  const rules = ALL_RULES.filter((r) => want(r.id));
  const customs = cfg.customs.filter((c) => want(c.id));
  const ais = DETECTOR_IMPLS.filter((d) => want(d.id));
  const total = rules.length + customs.length + ais.length + 1;
  let done = 0;
  const errors: { id: string; message: string }[] = [];
  const caught: Caught[] = [];
  const kri: SqlValue[][] = [];
  /** 이번에 제대로 계산한 (지표, 법인). 여기에 있는데 다시 잡히지 않으면 조건이 해소된 것이다 */
  const evaluated = new Set<string>();
  const values: Values = new Map();
  const scored: Record<string, number> = {};
  const flagged: Record<string, number> = {};
  const muted: Record<string, number> = {};
  const step = async (label: string) => {
    opts.onEvent?.({ t: 'progress', done, total, label });
    done += 1;
    if (env.pause) await env.pause();
  };
  const bump = (sev: Severity, e: Entity, amount: number | null | undefined): Severity => (sev >= 2 && sev < 4 && amount != null && Math.abs(amount) >= e.materiality_krw ? ((sev + 1) as Severity) : sev);

  prepareTemp(mart, today);

  const inputs = new Map<string, Inputs>(customs.map((c) => [c.id, { tables: sqlTables(c.sql) }]));
  const sources = sourcesIn({ mart, sys });
  const fit = (id: string, entity: string) => sources.fit(INDICATOR[id] ?? DETECTOR[id] ?? inputs.get(id), entity);
  // 바탕 자료가 들어오지 않은 법인의 0건은 '정상'이 아니다. 찾은 것이 없으면 값을 남기지 않아 화면이 '자료 없음'으로 보이게 한다
  const keepMonths = (id: string, entity: string, monthly: Map<string, { n: number; amount: number }>): void => {
    if (!fit(id, entity).ready && !histMonths.some((m) => monthly.has(`${entity}|${m}`))) return;
    const { thresholds } = cfg.get(id, entity);
    for (const month of histMonths) {
      const m = monthly.get(`${entity}|${month}`) ?? { n: 0, amount: 0 };
      kri.push([entity, id, month, m.n, m.amount, levelOf(m.n, thresholds, 'high')]);
    }
  };
  /** 알림을 만들 때 빼고 본 행을 함께 적는다 */
  const blind = (id: string, entity: string): Pick<Judged, 'blind'> => { const gaps = fit(id, entity).gaps.map(gapKey); return gaps.length ? { blind: gaps } : {}; };

  // ── Rule 지표 ──
  const runOne = (id: string, name: string, process: ProcessCode, rule: Rule | null, customSql: string | null) => {
    // 꼭 있어야 하는 열을 한 건도 받지 않은 법인은 계산하지 않는다. 받지 않은 발주번호를 '없다'고 알리지 않기 위해서다. 앞의 알림은 그대로 둔다
    const on = codes.filter((c) => cfg.active(id, c) && fit(id, c).runs);
    // 기준값이 같은 법인끼리 묶어 한 번에 돌린다
    const groups = new Map<string, string[]>();
    for (const c of on) { const k = JSON.stringify(cfg.get(id, c).params); groups.set(k, [...(groups.get(k) ?? []), c]); }
    const rows: { row: RuleRow; params: ParamValues }[] = [];
    for (const [k, list] of groups) {
      const params = JSON.parse(k) as ParamValues;
      const got = customSql ? customRows(mart, customSql, list, id, today) : runRule(mart, rule as Rule, list, params, today, list.flatMap((c) => fit(id, c).gaps));
      for (const row of got) if (list.includes(row.entity_code)) rows.push({ row, params });
    }
    for (const c of on) evaluated.add(`${id}|${c}`);
    const meta = INDICATOR[id];
    if (rule?.kind === 'metric') {
      for (const { row } of rows) if (row.value != null) values.set(`${id}|${row.entity_code}|${id}:${row.month}`, Number(row.value));
      for (const { row, params, value, level, latest } of metricValues(rule, rows, (e, v) => levelOf(v, cfg.get(id, e).thresholds, meta.direction), endedMonth(today))) {
        kri.push([row.entity_code, id, row.month, value, row.amount_krw ?? null, level]);
        if (level === 0 || !latest) continue;
        const e = byCode.get(row.entity_code) as Entity;
        const hit = rule.hit(row, params, level);
        const severity = Math.min(4, level + 1) as Severity;
        caught.push({ entity: e.entity_code, indicator: id, name, process, source: 'RULE', ref_type: 'kri', ref_id: `${id}:${row.month}`, event_date: monthEnd(row.month), severity: hit.severity ?? severity, score: 100, hit, evidence: { facts: hit.facts, ...blind(id, e.entity_code) } });
      }
      return;
    }
    const seen = new Set<string>();
    const state = isState(id);
    const monthly = new Map<string, { n: number; amount: number }>();
    for (const { row, params } of rows) {
      const date = lastDay(row.event_date);
      if ((date < histFrom && !state) || date > today) continue;
      const key = `${row.entity_code}|${row.ref_type}|${row.ref_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const e = byCode.get(row.entity_code) as Entity;
      const c = cfg.get(id, e.entity_code);
      const hit: RuleHit = rule ? rule.hit(row, params) : customHit(name, row);
      const amount = hit.amount ?? null;
      const mk = `${e.entity_code}|${monthOf(date)}`;
      const m = monthly.get(mk) ?? { n: 0, amount: 0 };
      m.n += 1; m.amount += Math.abs(amount ?? 0);
      monthly.set(mk, m);
      if (date < makeFrom && !state) continue;
      const severity = bump(hit.severity ?? c.severity, e, amount);
      caught.push({ entity: e.entity_code, indicator: id, name, process, source: 'RULE', ref_type: String(row.ref_type), ref_id: String(row.ref_id), event_date: date, severity, score: 100, hit, evidence: { facts: hit.facts, ...blind(id, e.entity_code) } });
    }
    for (const c of on) keepMonths(id, c, monthly);
  };
  for (const r of rules) {
    const meta = INDICATOR[r.id];
    await step(meta.name);
    try { runOne(r.id, meta.name, meta.process, r, null); } catch (e) { errors.push({ id: r.id, message: e instanceof Error ? e.message : String(e) }); }
  }
  for (const c of customs) {
    await step(c.name);
    try { runOne(c.id, c.name, c.process as ProcessCode, null, c.sql); } catch (e) { errors.push({ id: c.id, message: e instanceof Error ? e.message : String(e) }); }
  }

  // ── AI 탐지기 ──
  const scoreOf = learnedScore(sys);
  for (const d of ais) {
    const meta = DETECTORS.find((x) => x.id === d.id);
    if (!meta) continue;
    await step(meta.name);
    const on = entities.filter((e) => cfg.active(d.id, e.entity_code) && fit(d.id, e.entity_code).runs);
    if (!on.length) continue;
    try {
      const res = without(mart, on.flatMap((e) => fit(d.id, e.entity_code).gaps), () => d.run({ db: mart, today, entities: on, params: (c) => cfg.get(d.id, c).params, alertFrom: makeFrom }));
      scored[d.id] = res.scored;
      for (const [k, v] of res.values ?? []) values.set(`${d.id}|${k}`, v);
      const monthly = new Map<string, { n: number; amount: number }>();
      const seen = new Set<string>();
      for (const f of [...res.findings].sort((a, b) => b.score - a.score)) {
        const e = byCode.get(f.entity_code);
        const date = lastDay(f.event_date);
        if (!e || date > today || date < histFrom) continue;
        const key = `${f.entity_code}|${f.ref_type}|${sameRef(f.ref_type, String(f.ref_id))}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const { cut: limit, ...basis } = cfg.get(d.id, f.entity_code).params;
        const cut = Number(limit ?? 80);
        const score = scoreOf(d.id, f);
        if (score < cut) { if (f.score >= cut) muted[d.id] = (muted[d.id] ?? 0) + 1; continue; }
        const mk = `${f.entity_code}|${monthOf(date)}`;
        const m = monthly.get(mk) ?? { n: 0, amount: 0 };
        m.n += 1; m.amount += Math.abs(f.amount ?? 0);
        monthly.set(mk, m);
        if (date < makeFrom) continue;
        flagged[d.id] = (flagged[d.id] ?? 0) + 1;
        const severity = bump(f.severity ?? (score >= 92 ? 3 : 2), e, f.amount);
        caught.push({ entity: f.entity_code, indicator: d.id, name: meta.name, process: meta.process, source: 'AI', ref_type: f.ref_type, ref_id: String(f.ref_id), event_date: date, severity, score, hit: { title: f.title, summary: f.summary, facts: f.facts, party: f.party, amount: f.amount }, evidence: { facts: f.facts, factors: f.factors, pattern: f.pattern, raw: Math.round(f.score), basis: Object.keys(basis).length ? basis : undefined, mark: markOf(mart, values, { ...f, indicator_id: d.id, event_date: date }, f.also), also: f.also, ...blind(d.id, f.entity_code) } });
      }
      for (const e of on) {
        evaluated.add(`${d.id}|${e.entity_code}`);
        keepMonths(d.id, e.entity_code, monthly);
      }
    } catch (e) { errors.push({ id: d.id, message: e instanceof Error ? e.message : String(e) }); }
  }

  // ── 결과 저장 ──
  await step('알림과 위험도 정리');
  const now = env.now();
  const out = mart.tx(() => {
    const ids = [...rules.map((r) => r.id), ...customs.map((c) => c.id), ...ais.map((d) => d.id)].filter((id) => !errors.some((x) => x.id === id));
    for (const id of ids) for (const c of codes) mart.run('DELETE FROM kri_values WHERE indicator_id = :id AND entity_code = :c', { id, c });
    mart.insertMany('kri_values', ['entity_code', 'indicator_id', 'month', 'value', 'amount_krw', 'level'], kri, 'replace');
    return saveAlerts(env, cfg, caught, { now, alertFrom, codes, ids, evaluated, gapsOf: (id, c) => fit(id, c).gaps, values, backdate: opts.backdate ?? false });
  });
  mart.tx(() => { refreshScores(mart, today, codes); keepScans(mart); });
  notify(env, out.fresh, tree, opts.backdate ?? false);

  const open = Number(mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE status <> '종결'")?.n ?? 0);
  const nameOf = (id: string): string => INDICATOR[id]?.name ?? DETECTOR[id]?.name ?? customs.find((c) => c.id === id)?.name ?? id;
  const error = errors.length ? `지표 ${int(errors.length)}개를 계산하지 못했습니다. ${errors.slice(0, 3).map((x) => `${nameOf(x.id)}(${x.id}): ${x.message}`).join(' ')}` : null;
  // 켜 두었어도 고른 법인 어디에도 바탕 자료가 없는 것은 돌았다고 말하지 않는다. 상황판이 세는 기준과 같다
  const tally = (list: { id: string }[]) => {
    const on = list.map(({ id }) => ({ id, at: codes.filter((c) => cfg.active(id, c)) })).filter((x) => x.at.length > 0);
    const ran = on.filter((x) => x.at.some((c) => fit(x.id, c).ready));
    return { ran: ran.filter((x) => !errors.some((e) => e.id === x.id)).length, idle: on.length - ran.length };
  };
  const [byRule, byAi] = [tally([...rules, ...customs]), tally(ais)];
  const summary: RunSummary = {
    id: runId, started_at: started, finished_at: env.now(), trigger: opts.trigger, by_name, status: '완료', error,
    indicators: byRule.ran, detectors: byAi.ran, idle: { indicators: byRule.idle, detectors: byAi.idle }, created: out.created, reopened: out.reopened, resolved: out.resolved, lost: out.lost, open, ms: Date.now() - t0,
  };
  sys.run("UPDATE detect_runs SET finished_at = :at, status = '완료', stats = :stats, error = :error WHERE id = :id", { id: runId, at: summary.finished_at, stats: JSON.stringify({ ...summary, scored, flagged, muted, errors }), error });
  opts.onEvent?.({ t: 'done', summary });
  return summary;
}

function customHit(name: string, row: RuleRow): RuleHit {
  const cols = (row.__columns as string[]).filter((c) => c !== 'entity_code');
  const facts = cols.slice(0, 12).map((c) => ({ label: column(row.ref_type, c)?.label ?? describeColumn(c).label, value: row[c] as string | number | null, format: describeColumn(c).format as ValueFormat }));
  const party = cols.find((c) => /_name$|이름|거래처|직원|가맹점/.test(c));
  return {
    title: party ? `${name}: ${row[party]}` : name,
    summary: `직접 만든 지표 "${name}"의 조건에 맞는 건입니다. ${facts.slice(0, 3).map((f) => `${f.label} ${show(f.value, f.format)}`).join(', ')}.`,
    facts, party: party ? String(row[party]) : null, amount: row.__amount as number | null,
  };
}

/**
 * 알림을 맡을 사람. 이 지표와 이어진 리스크의 담당자가 먼저고, 없으면 그 법인 Pool에서 그 업무를 가장 많이 맡은 사람, 그것도 없으면 그 법인 Pool을 가장 많이 맡은 사람이다.
 * Pool에 이름이 남아 있어도 이제 그 법인을 볼 수 없거나 알림을 처리할 수 없는 사람은 고르지 않는다. now를 주면 지금 담당자가 계속 맡을 수 있을 때 그대로 둔다.
 * 탐지, 증빙 대사, 직접 등록이 함께 쓴다.
 */
export function ownerFinder(ctx: Pick<EngineEnv, 'mart' | 'sys'>): (indicator: string, entity: string, process: ProcessCode, now?: string | null) => string | null {
  const { sys } = ctx;
  const able = new Map<string, Set<string>>();
  const canTake = (entity: string, id: string): boolean => {
    const people = able.get(entity) ?? new Set(usersFor(ctx, entity).map((u) => u.id));
    able.set(entity, people);
    return people.has(id);
  };
  const risks = allRisks(sys);
  const linked = risksByIndicator(risks);
  const processOf = new Map(risks.map((r) => [r.id, r.process]));
  const owner = new Map<string, string>();
  const counts = new Map<string, Map<string, number>>();
  for (const r of sys.all<{ entity_code: string; owner_id: string; risk_id: string }>("SELECT entity_code, risk_id, owner_id FROM pool_items WHERE status = '적용' AND owner_id IS NOT NULL ORDER BY owner_id")) {
    if (!canTake(r.entity_code, r.owner_id)) continue;
    owner.set(`${r.entity_code}|${r.risk_id}`, r.owner_id);
    for (const k of [r.entity_code, `${r.entity_code}|${processOf.get(r.risk_id)}`]) {
      const c = counts.get(k) ?? new Map<string, number>();
      c.set(r.owner_id, (c.get(r.owner_id) ?? 0) + 1);
      counts.set(k, c);
    }
  }
  const most = (k: string): string | null => [...(counts.get(k) ?? [])].reduce<[string, number] | null>((a, b) => (!a || b[1] > a[1] ? b : a), null)?.[0] ?? null;
  return (indicator, entity, process, now) => {
    if (now && canTake(entity, now)) return now;
    for (const r of linked.get(indicator) ?? []) { const u = owner.get(`${entity}|${r.id}`); if (u) return u; }
    return most(`${entity}|${process}`) ?? most(entity);
  };
}

interface SaveOpts { now: string; alertFrom: string; codes: string[]; ids: string[]; evaluated: Set<string>; gapsOf(indicator: string, entity: string): Gap[]; values: Values; backdate: boolean }

/** 같은 문제인지 가리는 열쇠 */
const keyOf = (c: Caught): string => `${c.indicator}|${c.entity}|${c.ref_type}|${sameRef(c.ref_type, c.ref_id)}`;

function saveAlerts(env: EngineEnv, cfg: DetectConfig, caught: Caught[], o: SaveOpts): { created: number; reopened: number; resolved: number; lost: number; fresh: Caught[] } {
  const { mart, sys } = env;
  const existing = new Map(mart.all<Row>("SELECT alert_id, dedupe_key, status, verdict, severity, detected_at, assignee_id, json_extract(evidence, '$.gone') AS gone FROM risk_alerts").map((r) => [String(r.dedupe_key), r]));
  const ownerOf = ownerFinder(env);

  let created = 0; let reopened = 0; let resolved = 0; let lost = 0;
  const fresh: Caught[] = [];
  const keys = new Set<string>();
  const event = (alert: string, ent: string, at: string, kind: string, note: string) => mart.run("INSERT INTO alert_events (alert_id, entity_code, at, actor, kind, note) VALUES (:alert, :ent, :at, '시스템', :kind, :note)", { alert, ent, at, kind, note });
  let seq = Number(mart.get<{ n: number }>("SELECT coalesce(max(CAST(substr(alert_id, 3) AS INTEGER)), 10000) AS n FROM risk_alerts")?.n ?? 10000);

  for (const c of [...caught].sort((a, b) => a.event_date.localeCompare(b.event_date) || a.indicator.localeCompare(b.indicator) || a.ref_id.localeCompare(b.ref_id))) {
    const key = keyOf(c);
    if (keys.has(key)) continue;
    keys.add(key);
    const evidence = JSON.stringify(c.evidence);
    const base = { severity: c.severity, score: c.score, title: c.hit.title, summary: c.hit.summary, amount: c.hit.amount == null ? null : Math.round(c.hit.amount), party: c.hit.party ?? null, evidence, now: o.now, event_date: c.event_date, ref_id: c.ref_id };
    const old = existing.get(key);
    if (old) {
      if (old.status === '종결' && old.verdict !== '조건해소') continue; // 사람이 끝낸 건은 다시 열지 않는다
      const reopen = old.status === '종결';
      // 다시 연 알림은 기한도 오늘부터 새로 센다. 아직 아무도 손대지 않은 알림의 심각도가 바뀌면 기한도 그 심각도에 맞춘다. 사람이 처리하고 있는 건의 기한은 바꾸지 않는다
      const from = reopen ? o.now : old.status === '신규' && Number(old.severity) !== c.severity ? String(old.detected_at) : null;
      const due = from && addDays(from.slice(0, 10), DUE_DAYS[c.severity]);
      mart.run(`UPDATE risk_alerts SET severity = :severity, score = :score, title = :title, summary = :summary, amount_krw = :amount, party = :party, evidence = :evidence, event_date = :event_date, ref_id = :ref_id${due ? ', due_date = :due' : ''}${reopen ? ", status = '신규', verdict = NULL, closed_at = NULL, detected_at = :now, updated_at = :now, assignee_id = :assignee" : ''} WHERE dedupe_key = :key`, { ...base, key, due, assignee: reopen ? ownerOf(c.indicator, c.entity, c.process, old.assignee_id as string | null) : undefined });
      if (old.gone && !reopen) event(String(old.alert_id), c.entity, o.now, '탐지', '다시 점검해 보니 이 조건에 또 걸립니다.');
      if (reopen) { reopened += 1; fresh.push(c); event(String(old.alert_id), c.entity, o.now, '탐지', '같은 건이 다시 조건에 걸려 알림을 다시 열었습니다.'); }
      continue;
    }
    seq += 1;
    const id = `A-${seq}`;
    const next = `${addDays(c.event_date, 1)} 06:10:00`;
    const at = o.backdate && next < o.now ? next : o.now;
    mart.run(`INSERT INTO risk_alerts (alert_id, entity_code, source, indicator_id, indicator_name, process, severity, score, title, summary, event_date, detected_at, amount_krw, party, ref_type, ref_id, evidence, status, assignee_id, due_date, updated_at, dedupe_key)
      VALUES (:id, :ent, :source, :ind, :name, :process, :severity, :score, :title, :summary, :event_date, :at, :amount, :party, :ref_type, :ref_id, :evidence, '신규', :assignee, :due, :at, :key)`,
    { ...base, id, ent: c.entity, source: c.source, ind: c.indicator, name: c.name, process: c.process, at, ref_type: c.ref_type, assignee: ownerOf(c.indicator, c.entity, c.process), due: addDays(at.slice(0, 10), DUE_DAYS[c.severity]), key });
    event(id, c.entity, at, '탐지', `${c.source === 'AI' ? 'AI 탐지기' : 'Rule 지표'}인 ${josa(c.name, '이', '가')} 찾았습니다.`);
    created += 1;
    fresh.push(c);
  }

  // 다시 계산했는데 더는 잡히지 않는 건
  const list = JSON.stringify(o.ids);
  const stale = mart.all<Stale>(`SELECT alert_id, entity_code, status, source, indicator_id, dedupe_key, ref_type, ref_id, event_date, score, evidence FROM risk_alerts
    WHERE status <> '종결' AND source IN ('RULE', 'AI') AND (event_date >= :from OR indicator_id IN (SELECT value FROM json_each(:states))) AND indicator_id IN (SELECT value FROM json_each(:list)) AND entity_code IN (SELECT value FROM json_each(:codes))`, { from: o.alertFrom, states: JSON.stringify(o.ids.filter(isState)), list, codes: JSON.stringify(o.codes) });
  const scene: Scene = { ...o, mart, cfg, keys, scoreOf: learnedScore(sys) };
  for (const a of stale) {
    if (keys.has(a.dedupe_key)) continue;
    const gone = isLost(scene, a);
    if (a.status !== '신규') {
      if ((JSON.parse(a.evidence) as Judged).gone || !(gone || isOver(scene, a))) continue;
      mart.run("UPDATE risk_alerts SET evidence = json_set(evidence, '$.gone', :now) WHERE alert_id = :id", { now: o.now, id: a.alert_id });
      event(a.alert_id, a.entity_code, o.now, '탐지', gone ? '다시 점검해 보니 이 알림이 가리키는 자료가 원장에서 없어졌습니다.' : '다시 점검해 보니 지금 자료로는 이 조건에 걸리지 않습니다.');
      continue;
    }
    const why = gone ? '이 알림이 가리키는 자료가 원장에서 없어져 닫았습니다.' : whyClose(scene, a);
    if (!why) continue;
    mart.run("UPDATE risk_alerts SET status = '종결', verdict = '조건해소', closed_at = :now, updated_at = :now WHERE alert_id = :id", { now: o.now, id: a.alert_id });
    event(a.alert_id, a.entity_code, o.now, '상태변경', why);
    resolved += 1;
    if (gone) lost += 1;
  }
  return { created, reopened, resolved, lost, fresh };
}

/** 이번 점검에서 잡히지 않은 알림을 살필 때 견주는 것. keys는 이번에 잡힌 알림의 열쇠다 */
interface Scene extends SaveOpts { mart: Db; cfg: DetectConfig; keys: Set<string>; scoreOf: ReturnType<typeof learnedScore> }
interface Stale { alert_id: string; entity_code: string; status: AlertStatus; source: AlertSource; indicator_id: string; dedupe_key: string; ref_type: string; ref_id: string; event_date: string; score: number; evidence: string }

/** 이번에 잰 월 지표의 값. 열쇠는 '지표|법인|ref_id' */
type Values = Map<string, number>;

/** 거래한 통화의 금액. 원화로 바꾼 금액은 그달 환율이 새로 고시될 때마다 달라진다 */
const AMOUNT = 'coalesce(amount, amount_krw)';
/**
 * 거래의 내용을 말해 주는 열. 이 값이 바뀌면 번호가 같아도 앞서 본 그 거래가 아니다.
 * 정산 상태나 환율처럼 거래가 그대로여도 바뀌는 값을 넣으면, 점수가 흔들려 빠졌을 뿐인 알림을 자료가 바뀐 것으로 알고 닫는다.
 * 전표에는 거래한 통화의 금액이 없어 원화를 쓰는 법인에서만 금액을 본다.
 */
const CORE: Record<string, string[]> = {
  payments: ['vendor_id', 'paid_at', AMOUNT, 'currency', 'method', 'created_by', 'approved_by'],
  card_transactions: ['emp_id', 'used_at', 'merchant_name', 'merchant_category', 'city', AMOUNT, 'approval_status'],
  journal_entries: ['posting_date', 'entry_at', 'account_debit', 'account_credit', "iif((SELECT currency FROM entities e WHERE e.entity_code = :entity) = 'KRW', amount_krw, NULL)", 'source', 'created_by', 'is_reversal'],
  ap_invoices: ['vendor_id', 'vendor_invoice_no', 'posting_date', AMOUNT],
  vendors: ['vendor_name', 'biz_no', 'ceo_name', 'bank_account', 'account_holder', 'address', 'phone'],
  employees: ['emp_name', 'bank_account', 'phone'],
};
/** 글을 읽는 탐지기에는 적요와 메모, 그 글을 적은 목적도 거래의 내용이다 */
const WORDS: Record<string, string[]> = { payments: ['memo'], card_transactions: ['memo', 'purpose'], journal_entries: ['description'] };
/** 첫 자리 분포는 한 상대의 거래를 모아 본다. 알림을 만든 뒤에 들어온 거래는 세지 않는다 */
const BEHIND: Record<string, string> = {
  vendors: `SELECT count(*) AS n, round(sum(${AMOUNT}), 2) AS total FROM ap_invoices WHERE entity_code = :entity AND vendor_id = :id AND posting_date <= :until`,
  employees: `SELECT count(*) AS n, round(sum(${AMOUNT}), 2) AS total FROM card_transactions WHERE entity_code = :entity AND emp_id = :id AND substr(used_at, 1, 10) <= :until AND coalesce(approval_status, '승인') <> '취소'`,
};

function rowOf(mart: Db, table: string, entity: string, id: string, columns: string[]): Row | undefined {
  const ref = parseRef(table, id);
  return ref ? mart.get(`SELECT ${columns.join(', ')} FROM ${table} WHERE entity_code = :entity AND ${Object.keys(ref).map((k) => `${k} = :${k}`).join(' AND ')}`, { ...ref, entity }) : undefined;
}

/** AI 알림이 판단의 바탕으로 삼은 자료의 지문. 같은지만 보면 되므로 값은 남기지 않고 짧게 줄인다(FNV-1a). 달마다 보는 비율은 이번에 잰 그 달의 값이고, 재지 않은 달이면 undefined다 */
export function markOf(mart: Db, values: Values, a: Pick<Stale, 'indicator_id' | 'entity_code' | 'ref_type' | 'ref_id' | 'event_date'>, also: AiFinding['also'] = {}): string | undefined {
  if (a.ref_type === 'kri') return values.get(`${a.indicator_id}|${a.entity_code}|${a.ref_id}`)?.toPrecision(4);
  const text = a.indicator_id === 'AI-TXT' ? WORDS[a.ref_type] : [];
  const seen = [rowOf(mart, a.ref_type, a.entity_code, a.ref_id, [...CORE[a.ref_type], ...text])];
  for (const [table, ids] of Object.entries(also)) for (const id of ids) seen.push(rowOf(mart, table, a.entity_code, id, CORE[table]));
  if (a.indicator_id === 'AI-BEN') seen.push(mart.get(BEHIND[a.ref_type], { entity: a.entity_code, id: a.ref_id, until: a.event_date }));
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(seen)) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193);
  return (h >>> 0).toString(16);
}

/** 계정의 짝이 달라졌을 뿐 전표는 남아 있는지 */
function hasVoucher(mart: Db, entity: string, id: string): boolean {
  const no = voucherNo(id);
  return !!mart.get('SELECT 1 AS x FROM journal_entries WHERE entity_code = :entity AND (je_no = :no OR je_no BETWEEN :from AND :to) LIMIT 1', { entity, no, ...pairRange(no) });
}

/** 알림이 가리키는 자료가 원장에서 없어졌는지. 달마다 재는 지표는 다시 재었는데 그달의 값이 나오지 않으면 없어진 것이다. 번호로 행을 찾을 수 없는 직접 만든 지표는 알 수 없다 */
function isLost(s: Scene, a: Stale): boolean {
  const { mart } = s;
  const { ref_type, entity_code, ref_id } = a;
  if (ref_type === 'kri') return a.source === 'RULE' && isChecked(s, a) && !s.values.has(`${a.indicator_id}|${entity_code}|${ref_id}`);
  if (ref_type === 'journal_entries') return !hasVoucher(mart, entity_code, ref_id);
  return !!TABLE[ref_type] && hasEntity(TABLE[ref_type]) && !!parseRef(ref_type, ref_id) && !rowOf(mart, ref_type, entity_code, ref_id, ['1']);
}

/** 이번에 제대로 점검한 알림인지. 꼭 필요한 열을 주지 않게 된 연결이 그사이 생겼으면, 그 행을 빼고 보아 잡히지 않은 것일 수 있어 닫지 않는다 */
function isChecked(s: Scene, a: Stale): boolean {
  const { blind = [] } = JSON.parse(a.evidence) as Judged;
  return s.cfg.active(a.indicator_id, a.entity_code) && s.evaluated.has(`${a.indicator_id}|${a.entity_code}`) && s.gapsOf(a.indicator_id, a.entity_code).every((g) => blind.includes(gapKey(g)));
}

/** AI 알림의 바탕이 된 자료가 바뀌었는지 */
function isMoved(s: Scene, a: Stale): boolean {
  if (a.ref_type !== 'kri' && !rowOf(s.mart, a.ref_type, a.entity_code, a.ref_id, ['1'])) return true;
  const { mark, also } = JSON.parse(a.evidence) as Judged;
  const now = markOf(s.mart, s.values, a, also);
  return !!mark && !!now && mark !== now;
}

/** 사람이 처리하고 있어 저절로 닫지 않는 알림이 지금 자료로는 조건에 걸리지 않게 되었는지 */
function isOver(s: Scene, a: Stale): boolean {
  if (!isChecked(s, a)) return false;
  if (a.source === 'AI') return isMoved(s, a);
  // 비율 지표는 새 달이 되면 앞 달을 더 알리지 않는다. 그 달을 다시 계산한 값이 정상일 때만 사라진 것이다
  return a.ref_type !== 'kri' || s.mart.get<{ level: number }>('SELECT level FROM kri_values WHERE entity_code = :e AND indicator_id = :i AND month = :m', { e: a.entity_code, i: a.indicator_id, m: a.ref_id.split(':')[1] })?.level === 0;
}

/** 이번에 잡히지 않은 알림을 닫을 까닭. 나중에 누가 무엇을 했는지 알 수 있게 사실대로 나누어 적는다. 없으면 null이고 알림은 그대로 남는다 */
function whyClose(s: Scene, a: Stale): string | null {
  const { mart, cfg, keys } = s;
  if (!cfg.inPool(a.indicator_id, a.entity_code)) return '이 법인의 리스크 Pool에서 빠져 닫았습니다.';
  if (!cfg.active(a.indicator_id, a.entity_code)) return `이 법인에서 ${a.source === 'AI' ? '탐지기를' : '지표를'} 꺼 알림을 닫았습니다.`;
  if (!isChecked(s, a)) return null;
  if (a.ref_type === 'kri') {
    // 달마다 보는 비율은 새 달의 알림이 앞 달의 것을 잇는다
    const [metric, month] = a.ref_id.split(':');
    const head = `${a.indicator_id}|${a.entity_code}|kri|${metric}:`;
    for (const k of keys) if (k.startsWith(head) && k.slice(head.length) > month) return '새 달의 값으로 알림을 다시 만들어 앞 달의 알림을 닫았습니다.';
    if (a.source === 'RULE' && mart.get('SELECT 1 AS x FROM kri_values WHERE entity_code = :e AND indicator_id = :i AND month > :m', { e: a.entity_code, i: a.indicator_id, m: month })) return '새 달의 값이 정상 범위여서 앞 달의 알림을 닫았습니다.';
  }
  return a.source === 'AI' ? whyLower(s, a) : '다시 계산해 보니 조건에 맞지 않아 닫았습니다.';
}

/**
 * AI 알림이 기준보다 낮아진 까닭. 없으면 null이고, 알림은 앞의 점수 그대로 남는다.
 * AI 점수는 다른 거래와 견준 값이라 상관없는 거래가 들어와도 흔들린다. 그것만으로 닫으면 담당자가 보기 전에 알림이 사라진다.
 */
function whyLower(s: Scene, a: Stale): string | null {
  if (isMoved(s, a)) return '원장의 자료가 바뀌어 다시 계산해 보니 조건에 맞지 않아 닫았습니다.';
  const { raw = a.score, pattern = '', basis } = JSON.parse(a.evidence) as Judged;
  const { cut: limit, ...now } = s.cfg.get(a.indicator_id, a.entity_code).params;
  const cut = Number(limit ?? 80);
  const score = s.scoreOf(a.indicator_id, { entity_code: a.entity_code, pattern, score: raw });
  if (score >= cut) return basis && JSON.stringify(basis) !== JSON.stringify(now) ? '탐지기의 기준을 바꾼 뒤 다시 계산해 보니 조건에 맞지 않아 닫았습니다.' : null;
  if (a.score < cut) return `알림 기준 점수를 ${int(cut)}점으로 올려, 점수가 ${int(a.score)}점인 이 알림을 닫았습니다.`;
  return `같은 유형의 알림에 담당자가 내린 판단을 배워 점수가 ${int(a.score)}점에서 ${int(score)}점으로 내려갔습니다. 알림 기준인 ${int(cut)}점보다 낮아 닫았습니다.`;
}

/** 오늘과 지난 12주(매주 월요일), 7일 전의 위험도를 다시 매긴다 */
export function refreshScores(mart: Db, today: string, codes: string[]): void {
  const dates = new Set([today, addDays(today, -7)]);
  for (let i = 1; i <= WEEKS; i += 1) dates.add(addDays(today, -7 * i));
  const alerts = mart.all<{ entity_code: string; indicator_id: string; process: string; severity: number; event_date: string; detected: string; closed: string | null }>(
    `SELECT entity_code, indicator_id, process, severity, event_date, substr(detected_at, 1, 10) AS detected, substr(closed_at, 1, 10) AS closed FROM risk_alerts WHERE entity_code IN (SELECT value FROM json_each(:codes))`, { codes: JSON.stringify(codes) });
  for (const c of codes) mart.run('DELETE FROM risk_scores WHERE entity_code = :c', { c });
  const rows: SqlValue[][] = [];
  for (const d of dates) {
    const cell = new Map<string, { severity: number; age: number }[]>();
    for (const a of alerts) {
      if (a.detected > d || (a.closed && a.closed <= d)) continue;
      const days = Math.max(0, (Date.parse(d) - Date.parse(a.event_date)) / 86_400_000);
      // 상태형은 지금도 이어지는 문제라 시작한 지 오래됐어도 가볍게 보지 않는다
      const age = isState(a.indicator_id) ? Math.min(days, 45) : days;
      const k = `${a.entity_code}|${a.process}`;
      const items = cell.get(k);
      if (items) items.push({ severity: a.severity, age }); else cell.set(k, [{ severity: a.severity, age }]);
    }
    const whole = new Map<string, { scores: number[]; open: number }>();
    for (const [k, items] of cell) {
      const [ent, process] = k.split('|');
      const score = riskScore(items);
      rows.push([ent, process, d, score, scoreLevel(score), items.length]);
      const t = whole.get(ent) ?? { scores: [], open: 0 };
      t.scores.push(score); t.open += items.length;
      whole.set(ent, t);
    }
    for (const [ent, t] of whole) { const score = entityScore(t.scores); rows.push([ent, 'ALL', d, score, scoreLevel(score), t.open]); }
  }
  mart.insertMany('risk_scores', ['entity_code', 'process', 'score_date', 'score', 'level', 'open_count'], rows, 'replace');
}

/** 새로 생긴 심각한 알림을 볼 수 있는 사람에게 알린다. 많으면 하나로 묶는다 */
function notify(env: EngineEnv, fresh: Caught[], tree: ReturnType<typeof entityTree>, silent: boolean): void {
  if (silent) return;
  const min = getSetting(env.sys, 'notifySeverity', 4);
  const hot = fresh.filter((c) => c.severity >= min);
  if (!hot.length) return;
  const at = env.now();
  const ids = new Map(env.mart.all<{ alert_id: string; dedupe_key: string }>('SELECT alert_id, dedupe_key FROM risk_alerts').map((r) => [r.dedupe_key, r.alert_id]));
  const users = env.sys.all<{ id: string; role: string; scope: string }>("SELECT id, role, scope FROM users WHERE active = 1 AND role <> 'auditor'");
  for (const u of users) {
    const scope = JSON.parse(u.scope) as string[];
    const mine = u.role === 'admin' || scope.includes('*') ? hot : hot.filter((c) => tree.find((e) => e.entity_code === c.entity)?.path.some((p) => scope.includes(p)));
    const send = (title: string, body: string, link: string) => env.sys.run("INSERT INTO notifications (user_id, at, kind, title, body, link) VALUES (:u, :at, '알림', :title, :body, :link)", { u: u.id, at, title, body, link });
    if (mine.length > 5) send(`${SEVERITY_LABEL[min]}${min < 4 ? ' 이상' : ''} 등급 알림 ${mine.length}건이 새로 생겼습니다`, mine.slice(0, 3).map((c) => c.hit.title).join(', '), '#alerts');
    else for (const c of mine) send(c.hit.title, `${tree.find((e) => e.entity_code === c.entity)?.entity_name ?? c.entity}${c.hit.amount ? `, ${won(c.hit.amount)}` : ''}`, `#alert-${ids.get(keyOf(c)) ?? ''}`);
  }
}
