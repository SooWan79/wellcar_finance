// 탐지 실행. Rule 지표와 AI 탐지기를 돌려 알림, 지표 값, 위험도 점수를 갱신한다.
import type { Db, Row, SqlValue } from '../db/types.ts';
import type { DetectOptions } from '../context.ts';
import type { RunSummary } from '../api/contract.ts';
import type { AlertSource, Entity, Evidence, Level, ProcessCode, Severity, ValueFormat } from '../types.ts';
import { DETECTOR, DETECTORS, INDICATOR } from './catalog.ts';
import { readyIn, sqlTables } from './ready.ts';
import { DetectConfig, levelOf } from './config.ts';
import { ALL_RULES } from './rules/index.ts';
import { DETECTOR_IMPLS } from './ai/index.ts';
import type { AiFinding } from './ai/types.ts';
import type { MetricRule, ParamValues, Rule, RuleHit, RuleRow } from './rules/types.ts';
import { entityTree } from '../scope.ts';
import { addDays, addMonths, monthEnd, monthOf, monthStart, monthsBetween } from '../time.ts';
import { getSetting } from '../sys/schema.ts';
import { guardSql } from '../ask/sqlguard.ts';
import { TABLE, TABLES, column, describeColumn } from '../dict/tables.ts';
import { isState, parseRef } from './refs.ts';
import { int, josa, show, won } from '../format.ts';
import { DISK_FULL, diskFull } from '../db/full.ts';
import { allRisks, risksByIndicator } from '../library/index.ts';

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
/** AI 알림은 담당자의 판단을 배우기 전 점수(raw)와 그때의 다른 기준값(basis)을 함께 남긴다. 점수가 흔들린 것과 기준이 바뀐 것을 가리는 데 쓴다 */
type Judged = Evidence & { raw?: number; basis?: ParamValues };

const WEIGHT: Record<number, number> = { 1: 1, 2: 3, 3: 7, 4: 15 };
/** 심각도별 처리 기한(일) */
export const DUE_DAYS: Record<Severity, number> = { 4: 3, 3: 7, 2: 14, 1: 30 };
/** 지표 값 계산에 쓰는 완결된 달 수 */
const MONTHS = 13;
/** 위험도 흐름을 그리는 주 수 */
const WEEKS = 12;

export const scoreLevel = (s: number): Level => (s >= 70 ? 3 : s >= 45 ? 2 : s >= 20 ? 1 : 0);
/** 법인 점수는 가장 위험한 업무의 점수다. 알림을 모두 더하면 큰 법인은 늘 100에 가깝고, 평균을 내면 한 곳에 몰린 위험이 묻힌다 */
export const entityScore = (byProcess: number[]): number => Math.max(0, ...byProcess);
/** 미해결 알림의 심각도와 경과일로 0~100점을 매긴다. 많아질수록 100에 가까워지지만 넘지 않는다 */
export function riskScore(items: { severity: number; age: number }[]): number {
  let s = 0;
  for (const x of items) s += (WEIGHT[x.severity] ?? 1) * (x.age <= 30 ? 1 : x.age <= 60 ? 0.6 : x.age <= 90 ? 0.3 : 0.15);
  return Math.round(100 * (1 - Math.exp(-s / 30)));
}

/** 규칙 SQL에 법인 조건을 끼운다 */
export const bindScope = (sql: string): string => sql.replace(/\{scope:(\w+)\}/g, (_, a: string) => `${a}.entity_code IN (SELECT entity_code FROM run_scope)`);
/** 화면에 보여 줄 때는 읽기 쉬운 말로 */
export const displaySql = (sql: string): string => sql.replace(/\{scope:(\w+)\}/g, (_, a: string) => `${a}.entity_code IN (/* 지표를 켠 법인 */)`).trim();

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

/** 규칙 하나를 한 묶음의 법인에 돌린다(미리 보기에서도 쓴다) */
export function runRule(db: Db, rule: Rule, codes: string[], params: ParamValues, today: string): RuleRow[] {
  setScope(db, codes);
  return db.all<RuleRow>(bindScope(rule.sql), { today, ...sqlParams(params) });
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
  return rows.map((r, i) => {
    const o: RuleRow = Object.fromEntries(columns.map((c, k) => [c, r[k]]));
    o.ref_type = keyed ? keyed.t.name : 'custom';
    o.ref_id = keyed ? String(o[keyed.key]) : `${id}:${r.map((v) => String(v ?? '')).join('|').slice(0, 80) || i}`;
    o.event_date = (dateCol && lastDay(o[dateCol])) || today;
    o.__amount = moneyCol ? Number(o[moneyCol]) : null;
    o.__columns = columns;
    return o;
  });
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

  // 바탕 자료가 들어오지 않은 법인의 0건은 '정상'이 아니다. 찾은 것이 없으면 값을 남기지 않아 화면이 '자료 없음'으로 보이게 한다
  const needs = new Map([...rules.map((r) => [r.id, INDICATOR[r.id].tables] as const), ...ais.map((d) => [d.id, DETECTOR[d.id]?.tables ?? []] as const), ...customs.map((c) => [c.id, sqlTables(c.sql)] as const)]);
  const ready = readyIn({ mart, sys }, [...needs.values()].flat(), codes);
  const keepMonths = (id: string, entity: string, monthly: Map<string, { n: number; amount: number }>): void => {
    if (needs.get(id)!.some((t) => !ready(t, entity)) && !histMonths.some((m) => monthly.has(`${entity}|${m}`))) return;
    const { thresholds } = cfg.get(id, entity);
    for (const month of histMonths) {
      const m = monthly.get(`${entity}|${month}`) ?? { n: 0, amount: 0 };
      kri.push([entity, id, month, m.n, m.amount, levelOf(m.n, thresholds, 'high')]);
    }
  };

  // ── Rule 지표 ──
  const runOne = (id: string, name: string, process: ProcessCode, rule: Rule | null, customSql: string | null) => {
    const on = codes.filter((c) => cfg.active(id, c));
    for (const c of codes) if (!on.includes(c)) evaluated.add(`${id}|${c}`); // 꺼 둔 지표의 신규 알림은 정리한다
    // 기준값이 같은 법인끼리 묶어 한 번에 돌린다
    const groups = new Map<string, string[]>();
    for (const c of on) { const k = JSON.stringify(cfg.get(id, c).params); groups.set(k, [...(groups.get(k) ?? []), c]); }
    const rows: { row: RuleRow; params: ParamValues }[] = [];
    for (const [k, list] of groups) {
      const params = JSON.parse(k) as ParamValues;
      const got = customSql ? customRows(mart, customSql, list, id, today) : runRule(mart, rule as Rule, list, params, today);
      for (const row of got) if (list.includes(row.entity_code)) rows.push({ row, params });
    }
    for (const c of on) evaluated.add(`${id}|${c}`);
    const meta = INDICATOR[id];
    if (rule?.kind === 'metric') {
      for (const { row, params, value, level, latest } of metricValues(rule, rows, (e, v) => levelOf(v, cfg.get(id, e).thresholds, meta.direction), endedMonth(today))) {
        kri.push([row.entity_code, id, row.month, value, row.amount_krw ?? null, level]);
        if (level === 0 || !latest) continue;
        const e = byCode.get(row.entity_code) as Entity;
        const hit = rule.hit(row, params, level);
        const severity = Math.min(4, level + 1) as Severity;
        caught.push({ entity: e.entity_code, indicator: id, name, process, source: 'RULE', ref_type: 'kri', ref_id: `${id}:${row.month}`, event_date: monthEnd(row.month), severity: hit.severity ?? severity, score: 100, hit, evidence: { facts: hit.facts } });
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
      caught.push({ entity: e.entity_code, indicator: id, name, process, source: 'RULE', ref_type: String(row.ref_type), ref_id: String(row.ref_id), event_date: date, severity, score: 100, hit, evidence: { facts: hit.facts } });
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
    const on = entities.filter((e) => cfg.active(d.id, e.entity_code));
    for (const c of codes) if (!on.some((e) => e.entity_code === c)) evaluated.add(`${d.id}|${c}`);
    if (!on.length) continue;
    try {
      const res = d.run({ db: mart, today, entities: on, params: (c) => cfg.get(d.id, c).params, alertFrom: makeFrom });
      scored[d.id] = res.scored;
      const monthly = new Map<string, { n: number; amount: number }>();
      const seen = new Set<string>();
      for (const f of [...res.findings].sort((a, b) => b.score - a.score)) {
        const e = byCode.get(f.entity_code);
        const date = lastDay(f.event_date);
        if (!e || date > today || date < histFrom) continue;
        const key = `${f.entity_code}|${f.ref_type}|${f.ref_id}`;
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
        caught.push({ entity: f.entity_code, indicator: d.id, name: meta.name, process: meta.process, source: 'AI', ref_type: f.ref_type, ref_id: String(f.ref_id), event_date: date, severity, score, hit: { title: f.title, summary: f.summary, facts: f.facts, party: f.party, amount: f.amount }, evidence: { facts: f.facts, factors: f.factors, pattern: f.pattern, raw: Math.round(f.score), ...(Object.keys(basis).length ? { basis } : {}) } });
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
    return saveAlerts(env, cfg, caught, { today, now, alertFrom, codes, ids, evaluated, backdate: opts.backdate ?? false });
  });
  mart.tx(() => refreshScores(mart, today, codes));
  notify(env, out.fresh, tree, opts.backdate ?? false);

  const open = Number(mart.get<{ n: number }>("SELECT count(*) AS n FROM risk_alerts WHERE status <> '종결'")?.n ?? 0);
  const nameOf = (id: string): string => INDICATOR[id]?.name ?? DETECTOR[id]?.name ?? customs.find((c) => c.id === id)?.name ?? id;
  const error = errors.length ? `지표 ${int(errors.length)}개를 계산하지 못했습니다. ${errors.slice(0, 3).map((x) => `${nameOf(x.id)}(${x.id}): ${x.message}`).join(' ')}` : null;
  const summary: RunSummary = {
    id: runId, started_at: started, finished_at: env.now(), trigger: opts.trigger, by_name, status: '완료', error,
    indicators: rules.length + customs.length, detectors: ais.length, created: out.created, reopened: out.reopened, resolved: out.resolved, open, ms: Date.now() - t0,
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
 * 탐지, 증빙 대사, 직접 등록이 함께 쓴다.
 */
export function ownerFinder(sys: Db): (indicator: string, entity: string, process: ProcessCode) => string | null {
  const risks = allRisks(sys);
  const linked = risksByIndicator(risks);
  const processOf = new Map(risks.map((r) => [r.id, r.process]));
  const owner = new Map<string, string>();
  const counts = new Map<string, Map<string, number>>();
  for (const r of sys.all<{ entity_code: string; owner_id: string; risk_id: string }>(`SELECT p.entity_code, p.risk_id, p.owner_id FROM pool_items p LEFT JOIN users u ON u.id = p.owner_id
    WHERE p.status = '적용' AND p.owner_id IS NOT NULL AND coalesce(u.active, 1) = 1 ORDER BY p.owner_id`)) {
    owner.set(`${r.entity_code}|${r.risk_id}`, r.owner_id);
    for (const k of [r.entity_code, `${r.entity_code}|${processOf.get(r.risk_id)}`]) {
      const c = counts.get(k) ?? new Map<string, number>();
      c.set(r.owner_id, (c.get(r.owner_id) ?? 0) + 1);
      counts.set(k, c);
    }
  }
  const most = (k: string): string | null => [...(counts.get(k) ?? [])].reduce<[string, number] | null>((a, b) => (!a || b[1] > a[1] ? b : a), null)?.[0] ?? null;
  return (indicator, entity, process) => {
    for (const r of linked.get(indicator) ?? []) { const u = owner.get(`${entity}|${r.id}`); if (u) return u; }
    return most(`${entity}|${process}`) ?? most(entity);
  };
}

interface SaveOpts { today: string; now: string; alertFrom: string; codes: string[]; ids: string[]; evaluated: Set<string>; backdate: boolean }

function saveAlerts(env: EngineEnv, cfg: DetectConfig, caught: Caught[], o: SaveOpts): { created: number; reopened: number; resolved: number; fresh: Caught[] } {
  const { mart, sys } = env;
  const existing = new Map(mart.all<Row>('SELECT alert_id, dedupe_key, status, verdict, severity, detected_at FROM risk_alerts').map((r) => [String(r.dedupe_key), r]));
  const ownerOf = ownerFinder(sys);

  let created = 0; let reopened = 0; let resolved = 0;
  const fresh: Caught[] = [];
  const keys = new Set<string>();
  const event = (alert: string, ent: string, at: string, kind: string, note: string) => mart.run("INSERT INTO alert_events (alert_id, entity_code, at, actor, kind, note) VALUES (:alert, :ent, :at, '시스템', :kind, :note)", { alert, ent, at, kind, note });
  let seq = Number(mart.get<{ n: number }>("SELECT coalesce(max(CAST(substr(alert_id, 3) AS INTEGER)), 10000) AS n FROM risk_alerts")?.n ?? 10000);

  for (const c of [...caught].sort((a, b) => a.event_date.localeCompare(b.event_date) || a.indicator.localeCompare(b.indicator) || a.ref_id.localeCompare(b.ref_id))) {
    const key = `${c.indicator}|${c.entity}|${c.ref_type}|${c.ref_id}`;
    if (keys.has(key)) continue;
    keys.add(key);
    const evidence = JSON.stringify(c.evidence);
    const base = { severity: c.severity, score: c.score, title: c.hit.title, summary: c.hit.summary, amount: c.hit.amount == null ? null : Math.round(c.hit.amount), party: c.hit.party ?? null, evidence, now: o.now, event_date: c.event_date };
    const old = existing.get(key);
    if (old) {
      if (old.status === '종결' && old.verdict !== '조건해소') continue; // 사람이 끝낸 건은 다시 열지 않는다
      const reopen = old.status === '종결';
      // 다시 연 알림은 기한도 오늘부터 새로 센다. 아직 아무도 손대지 않은 알림의 심각도가 바뀌면 기한도 그 심각도에 맞춘다. 사람이 처리하고 있는 건의 기한은 바꾸지 않는다
      const from = reopen ? o.now : old.status === '신규' && Number(old.severity) !== c.severity ? String(old.detected_at) : null;
      const due = from && addDays(from.slice(0, 10), DUE_DAYS[c.severity]);
      mart.run(`UPDATE risk_alerts SET severity = :severity, score = :score, title = :title, summary = :summary, amount_krw = :amount, party = :party, evidence = :evidence, event_date = :event_date${due ? ', due_date = :due' : ''}${reopen ? ", status = '신규', verdict = NULL, closed_at = NULL, detected_at = :now, updated_at = :now" : ''} WHERE dedupe_key = :key`, { ...base, key, due });
      if (reopen) { reopened += 1; fresh.push(c); event(String(old.alert_id), c.entity, o.now, '탐지', '같은 건이 다시 조건에 걸려 알림을 다시 열었습니다.'); }
      continue;
    }
    seq += 1;
    const id = `A-${seq}`;
    const next = `${addDays(c.event_date, 1)} 06:10:00`;
    const at = o.backdate && next < o.now ? next : o.now;
    mart.run(`INSERT INTO risk_alerts (alert_id, entity_code, source, indicator_id, indicator_name, process, severity, score, title, summary, event_date, detected_at, amount_krw, party, ref_type, ref_id, evidence, status, assignee_id, due_date, updated_at, dedupe_key)
      VALUES (:id, :ent, :source, :ind, :name, :process, :severity, :score, :title, :summary, :event_date, :at, :amount, :party, :ref_type, :ref_id, :evidence, '신규', :assignee, :due, :at, :key)`,
    { ...base, id, ent: c.entity, source: c.source, ind: c.indicator, name: c.name, process: c.process, at, ref_type: c.ref_type, ref_id: c.ref_id, assignee: ownerOf(c.indicator, c.entity, c.process), due: addDays(at.slice(0, 10), DUE_DAYS[c.severity]), key });
    event(id, c.entity, at, '탐지', `${c.source === 'AI' ? 'AI 탐지기' : 'Rule 지표'}인 ${josa(c.name, '이', '가')} 찾았습니다.`);
    created += 1;
    fresh.push(c);
  }

  // 다시 계산했는데 더는 잡히지 않는 건
  const list = JSON.stringify(o.ids);
  const stale = mart.all<Stale>(`SELECT alert_id, entity_code, source, indicator_id, dedupe_key, ref_type, ref_id, score, evidence FROM risk_alerts
    WHERE status = '신규' AND source IN ('RULE', 'AI') AND (event_date >= :from OR indicator_id IN (SELECT value FROM json_each(:states))) AND indicator_id IN (SELECT value FROM json_each(:list)) AND entity_code IN (SELECT value FROM json_each(:codes))`, { from: o.alertFrom, states: JSON.stringify(o.ids.filter(isState)), list, codes: JSON.stringify(o.codes) });
  const scoreOf = learnedScore(sys);
  for (const a of stale) {
    if (keys.has(a.dedupe_key) || !o.evaluated.has(`${a.indicator_id}|${a.entity_code}`)) continue;
    const why = a.source === 'AI' ? whyClose(mart, cfg, scoreOf, keys, a)
      : cfg.active(a.indicator_id, a.entity_code) ? '다시 계산해 보니 조건에 맞지 않아 닫았습니다.' : '이 법인에서 지표를 꺼 알림을 닫았습니다.';
    if (!why) continue;
    mart.run("UPDATE risk_alerts SET status = '종결', verdict = '조건해소', closed_at = :now, updated_at = :now WHERE alert_id = :id", { now: o.now, id: a.alert_id });
    event(a.alert_id, a.entity_code, o.now, '상태변경', why);
    resolved += 1;
  }
  return { created, reopened, resolved, fresh };
}

interface Stale { alert_id: string; entity_code: string; source: AlertSource; indicator_id: string; dedupe_key: string; ref_type: string; ref_id: string; score: number; evidence: string }

/**
 * 이번에 잡히지 않은 AI 알림을 닫을 까닭. 없으면 null이고, 알림은 앞의 점수 그대로 남는다.
 * AI 점수는 다른 거래와 견준 값이라 상관없는 거래가 들어와도 흔들린다. 그것만으로 닫으면 담당자가 보기 전에 알림이 사라진다.
 */
function whyClose(mart: Db, cfg: DetectConfig, scoreOf: ReturnType<typeof learnedScore>, keys: Set<string>, a: Stale): string | null {
  if (!cfg.active(a.indicator_id, a.entity_code)) return '이 법인에서 탐지기를 꺼 알림을 닫았습니다.';
  if (a.ref_type === 'kri') {
    // 달마다 보는 비율은 새 달의 알림이 앞 달의 것을 잇는다
    const [metric, month] = a.ref_id.split(':');
    const head = `${a.indicator_id}|${a.entity_code}|kri|${metric}:`;
    for (const k of keys) if (k.startsWith(head) && k.slice(head.length) > month) return '새 달의 값으로 알림을 다시 만들어 앞 달의 알림을 닫았습니다.';
  } else {
    const ref = TABLE[a.ref_type] && parseRef(a.ref_type, a.ref_id);
    if (ref && !mart.get(`SELECT 1 FROM ${a.ref_type} WHERE entity_code = :entity_code AND ${Object.keys(ref).map((k) => `${k} = :${k}`).join(' AND ')}`, { ...ref, entity_code: a.entity_code })) return '이 알림이 가리키는 자료가 원장에서 없어져 닫았습니다.';
  }
  const { raw = a.score, pattern = '', basis } = JSON.parse(a.evidence) as Judged;
  const { cut: limit, ...now } = cfg.get(a.indicator_id, a.entity_code).params;
  const cut = Number(limit ?? 80);
  const score = scoreOf(a.indicator_id, { entity_code: a.entity_code, pattern, score: raw });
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
    if (mine.length > 5) send(`위험한 알림 ${mine.length}건이 새로 생겼습니다`, mine.slice(0, 3).map((c) => c.hit.title).join(', '), '#alerts');
    else for (const c of mine) send(c.hit.title, `${tree.find((e) => e.entity_code === c.entity)?.entity_name ?? c.entity}${c.hit.amount ? `, ${won(c.hit.amount)}` : ''}`, `#alert-${ids.get(`${c.indicator}|${c.entity}|${c.ref_type}|${c.ref_id}`) ?? ''}`);
  }
}
