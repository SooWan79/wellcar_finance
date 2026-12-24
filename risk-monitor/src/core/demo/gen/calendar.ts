// 나라별 공휴일과 영업일, 월평균 환율
import { addDays, addMonths, isWeekend, monthsBetween, weekday } from '../../time.ts';
import { Rng } from './rng.ts';

type Day = [date: string, name: string];

/** 해마다 달라지는 명절. 확인한 해만 적는다(2025~2029년) */
const SEOLLAL: Record<string, string> = { 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-07', 2028: '2028-01-27', 2029: '2029-02-13' };
/** 중국·베트남·인도네시아의 음력 설. 2027년과 2028년은 시차 때문에 한국보다 하루 빠르다 */
const LUNAR_NEW_YEAR: Record<string, string> = { 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13' };
const CHUSEOK: Record<string, string> = { 2025: '2025-10-06', 2026: '2026-09-25', 2027: '2027-09-15', 2028: '2028-10-03', 2029: '2029-09-22' };
const BUDDHA: Record<string, string> = { 2025: '2025-05-05', 2026: '2026-05-24', 2027: '2027-05-13', 2028: '2028-05-02', 2029: '2029-05-20' };
const HUNG_KINGS: Record<string, string> = { 2025: '2025-04-07', 2026: '2026-04-26', 2027: '2027-04-16', 2028: '2028-04-04', 2029: '2029-04-23' };
const QINGMING: Record<string, string> = { 2025: '2025-04-04', 2026: '2026-04-05', 2027: '2027-04-05', 2028: '2028-04-04', 2029: '2029-04-04' };
const DRAGON_BOAT: Record<string, string> = { 2025: '2025-05-31', 2026: '2026-06-19', 2027: '2027-06-09', 2028: '2028-05-28', 2029: '2029-06-16' };
const KR_ONCE: Day[] = [['2025-01-27', '임시공휴일'], ['2025-06-03', '대통령 선거일'], ['2026-06-03', '전국동시지방선거일']];
/** 인도네시아는 정부가 해마다 고시하므로 확인한 2026년까지만 적는다 */
const ID_ONCE: Day[] = [
  ['2025-01-27', '이스라 미라즈'], ['2025-03-29', '녜피'], ['2025-03-31', '이둘피트리'], ['2025-04-01', '이둘피트리'], ['2025-05-12', '와이삭'], ['2025-06-06', '이둘아드하'], ['2025-06-27', '이슬람 새해'], ['2025-09-05', '무함마드 탄신일'],
  ['2026-01-16', '이스라 미라즈'], ['2026-03-19', '녜피'], ['2026-03-21', '이둘피트리'], ['2026-03-22', '이둘피트리'], ['2026-05-27', '이둘아드하'], ['2026-05-31', '와이삭'], ['2026-06-16', '이슬람 새해'], ['2026-08-25', '무함마드 탄신일'],
];

/** 서방 교회의 부활절 */
function easter(y: number): string {
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${y}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}
/** 그달의 n번째 요일. n이 -1이면 마지막 */
function nthWeekday(y: number, m: number, w: number, n: number): string {
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  if (n < 0) {
    const last = addDays(`${addMonths(first, 1)}-01`, -1);
    return addDays(last, -((weekday(last) - w + 7) % 7));
  }
  return addDays(first, ((w - weekday(first) + 7) % 7) + 7 * (n - 1));
}
const around = (base: string | undefined, name: string, from: number, to: number): Day[] => {
  if (!base) return [];
  return Array.from({ length: to - from + 1 }, (_, i): Day => [addDays(base, from + i), name]);
};

function korea(y: number): Day[] {
  const single: Day[] = [[`${y}-03-01`, '삼일절'], [`${y}-05-05`, '어린이날'], ...around(BUDDHA[y], '부처님오신날', 0, 0), [`${y}-08-15`, '광복절'], [`${y}-10-03`, '개천절'], [`${y}-10-09`, '한글날'], [`${y}-12-25`, '성탄절']];
  const blocks = [around(SEOLLAL[y], '설 연휴', -1, 1), around(CHUSEOK[y], '추석 연휴', -1, 1)];
  const days: Day[] = [[`${y}-01-01`, '신정'], [`${y}-06-06`, '현충일'], ...single, ...blocks.flat(), ...KR_ONCE.filter((d) => d[0].startsWith(`${y}`))];
  const taken = new Set(days.map((d) => d[0]));
  const add = (from: string, name: string) => {
    let d = addDays(from, 1);
    while (isWeekend(d) || taken.has(d)) d = addDays(d, 1);
    taken.add(d);
    days.push([d, `대체공휴일(${name})`]);
  };
  // 명절 연휴는 일요일이나 다른 공휴일과 겹칠 때, 나머지는 토요일과 겹쳐도 대체공휴일이 생긴다
  const doubled = (d: string) => days.filter((x) => x[0] === d).length > 1;
  for (const b of blocks) if (b.some((x) => weekday(x[0]) === 0 || doubled(x[0]))) add(b[2][0], b[0][1]);
  const inBlock = new Set(blocks.flat().map((x) => x[0]));
  const seen = new Set<string>();
  for (const [d, name] of single) {
    if (inBlock.has(d) || seen.has(d)) continue;
    seen.add(d);
    if (isWeekend(d) || doubled(d)) add(d, name);
  }
  return days;
}
function vietnam(y: number): Day[] {
  return [[`${y}-01-01`, '신정'], ...around(LUNAR_NEW_YEAR[y], '뗏 연휴', -1, 2), ...around(HUNG_KINGS[y], '훙왕 기일', 0, 0), [`${y}-04-30`, '통일절'], [`${y}-05-01`, '노동절'], [`${y}-09-02`, '국경절']];
}
function china(y: number): Day[] {
  return [[`${y}-01-01`, '신정'], ...around(LUNAR_NEW_YEAR[y], '춘절 연휴', -1, 2), ...around(QINGMING[y], '청명절', 0, 0), [`${y}-05-01`, '노동절'], [`${y}-05-02`, '노동절'],
    ...around(DRAGON_BOAT[y], '단오절', 0, 0), ...around(CHUSEOK[y], '중추절', 0, 0), [`${y}-10-01`, '국경절'], [`${y}-10-02`, '국경절'], [`${y}-10-03`, '국경절']];
}
function usa(y: number): Day[] {
  const fixed: Day[] = [[`${y}-01-01`, '새해 첫날'], [`${y}-06-19`, '노예해방기념일'], [`${y}-07-04`, '독립기념일'], [`${y}-11-11`, '재향군인의 날'], [`${y}-12-25`, '성탄절']];
  const observed = fixed.flatMap(([d, n]): Day[] => (weekday(d) === 6 ? [[addDays(d, -1), `${n} 대체휴일`]] : weekday(d) === 0 ? [[addDays(d, 1), `${n} 대체휴일`]] : []));
  return [...fixed, ...observed, [nthWeekday(y, 1, 1, 3), '마틴 루서 킹의 날'], [nthWeekday(y, 2, 1, 3), '대통령의 날'], [nthWeekday(y, 5, 1, -1), '현충일'],
    [nthWeekday(y, 9, 1, 1), '노동절'], [nthWeekday(y, 10, 1, 2), '콜럼버스의 날'], [nthWeekday(y, 11, 4, 4), '추수감사절']];
}
function germany(y: number): Day[] {
  const e = easter(y);
  return [[`${y}-01-01`, '신정'], [addDays(e, -2), '성금요일'], [addDays(e, 1), '부활절 월요일'], [`${y}-05-01`, '노동절'], [addDays(e, 39), '예수승천일'], [addDays(e, 50), '성령강림절 월요일'], [`${y}-10-03`, '통일의 날'], [`${y}-12-25`, '성탄절'], [`${y}-12-26`, '성탄절 이튿날']];
}
function indonesia(y: number): Day[] {
  const e = easter(y);
  return [[`${y}-01-01`, '신정'], ...around(LUNAR_NEW_YEAR[y], '음력 설', 0, 0), [addDays(e, -2), '성금요일'], [`${y}-05-01`, '노동절'], [addDays(e, 39), '예수승천일'], [`${y}-06-01`, '판차실라의 날'], [`${y}-08-17`, '독립기념일'], [`${y}-12-25`, '성탄절'],
    ...ID_ONCE.filter((d) => d[0].startsWith(`${y}`))];
}
const COUNTRY: Record<string, (y: number) => Day[]> = { KR: korea, VN: vietnam, CN: china, US: usa, DE: germany, ID: indonesia };

export class Calendar {
  /** 나라별 날짜 → 휴일 이름 */
  readonly holidays = new Map<string, Map<string, string>>();

  constructor(fromYear: number, toYear: number) {
    for (const [country, list] of Object.entries(COUNTRY)) {
      const map = new Map<string, string>();
      for (let y = fromYear; y <= toYear; y += 1) for (const [d, n] of list(y)) if (!map.has(d)) map.set(d, n);
      this.holidays.set(country, map);
    }
  }
  isOff(country: string, d: string): boolean { return isWeekend(d) || (this.holidays.get(country)?.has(d) ?? false); }
  /** 그날이 쉬는 날이면 다음 영업일 */
  next(country: string, d: string): string {
    let x = d;
    while (this.isOff(country, x)) x = addDays(x, 1);
    return x;
  }
  /** 그날이 쉬는 날이면 앞 영업일 */
  prev(country: string, d: string): string {
    let x = d;
    while (this.isOff(country, x)) x = addDays(x, -1);
    return x;
  }
  /** 두 날짜 사이의 영업일(양 끝 포함) */
  between(country: string, from: string, to: string): string[] {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) if (!this.isOff(country, d)) out.push(d);
    return out;
  }
}

const RATE: [currency: string, base: number, digits: number][] = [['KRW', 1, 0], ['USD', 1382, 1], ['EUR', 1508, 1], ['CNY', 191, 2], ['VND', 0.0545, 5], ['IDR', 0.0853, 5], ['INR', 16.3, 3], ['JPY', 9.24, 3]];

/** 월평균 환율. 완만하게 오르내린다 */
export class Rates {
  readonly rows: [month: string, currency: string, rate: number][] = [];
  #map = new Map<string, number>();
  constructor(seed: number, from: string, to: string) {
    for (const [cur, base, digits] of RATE) {
      const rng = new Rng(seed, `fx-${cur}`);
      let drift = 0;
      for (const m of monthsBetween(from, to)) {
        drift = Math.max(-0.06, Math.min(0.06, drift * 0.9 + rng.normal() * 0.011));
        const rate = cur === 'KRW' ? 1 : +(base * (1 + drift)).toFixed(digits);
        this.rows.push([m, cur, rate]);
        this.#map.set(`${m}|${cur}`, rate);
      }
    }
  }
  of(currency: string, date: string): number {
    const r = this.#map.get(`${date.slice(0, 7)}|${currency}`);
    if (r == null) throw new Error(`환율이 없습니다: ${currency} ${date}`);
    return r;
  }
}
