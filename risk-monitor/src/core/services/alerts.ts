// 리스크 알림 보기: 목록, 묶음별 건수, 상세. 처리는 alerts-act.ts, 글로 풀어 주는 설명은 explain.ts에 있다.
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../context.ts';
import type { AlertDetail, AlertEvent, AlertFacets, AlertItem, AlertList, EntityNode, Ref } from '../api/contract.ts';
import type { Evidence, Fact, LibraryRisk, User } from '../types.ts';
import { ALERT_STATUSES } from '../types.ts';
import type { Params } from '../db/types.ts';
import { can } from '../auth/permissions.ts';
import { allowedCodes } from '../scope.ts';
import { DETECTOR, INDICATOR } from '../detect/catalog.ts';
import { DetectConfig, fillLogic, paramText } from '../detect/config.ts';
import { dealSql } from '../detect/deal.ts';
import type { ParamValues } from '../detect/rules/types.ts';
import { maskPii } from '../db/functions.ts';
import { dec } from '../format.ts';
import { addDays } from '../time.ts';
import { allRisks, risksByIndicator } from '../library/index.ts';
import { alertItems, alertTotals } from './alert-items.ts';
import type { AlertOrder } from './alert-items.ts';
import { checklistFor } from './checklists.ts';
import { NEXT } from './flow.ts';
import { usersFor } from './notify.ts';
import { seesPii } from './pii.ts';
import { userNames } from './users.ts';
import { recordsOf } from './records.ts';

export const GONE = '찾는 알림이 없습니다.';

// ───────────── 목록 ─────────────

interface AlertFilter {
  process?: string[]; severity?: number[]; source?: string[]; status?: string[]; indicator?: string[]; entity?: string[];
  q?: string; from?: string; to?: string;
  /** me, none, 사용자 번호 */
  assignee?: string;
  party?: string;
  /** 이 번호들만 */
  ids?: string[];
  /** 이 알림의 '함께 볼 알림'. 보고 있는 범위와 상관없이 그 알림의 법인에서 찾는다 */
  related?: string;
}

/** 화면이 건수를 보여 주는 묶음과 그 열 */
const DIMS = { status: 'status', severity: 'severity', source: 'source', process: 'process', entity: 'entity_code', indicator: 'indicator_id' } as const;
type Dim = keyof typeof DIMS;
const dims = Object.keys(DIMS) as Dim[];
type Group = Record<(typeof DIMS)[Dim], string | number> & { name: string; n: number };

const like = (s: string): string => `%${s.replace(/[\\%_]/g, '\\$&')}%`;
const SEARCHED = "a.title || char(10) || a.summary || char(10) || coalesce(a.party, '') || char(10) || a.alert_id || char(10) || a.ref_id || char(10) || a.indicator_name || char(10) || a.indicator_id";

/** 묶음이 아닌 조건. 띄어 쓴 말은 모두 들어 있어야 한다. 담당자 조건은 담당자별로 셀 때 빼야 해 따로 더한다 */
function common(f: AlertFilter): { where: string[]; params: Params } {
  const where: string[] = [];
  const params: Params = {};
  const add = (sql: string, name?: string, value?: string) => { where.push(sql); if (name) params[name] = value; };
  for (const [i, word] of (f.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8).entries()) add(`(${SEARCHED}) LIKE :q${i} ESCAPE '\\'`, `q${i}`, like(word));
  if (f.from) add('a.event_date >= :from', 'from', f.from);
  if (f.to) add('a.event_date <= :to', 'to', f.to);
  if (f.party) add('a.party = :party', 'party', f.party);
  if (f.ids?.length) add('a.alert_id IN (SELECT value FROM json_each(:ids))', 'ids', JSON.stringify(f.ids.slice(0, 200)));
  return { where, params };
}

export function listAlerts(ctx: AppContext, tree: EntityNode[], user: User, codes: string[], f: AlertFilter, page: number, size: number, sort: AlertOrder): AlertList {
  const { where, params } = common(f);
  if (f.related) {
    const r = relatedCond(ctx, tree, user, f.related);
    where.push(r?.all ?? '0');
    if (r) { codes = [r.entity]; Object.assign(params, r.params); }
  }
  const status = f.status?.flatMap((s) => (s === 'open' ? ALERT_STATUSES.filter((x) => x !== '종결') : [s]));
  const picked: Partial<Record<Dim, Set<string>>> = {};
  for (const d of dims) { const v = d === 'status' ? status : f[d]; if (v?.length) picked[d] = new Set(v.map(String)); }
  const chosen = dims.filter((d) => picked[d]).map((d) => `CAST(a.${DIMS[d]} AS TEXT) IN (SELECT value FROM json_each(:${d}))`);
  const picks: Params = Object.fromEntries(dims.filter((d) => picked[d]).map((d) => [d, JSON.stringify([...picked[d]!])]));

  const who = f.assignee === 'none' ? null : f.assignee === 'me' ? user.id : f.assignee || undefined;
  const people = ctx.mart.all<{ id: string | null; n: number; late: number }>(`SELECT a.assignee_id AS id, count(*) AS n, sum(coalesce(a.due_date < :today AND a.status <> '종결', 0)) AS late FROM risk_alerts a
    WHERE a.entity_code IN (SELECT value FROM json_each(:codes))${[...where, ...chosen].map((w) => ` AND ${w}`).join('')} GROUP BY 1 ORDER BY n DESC, id`, { ...params, ...picks, codes: JSON.stringify(codes), today: ctx.today() });
  if (who === null) where.push('a.assignee_id IS NULL');
  else if (who !== undefined) { where.push('a.assignee_id = :assignee'); params.assignee = who; }

  // 묶음마다 자기 조건만 빼고 세야 하므로, 공통 조건으로 한 번만 읽어 여섯 갈래로 나눠 센다
  const groups = ctx.mart.all<Group>(`SELECT ${Object.values(DIMS).join(', ')}, max(indicator_name) AS name, count(*) AS n FROM risk_alerts a
    WHERE a.entity_code IN (SELECT value FROM json_each(:codes))${where.map((w) => ` AND ${w}`).join('')} GROUP BY 1, 2, 3, 4, 5, 6`, { ...params, codes: JSON.stringify(codes) });
  const counts = Object.fromEntries(dims.map((d) => [d, new Map<string, number>()])) as Record<Dim, Map<string, number>>;
  const names = new Map<string, string>();
  for (const g of groups) {
    names.set(String(g.indicator_id), g.name);
    const missed = dims.filter((d) => picked[d] && !picked[d]?.has(String(g[DIMS[d]])));
    for (const d of dims) if (missed.every((x) => x === d)) counts[d].set(String(g[DIMS[d]]), (counts[d].get(String(g[DIMS[d]])) ?? 0) + g.n);
  }
  const most = (d: Dim): [string, number][] => [...counts[d]].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const short = new Map(tree.map((e) => [e.entity_code, e.short_name]));
  const users = userNames(ctx.sys);
  const facets: AlertFacets = {
    status: Object.fromEntries(counts.status), severity: Object.fromEntries(counts.severity), source: Object.fromEntries(counts.source), process: Object.fromEntries(counts.process),
    entity: most('entity').map(([entity_code, count]) => ({ entity_code, short_name: short.get(entity_code) ?? entity_code, count })),
    indicator: most('indicator').map(([id, count]) => ({ id, name: names.get(id) ?? id, count })),
    assignee: people.map((p) => ({ id: p.id, name: p.id ? users.get(p.id) ?? null : null, count: p.n, late: p.late })),
  };

  const cond = { codes, where: [...where, ...chosen].join(' AND ') || undefined, params: { ...params, ...picks } };
  const { total, amount } = alertTotals(ctx, cond);
  return { rows: total > (page - 1) * size ? alertItems(ctx, { ...cond, order: sort, limit: size, offset: (page - 1) * size }) : [], total, page, size, facets, amount, late: people.reduce((n, p) => n + (who === undefined || p.id === who ? p.late : 0), 0) };
}

// ───────────── 상세 ─────────────

/** 볼 수 있는 법인의 알림 하나. 없는 알림과 볼 수 없는 알림은 같은 말로 답한다 */
export function findAlert(ctx: AppContext, tree: EntityNode[], user: User, id: string): AlertItem {
  const a = lookUp(ctx, tree, user, id);
  if (!a) throw notFound(GONE);
  return a;
}
const lookUp = (ctx: AppContext, tree: EntityNode[], user: User, id: string): AlertItem | undefined => alertItems(ctx, { codes: allowedCodes(tree, user), where: 'a.alert_id = :id', params: { id }, limit: 1 })[0];

const PII_LABEL = /계좌|전화|이메일|IP 주소/;
/** 증거에 계좌나 연락처가 그대로 적혀 있으면 가린다. 탐지 규칙은 이미 가려서 남기지만 증빙 대사와 직접 만든 지표는 그렇지 않을 수 있다 */
function maskFact(f: Fact): Fact {
  const v = f.value;
  const open = typeof v === 'string' && (!f.format || f.format === 'text') && PII_LABEL.test(f.label) && !v.includes('*') && (/@|(\d.*){6}/.test(v) || /IP 주소/.test(f.label));
  return open ? { ...f, value: maskPii(v) } : f;
}

export function readEvidence(raw: string | null | undefined): Evidence {
  try {
    const e = JSON.parse(raw ?? '') as Evidence;
    return { ...e, facts: Array.isArray(e.facts) ? e.facts : [] };
  } catch { return { facts: [] }; }
}
const evidenceOf = (ctx: AppContext, id: string): Evidence => readEvidence(ctx.mart.get<{ evidence: string }>('SELECT evidence FROM risk_alerts WHERE alert_id = :id', { id })?.evidence);

interface Basis { logic: string; why: string; params: { label: string; value: string }[]; values: ParamValues }

/** 무엇을 기준으로 찾았는지. 그 법인에 적용된 기준값을 채운다 */
function basisOf(a: AlertItem, cfg: DetectConfig): Basis {
  const { params: values, thresholds } = cfg.get(a.indicator_id, a.entity_code);
  const meta = INDICATOR[a.indicator_id];
  const def = meta ?? DETECTOR[a.indicator_id];
  if (def) {
    const params = def.params.map((p) => ({ label: p.label, value: paramText(p, values[p.key], true) || '없음' }));
    if (meta?.kind === 'metric') {
      const end = meta.direction === 'high' ? '이상' : '이하';
      for (const [label, v] of [['주의', thresholds.warn], ['경고', thresholds.alert], ['위험', thresholds.critical]] as const) params.push({ label: `${label} 단계`, value: `${dec(v, 2)}${meta.unit} ${end}` });
    }
    return { logic: fillLogic(def.logic, def.params, values), why: def.why, params, values };
  }
  if (a.source === 'DOC') return { logic: '올린 문서에서 읽은 값과 원장에 적힌 값이 서로 다른 건', why: '서류와 장부가 다르면 잘못된 금액을 지급하거나 세금을 잘못 신고할 수 있습니다.', params: [], values };
  if (a.source === 'MANUAL') return { logic: '담당자가 살펴볼 필요가 있다고 보고 직접 등록한 건', why: '지표가 찾지 못하는 일은 사람이 알게 된 사실에서 드러나는 경우가 많습니다.', params: [], values };
  const custom = cfg.customs.find((c) => c.id === a.indicator_id);
  return {
    logic: custom?.logic || (custom ? `직접 만든 지표 '${custom.name}'의 조건에 맞는 건` : `지금은 지운 지표 '${a.indicator_name}'의 조건에 맞았던 건`),
    why: custom?.why || '정해 둔 지표로는 볼 수 없는 거래를 확인하려고 직접 만든 지표입니다.', params: [], values,
  };
}

/** 이 지표와 이어진 리스크 가운데 이 법인의 Pool에 담긴 것 */
function poolRisks(ctx: AppContext, a: AlertItem): LibraryRisk[] {
  const linked = risksByIndicator(allRisks(ctx.sys)).get(a.indicator_id) ?? [];
  if (!linked.length) return [];
  const have = new Set(ctx.sys.all<{ id: string }>("SELECT risk_id AS id FROM pool_items WHERE entity_code = :ent AND status = '적용' AND risk_id IN (SELECT value FROM json_each(:ids))", { ent: a.entity_code, ids: JSON.stringify(linked.map((r) => r.id)) }).map((r) => r.id));
  return linked.filter((r) => have.has(r.id));
}
function controlsOf(risks: LibraryRisk[]): AlertDetail['controls'] {
  const out = new Map<string, AlertDetail['controls'][number]>();
  // 리스크마다 하나씩 돌아가며 담는다. 첫 리스크의 통제만으로 자리가 차지 않게 하기 위해서다
  for (let i = 0; risks.some((r) => r.controls.length > i); i += 1) for (const r of risks) { const k = r.controls[i]; if (k && !out.has(k.name)) out.set(k.name, { name: k.name, type: k.type, method: k.method }); }
  return [...out.values()].slice(0, 6);
}

/** 한 사람에게 딸린 원장 건. [표, 번호 열] */
const OF_PERSON: [string, string][] = [['card_transactions', 'txn_id'], ['user_accounts', 'account_id'], ['access_logs', 'log_id']];

function personOf(ctx: AppContext, a: AlertItem): string | null {
  if (a.ref_type === 'employees') return a.ref_id;
  if (a.ref_type === 'payroll') return a.ref_id.split('|')[1] ?? null;
  const t = OF_PERSON.find(([table]) => table === a.ref_type);
  return t ? ctx.mart.get<{ e: string | null }>(`SELECT emp_id AS e FROM ${t[0]} WHERE entity_code = :ent AND ${t[1]} = :id`, { ent: a.entity_code, id: a.ref_id })?.e ?? null : null;
}

const RELATED_DAYS = 180;
/** 함께 보일 건수. 같은 거래의 알림이 이보다 많으면 모두 보인다 */
const RELATED_MAX = 6;

/** 함께 볼 알림의 조건. 같은 거래(deal)이거나, 최근에 같은 상대나 같은 직원에게서 나온 것이다. 비율형 지표는 같은 지표의 다른 달이다. 상세의 건수와 '모두 보기'의 목록이 이 조건 하나를 쓴다 */
function together(ctx: AppContext, a: AlertItem, links: { ref_type: string; ref_id: string }[]): { all: string; deal: string; params: Params } {
  const where = ["a.ref_type || '|' || a.ref_id IN (SELECT value FROM json_each(:refs))"];
  const params: Params = { self: a.alert_id, since: addDays(ctx.today(), -RELATED_DAYS), refs: JSON.stringify(links.map((l) => `${l.ref_type}|${l.ref_id}`)) };
  if (a.party) { where.push('a.party = :other'); params.other = a.party; }
  if (a.ref_type === 'kri') { where.push("(a.ref_type = 'kri' AND substr(a.ref_id, 1, length(:kri)) = :kri)"); params.kri = `${a.ref_id.split(':')[0]}:`; }
  const emp = personOf(ctx, a);
  if (emp) {
    params.emp = emp;
    where.push("(a.ref_type = 'employees' AND a.ref_id = :emp)", "(a.ref_type = 'payroll' AND substr(a.ref_id, 9) = :emp)",
      ...OF_PERSON.map(([table, key]) => `(a.ref_type = '${table}' AND EXISTS (SELECT 1 FROM ${table} t WHERE t.entity_code = a.entity_code AND t.${key} = a.ref_id AND t.emp_id = :emp))`));
  }
  const deal = `${dealSql('a')} = (SELECT ${dealSql('s')} FROM risk_alerts s WHERE s.alert_id = :self)`;
  return { all: `a.alert_id <> :self AND (${deal} OR (a.event_date >= :since AND (${where.join(' OR ')})))`, deal, params };
}
function relatedCond(ctx: AppContext, tree: EntityNode[], user: User, id: string): { entity: string; all: string; params: Params } | null {
  const a = lookUp(ctx, tree, user, id);
  if (!a) return null;
  const { params } = new DetectConfig(ctx.sys, tree).get(a.indicator_id, a.entity_code);
  return { entity: a.entity_code, ...together(ctx, a, recordsOf(ctx, { ...a, evidence: evidenceOf(ctx, id) }, { pii: false, codes: allowedCodes(tree, user), params }).links) };
}

/**
 * 같은 거래에서 나온 다른 알림을 먼저 모두 담고, 남는 자리를 같은 상대나 같은 직원에게서 최근에 나온 것으로 채운다.
 * 한데 묶어 앞에서부터 자르면 알림이 많은 사람이나 거래처에서는 정작 같은 거래의 알림이 밀려난다.
 */
function relatedTo(ctx: AppContext, a: AlertItem, links: { ref_type: string; ref_id: string }[]): Pick<AlertDetail, 'related' | 'relatedTotal'> {
  const { all, deal, params } = together(ctx, a, links);
  const pick = (cond: string, limit: number) => alertItems(ctx, { codes: [a.entity_code], where: cond, params, limit });
  const count = (cond: string): number => alertTotals(ctx, { codes: [a.entity_code], where: cond, params }).total;
  const same = pick(`${all} AND ${deal}`, 100);
  const rest = pick(`${all} AND NOT ${deal}`, Math.max(0, RELATED_MAX - same.length));
  return {
    related: [...same.map((x) => ({ ...x, same: true })), ...rest.map((x) => ({ ...x, same: false }))],
    relatedTotal: { all: count(all), open: count(`${all} AND a.status <> '종결'`) },
  };
}

/** pii를 false로 주면 볼 수 있는 사람에게도 가린다. 모델에게 보낼 때 쓴다 */
export function alertDetail(ctx: AppContext, tree: EntityNode[], user: User, id: string, pii = seesPii(ctx, user)): AlertDetail {
  const a = findAlert(ctx, tree, user, id);
  const evidence = evidenceOf(ctx, id);
  if (!pii) evidence.facts = evidence.facts.map(maskFact);
  const { logic, why, params, values } = basisOf(a, new DetectConfig(ctx.sys, tree));
  const { blocks, links } = recordsOf(ctx, { ...a, evidence }, { pii, codes: allowedCodes(tree, user), params: values });
  const risks = poolRisks(ctx, a);
  const timeline = ctx.mart.all<Omit<AlertEvent, 'meta'> & { meta: string | null }>('SELECT event_id, at, actor, kind, note, meta FROM alert_events WHERE alert_id = :id ORDER BY at, event_id', { id })
    .map((e): AlertEvent => ({ ...e, meta: e.meta ? (JSON.parse(e.meta) as Record<string, unknown>) : null }));
  return {
    alert: { ...a, evidence }, logic, why, params, records: blocks, timeline, ...relatedTo(ctx, a, links),
    risks: risks.map((r): Ref => ({ id: r.id, name: r.name })), controls: controlsOf(risks), checklist: checklistFor(a).steps,
    transitions: NEXT[a.status], canAct: can(user.role, 'alert.act'), assignees: usersFor(ctx, a.entity_code).map((u): Ref => ({ id: u.id, name: u.name })),
  };
}

/** 알림 처리에서 함께 쓰는 검사 */
export function checkDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || addDays(value, 0) !== value) throw badRequest(`${label} 2026-01-31처럼 적어 주세요.`);
  return value;
}
