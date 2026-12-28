// 리스크 지표와 이어진 질문. 지표의 규칙 SQL을 그대로 쓰므로 알림과 같은 건이 나온다.
import type { ParamValues } from '../detect/rules/types.ts';
import { RULE } from '../detect/rules/index.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { defaults } from '../detect/config.ts';
import { REFS, refKey } from '../detect/refs.ts';
import { bindVoucher } from '../dict/voucher.ts';
import type { Base, Col, DimKey } from './semantic.ts';

export const lit = (v: string | number): string => (typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

/**
 * say는 이 지표를 가리키는 말. 한 줄의 조각이 모두 있어야 한다. 기준을 말하지 않은 일상 말('정리 안 된 가지급금')은 여기 두지 않는다. 지표의 기준으로 좁혀져 빠진 것이 생긴다.
 * show는 결과에 보일 열(열 이름:보일 이름, 두 열의 차이는 a-b:보일 이름), amount는 알림의 금액과 같은 값, day는 답에서 그 건을 부를 날짜의 열이다.
 */
interface RuleWord { say: string[][]; show: string; amount?: string; day?: string; noun?: string; unit?: string }

const PAY = '(지급|송금|이체|입금|나간|보낸|돈)[가-힣]{0,3}( ?(건|내역|거래))?';
const BY = 'emp_name:사용자 dept_name:부서';
const CARD = `used_at:사용일시 ${BY} merchant_name:가맹점 merchant_category:업종 amount_krw:사용금액 purpose:사용목적`;
const JE = 'posting_date:전기일 debit_name:차변계정 credit_name:대변계정 amount_krw:전표금액 description:적요 creator:작성자';
/** 쉬는 날과 밤을 함께 말했을 때만. 하나만 말했으면 그 조건(주말, 심야)으로 푼다 */
const OFF_HOURS = '((휴일|주말)(이나|과|와|에|이랑|하고)? ?(또는 ?)?(심야|밤|새벽)|(심야|밤|새벽)(이나|과|와|에|이랑|하고)? ?(또는 ?)?(휴일|주말))(에|의)?';
const RESIGNED = '(퇴직|퇴사|그만 ?둔|나간|떠난)(자|한|했는데|하고|했지만|했음에도|한 지)?( ?(직원|사람|임직원|분(?!기)))?(들)?(의|이|가)?( ?뒤에?도?)?';

export const RULE_WORDS: Record<string, RuleWord> = {
  'P2P-01': { say: [['(중복|이중|두 ?번) ?(지급|송금|결제|이체)(된|한)?( ?(건|내역))?'], ['같은 (송장|금액|거래처|청구서)[가-힣 ]{0,8}(두 ?번|또|다시|중복)', PAY]], show: 'paid_at:지급일시 vendor_name:거래처 amount_krw:지급금액 prev_paid_at:앞선지급일시 gap_days:지난날수 vendor_invoice_no:송장번호 creator_name:작성자 approver_name:승인자' },
  'P2P-02': { say: [['(발주(서|번호)?|po|구매 ?오더)(가|이|를)? ?(없이|없는|없던|안 ?(낸|된|하고)|누락된?|미발행)( ?(들어온|받은|처리된|올라온|등록된))?', '(송장|세금 ?계산서|매입|인보이스|청구서|invoice|구매|지급)[가-힣]{0,2}'], ['무발주( ?(송장|매입))?']], show: 'event_date:전기일 vendor_name:거래처 amount_krw:송장금액 description:적요 status:지급상태 creator_name:작성자 approver_name:승인자' },
  'P2P-03': { say: [['(분할|쪼개기|나눠서? ?(한|낸)?|쪼갠) ?발주(한|된)?( ?건)?'], ['((전결|승인) ?)?한도[가-힣 ]{0,12}(나눠서? ?(한|낸)?|나눈|쪼갠|쪼개서? ?(한|낸)?|분할한?) ?발주( ?건)?'], ['발주', '(나눠|나눈|쪼개|쪼갠|분할)[가-힣]{0,3}']], show: 'event_date:한도넘은날 first_date:첫발주일 last_date:마지막발주일 vendor_name:거래처 requester_name:요청자 order_count:발주건수 total_krw:발주합계 approval_limit_krw:전결한도 private_count:수의계약건수', amount: 'total_krw' },
  'P2P-04': { say: [['((전결|승인) ?)?한도(의|보다|에)? ?(바로|조금|살짝|턱걸이|근처|직전)( ?(아래|밑|미만))?(의|인|로)?', '발주'], ['전결 ?한도', '(피한|피하려|아래|턱걸이|맞춘)[가-힣]{0,2}', '발주']], show: 'event_date:발주일 vendor_name:거래처 amount_krw:발주금액 approval_limit_krw:전결한도 limit_pct:한도대비율 contract_method:계약방식 requester_name:요청자 approver_name:승인자' },
  'P2P-05': { say: [['(발주|입고|송장)[와과나,· ]{0,3}(발주|입고|송장)([와과나,· ]{0,3}(송장|입고))?(이|가)? ?(안 ?맞는|맞지 ?않는|다른|불일치|어긋난)[가-힣]{0,2}( ?송장)?'], ['(3|삼|세) ?(자|방) ?대사']], show: 'event_date:전기일 vendor_name:거래처 vendor_invoice_no:송장번호 amount_krw:송장금액 unit_price:청구단가 po_price:발주단가 billed_qty:청구수량 received_qty:입고수량 creator_name:작성자' },
  'P2P-06': { say: [['(등록|작성|입력|기안|신청|요청|올린|만든)(자|한|한 ?사람|한 ?사람이|한 ?직원)?(이|가|와|과)?( ?사람(이|과)?)?', '((직접|스스로|본인이|그대로|자기가|셀프로?) ?승인(한|된)?|승인자(가|와|는)? ?(같은|동일한|똑같은)|승인한 ?(사람이|사람과)? ?(같은|동일한))', '지급( ?(건|내역))?'], ['(본인이? ?(올리고|등록하고|작성하고)?|셀프|자기) ?승인(한|된)?', '지급( ?(건|내역))?'], ['혼자(서)? ?(처리한|올리고 승인한|등록하고 승인한)', '지급( ?(건|내역))?'], ['승인자(와|가) ?(등록자|작성자)(가|와)? ?(같은|동일한)', '지급( ?(건|내역))?']], show: 'paid_at:지급일시 vendor_name:거래처 amount_krw:지급금액 emp_name:작성자이자승인자 dept_name:부서 memo:메모' },
  'P2P-07': { say: [['(거래처 ?)?계좌(번호)?(를|가|을|이)? ?(바꾸|바꾼|바뀐|바뀌|변경|교체|변경한|변경된|변경하|수정한)(자마자|고 ?나서|고|한|된|한지|하고|었는데|어서)?( ?(지|뒤|후|직후|다음))?(에|로|으로)?', `(바로|곧바로|직후에?|곧|얼마 ?안 ?(돼|되어))? ?${PAY}`], ['(바뀐|변경된|새) ?계좌(로|에)', PAY]], show: 'paid_at:지급일시 vendor_name:거래처 amount_krw:지급금액 changed_at:계좌변경일시 gap_days:변경뒤지난날수 changer_name:계좌변경자 creator_name:지급작성자 approver_name:지급승인자' },
  'P2P-08': { say: [['(직원|임직원|사원)[가-힣]{0,3} ?(급여 ?)?계좌(와|랑|하고|로)?', '(같은|동일한|일치하는|겹치는)', '(거래처|업체|협력사)[가-힣 ]{0,5}(계좌)?'], ['(거래처|업체|협력사)[가-힣 ]{0,5}계좌(가|와|랑)?', '(직원|임직원)[가-힣 ]{0,5}계좌(와|랑|가)?', '(같은|동일한|일치하는|겹치는)']], show: 'vendor_name:거래처 emp_name:계좌가같은직원 dept_name:부서 emp_status:재직상태 created_date:거래처등록일 creator_name:등록자 paid_krw:지금까지지급액', amount: 'paid_krw', noun: '거래처', unit: '곳' },
  'P2P-09': { say: [['(신규|새|새로 등록한) ?(거래처|업체|협력사)[가-힣]{0,2}', '(고액|큰 ?금액|몰아준|많이)[가-힣 ]{0,4}(거래|발주|구매)?']], show: 'vendor_name:거래처 created_date:등록일 crossed_days:기준을넘기까지날수 order_count:발주건수 total_krw:발주합계 category:거래처유형 creator_name:등록자', amount: 'total_krw', noun: '거래처', unit: '곳' },
  'P2P-10': { say: [['거래 ?중지나 ?휴 ?폐업[가-힣]{0,4} ?(거래처|업체|협력사|곳)?(에|으로|로|한테)?', `(지급|송금|이체|나간|보낸)[가-힣]{0,3}( ?(돈|건|내역))?`]], show: 'paid_at:지급일시 vendor_name:거래처 vendor_status:거래상태 amount_krw:지급금액 memo:메모 creator_name:작성자 approver_name:승인자' },
  'P2P-11': { say: [['단가(가|를)? ?(크게|많이|갑자기|급격히)? ?(오른|올린|뛴|급등한?|인상된?|상승한?)( ?(발주|품목|건))?']], show: 'event_date:발주일 vendor_name:거래처 item_name:품목 unit_price:이번단가 avg_price:지난평균단가 rise_pct:상승률 amount_krw:발주금액 requester_name:요청자' },
  'P2P-12': { say: [['(입고|납품|물건(을|이)? ?(받기|들어오기|오기)|검수)( ?(전|되기 전|하기 전))(에|인데)?', PAY], ['(?<!(기일|기한|만기)[가-힣 ]{0,6})(선지급|미리 ?(지급|송금)(한|된)?)( ?건)?']], show: 'paid_at:지급일시 vendor_name:거래처 item_name:품목 amount_krw:지급금액 first_receipt:첫입고일 early_days:앞선날수 po_no:발주번호 creator_name:작성자 approver_name:승인자' },
  'P2P-13': { say: [['(사후|뒤늦은|나중에 ?(낸|한)?) ?발주( ?(건|내역))?'], ['(송장|입고)(보다|이후|뒤에)', '(늦은|늦게|나중에)[가-힣 ]{0,3}', '발주']], show: 'event_date:발주일 vendor_name:거래처 item_name:품목 amount_krw:발주금액 first_invoice:첫송장일 first_receipt:첫입고일 late_days:늦은날수 requester_name:요청자 approver_name:승인자' },
  'P2P-14': { say: [['(한 ?(곳|업체|회사)만|단독으?로?|혼자|1개 ?(사|업체)만?)( ?(참여|응찰|들어온)(한|된)?)?', '(경쟁 ?)?입찰( ?(건|발주))?'], ['단독 ?(입찰|응찰)( ?(건|발주))?']], show: 'event_date:발주일 vendor_name:거래처 item_name:품목 amount_krw:발주금액 bid_count:참여업체수 requester_name:요청자 approver_name:승인자' },
  'CTR-01': { say: [['(만료된?|끝난|종료된?|기간이? ?지난) ?계약(으로|인데|에)?', '(거래|발주|구매)[가-힣]{0,2}']], show: 'event_date:발주일 vendor_name:거래처 contract_title:계약명 end_date:계약종료일 late_days:종료뒤지난날수 amount_krw:발주금액 requester_name:요청자' },
  'CTR-02': { say: [['계약(서)?( ?(체결|서명|쓰기|맺기|하기))?( ?(전|이전|없이))(에|부터)?', '(거래|발주|구매|시작)[가-힣]{0,3}'], ['선 ?(시공|작업|발주)', '후 ?계약']], show: 'event_date:발주일 vendor_name:거래처 contract_title:계약명 signed_date:계약체결일 early_days:앞선날수 amount_krw:발주금액 requester_name:요청자' },
  'CTR-04': { say: [['계약 ?단가(를|보다)? ?(넘은|넘긴|초과한|높은|비싼|비싸게)[가-힣 ]{0,3}( ?발주)?']], show: 'event_date:발주일 vendor_name:거래처 item_name:품목 unit_price:발주단가 contract_price:계약단가 over_pct:초과율 over_krw:초과금액 amount_krw:발주금액 requester_name:요청자' },
  'CMP-01': { say: [['하도급 ?(대금|업체|거래처)?[가-힣]{0,2}', '((지급|결제|대금|돈)[가-힣 ]{0,4})?(\\d+ ?일[이을]? ?)?(넘은|넘긴|넘게|지난|지연된?|늦은|늦게|밀린|초과한?|안 준|못 준)[가-힣]{0,2}']], show: 'vendor_name:거래처 vendor_invoice_no:송장번호 amount_krw:송장금액 received_date:받은날 elapsed_days:지난날수 paid_krw:지급한금액 settled_date:다지급한날 status:지급상태' },
  'CMP-02': { say: [['(제재|블랙 ?리스트|주의) ?(대상|명단|리스트|목록)?(에|과|와)?( ?(있는|오른|올라 ?있는|같은|걸린))?', '(거래처|고객|거래|업체|회사)'], ['제재 ?(대상|명단|리스트|목록)'], ['블랙 ?리스트']], show: 'party_name:이름 reasons:등재사유 listed_date:등재일 status:거래상태 created_date:등록일 last_trade:마지막거래일 year_krw:최근1년거래액', amount: 'year_krw', noun: '상대', unit: '곳' },
  'CMP-03': { say: [['(특수 ?관계(자|인|사)?|관계 ?회사|계열사)[와과의인]{0,2}( ?(맺은|한))?', '수의 ?계약']], show: 'event_date:발주일 vendor_name:거래처 item_name:품목 amount_krw:발주금액 contract_method:계약방식 requester_name:요청자 approver_name:승인자' },
  'O2C-01': { say: [['(여신|신용|외상) ?한도(를|가)? ?(넘은|넘긴|초과한?|초과된?)( ?(고객|거래처|건))?']], show: 'customer_name:고객 open_krw:미수금 credit_limit_krw:여신한도 credit_grade:신용등급 overdue_krw:연체금액', amount: 'open_krw', noun: '고객', unit: '곳' },
  'O2C-03': { say: [['(분기 ?말|분기 ?마지막|밀어 ?내기)[가-힣 ]{0,4}(매출|판매)?[가-힣 ]{0,5}', '(반품|되돌아온|취소)[가-힣]{0,2}'], ['밀어 ?내기( ?매출)?']], show: 'event_date:반품일 customer_name:고객 revenue_date:매출일 days_to_return:반품까지날수 sales_krw:매출금액 return_krw:반품금액 reason:반품사유', amount: 'return_krw' },
  'O2C-04': { say: [['승인(이|을|자가|자|도)? ?(없는|없이|안 ?받은|받지 ?않은)', '(과다 ?|과도한 ?|고율 ?)?(할인|깎아)[가-힣 ]{0,3}( ?(수주|판매|주문))?'], ['과다 ?할인', '승인']], show: 'event_date:수주일 customer_name:고객 item_name:품목 discount_pct:할인율 amount_krw:수주금액 salesperson:영업담당자' },
  'O2C-05': { say: [['(출하|선적|납품)(도|를|을|은)? ?(안 ?(하고|했는데)|하지 ?않고|(하|되)기 ?전에?)( ?먼저)?', '매출(로|을)? ?(잡은|인식한?|올린)'], ['(출하|선적|납품)(하기)?( ?전)?(보다|에|도 ?하지 ?않고)?( ?(먼저|앞서|앞선|이른))?( ?달에)?', '매출(로|을)? ?(잡은|인식한?|앞당긴)?'], ['매출 ?(기간 ?귀속|조기 ?인식|앞당기)[가-힣 ]{0,4}']], show: 'event_date:매출일 customer_name:고객 ship_date:출하일 early_days:앞선날수 amount_krw:매출금액 so_no:수주번호' },
  'O2C-08': { say: [['(신규|새|새로운) ?고객(사)?(의|인데|에게|한테)?', '고액 ?(미수금?|외상)']], show: 'customer_name:고객 created_date:등록일 open_krw:미수금 credit_limit_krw:여신한도 credit_grade:신용등급', amount: 'open_krw', noun: '고객', unit: '곳' },
  'R2R-01': { say: [[OFF_HOURS, '(수기 ?전표|손으로 ?(넣은|입력한)( ?전표)?)']], show: `entry_at:입력일시 ${JE} weekday:요일` },
  'R2R-02': { say: [['(마감|결산)( ?(뒤|후|이후|끝난 ?뒤))(에)?', '전표'], ['소급( ?(전표|입력|처리)(한|된)?)?']], show: `entry_at:입력일시 ${JE} late_days:월말뒤지난날수` },
  'R2R-03': { say: [['(끝자리|금액)(가|이)? ?(반듯한|딱 ?떨어지는|0으로 ?끝나는)', '전표'], ['(반듯한|딱 ?떨어지는) ?(금액의? ?)?(수기 ?)?전표']], show: `event_date:입력일 ${JE}` },
  'R2R-04': { say: [['(등록|작성|입력|기안)(자|한|한 ?사람|한 ?사람이)?(이|가|와|과)?', '((직접|스스로|본인이|그대로|셀프로?) ?승인(한|된)?|승인자(가|와|는)? ?(같은|동일한|똑같은))', '(수기 ?)?전표'], ['(본인이?|셀프|자기) ?승인(한|된)?', '(수기 ?)?전표'], ['(승인자|승인)(가|이|를|을)? ?(없는|없이|안 ?받은)', '수기 ?전표']], show: `entry_at:입력일시 ${JE}` },
  'R2R-05': { say: [['(의심스러운|수상한|이상한|애매한|모호한) ?적요(의|가|를)?( ?(전표|있는 ?전표))?'], ['적요(가|이)? ?(의심스러운|수상한|이상한|애매한|모호한)[가-힣 ]{0,3}( ?전표)?']], show: `event_date:입력일 ${JE} found:찾은말` },
  'R2R-06': { say: [['(오래된|묵은|장기) ?(정리(하지|되지| ?안) ?(않은|된|한) ?)?가지급금( ?(전표|건|잔액))?'], ['\\d+ ?일[이을]? ?(이상|넘은|넘게|넘도록|지난|지나도록?|초과한?)( ?지난)?', '(정리(하지|되지| ?안) ?(않은|된|한) ?|미정리 ?)?가지급금( ?(전표|건|잔액))?']], show: 'posting_date:전기일 amount_krw:전표금액 open_days:지난날수 description:적요 creator:작성자 dept_name:부서', day: 'posting_date' },
  'R2R-07': { say: [['(자산|설비|차량|장비)[가-힣]{0,2}', '(헐값|저가)[가-힣]{0,2}', '(판|처분|매각|넘긴)[가-힣]{0,2}'], ['(저가|헐값|단기) ?(처분|매각)(한|된)?( ?(자산|고정자산|건))?']], show: 'event_date:처분일 asset_name:자산명 category:자산구분 book_value_krw:장부가액 disposal_price_krw:처분금액 disposed_to:사간곳 held_days:보유날수 approver:승인자', amount: 'disposal_price_krw' },
  'TRY-01': { say: [['(등록(되지|하지| ?안)? ?(않은|된|안 ?된)|미등록|모르는|erp에 ?없는) ?(계좌|곳|은행 ?계좌)(로|에|으로)?', PAY]], show: 'txn_at:거래일시 counterparty_name:상대이름 amount_krw:출금액 bank_name:은행 memo:메모 initiator:이체등록자 approver:이체승인자' },
  'TRY-02': { say: [[`${OFF_HOURS}( ?나간)?`, '이체( ?(건|내역|거래))?']], show: 'txn_at:거래일시 weekday:요일 counterparty_name:상대이름 amount_krw:출금액 memo:메모 initiator:이체등록자 approver:이체승인자' },
  'TRY-03': { say: [['(혼자(서)?|본인이?|셀프|직접|자기) ?(등록하고 ?)?(처리한|승인한)', '이체( ?(건|내역|거래))?'], ['(등록|작성|입력)(자|한 ?사람)(이|가|와|과)?', '((직접|스스로|본인이) ?승인한?|승인자(가|와)? ?(같은|동일한))', '이체( ?(건|내역))?']], show: 'txn_at:거래일시 counterparty_name:상대이름 amount_krw:출금액 initiator:등록자이자승인자 dept_name:부서 memo:메모' },
  'INV-01': { say: [['(움직이지 ?않(는|은)|안 ?움직(이는|인)|움직임이 ?없는|멈춘) ?재고( ?(품목|목록|내역))?'], ['장기 ?체화 ?재고 ?(품목|목록|내역)']], show: 'item_name:품목 item_group:품목군 value_krw:재고금액 qty:수량 last_date:마지막입출고일 idle_days:멈춘날수 warehouses:창고', amount: 'value_krw', noun: '재고 품목', unit: '개' },
  'INV-02': { say: [['(고액|대규모) ?재고 ?조정( ?(건|내역))?']], show: 'event_date:조정일 item_name:품목 warehouse:창고 qty_diff:조정수량 value_krw:조정금액 reason:조정사유 creator:작성자 approver:승인자', amount: 'abs(value_krw)' },
  'INV-03': { say: [['(음수|마이너스) ?재고( ?(품목|건))?'], ['재고(가|수량이)? ?(음수|마이너스|0보다 ?작은)[가-힣]{0,2}( ?품목)?']], show: 'item_name:품목 month:월 minus_qty:음수수량 minus_krw:음수금액 total_qty:전체수량 warehouses:창고', amount: 'abs(minus_krw)', day: 'month', noun: '품목', unit: '개' },
  'HRM-01': { say: [[RESIGNED, '(급여|월급|임금)[가-힣 ]{0,6}(지급|받|나간|준)?[가-힣]{0,2}']], show: 'month:월 emp_name:직원 dept_name:부서 resign_date:퇴사일 gross_pay_krw:급여총액 pay_date:지급일', amount: 'gross_pay_krw', day: 'pay_date' },
  'HRM-02': { say: [['(같은|한|동일한) ?계좌(로|에|를)?', '(여러|두) ?(명|사람)[가-힣]{0,2}', '(급여|월급)[가-힣]{0,2}'], ['(같은|한|동일한) ?계좌(로|에)?', '(급여|월급)[가-힣 ]{0,3}(받는|들어간|나간)[가-힣 ]{0,3}'], ['유령 ?직원'], ['(급여|월급) ?계좌(가|를|번호가)? ?(같은|똑같은|겹치는|동일한|(함께|같이) ?쓰는)( ?(사람|직원)(들)?)?']], show: 'names:함께쓰는사람 depts:부서 people:사람수 months:개월수 total_krw:급여합계 last_month:마지막월', amount: 'total_krw', noun: '계좌', unit: '개' },
  'HRM-03': { say: [['(연장 ?근로|연장 ?근무|초과 ?근무|야근|52 ?시간)[가-힣]{0,2}', '한도[가-힣]{0,2} ?(넘|초과)[가-힣]{0,2}'], ['(월 ?)?52 ?시간(을|이)? ?(넘|초과)[가-힣]{0,2}[가-힣 ]{0,6}(직원|사람|근무|근로)?']], show: 'month:월 emp_name:직원 dept_name:부서 position:직급 overtime_hours:연장근로시간 overtime_pay_krw:연장수당', amount: 'overtime_pay_krw', day: 'month' },
  'CRD-01': { say: [['휴일 ?(카드 ?)?사용( ?건)?', '지표']], show: `${CARD} day_off:쉬는날` },
  'CRD-03': { say: [['(제한|금지) ?(된 ?)?업종(에서|의|에)?( ?(사용|결제|쓴)[가-힣]{0,2})?'], ['(쓰면 ?안 ?되는|막아 ?둔) ?(업종|곳)[가-힣]{0,2}']], show: CARD },
  'CRD-04': { say: [['(분할|쪼개기|나눠서?|쪼개서?) ?(결제|긁은|쓴)(한|된)?( ?(건|내역))?'], ['(같은 ?(가맹점|가게|곳)(에서)?)', '(나눠|쪼개|여러 ?번)[가-힣]{0,2}', '(결제|긁|쓴|사용)[가-힣]{0,2}']], show: `used_at:첫결제일시 last_at:마지막결제일시 ${BY} merchant_name:가맹점 merchant_category:업종 n:결제횟수 total_krw:합계금액`, amount: 'total_krw' },
  'CRD-05': { say: [['(법인 ?)?카드 ?(월 ?)?한도(를|가)? ?(넘은|넘긴|넘게|초과한?|초과된?|초과해)[가-힣]{0,2}( ?(사람|직원|건)(들)?)?'], ['법인 ?카드', '한도(를|가)? ?(넘은|넘긴|넘게|초과한?|초과된?|초과해)[가-힣]{0,3}'], ['((카드|월) ?)?(월 ?)?한도(를|가)? ?(넘은|넘긴|넘게|초과한?|초과된?|초과해)[가-힣 ]{0,3}', '(카드|사용|쓴|결제)[가-힣]{0,2}']], show: `used_at:한도를넘긴일시 ${BY} month_krw:그달사용액 monthly_limit_krw:월한도 month_krw-monthly_limit_krw:한도넘긴금액 merchant_name:가맹점 amount_krw:그때사용금액`, amount: 'month_krw-monthly_limit_krw' },
  'CRD-06': { say: [['(휴가|휴직|연차|병가)( ?(중|기간|때|날))(에|인데)?', '(법인 ?)?(카드|사용|결제|쓴)[가-힣]{0,2}( ?(건|내역|사용))?']], show: `${CARD} leave_type:휴가종류` },
  'CRD-07': { say: [['출장( ?(기록|신청|승인))?(이|도|을)? ?(없이|없는|안 ?갔는데)', '(해외|외국)[가-힣]{0,2}', '(카드|사용|결제|쓴)[가-힣]{0,2}'], ['출장( ?(기록|신청|승인))?(이|도|을)? ?(없이|없는|안 ?갔는데)', '(해외|외국) ?(카드 ?)?(사용|결제|에서 ?쓴)[가-힣]{0,2}']], show: `used_at:사용일시 ${BY} merchant_name:가맹점 country:사용국가 city:사용도시 amount_krw:사용금액` },
  'CRD-08': { say: [['(오래|장기)( ?된)? ?미 ?정산( ?(건|내역|카드))?'], ['장기 ?미정산(과|이나)? ?증빙 ?누락']], show: `used_at:사용일시 elapsed:지난날수 ${BY} merchant_name:가맹점 amount_krw:사용금액 settlement_status:정산상태 memo:정산메모`, day: 'used_at' },
  'CRD-09': { say: [['접대비', '한도[가-힣]{0,2} ?(넘|초과)[가-힣]{0,2}']], show: `${CARD} attendees:참석자수 per_person_krw:1인당금액` },
  'CRD-10': { say: [['(현금성 ?구매|현금화|상품권 ?(구매|구입|산)[가-힣]{0,2})( ?(건|내역))?']], show: CARD },
  'CRD-11': { say: [[RESIGNED, '(법인 ?)?카드[가-힣]{0,2}( ?(사용|쓴|결제)[가-힣]{0,2})?( ?(건|내역))?']], show: `${CARD} resign_date:퇴사일 leave_type:휴가종류` },
  'CRD-12': { say: [['(특정|한|같은) ?(가맹점|가게|곳)(에|에서만?|만)?', '(집중|몰아|몰린|자주|계속)[가-힣]{0,2}( ?(사용|쓴|결제)[가-힣]{0,2})?']], show: `month:월 ${BY} merchant_name:가맹점 merchant_category:업종 n:사용횟수 spot_krw:그가맹점사용액 month_krw:그달사용액 share:비중`, amount: 'spot_krw', day: 'month' },
  'CRD-13': { say: [['이동(할 ?수 ?없는|이 ?불가능한)[가-힣 ]{0,3}(연속 ?)?(사용|결제|거리|시간)?[가-힣]{0,2}'], ['(다른|서로 ?다른) ?(도시|지역)(에서)?', '(동시|연속|거의 ?같은|짧은)[가-힣 ]{0,4}', '(사용|결제|쓰인|쓴)[가-힣]{0,2}']], show: `prev_at:앞결제일시 prev_city:앞도시 used_at:뒤결제일시 city:뒤도시 gap_minutes:간격분 ${BY} merchant_name:가맹점 amount_krw:사용금액`, day: 'used_at' },
  'ITG-01': { say: [[RESIGNED, '((아직 ?|여전히 ?)?(활성|활성화된|살아 ?있는|남아 ?있는|쓸 ?수 ?있는|안 ?(막은|지운|닫은)|(막지|지우지|닫지) ?않은) ?)?(계정|아이디|id)(이|가|을|도)?( ?(아직|여전히|그대로))?( ?(살아 ?있는|남아 ?있는|활성인?|활성화된|쓸 ?수 ?있는|안 ?(막은|지운|닫은)|유지(되는|된)|있는|사용 ?가능한))?']], show: 'emp_name:직원 dept_name:부서 resign_date:퇴사일 days_since:퇴사뒤지난날수 account_id:계정 system_name:시스템 privilege:권한구분 last_login_date:마지막로그인', noun: '계정', unit: '개' },
  'ITG-02': { say: [['(직무 ?분리|sod)[가-힣 ]{0,5}(위반|충돌|어긋난)?( ?(계정|권한|사람|직원))?'], ['(함께|같이|동시에) ?(가지면|가져서는|있으면) ?안 ?되는 ?권한[가-힣 ]{0,6}'], ['권한(이)? ?(충돌|겹치는)[가-힣]{0,2}( ?(계정|사람|직원))?']], show: 'emp_name:직원 dept_name:부서 system_name:시스템 role_a:권한1 role_b:권한2 risk_desc:겹치면생기는일 account_id:계정', noun: '계정', unit: '개' },
  'ITG-04': { say: [['(대량|대규모|많은 ?양의?) ?(다운로드|반출|자료 ?(다운로드|반출)|내려받)[가-힣]{0,2}( ?(기록|건|직원|사람))?']], show: 'accessed_at:접속일시 emp_name:직원 dept_name:부서 system_name:시스템 record_count:내려받은건수 resign_date:퇴사일 account_id:계정', noun: '기록' },
  'ITG-05': { say: [['로그인 ?실패(가|이)? ?(급증|폭증|갑자기 ?(많은|늘어난))[가-힣]{0,2}( ?(계정|날))?']], show: 'first_at:첫실패일시 last_at:마지막실패일시 account_id:계정 emp_name:직원 dept_name:부서 system_name:시스템 n:실패횟수', noun: '기록' },
  'EHS-01': { say: [], show: 'occurred_at:발생일시 site:사업장 severity:사고등급 cause:원인 lost_days:휴업일수 status:조치상태' },
  'SUB-01': { say: [['(계열사 ?(간|끼리)(의)? ?)?(내부 ?거래|계열사 ?거래|관계사)([가-힣 ]{0,4}?(잔액|채권 ?채무))?(이|가|은|의|에)?', '(안 ?맞는|맞지 ?않는|불일치|차이|다른)[가-힣]{0,2}( ?(건|법인))?']], show: 'month:월 own_name:법인이름 other_name:상대법인 side:채권채무 own_krw:우리장부 other_krw:상대장부 diff_krw:차이금액', amount: 'diff_krw', day: 'month' },
  'SUB-03': { say: [['(고액|큰 ?금액(의|을)?) ?현금(으로)? ?(지급|준|나간|결제)[가-힣]{0,2}( ?건)?'], ['현금(으로)? ?(큰 ?금액(을)?|고액(을)?) ?(지급|준|나간)[가-힣]{0,2}']], show: 'paid_at:지급일시 payee:받는사람 amount_krw:지급금액 memo:메모 creator:작성자 approver:승인자' },
};

const DIM_OF: Record<string, DimKey> = { vendor_name: 'vendor', customer_name: 'customer', item_name: 'item', item_group: 'item_group', dept_name: 'dept', emp_name: 'emp', creator_name: 'emp', creator: 'emp', requester_name: 'emp', initiator: 'emp', salesperson: 'emp', approver_name: 'approver', approver: 'approver', merchant_name: 'merchant', merchant_category: 'category', purpose: 'purpose', contract_method: 'contract_method', system_name: 'system', account_id: 'account', site: 'site', position: 'position', description: 'reason' };

export interface RuleBase extends Base { id: string }
/** 'a-b', 'abs(a)'의 열 이름에 별칭 x를 붙인다 */
const onX = (e: string): string => e.replace(/\b(?!abs\b)[a-z_]\w*/g, 'x.$&').replace(/-/g, ' - ');
/** 사건일이 담긴 열. 지표마다 이름이 다르다 */
const DAYS = ['event_date', 'paid_at', 'txn_at', 'entry_at', 'used_at', 'accessed_at', 'occurred_at'];
/** 답에서 그 건을 부를 날짜가 담긴 열의 보일 이름. 상태를 보는 지표처럼 부를 날짜가 없으면 null */
export function ruleDay(id: string): string | null {
  const day = RULE_WORDS[id].day;
  return shownColumns(id).find(([c]) => (day ? c === day : DAYS.includes(c)))?.[1] ?? null;
}
const shownColumns = (id: string): [string, string][] => RULE_WORDS[id].show.split(' ').map((s) => s.split(':') as [string, string]);

/** 지표를 표처럼 쓰기 위한 모양. 별칭은 x다 */
export function ruleBase(id: string, amount?: string): Base {
  const w = RULE_WORDS[id];
  const cols = w ? shownColumns(id) : [];
  const dims: Partial<Record<DimKey, Col>> = {
    entity: { sql: 'e.short_name', key: 'x.entity_code', joins: ['e'] }, country: { sql: 'e.country_name', joins: ['e'] },
    month: { sql: 'substr(x.event_date, 1, 7)' }, quarter: { sql: "substr(x.event_date, 1, 4) || '년 ' || ((substr(x.event_date, 6, 2) + 2) / 3) || '분기'" }, day: { sql: 'x.event_date' },
  };
  for (const [c] of cols) { const d = DIM_OF[c]; if (d && d !== 'reason' && !dims[d]) dims[d] = { sql: `x.${c}`, ...(['vendor', 'customer', 'item', 'emp', 'dept', 'account'].includes(d) ? { key: `x.entity_code, x.${c}` } : {}) }; }
  const key = refKey(REFS[id].table);
  const pk = key.length === 1 ? key[0] : null;
  const names = new Set(cols.map(([c]) => c));
  const money = w?.amount ?? (names.has('amount_krw') ? 'amount_krw' : undefined) ?? amount;
  return {
    table: `rule:${id}`, a: 'x', noun: w?.noun ?? '건', unit: w?.unit ?? '건', date: 'x.event_date', dateType: 'date', dateLabel: REFS[id].date, amount: money ? onX(money) : undefined,
    joins: { e: { sql: 'JOIN entities e ON e.entity_code = x.entity_code' } }, dims, count: 'rule_count', sum: money ? 'rule_amount' : undefined, listJoins: ['e'],
    list: [...cols.map(([c, l]) => `${onX(c)} AS ${/^\d/.test(l) ? `"${l}"` : l}`), ...(pk && !names.has(pk) ? [`x.ref_id AS ${pk}`] : [])],
  };
}

/** 규칙 SQL에 기준값을 채워 혼자 돌 수 있는 문장으로 만든다. codes를 주면 그 법인만 본다. paired는 여러 줄로 나뉜 전표가 있다는 뜻이다 */
export function ruleSql(id: string, params: ParamValues, today: string, codes: string[] | null, paired = false): string {
  const rule = RULE.get(id);
  if (!rule) throw new Error(`규칙이 없습니다: ${id}`);
  const p: ParamValues = { ...defaults(INDICATOR[id].params), ...params };
  const list = codes?.map(lit).join(', ');
  return (paired ? bindVoucher(rule.sql) : rule.sql.replace(/\{voucher:(\w+)\}/g, '$1.amount_krw')).trim()
    .replace(/\{scope:(\w+)\}( AND )?/g, (_, a: string, and?: string) => (list ? `${a}.entity_code IN (${list})${and ?? ''}` : and ? '' : '1 = 1'))
    .replace(/\n\s*WHERE 1 = 1(?=\n|$)/g, '')
    .replace(/\b\w+\._src\b/g, 'NULL') // 질문은 사전에 있는 열만 읽는다. 어느 연결이 넣은 행인지는 점검할 때만 가린다
    .replace(/:([a-z_]+)\b/g, (m, k: string) => (k === 'today' ? lit(today) : k in p ? lit(Array.isArray(p[k]) ? JSON.stringify(p[k]) : (p[k] as number)) : m));
}
