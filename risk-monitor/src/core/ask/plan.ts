// 질문을 풀어 낸 결과. 이어 묻기와 고쳐 묻기는 글자가 아니라 이 모양을 고친다. 대화 기록에도 함께 저장한다.
import type { DimKey } from './semantic.ts';
import { earlier } from './period.ts';
import type { Period } from './period.ts';
import type { Range } from './numbers.ts';

export interface CondUse { key: string; n?: number; /** '이상'이라고 하면 그 날수도 넣는다 */ ge?: true; /** 시작과 끝 시각. 끝은 넣지 않는다 */ h?: [number, number]; /** 대상이 생긴 때. 처음을 말하지 않았으면 from이 비어 있다 */ span?: Period; /** '심야 빼고'처럼 이 조건에 드는 것을 뺀다 */ not?: true; /** 물은 말 그대로. 이 조건을 걸 수 없다고 알릴 때 쓴다 */ say?: string }
export interface ValueUse { dim: DimKey; value: string | number; /** 문장에 쓸 말 */ say: string; /** 이 값을 뺀 나머지를 본다 */ not?: true }
export interface NameUse { dim: 'vendor' | 'customer' | 'emp' | 'merchant' | 'item' | 'dept' | 'project' | 'site' | 'warehouse' | 'indicator' | 'account' | 'city'; names: string[]; /** 물은 말 그대로 */ say: string; /** 이 이름을 뺀 나머지를 본다 */ not?: true }
export interface Limit extends Range { /** 무엇을 견주는지. row 건별 금액, value 측정값의 건별 값, group 묶은 값, count 묶음의 건수 */ on: 'row' | 'value' | 'group' | 'count'; kind: 'krw' | 'pct' | 'hours' | 'int' | 'num' }

export type PerUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';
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
  /** 기간을 자료의 기본 날짜가 아닌 다른 날로 재는지. found 알림을 찾은 날, closed 알림을 끝낸 날, entered 전표를 입력한 날 */
  by?: 'found' | 'closed' | 'entered' | 'signed';
  /** 비워 두면 볼 수 있는 모든 법인 */
  entities: string[];
  /** '전자 빼고'처럼 뺄 법인 */
  without?: string[];
  etype?: 'HQ' | 'DOMESTIC' | 'OVERSEAS' | 'KR';
  conds: CondUse[];
  values: ValueUse[];
  names: NameUse[];
  limits: Limit[];
  top?: number;
  /** '상위 10%'. 몇 곳인지는 조회할 때 세어 정한다 */
  topPct?: number;
  /** '가장 최근 지급'처럼 맨 끝의 한 건을 물었다. 그 건을 답에서 먼저 말한다 */
  newest?: true;
  /** '가장 큰 지급 누가 했어'처럼 큰 한 건을 한 사람을 물었다. 그 건에 적힌 사람을 답에서 말한다 */
  who?: true;
  sort?: 'desc' | 'asc' | 'recent' | 'oldest' | 'delta_up' | 'delta_down';
  /** '증가율이 가장 높은'처럼 늘고 준 금액이 아니라 비율로 줄을 세운다 */
  rate?: true;
  /** '몇 배'를 물었다. 견준 답에 배수를 함께 적는다 */
  times?: true;
  /** true면 조건이 있을 때 전체 가운데 그 조건의 몫을, 'each'면 묶음마다의 몫을 본다 */
  share?: boolean | 'each';
  /** 앞 기간, 작년 같은 기간과 견주거나 '3월과 5월'처럼 말한 두 기간끼리(with) 견준다 */
  compare?: 'prev' | 'yoy' | 'with';
  /** 말한 두 기간 가운데 앞선 것. 뒤의 것은 period에 둔다 */
  against?: Period;
  /** '전자보다 매출이 큰 법인'처럼 견주어 고른다. dim이 있으면 그 하나의 값이, avg면 묶음마다의 값을 평균 낸 것이 기준이고, 둘 다 없으면 첫째 측정값을 둘째와 견준다 */
  than?: { dim?: DimKey; value?: string; avg?: true };
  /** '매출과 매입의 차이'처럼 두 측정값의 차이를 함께 본다 */
  gap?: true;
  /** '월평균'처럼 기간으로 나눈 평균. 온전히 끝난 단위만 세므로 실제로 본 기간이 물은 기간보다 짧을 수 있다 */
  per?: { unit: PerUnit; n: number; period: Period };
  /** '한 달에 200만 원 넘게 쓴 직원'처럼 때마다 모은 값에 기준을 건다. dims의 첫 칸이 이 단위다 */
  lap?: PerUnit;
  rule?: { id: string; params: Record<string, number> };
  /** 값보다 먼저 알려야 할 말(견줄 자료가 모자란 때처럼 그냥 읽으면 잘못 알게 되는 것) */
  lead?: string;
  /** 결과를 읽을 때 알아 둘 말 */
  notes: string[];
}

export const emptyPlan = (): Plan => ({ kind: 'agg', base: '', measures: [], dims: [], period: null, entities: [], conds: [], values: [], names: [], limits: [], notes: [] });
/** 계산과 답에 쓸 기간. 물은 기간은 이어 묻기에 쓰려고 그대로 남겨 둔다 */
export const seen = (p: Plan): Plan => (p.per ? { ...p, period: p.per.period } : p);
/** 견줄 기간 */
export const rivalOf = (p: Plan): Period => (p.compare === 'with' ? (p.against as Period) : earlier(p.period as Period, p.compare as 'prev' | 'yoy'));
export const TIME: DimKey[] = ['year', 'quarter', 'month', 'week', 'day'];
export const isTime = (d: DimKey): boolean => TIME.includes(d);
