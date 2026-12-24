// 한국 시각. 가상 자료 서버는 자료를 만든 날에 시계를 맞춰 둔다(자료가 하루 지나도 비어 보이지 않게).
import { nowKst } from '../core/time.ts';

export interface Clock { now(): string; today(): string }

export function makeClock(frozenDay?: string | null): Clock {
  const now = () => { const n = nowKst(); return frozenDay ? `${frozenDay}${n.slice(10)}` : n; };
  return { now, today: () => now().slice(0, 10) };
}
