// 질문을 풀어 낸 결과. 이어 묻기와 고쳐 묻기는 글자가 아니라 이 모양을 고친다. 대화 기록에도 함께 저장한다.
import type { DimKey } from './semantic.ts';
import type { Period } from './period.ts';
import type { Range } from './numbers.ts';

export interface CondUse { key: string; n?: number }
export interface ValueUse { dim: DimKey; value: string | number; /** 문장에 쓸 말 */ say: string }
export interface NameUse { dim: 'vendor' | 'customer' | 'emp' | 'merchant' | 'item' | 'dept' | 'project' | 'site' | 'warehouse' | 'indicator' | 'account'; names: string[]; /** 물은 말 그대로 */ say: string }
export interface Limit extends Range { /** 무엇을 견주는지. row 건별 금액, value 측정값의 건별 값, group 묶은 값, count 묶음의 건수 */ on: 'row' | 'value' | 'group' | 'count'; kind: 'krw' | 'pct' | 'hours' | 'int' | 'num' }

export interface Plan {
  kind: 'agg' | 'list';
  /** 뜻 사전의 표 이름이나 'rule:지표번호' */
  base: string;
  measures: string[];
  dims: DimKey[];
  /** 비우면 기간을 말하지 않은 것 */
  period: Period | null;
  /** 말하지 않아 정한 기간인지 */
  assumed?: boolean;
  /** 기간을 거래한 날이 아니라 만기나 기한으로 재는지(다음 주에 지급할 송장, 올해 끝나는 계약) */
  due?: 'next' | 'past';
  /** 비워 두면 볼 수 있는 모든 법인 */
  entities: string[];
  etype?: 'HQ' | 'DOMESTIC' | 'OVERSEAS' | 'KR';
  conds: CondUse[];
  values: ValueUse[];
  names: NameUse[];
  limits: Limit[];
  top?: number;
  /** '가장 최근 지급'처럼 맨 끝의 한 건을 물었다. 그 건을 답에서 먼저 말한다 */
  newest?: true;
  sort?: 'desc' | 'asc' | 'recent' | 'oldest' | 'delta_up' | 'delta_down';
  /** true면 조건이 있을 때 전체 가운데 그 조건의 몫을, 'each'면 묶음마다의 몫을 본다 */
  share?: boolean | 'each';
  compare?: 'prev' | 'yoy';
  rule?: { id: string; params: Record<string, number> };
  /** 값보다 먼저 알려야 할 말(견줄 자료가 모자란 때처럼 그냥 읽으면 잘못 알게 되는 것) */
  lead?: string;
  /** 결과를 읽을 때 알아 둘 말 */
  notes: string[];
}

export const emptyPlan = (): Plan => ({ kind: 'agg', base: '', measures: [], dims: [], period: null, entities: [], conds: [], values: [], names: [], limits: [], notes: [] });
export const TIME: DimKey[] = ['year', 'quarter', 'month', 'week', 'day'];
export const isTime = (d: DimKey): boolean => TIME.includes(d);
