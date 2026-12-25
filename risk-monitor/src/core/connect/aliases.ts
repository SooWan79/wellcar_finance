// 원천에서 자주 보는 열 이름. 질문하기가 쓰는 동의어와 섞이지 않게 연결에서만 쓴다.
// 사전의 이름과 낱말만 견줘서는 알아볼 수 없거나 다른 열과 헷갈리는 이름만 적는다.
import { TABLE, hasEntity } from '../dict/tables.ts';
import type { SourceColumn, TableMapping } from './types.ts';

/** 표준 열 이름 → 원천의 이름. '표.열'로 적으면 그 표에서만 쓴다 */
export const ALIASES: Record<string, string[]> = {
  rate_krw: ['매매기준율', '기준환율', '적용환율', '환율', '고시환율', '기준율', '대원화환율', '재정환율', 'exchange rate', 'fx rate', 'rate', 'ex_rate', 'deal_bas_r', 'UKURS'],
  'fx_rates.month': ['년월', '연월', '기준월', '적용월', '고시일', '고시일자', '기준일', '기준일자', '일자', 'base_date', 'rate_date'],
  currency: ['통화코드', '통화', '화폐', '화폐단위', '통화구분', '거래통화', 'cur_unit', 'currency code', 'curr_cd'],
  hire_date: ['입사일자', '입사일', '채용일', '입사년월일', 'join date', 'date of joining', 'enter_dt'],
  resign_date: ['퇴사일자', '퇴직일자', '퇴직일', '퇴사일', '퇴사년월일', 'leave date', 'termination date', 'retire_dt', 'quit_dt'],
  'employees.emp_id': ['사번', '사원번호', '직원번호', '사원코드', 'employee no'],
  'employees.emp_name': ['성명', '이름', '사원명', '직원명', '성함', '한글명'],
  'employees.position': ['직위', '직급', '직책', '호칭', 'rank', 'grade', 'title'],
  'employees.job': ['직무', '담당업무', '직종', 'job title'],
  'employees.status': ['재직구분', '재직상태', '재직여부', '근무상태'],
  'employees.bank_account': ['급여계좌', '급여계좌번호', '계좌번호'],
  phone: ['휴대폰', '휴대폰번호', '휴대전화', '핸드폰', '전화번호', '연락처', '대표전화', 'mobile', 'cell phone', 'hp'],
  home_area: ['거주지', '거주지역', '주소', '자택주소'],
  'vendors.vendor_id': ['거래처번호', '거래처코드', '업체코드', '업체번호', '공급사코드', '협력사코드'],
  'vendors.vendor_name': ['상호', '상호명', '거래처명', '업체명', '회사명', '공급사명', '협력업체명'],
  biz_no: ['사업자등록번호', '사업자번호', '사업자 번호', '등록번호', 'brn', 'tax id'],
  ceo_name: ['대표자명', '대표자', '대표이사', '대표자성명'],
  'vendors.country': ['국가', '국가코드'],
  bank_name: ['은행', '은행명', '거래은행', '입금은행'],
  'vendors.bank_account': ['계좌번호', '입금계좌', '입금계좌번호', '지급계좌', '거래계좌'],
  account_holder: ['예금주', '예금주명', '계좌주'],
  created_date: ['등록일자', '등록일', '거래개시일', '생성일자'],
  'vendors.created_by': ['등록사번', '등록자', '등록자사번', '생성자'],
  'vendors.status': ['거래상태', '거래구분', '휴폐업구분'],
  'customers.status': ['거래상태', '거래구분', '휴폐업구분'],
  related_party: ['특수관계', '특수관계자', '특수관계여부', '특수관계인여부', '관계사여부'],
  subcontract: ['하도급', '하도급여부', '하도급대상'],
  payment_terms_days: ['지급조건', '결제조건', '결제일수', '지급조건일수', '회수조건'],
  'vendor_changes.change_id': ['변경순번', '변경번호', '이력번호', '일련번호'],
  'vendor_changes.changed_at': ['변경일시', '변경일자', '변경일', '수정일시', '수정일자', '수정일', 'change date'],
  'vendor_changes.field': ['변경항목', '변경 항목', '항목', '변경필드', '변경컬럼', 'field name'],
  old_value: ['변경전', '변경 전', '변경전값', '이전값', '변경전내용', 'before', 'old'],
  new_value: ['변경후', '변경 후', '변경후값', '이후값', '변경후내용', 'after', 'new'],
  changed_by: ['변경자', '변경사번', '수정자'],
  'customers.customer_name': ['고객명', '상호', '상호명', '매출처명'],
  credit_limit_krw: ['여신한도', '신용한도', '한도금액'],
  item_code: ['품번', '품목코드', '자재코드', '자재번호', '제품코드', '품목번호', 'part no', 'part number', 'sku'],
  item_name: ['품명', '품목명', '자재명', '제품명', 'part name'],
  std_cost_krw: ['표준원가', '표준단가'],
  po_date: ['주문일자', '주문일', '구매일자', '구매일', 'order date', 'purchase date'],
  'purchase_orders.requester_id': ['기안자', '요청자', '구매요청자', '발주자', '구매담당자', '작성자', '등록자'],
  'purchase_orders.approver_id': ['결재자', '승인자', '최종결재자'],
  approved_by: ['결재자', '승인자', '최종결재자', '승인사번'],
  approved_at: ['결재일시', '승인일시', '결재일자', '승인일자', '결재완료일시'],
  'purchase_orders.qty': ['발주수량', '수량'],
  'purchase_orders.unit_price': ['발주단가', '단가'],
  'purchase_orders.amount': ['발주금액', '발주액', '공급가액', '합계금액'],
  contract_method: ['계약구분', '계약방식', '계약방법', '입찰방식', '구매방식'],
  bid_count: ['참여업체수', '입찰업체수', '견적업체수'],
  delivery_due: ['납기일자', '납기일', '납기'],
  'purchase_orders.status': ['진행상태', '발주상태', '진행구분'],
  gr_date: ['납품일자', '납품일', '인수일자', '인수일', 'receipt date', 'received date', 'delivery date'],
  'goods_receipts.qty': ['입고수량', '입고량'],
  inspected_by: ['검사자', '검수자', '입고자', '검사사번', '입고담당자'],
  'goods_receipts.result': ['판정', '검사결과', '검수결과', '합부판정', '합격여부'],
  defect_qty: ['불량수량', '불합격수량'],
  vendor_invoice_no: ['거래처송장번호', '세금계산서번호', '승인번호', '계산서번호'],
  'ap_invoices.invoice_id': ['송장번호', '매입전표번호', '매입번호', '전표번호'],
  invoice_date: ['작성일자', '세금계산서일자', '계산서일자', '증빙일자', '발행일자', '발행일', '계산서일', '증빙일', '송장일자', '송장일', 'bill date', 'document date'],
  posting_date: ['전기일자', '전기일', '회계일자', '전표일자', '기표일자', '회계일', '전표일', '기표일', '기장일자', '기장일', '매입일자', '매입일', 'gl date', 'accounting date', 'voucher date'],
  due_date: ['지급기일', '만기일', '만기일자', '지급예정일', '결제예정일'],
  supply_amount: ['공급가액', '공급가'],
  vat_amount: ['세액', '부가세', '부가세액', '부가가치세'],
  'ap_invoices.amount': ['합계금액', '합계', '총금액', '송장금액', '청구금액'],
  'ap_invoices.unit_price': ['청구단가', '단가'],
  'ap_invoices.qty': ['청구수량', '수량'],
  description: ['적요', '내용', '비고', '거래내용'],
  created_by: ['작성자', '기안자', '등록자', '입력자', '기표자', '작성사번'],
  'ap_invoices.status': ['지급상태', '지급여부', '지급구분'],
  'payments.payment_id': ['지급번호', '이체번호', '지급전표번호', '출금번호'],
  'payments.invoice_id': ['송장번호', '매입전표번호', '원전표번호'],
  'payments.paid_at': ['지급일자', '지급일시', '지급일', '이체일자', '이체일시', '출금일자', '송금일자', '이체일', '출금일시', '출금일', '송금일', '결제일자', '결제일시', '결제일', 'payment date', 'pay date'],
  'payments.amount': ['지급금액', '지급액', '이체금액', '송금액', '출금액'],
  payee_name: ['예금주', '예금주명', '받는분', '수취인', '수취인명', '받는사람'],
  payee_bank: ['입금은행', '받는은행', '수취은행', '은행명', '은행', '거래은행'],
  payee_account: ['입금계좌', '입금계좌번호', '받는계좌', '받는계좌번호', '수취계좌', '수취계좌번호', '계좌번호'],
  'payments.method': ['지급방법', '지급수단', '결제방법', '지급구분', '결제수단'],
  memo: ['비고', '메모', '적요', '정산메모'],
  so_date: ['주문일자', '주문일', 'order date'],
  'sales_orders.salesperson_id': ['영업담당', '영업담당자', '영업사원', '담당자'],
  'sales_orders.amount': ['수주금액', '주문금액', '판매금액'],
  'sales_orders.list_price': ['정가', '기준단가', '표준단가'],
  'sales_orders.unit_price': ['판매단가', '수주단가', '단가'],
  discount_pct: ['할인율', 'discount rate'],
  ship_date: ['출하일자', '출고일자', '출고일', '선적일자', '납품일자', '납품일', '인도일자', '인도일', 'shipping date', 'delivery date'],
  revenue_date: ['매출일자', '매출일', '매출인식일', '전기일자', '회계일자', '전표일자', '회계일', '전표일', '세금계산서일자', '계산서일자', '작성일자', '발행일자', '발행일', 'posting date', 'invoice date', 'billing date'],
  'ar_invoices.ar_id': ['매출번호', '매출전표번호', '전표번호'],
  'ar_invoices.amount': ['매출금액', '매출액', '합계금액'],
  'ar_invoices.due_date': ['수금예정일', '회수예정일', '만기일자', '회수기일', '만기일', '입금예정일'],
  collected_krw: ['수금액', '수금금액', '입금액', '회수액'],
  collected_date: ['수금일자', '수금일', '입금일자', '입금일', '회수일자', '회수일'],
  'ar_invoices.status': ['수금상태', '수금여부', '미수구분'],
  'journal_entries.je_no': ['전표번호', '전표 번호', '전표no', '전표 no', '기표번호', 'document no', 'document number', 'doc no', 'voucher no', 'slip no', '번호'],
  entry_at: ['입력일시', '입력일자', '등록일시', '기표일시', '생성일시', '입력일', '등록일자', '등록일', '작성일시', '작성일자', '작성일', 'entry date', 'created date'],
  account_debit: ['차변계정', '차변계정코드', '차변'],
  account_credit: ['대변계정', '대변계정코드', '대변'],
  'journal_entries.amount_krw': ['전표금액', '금액', '차변금액'],
  'journal_entries.source': ['입력구분', '입력방식', '전표구분', '전표유형', '생성구분'],
  is_reversal: ['역분개', '역분개여부', '취소전표여부'],
  cleared_date: ['정리일자', '반제일자', '반제일'],
  acquired_date: ['취득일자', '취득년월일', '자본화일자', '자본화일', 'acquisition date'],
  adj_date: ['조정일자', '실사일자', '실사일', 'adjustment date'],
  prod_date: ['생산일자', '작업일자', '작업일', '생산완료일', 'production date'],
  claim_date: ['접수일자', '클레임일자', '클레임접수일', '발생일자', '발생일'],
  accessed_at: ['접속일자', '접속일', '로그인일시', '로그인시각', '사용일시', 'access time', 'login time'],
  occurred_at: ['발생일자', '발생일', '사고일시', '사고일자', '사고발생일'],
  'cards.emp_id': ['소지자사번', '소지자', '사용자사번', '카드소지자', '사번', '보유자사번'],
  'cards.card_type': ['카드구분', '카드종류', '사용구분'],
  monthly_limit_krw: ['월한도', '한도', '월한도금액', '사용한도', '이용한도'],
  issued_date: ['발급일', '발급일자'],
  'cards.status': ['상태', '카드상태', '사용상태'],
  'card_transactions.txn_id': ['승인번호', '거래번호', '매입번호'],
  'card_transactions.emp_id': ['사용자사번', '사용자', '사번', '소지자사번'],
  'card_transactions.used_at': ['승인일시', '사용일시', '승인일자', '사용일자', '이용일시', '이용일자', '이용일', '거래일시', '사용일', '승인일', '거래일자', '거래일', '결제일시', '결제일자', '결제일', 'transaction date', 'purchase date'],
  merchant_name: ['가맹점명', '가맹점', '이용가맹점', '사용처', '상호'],
  merchant_biz_no: ['가맹점사업자번호', '가맹점사업자등록번호'],
  merchant_category: ['업종', '업종명', '가맹점업종', '가맹점업종명'],
  'card_transactions.amount': ['승인금액', '사용금액', '이용금액', '매입금액', '결제금액'],
  approval_status: ['승인구분', '승인취소구분', '취소여부', '승인상태'],
  purpose: ['사용목적', '사용용도', '용도', '계정과목', '비용항목'],
  attendees: ['참석인원', '참석자수', '인원수', '인원', '참석인원수'],
  receipt_attached: ['영수증', '영수증첨부', '영수증여부', '증빙여부', '증빙첨부'],
  settlement_status: ['정산상태', '정산여부', '정산구분', '정산진행상태'],
  settled_date: ['정산일', '정산일자', '정산완료일'],
  holiday_name: ['휴일명', '공휴일명', '휴일이름', '공휴일', '명칭'],
  holiday_date: ['휴일일자', '휴일', '날짜', '일자', '공휴일일자'],
  'departments.dept_name': ['부서명', '부서', '조직명'],
  account_code: ['계정코드', '계정과목코드', '계정번호'],
  account_name: ['계정명', '계정과목명', '계정과목'],
  'bank_transactions.txn_at': ['거래일시', '거래일자', '거래일', '입출금일시', '입출금일자', '이체일시', '이체일자', 'transaction date'],
  'bank_transactions.account_no': ['계좌번호', '법인계좌', '당사계좌'],
  'bank_transactions.direction': ['입출금구분', '입출금', '거래구분'],
  'bank_transactions.amount_krw': ['거래금액', '금액'],
  counterparty_name: ['상대예금주', '상대명', '거래상대', '받는분', '보낸분'],
  counterparty_account: ['상대계좌', '상대계좌번호', '입금계좌번호'],
  'payroll.month': ['급여년월', '급여월', '귀속년월', '귀속월'],
  gross_pay_krw: ['지급총액', '급여총액', '총지급액', '지급합계'],
  base_pay_krw: ['기본급', '본봉'],
  overtime_hours: ['연장시간', '연장근로시간', '초과근무시간', '시간외시간'],
  overtime_pay_krw: ['연장수당', '연장근로수당', '시간외수당'],
  pay_date: ['지급일', '급여지급일', '지급일자', '급여일'],
  leave_type: ['휴가구분', '근태구분', '휴가종류', '휴가유형'],
  start_date: ['시작일자', '시작일', '개시일'],
  end_date: ['종료일자', '종료일', '만료일', '만료일자'],
};
/** 정해진 값이 있는 열에서 뜻이 분명한 다른 말. 숫자나 글자 부호는 회사마다 뜻이 달라 사람이 잇는다 */
const VALUES: Record<string, Record<string, string[]>> = {
  'employees.status': { 재직: ['재직중', '근무', '근무중'], 휴직: ['휴직중'], 퇴직: ['퇴사', '퇴직자', '퇴사자'] },
  'vendors.status': { 정상: ['거래중', '활성', '사용'], 거래중지: ['거래정지', '중지'], 휴업: ['휴업자'], 폐업: ['폐업자'] },
  'customers.status': { 정상: ['거래중', '활성', '사용'], 거래중지: ['거래정지', '중지'], 휴업: ['휴업자'], 폐업: ['폐업자'] },
  'vendor_changes.field': { 계좌번호: ['계좌', '입금계좌', '지급계좌', '은행계좌'], 대표자: ['대표자명', '대표'], 전화번호: ['전화', '연락처', '휴대폰'], 지급조건: ['결제조건'] },
  'purchase_orders.contract_method': { 경쟁입찰: ['입찰', '경쟁', '일반경쟁', '제한경쟁'], 수의계약: ['수의'], 단가계약: ['단가'] },
  'purchase_orders.status': { 발주: ['발주완료', '진행', '진행중'], 입고완료: ['완료', '입고'], 취소: ['발주취소', '취소됨'] },
  'goods_receipts.result': { 합격: ['적합', '양호'], 불합격: ['부적합', '불량'] },
  'ap_invoices.status': { 미지급: ['미지급금', '지급전', '지급대기'], 지급완료: ['지급', '완료'], 보류: ['지급보류'] },
  'payments.method': { 계좌이체: ['이체', '송금', '전자이체', '펌뱅킹'], 어음: ['전자어음'], 카드: ['법인카드'] },
  'ar_invoices.status': { 미수: ['미수금', '미입금', '미회수'], 부분수금: ['일부수금', '부분입금'], 완납: ['수금완료', '입금완료', '회수완료'] },
  'journal_entries.source': { 수기: ['수동', '수기입력'], 자동: ['시스템', '자동분개', '자동전표'] },
  'bank_transactions.direction': { 입금: ['입'], 출금: ['출', '지급'] },
  'cards.card_type': { 개인형: ['개인', '개인카드', '개인법인'], 공용: ['공용카드', '부서공용', '법인공용'] },
  'cards.status': { 사용: ['정상', '사용중'], 정지: ['사용정지', '일시정지'], 해지: ['해지됨', '폐기'] },
  'card_transactions.approval_status': { 승인: ['정상', '정상승인', '승인완료'], 취소: ['승인취소', '취소승인', '매출취소'] },
  'card_transactions.settlement_status': { 정산완료: ['완료', '정산', '처리완료'], 미정산: ['미완료', '미처리', '대기'], 반려: ['반려됨'] },
  'card_transactions.purpose': { 접대비: ['접대', '기업업무추진비'], 회의비: ['회의'], 복리후생비: ['복리후생', '회식비'], 여비교통비: ['교통비', '출장비', '여비'], 소모품비: ['소모품'], 차량유지비: ['차량비', '유류비'], 교육훈련비: ['교육비'] },
  'card_transactions.merchant_category': {
    일반음식점: ['한식', '중식', '일식', '양식', '분식', '음식점', '식당', '패스트푸드'], 카페: ['커피전문점', '커피', '제과점'], 유흥주점: ['유흥', '단란주점', '주점'], 노래연습장: ['노래방'], 골프장: ['골프', '골프연습장'], '사우나와 마사지': ['사우나', '마사지', '안마시술소'],
    숙박: ['호텔', '모텔', '숙박업'], 항공: ['항공사', '항공권'], '택시와 대중교통': ['택시', '버스', '철도', '대중교통'], 주유: ['주유소'], 마트: ['대형마트', '슈퍼마켓', '할인점'], 온라인쇼핑: ['전자상거래', '온라인', '인터넷쇼핑'], 사무용품: ['문구', '문구점'],
    '병원과 약국': ['병원', '약국', '의원'], 귀금속: ['금은방', '귀금속점'], 주차: ['주차장'], '택배와 물류': ['택배', '물류', '퀵서비스'],
  },
};
/** 원천의 값과 뜻이 같은 정해진 값. 모르면 null */
export function valueOf(table: string, c: { name: string; enum?: string[] }, raw: string): string | null {
  if (c.enum?.includes(raw)) return raw;
  const v = raw.replace(/\s/g, '');
  const same = c.enum?.find((x) => x.replace(/\s/g, '') === v);
  return same ?? Object.entries(VALUES[`${table}.${c.name}`] ?? {}).find(([, list]) => list.includes(v))?.[0] ?? null;
}

/** 원천에서 자주 보는 표 이름 */
export const TABLE_ALIASES: Record<string, string[]> = { journal_entries: ['분개장', 'general ledger', 'gl entry', 'journal line'] };

/** '작성자사번'처럼 사람을 부르는 말 뒤에 사번이나 코드가 붙은 이름. '작성자'와 함께 있으면 '작성자'는 이름일 때가 많다 */
const withNumber = (names: string[]): string[] => names.flatMap((x) => (/[가-힣]자$/.test(x) ? [`${x}사번`, `${x}ID`, `${x}코드`, x] : [x]));
export function aliasesOf(table: string, column: string): string[] {
  const names = ALIASES[`${table}.${column}`] ?? ALIASES[column] ?? [];
  // 표의 기준 날짜는 '일자'라고만 적는 일이 많다
  if (TABLE[table].dateColumn === column) return [...names, '일자', '날짜'];
  return TABLE[table].columns.find((c) => c.name === column)?.ref === 'employees.emp_id' ? withNumber(names) : names;
}

// ───────────── 회사 코드 ─────────────

const COMPANY = /^(z{0,2}bukrs(_vf)?|cd_company|co_?cd|company_?(code|cd|id|seq)?|comp_?(code|cd)|entity_?(code|cd|id)|corp_?(code|cd)|회사(코드)?|법인(코드)?)$/i;
/** 회사 코드가 적힌 원천 열 */
export const companyColumn = (columns: SourceColumn[]): string | undefined => columns.find((c) => [c.name, c.label ?? ''].some((x) => COMPANY.test(x.replace(/\s/g, ''))))?.name;

/** 회사 코드 열을 잇고, 이 법인의 코드를 알면 그 회사의 행만 읽게 한다. 저절로 맞출 때와 사람이 직접 이을 때 함께 쓴다 */
export function ofCompany(m: TableMapping, columns: SourceColumn[], company?: string): TableMapping {
  const name = companyColumn(columns);
  if (!name) return m;
  return {
    ...m, ...(company ? { filter: [...(m.filter ?? []), { column: name, values: [company] }] } : {}),
    columns: { ...(hasEntity(TABLE[m.target]) ? { entity_code: { from: [name], transform: 'trim' as const, confidence: 90 } } : {}), ...m.columns },
  };
}

/** 이 법인의 회사 코드로 거르고 있는지. 붙인 표로 거르는 것도 본다 */
export const readsOnly = (m: TableMapping, company: string): boolean => [...(m.filter ?? []), ...(m.lookups ?? []).flatMap((l) => (l.required ? l.filter ?? [] : []))].some((f) => f.values.includes(company));
/** 회사 코드 열이 있는데 거르지 않을 때 하는 말. 미리 보기와 적재 점검이 함께 쓴다 */
export const looseCompany = (column: string, company: string): string => `회사 코드 열(${column})로 거르지 않아 다른 회사의 자료도 함께 들어올 수 있습니다. 이 표를 빼고 다시 이으면 회사 코드 ${company}인 자료만 읽습니다.`;
