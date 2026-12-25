// 질문 속 금액, 비율, 날수, 건수, 순위를 숫자로 바꾼다
import type { Reading } from './text.ts';

/** 값의 범위. strict면 경계값을 빼고 견준다('넘는', '미만') */
export interface Range { min?: number; max?: number; minStrict?: boolean; maxStrict?: boolean }

const UNIT: Record<string, number> = { 조: 1e12, 천억: 1e11, 백억: 1e10, 십억: 1e9, 억: 1e8, 천만: 1e7, 백만: 1e6, 십만: 1e5, 만: 1e4, 천: 1e3 };
const PART = '\\d+(?:\\.\\d+)? ?(?:조|천억|백억|십억|억|천만|백만|십만|만|천)';
const MONEY = `(?:${PART}(?: ?${PART})*(?: ?\\d{1,4}(?= ?원))?|\\d{4,}(?= ?원))(?: ?원)?`;
export function money(s: string): number {
  let sum = 0;
  let rest = s.replace(/원/g, '');
  rest = rest.replace(/(\d+(?:\.\d+)?) ?(조|천억|백억|십억|억|천만|백만|십만|만|천)/g, (_, n: string, u: string) => { sum += Number(n) * UNIT[u]; return ' '; });
  const tail = /\d+/.exec(rest);
  return Math.round(sum + (tail ? Number(tail[0]) : 0));
}

const OVER = '(?:이|가|을|를|보다|도)? ?(이상|넘[가-힣]{1,3}|초과(?:하는|한|해)?|(?:큰|많은|높은|비싼)(?= |$)|부터)';
const UNDER = '(?:이|가|을|를|보다|도)? ?(이하|미만|안 ?(?:되는|넘는)|못 ?미치는|(?:작은|적은|낮은)(?= |$)|아래|밑|까지)';
const strictOver = (w: string): boolean => !/이상|부터/.test(w);
const strictUnder = (w: string): boolean => !/이하|까지|안 ?넘/.test(w);

function range(t: Reading, value: string, parse: (s: string) => number): { r: Range; at: number } | null {
  // 앞쪽 값에 단위가 없으면 뒤쪽 단위를 따른다: 300~500만 원
  let m = t.take(new RegExp(`(\\d+(?:\\.\\d+)?|${value}) ?(?:~|-|에서|부터) ?(${value})(?: ?(?:사이|까지|대|이하))?(?:의|인)?`));
  if (m) {
    const b = parse(m[2]);
    const bare = /^\d+(\.\d+)?$/.test(m[1]);
    const u = /(조|천억|백억|십억|억|천만|백만|십만|만|천)[ 원]*$/.exec(m[2])?.[1];
    const a = bare && u ? Number(m[1]) * UNIT[u] : parse(m[1]);
    if (a <= b) return { r: { min: a, max: b }, at: m.index + m[0].length };
  }
  m = t.take(new RegExp(`(${value})${OVER}(?:의|인|이고|이면서|이며|에서)? ?(${value})${UNDER}(?:의|인)?`));
  if (m) return { r: { min: parse(m[1]), minStrict: strictOver(m[2]), max: parse(m[3]), maxStrict: strictUnder(m[4]) }, at: m.index + m[0].length };
  m = t.take(new RegExp(`(${value})${OVER}(?:의|인|으로|을|이)?`));
  if (m) return { r: { min: parse(m[1]), minStrict: strictOver(m[2]) }, at: m.index + m[0].length };
  m = t.take(new RegExp(`(${value})${UNDER}(?:의|인|으로|을|이)?`));
  if (m) return { r: { max: parse(m[1]), maxStrict: strictUnder(m[2]) }, at: m.index + m[0].length };
  return null;
}

/** at은 숫자 바로 뒤의 자리. 뒤에 오는 이름으로 건별 기준인지 묶은 값의 기준인지 가른다 */
export const readMoney = (t: Reading): { r: Range; at: number } | null => {
  const hit = range(t, MONEY, money);
  if (hit) return hit;
  const m = t.take(/(\d+)? ?(조|천억|백억|십억|억|천만|백만) ?(?:원)? ?대(?:의)?(?= |$)/);
  if (!m) return null;
  const a = Number(m[1] ?? 1) * UNIT[m[2]];
  return { r: { min: a, max: a + UNIT[m[2]], maxStrict: true }, at: m.index + m[0].length };
};
const PCT = '\\d+(?:\\.\\d+)? ?(?:%|퍼센트|프로|percent)';
export const readPct = (t: Reading): { r: Range; at: number } | null => range(t, PCT, (s) => Number(/[\d.]+/.exec(s)?.[0] ?? 0));
export const readHours = (t: Reading): { r: Range; at: number } | null => range(t, '\\d+(?:\\.\\d+)? ?시간', (s) => Number(/[\d.]+/.exec(s)?.[0] ?? 0));
export const readScore = (t: Reading): { r: Range; at: number } | null => range(t, '\\d+(?:\\.\\d+)? ?점', (s) => Number(/[\d.]+/.exec(s)?.[0] ?? 0));
/** 시각 범위 '밤 10시 이후', '오전 9시 전', '밤 10시부터 새벽 5시까지'. 낮인지 밤인지 모르는 '7시 이후'는 읽지 않는다 */
export function readClock(t: Reading): [number, number] | null {
  const P = '(새벽|아침|오전|낮|오후|저녁|밤)';
  const at = (p: string | undefined, n: number): number | null => {
    if (n > 24 || (!p && n < 13)) return null;
    if (!p || n > 12) return n;
    if (n === 12) return /밤|새벽|오전/.test(p) ? 24 : 12;
    return /오후|저녁|밤/.test(p) || (p === '낮' && n < 7) ? (p === '밤' && n < 5 ? n : n + 12) : n;
  };
  let m = new RegExp(`${P}? ?(\\d{1,2})시 ?(?:부터|에서|~|-) ?(?:다음 ?날 ?)?${P}? ?(\\d{1,2})시(?: ?까지| ?사이)?(?:에|의)?`).exec(t.s);
  if (m) {
    const [a, b] = [at(m[1], +m[2]), at(m[3] ?? m[1], +m[4])];
    if (a === null || b === null || a % 24 === b % 24) return null;
    t.eat(m.index, m.index + m[0].length);
    return [a % 24, b];
  }
  m = new RegExp(`${P}? ?(\\d{1,2})시(?: ?(?:이후|부터|넘어서?|넘은|지나서?)(?:에|의)?| ?(이전|전|까지)(?:에|의)?)`).exec(t.s);
  if (!m) return null;
  const h = at(m[1], +m[2]);
  if (h === null) return null;
  t.eat(m.index, m.index + m[0].length);
  return m[3] ? [0, h] : [h % 24, h % 24 < 6 ? 6 : 24];
}
/** '10번 이상 실패한', '5건 넘는' */
export const readTimes = (t: Reading): { r: Range; at: number } | null => range(t, '\\d+ ?(?:번|회|건|차례)', (s) => Number(/\d+/.exec(s)?.[0] ?? 0));

const DAY: Record<string, number> = { 일: 1, 주: 7, 주일: 7, 개월: 30, 달: 30, 년: 365 };
const WORD: Record<string, number> = { 한: 1, 두: 2, 세: 3, 석: 3, 네: 4, 넉: 4, 다섯: 5, 여섯: 6 };
const SPAN = '(\\d{1,4}|한|두|세|석|네|넉|다섯|여섯) ?(일|주일|주|개 ?월|달|년)';
export interface Days { n: number; how: 'over' | 'within'; /** '이상'이면 그날도 넣는다 */ ge?: true }
/** 날수 조건. 기간(최근 30일)은 먼저 읽고 지웠다고 본다. 자리를 없애 앞뒤 말이 이어지게 한다 */
export function readDays(t: Reading): Days | null {
  const n = (m: RegExpExecArray): number => (WORD[m[1]] ?? Number(m[1])) * DAY[m[2].replace(' ', '')];
  const over = t.cut(new RegExp(`${SPAN}(?:이|을)? ?(?:이상|넘게|넘은|넘는|넘긴|초과(?:한|하는)?|지나도록|이나|째|지난|지나도|동안(?= ?[가-힣]*(?:않|안)))`));
  if (over) return { n: n(over), how: 'over', ...(/이상/.test(over[0]) ? { ge: true as const } : {}) };
  const within = t.cut(new RegExp(`${SPAN} ?(?:안에|이내에?|내에?(?= |$)|안(?:으로|에서)?(?= |$)|안에서|도 ?안 ?(?:된|돼)|이 ?안 ?된|만에)`));
  return within ? { n: n(within), how: 'within' } : null;
}

const COUNT: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 스무: 20 };
const CN = '(\\d{1,4}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)';
const COUNTER = '곳|명|사람|건|개|군데|가지|위|등|행|줄';
export interface Top { n: number; unit: string | null; asc?: true; /** '상위 10%'의 10. 몇 곳인지는 조회할 때 센다 */ pct?: number }
/** '상위 10곳', '하위 5개', '20건만', '상위 10%' */
export function readTop(t: Reading): Top | null {
  const num = (s: string): number => Math.min(1000, Math.max(1, COUNT[s] ?? Number(s)));
  const rate = t.take(/(상위|톱|탑|하위|꼴찌) ?(\d{1,2}(?:\.\d+)?) ?(?:%|퍼센트|프로)(?: ?(?:안에|이내에?) ?(?:드는|들어가는|든|속하는)| ?안에| ?이내의?| ?까지)?(?:에 ?(?:드는|속하는))?(?:의|인|만)?/);
  if (rate && Number(rate[2]) > 0) return { n: 0, pct: Number(rate[2]), unit: null, ...(/하위|꼴찌/.test(rate[1]) ? { asc: true as const } : {}) };
  let m = t.take(new RegExp(`(상위|톱|탑|하위|꼴찌|앞에서|큰 ?(?:순서대로|순으로|순|것)|많은 ?(?:순서대로|순으로|순)) ?${CN} ?(${COUNTER})?(?: ?까지)?(?:만|의|이|가|을|를|은|는)?`));
  if (m && (/\d/.test(m[2]) || m[3])) return { n: num(m[2]), unit: m[3] ?? null, ...(/하위|꼴찌/.test(m[1]) ? { asc: true as const } : {}) };
  m = t.take(new RegExp(`(?<![0-9a-z가-힣.])(\\d{1,4}) ?(${COUNTER})(?: ?까지)?(?:만|의|을|를|은|는)?(?![가-힣0-9])`));
  if (m) return { n: num(m[1]), unit: m[2] };
  m = t.take(/(?<![가-힣])(두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무) ?(곳|명|건|개|군데)(?:만|의|을|를)?(?![가-힣])/);
  return m ? { n: num(m[1]), unit: m[2] } : null;
}
