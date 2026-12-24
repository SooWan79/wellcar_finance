// 예외형 지표가 어떤 표의 어떤 건을 대표로 가리키는지 정한 약속. 규칙 SQL, 데모 자료의 정답, 근거 조회가 모두 이 표를 따른다.
// 묶음 지표의 대표는 뒤에 자료가 더 들어와도 바뀌지 않는 건(대개 첫 건)으로 정했다. 그래야 알림이 매일 새로 생기지 않는다.
import { TABLE } from '../dict/tables.ts';

export interface RefRule {
  table: string;
  /** 대표로 고르는 건 */
  pick: string;
  /** event_date로 쓰는 날 */
  date: string;
  /**
   * 지금도 이어지는 상태를 보는 지표. 오래전에 시작됐어도 아직 그대로면 알림을 만들고,
   * 상태가 풀리면 기간과 관계없이 닫는다.
   */
  state?: true;
}

const r = (table: string, pick: string, date: string, state?: true): RefRule => ({ table, pick, date, ...(state ? { state } : {}) });

export const REFS: Record<string, RefRule> = {
  'P2P-01': r('payments', '먼저 나간 지급이 있는데 다시 나간 지급(두 번째부터 각각)', '지급일'),
  'P2P-02': r('ap_invoices', '그 송장', '전기일'),
  'P2P-03': r('purchase_orders', '묶음의 첫 발주', '누적 금액이 한도를 넘은 발주일'),
  'P2P-04': r('purchase_orders', '그 발주', '발주일'),
  'P2P-05': r('ap_invoices', '그 송장', '전기일'),
  'P2P-06': r('payments', '그 지급', '지급일'),
  'P2P-07': r('payments', '그 지급', '지급일'),
  'P2P-08': r('vendors', '그 거래처', '지금 계좌로 바꾼 날(변경 이력이 없으면 등록일)', true),
  'P2P-09': r('vendors', '그 거래처', '누적 발주가 기준을 넘은 발주일'),
  'P2P-10': r('payments', '그 지급', '지급일'),
  'P2P-11': r('purchase_orders', '그 발주', '발주일'),
  'P2P-12': r('payments', '그 지급', '지급일'),
  'P2P-13': r('purchase_orders', '그 발주', '발주일'),
  'P2P-14': r('purchase_orders', '그 발주', '발주일'),
  'O2C-01': r('customers', '그 고객', '받지 못한 매출을 날짜순으로 더해 한도를 넘은 매출일', true),
  'O2C-02': r('ar_invoices', '그 매출', '회수 기일 + 연체일 + 1일', true),
  'O2C-03': r('sales_returns', '그 반품', '반품일'),
  'O2C-04': r('sales_orders', '그 수주', '수주일'),
  'O2C-05': r('ar_invoices', '그 매출', '매출일'),
  'O2C-08': r('customers', '그 고객', '받지 못한 매출을 날짜순으로 더해 기준을 넘은 매출일', true),
  'R2R-01': r('journal_entries', '그 전표', '입력일'),
  'R2R-02': r('journal_entries', '그 전표', '입력일'),
  'R2R-03': r('journal_entries', '그 전표', '입력일'),
  'R2R-04': r('journal_entries', '그 전표', '입력일'),
  'R2R-05': r('journal_entries', '그 전표', '입력일'),
  'R2R-06': r('journal_entries', '그 전표', '전기일 + 경과일 + 1일', true),
  'R2R-07': r('fixed_assets', '그 자산', '처분일'),
  'INV-01': r('items', '그 품목(창고 합산, 가장 최근 월말 기준)', '마지막 입출고일 + 기준 일수 + 1일', true),
  'INV-02': r('inventory_adjustments', '그 조정', '조정일'),
  'INV-03': r('items', '그 품목(가장 최근 월말에 음수인 창고가 있는 것)', '가장 최근 월말', true),
  'TRY-01': r('bank_transactions', '그 출금', '거래일'),
  'TRY-02': r('bank_transactions', '그 출금', '거래일'),
  'TRY-03': r('bank_transactions', '그 출금', '거래일'),
  'HRM-01': r('payroll', '그달 급여(월|사번)', '지급일'),
  'HRM-02': r('employees', '같은 계좌를 쓰는 사람 가운데 사번이 가장 앞선 사람', '같은 계좌로 처음 함께 지급된 날', true),
  'HRM-03': r('payroll', '그달 급여(월|사번)', '지급일'),
  'CRD-01': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-02': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-03': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-04': r('card_transactions', '묶음의 첫 건', '사용일'),
  'CRD-05': r('card_transactions', '그달 누적이 처음 한도를 넘은 건', '사용일'),
  'CRD-06': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-07': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-08': r('card_transactions', '그 사용 건', '사용일 + 기준 일수 + 1일', true),
  'CRD-09': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-10': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-11': r('card_transactions', '그 사용 건', '사용일'),
  'CRD-12': r('card_transactions', '그달 그 가맹점의 첫 건', '그달 그 가맹점의 마지막 사용일'),
  'CRD-13': r('card_transactions', '두 건 가운데 나중 건', '사용일'),
  'ITG-01': r('user_accounts', '그 계정', '퇴사일 + 여유 일수 + 1일', true),
  'ITG-02': r('user_accounts', '그 계정(어긋난 권한 쌍이 여럿이어도 한 건)', '두 권한을 함께 갖게 된 날', true),
  'ITG-03': r('user_accounts', '그 계정', '마지막 로그인일(없으면 생성일) + 기준 일수 + 1일', true),
  'ITG-04': r('access_logs', '그 기록', '접속일'),
  'ITG-05': r('access_logs', '그날 그 계정의 첫 실패 기록', '접속일'),
  'CTR-01': r('purchase_orders', '그 발주', '발주일'),
  'CTR-02': r('purchase_orders', '그 발주', '발주일'),
  'CTR-03': r('contracts', '그 계약', '종료일 − 남은 기간', true),
  'CTR-04': r('purchase_orders', '그 발주', '발주일'),
  'CMP-01': r('ap_invoices', '그 송장', '물건을 받은 날 + 기준 일수 + 1일', true),
  'CMP-02': r('vendors', '그 거래처(고객이면 표는 customers)', '마지막 거래일(없으면 등록일)', true),
  'CMP-03': r('purchase_orders', '그 발주', '발주일'),
  'EHS-01': r('safety_incidents', '그 사고', '발생일'),
  'EHS-02': r('safety_inspections', '그 점검', '예정일 + 여유 일수 + 1일', true),
  'SUB-01': r('intercompany_balances', '하위 법인 쪽 행(상하 관계가 아니면 채권을 적은 쪽)', '그달 말일'),
  'SUB-03': r('payments', '그 지급', '지급일'),
};

/** 번호 열이 하나면 그 값, 여럿이면 entity_code를 뺀 열을 열쇠 순서대로 '|'로 잇는다. 예: payroll '2026-11|E1023' */
export function refKey(table: string): string[] {
  return (TABLE[table]?.key ?? []).filter((k) => k !== 'entity_code');
}
/** ref_id를 열쇠 열과 값으로 되돌린다. 맞지 않으면 null */
export function parseRef(table: string, refId: string): Record<string, string> | null {
  const keys = refKey(table);
  if (!keys.length) return null;
  const parts = keys.length === 1 ? [refId] : refId.split('|');
  if (parts.length !== keys.length) return null;
  return Object.fromEntries(keys.map((k, i) => [k, parts[i]]));
}
export const isState = (indicator: string): boolean => REFS[indicator]?.state === true;
