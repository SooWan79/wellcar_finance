// 문서에 적힌 글자에서 금액, 날짜, 번호를 읽고 견준다. 글자 인식이 틀리기 쉬운 모양(0과 O, 1과 l, 벌어진 숫자)을 견딘다.
import { addDays } from '../time.ts';

const pad = (n: number): string => String(n).padStart(2, '0');

// ───────────── 숫자 ─────────────

/** 숫자 사이에 낀 O, l, | 같은 글자를 숫자로 바꾼다. 낱말 속 글자는 건드리지 않는다 */
export function fixDigits(s: string): string {
  return s
    // 글자 인식은 7의 획을 따옴표로 읽곤 한다(2,4'73,028). 1'234'567처럼 천 단위로 쓴 따옴표만 남긴다
    .replace(/["'’‘](?=\d)/g, (q, at: number, all: string) => (/\d$/.test(all.slice(0, at)) && /^\d{3}(?!\d)/.test(all.slice(at + 1)) && !/,\d{1,3}$/.test(all.slice(0, at)) ? q : ''))
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/，/g, ',').replace(/．/g, '.')
    .replace(/(?<=\d[.,]?)[OoQ](?=[\d.,OoQ]|\b)/g, '0').replace(/(?<=\d[.,]?)[lI|](?=[\d.,]|\b)/g, '1').replace(/\b[lI|](?=[\d,.]*\d)/g, '1')
    // 맨 뒤의 '원'을 숫자 하나로 읽은 것(22,7279). 쉼표 뒤에 네 자리가 오는 금액은 없다. 점은 소수점일 수 있어 세 자리 묶음이 둘 넘게 이어질 때만 뗀다(6.612.411.4711)
    .replace(/(?<![\d.,])(\d{1,3}(?:(?:,\d{3})+|(?:\.\d{3}){2,}))\d(?![\d.,/'"’”?|])/g, '$1');
}

const NUMBER = /\d{1,3}(?:[ ]?[.,'][ ]?\d{3})+(?:[.,]\d{1,2}|\.\d{4,6})?(?!\d)|\d+(?:(?:[.,]\d{1,2}|\.\d{4,6})(?!\d))?/;
/** 구분 기호의 뜻은 자리로 정한다. 뒤에 세 자리가 오면 천 단위, 한두 자리나 네 자리 넘게 오면 소수점이다. 문서에는 1.250을 1.25라는 뜻으로 적는 일이 없다 */
function readNumber(t: string): number {
  const s = t.replace(/[ ']/g, '');
  const cut = /(?:[.,](?=\d{1,2}$)|\.(?=\d{4,6}$))(\d+)$/.exec(s);
  const whole = (cut ? s.slice(0, cut.index) : s).replace(/[.,]/g, '');
  return Number(cut ? `${whole}.${cut[1]}` : whole);
}

/** 글 안의 숫자를 차례로 읽는다 */
export function numbersIn(text: string): { value: number; at: number; raw: string }[] {
  const s = fixDigits(text);
  const out: { value: number; at: number; raw: string }[] = [];
  for (const m of s.matchAll(new RegExp(NUMBER.source, 'g'))) {
    if (m[0].replace(/\D/g, '').length > 15) continue;
    // 이름표와 값 사이의 줄표('합계 - 45,200')는 빼기가 아니다
    const neg = /[-−△▲][₩￦$€£]?$/.test(s.slice(0, m.index)) && !/\d\s?[-−]$/.test(s.slice(0, m.index));
    out.push({ value: neg ? -readNumber(m[0]) : readNumber(m[0]), at: m.index, raw: m[0] });
  }
  return out;
}
/** 세 자리 묶음이 어긋난 금액(15,4041,320이나 6.612.4113.471, 6,72"원). 글자를 잘못 읽은 것이라 어느 조각도 금액이 아니다 */
const BROKEN = /\d{4,},\d{3}|,\d\d,\d|\d{4,}\.(?!000(?!\d))\d{3}(?!\d)|,\d{4,}(?!\d)|\.\d{3}\.\d{4,}(?!\d)|,\d+\?|,\d{1,2}["'’”]/;

/** 금액 하나. 통화 기호나 '원'이 붙은 것, 천 단위 구분이 있는 것을 먼저 고른다. 자리가 어긋난 금액은 틀린 값보다 빈 값이 낫다 */
export function moneyIn(text: string, currency: string | null = currencyIn(text)): number | null {
  let s = fixDigits(text);
  // 소수점 아래를 쓰지 않는 통화에서는 한 묶음 뒤에 네 자리가 와도 맨 뒤가 잘못 읽은 글자다(383.0000 VND)
  if (currency && wholeMoney(currency)) s = s.replace(/(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+)\d(?![\d.,/'"’”?|]|\s?%)/g, '$1');
  // 인도는 천 위를 두 자리씩 끊는다(1,23,456.00)
  if (currency === 'INR') s = s.replace(/\d{1,2}(?:,\d{2})+,\d{3}(?!\d)/g, (x) => x.replace(/,/g, ''));
  if (BROKEN.test(s)) return null;
  // '부가세(10%) 909'의 10, 'Tax 6.250 %'의 6.250, 가린 카드번호는 금액이 아니다. '11,364%'는 '원'을 잘못 읽은 것이다
  const xs = numbersIn(s).filter((x) => ((Math.abs(x.value) > 100 && !/^\d{1,2}\.\d{3}$/.test(x.raw)) || !/^\s?%/.test(s.slice(x.at + x.raw.length))) && !/[*xX]{2}[ -]?$/.test(s.slice(0, x.at)));
  if (!xs.length) return null;
  // 칸 나눔과 헷갈리지 않게, 글 전체가 숫자 하나일 때만 빈칸을 천 단위로 본다(1 250 000, 사진에서 쉼표를 놓친 23 727원)
  if (/^\s*\d{1,3}(?: \d{3}){2,}(?:\s*[₫đA-Z]{0,3})\s*$|^\s*[1-9]\d{0,2} \d{3}\s?원\s*$/.test(s)) return Number(s.replace(/\D/g, ''));
  const marked = xs.find((x) => /^\s*(?:원|₫|đ|元|VND|KRW|USD|EUR|CNY|IDR|€|\$)/i.test(s.slice(x.at + x.raw.length)) || /(?:[₩￦\\$€¥£₫]|KRW|VND|USD|EUR|CNY|RMB|IDR|Rp\.?)\s*$/i.test(s.slice(0, x.at)));
  return (marked ?? xs.find((x) => /[.,]/.test(x.raw)) ?? xs[0]).value;
}

/** 통화마다 그것만 보고 아는 말과, 금액 옆에 있을 때만 받는 기호 */
const CURRENCIES: [code: string, word: RegExp | null, sign?: string][] = [
  // 영수증에는 원 표시를 W로 적기도 한다(W45,000)
  ['KRW', /\bKRW\b|\d\s*원|금\s*액?\s*\(\s*원|\bW ?\d{1,3}(?:,\d{3})+(?!\d)/, '[₩￦]'], ['VND', /\bVND\b|VNĐ|\d\s?đ(?![a-zà-ỹ])|\d[.,]\d{3} ?d(?![a-z\d])/i, '₫'], ['USD', /\bUSD\b/i, 'us\\$'], ['EUR', /\bEUR\b/i, '€'], ['CNY', /\bCNY\b|\bRMB\b|人民币|\d\s*元/i],
  ['IDR', /\bIDR\b/i, '\\brp\\.?'], ['JPY', /\bJPY\b|\d\s*円/i], ['INR', /\bINR\b/, '₹|\\brs\\.?'], ['GBP', /\bGBP\b/i, '£'], ['SGD', /\bSGD\b/, '\\bs\\$'], ['HKD', /\bHKD\b/, 'hk\\$'], ['THB', /\bTHB\b/, '฿'], ['USD', null, '\\$'],
];
/** 기호만 있는 칸, 숫자에 붙은 것, '(€)'나 'Price $'처럼 단위로 적은 것. 큰 제목을 잘못 읽은 조각이 'Rp'나 '$'로 보이곤 해서 홀로 떨어진 기호는 믿지 않는다 */
const beside = (sign: string): RegExp => new RegExp(`^\\s*(?:${sign})\\s*$|(?:${sign})[^\\S\\n]*-?\\d|\\d[^\\S\\n]*(?:${sign})|[(:：][^\\S\\n]*(?:${sign})[^\\S\\n]*\\)|(?:\\bin|amount|price|total|금\\s?액|단\\s?가|합\\s?계)[^\\S\\n]{1,3}(?:${sign})`);
const SYMBOLS = CURRENCIES.map(([code, word, sign]) => ({ code, word, sign: sign ? beside(sign) : null }));
export function currencyIn(text: string): string | null {
  const low = text.toLowerCase();
  return SYMBOLS.find((c) => c.word?.test(text) || c.sign?.test(low))?.code ?? null;
}
/** 소수점 아래를 쓰지 않는 통화 */
export const wholeMoney = (currency: string): boolean => ['KRW', 'VND', 'JPY', 'IDR'].includes(currency);

// ───────────── 날짜 ─────────────

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, mär: 3, apr: 4, may: 5, mai: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12 };
const valid = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && y < 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};
const TIME = /(오전|오후|AM|PM)?\s*(?<!\d)([01]?\d|2[0-3])\s?[:시]\s?([0-5]\d)(?:\s?[:분]\s?([0-5]\d))?(?!\d)\s*초?\s*(AM|PM)?/i;

export interface ReadDate { value: string; /** 다르게 읽을 수도 있는 날짜 */ alt: string[] }

/** 글에서 첫 날짜를 읽는다. 03/04/2026처럼 두 가지로 읽히면 alt에 다른 쪽을 담는다 */
export function dateIn(text: string, withTime = false): ReadDate | null {
  const s = fixDigits(text).replace(/\s+/g, ' ')
    // 날짜와 시각이 붙은 것(2026-11-1118:14), Oct를 0ct로 읽은 것
    .replace(/(\d{4}[-./]\d{2}[-./]\d{2})(?=\d{2} ?:)/, '$1 ').replace(/0ct(?![a-z])/i, 'oct');
  let found: (string | null)[] = [];
  let end = 0;
  const hit = (re: RegExp, make: (m: RegExpExecArray) => (string | null)[]): boolean => {
    const m = re.exec(s);
    if (!m) return false;
    found = make(m).filter(Boolean);
    end = m.index + m[0].length;
    return found.length > 0;
  };
  const y2 = (v: string): number => 2000 + +v;
  const ok = hit(/(20\d{2}|19\d{2}) ?[-./년年] ?(\d{1,2}) ?[-./월月] ?(\d{1,2})(?!\d) ?[일日]?/, (m) => [valid(+m[1], +m[2], +m[3])])
    || hit(/ngày ?(\d{1,2}) ?tháng ?(\d{1,2}) ?năm ?(\d{4})/i, (m) => [valid(+m[3], +m[2], +m[1])])
    || hit(/ngay ?(\d{1,2}) ?thang ?(\d{1,2}) ?nam ?(\d{4})/i, (m) => [valid(+m[3], +m[2], +m[1])])
    || hit(/(?<!\d)(\d{1,2})(?:st|nd|rd|th|\.)?[-. ]?(jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)[a-z]*[-., ]{0,2}(\d{4}|\d{2})(?!\d)/i, (m) => [valid(m[3].length === 2 ? y2(m[3]) : +m[3], MONTHS[m[2].toLowerCase()], +m[1])])
    || hit(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? ?(\d{1,2})(?:st|nd|rd|th)?,? ?(\d{4})/i, (m) => [valid(+m[3], MONTHS[m[1].toLowerCase()], +m[2])])
    || hit(/(?<!\d)(\d{1,2}) ?([-./]) ?(\d{1,2}) ?\2 ?(\d{4})(?!\d)/, (m) => [valid(+m[4], +m[3], +m[1]), valid(+m[4], +m[1], +m[3])])
    // 국내 전표는 26/12/14처럼 연도를 두 자리로 적는다. 해외 전표는 같은 자리에 날이 올 수 있다
    || hit(/(?<![\d.,])(\d{2}) ?([-./]) ?(\d{1,2}) ?\2 ?(\d{2})(?![\d.,]\d|\d)/, (m) => [valid(y2(m[1]), +m[3], +m[4]), valid(y2(m[4]), +m[3], +m[1]), valid(y2(m[4]), +m[1], +m[3])])
    || hit(/(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/, (m) => [valid(+m[1], +m[2], +m[3])])
    // '년'과 '월'을 4나 %로 읽은 것(20264 12% 18%)
    || hit(/(?<!\d)(20\d{2})\d? ?(\d{1,2}) ?[월%] ?(\d{1,2}) ?[일%]/, (m) => [valid(+m[1], +m[2], +m[3])]);
  if (!ok) return null;
  const days = [...new Set(found as string[])];
  let time = '';
  if (withTime) {
    const t = TIME.exec(s.slice(end)) ?? TIME.exec(s.slice(0, Math.max(0, end - 8)));
    if (t) {
      const half = (t[1] ?? t[5] ?? '').toUpperCase();
      const h = half === '오후' || half === 'PM' ? (+t[2] % 12) + 12 : half === '오전' || half === 'AM' ? +t[2] % 12 : +t[2];
      time = ` ${pad(h)}:${t[3]}:${t[4] ?? '00'}`;
    }
  }
  return { value: days[0] + time, alt: days.slice(1).map((d) => d + time) };
}

// ───────────── 번호와 이름 ─────────────

/** 문자와 숫자만 대문자로 */
export const plain = (v: unknown): string => String(v ?? '').toUpperCase().replace(/[^0-9A-Z가-힣\u4e00-\u9fff]/g, '');
/** 0과 O, 1과 l처럼 헷갈리는 글자를 하나로 모은다 */
export const lookalike = (v: unknown): string => plain(v).replace(/[OQ]/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
export const digitsOf = (v: unknown): string => String(v ?? '').replace(/\D/g, '');

/** 카드번호 끝 네 자리. 원장은 끝자리를 가리거나 사내 카드번호를 적어 두기도 한다. 카드번호 모양(가린 표시가 있거나 숫자 열두 자리 이상)이고 끝 네 글자가 다 보일 때만 안다 */
export function cardTail(v: unknown): string | null {
  const s = String(v ?? '').replace(/[\s.-]/g, '');
  return /\d{4}$/.test(s) && (/[*＊•●○#]|x{2}/i.test(s) || digitsOf(s).length >= 12) ? s.slice(-4) : null;
}

/** 국내 사업자등록번호의 검증 숫자가 맞는지. 열 자리가 아니면 null */
export function bizNoValid(v: unknown): boolean | null {
  const s = String(v ?? '').trim();
  const d = digitsOf(s);
  if (d.length !== 10 || /[A-Za-z]/.test(s)) return null;
  const n = Array.from(d, Number);
  const sum = [1, 3, 7, 1, 3, 7, 1, 3, 5].reduce((t, w, i) => t + w * n[i], 0) + Math.floor((n[8] * 5) / 10);
  return (10 - (sum % 10)) % 10 === n[9];
}

const LEGAL = /주식회사|유한회사|\([주쥐즈]\)?|㈜|\(유\)|công ty|cong ty|\btnhh\b|cổ phần|co phan|\bcp\b|有限公司|股份|有限责任公司|\bco\b\.?|\bltd\b\.?|\bcorporation\b|\bcorp\b\.?|\binc\b\.?|\bgmbh\b|\bllc\b|\blimited\b|\bcompany\b|\bjsc\b|\bpt\b\.?|\btbk\b/g;
/** 상호를 견줄 때 쓰는 열쇠. 법인격 표기, 띄어쓰기, 성조 표시를 뺀다. 글자 인식은 성조를 자주 놓친다 */
export function nameKey(v: unknown): string {
  return String(v ?? '').normalize('NFC').toLowerCase().replace(LEGAL, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').normalize('NFC').replace(/[^0-9a-z가-힣\u4e00-\u9fff]/g, '');
}

/** 고쳐야 같아지는 글자 수 */
export function distance(a: string, b: string): number {
  if (a.length > 200 || b.length > 200) return a === b ? 0 : 200;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[b.length];
}
/** 이름이 얼마나 닮았는지 0~1 */
export function nameLike(a: unknown, b: unknown): number {
  const [x, y] = [nameKey(a), nameKey(b)];
  if (!x || !y) return 0;
  if (x === y) return 1;
  // '누온금속'과 '누온금속 화성공장'은 같은 상대로 본다. 두 글자 이름은 우연히 들어 있을 수 있어 'QV 광교점'처럼 영문 뒤에 한글이 이어질 때만 본다
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  if (short.length >= 3 ? long.includes(short) : /^[a-z]{2}[가-힣]/.test(long) && long.startsWith(short)) return 0.92;
  return 1 - distance(x, y) / Math.max(x.length, y.length);
}

/** 금액이 어떻게 다른지. 사람이 옮겨 적다가 내는 실수 두 가지만 알아본다 */
export function digitSlip(a: number, b: number): '자리 바뀜' | '한 자리' | null {
  const [x, y] = [String(Math.round(Math.abs(a))), String(Math.round(Math.abs(b)))];
  if (x.length !== y.length || x === y) return null;
  const at = Array.from(x, (c, i) => (c === y[i] ? -1 : i)).filter((i) => i >= 0);
  if (at.length === 1) return '한 자리';
  return at.length === 2 && x[at[0]] === y[at[1]] && x[at[1]] === y[at[0]] ? '자리 바뀜' : null;
}

/** 앞뒤 n일 */
export const around = (day: string, n: number): [string, string] => [addDays(day, -n), addDays(day, n)];

/** 사람이 고친 값이나 모델이 준 값을 항목의 형식에 맞춘다. 읽을 수 없으면 null */
export function cleanValue(type: string, key: string, v: string | number | null): string | number | null {
  const s = String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  switch (type) {
    case 'money': case 'qty': {
      const found = numbersIn(s);
      const n = typeof v === 'number' ? v : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : found.length === 1 || /^[\d ]+$/.test(s) ? moneyIn(s) : null;
      return n != null && Number.isFinite(n) && Math.abs(n) < 1e15 ? n : null;
    }
    case 'date': return dateIn(s)?.value ?? null;
    case 'datetime': return dateIn(s.replace('T', ' '), true)?.value ?? null;
    case 'currency': return /^[A-Za-z]{3}$/.test(s) ? s.toUpperCase() : currencyIn(s);
    case 'bizno': { const d = digitsOf(s); return d.length === 10 && !/[A-Za-z]/.test(s) ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : s.slice(0, 30); }
    case 'code': return key === 'card_last4' ? (/(\d{4})\D*$/.exec(s)?.[1] ?? null) : s.slice(0, 60);
    case 'account': return digitsOf(s).length >= 6 ? s.slice(0, 40) : null;
    default: return s.slice(0, 120);
  }
}
