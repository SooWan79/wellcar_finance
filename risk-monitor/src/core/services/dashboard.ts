// 상황판. 첫 화면 전체를 한 번에 만든다.
import type { AppContext } from '../context.ts';
import type { AlertItem, Dashboard, EntityNode, HeatCell, HeatRow, MetricBreach, SourceHealth } from '../api/contract.ts';
import type { AlertStatus, ProcessCode, Severity } from '../types.ts';
import { ALERT_STATUSES } from '../types.ts';
import { DETECTORS, INDICATOR, INDICATORS } from '../detect/catalog.ts';
import { DetectConfig, levelOf } from '../detect/config.ts';
import { entityScore, riskScore, scoreLevel } from '../detect/engine.ts';
import { isState } from '../detect/refs.ts';
import { addDays, addMonths, diffDays, monthEnd, monthOf, monthsBetween, weekStart } from '../time.ts';
import { alertItems, alertTotals } from './alert-items.ts';
import { headlineFor, pickHeadline, quietHeadline } from './headline.ts';

const WEEKS = 13;
const MONTHS = 13;
const TODO = 8;
const IN_SCOPE = 'entity_code IN (SELECT value FROM json_each(:codes))';

/** 켜 둔 지표와 탐지기. 법인별 프로세스와 모두 합친 가짓수를 센다 */
interface Monitored { processes: Map<string, Set<ProcessCode>>; indicators: Set<string>; detectors: Set<string> }

function monitored(cfg: DetectConfig, nodes: EntityNode[]): Monitored {
  const out: Monitored = { processes: new Map(), indicators: new Set(), detectors: new Set() };
  const rules = [...INDICATORS, ...cfg.customs.map((c) => ({ id: c.id, process: c.process as ProcessCode }))];
  for (const e of nodes) {
    const set = new Set<ProcessCode>();
    out.processes.set(e.entity_code, set);
    if (e.status !== '운영') continue;
    for (const [list, ids] of [[rules, out.indicators], [DETECTORS, out.detectors]] as const) for (const m of list) if (cfg.active(m.id, e.entity_code)) { set.add(m.process); ids.add(m.id); }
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
    return { entity, cells: Object.fromEntries(cells), total };
  });
}

/** 같은 거래는 하나로 본다. 은행 출금은 그 출금이 갚은 지급과 같은 돈이다 */
function distinctDeals(ctx: AppContext, items: AlertItem[], skip: AlertItem | null): AlertItem[] {
  const bank = [...items, ...(skip ? [skip] : [])].filter((a) => a.ref_type === 'bank_transactions');
  const paid = new Map(bank.length ? ctx.mart.all<{ k: string; p: string }>(`SELECT entity_code || '|' || txn_id AS k, payment_id AS p FROM bank_transactions
    WHERE payment_id IS NOT NULL AND (entity_code, txn_id) IN (SELECT value ->> 0, value ->> 1 FROM json_each(:refs))`, { refs: JSON.stringify(bank.map((a) => [a.entity_code, a.ref_id])) }).map((r) => [r.k, r.p]) : []);
  const deal = (a: AlertItem): string => {
    const p = a.ref_type === 'bank_transactions' ? paid.get(`${a.entity_code}|${a.ref_id}`) : undefined;
    return p ? `${a.entity_code}|payments|${p}` : `${a.entity_code}|${a.ref_type}|${a.ref_id}`;
  };
  const used = new Set(skip ? [deal(skip)] : []);
  return items.filter((a) => { const k = deal(a); if (used.has(k)) return false; used.add(k); return true; });
}

/** 비율 지표 가운데 기준을 넘은 것. 단계가 높은 것부터, 같으면 기준에서 멀리 벗어난 것부터 */
function breaches(ctx: AppContext, nodes: EntityNode[], codes: string, cfg: DetectConfig): Pick<Dashboard, 'breaches' | 'breachCount'> {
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
  for (const e of nodes) for (const id of metrics) {
    const values = series.get(`${e.entity_code}|${id}`);
    if (!values || e.status !== '운영' || !cfg.active(id, e.entity_code)) continue;
    // 결산이 늦으면 지난달 값이 아직 없다. 석 달 안에서 가장 최근 값을 쓴다
    const month = months.slice(-3).reverse().find((m) => values.has(m));
    if (!month) continue;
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
  return { breaches: out.sort((a, b) => b.level - a.level || b.over - a.over).slice(0, 8).map(({ over: _, ...b }) => b), breachCount: new Set(out.map((b) => b.indicator_id)).size };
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
  const on = monitored(cfg, nodes);

  const top = pickHeadline(ctx, list);
  const open = "a.status <> '종결'";
  const todo = distinctDeals(ctx, alertItems(ctx, { codes: list, where: open, limit: 60 }), top).slice(0, TODO);

  // 오늘을 넣어 이레 안에 찾은 것
  const count = new Map(mart.all<{ s: Severity; n: number; fresh: number }>(`SELECT severity AS s, count(*) AS n, sum(detected_at >= :from) AS fresh FROM risk_alerts WHERE ${IN_SCOPE} AND status <> '종결' GROUP BY severity`, { codes, from: addDays(today, -6) }).map((r) => [r.s, r]));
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
    headline: top ? headlineFor(ctx, top) : quietHeadline(ctx, { codes: list, running: nodes.some((e) => e.status === '운영'), indicators: on.indicators.size, detectors: on.detectors.size }),
    heat: heatRows(ctx, nodes, codes, on), todo, severity, trend: [...weeks.values()],
    flow: ALERT_STATUSES.map((status) => ({ status, count: flow.get(status) ?? 0 })),
    ...breaches(ctx, nodes, codes, cfg), sources: sources(ctx, nodes, codes), avgCloseDays: days == null ? null : Math.round(days * 10) / 10,
  };
}
