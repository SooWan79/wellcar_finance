// 위젯을 줄에 채워 넣는 폭. 한 줄은 12칸이고 좁게 4칸, 보통 8칸, 넓게 12칸이 기본이다.
import type { Widget } from '../../../core/api/contract.ts';

export const SIZES: { value: Widget['size']; label: string }[] = [{ value: 's', label: '좁게' }, { value: 'm', label: '보통' }, { value: 'l', label: '넓게' }];

/** 한 줄에 놓을 수 있는 묶음과 폭, 그리고 원래 폭에서 벗어난 만큼의 벌점. 빈칸은 남기지 않는다 */
const ROWS: Record<string, [number[], number]> = {
  l: [[12], 0], ms: [[8, 4], 0], sm: [[4, 8], 0], sss: [[4, 4, 4], 0],
  mm: [[6, 6], 1], ssss: [[3, 3, 3, 3], 1], mss: [[6, 3, 3], 1.5], sms: [[3, 6, 3], 1.5], ssm: [[3, 3, 6], 1.5], ss: [[6, 6], 2], m: [[12], 3], s: [[12], 6],
};
/** 순서는 그대로 두고, 벌점이 가장 적게 줄을 나눈다 */
export function spans(sizes: Widget['size'][]): number[] {
  const best: { cost: number; out: number[] }[] = [{ cost: 0, out: [] }];
  for (let end = 1; end <= sizes.length; end += 1) {
    for (let n = 1; n <= Math.min(4, end); n += 1) {
      const row = ROWS[sizes.slice(end - n, end).join('')];
      if (!row) continue;
      const cost = best[end - n].cost + row[1];
      if (!best[end] || cost < best[end].cost) best[end] = { cost, out: [...best[end - n].out, ...row[0]] };
    }
  }
  return best[sizes.length].out;
}
