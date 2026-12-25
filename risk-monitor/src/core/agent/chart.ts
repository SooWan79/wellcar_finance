// 모델이나 사람이 고른 차트가 자료와 맞는지 확인한다. 심층 분석과 대시보드가 함께 쓴다.
import type { SqlResult } from '../api/contract.ts';
import type { ChartSpec, ChartType } from '../types.ts';
import type { JsonSchema } from '../llm/types.ts';
import { isNumeric } from '../ask/present.ts';

export const CHART_TYPES: ChartType[] = ['number', 'bar', 'hbar', 'line', 'heat', 'scatter', 'table'];

export const CHART_SCHEMA: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['type', 'x', 'y', 'series'],
  properties: {
    type: { type: 'string', enum: CHART_TYPES, description: '한 값은 number, 항목 비교는 bar(이름이 길거나 여섯 개가 넘으면 hbar), 흐름은 line, 두 기준의 교차는 heat, 두 숫자의 관계는 scatter, 낱개 목록은 table' },
    x: { type: ['string', 'null'], description: '가로축 열 이름. number와 table은 null' },
    y: { type: 'array', items: { type: 'string' }, description: '값으로 그릴 열 이름. 단위가 같은 열만 함께 넣는다. table은 빈 배열' },
    series: { type: ['string', 'null'], description: '여러 줄로 나눌 분류 열. heat은 세로축 열' },
  },
};

/** 맞으면 화면에 쓸 모양을, 아니면 고칠 점을 돌려준다 */
export function fitChart(c: { type: string; x?: string | null; y?: string[] | null; series?: string | null; title?: string }, d: SqlResult): { chart: ChartSpec } | { bad: string } {
  const type = c.type as ChartType;
  if (type === 'table') return { chart: { type } };
  const col = (n: string) => d.columns.find((x) => x.name === n);
  const y = c.y ?? [];
  if (!y.length) return { bad: '값으로 그릴 열(y)을 골라 주세요.' };
  for (const n of [...y, c.x, c.series]) if (n && !col(n)) return { bad: `결과에 ${n} 열이 없습니다. 있는 열은 ${d.columns.map((x) => x.name).join(', ')}입니다.` };
  if (type !== 'number' && !c.x) return { bad: '가로축 열(x)을 골라 주세요.' };
  if (type === 'heat' && !c.series) return { bad: '교차표에는 세로축 열(series)이 필요합니다.' };
  const words = y.filter((n) => !isNumeric(col(n)!.format));
  if (words.length && d.result.rows.length) return { bad: `${words.join(', ')} 열은 숫자가 아니라 값으로 그릴 수 없습니다.` };
  if (type === 'scatter' && !isNumeric(col(c.x!)!.format)) return { bad: '점 그림의 가로축은 숫자 열이어야 합니다.' };
  const f = col(y[0])!.format;
  if (type !== 'number' && y.some((n) => col(n)!.format !== f)) return { bad: '단위가 다른 값을 한 눈금에 그릴 수 없습니다. 차트를 나누거나 표로 바꿔 주세요.' };
  if ((type === 'bar' || type === 'hbar') && d.result.rows.length > 60) return { bad: `막대가 ${d.result.rows.length}개라 읽을 수 없습니다. 앞의 몇 개만 남기거나 묶어 주세요.` };
  return { chart: { type, y, format: f, ...(c.x ? { x: c.x } : {}), ...(c.series ? { series: c.series } : {}) } };
}
