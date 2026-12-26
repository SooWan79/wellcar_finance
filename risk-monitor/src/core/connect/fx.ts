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

/** 코드 대신 우리말이나 기호로 적은 통화. '달러'만 적으면 미국 달러다 */
const SPOKEN: [RegExp, string][] = [
  [/^(한국|대한민국)?원(화)?$|^[₩￦]$/, 'KRW'], [/^(미국|미)?(달러|불)(화)?$|^(미국|미화)$|^(us)?\$$/i, 'USD'], [/^(일본)?(엔|옌)(화)?$|^일본$/, 'JPY'], [/^(중국)?위안(화)?$|^(중국|인민폐|rmb)$/i, 'CNY'],
  [/^(유럽)?(유로|유로화)$|^(유럽연합|€)$/, 'EUR'], [/^(베트남)?동(화)?$|^(베트남|₫)$/, 'VND'], [/^(영국)?파운드(화)?$|^(영국|£)$/, 'GBP'], [/^홍콩(달러)?$/, 'HKD'], [/^대만(달러)?$/, 'TWD'], [/^싱가포르(달러)?$/, 'SGD'], [/^(호주|오스트레일리아)(달러)?$/, 'AUD'],
  // 해외법인의 자료에는 그 나라 말로 적혀 있다
  [/^(人民币|元|人民幣)$/, 'CNY'], [/^(美元|美金|đô\s*la(\s*mỹ)?|us\s*dollars?|dollars?|dolar(\s*as)?)$/i, 'USD'], [/^(韩元|韓元|won\s*hàn(\s*quốc)?)$/i, 'KRW'], [/^(日元|日圆|日本円|円|yên(\s*nhật)?)$/i, 'JPY'], [/^(欧元|euros?)$/i, 'EUR'], [/^(越南盾|đồng|vnđ|đ|việt\s*nam\s*đồng)$/i, 'VND'], [/^(港币|港元)$/, 'HKD'], [/^(rupiah|rp\.?)$/i, 'IDR'], [/^(indian\s*)?rupees?$|^rs\.?$|^₹$/i, 'INR'],
  [/^캐나다(달러)?$/, 'CAD'], [/^뉴질랜드(달러)?$/, 'NZD'], [/^(태국)?바트(화)?$|^태국$/, 'THB'], [/^(인도네시아)?루피아(화)?$|^인도네시아$/, 'IDR'], [/^(인도)?루피(화)?$|^인도$/, 'INR'], [/^(말레이시아)?링깃(화)?$|^말레이시아$/, 'MYR'], [/^(필리핀)?페소(화)?$|^필리핀$/, 'PHP'], [/^(스위스)?프랑(화)?$|^스위스$/, 'CHF'],
];
const SLANG: Record<string, string> = { RMB: 'CNY', WON: 'KRW', YEN: 'JPY', EUROS: 'EUR' };
/** 원천에 적힌 통화를 코드로 읽는다. 'JPY(100)', '일본 JPY (100엔)', 'USD 미국 달러'처럼 이름과 단위를 함께 적기도 한다. 알 수 없는 말은 그대로 돌려준다 */
export function currencyOf(s: string | null): { code: string; unit?: number } | null {
  const text = s?.normalize('NFC').trim();
  if (!text) return null;
  const unit = Number(/(\d[\d,]*)\s*[가-힣]*\s*\)?$/.exec(text)?.[1].replaceAll(',', ''));
  const with_ = (code: string) => ({ code, ...(unit > 0 ? { unit } : {}) });
  if (/^[A-Za-z]{3}$/.test(text)) return { code: SLANG[text.toUpperCase()] ?? text.toUpperCase() };
  const known = [...text.toUpperCase().matchAll(/[A-Z]{3,}/g)].map((m) => m[0]).find((c) => c === 'KRW' || RANGE[c]);
  if (known) return with_(known);
  const word = text.replace(/[\d,]+\s*[가-힣]*\s*(?=\)?$)|[()\s]/g, '');
  const hit = SPOKEN.find(([re]) => re.test(word) || re.test(text.replace(/\s/g, '')));
  return hit ? with_(hit[1]) : { code: text };
}

const SCALE: [RegExp, number][] = [[/십\s*억|billion|tỷ\s*đồng/i, 1e9], [/백\s*만|百万|million|triệu|juta|mio\b/i, 1e6], [/천\s*만/, 1e7], [/亿元/, 1e8], [/万元/, 1e4], [/千元|nghìn|ngàn|ribu|teur|t€/i, 1e3], [/억\s*(원|동|엔|달러|위안|루피아|\)|$)/, 1e8], [/만\s*(원|동|엔|달러|위안|루피아)/, 1e4], [/천\s*(원|동|엔|달러|위안|루피아|usd|krw|vnd)|thousand/i, 1e3]];
/** 열 이름에 적힌 금액 단위. '월한도(천원)'은 1000, 없으면 null */
export function scaleOf(...names: (string | undefined)[]): number | null {
  for (const n of names) for (const [re, k] of SCALE) if (n && re.test(n)) return k;
  return null;
}
/** 금액 열의 단위. 열 이름에 적힌 것이 먼저고, 없으면 표 위에 적힌 '(단위: 천원)'을 따른다. 단가와 환율은 표의 단위를 따르지 않는다 */
export function unitOf(c: { name: string; label?: string; unit?: number }): number | null {
  const own = scaleOf(c.name, c.label);
  if (own || !c.unit) return own;
  return [c.name, c.label ?? ''].some((n) => /\(\s*(원|￦|₩|krw|usd|\$|달러)\s*\)|단가|환율|수량|건수|비율|율$|unit_?price|rate|qty|quantity/i.test(n)) ? null : c.unit;
}
/** 열 이름에 원화라고 적혀 있는지 */
export const saysWon = (...names: (string | undefined)[]): boolean => names.some((n) => !!n && (/원화|krw|(^|[^a-z])won([^a-z]|$)/i.test(n) || /(^|[(천만억\s])원\)?$/.test(n.trim())));
/** 소수를 곱해 생기는 꼬리를 자른다 */
export const times = (n: number, k: number | undefined): number => (k == null || k === 1 ? n : Number((n * k).toPrecision(15)));
