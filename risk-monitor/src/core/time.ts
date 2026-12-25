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
/** 가상 자료가 '오늘'로 삼을 날. 자료에는 그날 아침에 받고, 점검하고, 보고서를 쓴 기록까지 들어 있다. 아홉 시 전에 만들면 그 기록이 앞날의 것이 되므로 어제를 오늘로 본다 */
export const demoToday = (d: Date = new Date()): string => todayKst(new Date(d.getTime() - 9 * 3_600_000));
/** 가상 자료의 지금. 날짜는 자료를 만든 날에 멈춰 있고 시각만 흐른다. 자정을 넘기면 0시로 되돌아가지 않고 그날의 끝에 머문다. 나중에 한 일이 먼저 한 일보다 앞서 보이지 않게 하기 위해서다 */
export function demoNow(day: string, d: Date = new Date()): string {
  const n = nowKst(d);
  return n.slice(0, 10) > day ? `${day} 23:59:59` : `${day}${n.slice(10)}`;
}

export function addDays(s: string, n: number): string {
  const d = utc(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export const diffDays = (a: string, b: string): number => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
/** 0 일요일 ~ 6 토요일 */
export const weekday = (s: string): number => utc(s).getUTCDay();
export const isWeekend = (s: string): boolean => { const w = weekday(s); return w === 0 || w === 6; };
/** 몇 시인지 아는 일시인지. 원천에 날짜만 있으면 0시 0분 0초로 담으므로 그 정각은 시각을 모르는 것으로 본다. 지표의 SQL은 같은 뜻을 substr(열, 12) > '00:00:00'으로 적는다 */
export const hasTime = (s: string): boolean => s.slice(11) > '00:00:00';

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
