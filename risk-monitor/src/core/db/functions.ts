// SQL에서 함께 쓰는 함수. 서버와 브라우저가 같은 함수를 등록한다.
import type { SqlValue } from './types.ts';

type Fn = (...args: SqlValue[]) => SqlValue;

const num = (v: SqlValue): number => (typeof v === 'number' ? v : Number(v));

/** 상호를 비교할 때 뗄 법인격 표기와 기호 */
export function normalizeName(v: SqlValue): string {
  return String(v ?? '')
    .toLowerCase()
    .replace(/주식회사|유한회사|\(주\)|㈜|\(유\)|co\.?,?\s*ltd\.?|corporation|corp\.?|inc\.?|gmbh|llc|limited|ltd\.?|company|\bco\b\.?|jsc|pt\.?\s/g, '')
    .replace(/[^0-9a-z가-힣]/g, '');
}

/** 개인정보 가리기. 앞뒤 세 글자만 남기고, 짧은 값은 모두 가린다 */
export function maskPii(v: SqlValue): SqlValue {
  if (v == null) return null;
  const s = String(v);
  let n = 0;
  const total = (s.match(/[\p{L}\p{N}]/gu) ?? []).length;
  return s.replace(/[\p{L}\p{N}]/gu, (c) => { n += 1; return total > 6 && (n <= 3 || n > total - 3) ? c : '*'; });
}

export const SQL_FUNCTIONS: Record<string, Fn> = {
  /** 거듭제곱·로그. SQLite 빌드마다 수학 함수 유무가 달라 직접 넣는다 */
  ln_: (x) => (x == null || num(x) <= 0 ? null : Math.log(num(x))),
  sqrt_: (x) => (x == null || num(x) < 0 ? null : Math.sqrt(num(x))),
  /** 두 날짜의 차이(일). days_between('2026-01-01','2026-01-03') = 2 */
  days_between: (a, b) => {
    if (a == null || b == null) return null;
    const p = (s: SqlValue) => Date.UTC(+String(s).slice(0, 4), +String(s).slice(5, 7) - 1, +String(s).slice(8, 10));
    const d = (p(b) - p(a)) / 86400000;
    return Number.isFinite(d) ? d : null;
  },
  norm_name: (v) => normalizeName(v),
  /** 숫자만 남긴다. 계좌번호나 사업자번호 비교용 */
  digits: (v) => (v == null ? null : String(v).replace(/\D/g, '')),
  mask_pii: (v) => maskPii(v),
};

export function registerFunctions(add: (name: string, fn: Fn) => void): void {
  for (const [name, fn] of Object.entries(SQL_FUNCTIONS)) add(name, fn);
}
