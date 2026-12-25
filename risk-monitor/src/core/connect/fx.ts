// 환율의 단위. 엔이나 동처럼 100 단위로 고시하는 통화가 있어, 그대로 넣으면 금액이 100배가 된다.

/** 국내 은행이 100통화당 원화로 고시하는 통화 */
export const PER_HUNDRED = new Set(['JPY', 'VND', 'IDR']);

/** 1통화당 원화로 있을 법한 범위. 환율이 크게 움직여도 걸리지 않게 넓게 잡고, 단위가 틀린 것만 가려낸다 */
const RANGE: Record<string, [number, number]> = {
  USD: [600, 3000], EUR: [700, 3500], GBP: [900, 4000], CHF: [700, 4000], JPY: [4, 25], CNY: [70, 450], CNH: [70, 450], HKD: [80, 400], TWD: [18, 100], SGD: [450, 2300],
  VND: [0.02, 0.15], IDR: [0.03, 0.25], INR: [6, 45], THB: [15, 90], MYR: [120, 700], PHP: [10, 55], AUD: [450, 2000], NZD: [400, 1900], CAD: [500, 2200],
  MXN: [30, 180], BRL: [90, 700], PLN: [150, 800], CZK: [25, 130], HUF: [1.5, 9], TRY: [8, 400], RUB: [5, 45], SAR: [150, 800], AED: [150, 850], SEK: [70, 320], NOK: [70, 320], DKK: [90, 470], KZT: [1, 8],
};
/** 모르는 통화는 견줄 것이 없어 맞는 것으로 본다 */
export const likelyRate = (currency: string, rate: number): boolean => { const r = RANGE[currency]; return !r || (rate >= r[0] && rate <= r[1]); };
export const rateRange = (currency: string): [number, number] | undefined => RANGE[currency];

/** 'JPY(100)'처럼 통화 코드 뒤에 단위를 적은 값 */
export function currencyUnit(s: string | null): { code: string; unit: number } | null {
  const m = /^([A-Za-z]{3})\s*\(\s*(\d+)\s*\)$/.exec(s ?? '');
  return m && Number(m[2]) > 0 ? { code: m[1].toUpperCase(), unit: Number(m[2]) } : null;
}

const SCALE: [RegExp, number][] = [[/십\s*억|billion/i, 1e9], [/백\s*만|million/i, 1e6], [/천\s*만/, 1e7], [/억\s*(원|동|엔|달러|위안|루피아|\)|$)/, 1e8], [/만\s*(원|동|엔|달러|위안|루피아)/, 1e4], [/천\s*(원|동|엔|달러|위안|루피아|usd|krw|vnd)|thousand/i, 1e3]];
/** 열 이름에 적힌 금액 단위. '월한도(천원)'은 1000, 없으면 null */
export function scaleOf(...names: (string | undefined)[]): number | null {
  for (const n of names) for (const [re, k] of SCALE) if (n && re.test(n)) return k;
  return null;
}
/** 열 이름에 원화라고 적혀 있는지 */
export const saysWon = (...names: (string | undefined)[]): boolean => names.some((n) => !!n && (/원화|krw|(^|[^a-z])won([^a-z]|$)/i.test(n) || /(^|[(천만억\s])원\)?$/.test(n.trim())));
/** 소수를 곱해 생기는 꼬리를 자른다 */
export const times = (n: number, k: number | undefined): number => (k == null || k === 1 ? n : Number((n * k).toPrecision(15)));
