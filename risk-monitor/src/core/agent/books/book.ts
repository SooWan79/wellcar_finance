import type { Draft, Inquiry } from '../inquiry.ts';
import type { ProcessCode } from '../../types.ts';

export interface Book {
  id: string;
  title: string;
  /** 무엇을 알 수 있는지 한 문장 */
  desc: string;
  /** 고르면 목표 칸에 채워지는 글 */
  goal: string;
  /** 다 읽기까지 걸리는 시간(분) */
  minutes: number;
  /** 목표에 기간이 없을 때 보는 날수 */
  days: number;
  /** 이 표에 자료가 없는 법인은 볼 것이 없다 */
  needs: string;
  plan: string[];
  run(q: Inquiry, fields: ProcessCode[]): Promise<Draft>;
}
