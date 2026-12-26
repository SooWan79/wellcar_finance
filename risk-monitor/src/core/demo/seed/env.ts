// 가상 자료를 다 만든 뒤 시스템 DB를 채울 때 함께 쓰는 것
import type { Db } from '../../db/types.ts';
import { addDays, isWeekend } from '../../time.ts';

export interface SeedEnv {
  mart: Db;
  sys: Db;
  /** 자료를 만든 날 */
  today: string;
  now(): string;
  newId(prefix: string): string;
  seal(plain: string): string;
}

/** 본사의 근무일. 쉬는 날에 한 일을 위험 신호로 보는 제품이라, 가상 자료에서 사람이 한 일은 모두 근무일에 적는다 */
export function workdays(mart: Db): { off: (day: string) => boolean; before: (day: string, n?: number) => string } {
  const holidays = new Set(mart.all<{ d: string }>("SELECT holiday_date AS d FROM holidays WHERE country = 'KR'").map((r) => r.d));
  const off = (day: string): boolean => isWeekend(day) || holidays.has(day);
  /** n근무일 앞. 쉬는 날이면 그 앞 근무일부터 센다. 근무일로 세야 며칠 사이의 일이 한날로 모여 앞뒤가 뒤집히지 않는다 */
  const before = (day: string, n = 0): string => {
    if (off(day)) return before(addDays(day, -1), n);
    return n ? before(addDays(day, -1), n - 1) : day;
  };
  return { off, before };
}
