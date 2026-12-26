// 법인카드. 누가 어디에서 얼마를 썼고, 그 가운데 어떤 건에 알림이 있는지.
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../context.ts';
import type { CardBasis, CardPerson, CardSummary, CardTxn, EntityNode, Page } from '../api/contract.ts';
import type { AlertSource, AlertStatus, Severity } from '../types.ts';
import type { Params } from '../db/types.ts';
import { DETECTOR, INDICATOR, INDICATORS } from '../detect/catalog.ts';
import { sourcesIn } from '../detect/ready.ts';
import { OWNER_COLUMN } from '../dict/ddl.ts';
import { cardTail, digitsOf } from '../docs/values.ts';
import { getSetting } from '../sys/schema.ts';
import { addDays, addMonths, hasTime, monthEnd, monthOf, monthStart, monthsBetween, weekday } from '../time.ts';
import { alertItems } from './alert-items.ts';

const MONTHS = 13;
/** 처음 볼 달에는 사용 건수가 그 앞 달의 이만큼은 쌓여 있어야 한다 */
const ENOUGH = 0.25;
const TOP = 10;
/** 이름을 그대로 보이는 업종 수. 나머지는 하나로 묶는다 */
const NAMED = 8;
const OTHER = '그 밖의 업종';
const NO_CATEGORY = '업종 미상';
const NO_MERCHANT = '가맹점 미상';
const PERSON_ROWS = 100;
/** 견줄 동료가 이보다 적으면 찾는 범위를 넓힌다 */
const PEERS = 4;
type PeerBasis = NonNullable<CardPerson['peer']['basis']>;

const CATEGORY = `coalesce(t.merchant_category, '${NO_CATEGORY}')`;
const MERCHANT = `coalesce(t.merchant_name, '${NO_MERCHANT}')`;
const NAME = "coalesce(p.emp_name, '사번 ' || t.emp_id, '사용자 미상')";
const WHO = `LEFT JOIN employees p ON p.entity_code = t.entity_code AND p.emp_id = t.emp_id
  LEFT JOIN departments d ON d.entity_code = p.entity_code AND d.dept_code = p.dept_code`;
/** 오탐으로 닫았거나 조건이 사라져 저절로 닫힌 알림은 '알림 있는 건'으로 보지 않는다 */
const LIVE_ALERT = "a.ref_type = 'card_transactions' AND coalesce(a.verdict, '') NOT IN ('오탐', '조건해소')";

/** 묻는 열을 준 적이 있는 연결의 건. 준 적이 없는 연결(:blind)의 건은 그 값을 알 수 없다 */
const KNOWN = `t.entity_code || '|' || coalesce(t.${OWNER_COLUMN}, '') NOT IN (SELECT value FROM json_each(:blind))`;
/** 정산이 끝나지 않은 건(반려 포함) */
const UNSETTLED = `(t.settlement_status IS NOT '정산완료' AND ${KNOWN})`;
/** 쓴 시각까지 아는 건 */
const TIMED = "substr(t.used_at, 12) > '00:00:00'";
/** 카드 자료의 그 열을 한 번도 준 적이 없는 '법인|연결'. 한 법인의 카드를 두 곳에서 받으면 서로 다를 수 있다 */
function blindTo(ctx: AppContext, codes: string[], column: string): string {
  const { fit } = sourcesIn(ctx);
  return JSON.stringify(codes.flatMap((c) => fit({ tables: ['card_transactions'], needs: [`card_transactions.${column}`] }, c).gaps.map((g) => `${g.entity}|${g.src}`)));
}

/** 고를 수 있는 달. 최근 것부터 */
const monthList = (ctx: AppContext): string[] => { const now = monthOf(ctx.today()); return monthsBetween(addMonths(now, 1 - MONTHS), now).reverse(); };
/**
 * 볼 달. 고르지 않았으면 볼 것이 쌓인 가장 가까운 달이다. 달 초의 이번 달은 거의 비어 있고 카드 자료를 달마다 모아 받는 회사도 있어,
 * 사용 건수가 그 앞 달의 4분의 1이 안 되는 달은 건너뛴다. 법인을 바꿔 보는 사이에 달이 바뀌지 않도록 볼 수 있는 법인을 모두 센다.
 */
export function pickMonth(ctx: AppContext, visible: string[], asked: string | undefined): string {
  const list = monthList(ctx);
  if (asked) {
    if (!list.includes(asked)) throw badRequest('최근 13개월 안의 달을 골라 주세요.');
    return asked;
  }
  const used = new Map(ctx.mart.all<{ m: string; n: number }>('SELECT substr(used_at, 1, 7) AS m, count(*) AS n FROM card_transactions WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND used_at >= :from GROUP BY 1',
    { codes: JSON.stringify(visible), from: monthStart(list[MONTHS - 1]) }).map((r) => [r.m, r.n]));
  const count = (m: string): number => used.get(m) ?? 0;
  return list.find((m, i) => count(m) > 0 && count(m) >= count(list[i + 1]) * ENOUGH) ?? list[0];
}
const alertsFrom = (ctx: AppContext): string => addDays(ctx.today(), -getSetting(ctx.sys, 'alertWindowDays', 90));

interface Used { sql: string; params: Params }
/**
 * 취소되지 않은 사용 건(별칭 t). 기준은 카드 지표(detect/rules/card.ts의 USED)와 같다. 승인 구분이 '취소'인 건, 음수 금액의 취소 전표,
 * 그리고 카드와 가맹점과 금액이 같은 취소 전표가 뒤에 온 승인 건을 뺀다. 취소 전표 하나는 바로 앞에 남은 승인 한 건만 지운다.
 * 승인 건을 지우는 것은 그 뒤에 온 전표뿐이라 from 뒤의 자료만 보면 된다.
 */
function usedCards(ctx: AppContext, codes: string[], from: string, until: string): Used {
  const params: Params = { codes: JSON.stringify(codes), from, until };
  const voided = ctx.mart.all<{ k: string }>(`WITH canceled AS (
      SELECT DISTINCT entity_code, card_id, merchant_name, -amount_krw AS pay FROM card_transactions
      WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND used_at >= :from AND amount_krw < 0
    ), flow AS (
      SELECT t.entity_code, t.txn_id, t.amount_krw, c.card_id, c.merchant_name, c.pay, row_number() OVER w AS seq, sum(CASE WHEN t.amount_krw > 0 THEN 1 ELSE -1 END) OVER w AS remain
      FROM canceled c JOIN card_transactions t ON t.entity_code = c.entity_code AND t.merchant_name = c.merchant_name AND t.card_id = c.card_id AND abs(t.amount_krw) = c.pay AND t.used_at >= :from
      WHERE t.amount_krw < 0 OR t.approval_status IS NOT '취소'
      WINDOW w AS (PARTITION BY c.entity_code, c.card_id, c.merchant_name, c.pay ORDER BY t.used_at, t.amount_krw DESC, t.txn_id)
    )
    SELECT entity_code || '|' || txn_id AS k FROM (
      SELECT f.*, min(remain) OVER (PARTITION BY entity_code, card_id, merchant_name, pay ORDER BY seq ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS later FROM flow f)
    WHERE amount_krw > 0 AND later < remain`, params).map((r) => r.k);
  if (voided.length) params.voided = JSON.stringify(voided);
  return {
    params,
    sql: `t.entity_code IN (SELECT value FROM json_each(:codes)) AND t.used_at >= :from AND t.used_at < :until AND t.amount_krw > 0 AND t.approval_status IS NOT '취소'
      ${voided.length ? "AND t.entity_code || '|' || t.txn_id NOT IN (SELECT value FROM json_each(:voided))" : ''}`,
  };
}

/** 그 달의 첫날부터 말일(이번 달이면 오늘)까지. 끝은 다음 날 0시 앞까지다 */
function span(ctx: AppContext, month: string): { from: string; until: string } {
  const [end, today] = [monthEnd(month), ctx.today()];
  return { from: monthStart(month), until: addDays(end < today ? end : today, 1) };
}

interface Flag { ent: string; txn: string; emp: string | null; month: string; at: string; amount: number; category: string; merchant: string; alert_amount: number; id: string; name: string; source: AlertSource; status: AlertStatus }
/** 사용 건에 달린 알림. 알림은 사용 건보다 훨씬 적어 알림 쪽에서 찾아간다 */
const flagsIn = (ctx: AppContext, u: Used): Flag[] => ctx.mart.all<Flag>(`SELECT t.entity_code AS ent, t.txn_id AS txn, t.emp_id AS emp, substr(t.used_at, 1, 7) AS month, t.used_at AS at, t.amount_krw AS amount,
    ${CATEGORY} AS category, ${MERCHANT} AS merchant, abs(coalesce(a.amount_krw, t.amount_krw)) AS alert_amount, a.indicator_id AS id, a.indicator_name AS name, a.source, a.status
  FROM risk_alerts a CROSS JOIN card_transactions t ON t.entity_code = a.entity_code AND t.txn_id = a.ref_id WHERE ${LIVE_ALERT} AND ${u.sql}`, u.params);

const txnKey = (f: Flag): string => `${f.ent}|${f.txn}`;
/** 알림이 여럿인 사용 건은 한 번만 센다 */
const distinctTxns = (flags: Flag[]): Flag[] => [...new Map(flags.map((f) => [txnKey(f), f])).values()];
function tally(flags: Flag[], key: (f: Flag) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of flags) m.set(key(f), (m.get(key(f)) ?? 0) + 1);
  return m;
}
const sum = (list: number[]): number => list.reduce((s, n) => s + n, 0);

type RuleRow = CardSummary['rules'][number];
/** 알림을 만드는 기간보다 앞선 사용이 섞인 달의 지표별 월 건수. AI-TXT는 전표와 지급 메모까지 함께 센 값이라 넣지 않는다 */
function monthlyCounts(ctx: AppContext, codes: string[], months: string[]): Map<string, RuleRow[]> {
  const ids = [...INDICATORS.filter((m) => m.process === 'CRD' && m.kind === 'exception').map((m) => m.id), 'AI-CRD'];
  const out = new Map<string, RuleRow[]>(months.map((m) => [m, []]));
  for (const r of ctx.mart.all<{ month: string; id: string; n: number; amount: number | null }>(`SELECT month, indicator_id AS id, sum(value) AS n, sum(amount_krw) AS amount FROM kri_values
    WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND indicator_id IN (SELECT value FROM json_each(:ids)) AND month IN (SELECT value FROM json_each(:months)) GROUP BY 1, 2 HAVING sum(value) > 0`,
    { codes: JSON.stringify(codes), ids: JSON.stringify(ids), months: JSON.stringify(months) }))
    out.get(r.month)?.push({ id: r.id, name: (INDICATOR[r.id] ?? DETECTOR[r.id]).name, count: r.n, amount: r.amount ?? 0, source: INDICATOR[r.id] ? 'RULE' : 'AI' });
  return out;
}

/** chosen은 사용자가 고른 달이라는 뜻이다. 아니면 이번 달을 두고 앞 달을 골랐는지 함께 알린다 */
export function cardSummary(ctx: AppContext, nodes: EntityNode[], month: string, chosen: boolean): CardSummary {
  const { mart } = ctx;
  const today = ctx.today();
  const codes = nodes.map((e) => e.entity_code);
  const months = monthList(ctx);
  const year = usedCards(ctx, codes, monthStart(months[MONTHS - 1]), addDays(today, 1));
  const spent = new Map(mart.all<{ m: string; amount: number; count: number }>(`SELECT substr(t.used_at, 1, 7) AS m, sum(t.amount_krw) AS amount, count(*) AS count FROM card_transactions t WHERE ${year.sql} GROUP BY 1`, year.params).map((r) => [r.m, r]));

  // 취소 전표를 찾은 결과는 그대로 쓰고 기간만 좁힌다
  const at = span(ctx, month);
  const one: Used = { sql: year.sql, params: { ...year.params, ...at, blind: blindTo(ctx, codes, 'settlement_status') } };
  const all = <T>(select: string, tail = ''): T[] => mart.all<T & Record<string, never>>(`SELECT ${select} FROM card_transactions t WHERE ${one.sql} ${tail}`, one.params);
  const total = all<{ n: number; amount: number | null; people: number; timed: number | null }>(`count(*) AS n, sum(t.amount_krw) AS amount, count(DISTINCT t.entity_code || '|' || t.emp_id) AS people, sum(${TIMED}) AS timed`)[0];

  // 이번 달은 들어온 자료의 끝과 같은 날 같은 시각까지, 지난 달은 그 앞 달 전체와 견준다.
  // 날짜만 맞추면 아직 끝나지 않은 오늘 하루 때문에 지난달이 늘 더 많아 보인다
  const prev = addMonths(month, -1);
  const newest = month === monthOf(today) ? mart.get<{ at: string | null }>('SELECT max(used_at) AS at FROM card_transactions WHERE used_at >= :from AND used_at < :until', at)?.at : null;
  const same = `${prev}${newest?.slice(7, hasTime(newest) ? 19 : 10) ?? ''}`;
  const until = !newest || same.slice(0, 10) > monthEnd(prev) ? monthStart(month) : same.length > 10 ? `${same} ` : addDays(same, 1);
  const before = prev >= months[MONTHS - 1] ? year : usedCards(ctx, codes, monthStart(prev), monthStart(month));
  const prevAmount = month === monthOf(today) && !newest ? null : mart.get<{ s: number | null }>(`SELECT sum(t.amount_krw) AS s FROM card_transactions t WHERE ${before.sql}`, { ...before.params, from: monthStart(prev), until })?.s ?? null;

  const flags = flagsIn(ctx, year);
  const start = alertsFrom(ctx);
  const early = monthlyCounts(ctx, codes, months.filter((m) => monthStart(m) < start));
  const flaggedByMonth = tally(distinctTxns(flags), (f) => f.month);
  // 기간의 첫날이 낀 달은 둘 다 일부만 센 값이다. 많은 쪽이 실제에 가깝다
  const counted = (m: string): { basis: CardBasis; flagged: number; rules: RuleRow[] } => {
    const rules = early.get(m) ?? [];
    const [byKri, byAlert] = [sum(rules.map((r) => r.count)), flaggedByMonth.get(m) ?? 0];
    return byKri > byAlert ? { basis: 'kri', flagged: byKri, rules } : { basis: 'alert', flagged: byAlert, rules: [] };
  };

  const mine = flags.filter((f) => f.month === month);
  const hit = distinctTxns(mine);
  const now = counted(month);
  const rules = new Map<string, RuleRow>();
  for (const f of mine) {
    const r = rules.get(f.id) ?? { id: f.id, name: f.name, count: 0, amount: 0, source: f.source };
    rules.set(f.id, { ...r, count: r.count + 1, amount: r.amount + f.alert_amount });
  }

  const byCategory = tally(hit, (f) => f.category);
  const categories = all<{ category: string; amount: number; count: number }>(`${CATEGORY} AS category, sum(t.amount_krw) AS amount, count(*) AS count`, 'GROUP BY 1 ORDER BY 2 DESC, 1').map((r) => ({ ...r, flagged: byCategory.get(r.category) ?? 0 }));

  const hours = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ count: 0, flagged: 0 })));
  // 시각을 모르는 건은 0시에 쓴 것으로 보이지 않게 뺀다
  for (const r of all<{ d: number; h: number; n: number }>("CAST(strftime('%w', t.used_at) AS INTEGER) AS d, CAST(substr(t.used_at, 12, 2) AS INTEGER) AS h, count(*) AS n", `AND ${TIMED} GROUP BY 1, 2`)) hours[(r.d + 6) % 7][r.h].count = r.n;
  for (const f of hit) if (hasTime(f.at)) hours[(weekday(f.at) + 6) % 7][+f.at.slice(11, 13)].flagged += 1;

  const who = (f: Flag): string => `${f.ent}|${f.emp}`;
  const [flaggedOf, openOf, flaggedAt] = [tally(hit, who), tally(mine.filter((f) => f.status !== '종결'), who), tally(hit, (f) => f.merchant)];
  type PersonRow = CardSummary['topPeople'][number];
  /** 사람별 합계. people을 주면 그 사람들만('법인|사번') 센다 */
  const peopleRows = (people?: string[]): PersonRow[] => mart.all<Omit<PersonRow, 'flagged' | 'open'>>(`SELECT t.entity_code, e.short_name, t.emp_id, ${NAME} AS emp_name, coalesce(d.dept_name, '') AS dept_name, coalesce(p.position, '') AS position, t.amount, t.count
    FROM (SELECT t.entity_code, t.emp_id, sum(t.amount_krw) AS amount, count(*) AS count FROM card_transactions t WHERE ${one.sql} AND t.emp_id IS NOT NULL ${people ? "AND t.entity_code || '|' || t.emp_id IN (SELECT value FROM json_each(:people))" : ''} GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT ${TOP}) t
    JOIN entities e ON e.entity_code = t.entity_code ${WHO} ORDER BY t.amount DESC, 1, 3`, people ? { ...one.params, people: JSON.stringify(people) } : one.params).map((r) => ({ ...r, flagged: flaggedOf.get(`${r.entity_code}|${r.emp_id}`) ?? 0, open: openOf.get(`${r.entity_code}|${r.emp_id}`) ?? 0 }));
  const topPeople = peopleRows();
  const most = [...flaggedOf].filter(([k]) => !k.endsWith('|null')).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, TOP).map(([k]) => k);
  const flaggedPeople = most.length ? peopleRows(most).sort((a, b) => b.flagged - a.flagged || b.open - a.open || b.amount - a.amount) : [];
  const waiting = distinctTxns(mine.filter((f) => f.status !== '종결'));
  const [flaggedIn, openIn] = [tally(hit, (f) => f.ent), tally(waiting, (f) => f.ent)];
  const nameOf = new Map(nodes.map((e) => [e.entity_code, e.short_name]));
  const unsettled = { count: 0, amount: 0 };
  const entities = all<{ entity_code: string; amount: number; count: number; people: number; known: number; un: number; un_amount: number }>(`t.entity_code, sum(t.amount_krw) AS amount, count(*) AS count, count(DISTINCT t.emp_id) AS people, sum(${KNOWN}) AS known, sum(${UNSETTLED}) AS un, total(CASE WHEN ${UNSETTLED} THEN t.amount_krw END) AS un_amount`, 'GROUP BY 1 ORDER BY 2 DESC, 1')
    .map(({ known, un, un_amount, ...r }) => {
      unsettled.count += un; unsettled.amount += un_amount;
      return { ...r, short_name: nameOf.get(r.entity_code) ?? r.entity_code, flagged: flaggedIn.get(r.entity_code) ?? 0, open: openIn.get(r.entity_code) ?? 0, unsettled: known ? un : null };
    });
  const topMerchants = all<Omit<CardSummary['topMerchants'][number], 'flagged'>>(`${MERCHANT} AS merchant_name, max(${CATEGORY}) AS category, sum(t.amount_krw) AS amount, count(*) AS count, count(DISTINCT t.entity_code || '|' || t.emp_id) AS people`, `GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT ${TOP}`)
    .map((r) => ({ ...r, flagged: flaggedAt.get(r.merchant_name) ?? 0 }));

  return {
    month, months, ...(chosen || month === months[0] ? {} : { insteadOf: { month: months[0], count: spent.get(months[0])?.count ?? 0 } }), amount: total.amount ?? 0, prevAmount, count: total.n, people: total.people,
    flagged: now.basis === 'kri' ? { count: now.flagged, amount: sum(now.rules.map((r) => r.amount)), people: 0, open: 0 } : { count: hit.length, amount: sum(hit.map((f) => f.amount)), people: new Set(hit.filter((f) => f.emp).map(who)).size, open: waiting.length },
    unsettled, entities,
    rules: (now.basis === 'kri' ? now.rules : [...rules.values()]).sort((a, b) => b.count - a.count || b.amount - a.amount || (a.id < b.id ? -1 : 1)),
    categories: folded(categories), hours, untimed: total.n - (total.timed ?? 0), topPeople, flaggedPeople, topMerchants,
    trend: [...months].reverse().map((m) => { const c = counted(m); return { month: m, amount: spent.get(m)?.amount ?? 0, flagged: c.flagged, basis: c.basis }; }),
    basis: now.basis, alertsFrom: start,
  };
}

/** 금액이 큰 업종만 이름을 남기고 나머지는 한 줄로 묶는다. 줄에서 이름이 아닌 값은 모두 더한다 */
function folded<T extends { category: string }>(rows: T[]): T[] {
  if (rows.length <= NAMED + 1) return rows;
  const rest: Record<string, unknown> = { category: OTHER };
  for (const row of rows.slice(NAMED)) for (const [k, v] of Object.entries(row)) if (typeof v === 'number') rest[k] = ((rest[k] as number) ?? 0) + v;
  return [...rows.slice(0, NAMED), rest as T];
}

// 영수증 칸이 비었을 때, 그 열을 주는 연결의 건이면 없는 것이고 준 적이 없는 연결의 건이면 알 수 없는 것이다
const COLUMNS = `t.entity_code, e.short_name, t.txn_id, coalesce(t.card_id, '') AS card_id, coalesce(t.emp_id, '') AS emp_id, ${NAME} AS emp_name, coalesce(d.dept_name, '') AS dept_name, coalesce(p.position, '') AS position,
  t.used_at, ${MERCHANT} AS merchant_name, ${CATEGORY} AS merchant_category, coalesce(t.country, '') AS country, coalesce(t.city, '') AS city, coalesce(t.amount, t.amount_krw) AS amount, coalesce(t.currency, 'KRW') AS currency, t.amount_krw,
  coalesce(t.approval_status, '') AS approval_status, t.purpose, t.memo, t.attendees, coalesce(t.receipt_attached, iif(${KNOWN}, 0, NULL)) AS receipt_attached, coalesce(t.settlement_status, '') AS settlement_status`;

/** 원천이 카드번호를 가리지 않고 보냈으면 앞 여섯 자리와 뒤 네 자리만 남긴다. 뒤 네 자리를 가린 번호는 그대로 가려 둔다 */
export function maskCard(id: string): string {
  const digits = digitsOf(id);
  return digits.length < 12 ? id : `${digits.slice(0, 4)}-${digits.slice(4, 6)}**-****-${cardTail(id) ?? '****'}`;
}

function withFlags(ctx: AppContext, rows: Omit<CardTxn, 'flags'>[], pii: boolean): CardTxn[] {
  const flags = new Map<string, CardTxn['flags']>();
  if (rows.length) for (const { ent, txn, ...f } of ctx.mart.all<CardTxn['flags'][number] & { ent: string; txn: string }>(`SELECT a.entity_code AS ent, a.ref_id AS txn, a.alert_id, a.indicator_id, a.indicator_name AS name, a.severity, a.status, a.source
    FROM risk_alerts a WHERE ${LIVE_ALERT} AND a.ref_id IN (SELECT value FROM json_each(:ids)) ORDER BY a.severity DESC, a.alert_id`, { ids: JSON.stringify(rows.map((r) => r.txn_id)) })) {
    const k = `${ent}|${txn}`;
    flags.set(k, [...(flags.get(k) ?? []), f]);
  }
  return rows.map((r) => ({ ...r, card_id: pii ? r.card_id : maskCard(r.card_id), flags: flags.get(`${r.entity_code}|${r.txn_id}`) ?? [] }));
}

export interface TxnQuery { month: string; q?: string; category?: string; flag?: string; emp?: string; merchant?: string; weekday?: number; hour?: number; sort: 'recent' | 'amount' | 'risk'; page: number; size: number; pii: boolean }

export function cardTransactions(ctx: AppContext, codes: string[], o: TxnQuery): Page<CardTxn> & { amount: number } {
  const at = span(ctx, o.month);
  const u = usedCards(ctx, codes, at.from, at.until);
  const params: Params = { ...u.params };
  const where = [u.sql];
  const add = (sql: string, p: Params): void => { where.push(sql); Object.assign(params, p); };
  if (o.q) add(`(t.merchant_name LIKE :q ESCAPE '\\' OR t.memo LIKE :q ESCAPE '\\' OR t.emp_id = :word OR EXISTS (SELECT 1 FROM employees n WHERE n.entity_code = t.entity_code AND n.emp_id = t.emp_id AND n.emp_name LIKE :q ESCAPE '\\'))`, { q: `%${o.q.replace(/[\\%_]/g, '\\$&')}%`, word: o.q });
  if (o.category === OTHER) {
    // 요약에서 이름을 보인 업종을 뺀 나머지
    const named = ctx.mart.all<{ c: string }>(`SELECT ${CATEGORY} AS c, sum(t.amount_krw) AS s FROM card_transactions t WHERE ${u.sql} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${NAMED}`, u.params).map((r) => r.c);
    add(`${CATEGORY} NOT IN (SELECT value FROM json_each(:named))`, { named: JSON.stringify(named) });
  } else if (o.category) add(`${CATEGORY} = :category`, { category: o.category });
  if (o.merchant) add(`${MERCHANT} = :merchant`, { merchant: o.merchant });
  if (o.emp) {
    // 사번은 법인마다 따로 매겨 'KR10|E1001'처럼 법인을 붙여 고를 수도 있다
    const [ent, emp] = o.emp.includes('|') ? o.emp.split('|') : [null, o.emp];
    add(`t.emp_id = :emp${ent ? ' AND t.entity_code = :ent' : ''}`, { emp, ent });
  }
  if (o.weekday != null) add(`${TIMED} AND (CAST(strftime('%w', t.used_at) AS INTEGER) + 6) % 7 = :weekday`, { weekday: o.weekday });
  if (o.hour != null) add(`${TIMED} AND CAST(substr(t.used_at, 12, 2) AS INTEGER) = :hour`, { hour: o.hour });
  if (o.flag) add(`EXISTS (SELECT 1 FROM risk_alerts a WHERE ${LIVE_ALERT} AND a.ref_id = t.txn_id AND a.entity_code = t.entity_code ${o.flag === 'any' ? '' : 'AND a.indicator_id = :flag'})`, { flag: o.flag });

  const from = `FROM card_transactions t WHERE ${where.join(' AND ')}`;
  const sum = ctx.mart.get<{ n: number; s: number | null }>(`SELECT count(*) AS n, sum(t.amount_krw) AS s ${from}`, params);
  const risk = `(SELECT max(a.severity) FROM risk_alerts a WHERE ${LIVE_ALERT} AND a.status <> '종결' AND a.ref_id = t.txn_id AND a.entity_code = t.entity_code)`;
  const order = { recent: 't.used_at DESC', amount: 't.amount_krw DESC, t.used_at DESC', risk: `coalesce(${risk}, 0) DESC, t.amount_krw DESC, t.used_at DESC` }[o.sort];
  const rows = ctx.mart.all<Omit<CardTxn, 'flags'>>(`SELECT ${COLUMNS} FROM (SELECT t.*, row_number() OVER (ORDER BY ${order}, t.entity_code, t.txn_id) AS seq ${from} ORDER BY seq LIMIT :limit OFFSET :offset) t
    JOIN entities e ON e.entity_code = t.entity_code ${WHO} ORDER BY t.seq`, { ...params, blind: blindTo(ctx, codes, 'receipt_attached'), limit: o.size, offset: (o.page - 1) * o.size });
  return { rows: withFlags(ctx, rows, o.pii), total: sum?.n ?? 0, page: o.page, size: o.size, amount: sum?.s ?? 0 };
}

const median = (list: number[]): number => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return Math.round((s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2);
};

/** visible은 이 사용자가 볼 수 있는 법인. 동료를 다른 법인으로 넓힐 때도 이 안에서만 찾는다 */
export function cardPerson(ctx: AppContext, visible: string[], entity: string, emp: string, month: string, pii: boolean): CardPerson {
  const { mart } = ctx;
  const missing = notFound('카드 사용자를 찾지 못했습니다.');
  if (!visible.includes(entity)) throw missing;
  const e = mart.get<{ short_name: string; industry: string | null }>('SELECT short_name, industry FROM entities WHERE entity_code = :entity', { entity });
  const p = mart.get<{ emp_name: string; dept_name: string; position: string; status: string; job: string | null }>(`SELECT p.emp_name, coalesce(d.dept_name, '') AS dept_name, coalesce(p.position, '') AS position, coalesce(p.status, '') AS status, p.job
    FROM employees p LEFT JOIN departments d ON d.entity_code = p.entity_code AND d.dept_code = p.dept_code WHERE p.entity_code = :entity AND p.emp_id = :emp`, { entity, emp });
  const card = mart.get<{ card_id: string; limit: number | null }>("SELECT card_id, monthly_limit_krw AS \"limit\" FROM cards WHERE entity_code = :entity AND emp_id = :emp ORDER BY status = '사용' DESC, issued_date DESC, card_id LIMIT 1", { entity, emp });
  // 인사 자료에 없는 사번이라도 카드를 썼으면 보여 준다
  if (!e || (!p && !card && !mart.get('SELECT 1 FROM card_transactions WHERE entity_code = :entity AND emp_id = :emp LIMIT 1', { entity, emp }))) throw missing;

  const months = [...monthList(ctx)].reverse();
  const year = usedCards(ctx, [entity], monthStart(months[0]), addDays(ctx.today(), 1));
  const self: Used = { sql: `t.emp_id = :emp AND ${year.sql}`, params: { ...year.params, emp } };
  const used = new Map(mart.all<{ m: string; amount: number; count: number }>(`SELECT substr(t.used_at, 1, 7) AS m, sum(t.amount_krw) AS amount, count(*) AS count FROM card_transactions t WHERE ${self.sql} GROUP BY 1`, self.params).map((r) => [r.m, r]));
  const flagged = tally(distinctTxns(flagsIn(ctx, self)), (f) => f.month);

  // 카드를 받은 재직자만 견준다. 그달에 쓰지 않은 동료도 0원으로 넣는다
  const colleagues = (codes: string[]): string[] => mart.all<{ k: string }>(`SELECT DISTINCT n.entity_code || '|' || n.emp_id AS k FROM employees n JOIN cards c ON c.entity_code = n.entity_code AND c.emp_id = n.emp_id
    WHERE n.entity_code IN (SELECT value FROM json_each(:codes)) AND n.job = :job AND n.status = '재직' AND NOT (n.entity_code = :entity AND n.emp_id = :emp)`, { codes: JSON.stringify(codes), job: p?.job, entity, emp }).map((r) => r.k);
  // 법인에 한 명뿐인 직무가 많다. 같은 업종에도 모자라면 볼 수 있는 모든 법인에서 찾는다
  const peersIn = (codes: string[], basis: PeerBasis): { codes: string[]; basis: PeerBasis; people: string[] } => ({ codes, basis, people: p?.job ? colleagues(codes) : [] });
  let peers = peersIn([entity], 'entity');
  if (peers.people.length < PEERS && e.industry) {
    const wider = peersIn(mart.all<{ c: string }>('SELECT entity_code AS c FROM entities WHERE industry = :industry AND entity_code IN (SELECT value FROM json_each(:visible))', { industry: e.industry, visible: JSON.stringify(visible) }).map((r) => r.c), 'industry');
    if (wider.people.length > peers.people.length) peers = wider;
  }
  if (peers.people.length < PEERS) {
    const wider = peersIn(visible, 'group');
    if (wider.people.length > peers.people.length) peers = wider;
  }
  const at = span(ctx, month);
  const group = usedCards(ctx, peers.codes, at.from, at.until);
  const each = new Map<string, { amount: number; count: number }>(peers.people.map((k) => [k, { amount: 0, count: 0 }]));
  const shares = new Map<string, { category: string; mine: number; peers: number }>();
  for (const r of mart.all<{ k: string; category: string; amount: number; count: number }>(`SELECT t.entity_code || '|' || t.emp_id AS k, ${CATEGORY} AS category, sum(t.amount_krw) AS amount, count(*) AS count
    FROM json_each(:people) w JOIN card_transactions t ON t.entity_code = w.value ->> 0 AND t.emp_id = w.value ->> 1 WHERE ${group.sql} GROUP BY 1, 2`, { ...group.params, people: JSON.stringify([`${entity}|${emp}`, ...peers.people].map((k) => [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)])) })) {
    const s = shares.get(r.category) ?? { category: r.category, mine: 0, peers: 0 };
    shares.set(r.category, s);
    const colleague = each.get(r.k);
    if (!colleague) { s.mine += r.amount; continue; }
    colleague.amount += r.amount; colleague.count += r.count; s.peers += r.amount;
  }

  return {
    person: { entity_code: entity, short_name: e.short_name, emp_id: emp, emp_name: p?.emp_name ?? `사번 ${emp}`, dept_name: p?.dept_name ?? '', position: p?.position ?? '', status: p?.status ?? '', card_id: card ? (pii ? card.card_id : maskCard(card.card_id)) : null, limit: card?.limit ?? null },
    months: months.map((m) => ({ month: m, amount: used.get(m)?.amount ?? 0, count: used.get(m)?.count ?? 0, flagged: flagged.get(m) ?? 0 })),
    peer: { amount: median([...each.values()].map((x) => x.amount)), count: median([...each.values()].map((x) => x.count)), people: peers.people.length, basis: peers.basis },
    // 동료 쪽은 한 사람 평균이다. 업종마다 중간값을 내면 드물게 쓰는 업종이 모두 0원이 된다
    categories: folded([...shares.values()].map((s) => ({ ...s, peers: peers.people.length ? Math.round(s.peers / peers.people.length) : 0 })).sort((a, b) => b.mine - a.mine || b.peers - a.peers)),
    alerts: alertItems(ctx, { codes: [entity], where: `${LIVE_ALERT} AND EXISTS (SELECT 1 FROM card_transactions t WHERE t.entity_code = a.entity_code AND t.txn_id = a.ref_id AND t.emp_id = :emp)`, params: { emp }, order: 'happened' }),
    transactions: cardTransactions(ctx, [entity], { month, emp: `${entity}|${emp}`, sort: 'recent', page: 1, size: PERSON_ROWS, pii }).rows,
    month, alertsFrom: alertsFrom(ctx),
  };
}
