// 숫자·날짜·우리말 표기. 서버가 만드는 문장과 화면이 같은 규칙을 쓴다.
import { hasTime } from './time.ts';
import type { ValueFormat } from './types.ts';

const nf = new Intl.NumberFormat('ko-KR');
// + 0은 '-0'을 '0'으로 적기 위해서다
export const int = (n: number): string => nf.format(Math.round(n) + 0);

/** 3억 8,200만 원, 214만 원, 5만 원, 63,000원. 10만 원부터 만 단위로 반올림한다 */
export function won(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '-';
  const v = Math.abs(Math.round(n));
  const sign = n < 0 && v ? '-' : '';
  if (v < 10_0000 && (!v || v % 1_0000)) return `${sign}${int(v)}원`;
  // 보여 줄 가장 작은 단위로 먼저 반올림한다. 단위를 먼저 고르면 '1조 10,000억 원'이 나온다
  const man = Math.round(v / 1_0000);
  const pair = (x: number, big: string, small: string): string => `${sign}${int(Math.floor(x / 1_0000))}${big}${x % 1_0000 ? ` ${int(x % 1_0000)}${small}` : ''} 원`;
  if (man >= 1_0000_0000) return pair(Math.round(v / 1_0000_0000), '조', '억');
  return man >= 1_0000 ? pair(man, '억', '만') : `${sign}${int(man)}만 원`;
}

/** 차트 축과 좁은 칸: 3.8억, 214만 */
export function wonShort(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '-';
  const v = Math.abs(n);
  const one = (x: number) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);
  const [x, unit] = Math.round(v / 1_0000) < 1_0000 ? (v >= 1_0000 ? [Math.round(v / 1_0000), '만'] : [Math.round(v), ''])
    : one(v / 1_0000_0000) < 1_0000 ? [one(v / 1_0000_0000), '억'] : [one(v / 1_0000_0000_0000), '조'];
  return `${n < 0 && x ? '-' : ''}${x >= 100 ? int(x) : x}${unit}`;
}

export const dec = (n: number, d = 1): string => {
  const p = 10 ** d;
  return nf.format(Math.round(n * p) / p + 0);
};
export const pct = (n: number | null | undefined, d = 1): string => (n == null || !Number.isFinite(n) ? '-' : `${dec(n, d)}%`);

/** '2026-12-22' → '12월 22일'. 올해가 아니면 연도를 붙인다 */
export function dateKo(s: string | null | undefined, today?: string): string {
  if (!s || s.length < 10) return s || '-';
  const [y, m, d] = [s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10)];
  return today && y === today.slice(0, 4) ? `${m}월 ${d}일` : `${y}년 ${m}월 ${d}일`;
}
/** '2026-12-22 23:41:05' → '12월 22일 23:41'. 예약한 때처럼 시각을 늘 아는 일시에 쓴다 */
export const whenKo = (s: string, today?: string): string => `${dateKo(s, today)} ${s.slice(11, 16)}`;
/** 원장에서 온 일시. 시각을 모르면 날짜만 적는다 */
export function dateTimeKo(s: string | null | undefined, today?: string): string {
  if (!s) return '-';
  return hasTime(s) ? whenKo(s, today) : dateKo(s, today);
}
/** 앞선 일에서 며칠 뒤인지. '3일 뒤인', 그날이면 '같은 날인' */
export const laterKo = (days: number): string => (days === 0 ? '같은 날인' : `${days}일 뒤인`);
export const monthKo = (s: string): string => `${s.slice(0, 4)}년 ${+s.slice(5, 7)}월`;

/** 이름만으로는 원인지 날인지 알 수 없어 그냥 수로 둔 열은 차트에 적힌 단위를 따른다 */
export const unitOf = (own: ValueFormat, chart?: ValueFormat): ValueFormat => (own === 'int' || own === 'num' ? chart ?? own : own);

/** 값 하나를 형식에 맞춰 글자로 바꾼다(표 칸, 사실 목록) */
export function show(v: unknown, f: ValueFormat | undefined): string {
  if (v == null || v === '') return '-';
  if (typeof v === 'string' && f !== 'date' && f !== 'datetime' && f !== 'month' && !(f && f !== 'text' && v.trim() !== '' && Number.isFinite(Number(v)))) return v;
  switch (f) {
    case 'krw': return `${int(Number(v))}원`;
    case 'int': return int(Number(v));
    case 'num': return dec(Number(v), 2);
    case 'pct': return pct(Number(v));
    case 'days': return `${dec(Number(v), 0)}일`;
    case 'hours': return `${dec(Number(v), 1)}시간`;
    case 'date': return String(v).slice(0, 10);
    case 'datetime': return String(v).slice(0, hasTime(String(v)) ? 16 : 10);
    case 'month': return String(v).slice(0, 7);
    case 'flag': return Number(v) ? '예' : '아니요';
    default: return typeof v === 'number' ? (Number.isInteger(v) ? int(v) : dec(v, 2)) : String(v);
  }
}

/** 받침에 맞는 조사를 붙인다. josa('법인', '이', '가') = '법인이'. 로마자는 우리말로 읽을 때의 소리를 어림한다 */
export function josa(word: string, withFinal: string, without: string): string {
  const w = word.replace(/[)\]"'’”.,\s]+$/g, '');
  const ch = w.charCodeAt(w.length - 1);
  let final = false;
  let rieul = false;
  if (ch >= 0xac00 && ch <= 0xd7a3) { final = (ch - 0xac00) % 28 !== 0; rieul = (ch - 0xac00) % 28 === 8; }
  else if (/[0-9]$/.test(w)) { final = /[013678]$/.test(w); rieul = /[178]$/.test(w); }
  else {
    const token = (w.split(/[\s.,]+/).pop() ?? '').normalize('NFD');
    const bare = token.replace(/[\u0300-\u036f]/g, '');
    // 약자는 글자 이름으로 읽는다(HR은 '에이치알'). 베트남 이름은 c, t, p로 끝나도 받침이 된다
    if (/^[A-Z]+$/.test(bare)) { final = /[LMNR]$/.test(bare); rieul = /[LR]$/.test(bare); }
    else { final = /(ng|[lmn])$/i.test(bare) || (bare !== token && /(ch|[ctp])$/i.test(bare)); rieul = /l$/i.test(bare); }
  }
  // '으로/로'는 ㄹ받침이면 '로'
  if (withFinal === '으로' && rieul) return word + without;
  return word + (final ? withFinal : without);
}

/** 계좌번호 가리기: 110-***-***123 */
export function maskAccount(v: string | null | undefined): string {
  if (!v) return '-';
  const digits = v.replace(/\D/g, '').length;
  let seen = 0;
  return v.replace(/\d/g, (c) => { seen += 1; return seen <= 3 || seen > digits - 3 ? c : '*'; });
}
