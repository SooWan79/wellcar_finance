// 나라별 공휴일과 영업일, 월평균 환율
import { addDays, isWeekend, monthsBetween } from '../../time.ts';
import { holidaysOf } from '../../calendar/holidays.ts';
import { Rng } from './rng.ts';

const COUNTRIES = ['KR', 'VN', 'CN', 'US', 'DE', 'ID', 'IN'];
/** 가상 장부는 이 날들을 평일로 두고 만들었다. 휴일로 바꾸면 거래가 놓이는 날이 모두 밀려 준비한 이야기와 숫자가 달라진다 */
const WORKED: Record<string, RegExp> = {
  KR: /-05-01$|-07-17$|^2027-(05-03|07-19)|^2028-04-12/,
  VN: /^(2025-(01-27|09-01)|2026-(02-20|04-27|09-01|11-24)|2027-(02-04|02-09|02-10|05-03|09-03|11-24)|2028-(01-03|05-02|09-04|11-24)|2029-(09-03|11-24|11-26))$/,
  CN: /^(2025-(02-01|02-02|02-03|02-04|04-05|04-06|05-03|05-04|05-05|06-01|06-02|10-04|10-05|10-07|10-08)|2026-(01-02|01-03|02-15|02-20|02-21|02-22|02-23|04-04|04-06|05-03|05-04|05-05|06-20|06-21|09-26|09-27|10-04|10-05|10-06|10-07)|2027-(01-02|01-03|02-09|02-10|02-11|02-12|02-13|04-03|04-04|05-03|05-04|05-05|10-04|10-05|10-06|10-07))$/,
  ID: /^(2027-(01-05|03-08|03-10|03-11|05-17|05-20|06-06|08-15|12-26))$/,
};

export class Calendar {
  /** 나라별 날짜 → 휴일 이름 */
  readonly holidays = new Map<string, Map<string, string>>();

  constructor(fromYear: number, toYear: number) {
    for (const country of COUNTRIES) {
      const map = new Map<string, string>();
      for (let y = fromYear; y <= toYear; y += 1) for (const [d, n] of holidaysOf(country, y)) if (!WORKED[country]?.test(d)) map.set(d, n);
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
