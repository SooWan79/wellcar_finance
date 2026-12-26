// 질문 속 기간을 날짜로 바꾼다. 자료는 오늘까지만 있으므로 아직 끝나지 않은 기간은 오늘에서 자른다.
import { addDays, addMonths, diffDays, monthEnd, monthOf, monthStart, weekStart } from '../time.ts';
import { dateKo, monthKo } from '../format.ts';
import { lastChange } from './text.ts';
import type { Reading } from './text.ts';

export type PeriodUnit = 'day' | 'week' | 'month' | 'quarter' | 'half' | 'year' | 'range';
export interface Period {
  /** 해마다 날짜가 바뀌는 명절을 말한 것이면 그 이름. 작년과 견줄 때 작년의 그 명절을 찾는다 */
  feast?: string;
  from: string;
  /** 자료를 보는 마지막 날(오늘을 넘지 않음) */
  to: string;
  /** 기간이 원래 끝나는 날 */
  end: string;
  unit: PeriodUnit;
  /** 다시 물을 때 쓰는 말('지난달') */
  say: string;
}

const make = (from: string, end: string, unit: PeriodUnit, say: string, today: string): Period => ({ from, end, to: end > today ? today : end, unit, say });
export const isPartial = (p: Period): boolean => p.to < p.end;
export const monthPeriod = (m: string, today: string, say = monthKo(m)): Period => make(monthStart(m), monthEnd(m), 'month', say, today);
const quarter = (y: number, q: number, today: string, say?: string): Period => { const m = `${y}-${String(q * 3 - 2).padStart(2, '0')}`; return make(monthStart(m), monthEnd(addMonths(m, 2)), 'quarter', say ?? `${y}년 ${q}분기`, today); };
const half = (y: number, h: number, today: string): Period => make(h === 1 ? `${y}-01-01` : `${y}-07-01`, h === 1 ? `${y}-06-30` : `${y}-12-31`, 'half', `${y}년 ${h === 1 ? '상' : '하'}반기`, today);
const year = (y: number, today: string, say = `${y}년`): Period => make(`${y}-01-01`, `${y}-12-31`, 'year', say, today);
/** 이번 달을 포함한 n개 달. 달별로 볼 때 첫 달이 잘리지 않는다 */
export const recentMonths = (n: number, today: string): Period => make(monthStart(addMonths(monthOf(today), 1 - n)), today, 'range', `최근 ${n}개월`, today);
/** 오늘을 넣어 센 날수. '최근 7일'은 오늘과 그 앞의 엿새다 */
export const recentDays = (n: number, today: string, say: string): Period => make(addDays(today, 1 - n), today, 'range', say, today);

/** 읽을 때 쓰는 말. 정확한 날짜를 함께 적는다 */
export function periodText(p: Period, today: string): string {
  const partial = isPartial(p);
  const month = p.unit === 'month' ? monthKo(p.from) : null;
  // '오늘'이나 '2025년 크리스마스'처럼 날짜가 아닌 이름으로 부른 하루는 며칠인지 함께 적는다
  if (p.from === p.to) return p.say === '오늘' || p.say === '어제' || /^\d{4}년 \D+$/.test(p.say) ? `${p.say}(${dateKo(p.from, today)})` : dateKo(p.from, today);
  if (month && !partial) return p.say === month ? month : `${p.say}(${month})`;
  const span = `${dateKo(p.from)}부터 ${dateKo(p.to, p.from)}까지`;
  if (partial) return `${p.say}(${span})`;
  return /부터/.test(p.say) ? p.say : `${p.say}(${span})`;
}
/** 열 이름에 쓰는 짧은 말 */
export function periodShort(p: Period): string {
  const dot = (d: string): string => d.replaceAll('-', '.');
  if (p.unit === 'month') return `${monthKo(p.from)}${isPartial(p) ? ` ${+p.to.slice(8)}일까지` : ''}`;
  if (p.unit === 'day') return dateKo(p.from);
  if (!isPartial(p) && p.unit === 'year') return `${p.from.slice(0, 4)}년`;
  if (!isPartial(p) && p.unit === 'quarter') return `${p.from.slice(0, 4)}년 ${Math.ceil(+p.from.slice(5, 7) / 3)}분기`;
  return `${dot(p.from)}~${dot(p.to)}`;
}

const backYear = (d: string): string => { const m = addMonths(monthOf(d), -12); const e = monthEnd(m); return `${m}-${d.slice(8)}` > e ? e : `${m}-${d.slice(8)}`; };
/** 견줄 기간. 아직 끝나지 않은 기간이면 지난 날수만큼만 잘라 같은 길이로 견준다 */
export function earlier(p: Period, how: 'prev' | 'yoy'): Period {
  if (how === 'yoy') return { ...p, from: backYear(p.from), to: isPartial(p) || p.unit === 'range' ? backYear(p.to) : monthEnd(backYear(p.end)) === backYear(p.end) || p.unit === 'day' ? backYear(p.end) : monthEnd(backYear(p.end)), end: backYear(p.end), say: p.unit === 'year' ? `${+p.from.slice(0, 4) - 1}년` : `작년 같은 기간` };
  const n = { month: 1, quarter: 3, half: 6, year: 12 }[p.unit as 'month'];
  if (n) {
    const from = monthStart(addMonths(p.from, -n));
    const end = addDays(p.from, -1);
    const to = isPartial(p) ? [end, addDays(from, diffDays(p.from, p.to))].sort()[0] : end;
    return { from, to, end, unit: p.unit, say: p.unit === 'month' ? monthKo(from) : p.unit === 'year' ? `${from.slice(0, 4)}년` : p.unit === 'quarter' ? `${from.slice(0, 4)}년 ${Math.ceil(+from.slice(5, 7) / 3)}분기` : '앞선 반기' };
  }
  const len = diffDays(p.from, p.unit === 'week' ? p.end : p.to) + 1;
  const from = addDays(p.from, -len);
  const end = addDays(p.from, -1);
  return { from, to: addDays(from, diffDays(p.from, p.to)), end, unit: p.unit, say: p.unit === 'week' ? (/이번|금주/.test(p.say) ? '지난주' : '그 앞 주') : p.unit === 'day' ? '그 전날' : '바로 앞의 같은 길이' };
}

const NUM: Record<string, number> = { 한: 1, 일: 1, 두: 2, 이: 2, 세: 3, 석: 3, 삼: 3, 네: 4, 넉: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
const num = (s: string): number => NUM[s] ?? Number(s);
const N = '(\\d{1,3}|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열)';

/** 기간을 찾아 지운다. '지난주부터', '작년부터'는 그때부터 오늘까지다. ahead면 만기나 기한을 묻는 것이라 앞으로 올 달과 주도 읽는다 */
export function readPeriod(t: Reading, today: string, ahead = false): Period | null {
  const was = t.s;
  const p = readSpan(t, today, ahead);
  const at = lastChange(was, t.s);
  const open = p && p.from <= today && /^ ?(?:부터(?: ?(?:오늘|지금|현재)까지)?|이후)(?=$|[ \u0001])(?!.*까지)/.exec(t.s.slice(at));
  if (!open) return p;
  t.eat(at, at + open[0].length);
  return make(p.from, today, 'range', `${p.say}부터 오늘까지`, today);
}

function readSpan(t: Reading, today: string, ahead: boolean): Period | null {
  const y = +today.slice(0, 4);
  const cur = monthOf(today);
  const q = Math.ceil(+today.slice(5, 7) / 3);
  const back = (k: number, base = today) => addMonths(monthOf(base), -k);
  /** 연도를 말하지 않은 달은 지나간 가장 가까운 달. 만기를 물을 때는 다가오는 가장 가까운 달 */
  const near = (m: number): string => { const s = `${y}-${String(m).padStart(2, '0')}`; return ahead ? (s >= cur ? s : `${y + 1}${s.slice(4)}`) : s <= cur ? s : `${y - 1}${s.slice(4)}`; };
  const yearOf = (s: string | undefined): number | null => (!s ? null : /재작년|그러께/.test(s) ? y - 2 : /작년|지난 ?해|전년/.test(s) ? y - 1 : /올해|금년|올/.test(s) ? y : /내년/.test(s) ? y + 1 : +(/\d+/.exec(s) as RegExpExecArray)[0].padStart(4, '20'));
  const YR = '((?:20)?\\d{2} ?년도?|재작년|작년|지난 ?해|전년도?|올해|금년|내년도?)(?:의)? ?';
  const p2 = (n: number) => String(n).padStart(2, '0');
  const valid = (d: string): string | null => (/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(d) && d.slice(8) >= '01' && d <= monthEnd(d) ? d : null);
  let m: RegExpExecArray | null;

  // '내일까지 처리할', '올해 안에 끝나는'은 오늘부터 그날까지다
  const until = ahead ? /(이번 ?주|금주|다음 ?주|내주|차주|이번 ?달|이달|다음 ?달|내달|익월|이번 ?분기|다음 ?분기|올해|금년|내년|연말|월말|이달 ?말|이번 ?달 ?말|내일|모레|이번 ?주 ?[월화수목금토일]요일|다음 ?주 ?[월화수목금토일]요일)(?: ?말일?)? ?(까지|안에|안으로|이내에?|내에)(?:의|는)?/ : null;
  if (until) {
    m = t.take(until);
    if (m) {
      const w = m[1].replace(/ /g, '');
      const week = (n: number): string => addDays(weekStart(today), 7 * n + 6);
      const qEnd = (n: number): string => monthEnd(addMonths(`${y}-${p2(q * 3)}`, 3 * n));
      const dow = /^(이번|다음)주([월화수목금토일])요일$/.exec(w);
      const end = dow ? addDays(week(dow[1] === '다음' ? 0 : -1), '월화수목금토일'.indexOf(dow[2]) + 1) : /^(이번주|금주)$/.test(w) ? week(0) : /^(다음주|내주|차주)$/.test(w) ? week(1) : /^(이번달|이달|월말|이달말|이번달말)$/.test(w) ? monthEnd(cur) : /^(다음달|내달|익월)$/.test(w) ? monthEnd(back(-1))
        : w === '이번분기' ? qEnd(0) : w === '다음분기' ? qEnd(1) : /^(올해|금년|연말)$/.test(w) ? `${y}-12-31` : w === '내년' ? `${y + 1}-12-31` : addDays(today, w === '모레' ? 2 : 1);
      return { from: today, to: end, end, unit: 'range', say: `${m[1]}까지` };
    }
  }
  // 요일이나 말일로 집은 하루
  m = t.take(/(지지난|지난|저번|이번|금) ?주 ?(월|화|수|목|금|토|일)요일(?! ?(?:까지|이전|전|이후|부터))/) ?? t.take(/(지난|저번) ?(월|화|수|목|금|토|일)요일(?! ?(?:까지|이전|전|이후|부터))/);
  if (m) {
    const day = '월화수목금토일'.indexOf(m[2]);
    const near = addDays(weekStart(today), day);
    const d = /주/.test(m[0]) ? addDays(near, m[1] === '지지난' ? -14 : /이번|금/.test(m[1]) ? 0 : -7) : near < today ? near : addDays(near, -7);
    return make(d, d, 'day', dateKo(d), today);
  }
  if (t.take(/(?:이번|요번|금주) ?주말(?:에|의)?/)) { const w = addDays(weekStart(today), 5); return make(w, addDays(w, 1), 'range', `${dateKo(w)}부터 ${dateKo(addDays(w, 1))}까지`, today); }
  // '11월 둘째 주'. 한 달의 첫째 주는 목요일이 처음 든 주다
  const wk = new RegExp(`(?:${YR})?(?:(\\d{1,2}) ?월|(이번 ?달|이달|당월)|(지난 ?달|저번 ?달|전월)) ?(?:의 ?)?(첫 ?째|첫 ?번째|첫|둘 ?째|두 ?번째|셋 ?째|세 ?번째|넷 ?째|네 ?번째|다섯 ?째|마지막|[1-5] ?(?:번 ?)?째|[1-5](?= ?주차)) ?주(?:차|간)?(?:에|의|동안)?(?![가-힣])`).exec(t.s);
  if (wk && (!wk[2] || (+wk[2] >= 1 && +wk[2] <= 12))) {
    const mm = wk[2] ? (yearOf(wk[1]) ? `${yearOf(wk[1])}-${p2(+wk[2])}` : near(+wk[2])) : wk[3] ? cur : back(1);
    const word = wk[5].replace(/ /g, '');
    const n = /^첫/.test(word) ? 1 : /^[둘두]/.test(word) ? 2 : /^[셋세]/.test(word) ? 3 : /^[넷네]/.test(word) ? 4 : /^다섯/.test(word) ? 5 : Number(/\d/.exec(word)?.[0] ?? 0);
    const first = addDays(weekStart(addDays(monthStart(mm), 3)), 0);
    const last = weekStart(addDays(monthEnd(mm), -3));
    const mon = word === '마지막' ? last : addDays(first, 7 * (n - 1));
    if (mon <= last) {
      t.eat(wk.index, wk.index + wk[0].length);
      const at = Math.round(diffDays(first, mon) / 7);
      return make(mon, addDays(mon, 6), 'week', `${monthKo(mm)} ${['첫째', '둘째', '셋째', '넷째', '다섯째'][at]} 주`, today);
    }
  }
  if (t.take(/(?:지난|저번) ?주말(?:에|의)?/)) { const w = addDays(weekStart(today), -2); return make(w, addDays(w, 1), 'range', `${dateKo(w)}부터 ${dateKo(addDays(w, 1))}까지`, today); }
  m = t.take(/(지난 ?달|저번 ?달|전월|이번 ?달|이달|(\d{1,2}) ?월) ?(?:의 ?)?(?:말일|마지막 ?날)(?! ?(?:까지|이전|전))/);
  if (m) { const d = monthEnd(m[2] ? near(+m[2]) : /이/.test(m[1]) ? cur : back(1)); return make(d, d, 'day', dateKo(d), today); }
  if (t.take(/작년 ?이 ?(?:맘때|때쯤?|무렵|시기)(?:쯤|에|의)*/)) return monthPeriod(back(12), today, '작년 이맘때');
  const now = '(?: ?(?:오늘|지금|현재|어제)까지)?';
  // '12월 초'는 1일부터 10일까지, '중순'은 20일까지, '하순'은 그 뒤다
  m = t.take(new RegExp(`(?:(?:${YR})?(\\d{1,2}) ?월|(이번 ?달|이달|당월)|(지난 ?달|저번 ?달|전월)) ?(초순|상순|초|중순|하순)(?=(?:은|는|이|가|도|만|에|의|부터)?(?:$|[ \u0001]))(?! ?(?:~|-|이전|전(?![가-힣])))`));
  if (m && (!m[2] || (+m[2] >= 1 && +m[2] <= 12))) {
    const mm = m[2] ? (yearOf(m[1]) ? `${yearOf(m[1])}-${p2(+m[2])}` : near(+m[2])) : back(m[3] ? 0 : 1);
    const k = m[5] === '중순' ? 1 : m[5] === '하순' ? 2 : 0;
    return make(`${mm}-${p2(10 * k + 1)}`, k < 2 ? `${mm}-${p2(10 * k + 10)}` : monthEnd(mm), 'range', `${monthKo(mm)} ${m[5]}`, today);
  }
  // '3개월 전'은 그 달, '3주 전'은 그 주, '3일 전'은 그날이다. '만기 3개월 전'은 만기부터 세고, '3개월 전보다'는 견주는 말이다
  m = ahead ? null : t.take(new RegExp(`(?<!(?:만기|종료|만료|기한|기일|마감|결산|퇴사|퇴직|입사|납기|지급|승인|등록|생성|변경|발주|계약|점검)(?:일|날)?(?:의|로부터|부터|에서)? ?)(?:${N} ?(일|주일?|개 ?월|달|년)|일주일) ?전(?=(?:은|는|이|가|도|만|에|의|부터)?(?:$|[ \u0001]))(?! ?(?:대비|이전))`));
  if (m) {
    const n = m[1] ? num(m[1]) : 1;
    const w = addDays(weekStart(today), -7 * n);
    const d = addDays(today, -n);
    return m[2] === '일' ? make(d, d, 'day', dateKo(d), today) : !m[2] || m[2].startsWith('주') ? make(w, addDays(w, 6), 'week', n === 1 ? '지난주' : n === 2 ? '지지난주' : `${n}주 전`, today)
      : m[2] === '년' ? year(y - n, today, n === 1 ? '작년' : undefined) : monthPeriod(back(n), today, n === 1 ? '지난달' : undefined);
  }
  if (t.take(new RegExp(`(?:이번 ?달 ?초|이달 ?초|월초) ?(?:부터|이후)${now}`))) return monthPeriod(cur, today, '이번 달');
  if (t.take(new RegExp(`(?:올해 ?초|연초) ?(?:부터|이후)${now}`))) return year(y, today, '올해');
  if (t.take(/(?:이번|올|당) ?반기(?!별)/)) return half(y, +today.slice(5, 7) < 7 ? 1 : 2, today);
  if (t.take(/(?:지난|저번|전|직전) ?반기(?!별)/)) return +today.slice(5, 7) < 7 ? half(y - 1, 2, today) : half(y, 1, today);
  // 날짜 두 개를 이은 기간
  m = t.take(new RegExp(`(?:${YR})?(\\d{1,2}) ?월 ?(\\d{1,2}) ?일 ?(?:부터|에서|~|-) ?(?:${YR})?(?:(\\d{1,2}) ?월 ?)?(\\d{1,2}) ?일(?: ?까지)?`));
  if (m) {
    const [y1, m1, m2] = [yearOf(m[1]), +m[2], +(m[5] ?? m[2])];
    const y2 = yearOf(m[4]) ?? y1 ?? +near(m2).slice(0, 4);
    const a = valid(`${y1 ?? y2 - Number(m2 < m1)}-${p2(m1)}-${p2(+m[3])}`); const b = valid(`${y2}-${p2(m2)}-${p2(+m[6])}`);
    if (a && b && a <= b) return make(a, b, 'range', `${dateKo(a)}부터 ${dateKo(b)}까지`, today);
  }
  m = t.take(/(20\d{2})[-.](\d{1,2})[-.](\d{1,2}) ?(?:부터|에서|~) ?(20\d{2})[-.](\d{1,2})[-.](\d{1,2})(?: ?까지)?/);
  if (m) { const a = valid(`${m[1]}-${p2(+m[2])}-${p2(+m[3])}`); const b = valid(`${m[4]}-${p2(+m[5])}-${p2(+m[6])}`); if (a && b && a <= b) return make(a, b, 'range', `${dateKo(a)}부터 ${dateKo(b)}까지`, today); }
  // 달 두 개를 이은 기간. 뒤에는 날짜까지 적기도 한다: '10월부터 12월 25일까지'
  m = t.take(new RegExp(`(?:${YR})?(\\d{1,2}) ?월? ?(?:부터|에서|~|-) ?(?:${YR})?(\\d{1,2}) ?월(?: ?(\\d{1,2}) ?일)?(?: ?까지)?`));
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[4] >= 1 && +m[4] <= 12) {
    const y2 = yearOf(m[3]) ?? yearOf(m[1]) ?? +near(+m[4]).slice(0, 4);
    const y1 = yearOf(m[1]) ?? (+m[2] > +m[4] ? y2 - 1 : y2);
    const a = `${y1}-${p2(+m[2])}`; const b = `${y2}-${p2(+m[4])}`;
    const last = m[5] ? valid(`${b}-${p2(+m[5])}`) : monthEnd(b);
    if (a <= b && last) return make(monthStart(a), last, 'range', `${monthKo(a)}부터 ${m[5] ? dateKo(last) : monthKo(b)}까지`, today);
  }
  m = t.take(/(20\d{2}) ?[-.년] ?(\d{1,2}) ?[-.월] ?(\d{1,2}) ?일?(?!\d)/);
  if (m) { const d = valid(`${m[1]}-${p2(+m[2])}-${p2(+m[3])}`); if (d) return make(d, d, 'day', dateKo(d), today); }
  m = t.take(/(\d{1,2}) ?월 ?(\d{1,2}) ?일(?! ?(?:이전|전|까지))( ?(?:부터|이후)(?: ?(?:오늘|지금|현재)까지)?)?/);
  if (m) { const d = valid(`${near(+m[1])}-${p2(+m[2])}`); if (d) { const e = d > today ? backYear(d) : d; return m[3] ? make(e, today, 'range', `${dateKo(e)}부터 오늘까지`, today) : make(e, e, 'day', dateKo(e), today); } }
  m = t.take(new RegExp(`(?:${YR})(\\d{1,2}) ?월(?: ?달)?( ?들어(?:서|와서)?| ?까지)?`));
  if (m && +m[2] >= 1 && +m[2] <= 12) return since(monthPeriod(`${yearOf(m[1])}-${p2(+m[2])}`, today), m[3]);
  m = t.take(/(20\d{2})[-.](\d{1,2})(?![\d.])/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return monthPeriod(`${m[1]}-${p2(+m[2])}`, today);
  m = t.take(new RegExp(`(?:${YR})?([1-4]) ?(?:분기|q)( ?들어(?:서|와서)?| ?까지)?(?!별|마다)`)) ?? t.take(new RegExp(`(?:${YR})?q ?([1-4])`));
  if (m) { const yy = yearOf(m[1]) ?? (+m[2] <= q ? y : y - 1); return since(quarter(yy, +m[2], today), m[3]); }
  m = t.take(new RegExp(`(?:${YR})?(상|하) ?반기(?!별|마다)`));
  if (m) { const h = m[2] === '상' ? 1 : 2; const yy = yearOf(m[1]) ?? (h === 2 && +today.slice(5, 7) < 7 ? y - 1 : y); return half(yy, h, today); }
  m = t.take(/(?<!\d)(\d{1,2}) ?월(?: ?달)?( ?들어(?:서|와서)?| ?까지)?(?!별|마다|[가-힣]{0,1}말)/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return since(monthPeriod(near(+m[1]), today), m[2]);

  function since(p: Period, tail: string | undefined): Period {
    // '1분기부터 3분기까지'의 뒤쪽은 그 분기다. 앞쪽과 잇는 일은 parse가 한다
    if (!tail || (/까지/.test(tail) && /부터/.test(t.s.slice(0, m?.index)))) return p;
    if (/까지/.test(tail)) return make(`${p.from.slice(0, 4)}-01-01`, p.end, 'range', `${p.from.slice(0, 4)}년 1월부터 ${p.say.replace(/^\d{4}년 /, '')}까지`, today);
    return make(p.from, today, 'range', `${p.say}부터 오늘까지`, today);
  }

  m = t.take(new RegExp(`(?:최근|지난|직전|과거|요) ?${N} ?(일|주일|주|개 ?월|달|분기|년)(?: ?(?:간|동안|치|새|사이))?(?:의)?`));
  if (m) {
    const n = num(m[1]);
    const u = m[2];
    if (n >= 1) {
      if (u === '일') return recentDays(n, today, `최근 ${n}일`);
      if (u.startsWith('주')) return recentDays(n * 7, today, n === 1 ? '최근 일주일' : `최근 ${n}주`);
      if (u === '년') return recentMonths(n * 12, today);
      if (u === '분기') return make(quarter(y, q, today).from.replace(/^.{7}/, addMonths(quarter(y, q, today).from, -3 * (n - 1))), today, 'range', `최근 ${n}분기`, today);
      return n === 1 ? recentDays(30, today, '최근 한 달') : recentMonths(n, today);
    }
  }
  m = t.take(/(?:최근|지난) ?(일주일|한달|보름|반년|일년)(?: ?(?:간|동안))?/) ?? t.take(/(?<![가-힣])(일주일|보름|반년)(?: ?(?:간|동안|새|사이))/);
  if (m) return m[1] === '일주일' ? recentDays(7, today, '최근 일주일') : m[1] === '보름' ? recentDays(15, today, '최근 15일') : m[1] === '반년' ? recentMonths(6, today) : m[1] === '일년' ? recentMonths(12, today) : recentDays(30, today, '최근 한 달');
  if (ahead) {
    if (t.take(/내일|명일/)) { const d = addDays(today, 1); return make(d, d, 'day', '내일', today); }
    if (t.take(/(?:다음|오는|돌아오는) ?주(?!간|일|말)|내주|차주/)) { const w = addDays(weekStart(today), 7); return make(w, addDays(w, 6), 'week', '다음 주', today); }
    if (t.take(/(?:다음|오는) ?달|내달|익월|차월/)) return monthPeriod(back(-1), today, '다음 달');
    if (t.take(/(?:다음|오는) ?분기/)) return q === 4 ? quarter(y + 1, 1, today, '다음 분기') : quarter(y, q + 1, today, '다음 분기');
    if (t.take(/내년|다음 ?해/)) return year(y + 1, today, '내년');
  }
  if (t.take(/그 ?(?:제|저께)|엊그제/)) { const d = addDays(today, -2); return make(d, d, 'day', dateKo(d), today); }
  if (t.take(/어제|(?<![가-힣])전일(?! ?대비|수)/)) { const d = addDays(today, -1); return make(d, d, 'day', '어제', today); }
  if (t.take(/오늘(?! ?(?:까지|기준|날씨))|금일/)) return make(today, today, 'day', '오늘', today);
  if (t.take(/지지난 ?주|전전 ?주/)) { const w = addDays(weekStart(today), -14); return make(w, addDays(w, 6), 'week', '지지난주', today); }
  if (t.take(/(?:지난|저번|전) ?주(?! ?대비|일|간|말)/)) { const w = addDays(weekStart(today), -7); return make(w, addDays(w, 6), 'week', '지난주', today); }
  if (t.take(/(?:이번|금) ?주(?!간|일|말)/)) { const w = weekStart(today); return make(w, addDays(w, 6), 'week', '이번 주', today); }
  if (t.take(/지지난 ?달|전전 ?달|전전월/)) return monthPeriod(back(2), today);
  if (t.take(/(?:지난|저번|전) ?달|(?<![가-힣])전월(?! ?(?:대비|과|비))|직전 ?(?:달|월)/)) return monthPeriod(back(1), today, '지난달');
  if (t.take(/이번 ?달|이달|당월|금월|요번 ?달/)) return monthPeriod(cur, today, '이번 달');
  if (t.take(/(?:지난|저번|전|직전) ?분기(?! ?대비|별)/)) return q === 1 ? quarter(y - 1, 4, today, '지난 분기') : quarter(y, q - 1, today, '지난 분기');
  if (t.take(/(?:이번|당|금) ?분기(?!별)/)) return quarter(y, q, today, '이번 분기');
  if (t.take(/재작년/)) return year(y - 2, today);
  if (t.take(/작년|지난 ?해|(?<![가-힣])전년(?! ?(?:대비|동기|도 ?대비))/)) return year(y - 1, today, '작년');
  if (t.take(/올해|금년|올 ?한 ?해|연초 ?부터|이번 ?해|(?<![가-힣])당해(?: ?연도)?/)) return year(y, today, '올해');
  m = t.take(/(20\d{2}) ?년도?/);
  if (m) return year(+m[1], today);
  if (t.take(/(?<![가-힣])(?<!(?:가장|제일) ?)(?:최근|요즘|요새|근래)(?:에|의)?(?=[ \u0001]|$)/)) return recentDays(30, today, '최근 한 달');
  return null;
}
