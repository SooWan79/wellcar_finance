// 날짜는 'YYYY-MM-DD', 일시는 'YYYY-MM-DD HH:MM:SS' 글자로 다룬다. 시간대 계산은 여기서만 한다.

const pad = (n: number): string => String(n).padStart(2, '0');
const utc = (s: string): Date => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)));
const iso = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** 한국 시각의 지금 */
export function nowKst(d: Date = new Date()): string {
  const k = new Date(d.getTime() + 9 * 3600_000);
  return `${iso(k)} ${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}:${pad(k.getUTCSeconds())}`;
}
export const todayKst = (d: Date = new Date()): string => nowKst(d).slice(0, 10);

export function addDays(s: string, n: number): string {
  const d = utc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export const diffDays = (a: string, b: string): number => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
/** 0 일요일 ~ 6 토요일 */
export const weekday = (s: string): number => utc(s).getUTCDay();
export const isWeekend = (s: string): boolean => { const w = weekday(s); return w === 0 || w === 6; };

export const monthOf = (s: string): string => s.slice(0, 7);
export function addMonths(m: string, n: number): string {
  const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
export const monthStart = (m: string): string => `${m.slice(0, 7)}-01`;
export const monthEnd = (m: string): string => addDays(monthStart(addMonths(m, 1)), -1);
export const daysInMonth = (m: string): number => +monthEnd(m).slice(8, 10);
/** from부터 to까지 월 목록(양 끝 포함) */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1)) out.push(m);
  return out;
}
/** 그 날짜가 든 주의 월요일 */
export const weekStart = (s: string): string => addDays(s, -((weekday(s) + 6) % 7));
export const quarterOf = (m: string): string => `${m.slice(0, 4)}-Q${Math.ceil(+m.slice(5, 7) / 3)}`;

/** 화면이 멈추지 않게 잠깐 양보한다(긴 계산 사이사이에 부른다) */
export const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });
