// 풀어 낸 질문을 SQL로 조립한다. 화면에 그대로 보이고 사람이 고쳐 쓰는 글이라 읽기 쉬운 모양으로 만든다.
import type { ChartSpec, ResultSet, ValueFormat } from '../types.ts';
import type { ResultColumn } from '../api/contract.ts';
import type { DetectConfig } from '../detect/config.ts';
import { josa } from '../format.ts';
import { addDays, addMonths, monthEnd, monthOf, weekStart } from '../time.ts';
import { CURRENCY, BASES, COND, DIMS, MEASURES, VALUES, timeDims } from './semantic.ts';
import type { Base, Col, DimKey, Measure } from './semantic.ts';
import type { CondUse, Limit, NameUse, PerUnit, Plan, ValueUse } from './plan.ts';
import { isTime, rivalOf, seen, timeKey, timeNext, timeStart } from './plan.ts';
import { periodShort } from './period.ts';
import type { Period } from './period.ts';
import { REFS } from '../detect/refs.ts';
import { voucherSql, voucherSum } from '../dict/voucher.ts';
import { lit, ruleBase, ruleSql } from './rules.ts';
import { readSide } from './versus.ts';
import { oneSay } from './each.ts';
import { madeLabel } from './made.ts';

export interface CompileEnv {
  today: string;
  /** 볼 수 있는 법인 가운데 이번에 물은 범위 */
  codes: string[];
  /** 담당자 번호와 이름 */
  users: Map<string, string>;
  cfg: () => DetectConfig;
  /** 차변이나 대변이 여러 줄이라 계정의 짝마다 나뉜 전표가 있는지 */
  paired: () => boolean;
  /** 물은 값과 조건과 기준이 읽는 식을 모을 곳. 받지 않은 열이 있는지 여기서 찾는다(received.ts) */
  reads?: Set<string>;
}
export interface MeasureCol { name: string; key: string; format: ValueFormat; /** 견줄 기간의 값, 비중처럼 곁들인 열 */ role: 'main' | 'prev' | 'delta' | 'share' | 'part'; label: string }
export interface Compiled {
  sql: string;
  /** 줄을 세우고 자르기 전의 식 */
  body?: string;
  hints: Record<string, Partial<Omit<ResultColumn, 'name'>>>;
  dims: { key: DimKey; name: string }[];
  measures: MeasureCol[];
  limit: number;
  /** 줄 수를 자르기 전의 건수와 합계. 열 이름은 n, total */
  totals: string | null;
  /** '상위 10%'를 묻거나 기준을 넘는 곳을 고를 때 모두 몇 곳(건)인지 세는 식 */
  groups?: string;
  /** 내역에서 금액이 있는 열. 잘리지 않은 내역이면 합계를 따로 묻지 않고 여기서 더한다 */
  amountAt?: number;
  /** 한 건이 여러 묶음에 들어 있어 묶음의 값을 더해도 전체가 되지 않는다 */
  overlap?: true;
}
/** 조건을 걸 수 없는 자료일 때 */
export class PlanError extends Error {}

export const LIST_LIMIT = 200;
const q = (name: string): string => (/^[가-힣A-Za-z_][가-힣A-Za-z0-9_]*$/.test(name) ? name : `"${name}"`);
const ORDERED: DimKey[] = ['weekday', 'hour', 'severity', 'grade'];
/** 값이 비어 있을 수 있는 기준에 보일 말 */
const BLANK: Partial<Record<DimKey, string>> = { assignee: '담당자 없음', approver: '승인자 없음', item: '품목 정보 없음', item_group: '품목 정보 없음', contract_method: '발주 정보 없음', dept: '부서 정보 없음', verdict: '아직 끝나지 않음' };
/** 카드 내역과 건수는 취소한 결제와 취소 전표를 모두 뺀다. 합계만 음수 전표를 더해 상쇄한다 */
const LIST_WHERE: Record<string, string> = { card_transactions: "t.approval_status IS NOT '취소' AND t.amount_krw > 0" };
/** 법인마다 따로 있지만 몇 곳뿐이라 열 개에서 자르지 않는 기준 */
const FEW = new Set<DimKey>(['warehouse', 'line', 'site']);
/** 법인마다 마지막으로 결산한 달이 다르다 */
const PER_ENTITY_LATEST = new Set(['monthly_financials']);

export const additive = (m: Measure): boolean => /^(SUM\(|COUNT\(\*\))/.test(m.sql) && !m.ratio;
/** SUM(…)의 안쪽 */
const inner = (m: Measure): string => (m.sql === 'COUNT(*)' ? '1' : m.sql.slice(4, -1));
/** 뜻 사전에 없는 측정값: 'avg:지급액'처럼 건당 평균을 낸 것, 지표로 찾은 건의 건수와 금액 */
export function measureOf(key: string, base: string): Measure {
  if (key === 'rule_count') return { key, label: '건수', words: [], base, sql: 'COUNT(*)', format: 'int', desc: '지표의 조건에 맞는 건의 수입니다.' };
  if (key === 'rule_amount') return { key, label: '관련 금액', words: [], base, sql: `SUM(${ruleBase(base.slice(5)).amount ?? '0'})`, format: 'krw', desc: '지표의 조건에 맞는 건의 금액 합계입니다.' };
  // 급여는 한 줄이 한 사람의 한 달 치라 줄의 평균을 그렇게 부른다
  if (key.startsWith('avg:')) { const m = MEASURES[key.slice(4)]; return { ...m, key, label: `${m.base === 'payroll' ? '직원당 월평균' : '한 건 평균'} ${m.label}`, sql: m.sql.replace(/^SUM/, 'AVG'), ratio: true, desc: `${m.label}의 한 건 평균입니다.`, parts: [['건수', 'COUNT(*)', 'int']] }; }
  // 'per:month:11:sales'는 열한 달로 나눈 월평균이다. 법인마다 결산한 달이 다를 수 있는 월별 재무는 실제로 있는 달로 나눈다
  if (key.startsWith('per:')) {
    const [, unit, n, ...rest] = key.split(':');
    const m = measureOf(rest.join(':'), base);
    const b = BASES[m.base];
    const by = b.dateType === 'month' && unit === 'month' ? `COUNT(DISTINCT ${b.date})` : `${n}.0`;
    return { ...m, key, label: rest[0] === 'each' ? m.label.replace(/^(\S+(?: \S+)*?당) /, `$1 ${PER_SAY[unit as PerUnit]} `) : `${PER_SAY[unit as PerUnit]} ${m.label}`, sql: `${m.sql} / ${by}`, format: m.format === 'int' ? 'num' : m.format, unit: m.format === 'int' ? m.unit ?? b.unit : m.unit, ratio: true, row: undefined, desc: `${josa(m.label, '을', '를')} 기간으로 나눈 값입니다.`, parts: [[`기간 전체 ${m.label}`, m.sql, m.format]] };
  }
  // 'each:entity:sales'는 매출을 매출이 있는 법인의 수로 나눈 값이고, 'heads:vendor:order_count'는 발주가 있는 거래처의 수다
  if (/^(?:each|heads):/.test(key)) {
    const [, d, ...rest] = key.split(':');
    const m = measureOf(rest.join(':'), base);
    const b = base.startsWith('rule:') ? ruleBase(base.slice(5)) : BASES[m.base];
    const c = b.dims[d as DimKey];
    if (!c) throw new PlanError(`${b.noun} 자료는 ${DIMS[d as DimKey].label}마다 나눌 수 없습니다. 다른 기준으로 바꾸어 물어봐 주세요.`);
    const cols = (c.key ?? c.sql).split(', ');
    const n = `COUNT(DISTINCT ${cols.join(" || '|' || ")})`;
    // 부서나 승인자가 적히지 않은 건을 합계에만 넣으면 나눈 값이 실제보다 커진다
    const known = BLANK[d as DimKey] ? `${cols[cols.length - 1]} IS NOT NULL` : '';
    const and = (w: string | undefined): string | undefined => ([w, known].filter(Boolean).join(' AND ') || undefined);
    const count = m.format === 'int';
    const say = oneSay(d as DimKey, m.base);
    const joins = [...(m.joins ?? []), ...(c.joins ?? [])];
    // '발주액이 있는'이 아니라 '발주가 있는' 거래처다
    const has = NOUN[plainKey(key)] ?? ([b.sum, b.count].includes(plainKey(key)) ? b.noun : m.label);
    if (key.startsWith('heads:')) return { ...m, key, label: `${josa(has, '이', '가')} 있는 ${DIMS[d as DimKey].label} 수`, sql: n, where: and(m.where), then: m.then && and(m.then), joins, format: 'int', unit: DIMS[d as DimKey].unit ?? '개', ratio: undefined, parts: undefined, desc: `${josa(has, '이', '가')} 한 건이라도 있는 ${josa(DIMS[d as DimKey].label, '을', '를')} 한 번씩만 센 수입니다.` };
    return {
      ...m, key, label: `${say}당 ${m.label}`, sql: `1.0 * ${m.sql} / ${n}`, where: and(m.where), then: m.then && and(m.then), joins,
      format: count ? 'num' : m.format, unit: count ? m.unit ?? b.unit : m.unit, ratio: true, row: undefined, desc: `${josa(m.label, '을', '를')} ${say} 수로 나눈 값입니다.`,
      parts: [[`${m.label} 합계`, m.sql, m.format], [`${say} 수`, n, 'int']],
    };
  }
  // 'only:leave_type=병가=병가:leave_count'는 휴가 가운데 병가만 센 값이다. 한 줄에서 둘을 견줄 때 쓴다
  // 'all:sales'는 조건을 건 값과 나란히 놓는 전체 값이다
  if (key.startsWith('all:')) { const m = measureOf(key.slice(4), base); return { ...m, key, label: `전체 ${m.label}` }; }
  if (key.startsWith('only:')) {
    const [, side, ...rest] = key.split(':');
    const m = measureOf(rest.join(':'), base);
    const s = readSide(side, m.base);
    // 조건이 둘이면 한 식에 이어 적는다
    const more = rest[0] === 'only' ? /^SUM\(CASE WHEN (.*) THEN (.*?) ELSE 0 END\)$/s.exec(m.sql) : null;
    if (!s || !additive(m)) throw new PlanError(`${josa(m.label, '은', '는')} 한 줄에서 둘로 나누어 견줄 수 없습니다. 하나씩 나누어 물어봐 주세요.`);
    return { ...m, key, label: `${s.say} ${m.label}`.replace(/(\S+) \1(?= |$)/, '$1'), sql: `SUM(CASE WHEN ${more ? `${s.sql} AND ${more[1]}` : s.sql} THEN ${more ? more[2] : inner(m)} ELSE 0 END)`, joins: [...(m.joins ?? []), ...s.joins], row: undefined, parts: undefined, desc: `${josa(m.label, '을', '를')} ${s.say}만 본 값입니다.` };
  }
  if (key.startsWith('count:')) { const m = MEASURES[key.slice(6)]; return { ...m, key, label: '건수', sql: 'COUNT(*)', format: 'int', ratio: undefined, parts: undefined, once: undefined, desc: `${m.label}에 해당하는 건의 수입니다.` }; }
  return MEASURES[key];
}
/** 측정값 앞에 붙은 셈법('avg:', 'count:', 'each:entity:', 'heads:vendor:', 'per:month:11:')과 조건('only:…:', 'all:')을 모두 뗀 이름 */
export function plainKey(key: string): string {
  let k = key;
  for (let next = ''; next !== k;) { next = k; k = k.replace(/^(?:avg|count|all|only:[^:]*|(?:each|heads):\w+|per:\w+:\d+):/, ''); }
  return k;
}
/** 기간으로 나눈 평균을 부르는 말 */
const PER_SAY: Record<PerUnit, string> = { day: '하루 평균', week: '주 평균', month: '월평균', quarter: '분기 평균', year: '연평균' };
/** 측정값이 이미 어떤 건만 보는 것이면 그 이름으로 부른다 */
export const NOUN: Record<string, string> = {
  unpaid: '미지급 송장', receivable: '매출채권', overdue_ar: '연체된 매출채권', unsettled: '정산하지 않은 카드 사용', scrap: '폐기', login_fail: '로그인 실패', download_count: '다운로드', download_rows: '다운로드',
  late_inspection: '기한이 지난 안전 점검', bank_out: '이체', bank_in: '입금', resign_count: '퇴직자', hire_count: '입사자', card_canceled: '카드 취소', collected: '수금', per_person: '카드 사용', per_meal: '카드 사용',
  expense: '비용 전표', po_canceled: '취소된 발주', po_canceled_krw: '취소된 발주', so_canceled: '취소된 수주', so_canceled_krw: '취소된 수주',
};
/** 서로 다른 것을 나란히 셀 때는 열 이름에 무엇의 건수인지 적는다 */
export const measuresOf = (p: Plan): Measure[] => p.measures.map((k, i, all) => {
  const m = measureOf(k, p.base);
  const x = plainKey(k);
  return all.length > 1 && /(?:^|:)count:/.test(k) && all.some((o, j) => j !== i && plainKey(o) !== x) ? { ...m, label: m.label.replace(/건수$/, `${NOUN[x] ?? BASES[m.base].noun} 건수`) } : m;
});
/** 기간으로 거르지 않고 그날 있던 것을 세는 값인지. '올해 새로 등록한 고객 수'처럼 새로 생긴 것을 물었으면 등록한 날로 거른다 */
/** 계약의 상태는 지금 상태다. '유효한 계약'을 최근에 시작한 것으로 좁히면 앞서 맺은 계약이 빠진다 */
export const contractState = (p: Pick<Plan, 'base' | 'values' | 'dims'>): boolean => p.base === 'contracts' && (p.dims.includes('status') || p.values.some((v) => v.dim === 'status' && !v.not));
export const standing = (m: Measure | undefined, p: Pick<Plan, 'conds'>): boolean => !!m?.then && !p.conds.some((c) => c.key === 'fresh' && !c.not);
/** 달마다(분기마다, 해마다) 마지막 날. 아직 끝나지 않은 달은 기간의 끝날이다 */
function stops(p: Period, unit: DimKey): string[] {
  const out: string[] = [];
  const last = (d: string): string => (unit === 'day' ? d : unit === 'week' ? addDays(weekStart(d), 6) : unit === 'year' ? `${d.slice(0, 4)}-12-31` : unit === 'quarter' ? monthEnd(addMonths(monthOf(d), 2 - ((+d.slice(5, 7) - 1) % 3))) : monthEnd(d));
  for (let d = p.from; d <= p.to && out.length < 120; d = addDays(out[out.length - 1], 1)) out.push([last(d), p.to].sort()[0]);
  return out;
}
/** 달마다 그 달 마지막 날에 있던 것을 세도록 날짜 표를 이어 붙인다 */
const calendar = (b: Base, m: Measure, days: string[]): Base => ({
  ...b, joins: { ...b.joins, cal: { sql: `JOIN (SELECT column1 AS day FROM (VALUES ${days.map((d) => `(${lit(d)})`).join(', ')})) cal ON ${(m.then as string).replace(/\{day\}/g, 'cal.day')}` } },
  dims: { ...b.dims, ...Object.fromEntries(Object.entries(timeDims('cal.day', 'date')).map(([k, c]) => [k, { ...c, joins: ['cal'] }])) },
});

/** 기간을 만기나 기한으로 재는 물음에서 볼 날짜 */
export const DUE: Record<string, { sql: string; label: string }> = { contracts: { sql: 'ct.end_date', label: '끝나는 날' }, ap_invoices: { sql: 'i.due_date', label: '지급 기일' }, ar_invoices: { sql: 'r.due_date', label: '회수 기일' }, risk_alerts: { sql: 'a.due_date', label: '처리 기한' }, safety_inspections: { sql: 'sp.planned_date', label: '점검 예정일' } };

/** 물은 말에 따라 달리 재는 날짜 */
const OTHER_DAY: Record<NonNullable<Plan['by']>, { base: string; sql: string; label: string }> = {
  signed: { base: 'contracts', sql: 'ct.signed_date', label: '체결한 날' }, found: { base: 'risk_alerts', sql: 'a.detected_at', label: '알림을 찾은 날' }, closed: { base: 'risk_alerts', sql: 'a.closed_at', label: '알림을 끝낸 날' }, entered: { base: 'journal_entries', sql: 'j.entry_at', label: '전표를 입력한 날' },
};
const hourSay = (h: number): string => (h % 24 === 0 ? '밤 12시' : h === 12 ? '낮 12시' : h < 6 ? `새벽 ${h}시` : h < 12 ? `오전 ${h}시` : h < 18 ? `오후 ${h - 12}시` : `밤 ${h - 12}시`);
/** 조건을 부르는 말에 질문에 나온 날수와 시각을 넣는다 */
export function condSay(c: CondUse, label = COND[c.key].label): string {
  const n = c.n ?? COND[c.key].n;
  // 0일을 넘긴 것은 하루라도 늦은 것이다
  const text = n === 0 ? label.replace(/ ?\{n\}일( 넘게)?/, '') : c.ge ? label.replace(/\{n\}일 (?:넘게|넘겨)/, `${n}일 이상`) : label;
  return (c.span ? madeLabel(text, c.span) : text).replace('{n}', String(n ?? '')).replace('{h}', c.h && c.h[1] - c.h[0] === 12 && c.h[0] % 12 === 0 ? (c.h[0] ? '오후' : '오전') : c.h ? `${hourSay(c.h[0])}부터 ${hourSay(c.h[1])} 사이` : '');
}
/** '가장 오래된'을 어느 날짜로 잴지. 받을 돈과 줄 돈은 기한부터, 나머지는 자료의 날짜부터 잰다 */
export const AGE: Record<string, string> = { ar_invoices: 'r.due_date', ap_invoices: 'i.due_date', user_accounts: 'ua.last_login_date', employees: 'u.hire_date' };

/** 뒤집어 물을 수 있는 조건과, 뺀 것을 부르는 말. 뜻이 분명하지 않은 것(곧 끝나는, 오래 쓰지 않은)은 뒤집지 않는다 */
export const EXCEPT: Record<string, string> = {
  workday: '평일', no_contract: '계약번호가 없는 건', auto_renew: '자동 갱신 계약', night: '심야', dawn: '새벽', weekend: '주말', holiday: '휴일', public_holiday: '공휴일', abroad: '해외 사용', domestic: '국내 사용', no_receipt: '영수증이 없는 건', foreign: '외화 거래', related: '특수관계자', subcontract: '하도급 거래처', manual: '수기 전표', reversal: '역분개 전표', resigned: '퇴직자',
  vendor_made: '{when} 등록한 거래처', customer_made: '{when} 등록한 고객', emp_made: '{when} 입사한 직원', vendor_idle: '{when} 거래가 없는 거래처', customer_idle: '{when} 거래가 없는 고객', vendor_active: '{when} 거래가 있는 거래처', customer_active: '{when} 거래가 있는 고객', new_vendor: '신규 거래처', new_customer: '신규 고객', vendor_abroad: '해외 거래처', vendor_domestic: '국내 거래처', customer_abroad: '해외 고객', customer_domestic: '국내 고객', closed_vendor: '휴폐업한 거래처', overdue: '연체된 건', ai_found: 'AI가 찾은 건', rule_found: 'Rule 지표가 찾은 건', self_approved: '작성자와 승인자가 같은 건', open_alert: '미해결 건', closed_alert: '종결된 건', working: '처리 중인 건',
  advance: '가지급금 전표', disposed: '처분한 자산', has_defect: '불합격 건', no_approval: '승인 없는 건', no_memo: '적요가 없는 건', unsettled: '미정산 건', no_invoice: '송장 없는 건',
};
/** 빼고 본 것들의 이름. 답과 다시 쓴 질문에 적는다 */
export const exceptOf = (p: Plan): string[] => [
  ...p.names.filter((n) => n.not).map((n) => (n.names.length === 1 ? n.names[0] : n.say)), ...p.conds.filter((c) => c.not).map((c) => (c.span ? condSay(c, EXCEPT[c.key]) : EXCEPT[c.key])),
  ...p.values.filter((v) => v.not).map((v) => (v.dim === 'severity' && typeof v.value === 'number' ? `${v.say.split(' ')[0].replace(/등급$/, '')} 등급` : /(?:쓴|한|된|은|간|온)$/.test(v.say) ? `${v.say} 것` : v.say)),
];
/** 고른 것(또는 뺀 것)만 남기는 식. 뺄 때 값이 비어 있는 행이 함께 사라지지 않게 한다 */
const pick = (sql: string, vs: (string | number)[], not?: boolean): string => (not ? (vs.length === 1 ? `${sql} IS NOT ${lit(vs[0])}` : `coalesce(${sql}, '') NOT IN (${vs.map(lit).join(', ')})`) : vs.length === 1 ? `${sql} = ${lit(vs[0])}` : `${sql} IN (${vs.map(lit).join(', ')})`);

/** 기준을 부르는 이름. 카드의 국가는 '쓴 나라'처럼 자료마다 뜻이 다른 것이 있다 */
export const dimLabel = (b: Base, d: DimKey): string => b.dims[d]?.label ?? DIMS[d].label;

/** 날짜를 따로 재는 측정값이면 시간 기준도 그 날짜로 바꾼다 */
export function baseOf(p: Pick<Plan, 'base' | 'rule' | 'due' | 'by'>, m?: Measure): Base {
  const id = p.base.startsWith('rule:') ? p.base.slice(5) : null;
  const usual = id ? ruleBase(id, m?.rule?.amount) : BASES[p.base];
  const b = m?.whole ? { ...usual, where: undefined } : usual;
  const d = p.due && DUE[p.base] ? { ...DUE[p.base], type: 'date' as const } : p.by && OTHER_DAY[p.by].base === p.base ? { ...OTHER_DAY[p.by], type: p.by === 'signed' ? 'date' as const : 'datetime' as const } : m?.date;
  return d ? { ...b, date: d.sql, dateType: d.type, dateLabel: d.label, dims: { ...b.dims, ...timeDims(d.sql, d.type) } } : b;
}
/** 지표의 기준값으로 돌릴 때 법인마다 다른 기준을 지킨다 */
function ruleCte(id: string, over: Record<string, number>, env: CompileEnv): string {
  const cfg = env.cfg();
  const groups = new Map<string, string[]>();
  for (const c of env.codes) { const k = JSON.stringify({ ...cfg.get(id, c).params, ...over }); groups.set(k, [...(groups.get(k) ?? []), c]); }
  const paired = REFS[id].table === 'journal_entries' && env.paired();
  const parts = [...groups].map(([k, codes]) => {
    const sql = ruleSql(id, JSON.parse(k), env.today, groups.size > 1 ? codes : null, paired);
    // 알림처럼 전표 하나를 한 건으로 센다
    return paired ? `SELECT * FROM (SELECT x.*, row_number() OVER (PARTITION BY entity_code, ${voucherSql('ref_id')} ORDER BY pair_krw DESC) AS nth FROM (\n${sql}\n) x) WHERE nth = 1` : sql;
  });
  if (parts.length === 1) return parts[0];
  return parts.map((s, i) => `SELECT * FROM (\n${s}\n) g${i + 1}`).join('\nUNION ALL\n');
}

class Query {
  base: Base;
  env: CompileEnv;
  joins = new Set<string>();
  where: string[] = [];
  constructor(base: Base, env: CompileEnv) { this.base = base; this.env = env; if (base.where) this.where.push(base.where); }
  /** 답을 정하는 식으로 적어 둔다. 늘 거는 조건과 내역에 보이기만 하는 열은 비어 있어도 답이 달라지지 않아 적지 않는다 */
  use(...sql: (string | undefined)[]): void { for (const s of sql) if (s) this.env.reads?.add(s); }
  need(keys: string[] | undefined, shown?: true): void {
    for (const k of keys ?? []) { this.need(this.base.joins[k]?.needs, shown); this.joins.add(k); if (!shown) this.use(this.base.joins[k]?.sql); }
  }
  fill(sql: string, c?: CondUse): string {
    const n = c && (c.n ?? COND[c.key].n);
    this.use(sql.replace(/\{(?:h|span):([^}]+)\}/g, (all, col: string) => (all.startsWith('{h') ? `substr(${col}, 12)` : col)));
    return (c?.ge ? sql.replace(/([<>]) (?=date\(\{today\}, '-\{n\}|\{n\})/g, '$1= ') : sql).replace(/\{today\}/g, lit(this.env.today)).replace(/\{n\}/g, String(n ?? '')).replace(/\{span:([^}]+)\}/g, (_, col: string) => {
      const { from, to } = c?.span ?? { from: '', to: this.env.today };
      return from === to ? `${col} = ${lit(to)}` : from ? `${col} BETWEEN ${lit(from)} AND ${lit(to)}` : `${col} <= ${lit(to)}`;
    }).replace(/\{h:([\w.]+)\}/g, (_, col: string) => {
      const [from, to] = c?.h ?? [0, 24];
      const at = `substr(${col}, 12, 2)`;
      const h = (x: number): string => `'${String(x).padStart(2, '0')}'`;
      const span = [from > 0 ? `${at} >= ${h(from)}` : '', to < 24 ? `${at} < ${h(to)}` : ''].filter(Boolean);
      return `(substr(${col}, 12) > '00:00:00' AND ${from > to ? `(${span.join(' OR ')})` : span.join(' AND ')})`;
    });
  }
  dim(d: DimKey): Col {
    const c = this.base.dims[d];
    if (!c) throw new PlanError(`${this.base.noun} 자료는 ${DIMS[d].label}별로 나눌 수 없습니다. 다른 기준으로 바꾸어 물어봐 주세요.`);
    this.need(c.joins);
    // 시각 없이 날짜만 받은 것은 '시각 없음'으로 따로 보인다
    if (d === 'hour') this.use(this.base.date); else this.use(c.sql, c.key);
    if (d === 'assignee' && this.env.users.size) return { ...c, sql: `CASE ${c.sql} ${[...this.env.users].slice(0, 200).map(([id, name]) => `WHEN ${lit(id)} THEN ${lit(name)}`).join(' ')} END`, key: c.sql };
    return c;
  }
  /** 보일 값과 묶을 열쇠 */
  shown(d: DimKey): string { const c = this.dim(d); const b = BLANK[d]; return b && !isMaster(this.base, d) ? `coalesce(${c.sql}, '${b}')` : c.sql; }
  period(p: Period): void {
    const { date, dateType } = this.base;
    if (!date) return;
    this.use(date);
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

/** 전표 하나를 가리키는 값. 차변이나 대변이 여러 줄인 전표는 계정의 짝마다 한 행이다 */
const VOUCHER = `j.entity_code || '|' || ${voucherSql('j.je_no')}`;
/** 짝으로 나뉜 전표를 한 건으로 견줄 금액. 계정을 가리지 않고 물었으면 전표의 합계고, 가렸으면 그 전표에서 그 계정에 적힌 금액이다 */
function voucherMoney(x: Query, p: Plan): { sql: string; label: string } | null {
  if (x.base.table !== 'journal_entries' || !x.env.paired()) return null;
  if (!x.where.some((w) => /\ba[dc]\.|\bj\.account_/.test(w))) return { sql: voucherSum('j'), label: '전표 합계' };
  const n = p.names.find((y) => y.side);
  const code = n && `(SELECT account_code FROM accounts WHERE ${pick('account_name', n.names)})`;
  return { sql: voucherSum('j', n?.side === '양쪽' ? `(s.account_debit IN ${code} OR s.account_credit IN ${code})` : n?.side === '대변' ? 's.account_credit = j.account_credit' : 's.account_debit = j.account_debit'), label: '계정 합계' };
}
/** '케미칼보다 매출이 큰 법인'의 케미칼 값을 구할 조건. 뒤이은 '케미칼 빼고'나 '해외 법인만'은 표에 보일 것을 고르는 말이지 케미칼의 값을 바꾸는 말이 아니다 */
function rivalScope(p: Plan): Plan {
  const d = p.than?.dim;
  const rest = (x: { dim: DimKey }): boolean => x.dim !== d;
  return { ...p, dims: [], names: p.names.filter(rest), values: p.values.filter(rest), ...(d === 'entity' ? { entities: [], without: undefined, etype: undefined } : {}) };
}
/** 몇 곳만 보거나 표에 보일 것을 따로 골라 견줄 기준의 줄이 빠질 수 있는지. 그때는 견준 값을 줄마다 옆에 적는다 */
const besides = (p: Plan): boolean => !!p.than?.dim && (!!p.top || (p.than.dim === 'entity' ? !!(p.entities.length || p.without?.length || p.etype) : [...p.names, ...p.values].some((x) => x.dim === p.than?.dim)));
/** 계정을 차변과 대변의 어느 쪽에서 찾을지 */
const booked = (n: NameUse, side = n.side): string => (side === '양쪽' ? `(${booked(n, '차변')} ${n.not ? 'AND' : 'OR'} ${booked(n, '대변')})` : pick(`${side === '대변' ? 'ac' : 'ad'}.account_name`, n.names, n.not));
/** 전표를 고른 계정을 부르는 말 */
export const bookSay = (n: NameUse): string => `${n.names[0]} ${n.side && n.side !== '양쪽' ? n.side : '계정'}`;

/** 볼 법인을 고르는 조건 */
const placed = (p: Pick<Plan, 'entities' | 'etype'>, x: Query): string[] => {
  if (p.etype) x.need(['e']);
  return [...(p.entities.length ? [`${x.base.a}.entity_code IN (${p.entities.map(lit).join(', ')})`] : []), ...(p.etype ? [p.etype === 'KR' ? "e.country = 'KR'" : `e.entity_type = ${lit(p.etype)}`] : [])];
};
/** 조건을 뺄 것(skip)은 비중을 구할 때 분모에 남기려고 따로 뗀 조건이다 */
function filters(p: Plan, x: Query, m: Measure | undefined, period: Period | null, opt: { list?: boolean; skipConds?: boolean } = {}): void {
  const { base } = x;
  const still = (!opt.list || m?.key === 'headcount') && standing(m, p);
  const mw = opt.list && LIST_WHERE[base.table] && (!m || m.key === 'card') ? LIST_WHERE[base.table] : base.joins.cal ? null : still && period && period.to < x.env.today ? m?.then?.replace(/\{day\}/g, lit(period.to)) : m?.where;
  if (mw) x.where.push(x.fill(mw));
  x.need(m?.joins);
  x.where.push(...placed(p, x));
  if (p.without?.length) x.where.push(pick(`${base.a}.entity_code`, p.without, true));
  if (base.table === 'risk_scores') { const all = !p.dims.includes('process') && !p.values.some((v) => v.dim === 'process'); x.where.push(all ? "rs.process = 'ALL'" : "rs.process <> 'ALL'"); }
  if (period && !still) x.period(period);
  if (m?.latest && !p.dims.some(isTime) && base.date && !(period && monthOf(period.from) === monthOf(period.to))) {
    const col = base.date.split('.')[1];
    const inner = [...(PER_ENTITY_LATEST.has(base.table) ? [`z.entity_code = ${base.a}.entity_code`] : []), ...(base.table === 'kri_values' && m.where ? [m.where.replace(/kv\./g, 'z.')] : []),
      ...(period ? [base.dateType === 'month' ? `z.${col} BETWEEN ${lit(monthOf(period.from))} AND ${lit(monthOf(period.to))}` : `z.${col} BETWEEN ${lit(period.from)} AND ${lit(period.to)}`] : [])];
    x.where.push(`${base.date} = (SELECT MAX(z.${col}) FROM ${base.table} z${inner.length ? ` WHERE ${inner.join(' AND ')}` : ''})`);
  }
  if (!opt.skipConds) for (const w of condSql(p, x)) x.where.push(w);
  for (const n of p.names) {
    if (n.side) x.need(['ad', 'ac']);
    x.where.push(n.side ? booked(n) : pick(x.dim(n.dim).sql, n.names, n.not));
  }
  for (const l of p.limits) {
    if (l.on !== 'group' && l.on !== 'count') x.use(l.on === 'row' ? base.amount : m?.row);
    if (l.on === 'row') { if (!base.amount) throw new PlanError(`${base.noun} 자료에는 건별 금액이 없어 금액으로 고를 수 없습니다.`); x.where.push(limitSql(voucherMoney(x, p)?.sql ?? base.amount, l)); }
    if (l.on === 'value') { if (!m?.row) throw new PlanError(`${josa(m?.label ?? base.noun, '은', '는')} 한 건마다의 값이 아니라서 그 기준으로 고를 수 없습니다. '법인별'이나 '월별'처럼 나눌 기준을 함께 적어 주세요.`); x.where.push(limitSql(m.row, l)); }
  }
}

/** 그 값을 찾을 열. 뜻 사전에 따로 적지 않은 자료에서는 그 기준으로 나누는 열을 쓴다. 이 자료의 나라는 법인이 있는 나라라, 법인이 없는 나라를 말했으면 거래 상대의 나라를 물은 것일 수 있어 쓰지 않는다 */
export function valueOn(base: Base, v: Pick<ValueUse, 'dim' | 'value'>): { sql: string; joins?: string[] } | undefined {
  const col = base.dims[v.dim];
  return VALUES.find((w) => w.dim === v.dim && w.value === v.value && w.on[base.table])?.on[base.table] ?? (col && (v.dim !== 'country' || col.label) ? col : undefined);
}
/** 조건과 정해진 값. 같은 기준의 값이 여럿이면 하나라도 맞으면 된다 */
function condSql(p: Plan, x: Query): string[] {
  const out: string[] = [];
  const { table } = x.base;
  const noun = table.startsWith('rule:') ? `'${x.base.noun}'` : x.base.noun;
  for (const c of p.conds) {
    const on = COND[c.key].on[table];
    if (!on) throw new PlanError(`${noun} 자료에서는 '${c.say ?? condSay(c)}'에 맞는 것만 골라 볼 수 없습니다. 그 말을 빼거나 다른 자료로 물어봐 주세요.`);
    x.need(on.joins);
    if (on.sql) out.push(c.not ? `(${x.fill(on.sql, c)}) IS NOT TRUE` : x.fill(on.sql, c));
  }
  const by = new Map<string, { sql: string; not?: true; vs: (string | number)[] }>();
  const add = (sql: string, v: ValueUse): void => { const k = `${v.not ? '-' : ''}${sql}`; const g = by.get(k) ?? { sql, not: v.not, vs: [] }; g.vs.push(v.value); by.set(k, g); };
  for (const v of p.values) {
    const on = valueOn(x.base, v);
    if (!on) throw new PlanError(`${noun} 자료에서는 '${v.say}'만 골라 볼 수 없습니다. 그 말을 빼거나 다른 자료로 물어봐 주세요.`);
    x.need(on.joins);
    x.use(on.sql);
    add(on.sql, v);
  }
  for (const g of by.values()) out.push(pick(g.sql, g.vs, g.not));
  return out;
}

const canCount = (m: Measure, b: Base): boolean => m.sql.startsWith('SUM(') && m.format === 'krw' && b.dateType !== 'month' && !m.once && !m.rule && /SUM\([a-z0-9]+\.\w+\)/.test(m.sql);

/** 비중이 전체 가운데 이 조건의 몫을 묻는 것인지, 묶음마다의 몫을 묻는 것인지 */
export const shareOfCond = (p: Plan): boolean => p.share === true && (!!p.part || p.conds.length > 0 || p.values.length > 0) && (!p.dims.length || p.dims.every((d) => isTime(d) || d === 'entity' || d === 'country' || d === 'dept'));

/** 앞 때의 열쇠를 구하는 식 */
function lastKey(unit: DimKey, how: 'prev' | 'yoy', k: string): string {
  if (unit === 'day') return `date(${k}, '-1 ${how === 'yoy' ? 'year' : 'day'}')`;
  if (unit === 'week') return `date(${k}, '-${how === 'yoy' ? 364 : 7} days')`;
  if (how === 'yoy' || unit === 'year') return `(substr(${k}, 1, 4) - 1) || substr(${k}, 5)`;
  return unit === 'month' ? `strftime('%Y-%m', ${k} || '-01', '-1 month')` : `CASE substr(${k}, 7, 1) WHEN '1' THEN (substr(${k}, 1, 4) - 1) || '년 4분기' ELSE substr(${k}, 1, 6) || (substr(${k}, 7, 1) - 1) || '분기' END`;
}
/** 처음이나 끝의 때가 다 채워지지 않았으면 그 열쇠. 온전한 때와 견주면 줄어 보이므로 증감을 비운다 */
export function uneven(p: Plan, today: string): { first?: string; last?: string } {
  const unit = p.dims.find(isTime);
  const m = measuresOf(p)[0];
  if (!unit || unit === 'day' || !p.period || m.now || m.latest || (unit === 'month' && baseOf(p, m).dateType === 'month')) return {};
  const { from, to } = p.period;
  return { ...(timeStart(unit, timeKey(unit, from)) < from ? { first: timeKey(unit, from) } : {}), ...(to >= today || timeNext(unit, to) > addDays(to, 1) ? { last: timeKey(unit, to) } : {}) };
}
/** 앞선 때와 견준 차이와 증감률을 담는 열. 비율끼리는 빼기만 하고 %포인트로 적는다. tag는 여러 값을 나란히 견줄 때 앞에 붙는 이름 */
const shifts = (m: Measure, tag = ''): MeasureCol[] => [
  { name: `${tag}${m.ratio ? '차이' : '증감'}`, key: m.key, format: m.format === 'pct' ? 'num' : m.format, role: 'delta', label: `${tag}${m.format === 'pct' ? '차이(%포인트)' : m.ratio ? '차이' : '증감'}` },
  ...(m.ratio ? [] : [{ name: `${tag}증감률`, key: m.key, format: 'pct' as const, role: 'part' as const, label: `${tag}증감률` }]),
];
/** 때로 나눈 줄마다 앞 때의 값을 옆에 붙인다. 처음 줄도 견줄 수 있게 앞 때의 값은 한 칸 앞에서부터 온전하게 따로 구한다 */
function pace(p: Plan, env: CompileEnv): Compiled {
  const how = p.pace as 'prev' | 'yoy';
  const unit = p.dims.find(isTime) as DimKey;
  const period = p.period as Period;
  const plain: Plan = { ...p, pace: undefined };
  const now = build(plain, env, 'now');
  const start = timeStart(unit, timeKey(unit, addDays(timeStart(unit, timeKey(unit, period.from)), how === 'yoy' ? -366 : -1)));
  const wide = build({ ...plain, period: { ...period, from: [start, p.since ?? ''].sort()[1] } }, env, 'before');
  const [t, v] = [now.dims.find((d) => d.key === unit)?.name as string, now.measures[0]];
  const m = measuresOf(p)[0];
  const cut = Object.values(uneven(p, env.today));
  const full = (sql: string): string => (cut.length ? `CASE WHEN a.${q(t)} NOT IN (${cut.map(lit).join(', ')}) THEN ${sql} END` : sql);
  const diff = `a.${q(v.name)} - b.${q(v.name)}`;
  const added = shifts(m);
  const cols = [...now.dims.map((d) => d.name), ...now.measures.map((x) => x.name)].map((n) => `a.${q(n)}`);
  const by = p.rate && !m.ratio ? '증감률' : added[0].name;
  const best = !!p.top && p.dims.length === 1;
  const other = p.dims.length > 1;
  const sql = `WITH now AS (\n${now.body}\n), before AS (\n${wide.body}\n)\nSELECT ${[...cols, `${full(diff)} AS ${added[0].name}`, ...(m.ratio ? [] : [`${full(`100.0 * (${diff}) / nullif(b.${q(v.name)}, 0)`)} AS 증감률`])].join(', ')}\nFROM now a\nLEFT JOIN before b ON b.${q(t)} = ${lastKey(unit, how, `a.${q(t)}`)}${other ? ' AND b._id IS a._id' : ''}\nORDER BY ${best ? `${by} IS NULL, ${by} ${p.sort === 'delta_down' ? 'ASC' : 'DESC'}` : `${[t, ...(other ? [`${v.name} DESC`] : [])].map((x) => `a.${/ DESC$/.test(x) ? `${q(x.slice(0, -5))} DESC` : q(x)}`).join(', ')}`}\nLIMIT ${best ? p.top : 500}`;
  return { ...now, sql, body: undefined, limit: best ? p.top as number : 500, measures: [...now.measures, ...added], hints: { ...now.hints, ...Object.fromEntries(added.map((x) => [x.name, { format: x.format, label: x.label }])) } };
}

export function compile(asked: Plan, env: CompileEnv): Compiled {
  const c = asked.pace ? pace(asked, env) : build(asked, env);
  if (asked.base !== 'journal_entries' || !env.paired()) return c;
  // 여러 줄인 전표는 계정의 짝마다 한 행이라, 건수는 행이 아니라 전표번호로 센다
  const each = (sql: string): string => sql.replaceAll('AVG(j.amount_krw)', 'SUM(j.amount_krw) * 1.0 / COUNT(*)').replaceAll('COUNT(*)', `COUNT(DISTINCT ${VOUCHER})`)
    .replace(/SUM\(CASE WHEN ((?:(?! THEN ).)+) THEN 1 ELSE 0 END\)/g, `COUNT(DISTINCT CASE WHEN $1 THEN ${VOUCHER} END)`);
  const totals = c.totals && each(c.totals);
  const groups = c.groups ? { groups: each(c.groups) } : {};
  if (!c.measures.length) return { ...c, amountAt: undefined, totals, ...groups };
  // 한 전표에 계정이 여럿이면 계정마다 센 건수를 더해도 전체 건수가 되지 않는다
  return { ...c, sql: each(c.sql), totals, ...groups, ...(asked.dims.includes('account') && c.measures[0].format === 'int' ? { overlap: true } : {}) };
}

/** side는 앞 때와 견주려고 두 번 구할 때의 어느 쪽인지. 이름이 같은 거래처를 섞지 않게 번호를 함께 싣는다 */
function build(asked: Plan, env: CompileEnv, side?: 'now' | 'before'): Compiled {
  const p = seen(asked);
  const codes = env.codes.filter((c) => (!p.entities.length || p.entities.includes(c)) && !p.without?.includes(c));
  if (!codes.length && p.without?.length) throw new PlanError('말씀하신 법인을 빼면 볼 수 있는 법인이 남지 않습니다. 다른 법인이나 기준을 말씀해 주세요.');
  const wide = codes.length > 1;
  const ms = measuresOf(p);
  // 차변의 금액과 대변의 금액은 뜻이 달라 더한 값만 보이면 잘못 읽는다. 어느 쪽에 얼마인지 함께 보인다
  const book = p.names.find((n) => n.side === '양쪽' && !n.not);
  if (book && p.kind === 'agg' && ms.length === 1 && additive(ms[0])) ms[0] = { ...ms[0], parts: (['차변', '대변'] as const).map((side) => [`${side} ${ms[0].label}`, `coalesce(SUM(CASE WHEN ${booked(book, side)} THEN ${inner(ms[0])} ELSE 0 END), 0)`, ms[0].format]) };
  const hints: Compiled['hints'] = {};
  const withs: string[] = [];
  const ruleId = p.base.startsWith('rule:') ? p.base.slice(5) : null;
  if (ruleId) withs.push(`hits AS (\n${ruleCte(ruleId, p.rule?.id === ruleId ? p.rule.params : ms[0]?.rule?.params ?? {}, { ...env, codes })}\n)`);
  const head = (sql: string): string => (withs.length ? `WITH ${withs.join(',\n')}\n${sql}` : sql).replace(/\{today\}/g, lit(env.today));

  // ───── 내역 ─────
  if (p.kind === 'list') {
    const m = ms[0];
    const base = baseOf(p, m);
    const x = new Query(base, env);
    x.need(base.listJoins, true);
    filters(p, x, m, p.period, { list: true });
    const cols = [...base.list];
    if (wide && !p.entities.some((_, __, a) => a.length === 1)) cols.splice(base.date && cols[0].includes(base.date.split('.')[1]) ? 1 : 0, 0, 'e.short_name AS 법인');
    const extra = (sql: string, label: string, format: ValueFormat): void => { cols.splice(Math.max(2, cols.length - 1), 0, `${sql} AS ${q(label)}`); hints[label] = { format }; };
    if (m?.row && !cols.includes(m.row)) extra(/[*/]/.test(m.row) ? `round(${m.row})` : m.row, m.key === 'overdue_ar' ? '못 받은 금액' : m.label, m.format);
    for (const { key, not } of p.conds) { const v = COND[key].rival; if (v && !not) { extra(v.sql, v.label, 'krw'); extra(v.gap, '차이', 'krw'); } }
    // 알림을 누가 맡았는지 물었으면 담당자도 보여 준다. 이름은 다른 자료에 있어 평소에는 싣지 않는다
    if (p.who && base.dims.assignee) cols.splice(Math.max(2, cols.length - 1), 0, `${x.shown('assignee')} AS 담당자`);
    // 통화를 가려 물었으면 그 통화로 얼마였는지도 보여 준다
    const cur = p.values.some((v) => v.dim === 'currency') || p.conds.some((c) => c.key === 'foreign') ? CURRENCY.find(([t]) => t === base.table)?.[1] : undefined;
    if (cur && base.table !== 'fx_exposures') cols.splice(Math.max(2, cols.length - 1), 0, `${cur}.currency`, `${cur}.amount`);
    // 퇴직자는 퇴사한 순서로, 찾은 날로 고른 알림은 찾은 날과 함께 보인다
    if (base.date && !cols.some((c) => c.split(' AS ')[0] === base.date)) cols.unshift(base.date);
    const due = p.conds.some((c) => c.key.startsWith('overdue')) || m?.key === 'overdue_ar' || m?.key === 'late_inspection';
    const dueCol = { ap_invoices: 'i.due_date', ar_invoices: 'r.due_date', safety_inspections: 'sp.planned_date', risk_alerts: 'a.due_date', contracts: 'ct.end_date', purchase_orders: 'o.delivery_due' }[base.table];
    if (due && dueCol) extra(`CAST(julianday(${lit(env.today)}) - julianday(${dueCol}) AS INTEGER)`, '지난 날수', 'days');
    // 모은 값에 건 기준을 목록에서 빠뜨리면 조건을 흘려들은 답이 된다
    if (p.limits.some((l) => l.on === 'group' || l.on === 'count')) throw new PlanError("금액이나 횟수의 기준을 무엇마다 모은 값에 걸지 알지 못했습니다. '거래처별', '직원별'처럼 나눌 기준을 함께 적어 주세요.");
    const paired = voucherMoney(x, p);
    if (paired) { cols.splice(cols.indexOf('j.amount_krw') + 1, 0, `${paired.sql} AS ${q(paired.label)}`); hints[paired.label] = { format: 'krw' }; }
    const limit = Math.min(paired && p.top ? 1000 : p.top ?? LIST_LIMIT, 1000);
    const money = paired ? q(paired.label) : m?.row ?? base.amount;
    const date = base.date ? `${base.date} DESC` : null;
    const age = AGE[base.table] ?? base.date;
    x.use(p.sort === 'oldest' ? age : p.sort === 'desc' || p.sort === 'asc' ? m?.row ?? base.amount : '');
    // 비율 지표의 금액은 매출이나 부채 총액이라 거래 금액과 견주면 늘 맨 앞에 온다
    const order = p.sort === 'oldest' && age ? age : p.sort === 'recent' || !money ? (base.order && p.sort !== 'recent' && !m?.date ? base.order : date) : p.sort === 'desc' ? `${base.table === 'risk_alerts' ? "a.ref_type = 'kri', " : ''}${money} DESC` : p.sort === 'asc' ? `${money}` : base.order ?? date;
    // 전표를 몇 건만 물었으면 줄이 아니라 전표를 그만큼 고른다
    if (paired && p.top) x.where.push(`${VOUCHER} IN (\n    SELECT ${VOUCHER} ${x.from().replace(/\n/g, ' ')}${x.cond().replace(/\n\s*/g, ' ')}\n    GROUP BY 1 ORDER BY ${(order ?? '1').replace(q(paired.label), paired.sql)} LIMIT ${p.top}\n  )`);
    const sql = head(`SELECT ${cols.join(', ')}\n${x.from()}${x.cond()}\nORDER BY ${order ?? cols[0].split(' AS ')[0]}${paired ? ', j.je_no' : ''}\nLIMIT ${limit}`);
    const t = new Query(base, env);
    filters(p, t, m, p.period, { list: true });
    // 알림의 금액은 같은 거래가 겹치고 비율형 지표의 잔액도 섞여 있어 그대로 더하지 않는다
    const sum = !money || !base.amount || base.table === 'risk_alerts' ? null : m?.row && m.format === 'krw' && !m.ratio ? m.row : base.amount;
    const amountAt = cols.findIndex((c) => c.split(' AS ')[0] === sum);
    return { sql, hints, dims: [], measures: [], limit, ...(amountAt >= 0 ? { amountAt } : {}), totals: head(`SELECT COUNT(*) AS n${sum ? `, SUM(${sum}) AS total` : ''}\n${t.from()}${t.cond()}`), ...(p.topPct ? { groups: head(`SELECT COUNT(*) AS n\n${t.from()}${t.cond()}`) } : {}) };
  }

  // ───── 합계 ─────
  const dims: Compiled['dims'] = p.dims.map((key) => ({ key, name: dimLabel(baseOf(p, ms[0]), key) }));
  const cols: MeasureCol[] = [];
  const main = ms[0];
  if (p.than && !p.than.dim && !p.than.avg && ms.length < 2) throw new PlanError("무엇과 견줄지 알지 못했습니다. '매입이 매출보다 큰 법인'처럼 두 값을 나란히 적어 주세요.");
  const ofCond = shareOfCond(p) && additive(main);
  /** 비중에서 나뉘는 쪽. 조건에 맞는 것의 합이고, 조건이 없으면 몫을 물은 법인의 합이다 */
  const portion = (x: Query): string => `SUM(CASE WHEN ${(p.part ? placed(p.part, x) : condSql(p, x)).map((w) => (/ OR /.test(w) ? `(${w})` : w)).join(' AND ')} THEN ${inner(main)} ELSE 0 END)`;
  // 계정 아이디는 법인끼리 겹칠 수 있다. 계정과목은 온 그룹이 함께 쓴다
  const local = wide && p.dims.some((d) => DIMS[d].local || (d === 'account' && baseOf(p, main).dims.account?.key?.includes('entity_code'))) && !p.dims.includes('entity');
  const sameWhere = ms.every((m) => m.base === main.base && m.where === main.where && m.date === main.date && !!m.now === !!main.now && !m.once) && !p.compare;
  const time = p.dims.filter(isTime);
  const others = p.dims.filter((d) => !isTime(d));

  const block = (m: Measure, period: Period | null): { x: Query; keys: string[]; shown: string[] } => {
    const plain = baseOf({ ...p, base: ruleId ? p.base : m.base }, m);
    const base = time.length && period && standing(m, p) ? calendar(plain, m, stops(period, time[0])) : plain;
    const x = new Query(base, env);
    const shown = p.dims.map((d) => x.shown(d));
    if (local) { x.need(['e']); shown.push('e.short_name'); }
    const keys = p.dims.flatMap((d) => { const c = x.dim(d); return [...(c.key ? c.key.split(', ') : []), c.sql]; });
    if (local) keys.push('e.short_name');
    filters(p, x, m, period, { skipConds: ofCond });
    x.use(m.sql, m.once?.row, ...(m.parts ?? []).map(([, sql]) => sql));
    return { x, keys: [...new Set(keys)], shown };
  };
  /** 값이 많은 기준을 날짜와 함께 볼 때는 큰 것 몇 개만 남긴다 */
  const narrow = (m: Measure, period: Period | null, x: Query): void => {
    if (side === 'before' || p.lap || !time.length || others.length !== 1 || ['entity', 'country', 'etype', 'severity', 'process', 'source', 'weekday'].includes(others[0])) return;
    const y = block(m, period);
    const key = y.x.dim(others[0]);
    const k = key.key ?? key.sql;
    y.x.where.push(`${key.sql} IS NOT NULL`);
    x.where.push(`(${k}) IN (\n    SELECT ${k} ${y.x.from().replace(/\n/g, ' ')}${y.x.cond().replace(/\n\s*/g, ' ')}\n    GROUP BY ${k} ORDER BY ${m.sql} ${p.sort === 'asc' ? 'ASC' : 'DESC'} LIMIT ${p.top ?? 5}\n  )`);
  };
  const names = [...dims.map((d) => d.name), ...(local ? ['법인'] : [])];
  const idOf = (c: Col): string => (c.key ? c.key.split(', ').join(" || '|' || ") : c.sql);
  const put = (c: MeasureCol): string => { cols.push(c); hints[c.name] = { format: c.format, label: c.label }; return q(c.name); };
  let body: string;
  let orderBy = '';
  /** '상위 5개 달'처럼 시간 기준만 두고 순위를 물었을 때 */
  const bestTimes = !!p.top && !others.length;
  const having = p.limits.filter((l) => l.on === 'group' || l.on === 'count');
  const wanted = p.sort === 'asc' ? 'ASC' : 'DESC';
  // 둘을 견주었으면 값이 큰 순서가 아니라 차이가 큰 순서로 세운다. 어느 쪽이 큰지로 고르지 않았으면 차이의 크기만 본다
  const rank = (name: string): string => `${p.gap ? (p.than ? '차이' : 'abs(차이)') : q(name)} ${wanted}`;
  const beats = p.sort === 'asc' ? '<' : '>';
  /** '전자보다 큰'의 전자. 그 값을 같은 조건으로 구해 견준다 */
  const rival = (x: Query, m: Measure): { own: string; value: string } => {
    const key = p.than?.dim === 'entity' ? `${x.base.a}.entity_code` : x.dim(p.than?.dim as DimKey).sql;
    const y = new Query(x.base, env);
    filters(rivalScope(p), y, m, p.period);
    if (p.than?.dim !== 'entity') y.dim(p.than?.dim as DimKey);
    y.where.push(`${key} = ${lit(p.than?.value as string)}`);
    return { own: `${key} = ${lit(p.than?.value as string)}`, value: `(\n    SELECT ${m.sql} ${y.from().replace(/\n/g, ' ')}${y.cond().replace(/\n\s*/g, ' ')}\n  )` };
  };
  /** 기준이 된 줄을 빼고 고른 것만 세는 식 */
  let picked = '';

  if (sameWhere) {
    const { x, keys, shown } = block(main, p.period);
    narrow(main, p.period, x);
    for (const m of ms) { x.need(m.joins); x.use(m.sql); }
    const select = shown.map((s, i) => `${s} AS ${q(names[i])}`);
    if (ofCond) {
      const own = portion(x);
      const part = put({ name: `해당 ${main.label}`, key: main.key, format: main.format, role: 'part', label: `해당 ${main.label}` });
      select.push(`${own} AS ${part}`, `${main.sql} AS ${put({ name: `전체 ${main.label}`, key: main.key, format: main.format, role: 'part', label: `전체 ${main.label}` })}`);
      const name = put({ name: '비중', key: main.key, format: 'pct', role: 'main', label: '비중' });
      select.push(`100.0 * ${own} / ${main.sql} AS ${name}`);
    } else {
      for (const m of ms) select.push(`${m.sql} AS ${put({ name: m.label, key: m.key, format: m.format, role: 'main', label: m.label })}`);
      if (p.share && additive(main) && others.length) select.push(`100.0 * ${main.sql} / SUM(${main.sql}) OVER (${time.length ? `PARTITION BY ${x.dim(time[0]).sql}` : ''}) AS ${put({ name: '비중', key: main.key, format: 'pct', role: 'share', label: '비중' })}`);
      if (ms.length === 1 && main.parts) for (const [label, sql, format] of main.parts) select.push(`${sql} AS ${put({ name: label, key: main.key, format, role: 'part', label })}`);
      else if (ms.length === 1 && !p.share && others.length && (!time.length || p.lap) && canCount(main, x.base)) select.push(`COUNT(*) AS ${put({ name: '건수', key: main.key, format: 'int', role: 'part', label: '건수' })}`);
    }
    if (p.gap && ms.length === 2) select.push(`${ms[0].sql} - ${ms[1].sql} AS ${put({ name: '차이', key: main.key, format: main.format, role: 'part', label: '차이' })}`);
    if (side && others.length) select.push(`${idOf(x.dim(others[0]))} AS _id`);
    const hav = having.map((l) => limitSql(l.on === 'count' ? 'COUNT(*)' : main.sql, l));
    const table = (all: string[]): string => `SELECT ${select.join(', ')}\n${x.from()}${x.cond()}${keys.length ? `\nGROUP BY ${keys.join(', ')}` : ''}${all.length ? `\nHAVING ${all.join(' AND ')}` : ''}`;
    if (p.than?.dim) {
      const { own, value } = rival(x, main);
      const wins = `${main.sql} ${beats} ${additive(main) ? `coalesce(${value}, 0)` : value}`;
      if (besides(p)) select.push(`${value} AS ${put({ name: '견준 값', key: main.key, format: main.format, role: 'part', label: '견준 값' })}`);
      picked = table([...hav, wins]);
      // 견준 값을 볼 수 있게 기준이 된 줄도 남긴다
      hav.push(besides(p) ? wins : `(${own} OR ${wins})`);
    } else if (p.than && !p.than.avg) hav.push(`${main.sql} ${beats} ${ms[1].sql}`);
    body = table(hav);
    if (p.than?.avg) {
      // 묶음마다의 값을 구한 뒤 그 값들의 평균을 옆에 붙이고, 평균을 넘는 것만 남긴다
      const label = '평균';
      put({ name: label, key: main.key, format: main.format, role: 'part', label });
      body = `SELECT * FROM (\nSELECT g.*, AVG(g.${q(main.label)}) OVER () AS ${q(label)} FROM (\n${body}\n) g\n) h\nWHERE ${q(main.label)} ${beats} ${q(label)}`;
      orderBy = rank(main.label);
    } else if (dims.length) {
      const natural = p.dims.filter((d) => isTime(d) || (ORDERED.includes(d) && !p.sort && !p.top)).map((d) => x.dim(d).key ?? x.dim(d).sql);
      // 때마다 모아 기준을 넘은 것을 고를 때는 많이 넘은 것부터 본다
      const often = p.lap && having.some((l) => l.on === 'count') && !having.some((l) => l.on === 'group') && cols.some((k) => k.name === '건수');
      orderBy = p.lap ? [...(often ? [rank('건수')] : []), rank(main.label)].join(', ') : [...(!bestTimes && (time.length || !p.sort) ? natural : []), rank(ofCond ? '비중' : main.label)].join(', ');
    }
  } else {
    // 표나 기간이 다른 값은 따로 구해 같은 기준끼리 붙인다
    const pieces: { m: Measure; period: Period | null; col: MeasureCol }[] = [];
    if (p.compare && p.period) {
      const before = rivalOf(p);
      const [a, b] = [periodShort(p.period), periodShort(before)];
      for (const m of ms) {
        const tag = ms.length > 1 ? `${m.label} ` : '';
        pieces.push({ m, period: p.period, col: { name: `${tag}${a}`, key: m.key, format: m.format, role: 'main', label: `${tag}${a}` } });
        pieces.push({ m, period: before, col: { name: `${tag}${b}`, key: m.key, format: m.format, role: 'prev', label: `${tag}${b}` } });
      }
    } else for (const m of ms) pieces.push({ m, period: m.now && p.assumed && !time.length ? null : p.period, col: { name: m.label, key: m.key, format: m.format, role: 'main', label: m.label } });
    const n = names.length;
    const parts = pieces.map(({ m, period }, i) => {
      const { x, keys, shown } = block(m, period);
      if (i === 0 || !time.length) narrow(m, period, x);
      const ids = p.dims.map((d) => idOf(x.dim(d)));
      const vals = pieces.map((_, j) => `${j === i ? (m.once ? 'SUM(once_krw)' : m.sql) : 'NULL'}${i === 0 ? ` AS v${j + 1}` : ''}`);
      const lead = (a: string[], b: string[]): string[] => [...a.map((s, j) => `${s}${i === 0 ? ` AS d${j + 1}` : ''}`), ...b.map((s, j) => `${s}${i === 0 ? ` AS k${j + 1}` : ''}`)];
      if (m.once) {
        const inn = [...shown.map((s, j) => `${s} AS s${j + 1}`), ...ids.map((s, j) => `${s} AS t${j + 1}`), `${m.once.row} AS once_krw`];
        return `  SELECT ${[...lead(shown.map((_, j) => `s${j + 1}`), ids.map((_, j) => `t${j + 1}`)), ...vals].join(', ')}\n  FROM (SELECT ${inn.join(', ')}\n    ${x.from().replace(/\n/g, '\n    ')}${x.cond().replace(/\n/g, '\n    ')}\n    GROUP BY ${[...keys, ...m.once.by.split(', ')].join(', ')}) o${dims.length ? `\n  GROUP BY ${[...shown.map((_, j) => `s${j + 1}`), ...ids.map((_, j) => `t${j + 1}`)].join(', ')}` : ''}`;
      }
      return `  SELECT ${[...lead(shown, ids), ...vals].join(', ')}\n  ${x.from().replace(/\n/g, '\n  ')}${x.cond().replace(/\n/g, '\n  ')}${keys.length ? `\n  GROUP BY ${keys.join(', ')}` : ''}`;
    });
    const select = names.map((d, i) => `d${i + 1} AS ${q(d)}`);
    const val = (j: number): string => {
      const v = `MAX(v${j + 1})`;
      if (pieces[j].m.ratio || pieces[j].m.latest) return v;
      const at = p.dims.indexOf('entity') + 1;
      const unsent = at ? p.blank?.[pieces[j].m.key] ?? [] : [];
      return unsent.length ? `CASE WHEN MAX(k${at}) IN (${unsent.map(lit).join(', ')}) THEN ${v} ELSE coalesce(${v}, 0) END` : `coalesce(${v}, 0)`;
    };
    pieces.forEach((x, j) => { select.push(`${val(j)} AS ${put(x.col)}`); });
    const tag = ms.length > 1 ? `${main.label} ` : '';
    if (p.compare && p.period) ms.forEach((m, i) => {
      const [now, then] = [val(2 * i), val(2 * i + 1)];
      const [delta, rate] = shifts(m, tag && `${m.label} `);
      select.push(`${now} - ${then} AS ${put(delta)}`);
      if (rate) select.push(`100.0 * (${now} - ${then}) / nullif(MAX(v${2 * i + 2}), 0) AS ${put(rate)}`);
    });
    if (side && others.length) select.push(`k${p.dims.indexOf(others[0]) + 1} AS _id`);
    if (p.gap && ms.length === 2) select.push(`${val(0)} - ${val(1)} AS ${put({ name: '차이', key: main.key, format: main.format, role: 'part', label: '차이' })}`);
    const having2 = having.map((l) => limitSql(val(0), l));
    if (p.than?.dim || p.than?.avg) throw new PlanError(`${josa(main.label, '은', '는')} 하나를 기준으로 견주어 고를 수 없습니다. 견줄 것을 '전자, 케미칼'처럼 나란히 적어 물어봐 주세요.`);
    if (p.than) having2.push(`${val(0)} ${beats} ${val(1)}`);
    const group = [...names.map((_, i) => `d${i + 1}`), ...dims.map((_, i) => `k${i + 1}`)];
    body = `SELECT ${select.join(', ')}\nFROM (\n${parts.join('\n  UNION ALL\n')}\n) z${n ? `\nGROUP BY ${group.join(', ')}` : ''}${having2.length ? `\nHAVING ${having2.join(' AND ')}` : ''}`;
    if (n) {
      const natural = p.dims.map((d, i) => (isTime(d) || (ORDERED.includes(d) && !p.sort && !p.top) ? `k${i + 1}` : '')).filter(Boolean);
      const delta = p.sort === 'delta_up' || p.sort === 'delta_down';
      const byRate = !!p.rate && !main.ratio;
      const by = q(`${tag}${byRate ? '증감률' : main.ratio ? '차이' : '증감'}`);
      orderBy = [...(!bestTimes && (time.length || !p.sort) ? natural : []), ...(delta ? [...(byRate ? [`${by} IS NULL`] : []), `${by} ${p.sort === 'delta_up' ? 'DESC' : 'ASC'}`] : [rank(cols[0].name)])].join(', ');
    }
  }
  const limit = p.lap ? p.top ?? 1000 : time.length && !bestTimes ? 500 : p.top ? p.top : (p.sort && !p.limits.length && !p.than && others.some((d) => (DIMS[d].local && !FEW.has(d)) || d === 'merchant' || d === 'account') ? 10 : 100);
  const sql = head(`${body}${dims.length ? `\nORDER BY ${orderBy}\nLIMIT ${limit}` : ''}`);

  // 자르기 전의 합계. 더할 수 없는 비율도 같은 식으로 전체 값을 구한다
  let totals: string | null = null;
  if (dims.length && !main.perEntity && main.key !== 'risk_score' && !main.once && !having.length && !p.than && !((main.latest || standing(main, p)) && time.length)) {
    const x = new Query(baseOf({ ...p, base: ruleId ? p.base : main.base }, main), env);
    // 상대가 적힌 알림만 세었으면 전체도 그런 알림의 수다
    for (const d of p.dims) if (x.base.dims[d]?.quiet) x.dim(d);
    filters({ ...p, dims: [] }, x, main, main.now && p.assumed && !time.length ? null : p.period, { skipConds: ofCond });
    totals = head(`SELECT COUNT(*) AS n, ${ofCond ? `100.0 * ${portion(x)} / ${main.sql}` : main.sql} AS total\n${x.from()}${x.cond()}`);
  }
  // '줄어든 부서'를 큰 것부터 몇 곳만 보일 때도 모두 몇 곳인지 센다
  const shift = !p.rate && cols.find((x) => x.role === 'delta');
  const moved = dims.length && !p.top && !p.topPct && shift && (p.sort === 'delta_up' || p.sort === 'delta_down') ? `\nWHERE ${q(shift.name)} ${p.sort === 'delta_up' ? '>' : '<'} 0` : '';
  return { sql, ...(side ? { body: head(body) } : {}), hints, dims: [...dims, ...(local ? [{ key: 'entity' as DimKey, name: '법인' }] : [])], measures: cols, limit, totals, ...(moved || (dims.length && (p.topPct || (!p.top && !p.lap && (p.than || p.limits.length > 0)))) ? { groups: head(`SELECT COUNT(*) AS n FROM (\n${picked || body}\n) g${moved}`) } : {}) };
}

/** 묶은 기준과 결과의 모양에 맞는 차트 */
export function chartFor(p: Plan, c: Compiled, r: ResultSet): ChartSpec {
  const mains = c.measures.filter((m) => m.role === 'main' || m.role === 'prev');
  if (p.kind === 'list' || !r.rows.length) return { type: 'table' };
  const first = mains[0];
  if (!p.dims.length) return { type: 'number', y: c.measures.slice(0, 4).map((m) => m.name), format: first.format };
  const y = mains.filter((m) => m.format === first.format).slice(0, 4).map((m) => m.name);
  if (p.lap) return { type: 'table' };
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
