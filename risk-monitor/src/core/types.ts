// 서버·브라우저 데모·화면이 함께 쓰는 공통 타입. 실행 코드는 상수 라벨뿐이다.

/** 1 참고, 2 주의, 3 경고, 4 위험 */
export type Severity = 1 | 2 | 3 | 4;
export const SEVERITY_LABEL: Record<Severity, string> = { 1: '참고', 2: '주의', 3: '경고', 4: '위험' };

/** 점수·지표 상태. 0 정상, 1 주의, 2 경고, 3 위험 */
export type Level = 0 | 1 | 2 | 3;
export const LEVEL_LABEL: Record<Level, string> = { 0: '정상', 1: '주의', 2: '경고', 3: '위험' };
/** 위험도 점수(0~100)에서 그 단계가 시작하는 점수 */
export const SCORE_FROM: Record<Level, number> = { 0: 0, 1: 20, 2: 45, 3: 70 };

/** 상시모니터링 대상 업무 프로세스(상황판 열, 지표 분류) */
export type ProcessCode =
  | 'P2P' | 'O2C' | 'R2R' | 'INV' | 'TRY' | 'HRM'
  | 'CRD' | 'ITG' | 'CTR' | 'CMP' | 'EHS' | 'SUB';

export type EntityType = 'HQ' | 'DOMESTIC' | 'OVERSEAS';
export const ENTITY_TYPE_LABEL: Record<EntityType, string> = { HQ: '본사(지주)', DOMESTIC: '국내 계열사', OVERSEAS: '해외법인' };

export interface Entity {
  entity_code: string;
  entity_name: string;
  /** 좁은 칸에 쓰는 짧은 이름 */
  short_name: string;
  entity_type: EntityType;
  /** 상위 법인. null이면 최상위 회사(그룹) */
  parent_code: string | null;
  country: string;
  country_name: string;
  currency: string;
  industry: IndustryCode;
  erp_system: string | null;
  ownership_pct: number;
  timezone: string;
  /** 1회 발주 전결 한도(원) */
  approval_limit_krw: number;
  /** 중요성 금액(원). 이 금액 이상이면 심각도를 한 단계 올린다 */
  materiality_krw: number;
  /** '운영' 외에는 탐지 대상에서 뺀다 */
  status: '운영' | '준비' | '중단';
}

export type IndustryCode =
  | 'COMMON' | 'MFG' | 'CHEM' | 'CONST' | 'RETAIL' | 'PHARMA' | 'LOGIS' | 'FIN' | 'IT' | 'HOLD';

export type ChainCode =
  | 'RND' | 'PROC' | 'PROD' | 'LOG' | 'SALES' | 'SERVICE'
  | 'FINANCE' | 'HR' | 'ITSEC' | 'LEGAL' | 'ESG' | 'GOV';

/** 라이브러리의 업무 프로세스(L1). 모니터링 12개에 수기 평가용 프로세스를 더한 것 */
export type LibProcessCode = ProcessCode | 'TAX' | 'FAM' | 'RND' | 'MKT' | 'CSV' | 'LOG' | 'PRJ' | 'STR';

export type RiskType = '부정' | '재무보고' | '운영' | '준법' | '전략';

export interface RiskControl {
  name: string;
  type: '예방' | '적발';
  method: '자동' | '수동';
}

export interface LibraryRisk {
  /** R-<프로세스>-<두 자리 이상 번호> */
  id: string;
  name: string;
  /** 원인 → 사건 → 영향이 드러나는 한 문장 */
  statement: string;
  type: RiskType;
  industries: IndustryCode[];
  chains: ChainCode[];
  process: LibProcessCode;
  subprocess: string;
  causes: string[];
  impacts: string[];
  /** 고유위험 1~5 */
  likelihood: number;
  impact: number;
  controls: RiskControl[];
  /** 연결된 Rule 지표 id */
  indicators: string[];
  /** 연결된 AI 탐지기 id */
  detectors: string[];
  /** 관련 법규·기준. 확실한 것만 */
  regulations: string[];
  /** 해외법인에서 특히 중요한 리스크 */
  overseas?: boolean;
  /** 해외 리스크 가운데 그 나라의 법이나 제도에서 생기는 것의 나라 코드. 이 나라의 법인에만 권한다 */
  countries?: string[];
  /** 국내 법령 때문에 국내 법인에만 해당하는 리스크 */
  domestic?: boolean;
  /** 사용자가 추가한 리스크 */
  custom?: boolean;
}

// ───────────── 지표(Rule) ─────────────

export type ValueFormat = 'krw' | 'num' | 'int' | 'pct' | 'days' | 'hours' | 'date' | 'datetime' | 'text' | 'month' | 'flag';

export interface IndicatorParam {
  key: string;
  label: string;
  type: 'int' | 'pct' | 'krw' | 'list';
  default: number | string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  help?: string;
}

export interface Thresholds {
  /** 주의·경고·위험 경계값. high면 이상, low면 이하일 때 해당 단계 */
  warn: number;
  alert: number;
  critical: number;
}

export interface IndicatorMeta {
  id: string;
  name: string;
  process: ProcessCode;
  /** exception = 거래 단위 예외를 찾는다, metric = 법인·월 단위 비율이나 일수를 잰다 */
  kind: 'exception' | 'metric';
  /** 기본 심각도(exception). metric은 상태 단계로 정한다 */
  severity: Severity;
  /** 화면에 보이는 탐지 논리(쉬운 말) */
  logic: string;
  /** 왜 봐야 하는가 */
  why: string;
  params: IndicatorParam[];
  /** exception은 법인·월 건수, metric은 값 기준 */
  thresholds: Thresholds;
  direction: 'high' | 'low';
  unit: string;
  format: ValueFormat;
  tables: string[];
  /** 한 건이라도 채워져 있어야 점검할 수 있는 열('표.열'). 통째로 비었으면 어긋난 것이 아니라 받지 않은 것이다. 하나만 있으면 되는 열은 |로 잇고, 시각까지 있어야 하면 뒤에 @time을 붙인다 */
  needs?: string[];
  /** 비어 있어도 나머지로 점검하는 열. 그 열로 찾는 건은 빠지므로 0건이어도 정상이라고 하지 않는다 */
  partly?: string[];
  /** 일부가 빠지면 답이 뒤집히는 표. 입고 기록이 빠진 거래를 '입고 전 지급'으로 읽는 지표가 그렇다 */
  whole?: string[];
  custom?: boolean;
}

export interface DetectorMeta {
  id: string;
  name: string;
  process: ProcessCode;
  method: string;
  /** 무엇을 배우고 무엇을 이상으로 보는가 */
  logic: string;
  why: string;
  params: IndicatorParam[];
  tables: string[];
  /** 지표의 needs와 같다 */
  needs?: string[];
}

// ───────────── 알림 ─────────────

export type AlertSource = 'RULE' | 'AI' | 'DOC' | 'MANUAL';
export const SOURCE_LABEL: Record<AlertSource, string> = { RULE: 'Rule 지표', AI: 'AI 탐지', DOC: '증빙 대사', MANUAL: '직접 등록' };

export type AlertStatus = '신규' | '확인중' | '소명요청' | '소명완료' | '조치중' | '종결';
export const ALERT_STATUSES: AlertStatus[] = ['신규', '확인중', '소명요청', '소명완료', '조치중', '종결'];
/** 종결 사유. 정탐=문제 확인, 오탐=문제 아님, 예외승인=사유 인정, 조건해소=재탐지에서 사라짐 */
export type Verdict = '정탐' | '오탐' | '예외승인' | '조건해소';

export interface Fact {
  label: string;
  value: string | number | null;
  format?: ValueFormat;
  /** 예외의 근거가 되는 값이면 true. 화면에서 빨간 표시를 한다 */
  flag?: boolean;
}

/** AI 탐지가 이상하다고 본 이유. weight 합은 1 */
export interface Factor {
  label: string;
  value: string;
  normal: string;
  weight: number;
}

export interface Evidence {
  facts: Fact[];
  factors?: Factor[];
  /** AI 탐지의 유형 열쇠. 오탐으로 닫으면 같은 유형의 점수를 낮춘다 */
  pattern?: string;
  /** 문서 대사에서 온 알림이면 문서 id */
  docId?: string;
  /** 사람이 처리하는 사이에 자료가 고쳐져, 다시 점검했을 때 조건에 걸리지 않은 때 */
  gone?: string;
}

export interface AlertRow {
  alert_id: string;
  entity_code: string;
  source: AlertSource;
  /** Rule 지표 id 또는 AI 탐지기 id */
  indicator_id: string;
  indicator_name: string;
  process: ProcessCode;
  severity: Severity;
  score: number;
  title: string;
  summary: string;
  event_date: string;
  detected_at: string;
  amount_krw: number | null;
  /** 거래처·직원·가맹점 등 상대 이름 */
  party: string | null;
  ref_type: string;
  ref_id: string;
  evidence: string;
  status: AlertStatus;
  verdict: Verdict | null;
  assignee_id: string | null;
  due_date: string | null;
  closed_at: string | null;
  updated_at: string;
  dedupe_key: string;
}

// ───────────── 사용자·권한 ─────────────

export type Role = 'admin' | 'risk' | 'entity' | 'auditor';
export const ROLE_LABEL: Record<Role, string> = {
  admin: '시스템 관리자', risk: '리스크 관리자', entity: '법인 담당자', auditor: '감사 조회',
};

export interface User {
  id: string;
  login: string;
  name: string;
  role: Role;
  /** 볼 수 있는 법인 코드. ['*']이면 전체. 상위 법인을 주면 하위 법인도 포함 */
  scope: string[];
  active: boolean;
  title?: string;
}

// ───────────── 분석·차트 ─────────────

export type ChartType = 'number' | 'bar' | 'hbar' | 'line' | 'heat' | 'scatter' | 'table';

export interface ChartSpec {
  type: ChartType;
  title?: string;
  /** 가로축(또는 분류) 열 이름 */
  x?: string;
  /** 값 열 이름. 여러 개면 계열 */
  y?: string[];
  /** 긴 형식 자료에서 계열을 나누는 열 */
  series?: string;
  /** 값 표시 형식 */
  format?: ValueFormat;
}

export interface ResultSet {
  columns: string[];
  rows: (string | number | null)[][];
  truncated: boolean;
}
