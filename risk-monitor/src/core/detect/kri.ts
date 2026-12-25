// 지표 값을 글자로. 서버가 만드는 문장과 화면이 같은 규칙을 쓴다.
import type { IndicatorMeta } from '../types.ts';
import { dec, show } from '../format.ts';

/** 자본이 0 이하인 법인의 부채비율. 나눌 수 없어 999로 저장한다 */
export const isWiped = (id: string, v: number | null | undefined): boolean => id === 'TRY-06' && v != null && v >= 999;
export function kriText(m: Pick<IndicatorMeta, 'id' | 'format' | 'unit'>, v: number | null | undefined): string {
  if (v == null) return '-';
  if (isWiped(m.id, v)) return '자본잠식';
  if (m.format === 'days') return `${dec(v)}일`;
  return m.format === 'pct' || m.format === 'hours' ? show(v, m.format) : `${dec(v, 2)}${m.unit}`;
}
