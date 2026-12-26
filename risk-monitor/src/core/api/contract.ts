// API 요청·응답의 모양. 화면과 서버가 함께 본다. 경로는 각 묶음 위 주석에 적었다.
// 모든 조회는 ?scope=<법인코드|ALL>을 받는다. 상위 법인을 고르면 하위 법인까지 포함한다.
import type {
  AlertRow, AlertSource, AlertStatus, ChartSpec, DetectorMeta, Entity, Evidence, IndicatorMeta, IndicatorParam, Level,
  LibraryRisk, ProcessCode, ResultSet, Role, Severity, Thresholds, User, ValueFormat, Verdict,
} from '../types.ts';
import type { Unread } from '../connect/unread.ts';
import type { ConnectorConfig, ConnectorKind, ConnectorKindMeta, SourceColumn, SourceTable, TableMapping } from '../connect/types.ts';

export interface ErrorBody { error: { code: string; message: string } }
export interface Page<T> { rows: T[]; total: number; page: number; size: number }
export interface Ref { id: string; name: string }

// ───────────── 세션 ─────────────
// GET /api/session → Session (로그인 전에도 부른다)
// POST /api/login {login, password} → Session, POST /api/logout
// POST /api/setup {code, login, name, password} → Session (첫 관리자)
// POST /api/demo/user {userId} → Session (데모에서 역할 바꾸기)
// PUT /api/me/password {current, next}
export interface EntityNode extends Entity {
  depth: number;
  /** 최상위부터 자신까지의 코드 */
  path: string[];
  children: string[];
}
export interface DemoUser { id: string; name: string; title: string; role: Role; scopeLabel: string }
export interface Session {
  mode: 'server' | 'demo';
  /** 가상 그룹 자료로 도는지 */
  demoData: boolean;
  user: User | null;
  needsSetup: boolean;
  /** 비밀번호 없이 골라 들어갈 수 있는 사용자(가상 자료일 때만) */
  demoUsers: DemoUser[];
  groupName: string;
  /** 'YYYY-MM-DD' */
  today: string;
  /** 자료를 마지막으로 받은 시각 */
  asOf: string | null;
  /** 내가 볼 수 있는 법인(나무 순서) */
  entities: EntityNode[];
  llm: { ready: boolean; label: string };
  unread: number;
  /** 법인마다 진행 중인(아직 종결하지 않은) 알림 수 */
  openAlerts: Record<string, number>;
  lastRun: RunSummary | null;
}

// ───────────── 상황판 ─────────────
// GET /api/dashboard?scope= → Dashboard
export interface Headline {
  alertId: string | null;
  /** 문장을 셋으로 나눈다. mark에 빨간 동그라미를 친다 */
  before: string;
  mark: string;
  after: string;
  sub: string;
  action: string;
}
export interface HeatCell { score: number; level: Level; open: number; prev: number }
/** cells에 없는 업무는 점검하지 않는다. 그 가운데 empty는 지표를 담았지만 바탕 자료가 들어오지 않은 업무다 */
export interface HeatRow { entity: EntityNode; cells: Partial<Record<ProcessCode, HeatCell>>; empty: ProcessCode[]; total: HeatCell }
export interface MetricBreach { indicator_id: string; name: string; process: ProcessCode; entity_code: string; short_name: string; value: number; prev: number | null; level: Level; unit: string; format: ValueFormat; limit: number; spark: { month: string; value: number | null }[] }
export interface SourceHealth { entity_code: string; short_name: string; name: string; status: string; last_sync_at: string | null; message: string | null }
export interface Dashboard {
  headline: Headline;
  heat: HeatRow[];
  todo: AlertItem[];
  /** 심각도별 미해결 건수. fresh는 최근 7일 안에 생긴 것(그새 처리를 마친 건도 넣는다) */
  severity: { severity: Severity; open: number; fresh: number; amount: number }[];
  /** 주별 새 알림(월요일 기준 최근 13주) */
  trend: { week: string; counts: Record<Severity, number>; closed: number }[];
  flow: { status: AlertStatus; count: number }[];
  /** 기준을 벗어난 비율 지표. 법인마다 한 건씩 심한 것부터 8건만 오고, 벗어난 지표가 모두 몇 개인지는 breachCount에 있다 */
  breaches: MetricBreach[]; breachCount: number;
  /** 값이 있는 비율 지표 수. 0이면 아직 잴 수 있는 것이 없다 */
  metricCount: number;
  sources: SourceHealth[];
  /** 종결까지 걸린 평균 일수(최근 90일) */
  avgCloseDays: number | null;
}

// ───────────── 알림 ─────────────
// GET /api/alerts?scope&process&severity&source&status&indicator&entity&q&from&to&assignee&party&ids&related&sort&page&size → AlertList
//   status=open은 종결을 뺀 전부. severity·status·process·source는 쉼표로 여러 개. sort=priority|recent|amount
//   related=알림 번호는 그 알림의 '함께 볼 알림'이고, scope와 상관없이 그 알림의 법인에서 찾는다
// GET /api/alerts/:id → AlertDetail
// POST /api/alerts/:id/status {status, verdict?, note?, due_date?, from?} → AlertDetail (from은 보고 있던 상태. 그사이 바뀌었으면 409)
// POST /api/alerts/:id/comment {note, kind?: '의견'|'소명', relay?: {from?}} → AlertDetail (relay는 남에게 받은 소명을 옮겨 적은 것. from은 답한 사람)
// POST /api/alerts/:id/assign {userId} → AlertDetail (null이면 담당자를 비운다)
// POST /api/alerts/bulk {ids, status?, verdict?, note?, assignee_id?} → {updated, skipped} (assignee_id가 null이면 담당자를 비운다)
// POST /api/alerts {entity_code, process, severity, title, summary, amount_krw?, party?, ref_type?, ref_id?} → AlertDetail
// POST /api/alerts/:id/explain → NDJSON ExplainEvent
export interface AlertItem extends Omit<AlertRow, 'evidence' | 'dedupe_key'> {
  short_name: string;
  entity_name: string;
  assignee_name: string | null;
  age_days: number;
  priority: number;
}
export interface AlertFacets {
  status: Partial<Record<AlertStatus, number>>;
  severity: Partial<Record<Severity, number>>;
  source: Partial<Record<AlertSource, number>>;
  process: Partial<Record<ProcessCode, number>>;
  entity: { entity_code: string; short_name: string; count: number }[];
  indicator: { id: string; name: string; count: number }[];
  /** 담당자별 건수와 그중 기한이 지난 건수. id가 null이면 담당자가 없는 것 */
  assignee: { id: string | null; name: string | null; count: number; late: number }[];
}
/** late는 지금 조건에서 기한이 지난 건수 */
export interface AlertList extends Page<AlertItem> { facets: AlertFacets; amount: number; late: number }
export interface RecordField { name: string; label: string; value: string | number | null; format: ValueFormat; flag?: boolean }
/** 근거가 된 원장 자료. 같은 묶음에 여러 행이 올 수 있다 */
export interface RecordBlock { table: string; label: string; ref_id: string; fields: RecordField[] }
export interface AlertEvent { event_id: number; at: string; actor: string; kind: string; note: string | null; meta: Record<string, unknown> | null }
export interface AlertDetail {
  alert: AlertItem & { evidence: Evidence };
  logic: string;
  why: string;
  params: { label: string; value: string }[];
  records: RecordBlock[];
  timeline: AlertEvent[];
  /** 함께 볼 알림. 같은 거래에서 나온 것(same)이 먼저 모두 오고, 남는 자리를 같은 상대나 같은 직원의 것으로 채운다 */
  related: (AlertItem & { same: boolean })[];
  /** 함께 볼 알림을 모두 센 수와 그 가운데 끝나지 않은 수. related에 다 담지 못했으면 더 크다 */
  relatedTotal: { all: number; open: number };
  risks: Ref[];
  controls: { name: string; type: string; method: string }[];
  /** 확인할 때 볼 것(지표별 점검 순서) */
  checklist: string[];
  transitions: AlertStatus[];
  canAct: boolean;
  assignees: Ref[];
}
export type ExplainEvent = { t: 'text'; delta: string } | { t: 'done'; engine: string } | { t: 'error'; message: string };

// ───────────── 리스크 지표 ─────────────
// GET /api/indicators?scope → IndicatorCard[]
// GET /api/indicators/:id?scope → IndicatorDetail
// PUT /api/indicators/:id/config {entity_code: 코드|'*', enabled?, params?, thresholds?, severity?, reset?} → IndicatorDetail
// POST /api/indicators/:id/preview {entity_code: 코드|'*', params?, thresholds?, enabled?} → IndicatorPreview (저장하지 않고 미리 계산)
// POST /api/indicators {name, process, severity, sql, logic, entities, question?} → IndicatorDetail (질문에서 만든 지표)
// DELETE /api/indicators/:id (직접 만든 지표만)
export interface SparkPoint { month: string; value: number | null; level: Level }
export interface IndicatorCard {
  id: string; name: string; process: ProcessCode; kind: 'exception' | 'metric'; unit: string; format: ValueFormat; direction: 'high' | 'low'; custom: boolean;
  /** 범위 안에서 이 지표를 켠 법인 수 / 볼 수 있는 법인 수 */
  enabled: number; total: number;
  /** 켠 법인 가운데 바탕 자료가 들어와 있는 법인 수. 0이면 값이 없고 '정상'이라고 말하지 않는다 */
  ready: number;
  /** 예외형은 이번 달 건수 합, 비율형은 가장 나쁜 법인의 최근 값. month는 그 값의 달 */
  value: number | null; prev: number | null; month: string | null; level: Level;
  open: number; amount: number;
  spark: SparkPoint[];
  worst: { entity_code: string; short_name: string; value: number; level: Level } | null;
}
/** 어느 연결이 어느 표의 어느 열을 준 적이 없어 몇 건을 뺐는지. 연결 없이 들어온 자료면 source가 비어 있다 */
export interface LeftOut { source: string; table: string; columns: string[]; rows: number }
export interface IndicatorEntityRow {
  entity_code: string; short_name: string; enabled: boolean;
  /** 리스크 Pool에 연결된 리스크가 있는지. 없으면 탐지하지 않는다 */
  inPool: boolean;
  overridden: boolean;
  params: Record<string, number | string[]>; thresholds: Thresholds; severity: Severity;
  /** level과 month는 값이 있는 마지막 달의 것. 비율형은 지난달 자료가 아직 없으면 그 앞 달을 본다 */
  values: SparkPoint[]; level: Level; month: string | null; open: number;
  /** 아직 받지 않은 바탕 자료의 이름. 표와, 없어도 나머지로 점검하는 열(partly) */
  missing: string[];
  /** 자료는 받았지만 한 건도 채워지지 않은 열. '매입 송장의 발주번호'처럼 적는다. 하나라도 있으면 점검하지 않는다 */
  blank: string[];
  /** 같은 법인의 다른 연결은 주는 열을 준 적이 없는 연결의 행. 이 지표에서만 빼고 점검한다 */
  leftOut: LeftOut[];
  /** 직접 바꾸지 않았을 때 물려받는 값(그룹 공통이나 상위 법인) */
  inherited?: IndicatorSetting;
  /** 법인 상태. '운영'이 아니면 탐지하지 않는다 */
  status?: string;
  /** 이 법인의 기준을 마지막으로 바꾼 사람과 때 */
  changed_by?: string | null; changed_at?: string | null;
}
export interface IndicatorSetting { enabled: boolean; params: Record<string, number | string[]>; thresholds: Thresholds; severity: Severity }
export interface IndicatorDetail {
  meta: IndicatorMeta; sql: string; entities: IndicatorEntityRow[]; recent: AlertItem[]; risks: Ref[]; card: IndicatorCard; canEdit: boolean;
  /** 그룹 공통 기준을 채워 넣은 탐지 논리 */
  logic?: string;
  /** 그룹 공통 기준. canEdit는 모든 법인을 볼 수 있는 사람만 true */
  common?: IndicatorSetting & { overridden: boolean; canEdit: boolean };
  /** 직접 만든 지표일 때만 */
  custom?: { question: string | null; created_by: string | null; created_at: string | null; entities: string[]; canDelete: boolean };
  /** 방금 만든 지표의 조건에 지금 맞는 건수. 탐지를 돌리면 알림이 된다 */
  matched?: number;
}
export interface IndicatorPreview {
  /** 지금 기준과 새 기준의 최근 90일 결과 */
  before: { count: number; amount: number }; after: { count: number; amount: number };
  /** fresh는 새로 잡히는 건, gone은 더는 잡히지 않는 건 */
  sample: { entity_code: string; short_name: string; event_date: string; title: string; amount_krw: number | null; fresh: boolean; gone?: boolean }[];
  /** 새로 잡히는 건수와 더는 잡히지 않는 건수 */
  added?: number; removed?: number;
  /** 비율형에서 단계(정상, 주의, 경고, 위험)가 바뀌는 법인 수 */
  changed?: number;
  /** 결과를 읽을 때 알아 둘 말 */
  note?: string | null;
}

// ───────────── AI 탐지기와 실행 기록 ─────────────
// GET /api/detectors?scope → DetectorCard[]
// PUT /api/detectors/:id/config {entity_code, enabled?, params?, reset?} → DetectorCard
// POST /api/detectors/:id/preview {entity_code: 코드|'*', enabled?, params?} → IndicatorPreview (저장하지 않고 미리 계산)
// GET /api/detectors/performance → Performance
// GET /api/runs → RunSummary[]
// POST /api/runs {codes?, only?: 지표나 탐지기 번호} → NDJSON RunEvent. 이미 돌고 있으면 409
export interface DetectorCard {
  meta: DetectorMeta; enabled: number; total: number; params: Record<string, number | string[]>;
  scored: number; flagged: number; open: number; confirmed: number; dismissed: number; muted: number; lastRunAt: string | null;
  /** 범위 안 법인마다의 설정 */
  entities?: { entity_code: string; short_name: string; status: string; enabled: boolean; inPool: boolean; overridden: boolean; params: Record<string, number | string[]>; inherited: Record<string, number | string[]>; open: number; confirmed: number; dismissed: number }[];
  /** params가 어느 기준인지. '*'는 그룹 공통 */
  basis?: string;
  canEdit?: boolean;
  /** 그룹 공통에 둔 값. canEdit은 모든 법인을 볼 수 있는 사람만 참이다 */
  common?: { enabled: boolean; params: Record<string, number | string[]>; overridden: boolean; canEdit: boolean };
}
/** related는 extra 가운데 다른 지표의 정답과 같은 거래인 건수 */
export interface PerformanceRow { id: string; name: string; kind: 'RULE' | 'AI'; planted: number; found: number; extra: number; related?: number }
export interface Performance {
  /** 'truth' 데모에 심은 정답 기준, 'verdict' 담당자가 종결한 결과 기준 */
  basis: 'truth' | 'verdict';
  planted: number; found: number; aiOnlyPlanted: number; aiOnlyFound: number;
  confirmed: number; dismissed: number;
  rows: PerformanceRow[];
  missed: { entity_code: string; short_name: string; indicator_id: string; name: string; label: string }[];
  /** 어떻게 쟀는지 설명하는 문장들 */
  method?: string[];
}
export interface RunSummary {
  /** by_name은 직접 실행한 사람. 예약으로 돌았으면 null */
  id: string; started_at: string; finished_at: string | null; trigger: string; by_name: string | null; status: '실행중' | '완료' | '실패'; error: string | null;
  /** 고른 법인에서 실제로 돈 수. 켜 두었지만 바탕 자료가 없어 돌지 않은 것은 idle에 따로 센다 */
  indicators: number; detectors: number; idle: { indicators: number; detectors: number };
  /** 점검 기록에만 있다. 일부 법인만 점검한 것이면 그 법인의 이름이고, 운영 중인 법인을 모두 점검한 것이면 없다 */
  where?: string;
  /** resolved는 다시 점검해 저절로 닫은 알림이고, lost는 그 가운데 가리키던 자료가 원장에서 없어져 닫은 것이다 */
  created: number; reopened: number; resolved: number; lost: number; open: number; ms: number;
}
export type RunEvent =
  | { t: 'progress'; done: number; total: number; label: string }
  | { t: 'done'; summary: RunSummary }
  | { t: 'error'; message: string };

// ───────────── 법인카드 ─────────────
// GET /api/cards/summary?scope&month=YYYY-MM → CardSummary
// GET /api/cards/transactions?scope&month&q&category&flag=any|<지표id>&emp&merchant&weekday&hour&sort=recent|amount|risk&page&size → Page<CardTxn> & {amount}
// GET /api/cards/people/:entity/:emp?month → CardPerson
//   month를 비우면 셋 다 볼 것이 쌓인 가장 가까운 달을 고른다. 달 초에는 지난달이다
export interface CardSummary {
  month: string; months: string[];
  /** 달을 비워 물었는데 이번 달에 쓴 건이 아직 적어 앞 달을 골랐으면, 그 이번 달과 지금까지의 건수 */
  insteadOf?: { month: string; count: number };
  amount: number; prevAmount: number | null; count: number; people: number;
  /** open은 아직 닫지 않은 알림이 남은 사용 건수 */
  flagged: { count: number; amount: number; people: number; open: number };
  /** 정산이 끝나지 않은 사용. 정산 상태를 받은 법인만 센다 */
  unsettled: { count: number; amount: number };
  /** 법인별. 금액이 큰 순서. 정산 상태를 한 건도 받지 않은 법인은 unsettled가 null이다 */
  entities: { entity_code: string; short_name: string; amount: number; count: number; people: number; flagged: number; open: number; unsettled: number | null }[];
  rules: { id: string; name: string; count: number; amount: number; source: AlertSource }[];
  categories: { category: string; amount: number; count: number; flagged: number }[];
  /** [요일 0~6(월~일)][시 0~23] 사용 건수와 알림 건수 */
  hours: { count: number; flagged: number }[][];
  /** 시각 없이 날짜만 있어 hours에 넣지 않은 사용 건수 */
  untimed: number;
  topPeople: { entity_code: string; short_name: string; emp_id: string; emp_name: string; dept_name: string; position: string; amount: number; count: number; flagged: number; open: number }[];
  /** 알림이 있는 사용이 많은 사람. 모양은 topPeople과 같다 */
  flaggedPeople: CardSummary['topPeople'];
  topMerchants: { merchant_name: string; category: string; amount: number; count: number; people: number; flagged: number }[];
  trend: { month: string; amount: number; flagged: number; basis?: CardBasis }[];
  /** 이 달의 flagged와 rules를 무엇으로 셌는지 */
  basis?: CardBasis;
  /** 알림을 만드는 기간의 첫날. 그보다 앞선 사용 건에는 flags가 없을 수 있다 */
  alertsFrom?: string;
}
/** 'alert' 알림이 있는 사용 건수. 'kri' 알림을 만들기 전의 달이라 지표별 월 건수를 더한 값(같은 건을 두 지표가 잡으면 두 번 센다. 사람 수는 알 수 없어 0) */
export type CardBasis = 'alert' | 'kri';
export interface CardTxn {
  entity_code: string; short_name: string; txn_id: string; card_id: string; emp_id: string; emp_name: string; dept_name: string; position: string;
  used_at: string; merchant_name: string; merchant_category: string; country: string; city: string; amount: number; currency: string; amount_krw: number;
  approval_status: string; purpose: string | null; memo: string | null; attendees: number | null; /** 영수증 칸을 준 적이 없는 연결의 건이면 null */ receipt_attached: number | null; settlement_status: string;
  flags: { alert_id: string; indicator_id: string; name: string; severity: Severity; status: AlertStatus; source: AlertSource }[];
}
export interface CardPerson {
  person: { entity_code: string; short_name: string; emp_id: string; emp_name: string; dept_name: string; position: string; status: string; card_id: string | null; limit: number | null };
  months: { month: string; amount: number; count: number; flagged: number }[];
  /** 같은 직무 동료의 중간값 */
  peer: { amount: number; count: number; /** 견준 동료 수 */ people?: number; /** 동료를 찾은 범위. 'entity' 같은 법인, 'industry' 같은 업종 법인, 'group' 볼 수 있는 모든 법인 */ basis?: 'entity' | 'industry' | 'group' };
  categories: { category: string; mine: number; peers: number }[];
  alerts: AlertItem[];
  transactions: CardTxn[];
  /** 사용 내역과 동료 비교의 기준 달 */
  month?: string;
  alertsFrom?: string;
}

// ───────────── 증빙 대사 ─────────────
// GET /api/docs?scope&status&kind&q&page → Page<DocItem>
// POST /api/docs {name, mime, data(base64), entity_code?, kind?, sampleId?} → NDJSON DocEvent
// GET /api/docs/:id → DocDetail, GET /api/docs/:id/file → 원본
// PUT /api/docs/:id/fields {fields: {key: value}, kind?, entity_code?} → DocDetail (고친 값으로 다시 대사)
// POST /api/docs/:id/match {ref_type, ref_id, entity_code?} → DocDetail (다른 후보로 대사. 법인마다 같은 번호를 쓰므로 후보의 entity_code를 함께 보낸다)
// POST /api/docs/:id/confirm {note?} → DocDetail, POST /api/docs/:id/alert {note?} → DocDetail
// DELETE /api/docs/:id
// GET /api/docs/samples → DocSample[] (데모 문서. 화면이 그려서 이미지로 올린다)
export type DocKind = 'receipt' | 'tax_invoice' | 'invoice' | 'statement' | 'contract' | 'bankbook' | 'bl' | 'unknown';
/** 불일치는 원장과 다른 항목이 있을 때, 확인 필요는 항목은 다 맞지만 따로 살펴볼 것이 있을 때다 */
export type DocStatus = '읽는 중' | '일치' | '불일치' | '확인 필요' | '원장 없음' | '확인 완료' | '실패';
export interface DocField { key: string; label: string; value: string | number | null; format: ValueFormat; confidence: number; edited?: boolean }
export interface DocLine { name: string; qty: number | null; unit_price: number | null; amount: number | null }
export interface DocCompare { key: string; label: string; doc: string | number | null; erp: string | number | null; format: ValueFormat; verdict: '일치' | '불일치' | '비슷함' | '문서에 없음' | '원장에 없음'; note?: string }
export interface DocCandidate { ref_type: string; ref_id: string; entity_code: string; title: string; score: number; reasons: string[] }
export interface DocItem { id: string; name: string; mime: string; kind: DocKind; kind_label: string; entity_code: string | null; short_name: string | null; status: DocStatus; party: string | null; amount_krw: number | null; mismatches: number; uploaded_at: string; uploaded_by: string; alert_id: string | null }
export interface DocDetail extends DocItem {
  engine: 'claude' | 'ocr' | 'text' | 'sample'; engine_label: string;
  fields: DocField[]; lines: DocLine[]; raw_text: string | null;
  match: { ref_type: string; ref_id: string; entity_code: string; title: string; score: number; rows: DocCompare[]; summary: string } | null;
  candidates: DocCandidate[];
  findings: { level: Level; text: string }[];
  has_file: boolean; canAct: boolean;
  /** 올린 사람이거나 관리자이고, 알림이 걸려 있지 않을 때 */
  canDelete?: boolean;
  /** 원본 파일이 없는 데모 문서. 화면이 이 내용을 대신 그린다 */
  sample?: DocSample;
  /** 확인을 마친 사람과 남긴 이유 */
  confirmed?: { by: string; at: string; note: string | null };
  /** 같은 파일을 다시 올렸을 때처럼 화면 위에 한 번 알릴 말 */
  notice?: string;
}
export type DocEvent = { t: 'stage'; text: string } | { t: 'done'; doc: DocDetail } | { t: 'error'; message: string };
/** 화면이 캔버스에 그릴 내용. 값은 지금 데모 원장에서 뽑는다 */
export interface DocSample { id: string; kind: DocKind; entity_code: string; short_name: string; title: string; hint: string; layout: 'receipt' | 'tax_invoice' | 'invoice' | 'statement' | 'contract' | 'bankbook'; data: Record<string, string | number | null | DocLine[]> }

// ───────────── 질문하기(대화형 SQL) ─────────────
// POST /api/ask {question, threadId?, scope} → NDJSON AskEvent
// POST /api/sql {sql, scope, columns?, chart?} → SqlResult (직접 고친 SQL 실행. 이미 아는 열의 이름과 단위, 그릴 차트를 넘기면 그대로 쓴다)
// GET /api/ask/threads → AskThread[], GET /api/ask/threads/:id → {thread, turns: AskTurn[]}, DELETE
// GET /api/ask/suggestions?scope → {group: string, items: string[]}[]
// GET /api/catalog → CatalogTable[]
export interface ResultColumn { name: string; label: string; format: ValueFormat }
export interface SqlResult { sql: string; result: ResultSet; columns: ResultColumn[]; chart: ChartSpec | null; ms: number }
export interface AskThread { id: string; title: string; updated_at: string }
export interface AskTurn { id: string; question: string; at: string; engine: string; sql: string | null; data: SqlResult | null; answer: string; followups: string[]; error?: string | null; options?: string[] }
export type AskEvent =
  | { t: 'status'; text: string }
  | { t: 'sql'; sql: string; engine: string }
  | { t: 'data'; data: SqlResult }
  | { t: 'text'; delta: string }
  | { t: 'done'; threadId: string; turn: AskTurn }
  | { t: 'error'; message: string };
export interface CatalogColumn { name: string; label: string; type: string; desc?: string; enum?: string[]; ref?: string; pii?: boolean }
export interface CatalogTable { name: string; label: string; group: string; group_label: string; desc: string; rows: number; columns: CatalogColumn[] }

// ───────────── 심층 분석(에이전트)과 내 대시보드 ─────────────
// GET /api/agent/playbooks?scope → Playbook[]
// POST /api/agent {goal, playbook?, scope} → NDJSON AgentEvent
// GET /api/agent/reports → AgentReportItem[], GET /api/agent/reports/:id → AgentReport, DELETE
// GET /api/boards → Board[], POST {name, from?, widgets?} (from은 복사할 대시보드), PUT /api/boards/:id {name?, shared?, widgets?}, DELETE
// GET /api/boards/:id/data?scope → {[widgetId]: SqlResult | {error}}
// POST /api/boards/build {goal, scope} → NDJSON AgentEvent (목표를 말하면 대시보드를 만들어 준다. 마지막에 board)
export interface Playbook { id: string; title: string; desc: string; goal: string; minutes: number }
export interface AgentEvidence { id: string; title: string; data: SqlResult }
export interface AgentFinding { title: string; detail: string; severity: Severity; amount_krw: number | null; evidence: string[]; alertIds: string[] }
export interface AgentReport {
  id: string; title: string; goal: string; scope: string; scope_label: string; engine: string; created_at: string; author: string;
  /** 지울 수 있는 사람인지. 읽을 때마다 보는 사람에 맞춰 정한다 */
  mine?: boolean;
  headline: string; summary: string; findings: AgentFinding[]; actions: { what: string; who: string; when: string }[]; limits: string[]; evidence: AgentEvidence[]; steps: AgentStep[];
}
export type AgentReportItem = Pick<AgentReport, 'id' | 'title' | 'goal' | 'headline' | 'scope_label' | 'created_at' | 'engine' | 'author'>;
export interface AgentStep { id: number; tool: string; title: string; detail: string | null; summary: string | null; ms: number | null; state: 'running' | 'done' | 'error' }
export type AgentEvent =
  | { t: 'plan'; steps: string[] }
  | { t: 'step'; step: AgentStep; evidence?: AgentEvidence }
  | { t: 'text'; delta: string }
  | { t: 'report'; report: AgentReport }
  | { t: 'board'; board: Board }
  | { t: 'error'; message: string };
export interface Widget {
  id: string; title: string; note?: string; sql: string; chart: ChartSpec; size: 's' | 'm' | 'l';
  /** 답에서 담은 열의 이름과 단위. SQL 글자만으로는 알 수 없어 함께 둔다 */
  columns?: ResultColumn[];
  /** 물으면 이 위젯과 같은 수를 답하는 말. 없으면 '이어서 질문하기'를 보이지 않는다 */
  question?: string;
}
export interface Board { id: string; name: string; owner: string; mine: boolean; shared: boolean; widgets: Widget[]; updated_at: string }

// ───────────── 리스크 라이브러리와 회사별 Pool ─────────────
// GET /api/library → LibraryItem[] (직접 만든 것 포함)
// POST /api/library {LibraryRisk에서 id 뺀 것} → LibraryRisk, PUT /api/library/:id, DELETE (직접 만든 것만)
// GET /api/pool?scope → PoolSummary[] (법인별 요약)
// GET /api/pool/:entity → PoolView
// GET /api/pool/:entity/recommend → Recommendation[]
// POST /api/pool/:entity/add {riskIds, source?} → PoolView, POST /api/pool/:entity/copy {from, mode: 'merge'|'replace'} → PoolView
// PUT /api/pool/:entity/:riskId {status?, likelihood?, impact?, owner_id?, note?} → PoolView
// DELETE /api/pool/:entity {riskIds} → PoolView
// POST /api/pool/:entity/import {rows: {risk_id, likelihood?, impact?, note?, status?}[]} → {view, added, updated, unknown: string[]}
/** 라이브러리 항목과 그것을 Pool에 담은 회사. on은 적용, off는 담았다가 제외한 회사. 내가 볼 수 있는 법인만 */
export interface LibraryItem extends LibraryRisk { on: string[]; off: string[] }
export interface PoolIndicator { id: string; name: string; kind: 'RULE' | 'AI'; level: Level; open: number; /** 닫지 않은 알림 가운데 가장 높은 심각도. 없으면 null */ worst: Severity | null; value: number | null; unit: string; format: ValueFormat; enabled: boolean; /** 필요한 자료가 들어와 있는지 */ ready: boolean }
export interface PoolItem {
  risk: LibraryRisk; status: '적용' | '제외'; likelihood: number; impact: number; inherent: number;
  /** 지표 상태를 반영한 현재 점수(1~25)와 단계. 지표가 없으면 고유위험 그대로 */
  current: number; level: Level;
  /** 현재 점수를 왜 이렇게 매겼는지 한두 문장 */
  current_reason?: string;
  owner_id: string | null; owner_name: string | null; note: string | null; source: string; reason: string | null; added_at: string;
  indicators: PoolIndicator[]; open: number;
  /** auto 이어진 지표가 모두 돈다, partial 일부만 돈다, start 자료는 있고 운영을 시작하면 돈다, data 자료를 연결하면 돈다, manual 이어진 지표가 없거나 모두 꺼 두어 사람이 평가한다 */
  coverage: 'auto' | 'partial' | 'start' | 'data' | 'manual';
}
export interface PoolSummary { entity_code: string; short_name: string; entity_type: string; industry: string; status: string; total: number; /** 지금 지표로 점검하는 것. auto, waiting, manual을 더하면 total이다 */ auto: number; /** 지표가 이어져 있고 자료나 운영 시작만 기다리는 것 */ waiting: number; manual: number; high: number; /** 그 법인의 닫지 않은 알림 모두. 알림 화면의 수와 같다 */ open: number; updated_at: string | null }
export interface PoolView { entity: EntityNode; items: PoolItem[]; summary: PoolSummary; readiness: { table: string; label: string; rows: number; last: string | null; needed: number; /** 행이 없어도 수집을 마친 표면 true */ ready?: boolean }[]; owners: Ref[]; canEdit: boolean; /** 현재 점수를 매기는 규칙 설명 */ scoring?: string; /** 바꾸는 요청의 답에만 있다 */ change?: PoolChange }
/** 이번 요청으로 바뀐 것. on과 off는 다음 탐지부터 새로 켜지거나 꺼지는 지표와 탐지기 */
export interface PoolChange { added: number; updated: number; removed: number; on: Ref[]; off: Ref[] }
/** 엑셀에서 읽은 한 줄. 빈 값은 '바꾸지 않음' */
export interface PoolImportRow { risk_id: string; likelihood?: number | string | null; impact?: number | string | null; note?: string | null; status?: string | null }
/** row는 보낸 rows의 1부터 센 차례 */
export interface PoolImportResult { view: PoolView; added: number; updated: number; unknown: string[]; unchanged?: number; errors?: { row: number; risk_id: string; message: string }[] }
export interface Recommendation { risk: LibraryRisk; score: number; reasons: string[]; inPool: boolean; /** 담으면 켜지는 지표나 탐지기가 있는지. 없으면 사람이 평가한다 */ auto: boolean; mandatory: boolean; /** 담았다가 이 법인에 맞지 않아 제외한 항목 */ excluded?: boolean }

// ───────────── 법인 관리 ─────────────
// GET /api/entities?scope → EntityRow[]
// POST /api/entities {Entity} → EntityRow, PUT /api/entities/:code, DELETE /api/entities/:code (자료가 없을 때만)
export interface EntityRow extends EntityNode { score: number; level: Level; open: number; risks: number; connectors: number; connector_status: string | null; last_sync_at: string | null; tables: number; rows: number; /** 그 나라의 휴일이 들어 있는 마지막 해. 없으면 null이고 주말만 가린다 */ holiday_year: number | null; /** 상위 법인을 옮겼을 때만. 이 법인이나 그 하위를 새로 보게 된 사람과 못 보게 된 사람 */ access?: { gained: Ref[]; lost: Ref[] } }

// ───────────── 데이터 연결 ─────────────
// GET /api/connectors?scope → {items: ConnectorView[], kinds: ConnectorKindMeta[]}
//   connector.sync 권한이 없으면 config는 {}, endpoint는 빈 글자다
// POST /api/connectors {entity_code, name, kind, config, secret?, schedule?} → ConnectorView, PUT /api/connectors/:id, DELETE
//   schedule은 '매일 05:00'(한국 시각), '매시간', null(직접 실행만)
// POST /api/connectors/test {id?, entity_code?, kind, config, secret?} → {ok, version?, message, ms}
// POST /api/connectors/upload {entity_code, name, files: {name, data(base64)}[]} → ConnectorView & {fresh: FreshSheet[]} (CSV·엑셀)
// GET /api/connectors/:id → ConnectorDetail
// DELETE /api/connectors/:id/files?name= → ConnectorDetail. 받던 파일이면 그 표에서 빠지고, 받을 자료가 없어지는 표가 생기면 거절한다
// GET /api/connectors/:id/tables → SourceTable[], GET /api/connectors/:id/columns?table= → SourceColumn[]
// POST /api/connectors/:id/automap {tables?} → TableMapping[], PUT /api/connectors/:id/mappings {mappings} → ConnectorDetail
//   받은 매핑의 filter와 origin은 화면이 손대지 않고 그대로 돌려보낸다. 빠지면 다른 회사 자료가 섞인다
// POST /api/connectors/:id/unused {sheets, off} → {ok}. 받는 표와 같은 자료로 보이지만 쓰지 않을 시트를 정한다
// POST /api/connectors/:id/review {mappings} → MapReview
// POST /api/connectors/:id/preview {mapping} → {columns: ResultColumn[], rows, issues: string[]}
// POST /api/connectors/:id/sync {allowDrop?, full?} → NDJSON SyncEvent
export interface ConnectorView {
  id: string; entity_code: string; short_name: string; name: string; kind: ConnectorKind; kind_label: string; endpoint: string; config: ConnectorConfig; has_secret: boolean;
  schedule: string | null; status: '정상' | '오류' | '주의' | '미확인' | '수집중'; message: string | null; last_test_at: string | null; last_sync_at: string | null;
  mapped: number; rows: number; next_sync_at: string | null;
  /** 올린 뒤 아직 수집하지 않은 파일 수 */
  waiting: number;
}
export interface LoadCheck { table: string; label: string; name: string; status: '통과' | '주의' | '실패'; detail: string; /** 사람이 고를 수 있는 일. drop은 자료가 크게 줄어 멈춘 것이고 수집할 때 allowDrop을 보내면 넘어간다. full은 새것만 더하다 놓친 자료가 있는 것이고 full을 보내면 처음부터 다시 받는다 */ ask?: 'drop' | 'full' }
export interface SyncTable { target: string; label: string; read: number; written: number; skipped: number; ms: number; error: string | null }
export interface SyncRun { id: string; started_at: string; finished_at: string | null; status: '완료' | '주의' | '실패' | '수집중'; tables: SyncTable[]; checks: LoadCheck[]; error: string | null }
/** 열 맞추기를 저장하기 전에 확인할 것 */
export interface MapReview {
  /** 표 → 정해진 값이 있는 열 → 원천에 있는 값과 건수(앞 5,000행) */
  values: Record<string, Record<string, { value: string; n: number }[]>>;
  /** 표 → 열 → 그 열이 비면 제대로 점검하지 못하는 지표와 탐지기 */
  needs: Record<string, Record<string, Ref[]>>;
  /** 어느 표에도 잇지 않은 원천 표. guess는 이름이 비슷한 표준 표 */
  unused: ({ name: string; label?: string; rows: number | null; guess: string | null; /** 이름을 보면 다른 회사의 시트다 */ away?: boolean; /** 쓰지 않기로 정한 시트 */ off?: boolean } & Partial<Kin>)[];
  /** 표 → 같은 표를 함께 채우는 이 법인의 다른 연결 이름 */
  shared: Record<string, string[]>;
  /** 표 → 다른 회사의 자료가 섞일 수 있다는 말 */
  company: Record<string, string>;
  /** 표 → 고른 값이 회사가 아니라 공장일 수 있어 이 법인의 자료가 빠질 수 있다는 말 */
  plants: Record<string, string>;
  /** 표 → 회사가 적힌 열에 있는 값. 많이 적힌 것부터 */
  companies: Record<string, string[]>;
  /** 표 → 거르는 조건마다 읽지 않는 줄. 올린 파일에서만 센다 */
  unread: Record<string, Unread[]>;
  /** 법인 통화 */
  currency: string;
}
/** 이미 맞춘 표와 견준 시트. same은 이어 받을 수 있는 표(extra는 그때 읽지 않을 열), like는 같은 자료로 보이지만 읽는 열(lack)이 없어 이어 받을 수 없는 표 */
export interface Kin { same: { target: string; source: string; extra?: string[] }[]; like?: { target: string; source: string; lack: string[] } }
/** 올렸지만 아직 어느 표에도 쓰이지 않는 시트. apart는 이름이 같은 앞 파일과 기간이 달라 지우지 않고 새 이름으로 함께 둔 것이고, was와 now는 두 파일의 기간이다 */
export interface FreshSheet extends Kin { table: string; rows: number; /** 이름을 보면 다른 회사의 시트다 */ away?: boolean; apart?: { file: string; was: string; now: string } }
/** 파일 연결에 올려 둔 파일. used는 이 파일에서 받는 표 */
export interface SourceFile { name: string; size: number; uploaded_at: string; used: string[] }
export interface ConnectorDetail { connector: ConnectorView; mappings: TableMapping[]; runs: SyncRun[]; /** 파일 연결이고 connector.sync 권한이 있을 때만 */ files?: SourceFile[] }
export type SyncEvent = { t: 'stage'; text: string; done: number; total: number } | { t: 'table'; table: SyncTable } | { t: 'done'; run: SyncRun } | { t: 'error'; message: string };
export type { ConnectorKindMeta, SourceColumn, SourceTable, TableMapping };

// ───────────── 관리 ─────────────
// GET /api/users → UserRow[], POST {login, name, title, role, scope, password}, PUT /api/users/:id, POST /api/users/:id/password
// GET /api/audit?q&page → Page<AuditItem>
// GET /api/settings → Settings, PUT /api/settings (일부만 보내도 된다)
// GET /api/notifications → Notice[], POST /api/notifications/read {ids?}
export interface AuditItem { id: number; at: string; user_name: string; action: string; target: string | null; detail: string | null; ip: string | null; /** 누가 무엇을 했는지 한 문장으로 */ text?: string; /** detail을 읽을 수 있게 푼 글 */ detail_text?: string | null }
/** 사용자 목록의 한 줄. 비밀번호는 정해 두었는지만 알린다 */
export interface UserRow extends User {
  scope_label?: string; last_login_at?: string | null; has_password?: boolean;
  /** 역할, 볼 수 있는 법인, 사용 상태를 고친 답에만 온다. 이제 맡을 수 없는데 이 사람 앞으로 남은 열린 알림과 Pool 리스크의 수. 남은 것이 없으면 오지 않는다 */
  left?: { alerts: number; risks: number };
}
export interface Notice { id: number; at: string; kind: string; title: string; body: string | null; link: string | null; read: boolean }
export interface Settings {
  groupName: string;
  /** 알림을 만드는 기간(일) */
  alertWindowDays: number;
  /** 매일 탐지하는 시각 '06:30'. 비우면 끈다 */
  detectAt: string | null;
  /** 다음 자동 점검 일시. 점검할 법인이 없으면 null이고, 자동 점검을 껐거나 예약이 없는 곳(브라우저 데모)에서는 없다 */
  nextDetectAt?: string | null;
  /** 이 심각도 이상이면 담당자에게 알린다 */
  notifySeverity: Severity;
  webhookUrl: string | null;
  /** 언어 모델 사용 여부와 외부로 보내는 범위 */
  llm: { enabled: boolean; sendRows: boolean };
  maskPii: boolean;
}

// ───────────── 데모 ─────────────
// GET /api/demo/live → {id, title, story, done}[]
// POST /api/demo/live {id} → {alerts: AlertItem[]} (새 거래를 넣고 바로 탐지)
// POST /api/demo/reset → NDJSON {t:'progress', done, total, label} | {t:'done'} (관리자만)
export interface LiveItem { id: string; entity_code: string; short_name: string; title: string; story: string; done: boolean }

// 다른 모듈에서 함께 쓰도록 다시 내보낸다
export type { AlertRow, AlertStatus, ChartSpec, Evidence, IndicatorParam, LibraryRisk, ResultSet, Thresholds, User, Verdict };
