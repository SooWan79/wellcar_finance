// 표준 데이터 사전. DDL, 커넥터 매핑, 대화형 SQL 프롬프트, 화면의 데이터 사전이 모두 이 파일 하나를 본다.
import type { ProcessCode, ValueFormat } from '../types.ts';

export type ColType = 'text' | 'int' | 'num' | 'krw' | 'pct' | 'flag' | 'date' | 'datetime' | 'month';

export interface ColumnDef {
  name: string;
  label: string;
  type: ColType;
  desc?: string;
  /** 질문에서 이 열을 가리키는 다른 말 */
  synonyms?: string[];
  /** 정해진 값 목록 */
  enum?: string[];
  /** 'vendors.vendor_id'처럼 연결되는 열 */
  ref?: string;
  /** 개인정보. 권한이 없으면 가려서 보여 준다 */
  pii?: boolean;
  /** 비어 있으면 안 되는 열(적재 점검에 쓴다) */
  required?: boolean;
}

export type TableGroup = ProcessCode | 'MASTER' | 'RESULT';

export interface TableDef {
  name: string;
  label: string;
  group: TableGroup;
  desc: string;
  synonyms?: string[];
  /** 유일 키. 법인 구분이 있는 표는 entity_code가 맨 앞 */
  key: string[];
  /** 기간 조건에 쓰는 기본 날짜 열 */
  dateColumn?: string;
  /** 금액 합계에 쓰는 기본 열(원화) */
  amountColumn?: string;
  /** 거래 한 건을 사람이 부르는 이름에 쓰는 열 */
  titleColumn?: string;
  columns: ColumnDef[];
  indexes?: string[][];
  /** 화면·질문·에이전트에 드러내지 않는 표 */
  hidden?: boolean;
}

type Opt = Partial<Omit<ColumnDef, 'name' | 'label' | 'type'>>;
const c = (name: string, label: string, type: ColType = 'text', opt: Opt = {}): ColumnDef => ({ name, label, type, ...opt });
const ENT = c('entity_code', '법인코드', 'text', { ref: 'entities.entity_code', required: true, synonyms: ['법인', '회사', '계열사', '자회사'] });
const CUR = c('currency', '통화', 'text', { desc: '거래 통화(KRW, USD, VND 등)' });
const by = (name: string, label: string, opt: Opt = {}): ColumnDef => c(name, label, 'text', { ref: 'employees.emp_id', ...opt });

export const TABLES: TableDef[] = [
  // ───────────── 기준정보 ─────────────
  {
    name: 'entities', label: '법인', group: 'MASTER', desc: '지주사, 국내 계열사, 해외법인 목록', key: ['entity_code'], titleColumn: 'entity_name',
    synonyms: ['회사', '계열사', '해외법인', '자회사'],
    columns: [
      c('entity_code', '법인코드', 'text', { required: true }),
      c('entity_name', '법인명', 'text', { required: true, synonyms: ['회사명', '법인 이름'] }),
      c('short_name', '법인 약칭'),
      c('entity_type', '법인 구분', 'text', { enum: ['HQ', 'DOMESTIC', 'OVERSEAS'], desc: 'HQ 본사(지주), DOMESTIC 국내 계열사, OVERSEAS 해외법인' }),
      c('parent_code', '상위 법인코드', 'text', { ref: 'entities.entity_code' }),
      c('country', '국가코드'),
      c('country_name', '국가', 'text', { synonyms: ['나라', '소재국'] }),
      c('currency', '기준 통화'),
      c('industry', '산업', 'text', { enum: ['MFG', 'CHEM', 'CONST', 'RETAIL', 'PHARMA', 'LOGIS', 'FIN', 'IT', 'HOLD', 'COMMON'] }),
      c('erp_system', 'ERP'),
      c('ownership_pct', '지분율', 'pct'),
      c('timezone', '시간대'),
      c('approval_limit_krw', '전결 한도(원)', 'krw', { desc: '한 건 발주를 부서장이 결정할 수 있는 한도' }),
      c('materiality_krw', '중요성 금액(원)', 'krw'),
      c('status', '운영 상태', 'text', { enum: ['운영', '준비', '중단'] }),
    ],
  },
  {
    name: 'fx_rates', label: '환율', group: 'MASTER', desc: '월평균 환율. 1통화 단위당 원화', key: ['month', 'currency'], dateColumn: 'month',
    columns: [c('month', '월', 'month', { required: true }), c('currency', '통화', 'text', { required: true }), c('rate_krw', '원화 환율', 'num', { required: true })],
  },
  {
    name: 'holidays', label: '휴일', group: 'MASTER', desc: '국가별 공휴일. 주말은 따로 적지 않습니다', key: ['country', 'holiday_date'], dateColumn: 'holiday_date',
    columns: [c('country', '국가코드', 'text', { required: true }), c('holiday_date', '날짜', 'date', { required: true }), c('holiday_name', '휴일 이름', 'text', { synonyms: ['휴일명', '공휴일명'] })],
  },
  {
    name: 'departments', label: '부서', group: 'MASTER', desc: '법인별 부서', key: ['entity_code', 'dept_code'], titleColumn: 'dept_name',
    columns: [ENT, c('dept_code', '부서코드', 'text', { required: true }), c('dept_name', '부서명', 'text', { synonyms: ['팀', '부서'] }), c('division', '본부')],
  },
  {
    name: 'employees', label: '임직원', group: 'HRM', desc: '재직자, 휴직자, 퇴직자를 모두 포함한 인사 기준정보', key: ['entity_code', 'emp_id'], titleColumn: 'emp_name',
    synonyms: ['직원', '사원', '인원'],
    columns: [
      ENT, c('emp_id', '사번', 'text', { required: true }), c('emp_name', '이름', 'text', { required: true, synonyms: ['직원명', '성명', '사원'] }),
      c('dept_code', '부서코드', 'text', { ref: 'departments.dept_code' }), c('position', '직급', 'text', { enum: ['사원', '대리', '과장', '차장', '부장', '임원'] }),
      c('job', '직무'), c('hire_date', '입사일', 'date'), c('resign_date', '퇴사일', 'date', { synonyms: ['퇴직일'] }),
      c('status', '재직 상태', 'text', { enum: ['재직', '휴직', '퇴직'] }),
      c('bank_account', '급여 계좌', 'text', { pii: true }), c('phone', '전화번호', 'text', { pii: true }), c('home_area', '거주 지역'), c('email', '이메일', 'text', { pii: true }),
    ],
    indexes: [['entity_code', 'bank_account']],
  },
  {
    name: 'vendors', label: '거래처(매입)', group: 'P2P', desc: '물건이나 용역을 사 오는 거래처 기준정보', key: ['entity_code', 'vendor_id'], titleColumn: 'vendor_name',
    synonyms: ['공급업체', '협력사', '벤더', '매입처', '납품업체', '거래처'],
    columns: [
      ENT, c('vendor_id', '거래처코드', 'text', { required: true }), c('vendor_name', '거래처명', 'text', { required: true, synonyms: ['업체명', '협력사명', '공급업체'] }),
      c('biz_no', '사업자번호', 'text', { desc: '해외 거래처는 현지 세무등록번호' }), c('ceo_name', '대표자'), c('country', '국가코드'),
      c('bank_name', '은행'), c('bank_account', '계좌번호', 'text', { pii: true }), c('account_holder', '예금주'),
      c('address', '주소'), c('phone', '전화번호', 'text', { pii: true }),
      c('created_date', '등록일', 'date', { synonyms: ['거래 개시일'] }), by('created_by', '등록자'),
      c('status', '거래 상태', 'text', { enum: ['정상', '거래중지', '휴업', '폐업'] }), c('category', '거래처 유형', 'text', { enum: ['원자재', '부품', '설비', '용역', '물류', '공사', 'MRO', '광고', 'IT'] }),
      c('related_party', '특수관계자 여부', 'flag'), c('payment_terms_days', '지급 조건(일)', 'int'), c('subcontract', '하도급 거래 여부', 'flag'),
    ],
    indexes: [['entity_code', 'bank_account'], ['biz_no']],
  },
  {
    name: 'vendor_changes', label: '거래처 변경 이력', group: 'P2P', desc: '거래처 계좌, 주소, 대표자, 지급 조건을 바꾼 기록', key: ['entity_code', 'change_id'], dateColumn: 'changed_at',
    columns: [
      ENT, c('change_id', '변경번호', 'text', { required: true }), c('vendor_id', '거래처코드', 'text', { ref: 'vendors.vendor_id' }),
      c('changed_at', '변경 일시', 'datetime'), c('field', '바꾼 항목', 'text', { enum: ['계좌번호', '주소', '대표자', '지급조건', '전화번호'] }),
      c('old_value', '바꾸기 전', 'text', { pii: true }), c('new_value', '바꾼 뒤', 'text', { pii: true }), by('changed_by', '변경자'), by('approved_by', '승인자'),
    ],
    indexes: [['entity_code', 'vendor_id', 'changed_at']],
  },
  {
    name: 'customers', label: '고객(매출처)', group: 'O2C', desc: '물건이나 용역을 파는 고객 기준정보', key: ['entity_code', 'customer_id'], titleColumn: 'customer_name',
    synonyms: ['매출처', '고객사', '바이어'],
    columns: [
      ENT, c('customer_id', '고객코드', 'text', { required: true }), c('customer_name', '고객명', 'text', { required: true, synonyms: ['매출처명', '고객사'] }),
      c('biz_no', '사업자번호'), c('country', '국가코드'), c('created_date', '등록일', 'date'), c('credit_limit_krw', '여신 한도(원)', 'krw'),
      c('credit_grade', '신용 등급', 'text', { enum: ['A', 'B', 'C', 'D', 'E'] }), c('related_party', '특수관계자 여부', 'flag'),
      c('status', '거래 상태', 'text', { enum: ['정상', '거래중지', '휴업', '폐업'] }), c('payment_terms_days', '회수 조건(일)', 'int'),
    ],
  },
  {
    name: 'items', label: '품목', group: 'INV', desc: '원자재, 부품, 제품, 상품 기준정보', key: ['entity_code', 'item_code'], titleColumn: 'item_name', synonyms: ['자재', '제품', '상품'],
    columns: [
      ENT, c('item_code', '품목코드', 'text', { required: true }), c('item_name', '품목명', 'text', { synonyms: ['제품명', '자재명'] }),
      c('item_group', '품목군', 'text', { enum: ['원자재', '부품', '반제품', '제품', '상품', '소모품', '용역'] }), c('unit', '단위'), c('std_cost_krw', '표준원가(원)', 'krw'),
    ],
  },
  {
    name: 'accounts', label: '계정과목', group: 'R2R', desc: '공통 계정과목', key: ['account_code'], titleColumn: 'account_name',
    columns: [c('account_code', '계정코드', 'text', { required: true }), c('account_name', '계정과목명'), c('account_type', '계정 구분', 'text', { enum: ['자산', '부채', '자본', '수익', '비용'] })],
  },
  {
    name: 'watchlist', label: '제재와 주의 명단', group: 'CMP', desc: '거래 전에 확인해야 하는 제재 대상과 사내 주의 거래처', key: ['list_id'], titleColumn: 'party_name',
    columns: [c('list_id', '명단번호', 'text', { required: true }), c('party_name', '이름'), c('country', '국가코드'), c('reason', '등재 사유', 'text', { enum: ['수출통제', '제재', '거래주의', '소송'] }), c('listed_date', '등재일', 'date')],
  },
  {
    name: 'sod_rules', label: '직무분리 규칙', group: 'ITG', desc: '한 사람이 함께 가지면 안 되는 권한 조합', key: ['rule_id'],
    columns: [c('rule_id', '규칙번호', 'text', { required: true }), c('role_a', '권한 1'), c('role_b', '권한 2'), c('risk_desc', '겹치면 생기는 일')],
  },
  // ───────────── 구매와 지급 ─────────────
  {
    name: 'purchase_orders', label: '발주', group: 'P2P', desc: '구매 발주서. 한 행이 발주 한 건', key: ['entity_code', 'po_no'], dateColumn: 'po_date', amountColumn: 'amount_krw',
    synonyms: ['구매오더', '구매 발주', 'PO', '구매'],
    columns: [
      ENT, c('po_no', '발주번호', 'text', { required: true }), c('po_date', '발주일', 'date', { required: true }), c('vendor_id', '거래처코드', 'text', { ref: 'vendors.vendor_id', required: true }),
      c('item_code', '품목코드', 'text', { ref: 'items.item_code' }), c('qty', '수량', 'num'), c('unit_price', '단가', 'num', { desc: '거래 통화 기준' }),
      c('amount', '금액(거래 통화)', 'num'), CUR, c('amount_krw', '발주금액(원)', 'krw', { synonyms: ['구매금액', '발주액', '구매액'] }),
      c('dept_code', '요청 부서', 'text', { ref: 'departments.dept_code' }), by('requester_id', '요청자'), by('approver_id', '승인자'), c('approved_at', '승인 일시', 'datetime'),
      c('contract_method', '계약 방식', 'text', { enum: ['경쟁입찰', '수의계약', '단가계약'], synonyms: ['입찰 방식'] }), c('bid_count', '입찰 참여 업체 수', 'int'),
      c('contract_no', '계약번호', 'text', { ref: 'contracts.contract_no' }), c('delivery_due', '납기일', 'date'), c('status', '발주 상태', 'text', { enum: ['발주', '입고완료', '취소'] }),
    ],
    indexes: [['entity_code', 'vendor_id', 'po_date'], ['entity_code', 'po_date']],
  },
  {
    name: 'goods_receipts', label: '입고', group: 'P2P', desc: '발주한 물건을 받고 검수한 기록', key: ['entity_code', 'gr_no'], dateColumn: 'gr_date', synonyms: ['검수', '납품'],
    columns: [
      ENT, c('gr_no', '입고번호', 'text', { required: true }), c('po_no', '발주번호', 'text', { ref: 'purchase_orders.po_no' }), c('vendor_id', '거래처코드', 'text', { ref: 'vendors.vendor_id' }),
      c('gr_date', '입고일', 'date'), c('item_code', '품목코드', 'text', { ref: 'items.item_code' }), c('qty', '입고 수량', 'num'), by('inspected_by', '검수자'),
      c('result', '검수 결과', 'text', { enum: ['합격', '조건부', '불합격'] }), c('defect_qty', '불량 수량', 'num'),
    ],
    indexes: [['entity_code', 'po_no', 'gr_date'], ['entity_code', 'gr_date']],
  },
  {
    name: 'ap_invoices', label: '매입 송장', group: 'P2P', desc: '거래처가 청구한 세금계산서와 송장', key: ['entity_code', 'invoice_id'], dateColumn: 'posting_date', amountColumn: 'amount_krw',
    synonyms: ['세금계산서', '인보이스', '매입', '청구서', '송장'],
    columns: [
      ENT, c('invoice_id', '송장 전표번호', 'text', { required: true }), c('vendor_id', '거래처코드', 'text', { ref: 'vendors.vendor_id', required: true }),
      c('vendor_invoice_no', '거래처 송장번호', 'text', { synonyms: ['세금계산서 번호', '인보이스 번호'] }), c('po_no', '발주번호', 'text', { ref: 'purchase_orders.po_no', desc: '발주 없이 들어온 송장은 비어 있다' }),
      c('invoice_date', '작성일', 'date'), c('posting_date', '전기일', 'date', { desc: '장부에 올린 날' }), c('due_date', '지급 기일', 'date'),
      c('qty', '청구 수량', 'num'), c('unit_price', '청구 단가', 'num'), c('supply_amount', '공급가액', 'num'), c('vat_amount', '세액', 'num'), c('amount', '합계(거래 통화)', 'num'), CUR,
      c('amount_krw', '송장금액(원)', 'krw', { synonyms: ['매입금액', '매입액'] }), c('description', '적요'), by('created_by', '작성자'), by('approved_by', '승인자'),
      c('status', '지급 상태', 'text', { enum: ['미지급', '지급완료', '보류'] }),
    ],
    indexes: [['entity_code', 'vendor_id', 'posting_date'], ['entity_code', 'po_no'], ['entity_code', 'vendor_invoice_no']],
  },
  {
    name: 'payments', label: '지급', group: 'P2P', desc: '거래처에 돈을 보낸 기록', key: ['entity_code', 'payment_id'], dateColumn: 'paid_at', amountColumn: 'amount_krw',
    synonyms: ['대금 지급', '송금', '지출', '이체'],
    columns: [
      ENT, c('payment_id', '지급번호', 'text', { required: true }), c('invoice_id', '송장 전표번호', 'text', { ref: 'ap_invoices.invoice_id' }), c('vendor_id', '거래처코드', 'text', { ref: 'vendors.vendor_id' }),
      c('paid_at', '지급 일시', 'datetime', { required: true }), c('amount', '금액(거래 통화)', 'num'), CUR, c('amount_krw', '지급금액(원)', 'krw', { synonyms: ['지급액', '송금액'] }),
      c('payee_name', '받는 사람'), c('payee_bank', '받는 은행'), c('payee_account', '받는 계좌', 'text', { pii: true }), c('method', '지급 방법', 'text', { enum: ['계좌이체', '어음', '현금', '카드'] }),
      by('created_by', '작성자'), by('approved_by', '승인자'), c('approved_at', '승인 일시', 'datetime'), c('memo', '메모'),
    ],
    indexes: [['entity_code', 'vendor_id', 'paid_at'], ['entity_code', 'invoice_id'], ['entity_code', 'paid_at']],
  },
  // ───────────── 매출과 채권 ─────────────
  {
    name: 'sales_orders', label: '수주', group: 'O2C', desc: '고객에게서 받은 주문', key: ['entity_code', 'so_no'], dateColumn: 'so_date', amountColumn: 'amount_krw', synonyms: ['판매오더', '주문'],
    columns: [
      ENT, c('so_no', '수주번호', 'text', { required: true }), c('so_date', '수주일', 'date'), c('customer_id', '고객코드', 'text', { ref: 'customers.customer_id' }), c('item_code', '품목코드', 'text', { ref: 'items.item_code' }),
      c('qty', '수량', 'num'), c('list_price', '정가', 'num'), c('unit_price', '판매 단가', 'num'), c('discount_pct', '할인율', 'pct'), c('amount', '금액(거래 통화)', 'num'), CUR,
      c('amount_krw', '수주금액(원)', 'krw', { synonyms: ['수주액', '주문금액'] }), by('salesperson_id', '영업 담당자'), by('approver_id', '승인자'), c('status', '수주 상태', 'text', { enum: ['접수', '출하완료', '취소'] }),
    ],
    indexes: [['entity_code', 'customer_id', 'so_date']],
  },
  {
    name: 'ar_invoices', label: '매출과 채권', group: 'O2C', desc: '출하하고 매출로 잡은 건과 수금 상태', key: ['entity_code', 'ar_id'], dateColumn: 'revenue_date', amountColumn: 'amount_krw',
    synonyms: ['매출', '매출채권', '미수금', '외상매출금', '채권'],
    columns: [
      ENT, c('ar_id', '매출 전표번호', 'text', { required: true }), c('so_no', '수주번호', 'text', { ref: 'sales_orders.so_no' }), c('customer_id', '고객코드', 'text', { ref: 'customers.customer_id' }),
      c('ship_date', '출하일', 'date', { synonyms: ['선적일'] }), c('revenue_date', '매출 인식일', 'date', { synonyms: ['매출일'] }), c('due_date', '회수 기일', 'date'), c('amount', '금액(거래 통화)', 'num'), CUR,
      c('amount_krw', '매출금액(원)', 'krw', { synonyms: ['매출액', '매출'] }), c('collected_krw', '수금액(원)', 'krw'), c('collected_date', '수금일', 'date'),
      c('status', '수금 상태', 'text', { enum: ['미수', '부분수금', '완납'] }), c('bl_no', '선하증권 번호'),
    ],
    indexes: [['entity_code', 'customer_id', 'revenue_date'], ['entity_code', 'due_date']],
  },
  {
    name: 'sales_returns', label: '매출 반품', group: 'O2C', desc: '매출로 잡은 뒤 되돌아온 건', key: ['entity_code', 'return_id'], dateColumn: 'return_date', amountColumn: 'amount_krw', synonyms: ['반품', '매출 취소'],
    columns: [
      ENT, c('return_id', '반품번호', 'text', { required: true }), c('ar_id', '매출 전표번호', 'text', { ref: 'ar_invoices.ar_id' }), c('customer_id', '고객코드', 'text', { ref: 'customers.customer_id' }),
      c('return_date', '반품일', 'date'), c('amount_krw', '반품금액(원)', 'krw'), c('reason', '반품 사유'),
    ],
    indexes: [['entity_code', 'ar_id']],
  },
  // ───────────── 결산과 회계 ─────────────
  {
    name: 'journal_entries', label: '전표', group: 'R2R', desc: '회계 전표. 한 행에 차변 계정과 대변 계정이 하나씩 있다', key: ['entity_code', 'je_no'], dateColumn: 'posting_date', amountColumn: 'amount_krw', synonyms: ['회계전표', '분개'],
    columns: [
      ENT, c('je_no', '전표번호', 'text', { required: true }), c('posting_date', '전기일', 'date', { desc: '회계 기간이 정해지는 날짜' }), c('entry_at', '입력 일시', 'datetime', { desc: '실제로 입력한 시각(현지 시간)' }),
      c('account_debit', '차변 계정', 'text', { ref: 'accounts.account_code' }), c('account_credit', '대변 계정', 'text', { ref: 'accounts.account_code' }), c('amount_krw', '전표금액(원)', 'krw'),
      c('description', '적요'), c('source', '입력 방식', 'text', { enum: ['수기', '자동', '반제'] }), by('created_by', '작성자'), by('approved_by', '승인자'),
      c('is_reversal', '역분개 여부', 'flag'), c('cleared_date', '정리일', 'date', { desc: '가지급금처럼 나중에 정리하는 전표의 정리일' }), c('ref_no', '원천 전표번호'),
    ],
    indexes: [['entity_code', 'posting_date'], ['entity_code', 'source', 'posting_date']],
  },
  {
    name: 'monthly_financials', label: '월별 재무', group: 'R2R', desc: '법인별 월 손익과 재무상태 요약', key: ['entity_code', 'month'], dateColumn: 'month', amountColumn: 'revenue_krw', synonyms: ['손익', '재무제표', '실적', '영업이익'],
    columns: [
      ENT, c('month', '월', 'month', { required: true }), c('revenue_krw', '매출액(원)', 'krw', { synonyms: ['매출'] }), c('cogs_krw', '매출원가(원)', 'krw'), c('sga_krw', '판매관리비(원)', 'krw', { synonyms: ['판관비'] }),
      c('operating_profit_krw', '영업이익(원)', 'krw'), c('net_income_krw', '순이익(원)', 'krw'), c('current_assets_krw', '유동자산(원)', 'krw'), c('current_liabilities_krw', '유동부채(원)', 'krw'),
      c('total_liabilities_krw', '부채 총계(원)', 'krw'), c('equity_krw', '자본 총계(원)', 'krw'), c('cash_krw', '현금성 자산(원)', 'krw'), c('closed_date', '결산 마감일', 'date', { desc: '그 달 결산을 실제로 끝낸 날' }),
    ],
  },
  {
    name: 'fixed_assets', label: '고정자산', group: 'R2R', desc: '유형자산 취득과 처분', key: ['entity_code', 'asset_id'], dateColumn: 'acquired_date', amountColumn: 'acquired_cost_krw', titleColumn: 'asset_name', synonyms: ['유형자산', '설비'],
    columns: [
      ENT, c('asset_id', '자산번호', 'text', { required: true }), c('asset_name', '자산명'), c('category', '자산 구분', 'text', { enum: ['기계장치', '차량', '비품', '건물', '소프트웨어'] }), c('acquired_date', '취득일', 'date'),
      c('acquired_cost_krw', '취득원가(원)', 'krw'), c('book_value_krw', '장부가액(원)', 'krw', { desc: '처분한 자산은 처분 직전 장부가액' }), c('disposed_date', '처분일', 'date'), c('disposal_price_krw', '처분금액(원)', 'krw'), c('disposed_to', '사 간 곳'), by('approved_by', '승인자'),
    ],
  },
  {
    name: 'project_monthly', label: '공사 진행', group: 'R2R', desc: '공사나 프로젝트별 월 진행률과 원가', key: ['entity_code', 'project_code', 'month'], dateColumn: 'month', amountColumn: 'revenue_to_date_krw', titleColumn: 'project_name', synonyms: ['프로젝트', '공사', '현장'],
    columns: [
      ENT, c('project_code', '공사코드', 'text', { required: true }), c('project_name', '공사명'), c('month', '월', 'month', { required: true }), c('contract_amount_krw', '도급금액(원)', 'krw'), c('est_total_cost_krw', '총 예정원가(원)', 'krw'),
      c('cost_to_date_krw', '누적 원가(원)', 'krw'), c('revenue_to_date_krw', '누적 매출(원)', 'krw'), c('billed_to_date_krw', '누적 청구(원)', 'krw'), c('progress_pct', '진행률', 'pct'),
    ],
  },
  // ───────────── 재고와 생산 ─────────────
  {
    name: 'inventory_balances', label: '재고 잔액', group: 'INV', desc: '월말 품목별 재고', key: ['entity_code', 'month', 'item_code', 'warehouse'], dateColumn: 'month', amountColumn: 'value_krw', synonyms: ['재고', '재고자산'],
    columns: [
      ENT, c('month', '월', 'month', { required: true }), c('item_code', '품목코드', 'text', { ref: 'items.item_code', required: true }), c('warehouse', '창고', 'text', { required: true }), c('qty', '수량', 'num'), c('value_krw', '재고금액(원)', 'krw'),
      c('last_movement_date', '마지막 입출고일', 'date'),
    ],
  },
  {
    name: 'inventory_adjustments', label: '재고 조정', group: 'INV', desc: '실사 차이, 폐기, 파손으로 재고를 고친 기록', key: ['entity_code', 'adj_id'], dateColumn: 'adj_date', amountColumn: 'value_krw', synonyms: ['재고 폐기', '실사 차이'],
    columns: [
      ENT, c('adj_id', '조정번호', 'text', { required: true }), c('adj_date', '조정일', 'date'), c('item_code', '품목코드', 'text', { ref: 'items.item_code' }), c('warehouse', '창고'), c('qty_diff', '조정 수량', 'num', { desc: '줄이면 음수' }),
      c('value_krw', '조정금액(원)', 'krw', { desc: '줄이면 음수' }), c('reason', '조정 사유', 'text', { enum: ['실사차이', '폐기', '파손', '샘플', '단위오류'] }), by('created_by', '작성자'), by('approved_by', '승인자'),
    ],
  },
  {
    name: 'production_orders', label: '생산', group: 'INV', desc: '생산 지시와 양품과 불량 수량', key: ['entity_code', 'prod_no'], dateColumn: 'prod_date', synonyms: ['생산 실적', '불량'],
    columns: [
      ENT, c('prod_no', '생산번호', 'text', { required: true }), c('prod_date', '생산일', 'date'), c('item_code', '품목코드', 'text', { ref: 'items.item_code' }), c('line', '라인'), c('planned_qty', '계획 수량', 'num'), c('good_qty', '양품 수량', 'num'), c('defect_qty', '불량 수량', 'num'),
    ],
  },
  {
    name: 'quality_claims', label: '품질 클레임', group: 'INV', desc: '고객이 제기한 품질 문제', key: ['entity_code', 'claim_id'], dateColumn: 'claim_date', amountColumn: 'claim_amount_krw', synonyms: ['클레임', '불만'],
    columns: [
      ENT, c('claim_id', '클레임번호', 'text', { required: true }), c('claim_date', '접수일', 'date'), c('customer_id', '고객코드', 'text', { ref: 'customers.customer_id' }), c('item_code', '품목코드', 'text', { ref: 'items.item_code' }), c('claim_amount_krw', '클레임 금액(원)', 'krw'), c('cause', '원인'), c('status', '처리 상태', 'text', { enum: ['접수', '조사중', '보상완료', '기각'] }),
    ],
  },
  // ───────────── 자금 ─────────────
  {
    name: 'bank_transactions', label: '은행 거래', group: 'TRY', desc: '은행에서 받은 입출금 내역', key: ['entity_code', 'txn_id'], dateColumn: 'txn_at', amountColumn: 'amount_krw', synonyms: ['입출금', '계좌 거래', '펌뱅킹'],
    columns: [
      ENT, c('txn_id', '거래번호', 'text', { required: true }), c('txn_at', '거래 일시', 'datetime'), c('bank_name', '은행'), c('account_no', '법인 계좌'), c('direction', '입출금', 'text', { enum: ['입금', '출금'] }), c('amount_krw', '거래금액(원)', 'krw'),
      c('counterparty_name', '상대 이름'), c('counterparty_account', '상대 계좌', 'text', { pii: true }), by('initiated_by', '이체 등록자'), by('approved_by', '이체 승인자'), c('memo', '메모'), c('payment_id', '지급번호', 'text', { ref: 'payments.payment_id', desc: 'ERP 지급과 이어지면 그 번호' }),
    ],
    indexes: [['entity_code', 'txn_at'], ['entity_code', 'payment_id']],
  },
  {
    name: 'fx_exposures', label: '외화 노출', group: 'TRY', desc: '통화별 외화 순노출액과 헤지 금액', key: ['entity_code', 'month', 'currency'], dateColumn: 'month', amountColumn: 'exposure_krw', synonyms: ['환노출', '환위험', '헤지'],
    columns: [ENT, c('month', '월', 'month', { required: true }), c('currency', '통화', 'text', { required: true }), c('exposure_krw', '순노출액(원)', 'krw'), c('hedged_krw', '헤지 금액(원)', 'krw')],
  },
  // ───────────── 인사와 급여 ─────────────
  {
    name: 'payroll', label: '급여', group: 'HRM', desc: '월별 급여 지급', key: ['entity_code', 'month', 'emp_id'], dateColumn: 'month', amountColumn: 'gross_pay_krw', synonyms: ['월급', '인건비', '연장근로'],
    columns: [
      ENT, c('month', '월', 'month', { required: true }), c('emp_id', '사번', 'text', { ref: 'employees.emp_id', required: true }), c('base_pay_krw', '기본급(원)', 'krw'), c('overtime_hours', '연장근로 시간', 'num', { synonyms: ['야근 시간', '초과근무'] }), c('overtime_pay_krw', '연장수당(원)', 'krw'),
      c('gross_pay_krw', '급여 총액(원)', 'krw', { synonyms: ['급여액'] }), c('bank_account', '입금 계좌', 'text', { pii: true }), c('pay_date', '지급일', 'date'),
    ],
    indexes: [['entity_code', 'bank_account']],
  },
  {
    name: 'leaves', label: '휴가', group: 'HRM', desc: '승인된 휴가와 휴직', key: ['entity_code', 'leave_id'], dateColumn: 'start_date', synonyms: ['연차', '휴직'],
    columns: [ENT, c('leave_id', '휴가번호', 'text', { required: true }), c('emp_id', '사번', 'text', { ref: 'employees.emp_id' }), c('leave_type', '휴가 종류', 'text', { enum: ['연차', '병가', '경조', '육아휴직', '휴직'] }), c('start_date', '시작일', 'date'), c('end_date', '종료일', 'date')],
    indexes: [['entity_code', 'emp_id', 'start_date']],
  },
  {
    name: 'business_trips', label: '출장', group: 'HRM', desc: '승인된 국내외 출장', key: ['entity_code', 'trip_id'], dateColumn: 'start_date', synonyms: ['해외출장'],
    columns: [ENT, c('trip_id', '출장번호', 'text', { required: true }), c('emp_id', '사번', 'text', { ref: 'employees.emp_id' }), c('country', '국가코드'), c('city', '도시'), c('purpose', '출장 목적'), c('start_date', '시작일', 'date'), c('end_date', '종료일', 'date')],
    indexes: [['entity_code', 'emp_id', 'start_date']],
  },
  // ───────────── 법인카드 ─────────────
  {
    name: 'cards', label: '법인카드', group: 'CRD', desc: '발급한 법인카드', key: ['entity_code', 'card_id'], synonyms: ['카드'],
    columns: [ENT, c('card_id', '카드번호', 'text', { required: true, desc: '가운데를 가린 번호' }), c('emp_id', '사용자 사번', 'text', { ref: 'employees.emp_id' }), c('card_type', '카드 구분', 'text', { enum: ['개인형', '공용'] }), c('issued_date', '발급일', 'date'), c('monthly_limit_krw', '월 한도(원)', 'krw'), c('status', '카드 상태', 'text', { enum: ['사용', '정지', '해지'] })],
    indexes: [['entity_code', 'emp_id']],
  },
  {
    name: 'card_transactions', label: '법인카드 사용', group: 'CRD', desc: '카드사에서 받은 승인과 매입 내역과 사내 정산 정보', key: ['entity_code', 'txn_id'], dateColumn: 'used_at', amountColumn: 'amount_krw', titleColumn: 'merchant_name',
    synonyms: ['법인카드', '카드 사용', '카드 결제', '카드 내역', '경비', '접대비', '회식'],
    columns: [
      ENT, c('txn_id', '승인번호', 'text', { required: true }), c('card_id', '카드번호', 'text', { ref: 'cards.card_id' }), c('emp_id', '사용자 사번', 'text', { ref: 'employees.emp_id' }), c('used_at', '사용 일시', 'datetime', { required: true, synonyms: ['결제 일시', '사용일'] }),
      c('merchant_name', '가맹점', 'text', { synonyms: ['가맹점명', '상호'] }), c('merchant_biz_no', '가맹점 사업자번호'),
      c('merchant_category', '업종', 'text', { enum: ['일반음식점', '카페', '유흥주점', '노래연습장', '골프장', '사우나와 마사지', '숙박', '항공', '택시와 대중교통', '주유', '마트', '편의점', '백화점', '상품권', '온라인쇼핑', '사무용품', '병원과 약국', '귀금속', '주차', '통신', '소프트웨어', '택배와 물류'], synonyms: ['가맹점 업종'] }),
      c('country', '사용 국가'), c('city', '사용 도시'), c('amount', '금액(현지 통화)', 'num'), CUR, c('amount_krw', '사용금액(원)', 'krw', { synonyms: ['카드 금액', '사용액', '결제액'] }),
      c('approval_status', '승인 구분', 'text', { enum: ['승인', '취소'] }), c('purpose', '사용 목적', 'text', { enum: ['접대비', '회의비', '복리후생비', '여비교통비', '소모품비', '통신비', '차량유지비', '교육훈련비', '미정산'] }), c('memo', '정산 메모'),
      c('attendees', '참석자 수', 'int'), c('receipt_attached', '영수증 첨부', 'flag'), c('settlement_status', '정산 상태', 'text', { enum: ['정산완료', '미정산', '반려'] }), c('settled_date', '정산일', 'date'),
    ],
    indexes: [['entity_code', 'emp_id', 'used_at'], ['entity_code', 'used_at'], ['entity_code', 'merchant_name']],
  },
  // ───────────── IT와 보안 ─────────────
  {
    name: 'user_accounts', label: '시스템 계정', group: 'ITG', desc: '업무 시스템 로그인 계정', key: ['entity_code', 'account_id'], synonyms: ['계정', '아이디', 'ID'],
    columns: [ENT, c('account_id', '계정', 'text', { required: true }), c('emp_id', '사번', 'text', { ref: 'employees.emp_id' }), c('system_name', '시스템', 'text', { enum: ['ERP', '그룹웨어', '고객정보', '설계도면', '급여'] }), c('privilege', '권한 구분', 'text', { enum: ['일반', '특권'] }), c('created_date', '생성일', 'date'), c('last_login_date', '마지막 로그인', 'date'), c('status', '계정 상태', 'text', { enum: ['활성', '잠금', '삭제'] })],
    indexes: [['entity_code', 'emp_id']],
  },
  {
    name: 'user_roles', label: '계정별 권한', group: 'ITG', desc: '계정에 준 업무 권한', key: ['entity_code', 'account_id', 'role_name'], synonyms: ['권한'],
    columns: [ENT, c('account_id', '계정', 'text', { ref: 'user_accounts.account_id', required: true }), c('role_name', '권한', 'text', { required: true, enum: ['거래처등록', '발주작성', '발주승인', '송장입력', '지급실행', '전표작성', '전표승인', '급여마스터', '급여지급', '재고조정', '조회'] }), c('granted_date', '부여일', 'date'), by('granted_by', '부여자')],
  },
  {
    name: 'access_logs', label: '접속과 다운로드 기록', group: 'ITG', desc: '로그인 실패, 대량 다운로드처럼 눈여겨볼 접속 기록', key: ['entity_code', 'log_id'], dateColumn: 'accessed_at', synonyms: ['로그', '접속 기록', '다운로드'],
    columns: [ENT, c('log_id', '기록번호', 'text', { required: true }), c('account_id', '계정', 'text', { ref: 'user_accounts.account_id' }), c('emp_id', '사번', 'text', { ref: 'employees.emp_id' }), c('accessed_at', '접속 일시', 'datetime'), c('system_name', '시스템'), c('action', '행동', 'text', { enum: ['로그인', '로그인실패', '다운로드', '권한변경'] }), c('record_count', '조회와 반출 건수', 'int'), c('ip_address', 'IP 주소', 'text', { pii: true })],
    indexes: [['entity_code', 'accessed_at'], ['entity_code', 'emp_id', 'accessed_at']],
  },
  // ───────────── 계약·안전 ─────────────
  {
    name: 'contracts', label: '계약', group: 'CTR', desc: '거래처와 맺은 계약', key: ['entity_code', 'contract_no'], dateColumn: 'start_date', amountColumn: 'amount_krw', titleColumn: 'title', synonyms: ['계약서'],
    columns: [
      ENT, c('contract_no', '계약번호', 'text', { required: true }), c('vendor_id', '거래처코드', 'text', { ref: 'vendors.vendor_id' }), c('title', '계약명'), c('contract_type', '계약 유형', 'text', { enum: ['단가계약', '공사도급', '용역', '임대차', '물품공급'] }), c('item_code', '품목코드', 'text', { ref: 'items.item_code' }),
      c('unit_price', '계약 단가', 'num'), CUR, c('amount_krw', '계약금액(원)', 'krw'), c('signed_date', '체결일', 'date'), c('start_date', '시작일', 'date'), c('end_date', '만료일', 'date'), c('auto_renew', '자동 갱신 여부', 'flag'), by('owner_id', '담당자'), c('status', '계약 상태', 'text', { enum: ['유효', '만료', '해지'] }),
    ],
    indexes: [['entity_code', 'vendor_id']],
  },
  {
    name: 'safety_incidents', label: '안전사고', group: 'EHS', desc: '사업장에서 난 사고와 아차사고', key: ['entity_code', 'incident_id'], dateColumn: 'occurred_at', synonyms: ['산업재해', '재해', '사고'],
    columns: [ENT, c('incident_id', '사고번호', 'text', { required: true }), c('occurred_at', '발생 일시', 'datetime'), c('site', '사업장'), c('severity', '사고 등급', 'text', { enum: ['아차사고', '경상', '휴업재해', '중대재해'] }), c('lost_days', '휴업일수', 'int'), c('cause', '원인', 'text', { enum: ['추락', '끼임', '충돌', '화학물질', '전기', '넘어짐', '화재'] }), c('reported_date', '보고일', 'date'), c('status', '조치 상태', 'text', { enum: ['조사중', '개선중', '완료'] })],
  },
  {
    name: 'safety_inspections', label: '안전 점검', group: 'EHS', desc: '사업장별 정기 안전 점검 계획과 결과', key: ['entity_code', 'inspection_id'], dateColumn: 'planned_date',
    columns: [ENT, c('inspection_id', '점검번호', 'text', { required: true }), c('site', '사업장'), c('planned_date', '점검 예정일', 'date'), c('done_date', '점검 완료일', 'date'), by('inspector_id', '점검자'), c('findings', '지적 건수', 'int')],
  },
  // ───────────── 자회사 관리 ─────────────
  {
    name: 'intercompany_balances', label: '내부거래 잔액', group: 'SUB', desc: '계열사끼리 주고받을 돈. 같은 거래를 양쪽 장부에서 각각 적는다', key: ['entity_code', 'month', 'counterparty_code', 'side'], dateColumn: 'month', amountColumn: 'amount_krw', synonyms: ['내부거래', '계열사 거래', '관계사 채권채무'],
    columns: [ENT, c('month', '월', 'month', { required: true }), c('counterparty_code', '상대 법인코드', 'text', { ref: 'entities.entity_code', required: true }), c('side', '채권 채무 구분', 'text', { enum: ['채권', '채무'], required: true }), c('amount_krw', '잔액(원)', 'krw')],
  },
  // ───────────── 탐지 결과 ─────────────
  {
    name: 'risk_alerts', label: '리스크 알림', group: 'RESULT', desc: 'Rule 지표, AI 탐지, 증빙 대사에서 나온 알림과 처리 상태', key: ['alert_id'], dateColumn: 'event_date', amountColumn: 'amount_krw', titleColumn: 'title',
    synonyms: ['알림', '이상거래', '예외', '위반', '리스크 건', '적발'],
    columns: [
      c('alert_id', '알림번호', 'text', { required: true }), ENT, c('source', '탐지 방법', 'text', { enum: ['RULE', 'AI', 'DOC', 'MANUAL'], desc: 'RULE Rule 지표, AI AI 탐지, DOC 증빙 대사, MANUAL 직접 등록' }), c('indicator_id', '지표나 탐지기 번호'), c('indicator_name', '지표 이름', 'text', { synonyms: ['지표', '리스크 지표', '탐지 유형'] }),
      c('process', '업무 프로세스', 'text', { enum: ['P2P', 'O2C', 'R2R', 'INV', 'TRY', 'HRM', 'CRD', 'ITG', 'CTR', 'CMP', 'EHS', 'SUB'], desc: 'P2P 구매와 지급, O2C 매출과 채권, R2R 결산과 회계, INV 재고와 생산, TRY 자금, HRM 인사와 급여, CRD 법인카드, ITG IT와 보안, CTR 계약, CMP 준법, EHS 안전, SUB 자회사 관리' }),
      c('severity', '심각도', 'int', { desc: '4 위험, 3 경고, 2 주의, 1 참고', synonyms: ['등급', '위험도'] }), c('score', '점수', 'num'), c('title', '알림 제목'), c('summary', '알림 설명'), c('event_date', '발생일', 'date'), c('detected_at', '탐지 일시', 'datetime'),
      c('amount_krw', '관련 금액(원)', 'krw'), c('party', '상대 이름', 'text', { desc: '거래처, 직원, 가맹점 이름' }), c('ref_type', '근거 표'), c('ref_id', '근거 번호'), c('evidence', '근거 자료(JSON)'),
      c('status', '처리 상태', 'text', { enum: ['신규', '확인중', '소명요청', '소명완료', '조치중', '종결'] }), c('verdict', '종결 사유', 'text', { enum: ['정탐', '오탐', '예외승인', '조건해소'] }), c('assignee_id', '담당자'), c('due_date', '처리 기한', 'date'), c('closed_at', '종결 일시', 'datetime'), c('updated_at', '수정 일시', 'datetime'), c('dedupe_key', '중복 방지 키'),
    ],
    indexes: [['dedupe_key'], ['entity_code', 'process', 'status'], ['indicator_id', 'entity_code'], ['status', 'severity'], ['ref_type', 'ref_id']],
  },
  {
    name: 'alert_events', label: '알림 처리 이력', group: 'RESULT', desc: '알림에 남긴 의견과 상태 변경', key: ['event_id'], dateColumn: 'at',
    columns: [c('event_id', '이력번호', 'int', { required: true }), c('alert_id', '알림번호', 'text', { ref: 'risk_alerts.alert_id' }), ENT, c('at', '일시', 'datetime'), c('actor', '작성자'), c('kind', '구분', 'text', { enum: ['탐지', '상태변경', '의견', '배정', '소명', '첨부', '분석'] }), c('note', '내용'), c('meta', '부가 정보(JSON)')],
    indexes: [['alert_id']],
  },
  {
    name: 'kri_values', label: '리스크 지표 값', group: 'RESULT', desc: '지표별 월 값과 상태', key: ['entity_code', 'indicator_id', 'month'], dateColumn: 'month', synonyms: ['KRI', '지표 값', '리스크 지표'],
    columns: [ENT, c('indicator_id', '지표번호', 'text', { required: true }), c('month', '월', 'month', { required: true }), c('value', '값', 'num', { desc: '예외형 지표는 건수, 비율형 지표는 비율이나 일수. 부채비율(TRY-06)은 자본이 0 이하면 계산할 수 없어 999로 적는다' }), c('amount_krw', '관련 금액(원)', 'krw'), c('level', '상태', 'int', { desc: '0 정상, 1 주의, 2 경고, 3 위험' })],
  },
  {
    name: 'risk_scores', label: '위험도 점수', group: 'RESULT', desc: '법인과 업무 프로세스별 위험도(0~100)', key: ['entity_code', 'process', 'score_date'], dateColumn: 'score_date', synonyms: ['위험도', '리스크 점수'],
    columns: [ENT, c('process', '업무 프로세스', 'text', { required: true }), c('score_date', '기준일', 'date', { required: true }), c('score', '점수', 'num'), c('level', '상태', 'int', { desc: '0 정상, 1 주의, 2 경고, 3 위험' }), c('open_count', '미해결 알림 수', 'int')],
  },
  {
    name: '_truth', label: '심어 둔 이상거래(정답)', group: 'RESULT', desc: '데모 데이터에 일부러 넣은 이상거래 목록. 탐지 성능을 재는 데만 쓴다', key: ['entity_code', 'scenario_id', 'indicator_id', 'ref_type', 'ref_id'], hidden: true,
    columns: [ENT, c('scenario_id', '시나리오'), c('indicator_id', '잡아야 할 지표'), c('ref_type', '근거 표'), c('ref_id', '근거 번호'), c('label', '설명'), c('ai_only', 'Rule로는 못 잡는 건', 'flag')],
  },
];

export const TABLE: Record<string, TableDef> = Object.fromEntries(TABLES.map((t) => [t.name, t]));
/** 질문·에이전트·데이터 사전 화면에 보이는 표 */
export const VISIBLE_TABLES = TABLES.filter((t) => !t.hidden);
/** 커넥터로 채우는 표(탐지 결과와 법인 표 제외) */
export const SOURCE_TABLES = TABLES.filter((t) => t.group !== 'RESULT' && t.name !== 'entities');

export const hasEntity = (t: TableDef): boolean => t.columns.some((x) => x.name === 'entity_code');
export const column = (table: string, name: string): ColumnDef | undefined => TABLE[table]?.columns.find((x) => x.name === name);

const FORMAT: Record<ColType, ValueFormat> = { text: 'text', int: 'int', num: 'num', krw: 'krw', pct: 'pct', flag: 'flag', date: 'date', datetime: 'datetime', month: 'month' };
export const formatOf = (t: ColType): ValueFormat => FORMAT[t];

/** 결과 열 이름만 보고 라벨과 형식을 짐작한다(대화형 SQL 결과 표 머리글) */
export function describeColumn(name: string): { label: string; format: ValueFormat } {
  for (const t of TABLES) {
    const hit = t.columns.find((x) => x.name === name);
    if (hit) return { label: hit.label, format: formatOf(hit.type) };
  }
  if (/(_krw|금액|액|잔액|원가|비용|매출|이익|한도)(\(원\))?$/.test(name)) return { label: name, format: 'krw' };
  if (/(_pct|율|률|비중|비율)$/.test(name)) return { label: name, format: 'pct' };
  if (/(count|cnt|건수|횟수|인원|수)$/.test(name)) return { label: name, format: 'int' };
  if (/(월)$/.test(name)) return { label: name, format: 'month' };
  if (/(일시)$/.test(name)) return { label: name, format: 'datetime' };
  return { label: name, format: 'text' };
}
