// 법인카드 화면이 함께 쓰는 말과 조건
import type { CardTxn } from '../../../core/api/contract.ts';
import { dateKo } from '../../../core/format.ts';
import { hasTime, weekday } from '../../../core/time.ts';
import { patchQuery } from '../../lib/router.ts';

export const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
/** 이름을 보이지 않고 묶은 업종. 서버(services/cards.ts)의 OTHER와 같다 */
export const OTHER = '그 밖의 업종';

/** '2026-12' → '12월'. 올해가 아니면 연도를 붙인다 */
export const monthName = (m: string, today: string): string => (m.slice(0, 4) === today.slice(0, 4) ? `${+m.slice(5)}월` : `${m.slice(0, 4)}년 ${+m.slice(5)}월`);
/** '12월 17일 (목)' */
export const dayText = (at: string, today: string): string => `${dateKo(at, today)} (${DAYS[(weekday(at) + 6) % 7]})`;
/** '14:05'. 날짜만 있는 자료면 비운다 */
export const clock = (at: string): string => (hasTime(at) ? at.slice(11, 16) : '');
export const receiptText = (t: Pick<CardTxn, 'receipt_attached'>): string => (t.receipt_attached == null ? '알 수 없음' : t.receipt_attached ? '있음' : '없음');
export const who = (t: { emp_name: string; position: string }): string => [t.emp_name, t.position].filter(Boolean).join(' ');
export const team = (t: { short_name: string; dept_name: string }): string => [t.short_name, t.dept_name].filter(Boolean).join(' ');

let regions: Intl.DisplayNames | null = null;
/** 'VN' → '베트남' */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try { regions ??= new Intl.DisplayNames(['ko'], { type: 'region' }); return regions.of(code) ?? code; } catch { return code; }
}
export const place = (t: Pick<CardTxn, 'city' | 'country'>): string => [t.country && t.country !== 'KR' ? countryName(t.country) : '', t.city].filter(Boolean).join(' ');
/** 정산하지 않은 건은 용도 칸에 '미정산'이 들어온다. 용도를 적지 않은 것으로 본다 */
export const purposeOf = (t: Pick<CardTxn, 'purpose'>): string | null => (!t.purpose || t.purpose === '미정산' ? null : t.purpose);

export type Narrow = Partial<Record<'flag' | 'category' | 'emp' | 'merchant' | 'weekday' | 'hour' | 'q', string | number | null>>;
/** 목록의 조건을 바꾸고 첫 쪽으로 돌아간다 */
export const narrow = (p: Narrow): void => patchQuery({ ...p, page: null });
/** 조건을 고른 뒤 목록이 화면 밖에 있으면 보이는 곳까지 옮긴다 */
export function showList(): void {
  requestAnimationFrame(() => {
    const el = document.getElementById('cd-list');
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 60 || r.top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}
export const openPerson = (entity: string, emp: string): void => patchQuery({ person: `${entity}|${emp}` });
