// '올해 등록한 거래처의 매입액', '입사한 지 1년 안 된 직원의 카드 사용액'처럼 언제 생긴 대상인지로 좁히는 말을 읽는다.
// 이 때를 거래한 날로 읽으면 조건이 사라져 회사 전체 금액을 답하게 되므로, 거래의 기간보다 먼저 읽어 따로 둔다.
import { addDays, addMonths, diffDays, monthEnd, monthOf } from '../time.ts';
import { dateKo } from '../format.ts';
import { readPeriod, recentDays, recentMonths } from './period.ts';
import type { Period } from './period.ts';
import { EATEN, Reading, endsWell } from './text.ts';

export type MadeKey = 'vendor_made' | 'customer_made' | 'contract_made' | 'emp_made';
/** 그 기간에 거래가 한 번도 없는 곳 */
export type IdleKey = 'vendor_idle' | 'customer_idle' | 'vendor_active' | 'customer_active';
export interface Made { key: MadeKey | IdleKey; span: Period; say: string; at: number; end: number }

/** 그 대상을 모아 둔 표와, 답에 적을 이름 */
export const MADE: Record<MadeKey, { master: string; who: string; day: string; one: string }> = {
  vendor_made: { master: 'vendors', who: '거래처는', day: '등록한 날이', one: '곳' },
  customer_made: { master: 'customers', who: '고객은', day: '등록한 날이', one: '곳' },
  contract_made: { master: 'contracts', who: '계약은', day: '체결한 날이', one: '것' },
  emp_made: { master: 'employees', who: '직원은', day: '입사한 날이', one: '사람' },
};
export const VENDOR = '거래처|협력 ?업체|협력사|공급 ?업체|공급사|공급처|매입처|납품처|업체|벤더';
export const CUSTOMER = '고객사?|매출처|바이어|구매자';
const STAFF = '임직원|직원|사원|사람|인원';
const START = '(?:등록|추가|개설|신설)(?:한|된|했던|하신)|거래(?:를|을)? ?(?:(?:시작|개시)(?:한|된|했던)|튼)|(?:생긴|들어온|맺은|만든|튼)';
/** 대상마다 처음 생긴 일을 부르는 말 */
const VERBS: [MadeKey | 'any', string, string][] = [
  ['vendor_made', START, VENDOR], ['customer_made', START, CUSTOMER], ['contract_made', '(?:체결|등록|계약)(?:한|된|했던|하신)|맺은', '계약(?!직)'], ['emp_made', '(?:입사|채용)(?:한|된|했던|하신)|들어온|뽑은', STAFF], ['any', START, '곳|데'],
];
const NEW = '(?:새로|신규로|신규|새롭게|처음|처음으로)';
/** '한 지 3개월 안 된', '10년 넘게 다닌' */
const AGE = (stem: string): string => `(?:${stem})(?: ?(?:한|된) ?지| ?후| ?일이| ?기간이?)? ?(\\d{1,2}|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열|반) ?(년|개 ?월|달|주일?|일)(?:이|가|도)? ?(미만|이내|이하|채? ?안 ?(?:된|돼|됐)|이상|넘은|넘는|넘긴|초과한?|지난|된)(?:인|의|한)?(?: ?된)?`;
const NUM: Record<string, number> = { 한: 1, 두: 2, 세: 3, 석: 3, 네: 4, 넉: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
/** 날짜가 곧 그 일이 있던 날인 자료. '지난달 등록된 전표'의 지난달은 전표의 날짜다 */
const RECORD = /^ ?(?:수기 ?|자동 ?|매입 ?|매출 ?|모든 ?|전체 ?|새 ?)?(?:전표|분개|송장|세금 ?계산서|발주|구매|주문|수주|지급|송금|입금|이체|출금|알림|이상|내역|건(?!물)|것|거(?= |$)|거래(?!처)|휴가|연차|병가|출장|반품|클레임|사고|점검|계약|자산|고정|영수증|카드|사용|결제|입고|재고|계좌|매출|매입|비용)/;
/** 사람의 자료를 묻는 말. 이것이 없으면 '올해 입사한 직원 수'처럼 명부에서 세는 물음이다 */
const OF_STAFF = /카드|법카|결제|접대|식사|급여|월급|연봉|휴가|연차|병가|출장|전표|발주|지급|송금|연장 ?근|야근|초과 ?근무|로그인|접속|권한|근태/;

/** 대상 앞에 적은 때. 말의 끝이 때로 끝나고 그 낱말들이 모두 때로 읽힐 때만 받는다 */
function before(s: string, today: string): { span: Period; at: number } | null {
  const tail = /(?:(부터|이후(?:로|에)?|이래|까지|이전(?:에)?|전에?)|에는?|의|안에|내에?|이내에?|동안|사이에?|중에?|들어서?)? *$/.exec(s) as RegExpExecArray;
  const head = s.slice(0, tail.index).trimEnd();
  const words = head.split(' ');
  for (let k = Math.min(7, words.length); k > 0; k -= 1) {
    const part = words.slice(-k).join(' ');
    if (!part || part.includes(EATEN)) continue;
    // '최근 등록한 거래처'는 '신규 거래처'와 같은 날수로 본다
    if (/^(?:최근|요즘|요새|근래)$/.test(part)) return { at: head.length - part.length, span: recentDays(180, today, '최근 180일') };
    const r = new Reading(part);
    const p = readPeriod(r, today);
    if (!p || r.s.replace(new RegExp(`[${EATEN} ]`, 'g'), '')) continue;
    const at = head.length - part.length;
    const how = tail[1] ?? '';
    if (/부터|이후|이래/.test(how)) return { at, span: { from: p.from, to: today, end: today, unit: 'range', say: `${dateKo(p.from)}부터` } };
    if (/까지|전/.test(how)) { const to = /^전/.test(how) ? addDays(p.from, -1) : p.to; return { at, span: { from: '', to, end: to, unit: 'range', say: `${dateKo(to)}까지` } }; }
    return { at, span: p };
  }
  return null;
}
function ago(today: string, n: number, unit: string): string {
  if (/일$/.test(unit) && !/주/.test(unit)) return addDays(today, -n);
  if (/주/.test(unit)) return addDays(today, -7 * n);
  const m = addMonths(monthOf(today), -n * (unit === '년' ? 12 : 1));
  return [`${m}-${today.slice(8)}`, monthEnd(m)].sort()[0];
}
/** '분기, 반기, 해'처럼 새 거래처라고 부를 만한 길이의 기간인지 */
const wide = (p: Period): boolean => ['quarter', 'half', 'year'].includes(p.unit) || (p.unit === 'range' && diffDays(p.from, p.to) >= 80);

/** 언제 생긴 대상인지 읽는다. on은 앞 질문의 자료에 이 조건을 걸 수 있는지 */
export function readMade(t: Reading, today: string, on: (key: MadeKey) => boolean): Made | null {
  const kind = (key: MadeKey | 'any', head: string): MadeKey | null => (key !== 'any' ? key : new RegExp(`(?:${CUSTOMER})(?![^ ]*별)`).test(head) ? 'customer_made' : new RegExp(`(?:${VENDOR})(?![^ ]*별)`).test(head) ? 'vendor_made' : null);
  const staff = (at: number, end: number): boolean => OF_STAFF.test(t.s.slice(0, at) + t.s.slice(end)) || on('emp_made');
  /** 뒤에 '빼고'가 붙었으면 대상의 이름까지 함께 지워 그 말이 바로 이어지게 한다 */
  const take = (key: MadeKey, span: Period, at: number, end: number, noun: string): Made => {
    const drop = /^(?:들)?(?:은|는|을|를|이|가)? ?(?:빼|뺀|제외|말고|아닌)/.test(t.s.slice(end + noun.length));
    const po = key === 'contract_made' && /발주|구매|주문|입고/.test(t.s.slice(end));
    const stop = drop || po ? end + noun.length : end;
    const say = t.s.slice(at, end).trim();
    t.eat(at, stop);
    return { key, span, say: `${say} ${noun}`, at, end: stop };
  };
  for (const [key, verb, nouns] of VERBS) {
    for (const m of t.s.matchAll(new RegExp(`(?<![가-힣a-z0-9])((?:${NEW} ?)?(?:${verb}) ?)(${nouns})`, 'g'))) {
      if (!endsWell(t.s, m.index + m[0].length) && !/^(?:수|별)/.test(t.s.slice(m.index + m[0].length))) continue;
      const when = before(t.s.slice(0, m.index), today);
      const k = kind(key, t.s.slice(0, m.index));
      if (!when || !k || (k === 'emp_made' && !staff(when.at, m.index + m[0].length))) continue;
      return take(k, when.span, when.at, m.index + m[1].length, m[2]);
    }
  }
  for (const [key, stem, nouns] of [['vendor_made', '등록|거래 ?(?:시작|개시)', VENDOR], ['customer_made', '등록|거래 ?(?:시작|개시)', CUSTOMER], ['emp_made', '입사|근속|재직', STAFF]] as [MadeKey, string, string][]) {
    const m = new RegExp(`(?<![가-힣a-z0-9])(${AGE(stem)} ?)(${nouns})`).exec(t.s);
    if (!m) continue;
    const n = m[2] === '반' ? 6 : NUM[m[2]] ?? Number(m[2]);
    const day = ago(today, n, m[2] === '반' ? '개월' : m[3]);
    const young = /미만|이내|이하|안/.test(m[4]);
    // '1년 미만'은 꼭 한 해가 된 날을 넣지 않고 '1년 이내'는 넣는다
    const from = /이내|이하/.test(m[4]) ? day : addDays(day, 1);
    const to = /넘|초과/.test(m[4]) ? addDays(day, -1) : day;
    const long = m[2] === '반' ? '6개월' : `${n}${/달|월/.test(m[3]) ? '개월' : m[3].replace('일', /주/.test(m[3]) ? '' : '일')}`;
    const say = `${key === 'emp_made' ? '입사' : '등록'}한 지 ${long} ${/이내|이하/.test(m[4]) ? '이내인' : young ? '안 된' : /넘|초과/.test(m[4]) ? '넘은' : '이상 된'}`;
    return take(key, young ? { from, to: today, end: today, unit: 'range', say } : { from: '', to, end: to, unit: 'range', say }, m.index, m.index + m[1].length, m[5]);
  }
  return null;
}
const IDLE = '(?:휴면|장기 ?미거래|미거래|(?:거래|실적|거래 ?(?:실적|내역|이력|기록))(?:이|가|를|을|도)? ?(?:전혀 ?|아예 ?|한 ?번도 ?|하나도 ?|단 ?한 ?번도 ?)?(?:없는|없던|없었던|안 ?한|안 ?하는|안 ?했던|하지 ?않은|하지 ?않는|하지 ?않고 ?있는|끊긴|끊어진|멈춘))';
/** '올해 거래가 없는 거래처', '1년 넘게 거래하지 않은 고객', '휴면 거래처'. 때를 말하지 않았으면 최근 12개월로 본다 */
export function readIdle(t: Reading, today: string, on: (key: IdleKey) => boolean): Made | null {
  for (const m of t.s.matchAll(new RegExp(`(?<![가-힣])(${IDLE} ?)(${VENDOR}|${CUSTOMER}|곳|데)`, 'g'))) {
    if (!endsWell(t.s, m.index + m[0].length) && !/^(?:수|별)/.test(t.s.slice(m.index + m[0].length))) continue;
    const head = t.s.slice(0, m.index);
    const key: IdleKey | null = new RegExp(`^(?:${CUSTOMER})$`).test(m[2]) ? 'customer_idle' : !/^[곳데]$/.test(m[2]) ? 'vendor_idle' : new RegExp(`(?:${CUSTOMER})`).test(head) ? 'customer_idle' : new RegExp(`(?:${VENDOR})`).test(head) ? 'vendor_idle' : (['vendor_idle', 'customer_idle'] as const).find(on) ?? null;
    if (!key) continue;
    const long = new RegExp(`(?:최근 ?|지난 ?)?(\\d{1,3}|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열|반) ?(년|개 ?월|달|주일?|일)(?:이|을)? ?(?:넘게|넘도록|이상|째|동안|간|가까이)? *$`).exec(head);
    const near = long ? null : before(head, today);
    const n = long ? (long[1] === '반' ? 6 : NUM[long[1]] ?? Number(long[1])) : 0;
    const span: Period = long ? { from: ago(today, n, long[1] === '반' ? '개월' : long[2]), to: today, end: today, unit: 'range', say: `최근 ${long[1] === '반' ? '6개월' : `${n}${/달|월/.test(long[2]) ? '개월' : long[2].replace('주일', '주')}`}` } : near?.span ?? { ...recentMonths(12, today), say: '' };
    if (!span.from) return null;
    const at = long ? long.index : near ? near.at : m.index;
    const end = m.index + m[1].length;
    const say = t.s.slice(at, end).trim();
    t.eat(at, end);
    return { key, span, say: `${say} ${m[2]}`, at, end };
  }
  return null;
}
/** '올해 거래한 거래처'의 거래처 앞에 오는 말 */
const DEALT = /(?<![가-힣])거래(?:한|했던|하는|하던|하고 ?있는|(?: ?(?:실적|내역|이력|기록))?(?:이|가)? ?(?:있는|있던|있었던)) ?$/;
export const readActive = (s: string, at: number): { at: number; say: string } | null => { const m = DEALT.exec(s.slice(0, at)); return m && { at: m.index, say: m[0].trim() }; };
/** '올해 신규 거래처 매입액'은 올해 등록한 곳의 올해 매입액이다. 달이나 주를 말했으면 거래한 때로 보고, 새 거래처는 정해 둔 날수로 본다 */
export function readNew(t: Reading, p: Period): Made | null {
  if (!wide(p)) return null;
  for (const [key, nouns] of [['vendor_made', VENDOR], ['customer_made', CUSTOMER]] as [MadeKey, string][]) {
    const m = new RegExp(`(${EATEN}(?:에|의)? ?)((?:신규|새로운|새) ?(?:등록 ?)?)(${nouns})`).exec(t.s);
    if (!m) continue;
    const at = m.index + m[1].length;
    t.eat(at, at + m[2].length);
    return { key, span: p, say: `${m[2]}${m[3]}`, at, end: at + m[2].length };
  }
  return null;
}
/** 언제 생겼는지를 말했는데 그 때로 고르지 못한 말. '올해 등록한 품목'은 자료에 등록한 날이 없다. 때를 말하지 않은 '등록된 거래처'나, 날짜가 곧 등록한 날인 '지난달 등록된 전표'는 덧붙인 말이다 */
export function strayMade(s: string): { say: string; why: string } | null {
  for (const m of s.matchAll(/(?<![가-힣])(?:등록|체결)(?:한|된)(?= |$)/g)) {
    const when = /([^ ]*(?:올해|금년|작년|해|달|월|주|일|년|분기|반기|초|말|때|오늘|어제|최근|이후|이전|부터|까지|전)(?:에|에는|의|로)? ?(?:안에 ?|동안 ?|사이에? ?)?)(?:새로 ?|신규로? ?|처음 ?)?$/.exec(s.slice(0, m.index));
    const after = s.slice(m.index + m[0].length);
    if (!when || RECORD.test(after) && !/^ ?계약/.test(after)) continue;
    const say = `${when[1].trim()} ${m[0]}`;
    if (!new RegExp(`^ ?(?:신규 ?|새 ?)?(?:${VENDOR}|${CUSTOMER}|계약|곳|데)`).test(after)) return { say, why: `'${say}'처럼 언제 생겼는지로 골라 볼 수 있는 것은 거래처, 고객, 계약, 직원입니다. 그 가운데 하나를 함께 적어 주세요.` };
    return { say, why: s.includes(EATEN) ? `언제 생겼는지는 한 번에 하나만 고를 수 있습니다. '${say}' 쪽은 따로 물어봐 주세요.` : `'${say}'이 언제부터 언제까지인지 알지 못했습니다. '올해 등록한 거래처'나 '2020년까지 등록한 거래처'처럼 적어 주세요.` };
  }
  return null;
}
/** '올해', '2026년 11월에', '최근 3개월 안에'처럼 '등록한' 앞에 올 말 */
const madeWhen = (p: Period): string => (/^최근/.test(p.say) ? `${p.say} 안에` : /(?:부터|까지|올해|오늘|어제)$/.test(p.say) ? p.say : `${p.say}에`);
/** '{when} 등록한 거래처의'를 채운다. '등록한 지 3개월 안 된'처럼 이미 다 적은 말은 그대로 쓴다 */
export const madeLabel = (label: string, p: Period): string => (/거래가 [없있]는/.test(label) ? label.replace('{when} ', p.say ? `${/^최근/.test(p.say) ? `${p.say} 동안` : madeWhen(p)} ` : '') : /^(?:등록|입사)한 지 /.test(p.say) ? label.replace(/\{when\} \S+/, p.say) : label.replace('{when}', madeWhen(p)));
/** 답 끝에 적을 말. 어느 날부터 어느 날까지 생긴 대상인지 밝힌다 */
export const madeSay = (key: MadeKey | IdleKey, p: Period, not?: true): string => {
  if (/_(?:idle|active)$/.test(key)) {
    const range = p.from === p.to ? dateKo(p.from) : `${dateKo(p.from)}부터 ${dateKo(p.to, p.from)}까지`;
    const days = p.say ? range : `최근 12개월(${range}) 동안`;
    const vendor = key.startsWith('vendor');
    return `${vendor ? '거래처는' : '고객은'} ${days} ${vendor ? '발주와 송장, 지급' : '수주와 매출'}${key.endsWith('idle') ? '이 한 건도 없는' : ' 가운데 한 건이라도 있는'} 곳${not ? '을 빼고' : '만'} 보았습니다.`;
  }
  const { who, day, one } = MADE[key as MadeKey];
  const range = !p.from ? `${dateKo(p.to)}까지인` : p.from === p.to ? `${dateKo(p.from)}인` : `${dateKo(p.from)}부터 ${dateKo(p.to, p.from)}까지인`;
  return not ? `${who} ${day} ${range} ${one}을 빼고 보았습니다.` : `${who} ${day} ${range} ${one}만 보았습니다.`;
};
