// AI 탐지기 한 개를 쓰는 약속. 정의는 catalog.ts, 구현은 ai/*.ts
import type { Db } from '../../db/types.ts';
import type { Entity, Fact, Factor, Severity } from '../../types.ts';
import type { ParamValues } from '../rules/types.ts';

export interface AiContext {
  db: Db;
  today: string;
  /** 이 탐지기를 켜 둔 운영 법인 */
  entities: Entity[];
  /** 법인별 기준값(cut 포함) */
  params(entityCode: string): ParamValues;
  /** 이 날짜부터의 건만 알림이 된다. 학습에는 그 앞 자료까지 모두 쓴다 */
  alertFrom: string;
}

export interface AiFinding {
  entity_code: string;
  ref_type: string;
  ref_id: string;
  event_date: string;
  /** 0~100. 엔진이 법인별 cut과 견준다. cut 아래여도 40점 이상이면 넘겨 준다(오탐 학습과 성능 화면에 쓴다) */
  score: number;
  title: string;
  summary: string;
  party?: string | null;
  amount?: number | null;
  facts: Fact[];
  /** 이상하다고 본 이유. 큰 것부터 2~5개, weight 합은 1 */
  factors: Factor[];
  /** 오탐으로 닫으면 같은 pattern의 점수를 낮춘다. 예: 'vendor:V1003|amount' */
  pattern: string;
  severity?: Severity;
  /** 짝이나 묶음을 이룬 다른 자료. 표마다 번호를 적는다. 이 가운데 하나가 바뀌어도 알림을 다시 판단한다 */
  also?: Record<string, string[]>;
}

export interface AiResult {
  findings: AiFinding[];
  /** 점수를 매긴 건수 */
  scored: number;
  /** 달마다 보는 비율(ref_type이 'kri')의 이번 값. 열쇠는 '법인|ref_id'. 알림을 만든 뒤에 그 달의 자료가 바뀌었는지 볼 때 쓴다 */
  values?: Map<string, number>;
}

export interface DetectorImpl {
  id: string;
  run(ctx: AiContext): AiResult;
}
