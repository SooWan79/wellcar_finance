// 리스크 지표: 목록과 상세, 법인별 기준 바꾸기, 저장하기 전 미리 계산, 질문에서 만든 지표
import type { AppContext } from '../context.ts';
import { badRequest, conflict, notFound } from '../context.ts';
import type { Db } from '../db/types.ts';
import type { EntityNode, IndicatorCard, IndicatorDetail, IndicatorEntityRow, IndicatorPreview, IndicatorSetting, SparkPoint } from '../api/contract.ts';
import type { IndicatorMeta, IndicatorParam, Level, ProcessCode, Severity, Thresholds, User } from '../types.ts';
import { LEVEL_LABEL, SEVERITY_LABEL } from '../types.ts';
import { can } from '../auth/permissions.ts';
import { allowedCodes, descendants } from '../scope.ts';
import { DETECTORS, INDICATOR, INDICATORS } from '../detect/catalog.ts';
import { DetectConfig, defaults, fillLogic, levelOf, paramText } from '../detect/config.ts';
import type { CustomIndicator } from '../detect/config.ts';
import { CUSTOM_MAX, displaySql, endedMonth, metricValues, prepareTemp, refreshScores, runRule } from '../detect/engine.ts';
import { RULE } from '../detect/rules/index.ts';
import type { ParamValues, RuleRow } from '../detect/rules/types.ts';
import { namesOf, sourcesIn, sqlTables } from '../detect/ready.ts';
import type { Gap, Sources } from '../detect/ready.ts';
import { isState } from '../detect/refs.ts';
import { kriText } from '../detect/kri.ts';
import { allRisks, risksByIndicator } from '../library/index.ts';
import { TABLE, TABLES, describeColumn } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';
import { GuardError, guardSql } from '../ask/sqlguard.ts';
import { explainSqlError } from '../ask/execute.ts';
import { getSetting } from '../sys/schema.ts';
import { addDays, addMonths, monthEnd, monthOf, monthStart, monthsBetween } from '../time.ts';
import { dec, int, josa, won } from '../format.ts';
import { alertItems } from './alert-items.ts';
import { addEvent } from './new-alert.ts';
import { userNames } from './users.ts';

/** 추이를 그리는 달 수. 엔진이 kri_values에 남기는 달 수와 같다 */
const MONTHS = 13;
const NO_LIMIT: Thresholds = { warn: 1, alert: 3, critical: 6 };
const json = JSON.stringify;

/** 모든 법인을 볼 수 있는 사람만 그룹 공통 기준을 바꾼다 */
export const seesAll = (tree: EntityNode[], user: User): boolean => allowedCodes(tree, user).length === tree.length;
export const operating = (tree: EntityNode[], codes: string[]): string[] => tree.filter((e) => e.status === '운영' && codes.includes(e.entity_code)).map((e) => e.entity_code);

// ───────────── 직접 만든 지표 ─────────────

interface CustomRow extends CustomIndicator { created_by: string | null; created_at: string | null }

function customRowsOf(sys: Db): CustomRow[] {
  return sys.all<Omit<CustomRow, 'entities'> & { entities: string }>('SELECT * FROM custom_indicators ORDER BY id').map((r) => ({ ...r, entities: JSON.parse(r.entities) as string[] }));
}

/** 볼 수 있는 법인에 거는 지표이거나 자신이 만든 지표만 보인다 */
function visibleCustoms(ctx: AppContext, tree: EntityNode[], user: User): CustomRow[] {
  const mine = allowedCodes(tree, user);
  return customRowsOf(ctx.sys).filter((c) => seesAll(tree, user) || c.created_by === user.id || c.entities.includes('*') || c.entities.some((e) => mine.includes(e)));
}

function customMeta(c: CustomRow): IndicatorMeta {
  const tables = sqlTables(c.sql);
  return { id: c.id, name: c.name, process: c.process as ProcessCode, kind: 'exception', severity: c.severity, logic: c.logic ?? '', why: c.why ?? '', params: [], thresholds: NO_LIMIT, direction: 'high', unit: '건', format: 'int', tables, custom: true };
}

/** 이 사람에게 보이는 지표 하나. 없거나 볼 수 없으면 같은 말로 답한다 */
function findMeta(ctx: AppContext, tree: EntityNode[], user: User, id: string): { meta: IndicatorMeta; custom: CustomRow | null } {
  if (Object.hasOwn(INDICATOR, id)) return { meta: INDICATOR[id], custom: null };
  const custom = visibleCustoms(ctx, tree, user).find((c) => c.id === id);
  if (!custom) throw notFound('찾는 지표가 없습니다.');
  return { meta: customMeta(custom), custom };
}

// ───────────── 목록과 상세 ─────────────

type Kri = Map<string, { value: number; level: Level }>;

/** 지표가 보여 주는 13개월. 예외형은 이번 달까지, 비율형은 마지막으로 끝난 달까지 */
function monthsOf(kind: IndicatorMeta['kind'], today: string): string[] {
  const last = kind === 'metric' ? addMonths(monthOf(today), -1) : monthOf(today);
  return monthsBetween(addMonths(last, 1 - MONTHS), last);
}

function readKri(ctx: AppContext, codes: string[], id?: string): Kri {
  const rows = ctx.mart.all<{ k: string; value: number; level: Level }>(`SELECT indicator_id || '|' || entity_code || '|' || month AS k, value, level FROM kri_values
    WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND month >= :from AND value IS NOT NULL${id ? ' AND indicator_id = :id' : ''}`, { codes: json(codes), from: addMonths(monthOf(ctx.today()), -MONTHS), id });
  return new Map(rows.map((r) => [r.k, r]));
}

/** 비율형은 지난달 자료가 아직 없으면 그 앞 달 값을 지금 값으로 본다. 알림을 만드는 엔진과 같다 */
const recentOf = (kind: IndicatorMeta['kind'], months: string[]): string[] => months.slice(kind === 'metric' ? -2 : -1).reverse();

type Open = Map<string, { n: number; amount: number }>;
function readOpen(ctx: AppContext, codes: string[], id?: string): Open {
  // 비율형의 금액은 매출이나 부채 총액이라 더하지 않는다
  const rows = ctx.mart.all<{ k: string; n: number; amount: number }>(`SELECT indicator_id || '|' || entity_code AS k, count(*) AS n, sum(CASE WHEN ref_type = 'kri' THEN 0 ELSE abs(coalesce(amount_krw, 0)) END) AS amount
    FROM risk_alerts WHERE status <> '종결' AND entity_code IN (SELECT value FROM json_each(:codes))${id ? ' AND indicator_id = :id' : ''} GROUP BY indicator_id, entity_code`, { codes: json(codes), id });
  return new Map(rows.map((r) => [r.k, r]));
}

function toCard(meta: IndicatorMeta, nodes: EntityNode[], cfg: DetectConfig, kri: Kri, open: Open, fit: Sources['fit'], today: string): IndicatorCard {
  const months = monthsOf(meta.kind, today);
  const live = nodes.filter((e) => e.status === '운영');
  const on = live.filter((e) => cfg.active(meta.id, e.entity_code));
  const at = (e: EntityNode, m: string) => kri.get(`${meta.id}|${e.entity_code}|${m}`);
  const sum = nodes.reduce((s, e) => { const o = open.get(`${meta.id}|${e.entity_code}`); return { n: s.n + (o?.n ?? 0), amount: s.amount + (o?.amount ?? 0) }; }, { n: 0, amount: 0 });

  const sign = meta.direction === 'high' ? 1 : -1;
  const recent = recentOf(meta.kind, months);
  const ranked = on.flatMap((e) => { const month = recent.find((m) => at(e, m)); return month ? [{ e, month, ...at(e, month)! }] : []; }).sort((a, b) => b.level - a.level || sign * (b.value - a.value));
  const top = ranked[0];
  const worst = top && (meta.kind === 'metric' || top.value > 0) ? { entity_code: top.e.entity_code, short_name: top.e.short_name, value: top.value, level: top.level } : null;
  // 비율은 더할 수 없으므로 가장 나쁜 법인 한 곳의 흐름을 보인다
  const shown = meta.kind === 'exception' ? on : top ? [top.e] : [];
  const spark = months.map((month): SparkPoint => {
    const vs = shown.flatMap((e) => at(e, month) ?? []);
    return { month, value: vs.length ? vs.reduce((s, v) => s + v.value, 0) : null, level: vs.reduce<Level>((l, v) => (v.level > l ? v.level : l), 0) };
  });
  const now = meta.kind === 'metric' && top ? { month: top.month, value: top.value, level: top.level } : spark[MONTHS - 1];
  return {
    id: meta.id, name: meta.name, process: meta.process, kind: meta.kind, unit: meta.unit, format: meta.format, direction: meta.direction, custom: meta.custom ?? false,
    enabled: on.length, total: live.length, ready: on.filter((e) => fit(meta, e.entity_code).ready || recent.some((m) => at(e, m))).length,
    value: now.value, prev: spark[months.indexOf(now.month) - 1].value, month: now.value == null ? null : now.month, level: now.level,
    open: sum.n, amount: sum.amount, spark, worst,
  };
}

export function listIndicators(ctx: AppContext, tree: EntityNode[], user: User, codes: string[]): IndicatorCard[] {
  const nodes = tree.filter((e) => codes.includes(e.entity_code));
  const cfg = new DetectConfig(ctx.sys, tree);
  const [kri, open] = [readKri(ctx, codes), readOpen(ctx, codes)];
  const metas = [...INDICATORS, ...visibleCustoms(ctx, tree, user).map(customMeta)];
  const { fit } = sourcesIn(ctx);
  return metas.map((m) => toCard(m, nodes, cfg, kri, open, fit, ctx.today()));
}

export function indicatorDetail(ctx: AppContext, tree: EntityNode[], user: User, id: string, codes: string[]): IndicatorDetail {
  const { meta, custom } = findMeta(ctx, tree, user, id);
  const nodes = tree.filter((e) => codes.includes(e.entity_code));
  const cfg = new DetectConfig(ctx.sys, tree);
  const today = ctx.today();
  const [kri, open] = [readKri(ctx, codes, id), readOpen(ctx, codes, id)];
  const names = userNames(ctx.sys);
  const saved = new Map(ctx.sys.all<{ entity_code: string; updated_by: string | null; updated_at: string | null }>('SELECT entity_code, updated_by, updated_at FROM indicator_config WHERE indicator_id = :id', { id }).map((r) => [r.entity_code, r]));
  const months = monthsOf(meta.kind, today);
  const { fit, ready, leftOut } = sourcesIn(ctx);

  const entities = nodes.map((e): IndicatorEntityRow => {
    const c = cfg.get(id, e.entity_code);
    const on = e.status === '운영' && cfg.active(id, e.entity_code);
    const values = months.map((month): SparkPoint => { const v = on ? kri.get(`${id}|${e.entity_code}|${month}`) : undefined; return { month, value: v?.value ?? null, level: v?.level ?? 0 }; });
    const by = saved.get(e.entity_code);
    const now = recentOf(meta.kind, months).map((m) => values[months.indexOf(m)]).find((v) => v.value != null);
    const { runs, missing } = fit(meta, e.entity_code);
    const none = namesOf(missing, ready, e.entity_code);
    return {
      entity_code: e.entity_code, short_name: e.short_name, enabled: c.enabled, inPool: cfg.inPool(id, e.entity_code), overridden: c.overridden, params: c.params, thresholds: c.thresholds, severity: c.severity,
      values, level: now?.level ?? 0, month: now?.month ?? null, missing: [...none.tables, ...(runs ? none.columns : [])], blank: runs ? [] : none.columns, leftOut: on ? leftOut(meta, e.entity_code) : [], open: open.get(`${id}|${e.entity_code}`)?.n ?? 0,
      inherited: inheritedSetting(cfg, tree, targetOf(meta), e.entity_code), status: e.status, changed_by: by?.updated_by ? names.get(by.updated_by) ?? null : null, changed_at: by?.updated_at ?? null,
    };
  });
  const common = cfg.get(id, '*');
  const canEdit = can(user.role, 'indicator.edit');
  const rule = RULE.get(id);
  return {
    meta, sql: custom ? custom.sql : rule ? displaySql(rule.sql) : '', entities, canEdit,
    recent: alertItems(ctx, { codes, where: 'a.indicator_id = :indicator', params: { indicator: id }, order: 'happened', limit: 10 }),
    risks: (risksByIndicator(allRisks(ctx.sys)).get(id) ?? []).map((r) => ({ id: r.id, name: r.name })),
    card: toCard(meta, nodes, cfg, kri, open, fit, today),
    logic: fillLogic(meta.logic, meta.params, common.params), common: { ...common, canEdit: canEdit && seesAll(tree, user) },
    ...(custom ? { custom: { question: custom.question, created_by: custom.created_by ? names.get(custom.created_by) ?? null : null, created_at: custom.created_at, entities: seesAll(tree, user) ? custom.entities : custom.entities.filter((e) => e === '*' || allowedCodes(tree, user).includes(e)), canDelete: canEdit && (user.role === 'admin' || custom.created_by === user.id) } } : {}),
  };
}

// ───────────── 기준 바꾸기 (AI 탐지기도 함께 쓴다) ─────────────

export interface Target { id: string; kind: IndicatorMeta['kind'] | 'ai'; params: IndicatorParam[]; thresholds: Thresholds; severity: Severity; direction: 'high' | 'low'; unit: string }
export interface SettingPatch { enabled?: boolean; params?: Record<string, number | string[]>; thresholds?: Partial<Thresholds>; severity?: number; reset?: boolean }

const targetOf = (m: IndicatorMeta): Target => ({ id: m.id, kind: m.kind, params: m.params, thresholds: m.thresholds, severity: m.severity, direction: m.direction, unit: m.unit });

/** 이 법인에 직접 저장한 값이 없다면 쓰일 값 */
export function inheritedSetting(cfg: DetectConfig, tree: EntityNode[], t: Target, entity: string): IndicatorSetting {
  if (entity === '*') return { enabled: true, params: defaults(t.params), thresholds: t.thresholds, severity: t.severity };
  const { enabled, params, thresholds, severity } = cfg.get(t.id, tree.find((e) => e.entity_code === entity)?.path.at(-2) ?? '*');
  return { enabled, params, thresholds, severity };
}

/** 정해진 상한이 없는 기준도 터무니없는 값은 막는다 */
const CEILING = { int: 1_000_000, pct: 1000, krw: 1e15, list: 0 } as const;

function checkParam(p: IndicatorParam, v: number | string[]): number | string[] {
  if (p.type === 'list') {
    if (!Array.isArray(v)) throw badRequest(`${josa(p.label, '은', '는')} 목록으로 보내 주세요.`);
    const list = [...new Set(v.map((x) => x.trim()).filter(Boolean))];
    // 빼는 목록은 비워도 되지만, 찾는 목록이 비면 지표가 아무것도 찾지 못한다
    if (!list.length && p.key !== 'exempt') throw badRequest(`${josa(p.label, '을', '를')} 하나 이상 적어 주세요. 이 지표를 쓰지 않으려면 끄면 됩니다.`);
    if (list.length > 30) throw badRequest(`${josa(p.label, '은', '는')} 30개까지 적을 수 있습니다.`);
    if (list.some((x) => x.length > 40)) throw badRequest(`${p.label}의 말 하나는 40자 안으로 적어 주세요.`);
    return list;
  }
  const [lo, hi] = [p.min ?? 0, p.max ?? CEILING[p.type]];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi || (p.type !== 'pct' && !Number.isInteger(v))) {
    const at = (n: number): string => (p.type === 'krw' ? won(n) : `${int(n)}${p.unit ?? ''}`);
    throw badRequest(`${josa(p.label, '은', '는')} ${at(lo)}부터 ${at(hi)} 사이의 ${p.type === 'pct' ? '숫자' : '정수'}로 적어 주세요.`);
  }
  return v;
}

function checkSetting(t: Target, next: IndicatorSetting, patch: SettingPatch): void {
  for (const [k, v] of Object.entries(patch.params ?? {})) {
    const p = t.params.find((x) => x.key === k);
    if (!p) throw badRequest(`${josa(`'${k}'`, '은', '는')} 이 지표에 없는 기준입니다.`);
    next.params[k] = checkParam(p, v);
  }
  if (t.params.some((p) => p.key === 'night_from') && next.params.night_from === next.params.night_to) throw badRequest('심야 시작과 끝이 같으면 심야 시간이 없어집니다. 서로 다른 시각을 적어 주세요.');
  if (patch.severity !== undefined && t.kind !== 'exception') throw badRequest(t.kind === 'metric' ? '비율로 재는 지표의 심각도는 주의, 경고, 위험 단계에서 저절로 정해집니다. 단계 기준을 바꿔 주세요.' : 'AI 탐지기의 심각도는 점수에서 저절로 정해집니다.');
  if (patch.thresholds) {
    if (t.kind === 'ai') throw badRequest('AI 탐지기는 알림 기준 점수로 조절합니다.');
    const { warn, alert, critical } = next.thresholds;
    const all = [warn, alert, critical];
    if (t.kind === 'exception' && all.some((x) => !Number.isInteger(x) || x < 1)) throw badRequest('단계 기준은 한 달에 몇 건부터인지를 1 이상의 정수로 적어 주세요.');
    if (all.some((x) => !Number.isFinite(x) || x > 1e6 || x < 0 || (x === 0 && t.direction === 'high'))) throw badRequest('단계 기준은 0보다 큰 숫자로 적어 주세요.');
    if (t.direction === 'high' && !(warn <= alert && alert <= critical)) throw badRequest('값이 클수록 위험한 지표입니다. 주의, 경고, 위험 순서로 기준이 커지게 적어 주세요.');
    if (t.direction === 'low' && !(warn >= alert && alert >= critical)) throw badRequest('값이 작을수록 위험한 지표입니다. 주의, 경고, 위험 순서로 기준이 작아지게 적어 주세요.');
  }
}

const same = (a: unknown, b: unknown): boolean => json(a) === json(b);
const sameLimits = (a: Thresholds, b: Thresholds): boolean => a.warn === b.warn && a.alert === b.alert && a.critical === b.critical;

/**
 * 설정을 저장하고 무엇이 바뀌었는지 문장으로 돌려준다. 보내지 않은 항목은 그대로 둔다.
 * 물려받는 값과 같은 항목은 저장하지 않는다. 그래야 나중에 그룹 공통 기준을 바꿀 때 함께 따라간다.
 */
export function saveSetting(ctx: Pick<AppContext, 'sys' | 'now'>, tree: EntityNode[], t: Target, entity: string, patch: SettingPatch, userId: string): string[] {
  const cfg = new DetectConfig(ctx.sys, tree);
  const now = cfg.get(t.id, entity);
  const base = inheritedSetting(cfg, tree, t, entity);
  const next: IndicatorSetting = patch.reset ? base
    : { enabled: patch.enabled ?? now.enabled, params: { ...now.params }, thresholds: { ...now.thresholds, ...patch.thresholds }, severity: (patch.severity ?? now.severity) as Severity };
  if (!patch.reset) checkSetting(t, next, patch);

  const params = Object.fromEntries(t.params.filter((p) => !same(next.params[p.key], base.params[p.key])).map((p) => [p.key, next.params[p.key]]));
  const row = {
    enabled: next.enabled === base.enabled ? null : Number(next.enabled), params: Object.keys(params).length ? json(params) : null,
    // 셋을 함께 저장한다. 하나만 두면 상위 값이 바뀔 때 순서가 뒤집힐 수 있다
    thresholds: sameLimits(next.thresholds, base.thresholds) ? null : json(next.thresholds), severity: next.severity === base.severity ? null : next.severity,
  };
  const changes = describeChanges(t, now, next);
  if (Object.values(row).every((v) => v === null)) ctx.sys.run('DELETE FROM indicator_config WHERE indicator_id = :id AND entity_code = :entity', { id: t.id, entity });
  else if (changes.length) {
    ctx.sys.run(`INSERT INTO indicator_config (indicator_id, entity_code, enabled, params, thresholds, severity, updated_by, updated_at) VALUES (:id, :entity, :enabled, :params, :thresholds, :severity, :by, :at)
      ON CONFLICT (indicator_id, entity_code) DO UPDATE SET enabled = excluded.enabled, params = excluded.params, thresholds = excluded.thresholds, severity = excluded.severity, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    { id: t.id, entity, ...row, by: userId, at: ctx.now() });
  }
  return changes;
}

function describeChanges(t: Target, a: IndicatorSetting, b: IndicatorSetting): string[] {
  const out: string[] = [];
  const move = (label: string, x: string, y: string) => { if (x !== y) out.push(`${label}: ${x}에서 ${josa(y, '으로', '로')}`); };
  move('사용 여부', a.enabled ? '켜짐' : '꺼짐', b.enabled ? '켜짐' : '꺼짐');
  for (const p of t.params) if (!same(a.params[p.key], b.params[p.key])) move(p.label, paramText(p, a.params[p.key], true) || '없음', paramText(p, b.params[p.key], true) || '없음');
  const limits = (x: Thresholds): string => `주의 ${dec(x.warn, 2)}${t.unit}, 경고 ${dec(x.alert, 2)}${t.unit}, 위험 ${dec(x.critical, 2)}${t.unit}`;
  if (t.kind !== 'ai') move('단계 기준', limits(a.thresholds), limits(b.thresholds));
  if (t.kind === 'exception') move('심각도', SEVERITY_LABEL[a.severity], SEVERITY_LABEL[b.severity]);
  return out;
}

export const saveIndicator = (ctx: AppContext, tree: EntityNode[], user: User, id: string, entity: string, patch: SettingPatch): { name: string; changes: string[] } => {
  const { meta } = findMeta(ctx, tree, user, id);
  return { name: meta.name, changes: saveSetting(ctx, tree, targetOf(meta), entity, patch, user.id) };
};

// ───────────── 미리 계산 ─────────────

interface Hit { entity_code: string; event_date: string; title: string; amount: number | null; level: Level; value: number }

const UNDO = new Error('되돌리기');
/** 저장한 것처럼 바꿔 보고 결과만 가져온 뒤 되돌린다. 저장할 때와 같은 검사와 같은 물려받기를 거친다 */
export function trial<T>(db: Db, fn: () => T): T {
  let out: T | undefined;
  try { db.tx(() => { out = fn(); throw UNDO; }); } catch (e) { if (e !== UNDO) throw e; }
  return out as T;
}

/**
 * 규칙을 한 번에 끝까지 돌린다. 브라우저 데모에서는 같은 연결에서 탐지가 쉬엄쉬엄 돌고 있을 수 있어,
 * 도중에 양보하지 않고 임시 표의 법인 목록도 원래대로 돌려놓는다.
 */
function isolated<T>(db: Db, today: string, fn: () => T): T {
  prepareTemp(db, today);
  const before = db.all<{ entity_code: string }>('SELECT entity_code FROM run_scope');
  try { return fn(); } finally {
    db.exec('DELETE FROM run_scope');
    db.insertMany('run_scope', ['entity_code'], before.map((r) => [r.entity_code]));
  }
}

/** 이 설정으로 탐지하면 알림이 될 건. 거르는 순서와 기간은 엔진과 같다 */
function hitsOf(ctx: AppContext, meta: IndicatorMeta, cfg: DetectConfig, codes: string[], rowsOf: (codes: string[], p: ParamValues, gaps: Gap[]) => RuleRow[]): Map<string, Hit> {
  const today = ctx.today();
  const from = addDays(today, -getSetting(ctx.sys, 'alertWindowDays', 90));
  const oldest = monthStart(addMonths(monthOf(today), 1 - MONTHS));
  const state = isState(meta.id);
  const rule = RULE.get(meta.id);
  const { fit } = sourcesIn(ctx);
  const groups = new Map<string, string[]>();
  for (const c of codes) if (cfg.active(meta.id, c) && fit(meta, c).runs) { const k = json(cfg.get(meta.id, c).params); groups.set(k, [...(groups.get(k) ?? []), c]); }
  const out = new Map<string, Hit>();
  for (const [k, list] of groups) {
    const params = JSON.parse(k) as ParamValues;
    const found = rowsOf(list, params, list.flatMap((c) => fit(meta, c).gaps)).filter((row) => list.includes(row.entity_code));
    if (rule?.kind === 'metric') {
      for (const { row, value, level, latest } of metricValues(rule, found.map((row) => ({ row })), (e, v) => levelOf(v, cfg.get(meta.id, e).thresholds, meta.direction), endedMonth(today))) {
        if (latest) out.set(row.entity_code, { entity_code: row.entity_code, event_date: monthEnd(row.month), title: '', amount: null, value, level });
      }
      continue;
    }
    for (const row of found) {
      const date = String(row.event_date ?? '').slice(0, 10);
      if (date > today || (!state && (date < from || date < oldest))) continue;
      const key = `${row.entity_code}|${row.ref_type}|${row.ref_id}`;
      if (out.has(key)) continue;
      const hit = rule ? rule.hit(row, params) : { title: row.__party ? `${meta.name}: ${row.__party}` : meta.name, amount: row.__amount as number | null };
      out.set(key, { entity_code: row.entity_code, event_date: date, title: hit.title, amount: hit.amount ?? null, value: 1, level: 0 });
    }
  }
  return out;
}

export async function previewIndicator(ctx: AppContext, tree: EntityNode[], user: User, id: string, entity: string, patch: SettingPatch): Promise<IndicatorPreview> {
  const { meta, custom } = findMeta(ctx, tree, user, id);
  // 하위 법인도 이 값을 물려받으므로 함께 계산한다
  const codes = operating(tree, entity === '*' ? tree.map((e) => e.entity_code) : descendants(tree, entity));
  const now = new DetectConfig(ctx.sys, tree);
  const next = trial(ctx.sys, () => { saveSetting(ctx, tree, targetOf(meta), entity, patch, user.id); return new DetectConfig(ctx.sys, tree); });
  const reach = codes.filter((c) => now.active(id, c) || next.active(id, c));

  let before: Map<string, Hit>; let after: Map<string, Hit>;
  if (custom) {
    const rows = reach.length ? (await tryCustom(ctx, custom.sql, reach)).rows : [];
    [before, after] = [now, next].map((cfg) => hitsOf(ctx, meta, cfg, codes, (list) => rows.filter((r) => list.includes(r.entity_code))));
  } else {
    const rule = RULE.get(id);
    if (!rule) throw notFound('찾는 지표가 없습니다.');
    const memo = new Map<string, RuleRow[]>();
    const rowsOf = (list: string[], params: ParamValues, gaps: Gap[]): RuleRow[] => {
      const k = json([list, params]);
      const hit = memo.get(k) ?? runRule(ctx.mart, rule, list, params, ctx.today(), gaps);
      memo.set(k, hit);
      return hit;
    };
    [before, after] = isolated(ctx.mart, ctx.today(), () => [now, next].map((cfg) => hitsOf(ctx, meta, cfg, codes, rowsOf)));
  }

  const name = new Map(tree.map((e) => [e.entity_code, e.short_name]));
  const line = (h: Hit, title: string, fresh: boolean, gone = false) => ({ entity_code: h.entity_code, short_name: name.get(h.entity_code) ?? h.entity_code, event_date: h.event_date, title, amount_krw: h.amount, fresh, gone });
  if (meta.kind === 'metric') return metricPreview(meta, before, after, reach, line);

  const total = (m: Map<string, Hit>) => ({ count: m.size, amount: [...m.values()].reduce((s, h) => s + Math.abs(h.amount ?? 0), 0) });
  const latest = (m: Map<string, Hit>, keep: (k: string) => boolean): Hit[] => [...m].filter(([k]) => keep(k)).sort(([a, x], [b, y]) => y.event_date.localeCompare(x.event_date) || a.localeCompare(b)).map(([, h]) => h);
  const [added, removed, kept] = [latest(after, (k) => !before.has(k)), latest(before, (k) => !after.has(k)), latest(after, (k) => before.has(k))];
  const sample = [...added.map((h) => line(h, h.title, true)), ...removed.map((h) => line(h, h.title, false, true)), ...kept.map((h) => line(h, h.title, false))].slice(0, 8);
  const limitsOnly = !patch.params && patch.enabled === undefined && patch.thresholds !== undefined;
  return {
    before: total(before), after: total(after), sample, added: added.length, removed: removed.length,
    note: !reach.length ? OFF_NOTE : limitsOnly ? '단계 기준을 바꾸면 월별 단계만 달라지고 잡히는 건수는 그대로입니다.' : '이미 처리를 끝낸 건도 함께 센 숫자입니다. 저장한 뒤 점검을 실행하면 새로 잡히는 건만 알림으로 만들어집니다.',
  };
}
export const OFF_NOTE = '이 범위에는 지표가 켜진 법인이 없습니다. 리스크 Pool에 연결된 리스크를 담았는지, 지표를 꺼 두지 않았는지 확인해 주세요.';

/** 비율형은 마지막으로 끝난 달이 주의 이상인 법인을 센다 */
function metricPreview(meta: IndicatorMeta, before: Map<string, Hit>, after: Map<string, Hit>, reach: string[], line: (h: Hit, title: string, fresh: boolean) => IndicatorPreview['sample'][number]): IndicatorPreview {
  const level = (m: Map<string, Hit>, c: string): Level => m.get(c)?.level ?? 0;
  const count = (m: Map<string, Hit>) => ({ count: [...m.values()].filter((h) => h.level > 0).length, amount: 0 });
  const moved = reach.filter((c) => level(before, c) !== level(after, c));
  const sample = reach.filter((c) => moved.includes(c) || level(after, c) > 0).map((c) => {
    const h = (after.get(c) ?? before.get(c)) as Hit;
    const [a, b] = [level(before, c), level(after, c)];
    const title = a === b ? `${meta.name} ${kriText(meta, h.value)}, ${LEVEL_LABEL[b]} 단계 그대로입니다` : `${meta.name} ${kriText(meta, h.value)}, ${LEVEL_LABEL[a]}에서 ${josa(LEVEL_LABEL[b], '으로', '로')} 바뀝니다`;
    return { ...line(h, title, a === 0 && b > 0), order: Math.abs(b - a) * 10 + b };
  }).sort((x, y) => Number(y.fresh) - Number(x.fresh) || y.order - x.order).slice(0, 8).map(({ order: _, ...x }) => x);
  return {
    before: count(before), after: count(after), sample, added: reach.filter((c) => !level(before, c) && level(after, c)).length, removed: reach.filter((c) => level(before, c) && !level(after, c)).length, changed: moved.length,
    note: reach.length ? '마지막으로 끝난 달의 값으로 계산했습니다. 건수는 주의 이상인 법인 수입니다.' : OFF_NOTE,
  };
}

// ───────────── 질문에서 만든 지표 ─────────────

/** 원장 번호와 날짜로 쓸 열을 엔진과 같은 순서로 고른다 */
function pickColumns(columns: string[], tables: string[]): { table: TableDef; key: string; date: string | undefined; money: string | undefined } | null {
  const hit = TABLES.filter((t) => !t.hidden && t.group !== 'RESULT').map((t) => ({ table: t, key: t.key[t.key.length - 1] })).find((x) => x.key !== 'entity_code' && columns.includes(x.key) && tables.includes(x.table.name));
  if (!hit) return null;
  return { ...hit, date: dateColumn(columns), money: columns.find((c) => describeColumn(c).format === 'krw') };
}
const dateColumn = (columns: string[]): string | undefined => columns.find((c) => ['date', 'datetime'].includes(describeColumn(c).format));

/** 조회를 실제로 돌려 보고 지표로 쓸 수 있는지 본다. 모자란 것이 있으면 어떻게 고칠지 알려 준다 */
async function tryCustom(ctx: AppContext, sql: string, codes: string[]): Promise<{ sql: string; rows: RuleRow[] }> {
  let guarded; let result;
  try {
    guarded = guardSql(sql, { codes, pii: false });
    result = await ctx.query(sql, { codes, pii: false, maxRows: CUSTOM_MAX });
  } catch (e) { throw badRequest(e instanceof GuardError ? e.message : explainSqlError(e)); }
  const { columns, rows } = result;
  const main = guarded.tables.map((n) => TABLE[n]).filter((t) => t.group !== 'RESULT').sort((a, b) => Number(a.group === 'MASTER') - Number(b.group === 'MASTER'))[0];
  if (!main) throw badRequest('지표는 지급이나 발주 같은 원장 자료에서 만듭니다. 알림이나 위험도처럼 이미 계산한 결과만 조회하면 새 지표로 쓸 수 없습니다.');
  const mainKey = main.key[main.key.length - 1];

  const fixes: string[] = [];
  const picked = pickColumns(columns, guarded.tables);
  if (!columns.includes('entity_code')) fixes.push('어느 법인의 건인지 알 수 있게 entity_code 열을 더해 주세요.');
  if (!picked) fixes.push(`어느 거래인지 가리킬 수 있게 번호 열을 이름을 바꾸지 말고 더해 주세요. ${main.label} 자료라면 ${mainKey} 열입니다.`);
  if (!dateColumn(columns)) fixes.push(`언제 일어난 일인지 알 수 있게 날짜 열을 이름을 바꾸지 말고 더해 주세요.${main.dateColumn && describeColumn(main.dateColumn).format !== 'month' ? ` ${main.label} 자료라면 ${main.dateColumn} 열입니다.` : ''}`);
  if (fixes.length || !picked) throw badRequest(`이 조회는 아직 지표로 쓸 수 없습니다. ${fixes.join(' ')} 건수나 합계로 묶은 결과가 아니라 거래 한 건이 한 줄로 나와야 합니다.`);
  if (result.truncated) throw badRequest(`조건에 맞는 건이 ${CUSTOM_MAX}건을 넘습니다. 금액이나 기간 조건을 더해 꼭 확인할 건만 남겨 주세요.`);

  const party = columns.find((c) => /_name$|이름|거래처|직원|가맹점/.test(c));
  const out = rows.map((r): RuleRow => {
    const o: RuleRow = Object.fromEntries(columns.map((c, i) => [c, r[i]]));
    return { ...o, ref_type: picked.table.name, ref_id: String(o[picked.key]), event_date: String(o[picked.date as string] ?? '').slice(0, 10), __amount: picked.money && o[picked.money] != null ? Number(o[picked.money]) : null, __party: party ? o[party] : null };
  });
  if (out.some((r) => !codes.includes(r.entity_code))) throw badRequest('entity_code 열에 법인코드가 아닌 값이 있습니다. 원장의 entity_code를 그대로 넣어 주세요.');
  if (out.some((r) => !/^\d{4}-\d{2}-\d{2}$/.test(String(r.event_date)))) throw badRequest(`${picked.date} 열이 비어 있거나 날짜가 아닌 줄이 있습니다. ${picked.date} IS NOT NULL 조건을 더해 주세요.`);
  const refs = new Set(out.map((r) => `${r.entity_code}|${r.ref_id}`));
  if (refs.size < out.length) {
    throw badRequest(picked.key === mainKey
      ? `같은 ${mainKey}가 여러 줄에 나와 한 건으로 합쳐집니다. 한 건이 한 줄만 나오게 JOIN 조건을 확인해 주세요.`
      : `${picked.table.label} 번호인 ${picked.key} 열이 있으면 ${picked.table.label}마다 알림이 하나로 합쳐집니다. ${main.label}마다 알림을 받으려면 ${josa(`${picked.key} 열`, '을', '를')} ${columns.includes(mainKey) ? '빼' : `빼고 ${mainKey} 열을 넣어`} 주세요.`);
  }
  return { sql: guarded.display, rows: out };
}

export interface NewIndicator { name: string; process: ProcessCode; severity: Severity; sql: string; logic: string; entities: string[]; question?: string | null }

const plain = (s: string): string => s.normalize('NFC').replace(/\s+/g, '').toLowerCase();
function assertNewName(ctx: AppContext, tree: EntityNode[], user: User, name: string): void {
  if ([...INDICATORS, ...DETECTORS, ...visibleCustoms(ctx, tree, user)].some((x) => plain(x.name) === plain(name))) throw conflict(`${josa(`'${name}'`, '이라는', '라는')} 지표가 이미 있습니다. 다른 이름을 적어 주세요.`);
}

/** 시험 삼아 돌려 본 뒤 저장한다. entities는 부르는 쪽에서 볼 수 있는 법인인지 확인한 값이다 */
export async function createIndicator(ctx: AppContext, tree: EntityNode[], user: User, b: NewIndicator): Promise<{ id: string; matched: number }> {
  assertNewName(ctx, tree, user, b.name);
  const codes = operating(tree, b.entities.includes('*') ? tree.map((e) => e.entity_code) : b.entities);
  if (!codes.length) throw badRequest(tree.some((e) => e.status === '운영') ? '운영 중인 법인을 하나 이상 골라 주세요.' : "운영 중인 법인이 없습니다. 법인 관리에서 법인을 눌러 '운영 시작'을 먼저 눌러 주세요.");
  const { sql, rows } = await tryCustom(ctx, b.sql, codes);
  assertNewName(ctx, tree, user, b.name); // 조회를 돌리는 사이에 같은 이름이 생겼을 수 있다
  // 지운 지표의 번호를 다시 쓰면 예전 알림과 섞이므로 알림에 남은 번호까지 본다
  const used = [...ctx.sys.all<{ id: string }>('SELECT id FROM custom_indicators'), ...ctx.mart.all<{ id: string }>("SELECT DISTINCT indicator_id AS id FROM risk_alerts WHERE indicator_id LIKE 'USR-%'")].map((r) => Number(r.id.slice(4)) || 0);
  const id = `USR-${String(Math.max(0, ...used) + 1).padStart(2, '0')}`;
  ctx.sys.run(`INSERT INTO custom_indicators (id, name, process, logic, why, sql, severity, entities, question, created_by, created_at) VALUES (:id, :name, :process, :logic, :why, :sql, :severity, :entities, :question, :by, :at)`, {
    id, name: b.name, process: b.process, logic: b.logic, why: b.question ? `질문하기에서 ${josa(`"${b.question}"`, '이라고', '라고')} 물은 결과로 만든 지표입니다.` : '직접 만든 지표입니다.', sql, severity: b.severity, entities: json([...new Set(b.entities)]), question: b.question ?? null, by: user.id, at: ctx.now(),
  });
  const cfg = new DetectConfig(ctx.sys, tree);
  return { id, matched: hitsOf(ctx, customMeta({ ...b, id, why: '', sql, question: null, created_by: user.id, created_at: null }), cfg, codes, (list) => rows.filter((r) => list.includes(r.entity_code))).size };
}

/** 직접 만든 지표를 지운다. 아직 아무도 보지 않은 알림은 닫고, 처리 중인 알림은 맡은 사람이 끝내도록 남긴다 */
export function removeIndicator(ctx: AppContext, tree: EntityNode[], user: User, id: string): { name: string; closed: number; kept: number } {
  if (Object.hasOwn(INDICATOR, id)) throw badRequest("기본 지표는 지울 수 없습니다. 쓰지 않으려면 '기준 바꾸기'에서 꺼 주세요.");
  const { meta } = findMeta(ctx, tree, user, id);
  const out = ctx.mart.tx(() => {
    const open = ctx.mart.all<{ alert_id: string; entity_code: string; status: string }>("SELECT alert_id, entity_code, status FROM risk_alerts WHERE indicator_id = :id AND status <> '종결'", { id });
    const fresh = open.filter((a) => a.status === '신규');
    for (const a of fresh) {
      ctx.mart.run("UPDATE risk_alerts SET status = '종결', verdict = '조건해소', closed_at = :now, updated_at = :now WHERE alert_id = :alert", { now: ctx.now(), alert: a.alert_id });
      addEvent(ctx, a, user.name, '상태변경', '지표를 지워 알림을 닫았습니다.', { from: '신규', to: '종결', verdict: '조건해소' });
    }
    ctx.mart.run('DELETE FROM kri_values WHERE indicator_id = :id', { id });
    if (fresh.length) refreshScores(ctx.mart, ctx.today(), [...new Set(fresh.map((a) => a.entity_code))]);
    return { closed: fresh.length, kept: open.length - fresh.length };
  });
  ctx.sys.tx(() => {
    ctx.sys.run('DELETE FROM custom_indicators WHERE id = :id', { id });
    ctx.sys.run('DELETE FROM indicator_config WHERE indicator_id = :id', { id });
  });
  return { name: meta.name, ...out };
}

/** 지울 수 있는 사람인지. 보이지 않는 지표는 없는 것처럼 답한다 */
export function canRemove(ctx: AppContext, tree: EntityNode[], user: User, id: string): boolean {
  const { custom } = findMeta(ctx, tree, user, id);
  return !custom || user.role === 'admin' || custom.created_by === user.id;
}
