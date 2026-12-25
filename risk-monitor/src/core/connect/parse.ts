// 원천마다 다르게 적힌 숫자·날짜를 표준 값으로 읽는다.
// 돌려주는 값: 읽은 값, 빈 칸이면 null, 읽을 수 없으면 undefined
import type { SourceValue } from './types.ts';

export interface DateStyle {
  /** 03/04/2026을 3월 4일로 읽는다(미국식). 아니면 4월 3일 */
  monthFirst?: boolean;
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

/**
 * 1,234.5 · 1.234,56 · 1234.50- · (1,234) · ₩1,234 · 1,234원 · 12.5%
 * 점 하나는 늘 소수점으로 본다. DB가 1.500을 돌려줄 때 1500으로 읽지 않기 위해서다
 */
export function parseNumber(v: SourceValue | undefined): number | null | undefined {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  let s = toText(v);
  if (s == null || s === '-') return null;
  s = s.replace(/[\s₩￦$€¥£₫]/g, '').replace(/^(?:KRW|USD|EUR|VND|CNY|JPY|IDR|INR)|(?:KRW|USD|EUR|VND|CNY|JPY|IDR|INR)$/i, '').replace(/원$|%$/, '');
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

function ymd(y: number, m: number, d: number): string | undefined {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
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
  else if ((m = /^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[일.]?(.*)$/.exec(s))) { day = ymd(+m[1], +m[2], +m[3]); rest = m[4]; }
  else if ((m = /^(\d{1,2})([-./])(\d{1,2})\2(\d{4})(.*)$/.exec(s))) {
    const [a, b] = [+m[1], +m[3]];
    const monthFirst = m[2] !== '.' && (b > 12 || (a <= 12 && !!style.monthFirst));
    day = monthFirst ? ymd(+m[4], a, b) : ymd(+m[4], b, a);
    rest = m[5];
  } else if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4}|\d{2})(.*)$/.exec(s))) { day = ymd(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]); rest = m[4]; }
  else if ((m = /^(\d{2})[-./](\d{2})[-./](\d{2})$/.exec(s))) day = ymd(2000 + +m[1], +m[2], +m[3]);
  if (!day) return undefined;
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
  const m = /^(\d{4})\s*[-./년]?\s*(\d{1,2})\s*월?$/.exec(s);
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

/** 엑셀에는 소계와 합계 줄이 섞여 있다. 번호 자리에 '합계'라고 적혔거나, 번호나 날짜가 비었는데 그런 말이 적힌 줄은 자료가 아니다 */
const TOTAL = /^[일월년]?계$|^(총?합계|소계|총계|누계)|(합계|소계|총계|누계)$/;
/** 'TOTAL-01'처럼 숫자가 붙은 것은 합계가 아니라 그렇게 지은 번호다 */
export const saysTotal = (v: unknown): boolean => typeof v === 'string' && (TOTAL.test(v.replace(/[^가-힣a-z]/gi, '')) || /^\D*total\W*$/i.test(v));
