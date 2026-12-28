// 데모에서 바로 올려 볼 수 있는 문서. 지금 원장에 있는 거래로 만들고, 일부는 일부러 한 곳만 다르게 적는다.
// 고르는 순서를 날짜와 번호로 정해 두어 언제 불러도 같은 문서가 나온다.
import type { DocLine, DocSample } from '../api/contract.ts';
import type { Db, Params, Row } from '../db/types.ts';
import { dateKo } from '../format.ts';
import { addDays, isWeekend } from '../time.ts';
import { cardTail, digitsOf } from './values.ts';

type Data = DocSample['data'];
interface Picker { mart: Db; today: string; name: Map<string, { entity: string; short: string }> }

const one = (p: Picker, sql: string, params: Params = {}): Row | undefined => p.mart.get(sql, { today: p.today, ...params });
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string => String(v ?? '');

function make(p: Picker, id: string, code: unknown, kind: DocSample['kind'], layout: DocSample['layout'], title: string, hint: string, data: Data): DocSample {
  const e = p.name.get(s(code));
  return { id, kind, entity_code: s(code), short_name: e?.short ?? s(code), title, hint, layout, data: { ...(e && layout !== 'receipt' && layout !== 'bankbook' ? { buyer: e.entity } : {}), ...data } };
}

// ───────────── 영수증 ─────────────

const GOODS: Record<string, string> = { 일반음식점: '식사', 카페: '음료', 주유: '유류', 마트: '생활용품', 편의점: '간식과 음료', 사무용품: '사무용품', 숙박: '객실 1박' };

/** 부가세는 우리나라 카드 전표처럼 합계의 11분의 1 */
function receiptData(r: Row, total = n(r.amount)): Data {
  const vn = r.country === 'VN';
  const vat = r.country === 'KR' ? Math.round(total / 11) : vn ? Math.round((total * 8) / 108) : 0;
  const line: DocLine = { name: vn ? 'Suất ăn' : (GOODS[s(r.merchant_category)] ?? '물품'), qty: 1, unit_price: total, amount: total };
  return { language: vn ? 'vi' : 'ko', currency: s(r.currency), merchant: s(r.merchant_name), biz_no: s(r.merchant_biz_no), used_at: s(r.used_at), lines: [line], supply: total - vat, vat, total, card_last4: cardTail(r.card_id), approval_no: digitsOf(r.txn_id) };
}

/** 평일 낮에 식당에서 쓰고 정산까지 끝난 건. 같은 가맹점에서 같은 날 쓴 다른 건이 없어야 어느 거래인지 분명하다 */
const RECEIPT = `SELECT * FROM card_transactions t WHERE t.entity_code = :e AND t.used_at BETWEEN date(:today, '-45 days') AND date(:today, '-8 days') AND t.approval_status = '승인' AND t.receipt_attached = 1
  AND strftime('%H', t.used_at) BETWEEN '11' AND '19' AND strftime('%w', t.used_at) BETWEEN '1' AND '5'
  AND NOT EXISTS (SELECT 1 FROM card_transactions o WHERE o.entity_code = t.entity_code AND o.merchant_name = t.merchant_name AND o.txn_id <> t.txn_id AND substr(o.used_at, 1, 10) = substr(t.used_at, 1, 10))
  AND NOT EXISTS (SELECT 1 FROM risk_alerts a WHERE a.ref_type = 'card_transactions' AND a.ref_id = t.txn_id AND a.entity_code = t.entity_code)`;
const pickReceipt = (p: Picker, e: string, where: string, skip = 0): Row | undefined => one(p, `${RECEIPT} AND ${where} ORDER BY t.used_at, t.txn_id LIMIT 1 OFFSET ${skip}`, { e });
const MEAL = "t.country = 'KR' AND t.merchant_category = '일반음식점' AND t.amount BETWEEN 30000 AND 200000";

/** 내장 글자 인식은 '녘'과 '숯'을 비슷한 글자로 읽는다. 모두 맞는다고 적은 문서는 그런 가맹점을 피해 고른다 */
const PLAIN = "t.merchant_name NOT LIKE '%녘%' AND t.merchant_name NOT LIKE '%숯%'";

const receiptOk = (p: Picker): DocSample | null => {
  const r = pickReceipt(p, 'KR10', `${MEAL} AND ${PLAIN}`);
  return r ? make(p, 'receipt-ok', 'KR10', 'receipt', 'receipt', `${s(r.merchant_name)} 영수증`, '카드 사용 내역과 모두 맞는 영수증입니다.', receiptData(r)) : null;
};
const receiptSwap = (p: Picker): DocSample | null => {
  const r = pickReceipt(p, 'KR60', `${MEAL} AND CAST(substr(CAST(t.amount AS INTEGER), 1, 1) AS INTEGER) > CAST(substr(CAST(t.amount AS INTEGER), 2, 1) AS INTEGER) AND substr(CAST(t.amount AS INTEGER), 2, 1) <> '0'`);
  if (!r) return null;
  const t = String(Math.round(n(r.amount)));
  return make(p, 'receipt-swap', 'KR60', 'receipt', 'receipt', `${s(r.merchant_name)} 영수증`, '금액의 숫자 두 자리가 원장과 뒤바뀐 영수증입니다.', receiptData(r, Number(t[1] + t[0] + t.slice(2))));
};
/** 이미 다른 사람이 올려 둔 영수증(seed/docs.ts)과 같은 거래 */
const usedReceipt = (p: Picker): Row | undefined => pickReceipt(p, 'KR40', MEAL);
const receiptTwice = (p: Picker): DocSample | null => {
  const r = usedReceipt(p);
  return r ? make(p, 'receipt-twice', 'KR40', 'receipt', 'receipt', `${s(r.merchant_name)} 영수증 다시 찍은 것`, '이미 한 번 쓴 영수증입니다. 다시 올리면 알려 줍니다.', receiptData(r)) : null;
};
const receiptNone = (p: Picker, skip = 0): DocSample | null => {
  const r = pickReceipt(p, 'KR50', MEAL, skip);
  if (!r) return null;
  // 이 법인이 앞뒤 나흘 동안 그 가맹점에서 카드를 쓴 적이 없는 평일을 고른다
  let day = '';
  for (let i = 12; i < 60 && !day; i += 1) {
    const d = addDays(p.today, -i);
    if (!isWeekend(d) && !one(p, "SELECT 1 AS x FROM card_transactions WHERE entity_code = 'KR50' AND merchant_name = :m AND used_at BETWEEN date(:d, '-4 days') AND date(:d, '+5 days') LIMIT 1", { m: r.merchant_name, d })) day = d;
  }
  if (!day) return null;
  const { card_last4: _c, approval_no: _a, ...data } = receiptData(r);
  return make(p, 'receipt-none', 'KR50', 'receipt', 'receipt', `${s(r.merchant_name)} 현금 영수증`, '법인카드 사용 내역에 없는 영수증입니다.', { ...data, used_at: `${day} ${s(r.used_at).slice(11)}` });
};
const receiptVn = (p: Picker): DocSample | null => {
  const r = pickReceipt(p, 'VN11', "t.country = 'VN' AND t.merchant_category = '일반음식점' AND t.amount >= 300000");
  return r ? make(p, 'receipt-vn', 'VN11', 'receipt', 'receipt', `${s(r.merchant_name)} 영수증`, '베트남어로 적힌 영수증입니다. 천 단위를 점으로 적습니다.', receiptData(r)) : null;
};

// ───────────── 송장 ─────────────

const INVOICE = `SELECT i.*, v.vendor_name, v.biz_no, v.ceo_name, v.address, v.bank_name, v.bank_account, t.item_name FROM ap_invoices i JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id
  JOIN purchase_orders o ON o.entity_code = i.entity_code AND o.po_no = i.po_no LEFT JOIN items t ON t.entity_code = o.entity_code AND t.item_code = o.item_code`;
/** 입고와 수량이 맞고, 알림이 걸리지 않은 송장 */
const CLEAN = `i.invoice_date BETWEEN date(:today, '-60 days') AND date(:today, '-10 days') AND v.status = '정상'
  AND i.qty = (SELECT sum(g.qty) FROM goods_receipts g WHERE g.entity_code = i.entity_code AND g.po_no = i.po_no) AND abs(i.unit_price - o.unit_price) < 0.005
  AND NOT EXISTS (SELECT 1 FROM risk_alerts a WHERE a.entity_code = i.entity_code AND a.ref_id IN (i.invoice_id, i.po_no, i.vendor_id))`;
const lineOf = (r: Row, unit: unknown = r.unit_price): DocLine => ({ name: s(r.item_name) || s(r.description), qty: n(r.qty), unit_price: n(unit), amount: n(r.supply_amount) });
function invoiceData(r: Row, account = s(r.bank_account)): Data {
  return { language: 'en', currency: s(r.currency), supplier: s(r.vendor_name), address: s(r.address), invoice_no: s(r.vendor_invoice_no), issue_date: s(r.invoice_date), po_no: s(r.po_no), lines: [lineOf(r)], supply: n(r.supply_amount), vat: n(r.vat_amount), total: n(r.amount), bank: s(r.bank_name), account };
}

const taxOk = (p: Picker, skip = 0): DocSample | null => {
  const r = one(p, `${INVOICE} WHERE i.entity_code = 'KR30' AND ${CLEAN} ORDER BY i.invoice_date, i.invoice_id LIMIT 1 OFFSET ${skip}`);
  return r ? make(p, 'tax-ok', 'KR30', 'tax_invoice', 'tax_invoice', `${s(r.vendor_name)} 세금계산서`, '매입 송장과 모두 맞는 세금계산서입니다.', { supplier: s(r.vendor_name), biz_no: s(r.biz_no), ceo: s(r.ceo_name), address: s(r.address), issue_date: s(r.invoice_date), lines: [lineOf(r)], supply: n(r.supply_amount), vat: n(r.vat_amount), total: n(r.amount), approval_no: s(r.vendor_invoice_no) }) : null;
};
const invoiceOk = (p: Picker, e = 'US13'): DocSample | null => {
  const r = one(p, `${INVOICE} WHERE i.entity_code = '${e}' AND ${CLEAN} ORDER BY i.invoice_date, i.invoice_id LIMIT 1`);
  return r ? make(p, 'invoice-ok', e, 'invoice', 'invoice', `${s(r.vendor_name)} 인보이스`, '영어로 적힌 인보이스입니다. 송장과 계좌가 모두 맞습니다.', invoiceData(r)) : null;
};
/** 계좌를 바꾼 뒤 큰돈이 나간 거래처가 그 전에 보내온 진짜 송장. 여기에는 원래 계좌가 적혀 있다 */
const invoiceAccount = (p: Picker): DocSample | null => {
  const r = one(p, `${INVOICE} JOIN payments m ON m.entity_code = i.entity_code AND m.invoice_id = i.invoice_id JOIN vendor_changes c ON c.entity_code = i.entity_code AND c.vendor_id = i.vendor_id AND c.field = '계좌번호' AND c.new_value = v.bank_account
    WHERE i.entity_code = 'VN11' AND i.invoice_date < c.changed_at AND m.paid_at BETWEEN c.changed_at AND datetime(c.changed_at, '+14 days') AND c.old_value IS NOT NULL ORDER BY m.amount_krw DESC, i.invoice_id LIMIT 1`);
  if (!r) return null;
  const old = one(p, "SELECT old_value AS v FROM vendor_changes WHERE entity_code = 'VN11' AND vendor_id = :v AND field = '계좌번호' ORDER BY changed_at DESC LIMIT 1", { v: r.vendor_id });
  return make(p, 'invoice-account', 'VN11', 'invoice', 'invoice', `${s(r.vendor_name)} 인보이스`, `${dateKo(s(r.invoice_date), p.today)}에 받은 인보이스입니다. 여기 적힌 계좌와 지금 등록된 계좌가 다릅니다.`, invoiceData(r, s(old?.v)));
};

// ───────────── 명세서, 계약서, 통장 ─────────────

const statementShort = (p: Picker, skip = 0): DocSample | null => {
  const r = one(p, `SELECT i.*, v.vendor_name, v.biz_no, t.item_name, g.gr_date, g.qty AS got FROM ap_invoices i JOIN vendors v ON v.entity_code = i.entity_code AND v.vendor_id = i.vendor_id JOIN goods_receipts g ON g.entity_code = i.entity_code AND g.po_no = i.po_no LEFT JOIN items t ON t.entity_code = g.entity_code AND t.item_code = g.item_code
    WHERE i.entity_code = 'KR10' AND i.invoice_date >= date(:today, '-90 days') AND i.qty > g.qty * 1.03 AND (SELECT count(*) FROM goods_receipts x WHERE x.entity_code = i.entity_code AND x.po_no = i.po_no) = 1 ORDER BY i.invoice_date DESC, i.invoice_id LIMIT 1 OFFSET ${skip}`);
  return r ? make(p, 'statement-short', 'KR10', 'statement', 'statement', `${s(r.vendor_name)} 거래명세서`, '창고에 들어온 수량보다 많이 적힌 거래명세서입니다.', { supplier: s(r.vendor_name), biz_no: s(r.biz_no), po_no: s(r.po_no), delivery_date: s(r.gr_date), item: s(r.item_name), lines: [lineOf(r)], qty: n(r.qty), total: n(r.supply_amount) }) : null;
};
const statementOk = (p: Picker): DocSample | null => {
  const r = one(p, `${INVOICE.replace('SELECT i.*', 'SELECT i.*, (SELECT g.gr_date FROM goods_receipts g WHERE g.entity_code = i.entity_code AND g.po_no = i.po_no LIMIT 1) AS gr_date')} WHERE i.entity_code = 'KR20' AND ${CLEAN} AND o.contract_no IS NULL AND (SELECT count(*) FROM goods_receipts x WHERE x.entity_code = i.entity_code AND x.po_no = i.po_no) = 1 ORDER BY i.invoice_date, i.invoice_id LIMIT 1`);
  return r ? make(p, 'statement-ok', 'KR20', 'statement', 'statement', `${s(r.vendor_name)} 거래명세서`, '입고 기록과 모두 맞는 거래명세서입니다.', { supplier: s(r.vendor_name), biz_no: s(r.biz_no), po_no: s(r.po_no), delivery_date: s(r.gr_date), item: s(r.item_name), lines: [lineOf(r)], qty: n(r.qty), total: n(r.supply_amount) }) : null;
};
const contractSample = (p: Picker, id: string, r: Row, hint: string): DocSample => make(p, id, r.entity_code, 'contract', 'contract', `${s(r.vendor_name)} 단가계약서`, hint, { title: s(r.title), contract_no: s(r.contract_no), party: s(r.vendor_name), item: s(r.item_name), unit_price: n(r.unit_price), amount: n(r.amount_krw), start_date: s(r.start_date), end_date: s(r.end_date), signed_date: s(r.signed_date) });
const contractPrice = (p: Picker): DocSample | null => {
  const r = one(p, `SELECT c.*, v.vendor_name, t.item_name FROM contracts c JOIN vendors v ON v.entity_code = c.entity_code AND v.vendor_id = c.vendor_id LEFT JOIN items t ON t.entity_code = c.entity_code AND t.item_code = c.item_code
    WHERE c.entity_code = 'KR20' AND c.unit_price > 0 AND EXISTS (SELECT 1 FROM purchase_orders o WHERE o.entity_code = c.entity_code AND o.vendor_id = c.vendor_id AND o.contract_no = c.contract_no AND o.item_code = c.item_code AND o.unit_price > c.unit_price * 1.03 AND o.po_date >= date(:today, '-90 days') AND o.status <> '취소')
    ORDER BY c.contract_no LIMIT 1`);
  return r ? contractSample(p, 'contract-price', r, '계약서의 단가보다 비싸게 낸 발주가 있는 계약입니다.') : null;
};
/** 예금주가 대표자 개인 이름인 통장 사본 */
const bankbookHolder = (p: Picker): DocSample | null => {
  const r = one(p, "SELECT * FROM vendors v WHERE v.entity_code = 'KR40' AND v.status = '정상' AND v.ceo_name IS NOT NULL AND v.category IN ('부품', '원자재', '용역') AND NOT EXISTS (SELECT 1 FROM risk_alerts a WHERE a.entity_code = v.entity_code AND a.ref_id = v.vendor_id) ORDER BY v.vendor_id LIMIT 1");
  return r ? make(p, 'bankbook-holder', 'KR40', 'bankbook', 'bankbook', `${s(r.vendor_name)} 통장 사본`, '계좌번호는 등록된 것과 같은데 예금주가 다른 통장입니다.', { bank: s(r.bank_name), account: s(r.bank_account), holder: s(r.ceo_name), opened_date: s(r.created_date) }) : null;
};

// ───────────── 이미 올려 둔 문서 ─────────────

/** 만료된 계약으로 발주가 이어진 단가계약서 */
const contractLate = (p: Picker): DocSample | null => {
  const r = one(p, `SELECT c.*, v.vendor_name, t.item_name FROM contracts c JOIN vendors v ON v.entity_code = c.entity_code AND v.vendor_id = c.vendor_id LEFT JOIN items t ON t.entity_code = c.entity_code AND t.item_code = c.item_code
    WHERE c.entity_code = 'KR40' AND coalesce(c.auto_renew, 0) = 0 AND EXISTS (SELECT 1 FROM purchase_orders o WHERE o.entity_code = c.entity_code AND o.vendor_id = c.vendor_id AND o.contract_no = c.contract_no AND o.po_date > c.end_date) ORDER BY c.contract_no LIMIT 1`);
  return r ? contractSample(p, 'contract-late', r, '기간이 끝난 뒤에도 발주가 이어진 계약입니다.') : null;
};
/** 봉사료가 붙기 전에 받은 것처럼 합계가 원장보다 만 원 많은 영수증 */
const receiptOver = (p: Picker): DocSample | null => {
  const r = pickReceipt(p, 'KR20', MEAL, 1);
  return r ? make(p, 'receipt-over', 'KR20', 'receipt', 'receipt', `${s(r.merchant_name)} 영수증`, '합계가 원장보다 만 원 많은 영수증입니다.', receiptData(r, n(r.amount) + 10_000)) : null;
};
const receiptUsed = (p: Picker): DocSample | null => {
  const r = usedReceipt(p);
  return r ? make(p, 'receipt-used', 'KR40', 'receipt', 'receipt', `${s(r.merchant_name)} 영수증`, '카드 사용 내역과 모두 맞는 영수증입니다.', receiptData(r)) : null;
};
const bankbookOk = (p: Picker): DocSample | null => {
  const r = one(p, "SELECT * FROM vendors v WHERE v.entity_code = 'KR60' AND v.status = '정상' AND v.category = '용역' AND NOT EXISTS (SELECT 1 FROM risk_alerts a WHERE a.entity_code = v.entity_code AND a.ref_id = v.vendor_id) ORDER BY v.vendor_id LIMIT 1");
  return r ? make(p, 'bankbook-ok', 'KR60', 'bankbook', 'bankbook', `${s(r.vendor_name)} 통장 사본`, '등록된 계좌와 같은 통장 사본입니다.', { bank: s(r.bank_name), account: s(r.bank_account), holder: s(r.account_holder || r.vendor_name), opened_date: s(r.created_date) }) : null;
};

const picker = (mart: Db, today: string): Picker => ({ mart, today, name: new Map(mart.all<{ c: string; e: string; h: string }>('SELECT entity_code AS c, entity_name AS e, short_name AS h FROM entities').map((r) => [r.c, { entity: r.e, short: r.h }])) });

/** 데모를 처음 열 때 이미 처리해 둔 문서. 올려 보는 문서와 겹치지 않는 거래로 만든다(영수증을 두 번 쓴 이야기의 앞 장만 같다) */
export function pastSamples(mart: Db, today: string): Record<'used' | 'over' | 'short' | 'late' | 'none' | 'tax' | 'invoice' | 'bankbook', DocSample | null> {
  const p = picker(mart, today);
  // 올려 보는 문서(첫 번째)와 다른 가게를 쓴다. 맞는 영수증이 둘뿐인 날도 있다
  return { used: receiptUsed(p), over: receiptOver(p), short: statementShort(p, 1), late: contractLate(p), none: receiptNone(p, 2) ?? receiptNone(p, 1), tax: taxOk(p, 1), invoice: invoiceOk(p, 'DE21'), bankbook: bankbookOk(p) };
}

const SAMPLES: ((p: Picker) => DocSample | null)[] = [receiptOk, receiptSwap, invoiceAccount, statementShort, contractPrice, bankbookHolder, receiptTwice, receiptNone, taxOk, invoiceOk, receiptVn, statementOk];

export function docSamples(mart: Db, today: string): DocSample[] {
  const p = picker(mart, today);
  return SAMPLES.map((f) => f(p)).filter((x): x is DocSample => x != null);
}
