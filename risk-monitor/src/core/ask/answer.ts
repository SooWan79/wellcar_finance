// 조회 결과로 답 문장을 쓰고, 이어서 물어볼 만한 질문을 고른다. 숫자는 모두 결과에서 계산한다.
import type { ResultSet, ValueFormat } from '../types.ts';
import type { ResultColumn } from '../api/contract.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { fillLogic } from '../detect/config.ts';
import type { DetectConfig } from '../detect/config.ts';
import { dateKo, dateTimeKo, dec, int, josa, monthKo, pct, show, won } from '../format.ts';
import { monthOf } from '../time.ts';
import { COND, DIMS } from './semantic.ts';
import type { DimKey, Measure } from './semantic.ts';
import { AGE, DUE, LIST_LIMIT, baseOf, measuresOf, shareOfCond } from './compile.ts';
import type { Compiled } from './compile.ts';
import { RULE_WORDS } from './rules.ts';
import { isTime } from './plan.ts';
import type { Limit, Plan } from './plan.ts';
import { earlier, isPartial, periodText } from './period.ts';

export interface AnswerEnv {
  today: string;
  /** 법인 코드와 짧은 이름 */
  names: Map<string, string>;
  /** 볼 수 있는 범위를 부르는 말 */
  scope: string;
  cfg: () => DetectConfig;
}
export interface Total { n: number; total: number | null }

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
const subject = (w: string): string => josa(w, '이', '가');
const measureUnit = (m: Measure, p: Plan): string => m.unit ?? (m.key.endsWith('count') || m.sql === 'COUNT(*)' ? baseOf(p, m).unit : m.format === 'num' ? '' : '건');

// ───── 질문을 다시 쓰기 ─────
/** 해석기가 그대로 알아듣는 조건 이름 */
const COND_SAY: Record<string, string> = {
  night: '심야', weekend: '주말', holiday: '휴일', public_holiday: '공휴일', abroad: '해외에서', no_receipt: '영수증이 없는', unsettled: '미정산', no_approval: '승인 없는', overdue: '기한이 지난', overdue_n: '기한이 {n}일 넘게 지난',
  new_vendor: '신규 거래처', new_customer: '신규 고객', closed_vendor: '휴폐업한 거래처', related: '특수관계자', subcontract: '하도급', manual: '수기', reversal: '역분개', resigned: '퇴직자', open_alert: '미해결', working: '처리 중인', closed_alert: '종결된',
  ai_found: 'AI가 찾은', rule_found: 'Rule 지표가 찾은', no_po: '발주가 있는', expiring: '{n}일 안에 만료되는', ends: '끝나는', ended: '만료된', fresh: '신규', foreign: '외화', no_invoice: '송장 없는', due_in: '{n}일 안에 기한이 돌아오는', due_open: '기한이 돌아오는', self_approved: '작성자와 승인자가 같은', no_memo: '적요가 비어 있는', active_account: '활성', unused_account: '오래 사용하지 않은', disposed: '처분한', has_defect: '불합격',
};
const limitSay = (l: Limit): string => {
  const v = (n: number): string => (l.kind === 'krw' ? won(n) : l.kind === 'pct' ? `${n}%` : l.kind === 'hours' ? `${n}시간` : l.kind === 'int' ? `${n}건` : `${n}점`);
  if (l.min != null && l.max != null) return l.maxStrict ? `${v(l.min)} 이상 ${v(l.max)} 미만` : `${v(l.min)}에서 ${v(l.max)}`;
  return l.min != null ? `${v(l.min)} ${l.minStrict ? '넘는' : '이상'}` : `${v(l.max as number)} ${l.maxStrict ? '미만' : '이하'}`;
};
const REVENUE = /^(sales|fin_sales)$/;

/** 풀어 낸 뜻을 사람이 물을 법한 한 줄로 쓴다. 이 글을 다시 물으면 같은 뜻으로 풀린다 */
export function renderQuestion(p: Plan, env: Pick<AnswerEnv, 'names'>): string {
  const rule = p.base.startsWith('rule:') ? INDICATOR[p.base.slice(5)] : null;
  const m = measuresOf(p)[0] as Measure | undefined;
  const base = baseOf(p, m);
  const out: string[] = [];
  if (p.period && !p.assumed) out.push(p.period.say);
  if (p.etype) out.push(p.etype === 'KR' ? '국내 법인' : p.etype === 'OVERSEAS' ? '해외 법인' : '');
  if (p.entities.length) out.push(p.entities.map((c) => env.names.get(c) ?? c).join(', '));
  for (const n of p.names) out.push(n.names.length === 1 ? n.names[0] : n.say);
  for (const c of p.conds) out.push((COND_SAY[c.key] ?? COND[c.key].label).replace('{n}', String(c.n ?? COND[c.key].n)));
  for (const v of p.values) out.push(v.dim === 'severity' && typeof v.value === 'number' ? `${v.say.split(' ')[0]} 등급` : v.say);
  const { days, min_krw } = p.rule?.params ?? {};
  const told = rule ? [days != null ? `${days}일 ${rule.logic.includes('{days}일 안') ? '안에' : '넘은'}` : '', min_krw != null ? `${won(Number(min_krw))} 이상` : ''].filter(Boolean).join(' ') : '';
  const rows = p.limits.filter((l) => l.on === 'row' || l.on === 'value').map(limitSay);
  const label = rule ? `${told} ${rule.name}${RULE_WORDS[rule.id].say.some((l) => l.includes('지표')) ? ' 지표' : ''}`.trim() : m && !m.key.startsWith('rule') ? (REVENUE.test(m.key) ? '매출' : m.key.startsWith('count:') ? nounOf(m, base.noun) : m.label) : base.noun;
  if (p.kind === 'list') {
    if (p.sort === 'oldest') out.push('가장 오래된');
    out.push(...(m?.row && p.limits.some((l) => l.on === 'value') ? [label, ...rows, `${base.noun} 내역`] : [...rows, rule ? label : `${m && m.key !== base.sum && m.key !== base.count ? label : base.noun} 내역`]));
    if (p.top) out.push(p.sort === 'desc' ? `큰 순서로 ${p.top}건` : `${p.top}건`);
    return tidy(out);
  }
  // '1억 원 넘는 거래처별'은 거래처의 합계를 뜻하므로 한 건의 금액이면 그렇다고 적는다
  out.push(...rows.map((r) => (p.dims.length ? `건당 ${r}` : r)), ...p.limits.filter((x) => x.on === 'group' || x.on === 'count').map(limitSay));
  const measures = [label, ...measuresOf(p).slice(1).map((x) => x.label)];
  out.push(...p.dims.map((d) => `${DIMS[d].words.includes(DIMS[d].label) ? DIMS[d].label : DIMS[d].words.find((w) => /^[가-힣]+$/.test(w)) ?? DIMS[d].label}별`), measures.map((x, i) => (i < measures.length - 1 ? josa(x, '과', '와') : x)).join(' '));
  if (rule) out.push(p.measures[0] === 'rule_amount' ? '금액 합계' : '건수');
  if (m?.key.startsWith('count:')) out.push('건수');
  if (!rule && !p.dims.length && !p.share && !p.compare && m?.format === 'krw' && !m.ratio && !m.key.startsWith('avg:')) out.push('합계');
  if (p.share) out.push('비중');
  if (p.compare) out.push(p.compare === 'yoy' ? '전년 대비' : p.period?.unit === 'quarter' ? '전 분기 대비' : '전월 대비');
  if (p.dims.some(isTime) && p.dims.length === 1 && !p.top) out.push('추이');
  if (p.top) out.push(`${p.sort === 'asc' ? '하위' : '상위'} ${p.top}${DIMS[p.dims[p.dims.length - 1]]?.unit ?? '개'}`);
  return tidy(out);
}
/** '계좌를 바꾼', '계좌 변경'에서 바꾸었다는 말 */
const CHANGED = '(?: 변경|(?:를|을|가) (?:바꾼|바뀐|변경한|변경된|교체한|교체된|고친)(?: 적이? ?있는)?)?';
/** '계좌 변경 법인별 거래처 정보 변경 건수'를 '법인별 거래처 계좌 변경 건수'로 */
const tidy = (out: string[]): string => out.filter(Boolean).join(' ').replace(new RegExp(`(계좌)(?:번호)?${CHANGED} ((?:\\S+별 )*)거래처 정보 변경`), '$2거래처 $1 변경');

// ───── 답 문장 ─────
/** 때와 곳은 이름 앞에 그대로 붙인다: '심야 카드 사용' */
const BEFORE: Record<string, string> = { foreign: '외화',  night: '심야', weekend: '주말', holiday: '휴일', public_holiday: '공휴일', abroad: '해외' };
/** 측정값이 이미 어떤 건만 보는 것이면 그 이름으로 부른다 */
const NOUN: Record<string, string> = {
  unpaid: '미지급 송장', receivable: '매출채권', overdue_ar: '연체된 매출채권', unsettled: '정산하지 않은 카드 사용', scrap: '폐기', login_fail: '로그인 실패', download_count: '다운로드', download_rows: '다운로드',
  late_inspection: '기한이 지난 안전 점검', bank_out: '이체', bank_in: '입금', resign_count: '퇴직', per_person: '카드 사용',
};
const nounOf = (m: Measure | undefined, noun: string): string => (m ? NOUN[m.key.replace(/^count:/, '')] ?? noun : noun);

/** '다음 달에 끝나는', '지난주에 기한이 지난' */
const dueWords = (p: Plan, key: string, today: string): string => {
  const { say: when, end } = p.period as NonNullable<Plan['period']>;
  const over = p.due === 'past' || end < today;
  return `${when}${/^(올해|오늘|내일|어제)$/.test(when) || /(까지|안에)$/.test(when) ? '' : '에'} ${key === 'ends' ? (over ? '끝난' : '끝나는') : over ? '기한이 지난' : '기한이 돌아오는'}`;
};
/** 조건을 풀어 쓴 말: '심야 유흥주점 100만 원 넘는' */
function conditions(p: Plan, m: Measure | undefined, today: string): string {
  const out: string[] = [];
  for (const n of p.names) out.push(n.names.length === 1 ? n.names[0] : `이름에 ${josa(`'${n.say}'`, '이', '가')} 들어간 ${DIMS[n.dim].label}의`);
  for (const c of p.conds) out.push(p.due && p.period && (c.key === 'ends' || c.key === 'due_open') ? dueWords(p, c.key, today) : c.key === 'no_memo' && p.base !== 'journal_entries' ? '메모가 비어 있는' : BEFORE[c.key] ?? COND[c.key].label.replace('{n}', String(c.n ?? COND[c.key].n ?? '')));
  if (p.values.length) out.push(p.values.map((v) => (v.dim === 'severity' && typeof v.value === 'number' ? `${v.say.split(' ')[0]} 등급` : v.dim === 'grade' && p.base !== 'customers' ? `${v.say} 고객의` : v.say)).join(p.values.every((v) => v.dim === p.values[0].dim) ? ', ' : ' '));
  for (const l of p.limits) if (l.on === 'row' || l.on === 'value') out.push(`${l.on === 'value' && m ? `${subject(m.label)} ` : ''}${limitSay(l)}`);
  return out.join(' ');
}
const joined = (cond: string, noun: string): string => (cond ? `${cond} ${noun}`.replace(new RegExp(`(?:거래처의 )?(계좌(?:번호)?|주소|대표자)${CHANGED} 거래처 정보 변경`), '거래처 $1 변경').replace(/거래처의 거래처/, '거래처').replace(/고객의 고객/, '고객').replace(/특수관계자와의 (거래처|고객)$/, '특수관계자인 $1').replace(/퇴직자의 직원/, '퇴직한 직원') : noun);

const where = (p: Plan, env: AnswerEnv): string => (p.entities.length ? p.entities.map((c) => env.names.get(c) ?? c).join(', ') : p.etype === 'KR' ? '국내 법인' : p.etype === 'OVERSEAS' ? '해외 법인' : env.scope);
const change = (now: number, before: number, f: ValueFormat, unit?: string): string => {
  const d = now - before;
  if (Math.abs(d) < 1e-9) return '변화가 없습니다';
  const amount = f === 'pct' ? `${dec(Math.abs(d), 1)}%포인트` : say(Math.abs(d), f, unit);
  const rate = f !== 'pct' && before ? `(${pct(Math.abs((100 * d) / before))})` : '';
  return `${amount}${rate} ${f === 'pct' ? (d > 0 ? '올랐습니다' : '내렸습니다') : d > 0 ? '늘었습니다' : '줄었습니다'}`;
};

/** 견준 기간을 문장에서 부르는 말. 날짜는 답 끝에 한 번만 적는다 */
const before0 = (p: Plan, col: string): string => {
  if (p.compare === 'yoy') return '작년 같은 기간';
  const b = earlier(p.period as NonNullable<Plan['period']>, 'prev');
  return ['quarter', 'week', 'half'].includes(b.unit) ? `${b.say}${isPartial(b) ? ' 같은 날수까지' : ''}` : /~/.test(col) ? '바로 앞 기간' : col;
};

export function writeAnswer(p: Plan, c: Compiled, r: ResultSet, cols: ResultColumn[], total: Total | null, env: AnswerEnv): string {
  const ms = measuresOf(p);
  const m = ms[0] as Measure | undefined;
  const base = baseOf(p, m);
  const at = (col: string): number => r.columns.indexOf(col);
  const out: string[] = [];
  const rule = p.base.startsWith('rule:') ? p.base.slice(5) : null;
  const cond = conditions(p, m, env.today);
  const what = joined(cond, nounOf(m, base.noun));

  if (p.kind === 'list') {
    if (!r.rows.length) return finish([`${where(p, env)}에서 ${rule ? `'${INDICATOR[rule].name}' 지표에 맞는 건을` : josa(what, '을', '를')} 찾지 못했습니다.`, ...empty()]);
    const n = total?.n ?? r.rows.length;
    const amount = total?.total != null && base.amount ? `이고, 금액을 모두 더하면 ${won(total.total)}입니다` : '입니다';
    out.push(rule ? `${where(p, env)}에서 '${INDICATOR[rule].name}'에 해당해 확인이 필요한 건은 ${int(n)}건${amount}.` : `${topic(`${where(p, env)}의 ${what}`)} 모두 ${int(n)}${base.unit}${amount}.`);
    const money = cols.findIndex((x) => x.format === 'krw');
    const pick = m?.row && p.limits.some((l) => l.on === 'value') ? Math.max(cols.findIndex((x) => x.name === m.label), cols.findIndex((x) => m.row?.endsWith(`.${x.name}`) && /^\w+\.\w+$/.test(m.row))) : money;
    const grade = base.table === 'risk_alerts' ? cols.findIndex((x) => x.name === '심각도') : -1;
    if (grade >= 0 && n <= r.rows.length && !p.values.some((v) => v.dim === 'severity')) out.push(`심각도로 나누면 ${['위험', '경고', '주의', '참고'].map((g) => [g, r.rows.filter((x) => x[grade] === g).length] as const).filter(([, k]) => k).map(([g, k]) => `${g} ${int(k)}건`).join(', ')}입니다.`);
    if (r.rows.length > 1 && (p.sort === 'oldest' || p.newest)) {
      const first = r.rows[0];
      const age = cols.findIndex((x) => x.name === ((p.newest ? null : AGE[base.table]) ?? base.date ?? '').split('.')[1]);
      const who = cols.findIndex((x) => /vendor_name|customer_name|emp_name|payee|counterparty_name/.test(x.name));
      const day = age >= 0 && first[age] ? dateKo(String(first[age]).slice(0, 10), env.today) : '';
      // 알림 제목에는 상대와 금액이 이미 들어 있다
      const title = grade >= 0 ? cols.findIndex((x) => x.name === 'title' || x.label === '알림 제목') : -1;
      if (day && title >= 0) out.push(`가장 ${p.newest ? '최근' : '오래된'} 것은 ${day}의 ${String(first[title])}이며, 지금은 '${String(first[cols.findIndex((x) => x.label === '처리 상태')] ?? '')}' 상태입니다.`);
      else if (day) out.push(`가장 ${p.newest ? '최근 것은' : `오래된 것은 ${cols[age].label.replace(/\(원\)$/, '')}이`} ${day}${p.newest ? '의' : '인'} ${who >= 0 && first[who] ? `${String(first[who])} 건` : '한 건'}${money >= 0 && first[money] != null ? `으로 ${say(first[money], 'krw')}` : ''}입니다.`);
    } else if (r.rows.length > 1 && pick >= 0 && !r.truncated && grade < 0) {
      const low = p.sort === 'asc';
      const best = r.rows.reduce((a, b) => ((low ? -1 : 1) * (Number(b[pick] ?? 0) - Number(a[pick] ?? 0)) > 0 ? b : a));
      // 만기나 기한을 물었으면 시작한 날이 아니라 그 날을 말한다
      const dueCol = p.due || p.conds.some((x) => x.key === 'expiring' || x.key === 'due_in') ? DUE[base.table]?.sql.split('.')[1] : undefined;
      const date = dueCol && cols.some((x) => x.name === dueCol) ? cols.findIndex((x) => x.name === dueCol) : cols.findIndex((x) => x.format === 'date' || x.format === 'datetime');
      const who = cols.findIndex((x, i) => i !== pick && /vendor_name|customer_name|emp_name|payee|거래처|고객|사용자|직원|description|적요|^품목$|^가맹점$/.test(`${x.name}`));
      const lead = [date >= 0 && best[date] ? `${dateKo(String(best[date]).slice(0, 10), env.today)}${dueCol && cols[date].name === dueCol ? (base.table === 'contracts' ? (String(best[date]) < env.today ? '에 끝난' : '에 끝나는') : '이 기한인') : ''}` : '', who >= 0 && best[who] ? `${String(best[who])} 건` : '한 건'].filter(Boolean).join(' ');
      // 고객 목록의 금액은 거래가 아니라 한도이고, 음수뿐인 목록에서는 가장 큰 것을 말할 뜻이 없다
      const place = base.table === 'customers' || base.table === 'vendors';
      if (Number(best[pick] ?? 0) > 0 && (n <= r.rows.length || p.sort === 'desc' || low)) out.push(place ? `${subject(cols[pick].label.replace(/\(원\)$/, ''))} 가장 ${low ? '작은' : '큰'} 곳은 ${josa(String(best[who] ?? ''), '으로', '로')} ${say(best[pick], cols[pick].format)}입니다.` : `${pick === money ? '금액이' : `${subject(cols[pick].label)}`} 가장 ${low ? '작은' : '큰'} 것은 ${lead}으로 ${say(best[pick], cols[pick].format)}입니다.`);
    }
    if (n > r.rows.length) out.push(`표에는 ${p.sort === 'oldest' ? '오래된 것부터' : !(m?.row ?? base.amount) && p.sort !== 'recent' ? (base.order ? '차례대로' : '최근 것부터') : p.sort === 'desc' ? '큰 것부터' : p.sort === 'asc' ? '작은 것부터' : '최근 것부터'} ${josa(`${int(r.rows.length)}${base.unit}`, '을', '를')} 보여 드립니다.${!p.top && r.rows.length >= LIST_LIMIT ? ' 기간이나 법인을 좁히면 나머지도 볼 수 있습니다.' : ''}`);
    return finish(out);
  }

  const main = c.measures.find((x) => x.role === 'main') as Compiled['measures'][number];
  const unit = m ? measureUnit(m, p) : '건';
  const f = main.format;
  const mi = at(main.name);
  const values = r.rows.map((x) => x[mi]).filter((v): v is number => typeof v === 'number');
  const counting = f === 'int' && !!m && (m.sql === 'COUNT(*)');
  const condShare = shareOfCond(p) && main.label === '비중';
  const lab = rule ? `'${INDICATOR[rule].name}'에 해당하는 건의 ${f === 'krw' ? '금액' : '수'}` : condShare ? `${m?.label ?? ''}에서 ${cond.replace(/의$/, '')} 건이 차지하는 비중` : m?.key.startsWith('count:') ? `${what} 건수` : joined(cond, m?.label ?? main.label);
  /** 생산량처럼 더한 수량은 높고 낮은 것이 아니라 많고 적은 것이다 */
  const heap = f === 'krw' || f === 'int' || (f === 'num' && /^SUM\([^/]*\)$/.test(m?.sql ?? ''));
  const high = f === 'pct' || (f === 'num' && !heap);
  if (!r.rows.length || !values.length) return finish([`${where(p, env)}에서 ${what} 자료를 찾지 못했습니다.`, ...empty()]);

  if (!p.dims.length) {
    const row = r.rows[0];
    const v = row[mi] as number;
    if (rule) out.push(`${where(p, env)}에서 '${INDICATOR[rule].name}'에 해당해 확인이 필요한 건은 ${say(v, f, unit)}입니다.`);
    else if (p.compare && p.period) {
      const before = row[mi + 1] as number | null;
      out.push(`${topic(`${where(p, env)}의 ${p.period.say} ${lab}`)} ${say(v, f, unit)}입니다.`);
      // 견줄 자료가 없는 때에 '0원보다 늘었다'고 하지 않는다
      if (before != null && !(p.lead && !before)) out.push(`${before0(p, c.measures[1].name)}의 ${say(before, f, unit)}보다 ${change(v, before, f, unit)}.`);
    } else {
      if (!v && f === 'int') out.push(`${where(p, env)}에는 ${subject(what)} 없습니다.`);
      else out.push(`${topic(`${where(p, env)}의 ${counting ? what : lab}`)} ${counting ? '모두 ' : ''}${say(v, f, unit)}입니다.`);
      if (!v && f === 'int') out.push(...empty());
    }
    const more = c.measures.filter((x) => x !== main && x.role !== 'prev' && x.role !== 'delta' && !(p.compare && x.name === '증감률'));
    if (more.length) out.push(`${more.map((x) => `${topic(x.label)} ${say(row[at(x.name)], x.format, x.role === 'part' ? (/수량/.test(x.label) ? '개' : x.format === 'int' ? '건' : undefined) : unit)}`).join(', ')}입니다.`);
    return finish(out);
  }

  const time = p.dims.find(isTime);
  const other = p.dims.find((d) => !isTime(d));
  const local = c.dims.length > p.dims.length ? at('법인') : -1;
  const who = (x: unknown[], d: DimKey): string => `${local >= 0 && x[local] ? `${String(x[local])}의 ` : ''}${name(x[at(DIMS[d].label)], d)}`;
  const sum = total?.total != null && m && !m.ratio && !condShare ? total.total : null;
  const whole = total?.total != null && (m?.ratio || condShare) ? total.total : null;

  /** 함께 물은 다른 값도 한 문장씩 말한다 */
  const others = (whoIs: (x: unknown[]) => string): string[] => ms.slice(1).flatMap((x) => {
    const i = at(x.label);
    const rows = r.rows.filter((v) => typeof v[i] === 'number');
    if (i < 0 || !rows.length) return [];
    const u = measureUnit(x, p);
    const best = rows.reduce((a, b) => (Number(b[i]) > Number(a[i]) ? b : a));
    const all = !x.ratio && !x.latest && rows.length < c.limit ? `모두 ${say(rows.reduce((n, v) => n + Number(v[i]), 0), x.format, u)}이고, ` : '';
    return [`${topic(x.label)} ${all}${subject(whoIs(best))} ${josa(say(best[i], x.format, u), '으로', '로')} 가장 ${x.ratio ? '높습니다' : '큽니다'}.`];
  });

  if (time && !other) {
    const ti = at(DIMS[time].label);
    const rows = r.rows.filter((x) => typeof x[mi] === 'number');
    const by = [...rows].sort((a, b) => Number(b[mi]) - Number(a[mi]));
    const inOrder = [...rows].sort((a, b) => (String(a[ti]) < String(b[ti]) ? -1 : 1));
    if (sum != null) out.push(`${topic(`${where(p, env)}의 ${lab}`)} 모두 ${say(sum, f, unit)}입니다.`);
    else if (whole != null) out.push(`${topic(`${where(p, env)}의 ${lab}`)} 기간 전체로 ${say(whole, f, unit)}입니다.`);
    else out.push(`${where(p, env)}의 ${josa(lab, '을', '를')} ${DIMS[time].label}별로 보았습니다.`);
    const last = inOrder[inOrder.length - 1];
    // 아직 끝나지 않은 달은 작아 보이므로 견주지 않는다
    const openEnd = time === 'month' && String(last[ti]) === monthOf(env.today) && base.dateType !== 'month' && !m?.now && !m?.latest;
    const full = openEnd ? inOrder.slice(0, -1) : inOrder;
    if (by.length > 1) {
      const low = [...full].sort((a, b) => Number(a[mi]) - Number(b[mi]))[0];
      out.push(`가장 ${high ? '높은' : '큰'} 때는 ${josa(name(by[0][ti], time), '으로', '로')} ${say(by[0][mi], f, unit)}이고, 가장 ${high ? '낮은' : '작은'} 때는 ${josa(name(low[ti], time), '으로', '로')} ${say(low[mi], f, unit)}입니다.`);
    }
    if (full.length > 2 && !p.top) {
      const [b, a] = [full[full.length - 2], full[full.length - 1]];
      out.push(`${topic(name(a[ti], time))} 앞선 ${time === 'day' ? '날' : time === 'month' ? '달' : time === 'year' ? '해' : DIMS[time].label}보다 ${change(Number(a[mi]), Number(b[mi]), f, unit)}.`);
    }
    out.push(...others((x) => name(x[ti], time)));
    if (openEnd) out.push(`${topic(monthKo(String(last[ti])))} 아직 끝나지 않아 ${dateKo(env.today, env.today)}까지의 값입니다.`);
    return finish(out);
  }

  if (time && other) {
    const ti = at(DIMS[time].label);
    const groups = new Map<string, number>();
    const last = r.rows.map((x) => String(x[ti])).sort().pop();
    for (const x of r.rows) { const k = who(x, other); if (m?.ratio || m?.latest || condShare) { if (String(x[ti]) === last) groups.set(k, Number(x[mi])); } else groups.set(k, (groups.get(k) ?? 0) + Number(x[mi])); }
    const rank = [...groups].sort((a, b) => b[1] - a[1]);
    out.push(`${where(p, env)}의 ${josa(lab, '을', '를')} ${and(DIMS[time].label, DIMS[other].label)}별로 나누어 보았습니다.`);
    const when = m?.ratio || m?.latest || condShare ? `가장 최근인 ${name(last, time)}에는` : '기간 전체로는';
    if (rank.length === 2) out.push(`${when} ${subject(rank[0][0])} ${say(rank[0][1], f, unit)}, ${subject(rank[1][0])} ${say(rank[1][1], f, unit)}입니다.`);
    else if (rank.length) out.push(`${when} ${subject(rank[0][0])} ${josa(say(rank[0][1], f, unit), '으로', '로')} 가장 ${f === 'pct' ? '높습니다' : '큽니다'}.`);
    if (time === 'month' && last === monthOf(env.today) && base.dateType !== 'month' && !m?.now) out.push(`${topic(monthKo(last))} 아직 끝나지 않아 ${dateKo(env.today, env.today)}까지의 값입니다.`);
    return finish(out);
  }

  // 순위와 구성
  const d = p.dims[0];
  const d2 = p.dims[1];
  const asc = p.sort === 'asc';
  const label2 = (x: unknown[]): string => (!d2 ? who(x, d) : d2 === 'entity' ? `${String(x[at(DIMS[d2].label)])}의 ${name(x[at(DIMS[d].label)], d)}` : `${who(x, d)}의 ${name(x[at(DIMS[d2].label)], d2)}`);
  if (p.compare) {
    const di = at(c.measures.find((x) => x.role === 'delta')?.name ?? '');
    if (di >= 0) {
      const by = [...r.rows].sort((a, b) => Number(b[di]) - Number(a[di]));
      const [up, down] = [by[0], by[by.length - 1]];
      const d1 = (v: unknown): string => (f === 'pct' ? `${dec(Math.abs(Number(v)), 1)}%포인트` : say(Math.abs(Number(v)), f, unit));
      out.push(`${where(p, env)}의 ${josa(lab, '을', '를')} ${DIMS[d].label}별로 ${p.compare === 'yoy' ? '작년 같은 기간과' : '앞선 기간과'} 비교했습니다.`);
      if (Number(up[di]) > 0) out.push(`가장 많이 늘어난 곳은 ${josa(label2(up), '으로', '로')} ${d1(up[di])} 늘었습니다.`);
      if (Number(down[di]) < 0 && p.sort !== 'delta_up') out.push(`가장 많이 줄어든 곳은 ${josa(label2(down), '으로', '로')} ${d1(down[di])} 줄었습니다.`);
    }
    return finish(out);
  }
  const ranked = [...r.rows].filter((x) => typeof x[mi] === 'number').sort((a, b) => (asc ? 1 : -1) * (Number(a[mi]) - Number(b[mi])));
  const one = (x: unknown[]): string => say(x[mi], f, unit);
  const over = p.limits.some((l) => l.on === 'group' || l.on === 'count');
  const lead = over ? lab : `${where(p, env)}의 ${lab}`;
  if (d === 'severity' && !d2 && sum != null && p.base === 'risk_alerts') {
    out.push(`${topic(`${where(p, env)}의 ${what}`)} 모두 ${say(sum, f, unit)}입니다.`, `등급별로는 ${r.rows.map((x) => `${String(x[at(DIMS[d].label)])} ${one(x)}`).join(', ')}입니다.`);
    return finish(out);
  }
  const bar = p.limits.filter((l) => l.on === 'group' || l.on === 'count').map((l) => (l.on === 'count' ? `${base.noun} 수가 ${limitSay(l)}` : `${subject(m?.label ?? lab)} ${limitSay(l)}`)).join(' ');
  if (bar) out.push(`${topic(`${where(p, env)}에서 ${bar} ${DIMS[d].label}`)} ${ranked.length >= c.limit ? `${int(ranked.length)}${DIMS[d].unit ?? '개'}보다 많아 앞의 것만 보여 드립니다` : `모두 ${int(ranked.length)}${DIMS[d].unit ?? '개'}입니다`}.`);
  if (ranked.length === 1) out.push(`${josa(lead, '을', '를')} ${DIMS[d].label}별로 보면 ${label2(ranked[0])} 하나이고 ${one(ranked[0])}입니다.`);
  else if (ranked.every((x) => x[mi] === ranked[0][mi])) out.push(`${josa(lead, '을', '를')} ${DIMS[d].label}별로 보면 ${int(ranked.length)}${DIMS[d].unit ?? '개'} 모두 ${josa(one(ranked[0]), '으로', '로')} 같습니다.`);
  else {
    const ties = ranked.filter((x) => x[mi] === ranked[0][mi]);
    const best = ties.length > 3 ? `${label2(ties[0])} 등 ${int(ties.length)}${DIMS[d].unit ?? '개'}` : ties.map(label2).join(', ');
    out.push(`${josa(lead, '을', '를')} ${DIMS[d].label}별로 보면 ${subject(best)} ${ties.length > 1 ? '각각 ' : ''}${josa(one(ranked[0]), '으로', '로')} 가장 ${f === 'days' ? (asc ? '짧습니다' : '깁니다') : asc ? (heap ? '적습니다' : '낮습니다') : high ? '높습니다' : '많습니다'}.`);
    const next = ranked.slice(ties.length, 3).filter((x) => asc || Number(x[mi]) !== 0);
    if (next.length) out.push(`이어서 ${next.map((x) => `${subject(label2(x))} ${one(x)}`).join(', ')}입니다.`);
  }
  if (sum != null && sum > 0 && ranked.length > 1) {
    const shown = ranked.reduce((a, x) => a + Number(x[mi]), 0);
    const all = ranked.length < c.limit && Math.abs(shown - sum) < Math.max(1, sum * 1e-6);
    out.push(all ? (ranked[1][mi] === ranked[0][mi] ? `모두 더하면 ${say(sum, f, unit)}입니다.` : `모두 더하면 ${say(sum, f, unit)}이고, ${subject(label2(ranked[0]))} ${josa(pct((100 * Number(ranked[0][mi])) / sum), '을', '를')} 차지합니다.`) : `전체 ${say(sum, f, unit)} 가운데 표에 나온 ${int(ranked.length)}${DIMS[d2 ?? d].unit ?? '개'}의 몫은 ${pct((100 * shown) / sum)}입니다.`);
  } else if (whole != null && ranked.length > 1) out.push(`전체로 보면 ${say(whole, f, unit)}입니다.`);
  out.push(...others(label2));
  return finish(out);

  function empty(): string[] {
    if (p.limits.length) return ['기준이 되는 값을 바꾸거나 기간을 넓혀 다시 물어봐 주세요.'];
    if (p.period) return ['기간을 넓혀 다시 물어봐 주세요.'];
    return p.entities.length && env.names.size > p.entities.length ? ['다른 법인까지 넓혀 다시 물어봐 주세요.'] : [];
  }
  /** 범위와 기준을 밝히고 마무리한다 */
  function finish(s: string[]): string {
    const tail: string[] = [];
    if (p.period) {
      const now = periodText(p.period, env.today);
      const by = base.dateLabel && !/월말|기준일/.test(base.dateLabel) ? `${base.dateLabel} 기준으로 ` : '';
      if (p.compare && /비교할 수 없습니다/.test(p.lead ?? '')) tail.push('두 기간 모두 자료가 있는 때로 다시 물어봐 주세요.');
      else if (p.compare) tail.push(`비교한 기간은 ${and(now, periodText(earlier(p.period, p.compare), env.today))}입니다.`);
      else tail.push(`${p.assumed ? '기간을 말씀하지 않으셔서 ' : ''}${by}${now}의 자료를 보았습니다.`);
      if (p.compare && isPartial(p.period)) tail.push('아직 끝나지 않은 기간이라 지난 날수만큼만 비교했습니다.');
    } else if (m?.latest && !p.dims.some(isTime)) tail.push('가장 최근 값으로 보았습니다.');
    else if (m?.now || p.conds.some((x) => COND[x.key].now)) tail.push(`${dateKo(env.today, env.today)} 현재의 상태입니다.`);
    if (rule) {
      const cfg = env.cfg();
      const codes = p.entities.length ? p.entities : [...env.names.keys()];
      const texts = [...new Set(codes.map((e) => fillLogic(INDICATOR[rule].logic, INDICATOR[rule].params, { ...cfg.get(rule, e).params, ...(p.rule?.params ?? {}) })))];
      tail.push(`찾은 기준은 '${texts[0]}'입니다.${texts.length > 1 ? ' 법인마다 정해 둔 기준이 다르면 그 기준을 따랐습니다.' : ''}`);
      if (!p.period && r.rows.length) tail.push('자료가 있는 기간을 모두 보았으므로, 최근 거래만 올리는 위험 알림보다 건수가 많을 수 있습니다.');
    }
    return [...(p.lead ? [p.lead] : []), ...s, ...tail, ...p.notes].join(' ');
  }
}

/** 직원별로 볼 뜻이 있는 자료 */
const BY_EMP = new Set(['card_transactions', 'payroll', 'access_logs', 'leaves', 'business_trips', 'journal_entries']);
const AXES: DimKey[] = ['entity', 'vendor', 'customer', 'category', 'dept', 'emp', 'process', 'indicator', 'item', 'account', 'site', 'cause', 'warehouse'];

/** 이어서 물어볼 만한 것. 정말 답할 수 있는지는 부르는 쪽에서 다시 해석해 확인한다 */
export function nextPlans(p: Plan, codes: string[]): Plan[] {
  const m = measuresOf(p)[0];
  const base = baseOf(p, m);
  const rule = p.base.startsWith('rule:');
  const master = p.base === 'vendors' || p.base === 'customers' || p.base === 'employees';
  const wide = p.entities.length !== 1 && codes.length > 1;
  const rows = p.limits.filter((l) => l.on === 'row');
  const make = (x: Partial<Plan>): Plan => ({ ...structuredClone(p), notes: [], kind: 'agg', top: undefined, sort: undefined, share: undefined, compare: undefined, limits: rows, measures: p.measures.length ? p.measures.slice(0, 1) : [rule ? 'rule_count' : base.sum ?? base.count], ...x });
  const free = AXES.filter((d) => base.dims[d] && !p.dims.includes(d) && !p.names.some((n) => n.dim === d) && !p.values.some((v) => v.dim === d) && (d !== 'entity' || wide) && (d !== 'emp' || rule || BY_EMP.has(p.base)) && !(master && d !== 'entity'));
  const by = free.slice(0, 3).map((d) => make({ dims: [d], ...(DIMS[d].local ? { top: 10, sort: 'desc' as const } : {}) }));
  const now = !!m?.now || p.conds.some((c) => COND[c.key].now) || rule || master;
  const monthly = base.dims.month && !p.dims.some(isTime) && !now ? [make({ dims: ['month'], ...(p.period && ['range', 'year', 'half'].includes(p.period.unit) && !/일|주|한 달/.test(p.period.say) ? {} : { period: null }) })] : [];
  if (p.kind === 'list') return [...by.slice(0, 2), ...monthly, ...by.slice(2)];
  const detail = (p.conds.length || p.values.length || p.names.length || rule) && base.dateType !== 'month' && !p.share && !p.compare ? [make({ kind: 'list', dims: [], sort: 'recent', measures: p.measures.slice(0, rule ? 0 : 1), limits: p.limits.filter((l) => l.on === 'row' || l.on === 'value') })] : [];
  const versus = p.period && !p.assumed && !p.compare && !m?.latest && !m?.now && ['month', 'quarter'].includes(p.period.unit) && !p.dims.some(isTime) ? [make({ compare: 'prev' })] : [];
  return [...monthly, ...versus, ...detail, ...by];
}
