// 조회 결과로 답 문장을 쓰고, 이어서 물어볼 만한 질문을 고른다. 숫자는 모두 결과에서 계산한다.
import type { ResultSet, ValueFormat } from '../types.ts';
import type { ResultColumn } from '../api/contract.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { fillLogic } from '../detect/config.ts';
import type { DetectConfig } from '../detect/config.ts';
import { dateKo, dateTimeKo, dec, int, josa, monthKo, pct, show, won } from '../format.ts';
import { voucherNo } from '../dict/voucher.ts';
import { BASES, COND, DIMS, MEASURES } from './semantic.ts';
import type { DimKey, Measure } from './semantic.ts';
import { AGE, DUE, LIST_LIMIT, NOUN, additive, baseOf, bookSay, condSay, contractState, dimLabel, exceptOf, measureOf, measuresOf, plainKey, shareOfCond, standing, uneven } from './compile.ts';
import type { Compiled } from './compile.ts';
import { RULE_WORDS, ruleDay } from './rules.ts';
import { isTime, rivalOf, seen, timeKey, unpart } from './plan.ts';
import type { Limit, PerUnit, Plan } from './plan.ts';
import { isPartial, periodText } from './period.ts';
import { BEFORE, sideKeys } from './versus.ts';
import { oneSay } from './each.ts';
import { madeSay } from './made.ts';
import type { IdleKey, MadeKey } from './made.ts';

export interface AnswerEnv {
  today: string;
  /** 법인 코드와 짧은 이름 */
  names: Map<string, string>;
  /** 볼 수 있는 범위를 부르는 말 */
  scope: string;
  cfg: () => DetectConfig;
}
export interface Total { n: number; total: number | null }
/** 기준에 맞는 것이 없을 때 보일 가장 가까운 것 하나 */
export interface Near { plan: Plan; result: ResultSet; cols: ResultColumn[] }

/** 이 자료를 사람이나 부서로 나누면 누구인지. 지급액을 부서로 나누면 돈을 쓴 부서가 아니라 지급을 작성한 사람의 부서다 */
const DOER: Record<string, string> = {
  payments: '지급을 작성한 사람', ap_invoices: '송장을 입력한 사람', journal_entries: '전표를 작성한 사람', bank_transactions: '이체를 등록한 사람', purchase_orders: '발주를 요청한 사람', inventory_adjustments: '조정을 작성한 사람', goods_receipts: '입고를 검수한 사람', vendor_changes: '정보를 바꾼 사람',
};
/** 그 부서가 돈을 쓴 부서가 아닌 자료 */
const DESK = new Set(['payments', 'ap_invoices', 'journal_entries', 'bank_transactions']);
/** 비율과 함께 보이는 분자와 분모를 세는 말. 사람은 명, 물건과 계정은 개, 나머지는 건 */
const partUnit = (label: string, f: ValueFormat): string | undefined => (/수량|계정/.test(label) ? '개' : f !== 'int' ? undefined : /참석자|인원|직원/.test(label) ? '명' : '건');
/** '법인당 매출'에서 나눌 대상. 기간으로도 나눈 값이면 안쪽에 들어 있다 */
const oneOf = (key: string): DimKey | undefined => /(?:^|:)each:(\w+):/.exec(key)?.[1] as DimKey | undefined;
/** '거래처당 건수', '월평균 건수'처럼 무엇을 셌는지 빠진 이름에 그 이름을 넣는다 */
const counted = (m: Measure, noun: string): string => (/(?:^|:)count:/.test(m.key) && !m.key.startsWith('count:') ? m.label.replace(/건수$/, `${nounOf(m, noun)} 건수`) : m.label);
/** 문장에 쓰는 값. 금액은 억과 만으로 줄여 읽는다 */
export function say(v: unknown, f: ValueFormat, unit?: string): string {
  if (v == null) return '없음';
  if (typeof v !== 'number') return f === 'date' ? dateKo(String(v)) : f === 'datetime' ? dateTimeKo(String(v)) : f === 'month' ? monthKo(String(v)) : String(v);
  if (f === 'krw') return won(v);
  if (f === 'pct') return pct(v);
  if (f === 'int') return `${int(v)}${unit ?? '건'}`;
  if (f === 'num') return `${dec(v, 1)}${unit ?? ''}`;
  return show(v, f);
}
const name = (v: unknown, d: DimKey): string => (v == null || v === '' ? `${DIMS[d].label} 정보가 없는 건` : d === 'month' ? monthKo(String(v)) : d === 'day' ? dateKo(String(v)) : d === 'week' ? `${dateKo(String(v))}에 시작한 주` : d === 'weekday' ? `${String(v)}요일` : String(v));
/** 'A과 B' */
/** 괄호로 끝나면 조사는 괄호 앞말에 맞춘다: '이번 달(12월 1일부터)과' */
const and = (a: string, b: string): string => { const head = a.replace(/\([^)]*\)$/, ''); return `${a}${josa(head, '과', '와').slice(head.length)} ${b}`; };
const topic = (w: string): string => josa(w, '은', '는');
/** 큰 쪽(low면 작은 쪽)을 부르는 말. noun이면 이름 앞에 붙는 모양이다 */
function bigger(x: Measure, low: boolean, noun: boolean): string {
  const g = x.format;
  const rate = g === 'pct' || (g === 'num' && !/^SUM\([^/]*\)$/.test(x.sql));
  const [a, b] = g === 'days' ? (low ? ['짧은', '짧습니다'] : ['긴', '깁니다']) : rate ? (low ? ['낮은', '낮습니다'] : ['높은', '높습니다']) : g === 'krw' && noun ? (low ? ['작은', ''] : ['큰', '']) : low ? ['적은', '적습니다'] : ['많은', '많습니다'];
  return noun ? a : b;
}
const subject = (w: string): string => josa(w, '이', '가');
/** 더해서 뜻이 있는 값인지 */
const additiveSql = (m: Measure): boolean => /^SUM\([^/]*\)$/.test(m.sql) && !m.ratio;
const measureUnit = (m: Measure, p: Plan): string => m.unit ?? (m.key.endsWith('count') || m.sql === 'COUNT(*)' ? (BASES[m.base] ?? baseOf(p, m)).unit : m.format === 'num' ? '' : '건');

// ───── 질문을 다시 쓰기 ─────
/** 해석기가 그대로 알아듣는 조건 이름 */
const COND_SAY: Record<string, string> = {
  vendor_made: '{when} 등록한 거래처의', customer_made: '{when} 등록한 고객의', contract_made: '{when} 체결한 계약의', emp_made: '{when} 입사한 직원의', vendor_idle: '{when} 거래가 없는 거래처의', customer_idle: '{when} 거래가 없는 고객의', vendor_active: '{when} 거래가 있는 거래처의', customer_active: '{when} 거래가 있는 고객의',
  clock: '{h}', dup_invoice: '송장번호가 중복된', injury: '산재', workday: '평일', unsettled_n: '{n}일 넘은 미정산', no_contract: '계약번호가 없는', paid_late: '지급 기일보다 {n}일 넘게 늦게 지급한', paid_early: '지급 기일보다 {n}일 넘게 먼저 지급한', collected_late: '회수 기일보다 {n}일 넘게 늦게 수금한', auto_renew: '자동 갱신', late_report: '{n}일 넘게 늦게 보고한', hired: '입사한', parental_now: '육아휴직 중인', on_leave: '휴가 중인',
  night: '심야', dawn: '새벽', weekend: '주말', holiday: '휴일', public_holiday: '공휴일', abroad: '해외에서', domestic: '국내에서', no_receipt: '영수증이 없는', unsettled: '미정산', no_approval: '승인 없는', overdue: '기한이 지난', overdue_n: '기한이 {n}일 넘게 지난',
  new_vendor: '신규 거래처', new_customer: '신규 고객', vendor_abroad: '해외 거래처', vendor_domestic: '국내 거래처', customer_abroad: '해외 고객', customer_domestic: '국내 고객', closed_vendor: '휴폐업한 거래처', related: '특수관계자', subcontract: '하도급', manual: '수기', reversal: '역분개', resigned: '퇴직자', flagged: '확인할', open_alert: '미해결', working: '처리 중인', closed_alert: '종결된',
  ai_found: 'AI가 찾은', rule_found: 'Rule 지표가 찾은', no_po: '발주가 있는', expiring: '{n}일 안에 만료되는', ends: '끝나는', ended: '만료된', fresh: '신규', foreign: '외화', no_invoice: '송장 없는', due_in: '{n}일 안에 기한이 돌아오는', due_open: '기한이 돌아오는', self_approved: '작성자와 승인자가 같은', no_memo: '적요가 비어 있는', active_account: '활성', unused_account: '{n}일 넘게 로그인하지 않은', disposed: '처분한', cheap_sale: '장부가보다 싸게 판', open_advance: '정리 안 된 가지급금', advance: '가지급금', has_defect: '불합격',
};
const limitSay = (l: Limit): string => {
  if (l.max === 0 && l.maxStrict) return '적자인';
  if (l.min === 0 && l.minStrict) return '흑자인';
  const v = (n: number): string => (l.kind === 'krw' ? won(n) : l.kind === 'pct' ? `${n}%` : l.kind === 'hours' ? `${n}시간` : l.kind === 'int' ? `${int(n)}건` : `${n}점`);
  if (l.min != null && l.max != null) return l.maxStrict ? `${v(l.min)} 이상 ${v(l.max)} 미만` : `${v(l.min)}에서 ${v(l.max)}`;
  return l.min != null ? `${v(l.min)} ${l.minStrict ? '넘는' : '이상'}` : `${v(l.max as number)} ${l.maxStrict ? '미만' : '이하'}`;
};
/** 뒤에 이름이 올 때의 모양: '70점 이상인 법인' */
const limitOf = (l: Limit): string => limitSay(l).replace(/(이상|이하|미만)$/, '$1인').replace(/^(\S.*에서 \S.*[^인])$/, '$1인');
/** 건별로 견준 값의 이름. 그런 건을 셀 때도 무엇이 넘었는지는 처음 값의 이름으로 부른다 */
const rowLabel = (m: Measure): string => (/^(?:count|heads):/.test(m.key) ? MEASURES[plainKey(m.key)].label : m.label);
const REVENUE = /^(sales|fin_sales)$/;

/** 풀어 낸 뜻을 사람이 물을 법한 한 줄로 쓴다. 이 글을 다시 물으면 같은 뜻으로 풀린다 */
const LAST_SAY: Partial<Record<DimKey, string>> = { day: '전일', week: '전주', month: '전월', quarter: '전분기' };
const LAP_SAY: Record<PerUnit, string> = { day: '하루에', week: '한 주에', month: '한 달에', quarter: '한 분기에', year: '한 해에' };
export function renderQuestion(plan: Plan, env: Pick<AnswerEnv, 'names'>): string {
  const p = unpart(plan);
  const rule = p.base.startsWith('rule:') ? INDICATOR[p.base.slice(5)] : null;
  const m = measuresOf(p)[0] as Measure | undefined;
  const base = baseOf(p, m);
  const out: string[] = [];
  if (p.period && !p.assumed) out.push(p.compare === 'with' && p.against ? and(p.against.say, p.period.say) : p.period.say);
  if (p.by) out.push({ found: '새로 찾은', closed: '종결한', entered: '입력한', signed: '체결한' }[p.by]);
  if (p.etype) out.push(p.etype === 'KR' ? '국내 법인' : p.etype === 'OVERSEAS' ? '해외 법인' : '');
  if (p.without?.length) out.push(`${p.without.map((c) => env.names.get(c) ?? c).join(', ')} 빼고`);
  if (p.entities.length && !/^only:entity=/.test(p.measures[0] ?? '')) out.push(p.entities.map((c) => env.names.get(c) ?? c).join(', '));
  for (const x of exceptOf(p)) out.push(`${x} 빼고`);
  for (const n of p.names) if (!n.not) out.push(n.dim === 'account' && p.base === 'journal_entries' ? bookSay(n) : n.names.length === 1 ? n.names[0] : n.say);
  // '올해 등록한 거래처의 올해 매입액'은 '올해 신규 거래처의 매입액'이라고 쓴다
  const both = (c: Plan['conds'][number]): boolean => !!c.span && !!p.period && !p.assumed && c.span.from === p.period.from && c.span.to === p.period.to;
  for (const c of p.conds) if (!c.not && !(p.by === 'closed' && c.key === 'closed_alert')) out.push(both(c) && /^(?:vendor|customer)_made$/.test(c.key) ? (c.key === 'vendor_made' ? '신규 거래처의' : '신규 고객의') : condSay(c, COND_SAY[c.key]).replace(' 사이', '까지'));
  // '수기 자동 구분별 전표 건수'라고 이어 쓰면 둘 다인 전표로 읽힌다
  const pair = p.kind === 'agg' && p.dims.length === 1 && p.measures.length === 1 && !p.compare && !p.share && !p.top && !p.topPct && !p.limits.length ? p.values.filter((v) => !v.not && v.dim === p.dims[0]) : [];
  const two = pair.length === 2 ? pair : [];
  out.push(...gradeSay(p.values.filter((v) => !v.not && graded(v) && !two.includes(v))));
  for (const v of p.values) if (!v.not && !graded(v) && !two.includes(v)) out.push(v.say);
  const { days, min_krw } = p.rule?.params ?? {};
  const told = rule ? [days != null ? `${days}일 ${rule.logic.includes('{days}일 안') ? '안에' : '넘은'}` : '', min_krw != null ? (Number(min_krw) ? `${won(Number(min_krw))} 이상` : '모든') : ''].filter(Boolean).join(' ') : '';
  // '1인당 접대비 3만 원 넘는 건수'에서 1인당을 빼면 한 건의 금액을 묻는 말이 된다
  const each = p.kind === 'agg' && !!m && /^count:/.test(m.key) && p.limits.some((l) => l.on === 'value');
  const rows = p.limits.filter((l) => l.on === 'row' || l.on === 'value').map((l) => `${each && l.on === 'value' ? `${rowLabel(m as Measure)} ` : ''}${limitSay(l)}`);
  const label = rule ? `${told} ${rule.name}${RULE_WORDS[rule.id].say.some((l) => l.includes('지표')) ? ' 지표' : ''}`.trim() : m && !m.key.startsWith('rule') ? (REVENUE.test(m.key) ? '매출' : m.key.startsWith('count:') ? `${nounOf(m, base.noun)}${p.measures.length > 1 ? ' 건수' : ''}` : counted(m, base.noun)) : base.noun;
  if (p.kind === 'list') {
    if (p.sort === 'oldest') out.push('가장 오래된');
    out.push(...(m?.row && p.limits.some((l) => l.on === 'value') ? [label, ...rows, `${base.noun} 내역`] : [...rows, rule ? label : p.base === 'employees' ? `${m?.key === 'resign_count' ? '퇴직자' : m?.key === 'hire_count' ? '입사자' : base.noun} 명단` : `${m && m.key !== base.sum && m.key !== base.count && m.key !== 'disposal' ? label : base.noun} 내역`]));
    if (p.topPct) out.push(`${p.sort === 'asc' ? '하위' : '상위'} ${p.topPct}%`);
    else if (p.top) out.push(p.sort === 'desc' ? `큰 순서로 ${p.top}건` : `${p.top}건`);
    return tidy(out);
  }
  if (m && (p.than || (p.gap && p.measures.length === 2))) {
    const second = measuresOf(p)[1] as Measure | undefined;
    const more = bigger(m, p.sort === 'asc', true);
    const noun = p.dims[0] ? (p.dims[0] === 'month' ? '달' : UNIT_OF[p.dims[0]] ?? DIMS[p.dims[0]].label) : '';
    const ref = p.than?.dim === 'entity' ? env.names.get(p.than.value ?? '') ?? p.than.value : p.than?.dim === 'month' ? monthKo(p.than.value ?? '') : p.than?.avg ? '평균' : p.than?.value;
    if (p.than && (ref || second)) out.push(...rows, ref ? `${ref}보다 ${subject(label)}` : `${subject(label)} ${second?.label}보다`, more, noun, p.top ? `${p.top}${DIMS[p.dims[0]]?.unit ?? '개'}` : '');
    else if (noun && p.dims.length === 1 && (p.top || p.sort === 'asc')) out.push(...rows, `${and(label, second?.label ?? '')}의 차이가 가장`, p.sort === 'asc' ? '작은' : '큰', noun, p.top ? `${p.top}${DIMS[p.dims[0]]?.unit ?? '개'}` : '');
    else out.push(...rows, ...p.dims.map((d) => `${DIMS[d].words.includes(DIMS[d].label) ? DIMS[d].label : DIMS[d].words.find((w) => /^[가-힣]+$/.test(w)) ?? DIMS[d].label}별`), `${and(label, second?.label ?? '')}의 차이`);
    return tidy(out);
  }
  // '한 달에 카드 사용액 200만 원 넘는 직원'
  if (p.lap && p.dims.length === 2 && m) {
    const bar = p.limits.filter((l) => l.on === 'group' || l.on === 'count');
    const many = bar.some((l) => l.on === 'count') && !bar.some((l) => l.on === 'group');
    out.push(...rows.map((r) => `건당 ${r}`), LAP_SAY[p.lap], many ? nounOf(m, base.noun) : label, bar.length ? bar.map((l, i) => (i === bar.length - 1 ? limitOf(l) : limitSay(l))).join(' ') : `가장 ${bigger(m, false, true)}`, DIMS[p.dims[1]].label, p.top ? `${p.sort === 'asc' ? '하위' : '상위'} ${p.top}${DIMS[p.dims[1]]?.unit ?? '개'}` : '');
    return tidy(out);
  }
  const over = p.limits.filter((l) => l.on === 'group');
  if (over.length && p.dims.length === 1 && m && !p.compare && !p.share && !p.topPct && p.measures.length === 1 && !p.limits.some((l) => l.on === 'count')) {
    const d = p.dims[0];
    out.push(...rows.map((r) => `건당 ${r}`), label, over.map((l, i) => (i === over.length - 1 ? limitOf(l) : limitSay(l))).join(' '), isTime(d) ? UNIT_OF[d] : DIMS[d].words.includes(DIMS[d].label) ? DIMS[d].label : DIMS[d].words.find((w) => /^[가-힣]+$/.test(w)) ?? DIMS[d].label, p.top ? `${p.sort === 'asc' ? '하위' : '상위'} ${p.top}${DIMS[d]?.unit ?? '개'}` : '');
    return tidy(out);
  }
  if (two.length && !rule) return tidy([...out, and(`${two[0].say} ${label}`, `${two[1].say} ${label}`)]);
  // '1억 원 넘는 거래처별'은 거래처의 합계를 뜻하므로 한 건의 금액이면 그렇다고 적는다
  out.push(...rows.map((r) => (p.dims.length && !each ? `건당 ${r}` : r)), ...p.limits.filter((x) => x.on === 'group' || x.on === 'count').map(limitSay));
  const measures = [each ? '' : label, ...measuresOf(p).slice(1).map((x) => x.label)];
  out.push(...p.dims.map((d) => `${DIMS[d].words.includes(DIMS[d].label) ? DIMS[d].label : DIMS[d].words.find((w) => /^[가-힣]+$/.test(w)) ?? DIMS[d].label}별`), measures.map((x, i) => (i < measures.length - 1 ? josa(x, '과', '와') : x)).join(' '));
  if (rule) out.push(p.measures[0] === 'rule_amount' ? '금액 합계' : '건수');
  if (m?.key.startsWith('count:') && p.measures.length < 2) out.push('건수');
  if (!rule && !p.dims.length && !p.share && !p.compare && m?.format === 'krw' && !m.ratio && !m.key.startsWith('avg:')) out.push('합계');
  if (p.share) out.push('비중');
  if (p.times) out.push('몇 배');
  if (p.compare === 'with') out.push('비교');
  else if (p.compare) out.push(`${p.compare === 'yoy' ? '전년 대비' : p.period?.unit === 'quarter' ? '전 분기 대비' : '전월 대비'}${p.rate ? ` ${p.sort === 'delta_down' ? '감소율' : '증가율'}` : p.sort === 'delta_up' ? ' 증가' : p.sort === 'delta_down' ? ' 감소' : ''}`);
  const step = p.pace && p.dims.find(isTime);
  if (step) out.push(`${p.pace === 'yoy' || step === 'year' ? '전년' : LAST_SAY[step]} 대비 ${p.rate ? (p.sort === 'delta_down' ? '감소율' : '증감률') : p.sort === 'delta_up' ? '증가' : p.sort === 'delta_down' ? '감소' : '증감액'}`);
  else if (p.dims.some(isTime) && p.dims.length === 1 && !p.top) out.push('추이');
  if (p.topPct) out.push(`${p.sort === 'asc' ? '하위' : '상위'} ${p.topPct}%`);
  else if (p.top) out.push(`${p.sort === 'asc' ? '하위' : '상위'} ${p.top}${DIMS[p.dims[p.dims.length - 1]]?.unit ?? '개'}`);
  return tidy(out);
}
/** '계좌를 바꾼', '계좌 변경'에서 바꾸었다는 말 */
const CHANGED = '(?: 변경|(?:를|을|가) (?:바꾼|바뀐|변경한|변경된|교체한|교체된|고친)(?: 적이? ?있는)?)?';
/** '계좌 변경 법인별 거래처 정보 변경 건수'를 '법인별 거래처 계좌 변경 건수'로 */
const tidy = (out: string[]): string => out.filter(Boolean).join(' ').replace(new RegExp(`(계좌)(?:번호)?${CHANGED} ((?:\\S+별 )*)거래처 정보 변경`), '$2거래처 $1 변경').replace(/(거래처|고객|직원)의 \1(?=별| 수)/, '$1');

/** 건수로도 금액으로도 셀 수 있는 비율은 무엇으로 셈했는지 밝힌다 */
const RATIO_SAY: Record<string, string> = { private_ratio: '발주 건수가 아니라 금액으로 셈한 비중입니다.', return_rate: '반품 건수가 아니라 금액으로 셈한 비율입니다.', receipt_rate: '금액이 아니라 건수로 셈한 비율입니다.', no_receipt_rate: '금액이 아니라 건수로 셈한 비율입니다.' };

// ───── 답 문장 ─────
const nounOf = (m: Measure | undefined, noun: string): string => (m ? NOUN[plainKey(m.key)] ?? noun : noun);

/** '다음 달에 끝나는', '지난주에 기한이 지난' */
const dueWords = (p: Plan, key: string, today: string): string => {
  const { say: when, end } = p.period as NonNullable<Plan['period']>;
  const over = p.due === 'past' || end < today;
  return `${when}${/^(올해|오늘|내일|어제)$/.test(when) || /(까지|안에)$/.test(when) ? '' : '에'} ${key === 'ends' ? (over ? '끝난' : '끝나는') : over ? '기한이 지난' : '기한이 돌아오는'}`;
};
const GRADES = ['참고', '주의', '경고', '위험'];
/** 알림의 등급. 이어진 등급은 '경고 등급 이상'으로 줄여 적는다 */
function gradeSay(values: Plan['values']): string[] {
  const n = [...new Set(values.map((v) => Number(v.value)))].sort();
  const run = n.length > 1 && n.length < 4 && n.at(-1)! - n[0] === n.length - 1;
  return run && n.at(-1) === 4 ? [`${GRADES[n[0] - 1]} 등급 이상`] : run && n[0] === 1 ? [`${GRADES[n.at(-1)! - 1]} 등급 이하`] : n.map((x) => `${GRADES[x - 1]} 등급`);
}
const graded = (v: Plan['values'][number]): boolean => v.dim === 'severity' && typeof v.value === 'number';
/** 조건을 풀어 쓴 말: '심야 유흥주점 100만 원 넘는' */
function conditions(p: Plan, m: Measure | undefined, today: string): string {
  const out: string[] = [];
  for (const n of p.names) if (!n.not) out.push(n.dim === 'account' && p.base === 'journal_entries' ? bookSay(n) : n.names.length === 1 || n.names.length === n.say.split(', ').length ? n.names.join(', ') : `이름에 ${josa(`'${n.say}'`, '이', '가')} 들어간 ${DIMS[n.dim].label}의`);
  for (const c of p.conds) if (!c.not) out.push(p.due && p.period && (c.key === 'ends' || c.key === 'due_open') ? dueWords(p, c.key, today) : c.key === 'no_memo' && p.base !== 'journal_entries' ? '메모가 비어 있는' : BEFORE[c.key] ?? condSay(c));
  const values = p.values.filter((v) => !v.not);
  const kinds = [...new Set(values.map((v) => v.dim))];
  if (values.length) out.push(kinds.map((d) => (values.some((v) => v.dim === d && graded(v)) ? gradeSay(values.filter((v) => v.dim === d)) : values.filter((v) => v.dim === d).map((v) => (v.dim === 'status' && /^(?:휴업|폐업|거래중지)$/.test(String(v.value)) && !/거래처|고객/.test(v.say) ? `${v.value} ${/^(?:ar_invoices|sales_|customers|quality_claims)/.test(p.base) ? '고객' : '거래처'}` : v.dim === 'vendor_country' ? `${v.say} 거래처` : v.dim === 'customer_country' ? `${v.say} 고객` : v.dim === 'grade' && p.base !== 'customers' ? `${v.say} 고객의` : v.say))).join(', ')).join(' '));
  for (const l of p.limits) if (l.on === 'row' || l.on === 'value') out.push(`${l.on === 'value' && m ? `${subject(rowLabel(m))} ` : ''}${limitOf(l)}`);
  return out.join(' ');
}
const joined = (cond: string, noun: string): string => (cond.endsWith(` ${noun}`) ? cond : cond ? `${cond} ${noun}`.replace(new RegExp(`(?:거래처의 )?(계좌(?:번호)?|주소|대표자)${CHANGED} 거래처 정보 변경`), '거래처 $1 변경').replace(/거래처의 거래처/, '거래처').replace(/고객의 고객/, '고객').replace(/직원의 직원/, '직원').replace(/(거래처|고객) \1(?= |$)/, '$1').replace(/권한(?:을|이)?(?: ?(?:가진|있는|보유한))? 권한 부여/, '권한 부여').replace(/등급 고객의, /g, '등급, ').replace(/정산하지 않은 정산하지 않은/, '정산하지 않은').replace(/권한(?:을|이)?(?: ?(?:가진|있는|보유한))? 권한을 가진/, '권한을 가진').replace(/특수관계자와의 (거래처|고객)$/, '특수관계자인 $1').replace(/퇴직자의 직원/, '퇴직한 직원') : noun);

/** 어디를 보았는지. 뺀 것이 있으면 숫자를 읽기 전에 알 수 있게 여기 붙인다 */
const where = (p: Plan, env: AnswerEnv): string => {
  const except = [...(p.without ?? []).map((c) => env.names.get(c) ?? c), ...exceptOf(p)];
  return `${place(p, env)}${except.length ? `(${except.join(', ')} 제외)` : ''}`;
};
const place = (p: Plan, env: AnswerEnv): string => (p.entities.length ? p.entities.map((c) => env.names.get(c) ?? c).join(', ') : p.etype === 'KR' ? '국내 법인' : p.etype === 'OVERSEAS' ? '해외 법인' : env.scope);
const change = (now: number, before: number, f: ValueFormat, unit?: string): string => {
  const d = now - before;
  if (Math.abs(d) < 1e-9) return '변화가 없습니다';
  if (f === 'pct' && Math.abs(d) < 0.05) return '거의 변하지 않았습니다';
  const amount = f === 'pct' ? `${dec(Math.abs(d), 1)}%포인트` : say(Math.abs(d), f, unit);
  const share = f !== 'pct' && before ? Math.abs((100 * d) / before) : 0;
  const rate = share >= 0.05 ? `(${pct(share)})` : '';
  return `${amount}${rate} ${f === 'pct' ? (d > 0 ? '올랐습니다' : '내렸습니다') : d > 0 ? '늘었습니다' : '줄었습니다'}`;
};

/** 견준 기간을 문장에서 부르는 말. 날짜는 답 끝에 한 번만 적는다 */
const before0 = (p: Plan, col: string): string => {
  if (p.compare === 'yoy') return '작년 같은 기간';
  const b = rivalOf(p);
  if (p.compare === 'with') return `${b.say}${isPartial(b) ? ' 같은 날수까지' : ''}`;
  return ['quarter', 'week', 'half'].includes(b.unit) ? `${b.say}${isPartial(b) ? ' 같은 날수까지' : ''}` : /~/.test(col) ? '바로 앞 기간' : col;
};

/** '1.47배', '10배' */
const fold = (n: number): string => `${dec(n, n < 10 ? 2 : 1)}배`;
const versusWhen = (p: Plan): string => (p.compare === 'yoy' ? '작년 같은 기간과' : p.compare === 'with' ? `${josa(`${p.against?.say ?? ''}`, '과', '와')}` : '앞선 기간과');

/** 그 건을 부를 이름이 담긴 열. 앞에 있는 것부터 쓴다 */
const WHO = ['vendor_name', '거래처', 'customer_name', '고객', '상대 법인', '상대법인', 'counterparty_name', '상대이름', '받는사람', 'asset_name', '자산명', 'emp_name', '사용자', '직원', 'description', '적요', 'item_name', '품목', '이름', '함께쓰는사람', 'currency'];
/** 진행 중인 달(주, 분기, 해)의 값을 가리키는 열쇠 */
const current = (d: DimKey, today: string): string | null => (d === 'day' ? null : timeKey(d, today));
const clock = (h: number): string => (h >= 18 ? `밤 ${h - 12}시` : h === 0 ? '밤 12시' : h < 6 ? `새벽 ${h}시` : `아침 ${h}시`);
/** 심야와 새벽을 몇 시로 보았는지. 자료마다 달라서 조건의 SQL에서 읽는다 */
function hours(p: Plan): string[] {
  return [...p.conds, ...sideKeys(p.measures).filter((k) => k.startsWith('#')).map((k) => ({ key: k.slice(1) }) as Plan['conds'][number])].filter((c) => c.key === 'night' || c.key === 'dawn' || c.key === 'workday' || c.h?.[1] === 24).flatMap((c) => {
    if (c.key === 'workday') return ['평일은 월요일부터 금요일까지로 보았고, 그 사이의 공휴일도 들어 있습니다.'];
    if (c.h) return c.h[0] >= 18 ? ["자정을 넘긴 건은 들어 있지 않습니다. 새벽까지 보시려면 '밤 10시부터 새벽 5시까지'처럼 물어봐 주세요."] : [];
    const sql = COND[c.key].on[p.base]?.sql ?? '';
    const [from, to] = [/>= '(\d\d)'/.exec(sql)?.[1], /< '(\d\d)'/.exec(sql)?.[1]];
    return to ? [`${josa(BEFORE[c.key], '은', '는')} ${clock(Number(from ?? 0))}부터 ${clock(Number(to))}까지로 보았습니다.`] : [];
  });
}

export function writeAnswer(asked: Plan, c: Compiled, r: ResultSet, cols: ResultColumn[], total: Total | null, env: AnswerEnv, near: Near | null = null, groups?: number): string {
  const p = seen(asked);
  const ms = measuresOf(p);
  const m = ms[0] as Measure | undefined;
  const base = baseOf(p, m);
  const at = (col: string): number => r.columns.indexOf(col);
  const lb = (d: DimKey): string => dimLabel(base, d);
  const out: string[] = [];
  const rule = p.base.startsWith('rule:') ? p.base.slice(5) : null;
  const cond = conditions(p, m, env.today);
  const what = joined(cond, nounOf(m, base.noun));
  // 한 건이나 한 달의 값으로 고른 뒤 사람이나 거래처로 묶은 것: '50시간 넘는 달이 있는 직원'
  const such = p.dims.length === 1 && !isTime(p.dims[0]) && !p.share && !p.compare && !rule && p.limits.some((l) => l.on === 'row' || l.on === 'value') && !p.limits.some((l) => l.on === 'group' || l.on === 'count') ? (base.dateType === 'month' ? '달' : nounOf(m, base.noun)) : '';

  if (p.kind === 'list') {
    if (!r.rows.length && m?.whole) return finish([`${where(p, env)}에는 ${subject(what)} 없습니다.`]);
    if (!r.rows.length) return finish([`${where(p, env)}에서 ${rule ? `'${INDICATOR[rule].name}' 지표에 맞는 건을` : josa(what, '을', '를')} 찾지 못했습니다.`, ...empty()]);
    // 차변이나 대변이 여러 줄인 전표는 계정의 짝마다 한 줄이지만 한 건이다
    const here = base.table === 'journal_entries' ? new Set(r.rows.map((x) => `${x[at('법인')] ?? ''}|${voucherNo(String(x[at('je_no')]))}`)).size : r.rows.length;
    const n = total?.n ?? here;
    // 합계에 쓴 바로 그 금액 열로 가장 큰 건을 고른다. 다른 금액 열로 고르면 합계보다 큰 값이 나온다
    const sumOf = m?.row && m.format === 'krw' && !m.ratio ? m.row : base.amount;
    const size = !!sumOf?.startsWith('abs(');
    const bare = sumOf?.replace(/^abs\((.*)\)$/, '$1');
    const shown = base.list.find((x) => x.split(' AS ')[0] === bare);
    const money = bare ? (c.amountAt ?? (shown ? at(shown.includes(' AS ') ? shown.split(' AS ')[1].replace(/"/g, '') : shown.split('.')[1]) : -1)) : -1;
    const label = money < 0 ? '금액' : cols[money].label.replace(/\(원\)$/, '');
    // 금액 열이 여럿이면 어느 금액인지 밝힌다
    const moneyName = rule || (money >= 0 && cols.filter((x) => x.format === 'krw').length > 1) ? label : '금액';
    const adjust = size && /조정/.test(label);
    const amountSay = (v: unknown): string => (adjust ? `${josa(won(Math.abs(Number(v))), '을', '를')} ${Number(v) < 0 ? '줄였습니다' : '늘렸습니다'}` : `${won(size ? Math.abs(Number(v)) : Number(v))}입니다`);
    const amount = total?.total != null && base.amount ? `이고, ${adjust ? '늘린 금액과 줄인 금액을 크기로' : size ? `${josa(moneyName, '을', '를')} 크기로` : `${josa(moneyName, '을', '를')} 모두`} 더하면 ${won(total.total)}입니다` : '입니다';
    out.push(rule ? `${where(p, env)}에서 '${INDICATOR[rule].name}'에 해당해 확인이 필요한 ${topic(base.noun)} ${int(n)}${base.unit}${amount}.` : `${topic(`${where(p, env)}의 ${what}`)} 모두 ${int(n)}${base.unit}${amount}.`);
    const pooled = Math.max(at('전표 합계'), at('계정 합계'));
    const pick = pooled >= 0 ? pooled : m?.row && p.limits.some((l) => l.on === 'value') ? Math.max(cols.findIndex((x) => x.name === m.label), cols.findIndex((x) => m.row?.endsWith(`.${x.name}`) && /^\w+\.\w+$/.test(m.row))) : money;
    const grade = base.table === 'risk_alerts' ? cols.findIndex((x) => x.name === '심각도') : -1;
    if (grade >= 0 && n <= r.rows.length && !p.values.some((v) => v.dim === 'severity')) out.push(`심각도로 나누면 ${['위험', '경고', '주의', '참고'].map((g) => [g, r.rows.filter((x) => x[grade] === g).length] as const).filter(([, k]) => k).map(([g, k]) => `${g} ${int(k)}건`).join(', ')}입니다.`);
    if (r.rows.length > 1 && (p.sort === 'oldest' || p.newest)) {
      const first = r.rows[0];
      const age = cols.findIndex((x) => x.name === ((p.newest ? null : AGE[base.table]) ?? base.date ?? '').split('.')[1]);
      const who = whoAt(-1);
      const day = age >= 0 && first[age] ? dateKo(String(first[age]).slice(0, 10), env.today) : '';
      // 알림 제목에는 상대와 금액이 이미 들어 있다
      const title = grade >= 0 ? cols.findIndex((x) => x.name === 'title' || x.label === '알림 제목') : -1;
      if (day && title >= 0) out.push(`가장 ${p.newest ? '최근' : '오래된'} 것은 ${day}의 ${String(first[title])}이며, 지금은 '${String(first[cols.findIndex((x) => x.label === '처리 상태')] ?? '')}' 상태입니다.`);
      else if (day) out.push(`가장 ${p.newest ? '최근 것은' : `오래된 것은 ${cols[age].label.replace(/\(원\)$/, '')}이`} ${day}${p.newest ? '의' : '인'} ${who >= 0 && first[who] ? `${String(first[who])} 건` : '한 건'}${money >= 0 && first[money] != null ? `으로 ${amountSay(first[money])}` : '입니다'}.`);
    } else if (grade >= 0 && money >= 0 && p.sort === 'desc' && r.rows[0][money] != null) {
      // 비율 지표의 금액은 뒤로 보냈으므로 첫 줄이 거래 가운데 가장 큰 것이다
      const cell = (label: string): string => String(r.rows[0][cols.findIndex((x) => x.name === label || x.label === label)] ?? '');
      out.push(...by(r.rows[0], `금액이 가장 큰 것은 '${cell('title')}'이고 관련 금액은 ${amountSay(r.rows[0][money])}. 지금은 '${cell('처리 상태')}' 상태입니다.`));
      if (r.rows.length > 1) out.push('달마다 재는 비율 지표는 금액이 매출이나 부채의 총액이라 뒤에 두었습니다.');
    } else if (r.rows.length > 1 && pick >= 0 && !r.truncated && grade < 0) {
      const low = p.sort === 'asc';
      const value = (x: unknown[]): number => (size && pick === money ? Math.abs(Number(x[pick] ?? 0)) : Number(x[pick] ?? 0));
      const best = r.rows.reduce((a, b) => ((low ? -1 : 1) * (value(b) - value(a)) > 0 ? b : a));
      // 만기나 기한을 물었으면 시작한 날이 아니라 그 날을 말한다
      const dueCol = p.due || p.conds.some((x) => x.key === 'expiring' || x.key === 'due_in') ? DUE[base.table]?.sql.split('.')[1] : undefined;
      const date = cols.findIndex((x) => x.name === (dueCol && cols.some((y) => y.name === dueCol) ? dueCol : rule ? ruleDay(rule) : base.date?.split('.')[1]));
      const who = whoAt(pick);
      const lead = [date >= 0 && best[date] ? `${cols[date].format === 'month' ? monthKo(String(best[date])) : dateKo(String(best[date]).slice(0, 10), env.today)}${dueCol && cols[date].name === dueCol ? (base.table === 'contracts' ? (String(best[date]) < env.today ? '에 끝난' : '에 끝나는') : '이 기한인') : ''}` : '', who >= 0 && best[who] ? `${String(best[who])} 건` : '한 건'].filter(Boolean).join(' ');
      // 고객 목록의 금액은 거래가 아니라 한도이고, 음수뿐인 목록에서는 가장 큰 것을 말할 뜻이 없다
      const place = base.unit !== '건' && who >= 0;
      if (value(best) > 0 && (n <= here || p.sort === 'desc' || low)) out.push(...by(best, place ? `${subject(cols[pick].label.replace(/\(원\)$/, ''))} 가장 ${low ? '작은' : '큰'} ${topic(base.unit === '곳' ? '곳' : base.noun)} ${josa(String(best[who] ?? ''), '으로', '로')} ${pick === money ? amountSay(best[pick]) : `${say(best[pick], cols[pick].format)}입니다`}.` : `${pick === money ? subject(moneyName) : `${subject(cols[pick].label)}`} 가장 ${cols[pick].format === 'pct' ? (low ? '낮은' : '높은') : low ? '작은' : '큰'} 것은 ${lead}으로 ${pick === money ? amountSay(best[pick]) : `${say(best[pick], cols[pick].format)}입니다`}.`));
    } else if (r.rows.length === 1 && p.who) out.push(...by(r.rows[0]));
    if (n > here) out.push(`표에는 ${p.sort === 'oldest' ? '오래된 것부터' : !(m?.row ?? base.amount) && p.sort !== 'recent' ? (base.order ? '차례대로' : '최근 것부터') : p.sort === 'desc' ? '큰 것부터' : p.sort === 'asc' ? '작은 것부터' : '최근 것부터'} ${josa(`${int(here)}${base.unit}`, '을', '를')} 보여 드립니다.${!p.top && r.rows.length >= LIST_LIMIT ? ' 기간이나 법인을 좁히면 나머지도 볼 수 있습니다.' : ''}`);
    return finish(out);
  }

  const main = c.measures.find((x) => x.role === 'main') as Compiled['measures'][number];
  const unit = m ? measureUnit(m, p) : '건';
  const f = main.format;
  const mi = at(main.name);
  const values = r.rows.map((x) => x[mi]).filter((v): v is number => typeof v === 'number');
  const counting = f === 'int' && !!m && (m.sql === 'COUNT(*)');
  /** '영업팀 직원당 주말 카드 사용액'. 누구의 것인지는 앞에, 무엇을 더했는지는 뒤에 둔다 */
  const perOne = (x: Measure): string => {
    const [, head, tail] = /^(.*?당(?: \S*평균)?) (.*)$/.exec(counted(x, base.noun)) ?? ['', '', x.label];
    const whose = conditions({ ...p, conds: [], values: [], limits: [] }, x, env.today);
    return [whose, head, joined(conditions({ ...p, names: [] }, x, env.today), tail)].filter(Boolean).join(' ');
  };
  const condShare = shareOfCond(p) && main.label === '비중';
  const lab = rule ? `'${INDICATOR[rule].name}'에 해당하는 건의 ${f === 'krw' ? '금액' : '수'}` : condShare ? `${m?.label ?? ''}에서 ${p.part ? josa(place({ ...p, ...p.part }, env), '이', '가') : `${cond.replace(/의$/, '')} 건이`} 차지하는 비중` : m?.key.startsWith('count:') ? `${what} 건수` : m && oneOf(m.key) ? perOne(m) : m?.key.startsWith('heads:') && p.limits.some((l) => l.on === 'value') ? joined(cond, m.label.replace(/^.* 있는 /, `${base.dateType === 'month' ? '달이' : subject(base.noun)} 있는 `)) : /^(?:per|each):.*:count:/.test(m?.key ?? '') ? (m as Measure).label.replace(/건수$/, `${what} 건수`) : joined(cond, m?.label ?? main.label);
  /** 생산량처럼 더한 수량은 높고 낮은 것이 아니라 많고 적은 것이다 */
  const heap = f === 'krw' || f === 'int' || (f === 'num' && /^SUM\([^/]*\)$/.test(m?.sql ?? ''));
  const high = f === 'pct' || (f === 'num' && !heap);
  const red = p.limits.find((l) => (l.max === 0 && l.maxStrict) || (l.min === 0 && l.minStrict));
  if (!r.rows.length && red && m) return finish([`${where(p, env)}에서 ${josa(m.label, '이', '가')} ${limitSay(red).slice(0, 2)}인 ${p.dims.includes('entity') ? '법인' : p.dims.includes('month') ? '달' : '곳'}은 없습니다.`]);
  // '현금'이나 '심야' 같은 조건을 빼고 말하면 다른 것을 잰 말이 된다
  const bar = p.limits.filter((l) => l.on === 'group' || l.on === 'count').map((l) => (l.on === 'count' ? `${what} 수가 ${limitOf(l)}` : `${subject(lab)} ${limitOf(l)}`)).join(' ');
  const suchOf = such === '달' ? `${cond} 달` : what;
  if (p.lap && bar && !r.rows.length) return finish([`${topic(`${where(p, env)}에서 ${LAP_SAY[p.lap]} ${bar} ${lb(p.dims[1] ?? p.dims[0])}`)} 없습니다.`, ...empty()]);
  if ((bar || such) && p.dims.length === 1 && !r.rows.length) return finish([`${topic(`${where(p, env)}에서 ${bar || `${subject(suchOf)} 있는`} ${lb(p.dims[0])}`)} 없습니다.`, ...empty()]);
  // 취소된 발주가 하나도 없는 것은 자료를 못 찾은 것이 아니라 그것이 답이다
  if ((!r.rows.length || !values.length) && m?.whole) return finish([`${where(p, env)}에는 ${subject(what)} 없습니다.`]);
  const local = c.dims.length > p.dims.length ? at('법인') : -1;
  const who = (x: unknown[], d: DimKey): string => `${local >= 0 && x[local] ? `${String(x[local])}의 ` : ''}${name(x[at(lb(d))], d)}`;
  if (p.than && m && p.dims.length === 1) return finish(chosen(p.dims[0], m));
  if (!r.rows.length || !values.length) return finish([`${where(p, env)}에서 ${what} 자료를 찾지 못했습니다.`, ...empty()]);
  if (p.gap && ms.length === 2) return finish(apart(ms[0], ms[1]));

  if (!p.dims.length) {
    const row = r.rows[0];
    const v = row[mi] as number;
    if (rule) out.push(`${where(p, env)}에서 '${INDICATOR[rule].name}'에 해당해 확인이 필요한 건은 ${say(v, f, unit)}입니다.`);
    else if (p.compare && p.period) {
      const before = row[mi + 1] as number | null;
      const past = before0(p, c.measures[1].name.slice(ms.length > 1 ? ms[0].label.length + 1 : 0));
      // 견줄 자료가 없는 때에 '0원보다 늘었다'고 하지 않는다
      const known = (x: number | null): x is number => x != null && !(p.lead && !x);
      out.push(`${topic(`${where(p, env)}의 ${p.period.say} ${lab}`)} ${say(v, f, unit)}입니다.`);
      if (known(before)) out.push(`${past}의 ${say(before, f, unit)}보다 ${change(v, before, f, unit)}.`);
      if (p.times && before) out.push(`${topic(p.period.say)} ${past}의 ${fold(v / before)}입니다.`);
      ms.slice(1).forEach((x, i) => {
        const [now, then] = row.slice(mi + 2 * i + 2) as (number | null)[];
        const said = say(now, x.format, measureUnit(x, p));
        out.push(now != null && known(then) ? `${topic(x.label)} ${josa(said, '으로', '로')} ${change(now, then, x.format, measureUnit(x, p))}.` : `${topic(x.label)} ${said}입니다.`);
      });
    } else {
      if (!v && f === 'int') out.push(`${where(p, env)}에는 ${subject(what)} 없습니다.`);
      else out.push(`${topic(`${where(p, env)}의 ${counting ? what : lab}`)} ${counting ? '모두 ' : ''}${say(v, f, unit)}입니다.`);
      if (!v && f === 'int' && !m?.whole) out.push(...empty());
    }
    const more = p.compare ? [] : c.measures.filter((x) => x !== main);
    const unitOf = (label: string): string => { const x = ms.find((y) => y.label === label); return x ? measureUnit(x, p) : unit; };
    if (more.length) out.push(`${more.map((x) => `${topic(x.label)} ${say(row[at(x.name)], x.format, condShare && m ? measureUnit(m, p) : x.role === 'part' && !/ 합계$/.test(x.label) ? (oneOf(x.key) && / 수$/.test(x.label) ? DIMS[oneOf(x.key) as DimKey].unit ?? '개' : partUnit(x.label, x.format)) : unitOf(x.label))}`).join(', ')}입니다.`);
    return finish(out);
  }

  const time = p.dims.find(isTime);
  const other = p.dims.find((d) => !isTime(d));
  const sum = total?.total != null && m && !m.ratio && !condShare && !c.overlap ? total.total : null;
  const whole = total?.total != null && (m?.ratio || condShare || c.overlap) ? total.total : null;

  /** 함께 물은 다른 값도 한 문장씩 말한다 */
  const others = (whoIs: (x: unknown[]) => string): string[] => ms.slice(1).flatMap((x) => {
    const i = at(x.label);
    const rows = r.rows.filter((v) => typeof v[i] === 'number');
    if (i < 0 || !rows.length) return [];
    const u = measureUnit(x, p);
    const best = rows.reduce((a, b) => (Number(b[i]) > Number(a[i]) ? b : a));
    const all = !x.ratio && !x.latest && rows.length < c.limit ? `모두 ${say(rows.reduce((n, v) => n + Number(v[i]), 0), x.format, u)}이고, ` : '';
    // 앞의 값으로 자른 표라 이 값의 순위까지는 알 수 없다
    return [`${topic(x.label)} ${all}${rows.length >= c.limit ? '표에 나온 것 가운데 ' : ''}${subject(whoIs(best))} ${josa(say(best[i], x.format, u), '으로', '로')} 가장 ${x.ratio ? '높습니다' : x.format === 'int' ? '많습니다' : '큽니다'}.`];
  });

  if (p.lap && time && other) {
    const ti = at(lb(time));
    const u = DIMS[other].unit ?? '개';
    const heads = new Set(r.rows.map((x) => who(x, other))).size;
    const more = r.rows.length >= c.limit;
    const ci = at('건수');
    const often = p.limits.some((l) => l.on === 'count') && !p.limits.some((l) => l.on === 'group') && ci >= 0;
    const amount = (x: unknown[]): string => { const n = ci >= 0 ? `${int(Number(x[ci]))}건` : ''; return often ? `${n}(${say(x[mi], f, unit)})` : `${say(x[mi], f, unit)}${n && f !== 'int' ? `(${n})` : ''}`; };
    const every = { day: '날', week: '주', month: '달', quarter: '분기', year: '해' }[p.lap];
    if (!bar) {
      out.push(`${where(p, env)}에서 ${LAP_SAY[p.lap]} ${subject(lab)} 가장 ${p.sort === 'asc' ? '적은' : f === 'int' ? '많은' : '큰'} 것은 ${josa(`${name(r.rows[0][ti], time)} ${who(r.rows[0], other)}`, '으로', '로')} ${amount(r.rows[0])}입니다.${r.rows.length > 1 ? ` 이어서 ${r.rows.slice(1, 3).map((x) => `${name(x[ti], time)} ${who(x, other)} ${amount(x)}`).join(', ')}입니다.` : ''}`);
      return finish(out);
    }
    out.push(more ? `${where(p, env)}에서 ${LAP_SAY[p.lap]} ${bar} 일이 ${int(r.rows.length)}번이 넘어, 많이 넘은 것부터 ${int(r.rows.length)}번을 보여 드립니다. 그 안에 든 ${topic(lb(other))} ${int(heads)}${u}입니다.` : `${topic(`${where(p, env)}에서 ${LAP_SAY[p.lap]} ${bar} ${lb(other)}`)} ${p.top ? `표에 ${int(heads)}${u} 있습니다` : `모두 ${int(heads)}${u}입니다`}.`);
    if (!more && !p.top && r.rows.length > heads) out.push(`${every}마다 따로 세면 ${int(r.rows.length)}번입니다.`);
    const tell = (x: unknown[]): string => `${name(x[ti], time)} ${who(x, other)}`;
    out.push(`가장 ${p.sort === 'asc' ? '적은' : often || f === 'int' ? '많은' : '큰'} 것은 ${josa(tell(r.rows[0]), '으로', '로')} ${amount(r.rows[0])}입니다.${r.rows.length > 1 ? ` 이어서 ${r.rows.slice(1, 3).map((x) => `${tell(x)} ${amount(x)}`).join(', ')}입니다.` : ''}`);
    if (p.lap !== 'day' && r.rows.some((x) => String(x[ti]) === current(time, env.today)) && !p.due) out.push(`${topic(name(current(time, env.today), time))} 아직 끝나지 않아 ${dateKo(env.today, env.today)}까지만 셌습니다.`);
    return finish(out);
  }

  if (p.pace && time) return finish(paced(time));

  if (time && !other) {
    const ti = at(lb(time));
    const rows = r.rows.filter((x) => typeof x[mi] === 'number');
    const by = [...rows].sort((a, b) => Number(b[mi]) - Number(a[mi]));
    const inOrder = [...rows].sort((a, b) => (String(a[ti]) < String(b[ti]) ? -1 : 1));
    if (bar) out.push(`${topic(`${where(p, env)}에서 ${bar} ${UNIT_OF[time]}`)} 모두 ${int(rows.length)}${TIMES[time].replace(/ (달|분기|해|주)$/, '')}입니다.`);
    else if (sum != null) out.push(`${topic(`${where(p, env)}의 ${lab}`)} 모두 ${say(sum, f, unit)}입니다.`);
    else if (whole != null) out.push(`${topic(`${where(p, env)}의 ${lab}`)} 기간 전체로 ${say(whole, f, unit)}입니다.`);
    else out.push(`${where(p, env)}의 ${josa(lab, '을', '를')} ${lb(time)}별로 보았습니다.`);
    const last = inOrder[inOrder.length - 1];
    // 아직 끝나지 않은 달은 작아 보이므로 견주지 않는다
    const openEnd = String(last[ti]) === current(time, env.today) && !p.due && base.dateType !== 'month' && !m?.now && !m?.latest;
    const full = openEnd ? inOrder.slice(0, -1) : inOrder;
    const low = [...full].sort((a, b) => Number(a[mi]) - Number(b[mi]))[0];
    // 몇 달만 골랐으면 그 가운데 가장 작은 달이 온 기간에서 가장 작은 달은 아니다
    if (p.top && rows.length > 1) {
      const chosen1 = (p.sort === 'asc' ? [...by].reverse() : by).slice(0, 5);
      out.push(`가장 ${p.sort === 'asc' ? (high ? '낮은' : f === 'int' ? '적은' : '작은') : high ? '높은' : f === 'int' ? '많은' : '큰'} 때부터 ${chosen1.map((x) => `${name(x[ti], time)} ${say(x[mi], f, unit)}`).join(', ')}입니다.`);
    // 견줄 때가 둘은 있고 값이 서로 달라야 크고 작은 때를 말할 수 있다
    } else if (full.length > 1 && by[0][mi] !== low[mi]) {
      const all = (x: unknown[]): string => { const same = inOrder.filter((y) => y[mi] === x[mi]); return (same.length > 1 ? `${josa(name(same[0][ti], time), '을', '를')} 포함한 ${same.length}${TIMES[time]}` : name(x[ti], time)); };
      out.push(`가장 ${high ? '높은' : f === 'int' ? '많은' : '큰'} 때는 ${josa(all(by[0]), '으로', '로')} ${say(by[0][mi], f, unit)}이고, 가장 ${high ? '낮은' : f === 'int' ? '적은' : '작은'} 때는 ${josa(all(low), '으로', '로')} ${say(low[mi], f, unit)}입니다.`);
    }
    // 기준에 맞는 달만 남겼으면 표의 앞줄이 바로 앞 달이 아닐 수 있다
    if (full.length > 2 && !p.top && !bar) {
      const [b, a] = [full[full.length - 2], full[full.length - 1]];
      out.push(`${topic(name(a[ti], time))} 앞선 ${time === 'day' ? '날' : time === 'month' ? '달' : time === 'year' ? '해' : lb(time)}보다 ${change(Number(a[mi]), Number(b[mi]), f, unit)}.`);
    }
    out.push(...others((x) => name(x[ti], time)));
    out.push(...unfinished(time, rows));
    return finish(out);
  }

  if (time && other) {
    const ti = at(lb(time));
    const groups = new Map<string, number>();
    const last = r.rows.map((x) => String(x[ti])).sort().pop();
    const point = m?.ratio || m?.latest || condShare || standing(m, p);
    for (const x of r.rows) { const k = who(x, other); if (point) { if (String(x[ti]) === last) groups.set(k, Number(x[mi])); } else groups.set(k, (groups.get(k) ?? 0) + Number(x[mi])); }
    const rank = [...groups].sort((a, b) => b[1] - a[1]);
    out.push(`${where(p, env)}의 ${josa(lab, '을', '를')} ${and(lb(time), lb(other))}별로 나누어 보았습니다.`);
    const when = point ? `가장 최근인 ${name(last, time)}에는` : '기간 전체로는';
    if (rank.length === 2) out.push(`${when} ${subject(rank[0][0])} ${say(rank[0][1], f, unit)}, ${subject(rank[1][0])} ${say(rank[1][1], f, unit)}입니다.`);
    else if (rank.length) out.push(`${when} ${subject(rank[0][0])} ${josa(say(rank[0][1], f, unit), '으로', '로')} 가장 ${f === 'pct' ? '높습니다' : f === 'int' ? '많습니다' : '큽니다'}.`);
    out.push(...unfinished(time, r.rows));
    return finish(out);
  }

  // 순위와 구성
  const d = p.dims[0];
  const d2 = p.dims[1];
  const asc = p.sort === 'asc';
  const label2 = (x: unknown[]): string => (!d2 ? who(x, d) : d2 === 'entity' ? `${String(x[at(lb(d2))])}의 ${name(x[at(lb(d))], d)}` : `${who(x, d)}의 ${name(x[at(lb(d2))], d2)}`);
  if (p.compare) {
    out.push(`${where(p, env)}의 ${josa(ms.slice(1).reduce((s, x) => and(s, x.label), lab), '을', '를')} ${lb(d)}별로 ${versusWhen(p)} 비교했습니다.`);
    for (let i = 0; i < Math.max(1, ms.length); i++) out.push(...moves(i));
    return finish(out);
  }
  /** i번째로 물은 값이 앞선 기간과 얼마나 달라졌는지 */
  function moves(i: number): string[] {
    const s: string[] = [];
    const tag = ms.length > 1 ? `${ms[i].label} ` : '';
    const [now, f1, u] = i ? [mi + 2 * i, ms[i].format, measureUnit(ms[i], p)] : [mi, f, unit];
    // 앞의 값으로 줄을 세워 자른 표에서는 뒤의 값이 가장 많이 달라진 곳을 다 알 수 없다
    const whose = `${i && r.rows.length >= c.limit ? '표에 나온 것 가운데 ' : ''}${tag && `${subject(ms[i].label)} `}`;
    const di = Math.max(at(`${tag}증감`), at(`${tag}차이`));
    const ri = p.rate ? at(`${tag}증감률`) : -1;
    const where1 = DIMS[d].unit === '명' ? '사람은' : '곳은';
    if (ri >= 0) {
      const down = p.sort === 'delta_down';
      const known = r.rows.filter((x) => typeof x[ri] === 'number').sort((a, b) => (down ? 1 : -1) * (Number(a[ri]) - Number(b[ri])));
      const rate = (v: unknown): string => pct(Math.abs(Number(v)));
      if (known.length) {
        const [first, ...rest] = known;
        const grown = Number(first[ri]) > 0;
        const side = rest.slice(0, 2).filter((x) => Number(x[ri]) > 0 === grown);
        const word = down ? (grown ? '가장 적게 늘어난' : '가장 큰 비율로 줄어든') : grown ? '가장 큰 비율로 늘어난' : '가장 적게 줄어든';
        s.push(`${whose}${word} ${where1} ${josa(label2(first), '으로', '로')} ${rate(first[ri])}(${say(Math.abs(Number(first[di])), f1, u)}) ${grown ? '늘었습니다' : '줄었습니다'}.${side.length ? ` 이어서 ${side.map((x) => `${subject(label2(x))} ${rate(x[ri])}`).join(', ')}입니다.` : ''}`);
      }
      const fresh = r.rows.filter((x) => typeof x[ri] !== 'number' && Number(x[now]) > 0).length;
      if (fresh) s.push(`앞선 기간에 ${tag ? subject(ms[i].label) : '자료가'} 없는 ${topic(`${int(fresh)}${DIMS[d].unit ?? '개'}`)} 비율을 낼 수 없${i ? '습니다' : '어 뒤에 두었습니다'}.`);
    } else {
      const by = [...r.rows].sort((a, b) => Number(b[di]) - Number(a[di]));
      const [up, down] = [by[0], by[by.length - 1]];
      const d1 = (v: unknown): string => (f1 === 'pct' ? `${dec(Math.abs(Number(v)), 1)}%포인트` : say(Math.abs(Number(v)), f1, u));
      // '줄어든 법인'을 물었으면 늘어난 곳은 말하지 않고, 몇 곳이 줄었는지부터 말한다
      const u1 = DIMS[d].unit ?? '개';
      const n = (sign: number): string => {
        const k = r.rows.filter((x) => Number(x[di]) * sign > 0).length;
        const said = `${tag && `${subject(ms[i].label)} `}${sign > 0 ? '늘어난' : '줄어든'} ${where1}`;
        // 순서대로 잘라 보인 표면 모두 몇 곳인지 따로 센 것을 말한다
        if (!i && groups !== undefined) return groups > k ? `${said} 모두 ${int(groups)}${u1}이고, 표에는 앞의 ${int(k)}${u1}만 보여 드립니다. ` : `${said} 모두 ${int(groups)}${u1}입니다. `;
        return r.rows.length < c.limit && r.rows.length > 1 ? `${said} ${int(r.rows.length)}${u1} 가운데 ${int(k)}${u1}입니다. ` : '';
      };
      if (p.sort !== 'delta_down') s.push(Number(up[di]) > 0 ? `${p.sort === 'delta_up' ? n(1) : ''}${whose}가장 많이 늘어난 ${where1} ${josa(label2(up), '으로', '로')} ${d1(up[di])} 늘었습니다.` : p.sort === 'delta_up' ? `${whose}늘어난 ${where1} 없습니다.` : '');
      if (p.sort !== 'delta_up') s.push(Number(down[di]) < 0 ? `${p.sort === 'delta_down' ? n(-1) : ''}${whose}가장 많이 줄어든 ${where1} ${josa(label2(down), '으로', '로')} ${d1(down[di])} 줄었습니다.` : p.sort === 'delta_down' ? `${whose}줄어든 ${where1} 없습니다.` : '');
    }
    return s;
  }
  const duo = d2 || p.top || p.topPct || p.share || rule ? [] : d === 'entity' ? p.entities.map((e) => env.names.get(e) ?? e) : [...p.names.filter((x) => !x.not && x.dim === d).flatMap((x) => x.names), ...p.values.filter((v) => !v.not && v.dim === d).map((v) => String(v.value))];
  if (duo.length === 2 && r.rows.length <= 2 && !such && !bar && m) return finish(ms.flatMap((x) => pair(x, duo)));
  const ranked = [...r.rows].filter((x) => typeof x[mi] === 'number').sort((a, b) => (asc ? 1 : -1) * (Number(a[mi]) - Number(b[mi])));
  const one = (x: unknown[]): string => say(x[mi], f, unit);
  const over = p.limits.some((l) => l.on === 'group' || l.on === 'count');
  const lead = over ? lab : `${where(p, env)}의 ${lab}`;
  if (d === 'severity' && !d2 && sum != null && p.base === 'risk_alerts') {
    out.push(`${topic(`${where(p, env)}의 ${what}`)} 모두 ${say(sum, f, unit)}입니다.`, `등급별로는 ${r.rows.map((x) => `${String(x[at(lb(d))])} ${one(x)}`).join(', ')}입니다.`);
    return finish(out);
  }
  const every = !p.top && !p.topPct;
  if (bar || (such && every)) out.push(`${topic(`${where(p, env)}에서 ${bar || `${subject(suchOf)} 있는`} ${lb(d)}`)} ${groups ? `모두 ${int(groups)}${DIMS[d].unit ?? '개'}이고, 표에는 앞의 ${int(ranked.length)}${DIMS[d].unit ?? '개'}만 보여 드립니다` : ranked.length >= c.limit ? `${int(ranked.length)}${DIMS[d].unit ?? '개'}보다 많아 앞의 것만 보여 드립니다` : `모두 ${int(ranked.length)}${DIMS[d].unit ?? '개'}입니다`}.`);
  // 고른 건만 더한 값이라는 것을 숨기면 그 사람의 전체 금액으로 읽힌다
  const verb = counting ? '세면' : m && additiveSql(m) ? '더하면' : '보면';
  const opening = such ? (every ? `그런 ${such}만 ${verb}` : `${where(p, env)}에서 ${suchOf}만 ${lb(d)}별로 ${verb}`) : `${josa(lead, '을', '를')} ${lb(d)}별로 보면`;
  if (such && every && ranked.length === 1) out.push(`${josa(label2(ranked[0]), '이고', '고')}, 그런 ${such}의 ${topic(m?.label ?? lab)} ${one(ranked[0])}입니다.`);
  else if (ranked.length === 1) out.push(`${opening} ${label2(ranked[0])} 하나이고 ${one(ranked[0])}입니다.`);
  else if (ranked.every((x) => x[mi] === ranked[0][mi])) out.push(`${opening} ${int(ranked.length)}${DIMS[d].unit ?? '개'} 모두 ${josa(one(ranked[0]), '으로', '로')} 같습니다.`);
  else {
    const ties = ranked.filter((x) => x[mi] === ranked[0][mi]);
    const best = ties.length > 3 ? `${label2(ties[0])} 등 ${int(ties.length)}${DIMS[d].unit ?? '개'}` : ties.map(label2).join(', ');
    out.push(`${opening} ${subject(best)} ${ties.length > 1 ? '각각 ' : ''}${josa(one(ranked[0]), '으로', '로')} 가장 ${f === 'days' ? (asc ? '짧습니다' : '깁니다') : asc ? (heap ? '적습니다' : '낮습니다') : high ? '높습니다' : '많습니다'}.`);
    const next = ranked.slice(ties.length, 3).filter((x) => asc || Number(x[mi]) !== 0);
    if (next.length) out.push(`이어서 ${next.map((x) => `${subject(label2(x))} ${one(x)}`).join(', ')}입니다.`);
  }
  if (sum != null && sum > 0 && ranked.length > 1) {
    const shown = ranked.reduce((a, x) => a + Number(x[mi]), 0);
    const all = ranked.length < c.limit && Math.abs(shown - sum) < Math.max(1, sum * 1e-6);
    out.push(all ? (ranked[1][mi] === ranked[0][mi] ? `모두 더하면 ${say(sum, f, unit)}입니다.` : `모두 더하면 ${say(sum, f, unit)}이고, ${subject(label2(ranked[0]))} ${josa(pct((100 * Number(ranked[0][mi])) / sum), '을', '를')} 차지합니다.`) : `전체 ${say(sum, f, unit)} 가운데 표에 나온 ${int(ranked.length)}${DIMS[d2 ?? d].unit ?? '개'}의 몫은 ${pct((100 * shown) / sum)}입니다.`);
  } else if (whole != null && ranked.length > 1 && m?.key !== 'unit_price') out.push(`전체로 보면 ${say(whole, f, unit)}입니다.`);
  out.push(...others(label2));
  return finish(out);

  function distance(v: number, x: Measure): string { return x.format === 'pct' ? `${dec(Math.abs(v), 1)}%포인트` : say(Math.abs(v), x.format, measureUnit(x, p)); }
  /** 꼭 둘을 견준 답: '매출은 전자가 5억 원, 케미칼이 3억 원으로 전자가 2억 원 더 많습니다' */
  function pair(x: Measure, sides: string[]): string[] {
    const key = p.dims[0];
    const i = at(x.label);
    const k = at(lb(key));
    const u = measureUnit(x, p);
    const rows = r.rows.filter((v) => typeof v[i] === 'number').sort((a, b) => Number(b[i]) - Number(a[i]));
    if (i < 0 || !rows.length) return [];
    // 견준 둘의 이름은 뒤에서 부르므로 앞에서는 뺀다
    const others = conditions({ ...p, names: p.names.filter((n) => n.dim !== key), values: p.values.filter((v) => v.dim !== key) }, x, env.today);
    const what1 = joined(others, x.label);
    const head = topic(x === m ? (key === 'entity' ? (p.period && !p.assumed ? `${p.period.say} ${what1}` : what1) : `${where(p, env)}의 ${what1}`) : x.label);
    const cell = (v: unknown[]): string => who(v, key);
    if (rows.length === 1) {
      const other = sides.find((s) => s !== String(rows[0][k]));
      return [`${head} ${subject(cell(rows[0]))} ${say(rows[0][i], x.format, u)}이고, ${other ? `${josa(name(other, key), '은', '는')} 해당하는 자료가 없습니다.` : '견줄 다른 것은 자료가 없습니다.'}`];
    }
    const [a, b] = rows;
    const gap = Number(a[i]) - Number(b[i]);
    if (Math.abs(gap) < 1e-9) return [`${head} ${cell(a)}, ${subject(cell(b))} ${josa(say(a[i], x.format, u), '으로', '로')} 같습니다.`];
    return [`${head} ${subject(cell(a))} ${say(a[i], x.format, u)}, ${subject(cell(b))} ${josa(say(b[i], x.format, u), '으로', '로')} ${subject(cell(a))} ${distance(gap, x)} 더 ${bigger(x, false, false)}.`, ...(p.times && Number(b[i]) > 0 ? [`${topic(cell(a))} ${cell(b)}의 ${fold(Number(a[i]) / Number(b[i]))}입니다.`] : [])];
  }
  /** 표에 진행 중인 달이 있으면 알린다. 다 지난 달보다 작아 보인다 */
  function unfinished(d: DimKey, rows: unknown[][]): string[] {
    const now = current(d, env.today);
    return rows.some((x) => String(x[at(lb(d))]) === now) && !p.due && base.dateType !== 'month' && !m?.now && !m?.latest ? [`${topic(name(now, d))} 아직 끝나지 않아 ${dateKo(env.today, env.today)}까지의 값입니다.`] : [];
  }
  /** 때마다 앞 때와 견준 답 */
  function paced(t: DimKey): string[] {
    const di = at(c.measures.find((x) => x.role === 'delta')?.name ?? '');
    const ri = at('증감률');
    const [ti, every] = [at(lb(t)), UNIT_OF[t]];
    const past = p.pace === 'yoy' && t !== 'year' ? `작년 같은 ${every}` : `앞선 ${every}`;
    const called = (x: unknown[]): string => (other ? `${name(x[ti], t)} ${who(x, other)}` : name(x[ti], t));
    const moved = (x: unknown[]): string => `${distance(Number(x[di]), m as Measure)}${ri >= 0 && typeof x[ri] === 'number' ? `(${pct(Math.abs(Number(x[ri])))})` : ''}`;
    const s = [`${where(p, env)}의 ${josa(lab, '을', '를')} ${other ? `${and(lb(t), lb(other))}별로` : `${lb(t)}별로`} ${josa(past, '과', '와')} 견주었습니다.`];
    const known = r.rows.filter((x) => typeof x[di] === 'number');
    const by = p.rate && ri >= 0 ? ri : di;
    const order = known.filter((x) => typeof x[by] === 'number').sort((a, b) => Number(b[by]) - Number(a[by]));
    const what1 = other ? '것은' : `${topic(every)}`;
    const verbs = high ? ['오른', '내린', '올랐습니다', '내렸습니다'] : ['늘어난', '줄어든', '늘었습니다', '줄었습니다'];
    const side = (up: boolean): string => {
      const list = (up ? order : [...order].reverse()).filter((x) => (up ? Number(x[di]) > 0 : Number(x[di]) < 0));
      const verb = verbs[up ? 0 : 1];
      if (!list.length) return `${verb} ${what1} 없습니다.`;
      if (p.top && !other && list.length > 1) return `가장 ${by === ri ? '큰 비율로' : '많이'} ${verb} ${every}부터 ${list.slice(0, 5).map((x) => `${called(x)} ${moved(x)}`).join(', ')}입니다.`;
      return `가장 ${by === ri ? '큰 비율로' : '많이'} ${verb} ${what1} ${josa(called(list[0]), '으로', '로')} ${moved(list[0])} ${verbs[up ? 2 : 3]}.`;
    };
    const { first, last } = uneven(p, env.today);
    const whole = r.rows.filter((x) => String(x[ti]) !== first && String(x[ti]) !== last);
    if (!known.length) { if (whole.length) s.push(`견줄 ${past}의 자료가 없어 증감을 내지 못했습니다.`); }
    else {
      const late = known.reduce((a, b) => (String(b[ti]) > String(a[ti]) ? b : a));
      if (!other && !p.top && known.length > 1) s.push(`${topic(called(late))} ${past}보다 ${change(Number(late[mi]), Number(late[mi]) - Number(late[di]), f, unit)}.`);
      const down = p.sort === 'delta_down';
      s.push(side(!down), ...(p.top || (p.sort && !p.rate) ? [] : [side(down)]));
    }
    const { from = '', to = '' } = p.period ?? {};
    for (const [k, day] of [[first, `${dateKo(from, from)}부터`], [last, `${dateKo(to, to)}까지`]]) if (k && r.rows.some((x) => String(x[ti]) === k)) s.push(`${topic(name(k, t))} ${day}의 값이라 견주지 않고 비워 두었습니다.`);
    const blank = new Set(whole.map((x) => String(x[ti])).filter((k) => !known.some((x) => String(x[ti]) === k)));
    if (known.length && blank.size) s.push(`견줄 자료가 없는 ${topic(blank.size > 2 ? `${int(blank.size)}${TIMES[t]}` : [...blank].map((k) => name(k, t)).join(', '))} 비워 두었습니다.`);
    return s;
  }
  /** 두 값을 나란히 견준 답 */
  function apart(a: Measure, b: Measure): string[] {
    const [i, j, k] = [at(a.label), at(b.label), at('차이')];
    const [ua, ub] = [measureUnit(a, p), measureUnit(b, p)];
    const both = (x: unknown[]): string => `${topic(a.label)} ${say(x[i], a.format, ua)}, ${topic(b.label)} ${say(x[j], b.format, ub)}`;
    const more = (x: unknown[]): string => { const v = Number(x[k]); return Math.abs(v) < 1e-9 ? '으로 같습니다' : `${josa(say(x[j], b.format, ub), '으로', '로').slice(say(x[j], b.format, ub).length)} ${subject((v > 0 ? a : b).label)} ${distance(v, a)} 더 ${bigger(a, false, false)}`; };
    const cond1 = cond ? `${cond.replace(/의$/, '')} 건으로 보면 ` : '';
    if (!p.dims.length) return [`${where(p, env)}에서 ${cond1}${both(r.rows[0])}${more(r.rows[0])}.`, ...(p.times && Number(r.rows[0][j]) > 0 ? [`${topic(a.label)} ${b.label}의 ${fold(Number(r.rows[0][i]) / Number(r.rows[0][j]))}입니다.`] : [])];
    const key = p.dims[0];
    const rows = r.rows.filter((x) => typeof x[k] === 'number');
    const s = [`${/^only:entity=/.test(p.measures[0]) ? '' : `${where(p, env)}의 `}${cond ? `${cond} ` : ''}${and(a.label, b.label)}의 차이를 ${p.dims.map(lb).join(', ')}별로 보았습니다.`];
    if (!rows.length) return [...s, '두 값이 모두 있는 것이 없어 차이를 내지 못했습니다.'];
    const low = p.sort === 'asc';
    const top = rows.reduce((x, y) => ((low ? -1 : 1) * (Math.abs(Number(y[k])) - Math.abs(Number(x[k]))) > 0 ? y : x));
    const called = (x: unknown[]): string => (p.dims[1] ? `${who(x, key)} ${who(x, p.dims[1])}` : who(x, key));
    s.push(`차이가 가장 ${low ? '작은' : '큰'} ${isTime(key) ? '때는' : DIMS[key].unit === '명' ? '사람은' : '곳은'} ${josa(called(top), '으로', '로')} ${both(top)}${more(top)}.`);
    // 때로 나눈 표는 큰 때와 작은 때를 함께 말한다. 아직 끝나지 않은 때는 작아 보이므로 견주지 않는다
    if (isTime(key) && !p.dims[1] && !p.top && rows.length > 2) {
      const least = rows.filter((x) => String(x[at(lb(key))]) !== current(key, env.today)).reduce((x, y) => (Math.abs(Number(y[k])) < Math.abs(Number(x[k])) ? y : x));
      s.push(`가장 작은 때는 ${josa(called(least), '으로', '로')} ${distance(Number(least[k]), a)}입니다.`);
    }
    const over = rows.filter((x) => Number(x[k]) < 0).length;
    const unit1 = isTime(key) ? TIMES[key] : DIMS[key].unit ?? '개';
    if (rows.length > 1) s.push(over === rows.length ? `${int(rows.length)}${unit1} 모두 ${subject(b.label)} ${a.label}보다 ${bigger(a, false, false)}.` : over ? `${subject(b.label)} ${a.label}보다 ${bigger(a, false, true)} ${isTime(key) ? '때는' : DIMS[key].unit === '명' ? '사람은' : '곳은'} ${int(over)}${unit1}입니다.` : `${int(rows.length)}${unit1} 모두 ${subject(a.label)} ${b.label}보다 ${rows.some((x) => !Number(x[k])) ? '적지 않습니다' : bigger(a, false, false)}.`);
    return isTime(key) ? [...s, ...unfinished(key, rows)] : s;
  }
  /** 견주어 고른 답: '전자(5,402억 원)보다 매출이 큰 법인은 없습니다' */
  function chosen(key: DimKey, x: Measure): string[] {
    const low = p.sort === 'asc';
    const than = p.than as NonNullable<Plan['than']>;
    const i = at(x.label);
    const u = measureUnit(x, p);
    const unit1 = isTime(key) ? TIMES[key].replace(/ (달|분기|해|주)$/, '') : DIMS[key].unit ?? '개';
    const noun = isTime(key) ? UNIT_OF[key] ?? lb(key) : lb(key);
    // 달처럼 때로 나눈 표는 때의 순서로 놓여 있으므로 견준 차례로 다시 세운다
    const by = than.dim || than.avg ? i : at('차이');
    const rows = r.rows.filter((v) => typeof v[i] === 'number').sort((a, b) => (low ? 1 : -1) * (Number(a[by]) - Number(b[by])));
    const ref = than.dim ? (than.dim === 'entity' ? env.names.get(than.value ?? '') ?? than.value ?? '' : than.value ?? '') : '';
    const mine = than.dim ? rows.find((v) => String(v[at(lb(key))]) === ref) : undefined;
    const rest = rows.filter((v) => v !== mine);
    const refSay = than.dim ? name(ref, key) : '';
    const beside = at('견준 값');
    // 기준이 된 줄이 표에서 빠졌거나 잘려 나갔으면 그 값을 모르는 것이지 자료가 없는 것이 아니다
    const unseen = beside >= 0 ? !rows.length : rows.length >= c.limit;
    const refValue = mine?.[i] ?? (beside >= 0 ? rows[0]?.[beside] : null) ?? null;
    if (than.dim && refValue === null && !unseen && !additive(x)) return [`${refSay}의 ${lab} 자료가 없어 견주지 못했습니다.`, ...empty()];
    const second = ms[1] as Measure | undefined;
    const base1 = than.dim ? `${refSay}${refValue !== null ? `(${say(refValue, x.format, u)})` : unseen ? '' : '(해당하는 자료 없음)'}` : than.avg ? `${noun} 평균${rows.length ? `(${say(rows[0][at('평균')], x.format, u)})` : ''}` : second?.label ?? '';
    // '전자 매출이 케미칼 매출보다'에는 어느 법인인지 이미 들어 있다
    const head = topic(`${/^only:entity=/.test(p.measures[0]) ? '' : `${where(p, env)}에서 `}${subject(lab)} ${base1}보다 ${bigger(x, low, true)} ${noun}`);
    const note = than.avg ? [`평균은 ${subject(lab)} 있는 ${noun}마다 값을 구한 뒤 더해서 ${noun} 수로 나눈 것입니다.`] : [];
    if (!rest.length) return [`${head} ${beside >= 0 && !additive(x) ? '찾지 못했습니다' : '없습니다'}.`, ...note];
    const best = rest[0];
    const cut = rest.length >= (p.top ?? c.limit - (mine ? 1 : 0));
    const detail = than.dim || than.avg ? '' : `${say(best[i], x.format, u)}, ${second ? `${topic(second.label)} ${say(best[at(second.label)], second.format, measureUnit(second, p))}` : ''}`;
    if (rest.length === 1 && !cut) return [`${head} ${who(best, key)} 하나이고 ${detail ? `${topic(x.label)} ${detail}` : say(best[i], x.format, u)}입니다.`, ...note];
    const s = [cut && groups ? `${head} 모두 ${int(groups)}${unit1}이고, 표에는 앞의 ${int(rest.length)}${unit1}만 보여 드립니다.` : cut ? `${head} ${p.top ? '더 있을 수 있어' : '많아'} ${int(rest.length)}${unit1}만 보여 드립니다.` : `${head} 모두 ${int(rest.length)}${unit1}입니다.`];
    if (detail) s.push(`차이가 가장 큰 ${isTime(key) ? '때는' : DIMS[key].unit === '명' ? '사람은' : '곳은'} ${josa(who(best, key), '으로', '로')} ${topic(x.label)} ${detail}입니다.`);
    else {
      s.push(`${subject(who(best, key))} ${josa(say(best[i], x.format, u), '으로', '로')} 가장 ${bigger(x, low, false)}.`);
      const next = rest.slice(1, 3);
      if (next.length) s.push(`이어서 ${next.map((v) => `${subject(who(v, key))} ${say(v[i], x.format, u)}`).join(', ')}입니다.`);
    }
    return [...s, ...note];
  }

  function empty(): string[] {
    const close = near ? closest(near) : null;
    if (close) return [close];
    // 지금 상태를 보는 값은 기간을 넓혀도 달라지지 않는다
    if (p.limits.length) return [p.period && !m?.latest && !m?.now ? '기준이 되는 값을 바꾸거나 기간을 넓혀 다시 물어봐 주세요.' : '기준이 되는 값을 바꾸어 다시 물어봐 주세요.'];
    if (p.period) return ['기간을 넓혀 다시 물어봐 주세요.'];
    return p.entities.length && env.names.size > p.entities.length ? ['다른 법인까지 넓혀 다시 물어봐 주세요.'] : [];
  }
  /** 기준에 가장 가까운 것 하나를 부르는 말 */
  function closest(x: Near): string | null {
    const row = x.result.rows[0];
    const low = x.plan.sort === 'asc';
    const n = measuresOf(x.plan)[0] as Measure | undefined;
    const f1: ValueFormat = n?.format ?? 'krw';
    const big = f1 === 'pct' || (f1 === 'num' && !/^SUM\([^/]*\)$/.test(n?.sql ?? '')) ? ['높은', '낮은'] : f1 === 'krw' ? ['큰', '작은'] : f1 === 'days' ? ['긴', '짧은'] : ['많은', '적은'];
    if (x.plan.kind === 'agg') {
      if (x.plan.lap && x.plan.dims.length === 2) {
        const [a, b] = x.plan.dims.map((k) => x.result.columns.indexOf(dimLabel(baseOf(x.plan, n), k)));
        const [v, from, count] = [n?.label ?? '', '법인', '건수'].map((k) => x.result.columns.indexOf(k));
        const many = x.plan.limits.every((l) => l.on === 'count') && count >= 0;
        const value = row[many ? count : v];
        if (typeof value !== 'number') return null;
        return `가장 ${low ? '적은' : many || f1 === 'int' ? '많은' : '큰'} 것은 ${josa(`${name(row[a], x.plan.dims[0])} ${from >= 0 && row[from] ? `${String(row[from])}의 ` : ''}${name(row[b], x.plan.dims[1])}`, '으로', '로')} ${many ? `${int(value)}건` : say(value, f1, n ? measureUnit(n, x.plan) : undefined)}입니다.`;
      }
      const k = x.plan.dims[0];
      const v = row[x.result.columns.indexOf(n?.label ?? '')];
      const from = x.result.columns.indexOf('법인');
      const cell = row[x.result.columns.indexOf(dimLabel(baseOf(x.plan, n), k))];
      if (typeof v !== 'number' || x.plan.dims.length !== 1 || cell == null) return null;
      return `${n ? `${subject(joined(cond, n.label))} ` : ''}가장 ${big[low ? 1 : 0]} ${isTime(k) ? '때는' : DIMS[k].unit === '명' ? '사람은' : DIMS[k].unit === '곳' ? '곳은' : '것은'} ${josa(`${k !== 'entity' && from >= 0 && row[from] ? `${String(row[from])}의 ` : ''}${name(cell, k)}`, '으로', '로')} ${say(v, f1, n ? measureUnit(n, x.plan) : undefined)}입니다.`;
    }
    const col = n?.row ?? base.amount;
    const i = x.cols.findIndex((y) => col?.replace(/^abs\((.*)\)$/, '$1').endsWith(`.${y.name}`) || y.name === n?.label);
    if (i < 0 || typeof row[i] !== 'number') return null;
    const day = x.cols.findIndex((y) => y.name === base.date?.split('.')[1]);
    const by = WHO.map((w) => x.cols.findIndex((y, j) => j !== i && (y.name === w || y.label === w) && y.format === 'text')).find((j) => j >= 0) ?? -1;
    const fv = n?.row ? n.format : x.cols[i].format;
    return `${subject(x.cols[i].label.replace(/\(원\)$/, ''))} 가장 ${big[low ? 1 : 0]} 것은 ${[day >= 0 && row[day] ? (x.cols[day].format === 'month' ? monthKo(String(row[day])) : dateKo(String(row[day]).slice(0, 10), env.today)) : '', by >= 0 && row[by] ? `${String(row[by])} 건` : '한 건'].filter(Boolean).join(' ')}으로 ${say(Math.abs(row[i] as number), fv)}입니다.`;
  }
  /** 그 건을 누가 했는지 물었으면 거기 적힌 사람을 덧붙인다 */
  function by(row: unknown[], first?: string): string[] {
    const isPerson = (n: string): boolean => n === 'emp_name' || (n === '담당자' && !!base.dims.assignee) || base.list.some((l) => l.includes('emp_name AS') && l.split(' AS ')[1].replace(/"/g, '') === n);
    const called = (x: ResultColumn): string => (x.name === 'emp_name' ? (base.table === 'card_transactions' ? '카드를 쓴 사람' : '직원') : x.label);
    const people = p.who ? cols.flatMap((x, i) => (isPerson(x.name) ? [{ label: called(x), name: row[i] ? String(row[i]) : '' }] : [])) : [];
    // 카드처럼 한 사람뿐이고 앞 문장에서 이미 불렀으면 되풀이하지 않는다
    if (!people.length || (first && people.length === 1 && people[0].name && first.includes(people[0].name))) return first ? [first] : [];
    const said = people.map((x, i) => `${topic(x.label)} ${x.name ? `${x.name}${i === people.length - 1 ? '입니다' : ''}` : `적혀 있지 ${i === people.length - 1 ? '않습니다' : '않고'}`}`).join(', ');
    return [...(first ? [first] : []), `이 건의 ${said}.`];
  }
  function whoAt(not: number): number {
    return WHO.map((w) => cols.findIndex((x, i) => i !== not && (x.name === w || x.label === w) && x.format === 'text')).find((i) => i >= 0) ?? -1;
  }
  /** 범위와 기준을 밝히고 마무리한다 */
  function finish(s: string[]): string {
    const tail: string[] = [];
    const ones = [...new Set(ms.map((x) => oneOf(x.key)).filter((d): d is DimKey => !!d))];
    if (p.period) {
      const now = periodText(p.period, env.today);
      const by = dateBasis();
      if (p.compare && /비교할 수 없습니다/.test(p.lead ?? '')) tail.push('두 기간 모두 자료가 있는 때로 다시 물어봐 주세요.');
      else if (p.compare) tail.push(`비교한 기간은 ${and(now, periodText(rivalOf(p), env.today))}입니다.`);
      else if (m && ms.length === 1 && standing(m, p) && !p.dims.some(isTime)) {
        const people = m.key === 'headcount';
        tail.push(p.period.to < env.today ? `${dateKo(p.period.to, env.today)}에 ${people ? '재직하거나 휴직 중이던 사람' : `등록되어 있던 ${base.noun}`}${people ? '을' : josa(base.noun, '을', '를').slice(base.noun.length)} 세었습니다.` : `${dateKo(env.today, env.today)} 현재의 상태입니다.`);
        tail.push(`${people ? '새로 들어온 사람' : `새로 등록한 ${base.noun}`}만 보려면 '${p.period.say} ${people ? '입사자' : `신규 ${base.noun}`} 수'라고 물어봐 주세요.`);
      }
      else tail.push(`${p.assumed ? '기간을 말씀하지 않으셔서 ' : ''}${by}${now}의 자료를 보았습니다.`);
      if (p.compare && isPartial(p.period)) tail.push('아직 끝나지 않은 기간이라 지난 날수만큼만 비교했습니다.');
    } else if (m?.latest && base.dateType !== 'month' && !p.dims.some(isTime)) tail.push('가장 최근 값으로 보았습니다.');
    else if (ms.length > 1 && !ms.every((x) => x.now) && ms.some((x) => x.now)) tail.push(`${topic(ms.filter((x) => x.now).map((x) => x.label).join(', '))} ${dateKo(env.today, env.today)} 현재의 상태입니다.`);
    else if (m?.now || p.conds.some((x) => COND[x.key].now) || contractState(p)) tail.push(`${dateKo(env.today, env.today)} 현재의 상태입니다.`);
    if (rule) {
      const cfg = env.cfg();
      const codes = p.entities.length ? p.entities : [...env.names.keys()];
      const texts = [...new Set(codes.map((e) => fillLogic(INDICATOR[rule].logic, INDICATOR[rule].params, { ...cfg.get(rule, e).params, ...(p.rule?.params ?? {}) }).replace(/(?:한 건에 )?(?<![\d,])0원 이상 /, '')))];
      const least = INDICATOR[rule].params.some((x) => x.key === 'min_krw' && x.label === '최소 금액');
      const free = least && p.rule?.params.min_krw === 0;
      const rest = !INDICATOR[rule].params.some((x) => x.type !== 'list') ? '' : free ? ' 금액과 상관없이 모두 보았습니다.' : least && p.rule?.params.min_krw == null ? " 이 기준에 못 미치는 건은 들어 있지 않습니다. 적은 금액까지 보려면 질문에 '금액 상관없이'를 붙여 주세요." : ' 이 기준에 못 미치는 건은 들어 있지 않습니다.';
      tail.push(`찾은 기준은 '${texts[0]}'입니다.${texts.length > 1 ? ' 법인마다 정해 둔 기준이 다르면 그 기준을 따랐습니다.' : ''}${rest}`);
      if (!p.period && r.rows.length) tail.push('자료가 있는 기간을 모두 보았으므로, 최근 거래만 올리는 알림보다 건수가 많을 수 있습니다.');
    }
    // 나눈 수에 들지 않은 것을 밝힌다. 카드를 쓰지 않은 직원까지 넣은 평균으로 읽으면 값이 작게 보인다
    for (const d of ones) { const x = ms.find((y) => oneOf(y.key) === d) as Measure; const n = measureOf(plainKey(x.key), x.base); tail.push(`${subject(/(?:^|:)count:/.test(x.key) || n.sql === 'COUNT(*)' ? nounOf(x, baseOf(p, x).noun) : n.label)} 없는 ${topic(oneSay(d, x.base))} 세지 않았습니다.`); }
    for (const c of p.conds) if (c.span) tail.push(madeSay(c.key as MadeKey | IdleKey, c.span, c.not));
    for (const x of ms) if (RATIO_SAY[plainKey(x.key)]) tail.push(RATIO_SAY[plainKey(x.key)]);
    if (ms.some((x) => plainKey(x.key) === 'collect_rate')) tail.push('회수 기일이 아직 되지 않은 매출도 들어 있어 최근 매출일수록 회수율이 낮게 나옵니다.');
    if (ms.some((x) => x.key === 'overtime_avg')) tail.push('한 사람이 한 달에 한 시간의 평균입니다.');
    const each = p.dims.find(isTime);
    // 위험도처럼 날마다 재는 값은 함께 본 다른 값의 기간을 더하지 않고 마지막 것만 본다
    const newest = ms.length > 1 && p.period && p.period.to >= env.today && !each ? ms.filter((x) => x.latest && baseOf({ ...p, base: x.base }, x).dateType !== 'month') : [];
    if (newest.length) tail.push(`${topic(newest.map((x) => x.label).join(', '))} 가장 최근 값입니다.`);
    if (p.period && each && ms.some((x) => standing(x, p))) tail.push(`${topic(ms.filter((x) => standing(x, p)).map((x) => x.label).join(', '))} ${each === 'day' ? '그날' : `${EVERY[each]}마다 마지막 날에`} 있던 수입니다.`);
    if (p.compare && standing(m, p)) tail.push(`${topic(m?.label ?? '')} 두 기간의 마지막 날에 있던 수입니다.`);
    const nowAmong = p.period && ms.length > 1 && !p.dims.some(isTime) ? ms.filter((x) => standing(x, p) || (x.now && p.assumed)) : [];
    if (nowAmong.length && p.period && p.period.to < env.today && nowAmong.every((x) => standing(x, p))) tail.push(`${topic(nowAmong.map((x) => x.label).join(', '))} ${dateKo(p.period.to, env.today)}에 있던 수입니다.`);
    else if (nowAmong.length) tail.push(`${topic(nowAmong.map((x) => x.label).join(', '))} ${dateKo(env.today, env.today)} 현재의 상태입니다.`);
    tail.push(...hours(p));
    if (p.conds.some((x) => x.key === 'injury') && !rule) tail.push('산재에는 다친 사람이 없는 아차사고를 넣지 않았습니다.');
    if (p.conds.some((x) => x.key === 'flagged' && !x.not) && base.table !== 'risk_alerts') tail.push('지표나 AI가 찾은 알림이 아직 끝나지 않은 것만 보았습니다.');
    if (p.conds.some((x) => x.key === 'on_leave')) tail.push('육아휴직 중인 직원은 넣지 않았습니다.');
    if (p.dims.includes('country') && !base.dims.country?.label && !rule) tail.push('국가는 법인이 있는 나라로 나누었습니다.');
    // 국내와 해외를 나란히 견주었으면 한쪽만 풀이해도 뜻이 통한다
    const where = ['abroad', 'domestic', 'vendor_abroad', 'vendor_domestic', 'customer_abroad', 'customer_domestic'].find((k) => p.conds.some((x) => x.key === k) || sideKeys(p.measures).includes(`#${k}`));
    if (where && !rule) { const out = where.endsWith('abroad'); tail.push(`${out ? '해외는' : '국내는'} ${where.startsWith('vendor') ? '그 거래처와 거래한' : where.startsWith('customer') ? '그 고객과 거래한' : base.table === 'card_transactions' ? '카드를 쓴 직원의' : '출장을 간 직원의'} 법인이 있는 나라 ${out ? '밖' : '안'}을 뜻합니다.`); }
    // 매출 전표의 금액만 그렇다. 월별 재무의 매출은 반품을 뺀 값이다
    const told = (d: 'dept' | 'emp'): boolean => p.dims.includes(d) || sideKeys(p.measures).includes(d) || p.names.some((n) => n.dim === d) || (d === 'dept' && ones.includes(d));
    // 알림은 거래 상대나 사람이 적힌 것만 이름으로 묶인다
    if (base.table === 'risk_alerts' && r.rows.length) for (const d of ['vendor', 'customer', 'merchant', 'emp', 'dept'] as DimKey[]) if (p.dims.includes(d) || p.names.some((n) => n.dim === d)) { tail.push(ON_ALERT[d] as string); break; }
    if (DOER[base.table] && r.rows.length && !rule && !p.who) {
      if (told('dept')) tail.push(`부서는 ${DOER[base.table]}의 부서${DESK.has(base.table) ? '라 돈을 쓴 부서와 다를 수 있습니다' : '입니다'}.`);
      else if (told('emp') && DESK.has(base.table)) tail.push(`직원은 ${DOER[base.table]}입니다.`);
    }
    if (r.rows.length && ms.some((x) => plainKey(x.key) === 'expense')) tail.push('비용은 비용 계정으로 적은 전표를 더한 값이고, 매출원가와 급여도 들어 있습니다.');
    // 전표는 한 줄에 차변과 대변이 함께 있어 어느 쪽의 계정을 보았는지 밝힌다
    if (base.table === 'journal_entries' && r.rows.length && !rule) {
      for (const n of p.names) if (n.dim === 'account' && n.side !== '대변') tail.push(n.side === '양쪽' ? `${n.names[0]} 계정을 차변에 적은 전표와 대변에 적은 전표를 모두 보았습니다.` : n.side ? '' : `${n.names[0]} 계정은 차변에 적은 것만 보았습니다.`);
      if (p.dims.includes('account') && !ms.some((x) => plainKey(x.key) === 'expense')) tail.push('계정은 차변에 적은 계정입니다.');
    }
    if (r.rows.length && (ms.some((x) => !/(?:^|:)count:/.test(x.key) && plainKey(x.key) === 'sales') || (p.kind === 'list' && base.table === 'ar_invoices' && (!m || m.key === 'count:sales')))) tail.push(ms.length > 1 ? '매출은 반품을 빼기 전 금액입니다.' : '반품을 빼기 전 금액입니다.');
    // 여러 직급을 나란히 부를 때는 '사원급'이라고 하지 않아도 직급인 줄 안다
    return [...(p.lead ? [p.lead] : []), ...s, ...tail, ...p.notes].filter(Boolean).join(' ').replace(/사원급(?=, )|(?<=, )사원급/g, '사원').replace(/전체의 전체 /g, '전체의 ');
  }
  /** 함께 보인 값의 날짜 기준이 다르면 값마다 밝힌다: '매입액은 장부에 올린 날, 지급액은 지급한 날 기준으로 ' */
  function dateBasis(): string {
    const by = new Map<string, string[]>();
    for (const x of ms.length ? ms : [undefined]) {
      if (x && standing(x, p)) continue;
      if (x && ms.length > 1 && (x.latest || (x.now && p.assumed && !p.dims.some(isTime)))) continue;
      const b = x ? baseOf(rule ? p : { ...p, base: x.base }, x) : base;
      const said = b.dateLabel && !/월말|기준일/.test(b.dateLabel) ? b.dateLabel : '';
      if (said) by.set(said, [...(by.get(said) ?? []), x?.label ?? '']);
    }
    if (by.size < 2) return by.size ? `${[...by.keys()][0]} 기준으로 ` : '';
    return `${[...by].map(([d, l]) => `${josa(l.join(', '), '은', '는')} ${d}`).join(', ')} 기준으로 `;
  }
}

/** 알림을 이름으로 묶었을 때 어떤 알림을 어떻게 세었는지 */
const ON_ALERT: Partial<Record<DimKey, string>> = {
  vendor: '거래 상대로 거래처가 적힌 알림만 세었습니다.', customer: '거래 상대로 고객이 적힌 알림만 세었습니다.', merchant: '법인카드 알림을 결제한 가맹점으로 세었습니다.',
  emp: '카드 알림은 카드를 쓴 사람으로, 나머지는 알림에 적힌 직원으로 세었습니다. 직원이 적히지 않은 알림은 들어 있지 않습니다.', dept: '카드 알림은 카드를 쓴 사람의 부서로, 나머지는 알림에 적힌 직원의 부서로 세었습니다. 직원이 적히지 않은 알림은 들어 있지 않습니다.',
};
/** 빈 기간을 셀 때의 단위 */
const TIMES: Record<string, string> = { year: '개 해', quarter: '개 분기', month: '개 달', week: '개 주', day: '일' };

const EVERY: Record<string, string> = { year: '해', quarter: '분기', month: '달', week: '주' };
const UNIT_OF: Record<string, string> = { ...EVERY, day: '날' };

/** 직원별로 볼 뜻이 있는 자료 */
const BY_EMP = new Set(['card_transactions', 'payroll', 'access_logs', 'leaves', 'business_trips', 'journal_entries']);
const AXES: DimKey[] = ['entity', 'vendor', 'customer', 'category', 'dept', 'emp', 'process', 'indicator', 'item', 'account', 'site', 'cause', 'warehouse'];

/** 이어서 물어볼 만한 것. 정말 답할 수 있는지는 부르는 쪽에서 다시 해석해 확인한다 */
export function nextPlans(plan: Plan, codes: string[]): Plan[] {
  const p = unpart(plan);
  const m = measuresOf(p)[0];
  const base = baseOf(p, m);
  const rule = p.base.startsWith('rule:');
  const master = p.base === 'vendors' || p.base === 'customers' || p.base === 'employees';
  const wide = p.entities.length !== 1 && codes.length > 1;
  const rows = p.limits.filter((l) => l.on === 'row');
  const make = (x: Partial<Plan>): Plan => ({ ...structuredClone(p), notes: [], kind: 'agg', top: undefined, topPct: undefined, sort: undefined, share: undefined, compare: undefined, against: undefined, than: undefined, gap: undefined, times: undefined, rate: undefined, pace: undefined, since: undefined, lap: undefined, limits: rows, measures: p.measures.length ? p.measures.slice(0, 1).map((k) => { const one = k.replace(/^only:[^:]*:/, ''); const d = oneOf(one); return x.kind === 'list' ? plainKey(one) : d && x.dims?.includes(d) ? one.replace(`each:${d}:`, '') : one; }) : [rule ? 'rule_count' : base.sum ?? base.count], ...x });
  const free = AXES.filter((d) => base.dims[d] && !base.dims[d]?.quiet && !p.dims.includes(d) && !p.names.some((n) => n.dim === d) && !p.values.some((v) => v.dim === d) && (d !== 'entity' || wide) && (d !== 'emp' || rule || BY_EMP.has(p.base)) && !(master && d !== 'entity'));
  // '법인당 매출'을 보았으면 법인마다의 값부터 권한다
  const one = p.measures[0] ? oneOf(p.measures[0]) : undefined;
  const by = [...free].sort((a, b) => Number(b === one) - Number(a === one)).slice(0, 3).map((d) => make({ dims: [d], ...(DIMS[d].local ? { top: 10, sort: 'desc' as const } : {}) }));
  const now = !!m?.now || p.conds.some((c) => COND[c.key].now) || rule || master || p.base === 'user_roles';
  const monthly = base.dims.month && !p.dims.some(isTime) && !now ? [make({ dims: ['month'], ...(p.period && ['range', 'year', 'half'].includes(p.period.unit) && !/일|주|한 달/.test(p.period.say) ? {} : { period: null }) })] : [];
  if (p.kind === 'list') return [...by.slice(0, 2), ...monthly, ...by.slice(2)];
  const detail = (p.conds.length || p.values.length || p.names.length || rule) && base.dateType !== 'month' && !p.share && !p.compare ? [make({ kind: 'list', dims: [], sort: 'recent', ...(rule ? { measures: [] } : {}), limits: p.limits.filter((l) => l.on === 'row' || l.on === 'value') })] : [];
  const versus = p.period && !p.assumed && !p.compare && !m?.latest && !m?.now && ['month', 'quarter'].includes(p.period.unit) && !p.dims.some(isTime) ? [make({ compare: 'prev' })] : [];
  return [...monthly, ...versus, ...detail, ...by];
}
