// 문서 종류마다 읽어 낼 항목과, 문서에서 그 항목을 가리키는 말(한국어, 영어, 베트남어, 중국어)
import type { DocKind } from '../api/contract.ts';
import type { ProcessCode, ValueFormat } from '../types.ts';

export type FieldType = 'text' | 'money' | 'date' | 'datetime' | 'code' | 'bizno' | 'account' | 'qty' | 'currency';

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  /** 소문자로, 성조 표시 없이 적는다. 앞에 적은 것이 더 믿을 만하다 */
  words: string[];
  /** 값이 있을 때만 화면에 보인다 */
  optional?: true;
  /** 가려야 하는 값. [표, 열] */
  pii?: [table: string, column: string];
}

export interface KindSpec {
  label: string;
  /** 이 종류라고 볼 수 있는 말과 무게. 4부터는 문서의 이름이거나 그 문서에만 있는 말이다 */
  signs: [string, number][];
  process: ProcessCode;
  fields: FieldSpec[];
}

const f = (key: string, label: string, type: FieldType, words: string[], opt: Partial<FieldSpec> = {}): FieldSpec => ({ key, label, type, words, ...opt });
const CURRENCY = f('currency', '통화', 'currency', ['통화', 'currency', 'loai tien', '币种'], { optional: true });
const ACCOUNT = f('account', '계좌번호', 'account', ['계좌번호', '계좌 번호', '입금계좌', '송금계좌', 'account number', 'account no', 'acct no', 'a/c no', 'a/c', 'iban', 'so tai khoan', 'stk', '银行账号', '账号', '帐号', '계좌', 'account'], { pii: ['vendors', 'bank_account'] });
const BANK = f('bank', '은행', 'text', ['은행명', '거래은행', '입금은행', '송금은행', 'bank name', "beneficiary's bank", 'beneficiary bank', 'ten ngan hang', 'tai ngan hang', '开户银行', '开户行', '은행', 'bank', 'ngan hang']);
const PO = f('po_no', '발주번호', 'code', ['발주번호', '발주서번호', '주문번호', 'purchase order no', 'purchase order', 'p/o no', 'po no', 'po number', 'po#', 'so don dat hang', 'don dat hang so', '采购订单号', '订单号', '订单编号', 'p.o', 'po']);

export const KINDS: Record<DocKind, KindSpec> = {
  receipt: {
    label: '영수증', process: 'CRD',
    signs: [['영수증', 5], ['매출전표', 5], ['신용승인', 5], ['신용카드', 3], ['카드번호', 3], ['가맹점', 3], ['승인번호', 1], ['공급대가', 5], ['receipt', 5], ['folio', 4], ['card no', 2], ['merchant', 2], ['hoa don ban le', 6], ['hoa don thanh toan', 6], ['phieu thanh toan', 5], ['phieu tinh tien', 5], ['bien lai', 5], ['so the', 2], ['quittung', 5], ['kassenbon', 5], ['bewirtungsbeleg', 7], ['kwitansi', 5], ['struk', 5], ['小票', 5], ['收据', 5], ['出租车', 8], ['出租汽车', 8]],
    fields: [
      f('merchant', '가맹점', 'text', ['가맹점명', '가맹점', '이용가맹점', '상호명', '상호', '매장명', '매장 :', '판매점', '판매자명', '판매자', '판매처', '사용처', '이용처', '결제처', '가게명', '가게 :', '상점명', '업소명', '점포명', '업체명', '회사명', 'merchant', 'store', 'cua hang', 'don vi ban', '商户名称', '商户']),
      f('biz_no', '사업자번호', 'bizno', ['사업자등록번호', '사업자번호', '등록번호', 'tax id', 'vat no', 'ma so thue', 'mst', 'npwp', '税号']),
      f('used_at', '사용 일시', 'datetime', ['거래일시', '결제일시', '승인일시', '판매일시', '사용일시', '이용일시', '매출일시', '정산일시', '주문일시', '판매시각', '판매시간', '거래일자', '승인일자', '판매일', '거래일', '출차', '하차', '일시', '날짜', '일자', 'date/time', 'date', 'ngay gio', 'thoi gian', 'ngay', 'datum', 'tanggal', '交易时间', '日期']),
      // 할인이 있으면 실제로 낸 금액이 합계보다 앞선다. '거래금액'과 '판매금액'은 부가세를 뺀 금액일 때가 있어 합계 뒤에 둔다
      f('total', '합계', 'money', ['최종결제금액', '총결제금액', '실결제금액', '결제대상금액', '결제금액', '승인금액', '카드결제', '받을금액', '청구금액', '합계금액', '총합계', '총금액', '총액', '총계', '합계', '공급대가총액', '공급대가', '요금합계', '총요금', '주차요금', '통행요금', '이용요금', '요금', '운임합계', '운임', '납부금액', '총수납금액', '수납금액', '영수금액', '영수액', 'grand total', 'total amount', 'amount due', 'total', 'tong thanh toan', 'thanh toan', 'tong cong', 'tong tien', 'cong :', 'gesamtbetrag', 'gesamt', 'summe', 'betrag', 'jumlah', '实付', '合计', '总计', '金额', '판매합계', '매출합계', '총구매액', '구매금액', '판매금액', '거래금액', '이용금액', '사용금액', '취소금액', '환불금액', '금액', 'amount']),
      f('vat', '부가세', 'money', ['부가가치세', '부가세액', '부가세', '세액', '세금', 'vat', 'sales tax', 'tax', 'thue gtgt', 'thue vat', 'mwst', 'ppn', '税额']),
      f('card_last4', '카드번호 끝자리', 'code', ['카드번호', '카드 번호', '이용카드', '결제카드', '사용카드', 'card number', 'card no', 'card', 'so the', 'karte', '卡号', '카드']),
      f('approval_no', '승인번호', 'code', ['승인번호', '승인 번호', '카드승인번호', '승인no', 'approval no', 'approval code', 'appr code', 'auth code', 'approval', 'auth', 'ma chuan chi', 'ma giao dich', '授权码']),
      CURRENCY,
    ],
  },
  tax_invoice: {
    label: '세금계산서', process: 'P2P',
    signs: [['세금계산서', 10], ['공급받는자', 4], ['공급가액', 2], ['국세청', 3], ['taxinvoice', 6]],
    fields: [
      f('supplier', '공급자', 'text', ['공급자 상호', '공급자명', '공급자', '상호(법인명)', '상호', '법인명']),
      f('biz_no', '사업자번호', 'bizno', ['공급자 등록번호', '사업자등록번호', '사업자번호', '등록번호']),
      f('issue_date', '작성일', 'date', ['작성일자', '작성일', '발행일자', '발행일', '작성', '일자']),
      f('supply', '공급가액', 'money', ['공급가액', '공급가', '공급금액']),
      f('vat', '세액', 'money', ['부가세액', '부가가치세', '세액', '부가세']),
      f('total', '합계', 'money', ['합계금액', '총합계', '총금액', '청구금액', '합계']),
      f('approval_no', '승인번호', 'code', ['승인번호', '승인 번호', '일련번호', '계산서번호']),
    ],
  },
  invoice: {
    label: '해외 인보이스', process: 'P2P',
    signs: [['commercial invoice', 8], ['proforma invoice', 6], ['invoice', 5], ['bill to', 3], ['remit', 2], ['swift', 2], ['beneficiary', 2], ['hoa don gia tri gia tang', 8], ['hoa don', 3], ['发票', 7], ['rechnung', 6]],
    fields: [
      f('supplier', '공급자', 'text', ['supplier', 'seller', 'vendor', 'beneficiary name', 'beneficiary', 'from', 'don vi ban hang', 'nguoi ban', 'ben ban', '销售方名称', '销售方', '卖方', '공급자', '판매자', 'shipper']),
      f('invoice_no', '인보이스 번호', 'code', ['invoice number', 'invoice no', 'invoice #', 'invoice#', 'inv no', 'so hoa don', 'hoa don so', '发票号码', '发票号', '인보이스 번호', '송장번호', 'rechnungsnummer', 'rechnung nr']),
      f('issue_date', '작성일', 'date', ['invoice date', 'date of issue', 'issue date', 'issued on', 'ngay hoa don', 'ngay lap', 'ngay', '开票日期', '日期', '작성일', '발행일', 'rechnungsdatum', 'date']),
      f('currency', '통화', 'currency', CURRENCY.words),
      f('total', '합계', 'money', ['grand total', 'total amount due', 'total amount', 'amount due', 'invoice total', 'balance due', 'total due', 'tong cong tien thanh toan', 'tong cong', 'tong thanh toan', 'tong tien', '价税合计', '合计', '总计', '합계', '총액', 'gesamtbetrag', 'total']),
      BANK, ACCOUNT, PO,
    ],
  },
  statement: {
    label: '거래명세서', process: 'P2P',
    signs: [['거래명세', 10], ['납품서', 7], ['납품확인', 6], ['인수증', 4], ['납품일', 2], ['delivery note', 8], ['packing list', 7], ['phieu giao hang', 8], ['bien ban giao', 6], ['送货单', 8]],
    fields: [
      f('supplier', '공급자', 'text', ['공급자 상호', '공급자명', '공급자', '납품업체', '납품처', '업체명', '거래처', '상호', 'supplier', 'vendor', 'ben giao', 'nha cung cap', '供应商']),
      PO,
      f('delivery_date', '납품일', 'date', ['납품일자', '납품일', '인도일', '출고일', '거래일자', '거래일', '작성일', '일자', '날짜', 'delivery date', 'ship date', 'date', 'ngay giao', 'ngay', '送货日期', '日期']),
      f('item', '품목', 'text', ['품목명', '대표품목']),
      f('qty', '수량', 'qty', ['총수량', '수량합계', '수량 합계', '합계수량', '납품수량', 'total quantity', 'total qty', 'tong so luong', '总数量']),
      f('total', '금액', 'money', ['합계금액', '총합계', '총금액', '공급가액', '합계', '총액', 'grand total', 'total amount', 'total', 'tong cong', 'tong tien', 'cong :', '合计', '금액']),
      CURRENCY,
    ],
  },
  contract: {
    label: '계약서', process: 'CTR',
    signs: [['단가계약서', 10], ['계약서', 8], ['계약기간', 4], ['계약 기간', 4], ['계약번호', 3], ['갑', 0.5], ['agreement', 7], ['contract no', 5], ['effective date', 3], ['hop dong', 8], ['合同', 8]],
    fields: [
      f('contract_no', '계약번호', 'code', ['계약번호', '계약 번호', 'contract no', 'contract number', 'agreement no', 'hop dong so', 'so hop dong', '合同编号', '合同号']),
      f('party', '계약 상대', 'text', ['계약상대자', '계약상대', '계약 상대', '공급자', '수급인', '을', 'supplier', 'seller', 'contractor', 'ben ban', 'ben b', '供方', '乙方', '거래처']),
      f('start_date', '계약 시작일', 'date', ['계약시작일', '시작일', '착수일', 'effective date', 'start date', 'commencement date', 'ngay hieu luc', '生效日期']),
      f('end_date', '계약 만료일', 'date', ['계약만료일', '계약종료일', '만료일', '종료일', '준공일', 'expiry date', 'expiration date', 'end date', 'ngay het han', '终止日期', '到期日']),
      f('amount', '계약금액', 'money', ['계약금액', '총계약금액', '도급금액', '계약 금액', 'contract amount', 'contract value', 'contract price', 'gia tri hop dong', '合同金额']),
      f('unit_price', '계약 단가', 'money', ['계약단가', '계약 단가', '단가', 'unit price', 'don gia', '单价']),
      f('signed_date', '서명일', 'date', ['계약체결일', '체결일', '계약일자', '계약일', '서명일', 'signed date', 'date of signature', 'signed on', 'ngay ky', '签订日期']),
      CURRENCY,
    ],
  },
  bankbook: {
    label: '통장 사본', process: 'P2P',
    signs: [['통장사본', 10], ['통장 사본', 10], ['예금주', 6], ['보통예금', 5], ['계좌개설', 4], ['예금통장', 6], ['bank account certificate', 9], ['account holder', 5], ['chu tai khoan', 6], ['开户许可证', 8], ['户名', 5]],
    fields: [
      { ...BANK, words: ['은행명', '은행', '금융기관', ...BANK.words] }, ACCOUNT,
      f('holder', '예금주', 'text', ['예금주명', '예금주', '계좌주', 'account holder', 'account name', 'beneficiary', 'chu tai khoan', 'ten tai khoan', '户名', '성명']),
    ],
  },
  bl: {
    label: '선하증권', process: 'O2C',
    signs: [['bill of lading', 12], ['선하증권', 12], ['b/l no', 6], ['port of loading', 5], ['consignee', 4], ['notify party', 4], ['van don', 6], ['提单', 9]],
    fields: [
      f('bl_no', '선하증권 번호', 'code', ['b/l number', 'b/l no', 'bl no', 'bill of lading no', 'bill of lading number', '선하증권번호', '선하증권 번호', 'so van don', '提单号']),
      f('ship_date', '선적일', 'date', ['shipped on board', 'on board date', 'laden on board', 'date of shipment', 'shipped on', '선적일자', '선적일', 'ngay xep hang', '装船日期', 'date of issue']),
      f('shipper', '화주', 'text', ['shipper/exporter', 'shipper', 'exporter', '송하인', '화주', 'nguoi gui hang', '发货人']),
      f('consignee', '수하인', 'text', ['consignee', '수하인', 'nguoi nhan hang', '收货人']),
    ],
  },
  unknown: { label: '종류를 모르는 문서', process: 'P2P', signs: [], fields: [] },
};

export const DOC_KINDS = Object.keys(KINDS) as DocKind[];
export const kindLabel = (k: DocKind): string => KINDS[k].label;
export const fieldSpec = (k: DocKind, key: string): FieldSpec | undefined => KINDS[k].fields.find((x) => x.key === key);

/** 소수점이 있는 통화는 '원'을 붙이지 않게 숫자로 보인다. 통화는 따로 적는다 */
export const formatOf = (s: FieldSpec, currency: string): ValueFormat =>
  (s.type === 'money' ? (currency === 'KRW' ? 'krw' : 'num') : s.type === 'date' ? 'date' : s.type === 'datetime' ? 'datetime' : s.type === 'qty' ? 'num' : 'text');

/** 이 문서의 전체 금액과 상대 이름이 어느 항목인지 */
export const TOTAL_KEY: Partial<Record<DocKind, string>> = { receipt: 'total', tax_invoice: 'total', invoice: 'total', statement: 'total', contract: 'amount' };
export const PARTY_KEY: Partial<Record<DocKind, string>> = { receipt: 'merchant', tax_invoice: 'supplier', invoice: 'supplier', statement: 'supplier', contract: 'party', bankbook: 'holder', bl: 'consignee' };
export const DATE_KEY: Partial<Record<DocKind, string>> = { receipt: 'used_at', tax_invoice: 'issue_date', invoice: 'issue_date', statement: 'delivery_date', contract: 'signed_date', bl: 'ship_date' };
