// 원천마다 다르게 적힌 숫자·날짜를 표준 값으로 읽는다.
// 돌려주는 값: 읽은 값, 빈 칸이면 null, 읽을 수 없으면 undefined
import type { DateOrder, SourceValue } from './types.ts';

export interface DateStyle {
  /** 03/04/2026을 3월 4일로 읽는다(미국식). 아니면 4월 3일 */
  monthFirst?: boolean;
  /** 열 전체를 보고 정한 순서. 있으면 이대로만 읽고, 맞지 않는 값은 읽지 못한 것으로 둔다 */
  order?: DateOrder;
  /** 시차가 적힌 시각을 이 시간대의 현지 시각으로 바꾼다 */
  timezone?: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** 화면과 비교에 쓰는 글자. 빈 글자는 null */
export function toText(v: SourceValue | undefined): string | null {
  if (v == null) return null;
  if (typeof v === 'boolean') return v ? 'Y' : 'N';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 19).replace('T', ' ');
  if (v instanceof Uint8Array) return bytesText(v);
  return String(v).trim() || null;
}

/** 이진 열에 글자를 넣어 두는 DB가 있다. 글자가 아니면 16진수로 적는다 */
function bytesText(b: Uint8Array): string | null {
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(b);
    // eslint-disable-next-line no-control-regex
    if (!/[\u0000-\u0008\u000e-\u001f]/.test(s)) return s.trim() || null;
  } catch { /* 글자가 아니다 */ }
  return Array.from(b.subarray(0, 64), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** 천 단위를 점으로 나눈 것이 분명한 숫자. 점이 둘이 넘거나 뒤에 쉼표로 소수를 적었다 */
const GROUPED = /^[1-9]\d{0,2}(\.\d{3}){2,}(,\d+)?$|^[1-9]\d{0,2}(\.\d{3})+,\d+$/;
/** 천 단위일 수도, 소수점일 수도 있는 숫자. 500.000 */
const EITHER = /^[1-9]\d{0,2}\.\d{3}$/;
const figure = (s: string): string => s.replace(/^[^\d]+|[^\d]+$/g, '');

/** 천 단위를 쉼표로 나눈 숫자. 같은 열의 점은 소수점이다 */
const COMMAS = /^[1-9]\d{0,2}(,\d{3})+$/;

/** 한 열의 점이 천 단위를 나눈 것인지. 그렇게만 읽히는 값이 있으면 sure, 점 뒤가 모두 세 자리라 어느 쪽인지 모르면 maybe */
export function dotsOf(values: Iterable<SourceValue | undefined>): 'sure' | 'maybe' | undefined {
  let [grouped, either, other] = [0, 0, 0];
  for (const v of values) {
    if (typeof v !== 'string') continue;
    if (!v.includes('.')) { if (v.includes(',') && COMMAS.test(figure(v))) other += 1; continue; }
    const s = figure(v);
    if (GROUPED.test(s)) grouped += 1; else if (EITHER.test(s)) either += 1; else other += 1;
  }
  return grouped > other ? 'sure' : either && !other ? 'maybe' : undefined;
}

/** 점으로 천 단위를 나누는 열의 값을 점 없는 숫자로 바꾼다. 쉼표는 소수점이다 */
export function undot(v: SourceValue | undefined): SourceValue {
  return typeof v === 'string' && /^\d{1,3}(\.\d{3})*(,\d+)?$/.test(figure(v)) ? v.replace(/(?<=\d)\.(?=\d)/g, '').replace(/(?<=\d),(?=\d)/, '.') : v ?? null;
}

/**
 * 1,234.5 · 1.234,56 · 1234.50- · (1,234) · ₩1,234 · 1,234원 · 12.5%
 * 옛 글꼴의 원화 기호는 역슬래시로 저장되어 있다
 * 점 하나는 늘 소수점으로 본다. DB가 1.500을 돌려줄 때 1500으로 읽지 않기 위해서다. 점으로 천 단위를 나눈 열은 읽을 때 먼저 점을 뺀다(`dots.ts`)
 */
export function parseNumber(v: SourceValue | undefined): number | null | undefined {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  let s = toText(v);
  if (s == null || s === '-') return null;
  s = s.replace(/[\s₩￦\\$€¥£₫]/g, '').replace(/^(?:KRW|USD|EUR|VND|VNĐ|CNY|RMB|JPY|IDR|INR|Rp\.?)|(?:KRW|USD|EUR|VND|VNĐ|CNY|RMB|JPY|IDR|INR)$/i, '').replace(/[원元円đ]$|%$/, '');
  // 회계 자료는 음수를 세모로 적기도 한다
  s = s.replace(/^[△▲−]/, '-');
  let neg = false;
  const wrapped = /^\((.*)\)$/.exec(s);
  if (wrapped) { neg = true; s = wrapped[1]; }
  if (/^[+-]/.test(s)) { neg = neg !== s.startsWith('-'); s = s.slice(1); } else if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  const dot = s.lastIndexOf('.');
  const comma = s.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = s.indexOf(',') === comma && !/^[1-9]\d{0,2},\d{3}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  else if (dot !== s.indexOf('.')) s = s.replace(/\./g, '');
  if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return undefined;
  const n = Number(s);
  return neg && n !== 0 ? -n : n;
}

/** 십진수 글자의 소수점을 옮긴다. 곱셈으로 하면 끝자리가 달라질 수 있다 */
export function shiftDecimal(s: string, by: number): string {
  if (/e/i.test(s)) return String(Number(s) * 10 ** by);
  const neg = s.startsWith('-');
  const [i, f = ''] = (neg ? s.slice(1) : s).split('.');
  const digits = i + f;
  const at = i.length + by;
  const out = at <= 0 ? `0.${'0'.repeat(-at)}${digits}` : at >= digits.length ? digits + '0'.repeat(at - digits.length) : `${digits.slice(0, at)}.${digits.slice(at)}`;
  return (neg ? '-' : '') + out;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
/** 순간을 그 시간대의 'YYYY-MM-DD HH:MM:SS'로 적는다 */
function inZone(ms: number, timezone = 'Asia/Seoul'): string {
  let f = formatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(timezone, f);
  }
  return f.format(new Date(ms)).replace(',', '');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const TIME = /^[T\s]*(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?\s*(AM|PM)?\s*(Z|UTC|[+-]\d{2}(?::?\d{2})?)?$/i;

/** 날짜 뒤에 적은 요일 */
const WEEKDAY = /^\s*[([]?\s*(?:[월화수목금토일](?:요일)?|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?)\s*[)\]]?(?![가-힣a-z])/i;

/** 숫자로 적은 시각이 시분초인지 시분인지 */
export type ClockForm = 'hms' | 'hm';
/** 시각만 적은 글자인지. 엑셀에서 앞의 0이 지워진 숫자(22005는 02:20:05)도 시각이다 */
const DIGITS = /^\d{1,6}(?:\.0+)?$/;
const HANGUL_TIME = /^(오전|오후)?\s*(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분)?\s*(?:(\d{1,2})\s*초)?$/;
/**
 * 날짜와 따로 적은 시각을 'HH:MM:SS'로 읽는다. 숫자는 지워진 앞의 0을 채우는데, 30분(0030)과 30초(000030)는 값 하나로 가릴 수 없어 form을 받는다.
 * form이 없으면 다섯 자리부터 시분초로 본다
 */
export function parseClock(v: SourceValue | undefined, form?: ClockForm): string | null | undefined {
  const s = toText(v);
  if (s == null || s === '-') return null;
  let [h, m, sec]: (number | undefined)[] = [];
  let half = '';
  const t = TIME.exec(s);
  const ko = HANGUL_TIME.exec(s);
  if (t) { [h, m, sec] = [+t[2], +t[3], +(t[4] ?? 0)]; half = (t[1] ?? t[5] ?? '').toUpperCase(); }
  else if (ko) { [h, m, sec] = [+ko[2], +(ko[3] ?? 0), +(ko[4] ?? 0)]; half = ko[1] ?? ''; }
  else if (/^0?\.\d+$/.test(s)) return serialToDateTime(Number(s)).slice(11);
  else if (DIGITS.test(s)) {
    const d = s.replace(/\.0+$/, '');
    const x = (form ?? (d.length > 4 ? 'hms' : 'hm')) === 'hms' ? d.padStart(6, '0') : `${d.padStart(4, '0')}00`;
    [h, m, sec] = [+x.slice(0, 2), +x.slice(2, 4), +x.slice(4, 6)];
  } else { const at = parseDateTime(v); return at ? at.slice(11) : undefined; }
  if (half === '오후' || half === 'PM') h = h! % 12 + 12; else if (half === '오전' || half === 'AM') h! %= 12;
  return h! > 23 || m! > 59 || sec! > 59 ? undefined : `${pad(h!)}:${pad(m!)}:${pad(sec!)}`;
}
/** 숫자로만 적은 시각이면 그 자릿수. 콜론이나 말로 적었으면 0 */
export const clockDigits = (v: SourceValue | undefined): number => { const s = toText(v); return s && DIGITS.test(s) ? s.replace(/\.0+$/, '').length : 0; };

function ymd(y: number, m: number, d: number): string | undefined {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** 98은 1998년, 26은 2026년 */
const century = (y: number): number => (y >= 70 ? 1900 : 2000) + y;

/** 12/01/2026, 26-12-01처럼 어느 것이 월인지 적히지 않은 날짜 */
const SHORT = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})(?!\d)/;
export const isShortDate = (v: SourceValue | undefined): boolean => typeof v === 'string' && SHORT.test(v.trim());
/** 값만 봐서는 알 수 없을 때 쓰는, 그 나라에서 흔한 순서 */
const usualOrder = (country: string, long: boolean): DateOrder => (country === 'US' ? 'mdy' : ['KR', 'CN', 'JP', 'TW'].includes(country) ? (long ? 'mdy' : 'ymd') : 'dmy');

export const ORDER_LABEL: Record<DateOrder, string> = { ymd: '연, 월, 일', mdy: '월, 일, 연도', dmy: '일, 월, 연도' };
/** 한 열의 날짜들을 함께 보고 순서를 정한다. 25일이 하나만 있어도 나머지 날짜의 순서까지 알 수 있다. sure가 아니면 어느 순서로도 읽히거나 순서가 섞여 있다 */
export function dateOrder(values: Iterable<SourceValue | undefined>, country: string): { order: DateOrder; sure: boolean } | null {
  const fits: Record<DateOrder, number> = { ymd: 0, mdy: 0, dmy: 0 };
  const years: Record<DateOrder, Set<number>> = { ymd: new Set(), mdy: new Set(), dmy: new Set() };
  let [n, long] = [0, 0];
  for (const v of values) {
    const m = typeof v === 'string' ? SHORT.exec(v.trim()) : null;
    if (!m) continue;
    const [a, b, c] = [+m[1], +m[2], +m[3]];
    const four = m[3].length === 4;
    n += 1;
    if (four) long += 1;
    const last = four ? c : century(c);
    for (const [k, y, mo, d] of [...(four ? [] : [['ymd', century(a), b, c]]), ['mdy', last, a, b], ['dmy', last, b, a]] as [DateOrder, number, number, number][]) if (ymd(y, mo, d)) { fits[k] += 1; years[k].add(y); }
  }
  if (!n) return null;
  const top = Math.max(...Object.values(fits));
  const most = (['ymd', 'mdy', 'dmy'] as const).filter((k) => fits[k] === top);
  // 26/12/01, 26/12/31을 일, 월, 연도로 읽으면 해가 2001년부터 2031년까지 흩어진다. 해가 덜 흩어지는 쪽이 맞다
  const few = Math.min(...most.map((k) => years[k].size));
  const best = most.filter((k) => years[k].size === few);
  const usual = usualOrder(country, long * 2 > n);
  return { order: best.includes(usual) ? usual : best[0], sure: best.length === 1 && top === n };
}

/** 엑셀 날짜 일련번호를 일시로 바꾼다 */
export function serialToDateTime(n: number, date1904 = false): string {
  // 엑셀은 없는 날짜인 1900-02-29를 60으로 센다
  const days = date1904 ? n + 1462 : n < 60 ? n + 1 : n;
  return new Date(Date.UTC(1899, 11, 30) + Math.round(days * 86400) * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/** 날짜나 일시를 'YYYY-MM-DD HH:MM:SS'로 읽는다. 시각이 없으면 00:00:00 */
export function parseDateTime(v: SourceValue | undefined, style: DateStyle = {}): string | null | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : inZone(v.getTime(), style.timezone);
  const s = toText(v);
  // SAP의 빈 날짜는 00000000, 끝없는 날짜는 99991231이다
  if (s == null || s === '-' || /^0+$/.test(s) || /^0000[-./]?00/.test(s) || /^9999[-./]?12/.test(s)) return null;
  let day: string | undefined;
  let rest = '';
  let m = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/.exec(s);
  if (m) { day = ymd(+m[1], +m[2], +m[3]); rest = m[4] ? `${m[4]}:${m[5]}:${m[6] ?? '00'}` : ''; }
  else if (/^\d{5}(\.\d+)?$/.test(s) && Number(s) >= 20000 && Number(s) < 80000) return serialToDateTime(Number(s));
  else if (/^\d{13}$/.test(s)) return inZone(Number(s), style.timezone);
  else if ((m = /^(\d{4})\s*[-./년年]\s*(\d{1,2})\s*[-./월月]\s*(\d{1,2})\s*[일日号.]?(.*)$/.exec(s))) { day = ymd(+m[1], +m[2], +m[3]); rest = m[4]; }
  else if ((m = /^(\d{1,2})([-./])(\d{1,2})\2(\d{4})(.*)$/.exec(s))) {
    const [a, b] = [+m[1], +m[3]];
    const monthFirst = style.order ? style.order === 'mdy' : m[2] !== '.' && (b > 12 || (a <= 12 && !!style.monthFirst));
    day = monthFirst ? ymd(+m[4], a, b) : ymd(+m[4], b, a);
    rest = m[5];
  } else if ((m = /^(\d{1,2})([-./])(\d{1,2})\2(\d{2})(?!\d)(.*)$/.exec(s))) {
    // 두 자리 연도. 순서를 정해 주지 않으면 우리나라처럼 연, 월, 일로 읽는다
    const [a, b, c] = [+m[1], +m[3], +m[4]];
    day = style.order === 'mdy' ? ymd(century(c), a, b) : style.order === 'dmy' ? ymd(century(c), b, a) : ymd(century(a), b, c);
    rest = m[5];
  } else if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4}|\d{2})(.*)$/.exec(s))) { day = ymd(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]); rest = m[4]; }
  if (!day) return undefined;
  rest = rest.replace(WEEKDAY, '');
  if (!rest.trim()) return `${day} 00:00:00`;
  const t = TIME.exec(rest);
  if (!t) return undefined;
  let h = +t[2];
  const half = (t[1] ?? t[5] ?? '').toUpperCase();
  if (half === '오후' || half === 'PM') h = h % 12 + 12;
  else if (half === '오전' || half === 'AM') h %= 12;
  if (h > 23 || +t[3] > 59 || +(t[4] ?? 0) > 59) return undefined;
  const local = `${day} ${pad(h)}:${t[3]}:${t[4] ?? '00'}`;
  if (!t[6]) return local;
  const z = /^([+-])(\d{2}):?(\d{2})?$/.exec(t[6]);
  const offset = z ? (z[1] === '-' ? -1 : 1) * (+z[2] * 60 + +(z[3] ?? 0)) : 0;
  return inZone(Date.parse(`${local.replace(' ', 'T')}Z`) - offset * 60_000, style.timezone);
}

export function parseDate(v: SourceValue | undefined, style: DateStyle = {}): string | null | undefined {
  const d = parseDateTime(v, style);
  return d ? d.slice(0, 10) : d;
}

/** 2026-12 · 202612 · 2026년 12월 · 날짜 */
export function parseMonth(v: SourceValue | undefined, style: DateStyle = {}): string | null | undefined {
  const s = toText(v);
  if (s == null) return null;
  const m = /^(\d{4})\s*[-./년年]?\s*(\d{1,2})\s*[월月]?$/.exec(s);
  if (m && (m[2].length === 2 || !/^\d+$/.test(s))) return +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${pad(+m[2])}` : undefined;
  const d = parseDateTime(v, style);
  return d ? d.slice(0, 7) : d;
}

/** SAP의 X, 우리말 예, Y, 1, 발행 같은 표시. 빈 글자는 아니오, 값이 없으면 null */
export function parseFlag(v: SourceValue | undefined): 0 | 1 | null | undefined {
  if (v == null) return null;
  const s = (toText(v) ?? '').toUpperCase();
  if (/^(X|Y|YES|T|TRUE|O|예|여|네|해당|있음|1|1\.0+)$/.test(s)) return 1;
  if (/^(|N|NO|F|FALSE|아니오|아니요|부|해당없음|없음|0|0\.0+|-)$/.test(s)) return 0;
  return undefined;
}

// 엑셀에는 소계와 합계 줄이 섞여 있다. 칸 전체가 그런 말일 때만 합계로 본다.
// '총계정원장 입력' 같은 권한 이름이나 '12월 식대 합계' 같은 적요는 자료다. 그런 칸은 행 전체를 보고 정한다(totals.ts).
const SUM = '(?:총\\s*)?합\\s*계|소\\s*계|총\\s*계|누\\s*계|合\\s*[计計]|小\\s*[计計]|[总総]\\s*[计計]|tổng\\s*cộng|(?:grand|sub)?[\\s-]*total';
/** 이름 뒤에 붙으면 사람 이름일 수도 있어(Nguyễn Văn Cộng) 칸 전체가 그 말일 때만 합계로 보는 말 */
const ALONE = '本\\s*[日月年期]\\s*(?:合\\s*计|累\\s*计|小\\s*计)|累\\s*计|tổng|cộng(?:\\s*phát\\s*sinh)?|(?:zwischen|gesamt)?summe|gesamt|jumlah';
/** '합계: 3건', '합계 (3건)', '합계금액'처럼 뒤에 붙는 말 */
const TAIL = '(?:\\s*금액)?\\s*[:(\\[]*\\s*(?:총?\\s*[\\d,]+\\s*(?:건|개|행|줄|매|명)?)?\\s*[)\\]]*\\s*[:.]?';
const WHOLE = new RegExp(`^[<(\\[*\\s-]*(?:${SUM}|${ALONE}|[일월년]?\\s*계)[>)\\]*\\s-]*${TAIL}$`, 'i');
/** '한빛정밀 소계', '12월 합계', '2026-12-01 소계'처럼 앞에 이름이나 날짜가 붙은 말 */
const NAMED = new RegExp(`[\\s\\d월일月日:_/)\\]-](?:${SUM})[>)\\]*\\s-]*${TAIL}$`, 'i');
/** '11월 01일 계', '2026-11-01 합계', '3건 합계', '당일 계'처럼 날짜나 건수 말고는 다른 말이 없는 것 */
const WHEN = '(?:(?:\\d{2,4}\\s*[-./년年]\\s*)?\\d{1,2}\\s*[-./월月]\\s*(?:\\d{1,2}\\s*[일日]?)?|\\d{1,2}\\s*일|[\\d,]+\\s*건|[당금]\\s*[일월]|전\\s*체)';
const DATED = new RegExp(`^[<(\\[*\\s-]*${WHEN}[>)\\]*\\s-]*(${SUM}|계)[>)\\]*\\s-]*${TAIL}$`, 'i');
/** 칸 전체가 합계라는 말인지 */
export const saysTotal = (v: unknown): boolean => typeof v === 'string' && !/total[\s-]*\d/i.test(v) && WHOLE.test(v.trim());
/** 앞에 거래처나 날짜가 붙은 소계까지 */
export const endsTotal = (v: unknown): boolean => typeof v === 'string' && !/total[\s-]*\d/i.test(v) && (WHOLE.test(v.trim()) || NAMED.test(v.trim()) || DATED.test(v.trim()));
/** 거래의 적요로는 쓰지 않는 말인지. '일계', '11월 01일 계'가 그렇다. '12월 합계'는 한 달 치를 모아 준 지급의 적요일 수 있고, 'Total'은 상호이기도 하다 */
export const onlyTotal = (v: unknown): boolean => { const s = typeof v === 'string' ? v.trim() : ''; return !!s && !/total/i.test(s) && (WHOLE.test(s) || DATED.exec(s)?.[1] === '계'); };

/**
 * 새것을 가려낼 때 견주는 값. 2026/12/10이나 2026-9-30은 0을 채워 '2026-12-10'으로 맞춘다. 그래야 9월 뒤에 10월이 온다.
 * 24.12.2026이나 26/12/01처럼 어느 것이 연도이고 월인지 모르는 날짜는 앞뒤를 견줄 수 없어 undefined다
 */
export function markOf(v: SourceValue | undefined): string | number | null | undefined {
  if (typeof v === 'number') return v;
  const s = toText(v);
  if (s == null) return null;
  if (SHORT.test(s)) return undefined;
  // 숫자로만 된 번호와 시차가 적힌 시각은 그대로 견준다. 시차를 옮기면 원천에 물어볼 때 앞뒤가 어긋난다. 시차는 '+00'처럼 두 자리로도 적는다
  if (v instanceof Date || /^\d+$/.test(s) || /\d(Z|UTC|[+-]\d{2}:?\d{2})$|:\d{2}([.,]\d+)?\s*[+-]\d{2}$/i.test(s)) return s;
  const at = parseDateTime(s);
  // 적힌 만큼만 남긴다. 초를 덧붙이면 같은 분에 더해진 거래를 원천이 앞의 것으로 본다
  return at ? at.slice(0, /\d:\d{2}:\d/.test(s) ? 19 : /\d:\d/.test(s) ? 16 : 10) : s;
}

const digits = (v: string | number): boolean => /^-?\d+(\.\d+)?$/.test(String(v));
const natural = new Intl.Collator('en', { numeric: true });
/** 번호나 날짜의 앞뒤. 글자와 숫자가 섞인 번호도 P9 다음은 P10이다 */
export const compareMarks = (a: string | number, b: string | number): number => (digits(a) && digits(b) ? Number(a) - Number(b) : natural.compare(String(a), String(b)));
