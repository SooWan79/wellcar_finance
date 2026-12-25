// 상황판. 첫 화면 전체를 한 번에 만든다.
import type { AppContext } from '../context.ts';
import type { AlertItem, Dashboard, EntityNode, HeatCell, HeatRow, MetricBreach, SourceHealth } from '../api/contract.ts';
import type { AlertStatus, ProcessCode, Severity } from '../types.ts';
import { ALERT_STATUSES } from '../types.ts';
import { DETECTORS, INDICATOR, INDICATORS } from '../detect/catalog.ts';
import { DetectConfig, levelOf } from '../detect/config.ts';
import { dealSql } from '../detect/deal.ts';
import { entityScore, riskScore, scoreLevel } from '../detect/engine.ts';
import { readyIn, sqlTables } from '../detect/ready.ts';
import { isState } from '../detect/refs.ts';
import { PROCESSES } from '../library/axes.ts';
import { addDays, addMonths, diffDays, monthEnd, monthOf, monthsBetween, weekStart } from '../time.ts';
import { alertItems, alertTotals } from './alert-items.ts';
import { headlineFor, pickHeadline, quietHeadline } from './headline.ts';

const WEEKS = 13;
const MONTHS = 13;
const TODO = 8;
const IN_SCOPE = 'entity_code IN (SELECT value FROM json_each(:codes))';

/** 실제로 점검하는 지표와 탐지기. 켜 두었어도 바탕 자료가 들어오지 않은 것은 점검한 것으로 세지 않고, 그런 것뿐인 업무를 empty에 적는다 */
interface Monitored { processes: Map<string, Set<ProcessCode>>; empty: Map<string, ProcessCode[]>; indicators: Set<string>; detectors: Set<string> }

function monitored(ctx: AppContext, cfg: DetectConfig, nodes: EntityNode[]): Monitored {
  const out: Monitored = { processes: new Map(), empty: new Map(), indicators: new Set(), detectors: new Set() };
  const rules = [...INDICATORS, ...cfg.customs.map((c) => ({ id: c.id, process: c.process as ProcessCode, tables: sqlTables(c.sql) }))];
  const live = nodes.filter((e) => e.status === '운영').map((e) => e.entity_code);
  const ready = readyIn(ctx, [...rules, ...DETECTORS].flatMap((m) => m.tables), live);
  for (const code of live) {
    const [set, waiting] = [new Set<ProcessCode>(), new Set<ProcessCode>()];
    for (const [list, ids] of [[rules, out.indicators], [DETECTORS, out.detectors]] as const) for (const m of list) {
      if (!cfg.active(m.id, code)) continue;
      if (m.tables.every((t) => ready(t, code))) { set.add(m.process); ids.add(m.id); } else waiting.add(m.process);
    }
    out.processes.set(code, set);
    out.empty.set(code, PROCESSES.map((p) => p.code).filter((p) => waiting.has(p) && !set.has(p)));
  }
  return out;
}

/**
 * 법인과 프로세스별 위험도. 저장해 둔 risk_scores는 그날 탐지가 돌기 전이면 오늘 줄이 없으므로 열린 알림에서 바로 계산한다.
 * 계산식은 탐지 엔진의 refreshScores와 같다(시험에서 두 값을 견준다).
 */
function heatRows(ctx: AppContext, nodes: EntityNode[], codes: string, on: Monitored): HeatRow[] {
  const today = ctx.today();
  const weekAgo = addDays(today, -7);
  const alerts = ctx.mart.all<{ ent: string; process: ProcessCode; severity: number; ind: string; event_date: string; detected: string; closed: string | null }>(
    `SELECT entity_code AS ent, process, severity, indicator_id AS ind, event_date, substr(detected_at, 1, 10) AS detected, substr(closed_at, 1, 10) AS closed
     FROM risk_alerts WHERE ${IN_SCOPE} AND (status <> '종결' OR closed_at >= :weekAgo)`, { codes, weekAgo });
  type Items = { severity: number; age: number }[];
  const at = (day: string): Map<string, Items> => {
    const m = new Map<string, Items>();
    for (const a of alerts) {
      if (a.detected > day || (a.closed && a.closed <= day)) continue;
      const days = Math.max(0, diffDays(a.event_date, day));
      const item = { severity: a.severity, age: isState(a.ind) ? Math.min(days, 45) : days };
      const k = `${a.ent}|${a.process}`;
      const l = m.get(k);
      if (l) l.push(item); else m.set(k, [item]);
    }
    return m;
  };
  const [now, before] = [at(today), at(weekAgo)];
  const cell = (key: string): HeatCell => {
    const open = now.get(key) ?? [];
    const score = riskScore(open);
    return { score, level: scoreLevel(score), open: open.length, prev: riskScore(before.get(key) ?? []) };
  };
  return nodes.map((entity) => {
    const code = entity.entity_code;
    // 지표를 끈 뒤에도 남은 알림이 있으면 그 칸을 보인다
    const seen = new Set<ProcessCode>(on.processes.get(code));
    for (const m of [now, before]) for (const k of m.keys()) if (k.startsWith(`${code}|`)) seen.add(k.slice(code.length + 1) as ProcessCode);
    const cells = [...seen].map((p) => [p, cell(`${code}|${p}`)] as const);
    const score = entityScore(cells.map(([, c]) => c.score));
    const total: HeatCell = { score, level: scoreLevel(score), open: cells.reduce((n, [, c]) => n + c.open, 0), prev: entityScore(cells.map(([, c]) => c.prev ?? 0)) };
    return { entity, cells: Object.fromEntries(cells), empty: (on.empty.get(code) ?? []).filter((p) => !seen.has(p)), total };
  });
}

/** 같은 거래는 하나로 본다 */
function distinctDeals(ctx: AppContext, items: AlertItem[], skip: AlertItem | null): AlertItem[] {
  const ids = [...items, ...(skip ? [skip] : [])].map((a) => a.alert_id);
  const deal = new Map(ctx.mart.all<{ id: string; k: string }>(`SELECT a.alert_id AS id, a.entity_code || '|' || ${dealSql('a')} AS k FROM risk_alerts a WHERE a.alert_id IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(ids) }).map((r) => [r.id, r.k]));
  const used = new Set(skip ? [deal.get(skip.alert_id)] : []);
  return items.filter((a) => { const k = deal.get(a.alert_id); if (used.has(k)) return false; used.add(k); return true; });
}

/** 비율 지표 가운데 기준을 넘은 것. 단계가 높은 것부터, 같으면 기준에서 멀리 벗어난 것부터 */
function breaches(ctx: AppContext, nodes: EntityNode[], codes: string, cfg: DetectConfig): Pick<Dashboard, 'breaches' | 'breachCount' | 'metricCount'> {
  const today = ctx.today();
  const last = addMonths(monthOf(today), monthEnd(today) >= today ? -1 : 0);
  const months = monthsBetween(addMonths(last, 1 - MONTHS), last);
  const metrics = INDICATORS.filter((m) => m.kind === 'metric').map((m) => m.id);
  const series = new Map<string, Map<string, number>>();
  for (const r of ctx.mart.all<{ ent: string; id: string; month: string; value: number | null }>(
    `SELECT entity_code AS ent, indicator_id AS id, month, value FROM kri_values WHERE ${IN_SCOPE} AND indicator_id IN (SELECT value FROM json_each(:ids)) AND month BETWEEN :from AND :to`,
    { codes, ids: JSON.stringify(metrics), from: months[0], to: last })) {
    if (r.value == null) continue;
    const k = `${r.ent}|${r.id}`;
    series.set(k, (series.get(k) ?? new Map()).set(r.month, r.value));
  }
  const out: (MetricBreach & { over: number })[] = [];
  const measured = new Set<string>();
  for (const e of nodes) for (const id of metrics) {
    const values = series.get(`${e.entity_code}|${id}`);
    if (!values || e.status !== '운영' || !cfg.active(id, e.entity_code)) continue;
    // 결산이 늦으면 지난달 값이 아직 없다. 그때는 그 앞 달 값을 쓴다(지표 화면, 탐지와 같다)
    const month = months.slice(-2).reverse().find((m) => values.has(m));
    if (!month) continue;
    measured.add(id);
    const m = INDICATOR[id];
    const t = cfg.get(id, e.entity_code).thresholds;
    const value = values.get(month) as number;
    const level = levelOf(value, t, m.direction);
    if (!level) continue;
    const limit = [t.warn, t.alert, t.critical][level - 1];
    out.push({
      indicator_id: id, name: m.name, process: m.process, entity_code: e.entity_code, short_name: e.short_name, value, prev: values.get(addMonths(month, -1)) ?? null, level, unit: m.unit, format: m.format, limit,
      spark: months.map((x) => ({ month: x, value: values.get(x) ?? null })), over: Math.abs(value - limit) / Math.max(Math.abs(limit), 1),
    });
  }
  return { breaches: out.sort((a, b) => b.level - a.level || b.over - a.over).slice(0, 8).map(({ over: _, ...b }) => b), breachCount: new Set(out.map((b) => b.indicator_id)).size, metricCount: measured.size };
}

/** 연결별 상태. 예약해 둔 연결이 하루 넘게 새 자료를 받지 못했으면 '정상'이어도 '주의'로 보인다 */
function sources(ctx: AppContext, nodes: EntityNode[], codes: string): SourceHealth[] {
  const now = ctx.now();
  const dayAgo = `${addDays(now.slice(0, 10), -1)}${now.slice(10)}`;
  const place = new Map(nodes.map((e, i) => [e.entity_code, { i, name: e.short_name }]));
  return ctx.sys.all<{ entity_code: string; name: string; status: string; message: string | null; schedule: string | null; last_sync_at: string | null; created_at: string | null }>(
    `SELECT entity_code, name, status, message, schedule, last_sync_at, created_at FROM connectors WHERE ${IN_SCOPE} ORDER BY created_at, id`, { codes })
    .map((c) => {
      const late = !!c.schedule && (c.last_sync_at ?? c.created_at ?? now) < dayAgo;
      const warn = late && c.status === '정상';
      const rank = c.status === '오류' ? 0 : late ? 1 : c.status === '주의' ? 2 : c.status === '정상' ? 4 : 3;
      return { rank, row: { entity_code: c.entity_code, short_name: place.get(c.entity_code)?.name ?? c.entity_code, name: c.name, status: warn ? '주의' : c.status, last_sync_at: c.last_sync_at, message: warn ? '하루 넘게 새 자료를 받지 못했습니다. 예약 수집이 도는지 확인해 주세요.' : c.message } };
    })
    .sort((a, b) => a.rank - b.rank || place.get(a.row.entity_code)!.i - place.get(b.row.entity_code)!.i).map((x) => x.row);
}

const NONE = (): Record<Severity, number> => ({ 1: 0, 2: 0, 3: 0, 4: 0 });

export function buildDashboard(ctx: AppContext, nodes: EntityNode[]): Dashboard {
  const { mart, sys } = ctx;
  const today = ctx.today();
  const list = nodes.map((e) => e.entity_code);
  const codes = JSON.stringify(list);
  const cfg = new DetectConfig(sys, nodes);
  const on = monitored(ctx, cfg, nodes);

  const top = pickHeadline(ctx, list);
  const open = "a.status <> '종결'";
  const todo = distinctDeals(ctx, alertItems(ctx, { codes: list, where: open, limit: 60 }), top).slice(0, TODO);

  // 새로 찾은 것은 오늘을 넣어 이레 동안 나온 모든 알림이다. 그새 처리를 마친 건도 주간 브리핑과 똑같이 센다
  const count = new Map(mart.all<{ s: Severity; n: number; fresh: number }>(`SELECT severity AS s, sum(status <> '종결') AS n, sum(detected_at >= :from) AS fresh FROM risk_alerts WHERE ${IN_SCOPE} GROUP BY severity`, { codes, from: addDays(today, -6) }).map((r) => [r.s, r]));
  const severity = ([4, 3, 2, 1] as Severity[]).map((s) => {
    const c = count.get(s);
    return { severity: s, open: c?.n ?? 0, fresh: c?.fresh ?? 0, amount: c ? alertTotals(ctx, { codes: list, where: `${open} AND a.severity = :s`, params: { s } }).amount : 0 };
  });

  const from = addDays(weekStart(today), -7 * (WEEKS - 1));
  const weeks = new Map<string, Dashboard['trend'][number]>(Array.from({ length: WEEKS }, (_, i) => { const week = addDays(from, 7 * i); return [week, { week, counts: NONE(), closed: 0 }]; }));
  const monday = (c: string): string => `date(${c}, 'weekday 0', '-6 days')`;
  for (const r of mart.all<{ w: string; s: Severity; n: number }>(`SELECT ${monday('detected_at')} AS w, severity AS s, count(*) AS n FROM risk_alerts WHERE ${IN_SCOPE} AND detected_at >= :from GROUP BY 1, 2`, { codes, from })) { const w = weeks.get(r.w); if (w) w.counts[r.s] = r.n; }
  for (const r of mart.all<{ w: string; n: number }>(`SELECT ${monday('closed_at')} AS w, count(*) AS n FROM risk_alerts WHERE ${IN_SCOPE} AND status = '종결' AND closed_at >= :from GROUP BY 1`, { codes, from })) { const w = weeks.get(r.w); if (w) w.closed = r.n; }

  const flow = new Map(mart.all<{ status: AlertStatus; n: number }>(`SELECT status, count(*) AS n FROM risk_alerts WHERE ${IN_SCOPE} GROUP BY status`, { codes }).map((r) => [r.status, r.n]));
  // 다시 계산해 저절로 닫힌 건은 사람이 처리한 시간이 아니라서 뺀다
  const days = mart.get<{ d: number | null }>(`SELECT avg(julianday(closed_at) - julianday(detected_at)) AS d FROM risk_alerts WHERE ${IN_SCOPE} AND status = '종결' AND verdict IS NOT '조건해소' AND closed_at >= :from`, { codes, from: addDays(today, -90) })?.d;

  return {
    headline: top ? headlineFor(ctx, top) : quietHeadline(ctx, { codes: list, running: nodes.some((e) => e.status === '운영'), indicators: on.indicators.size, detectors: on.detectors.size, waiting: [...on.empty.values()].some((l) => l.length > 0) }),
    heat: heatRows(ctx, nodes, codes, on), todo, severity, trend: [...weeks.values()],
    flow: ALERT_STATUSES.map((status) => ({ status, count: flow.get(status) ?? 0 })),
    ...breaches(ctx, nodes, codes, cfg), sources: sources(ctx, nodes, codes), avgCloseDays: days == null ? null : Math.round(days * 10) / 10,
  };
}
