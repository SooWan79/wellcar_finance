// Rule 지표 한 개를 쓰는 약속. 정의(이름·기준값)는 catalog.ts, 계산은 이 모양으로 rules/*.ts에 쓴다.
import type { Fact, Level, Severity } from '../../types.ts';

/** 지표 기준값. 목록형은 문자열 배열, 나머지는 숫자 */
export type ParamValues = Record<string, number | string[]>;
/** 규칙 SQL이 돌려준 한 행. 열 이름은 규칙마다 다르다 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RuleRow = Record<string, any>;

export interface RuleHit {
  /** 알림 제목. 무엇이 문제인지 한눈에 보이게 짧게 쓴다(지표 이름을 그대로 되풀이하지 않는다) */
  title: string;
  /** 누가, 언제, 무엇을, 얼마나. 완결된 한두 문장 */
  summary: string;
  /** 근거가 되는 값. 문제가 되는 값에는 flag: true */
  facts: Fact[];
  /** 거래처, 직원, 가맹점 이름 */
  party?: string | null;
  amount?: number | null;
  /** 기본 심각도와 다르게 볼 때만 */
  severity?: Severity;
}

/**
 * 거래 단위 예외를 찾는 규칙.
 *
 * sql이 지켜야 할 것
 * - 결과에 entity_code, ref_type, ref_id, event_date('YYYY-MM-DD') 열이 반드시 있다. (entity_code, ref_type, ref_id)는 겹치지 않는다.
 *   어떤 표의 어떤 건을 대표로 쓰고 어떤 날을 event_date로 쓸지는 refs.ts의 REFS에 정해져 있다. 그대로 따른다.
 * - 법인 조건은 {scope:별칭} 자리로 쓴다. 엔진이 "별칭.entity_code IN (SELECT entity_code FROM run_scope)"로 바꾼다. 가장 큰 표에 꼭 건다.
 * - :today('YYYY-MM-DD')와 지표 params의 key를 매개변수로 쓴다. 목록형 매개변수는 JSON 배열 글자이므로 json_each(:words)로 푼다.
 * - 날짜 범위는 엔진이 뒤에서 자른다(최근 13개월, 상태형은 자르지 않는다). event_date가 :today보다 뒤인 행은 버려진다.
 * - 쓸 수 있는 함수: SQLite 내장, json_each, days_between(a, b), norm_name(상호), digits(글자), ln_(x), sqrt_(x).
 * - 표준 데이터 사전(dict/tables.ts)에 있는 표와 열만 쓴다. 그 행을 넣은 연결은 '별칭._src'로 볼 수 있는데, 질문하기에서는 NULL로 바뀌어 법인마다 본다(ask/rules.ts).
 */
export interface ExceptionRule {
  id: string;
  kind: 'exception';
  sql: string;
  hit(row: RuleRow, p: ParamValues): RuleHit;
}

/**
 * 법인·월 단위 비율이나 일수를 재는 규칙.
 * - 결과에 entity_code, month, value 열이 있다. 자료가 없는 달은 행을 내지 않는다.
 * - 임시 표 run_months(month, month_start, month_end, from3)에 최근 완결된 13개월이 있다. from3은 두 달 앞 1일(3개월 이동 구간의 시작).
 * - hit(row, p, level)이 알림 문장을 만든다. 값이 있는 마지막 달이 주의 이상일 때만 부른다. 지난달 값이 아직 없으면 그 앞 달까지 본다.
 */
export interface MetricRule {
  id: string;
  kind: 'metric';
  sql: string;
  /** 아직 끝나지 않아 '정상'이라고 말할 수 없는 행. 주의 기준을 넘기 전까지는 자료가 없는 달로 둔다 */
  pending?(row: RuleRow): boolean;
  hit(row: RuleRow, p: ParamValues, level: Level): RuleHit;
}

export type Rule = ExceptionRule | MetricRule;
