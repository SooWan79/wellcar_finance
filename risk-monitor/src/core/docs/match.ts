// 문서와 같은 거래를 원장에서 찾는다. 볼 수 있는 법인 안에서만 찾고, 왜 골랐는지 까닭을 함께 적는다.
import type { DocCandidate, DocKind } from '../api/contract.ts';
import type { Db, Params, Row, SqlValue } from '../db/types.ts';
import { dateKo, dateTimeKo, int } from '../format.ts';
import { addDays, diffDays, hasTime } from '../time.ts';
import type { FieldValue } from './extract.ts';
import { PARTY_KEY, TOTAL_KEY } from './kinds.ts';
import { around, cardTail, digitSlip, digitsOf, distance, lookalike, nameKey, nameLike, plain, wholeMoney } from './values.ts';

/** 대사에 쓰는 문서 값. 통화를 모르면 null */
export interface DocValues { kind: DocKind; values: Record<string, FieldValue>; alts: Record<string, string[]>; currency: string | null }

/** 원장의 한 건을 문서와 같은 항목 이름으로 옮긴 것 */
export interface Ledger {
  ref_type: string; ref_id: string; entity_code: string; title: string;
  values: Record<string, SqlValue>;
  currency: string; amount_krw: number | null;
  /** 원래 행. 더 볼 것이 있을 때 쓴다 */
  row: Row;
}

export const REF_TABLES: Record<DocKind, string[]> = {
  receipt: ['card_transactions'], tax_invoice: ['ap_invoices'], invoice: ['ap_invoices'], statement: ['goods_receipts', 'purchase_orders'], contract: ['contracts'], bankbook: ['vendors'], bl: ['ar_invoices'], unknown: [],
};
const REF_KEY: Record<string, string> = { card_transactions: 'txn_id', ap_invoices: 'invoice_id', goods_receipts: 'gr_no', purchase_orders: 'po_no', contracts: 'contract_no', vendors: 'vendor_id', ar_invoices: 'ar_id' };

const VENDOR = 'v.vendor_name, v.biz_no, v.status AS vendor_status, v.bank_name, v.bank_account, v.account_holder';
const ON_VENDOR = 'LEFT JOIN vendors v ON v.entity_code = a.entity_code AND v.vendor_id = a.vendor_id';
const BASE: Record<string, string> = {
  card_transactions: 'SELECT a.* FROM card_transactions a',
  ap_invoices: `SELECT a.*, ${VENDOR} FROM ap_invoices a ${ON_VENDOR}`,
  goods_receipts: `SELECT a.*, p.unit_price, p.currency, p.amount_krw AS po_krw, p.qty AS po_qty, p.contract_no, p.po_date, i.item_name, ${VENDOR} FROM goods_receipts a LEFT JOIN purchase_orders p ON p.entity_code = a.entity_code AND p.po_no = a.po_no LEFT JOIN items i ON i.entity_code = a.entity_code AND i.item_code = a.item_code ${ON_VENDOR}`,
  purchase_orders: `SELECT a.*, i.item_name, ${VENDOR} FROM purchase_orders a LEFT JOIN items i ON i.entity_code = a.entity_code AND i.item_code = a.item_code ${ON_VENDOR}`,
  contracts: `SELECT a.*, ${VENDOR} FROM contracts a ${ON_VENDOR}`,
  vendors: 'SELECT a.*, a.status AS vendor_status FROM vendors a',
  ar_invoices: 'SELECT a.*, c.customer_name, e.entity_name FROM ar_invoices a LEFT JOIN customers c ON c.entity_code = a.entity_code AND c.customer_id = a.customer_id LEFT JOIN entities e ON e.entity_code = a.entity_code',
};

/** 원장 금액을 그 통화로 적은 글 */
export const moneyText = (n: number, currency: string): string => (currency === 'KRW' ? `${int(n)}원` : `${currency} ${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: wholeMoney(currency) ? 0 : 2 }).format(n)}`);

function toLedger(table: string, r: Row, today: string): Ledger {
  const n = (k: string): number | null => (r[k] == null ? null : Number(r[k]));
  const s = (k: string): string => String(r[k] ?? '');
  const currency = s('currency') || 'KRW';
  const base = { ref_type: table, ref_id: s(REF_KEY[table]), entity_code: s('entity_code'), currency, amount_krw: n('amount_krw'), row: r };
  switch (table) {
    case 'card_transactions': return { ...base, title: `${dateTimeKo(s('used_at'), today)} ${s('merchant_name') || '가맹점 이름 없음'}, ${moneyText(n('amount') ?? 0, currency)}`, values: { merchant: r.merchant_name, biz_no: r.merchant_biz_no, used_at: r.used_at, total: r.amount, card_last4: cardTail(r.card_id), approval_no: r.txn_id, currency } };
    case 'ap_invoices': return { ...base, title: `${s('vendor_name') || '이름 없는 거래처'} 송장 ${s('vendor_invoice_no') || s('invoice_id')}, ${moneyText(n('amount') ?? 0, currency)}`, values: { supplier: r.vendor_name, biz_no: r.biz_no, issue_date: r.invoice_date, supply: r.supply_amount, vat: r.vat_amount, total: r.amount, approval_no: r.vendor_invoice_no, invoice_no: r.vendor_invoice_no, currency, bank: r.bank_name, account: r.bank_account, po_no: r.po_no } };
    case 'goods_receipts': case 'purchase_orders': {
      const received = table === 'goods_receipts';
      const amount = r.unit_price == null || r.qty == null ? null : Number(r.unit_price) * Number(r.qty);
      const share = received && n('po_qty') ? ((n('po_krw') ?? 0) * (n('qty') ?? 0)) / n('po_qty')! : n('amount_krw');
      return { ...base, amount_krw: share == null ? null : Math.round(share), title: received ? `${dateKo(s('gr_date'), today)} ${s('vendor_name')} 입고 ${s('gr_no')}, ${s('item_name') || s('item_code')} ${int(n('qty') ?? 0)}개` : `${s('vendor_name')} 발주 ${s('po_no')}, ${s('item_name') || s('item_code')} ${int(n('qty') ?? 0)}개`,
        values: { supplier: r.vendor_name, po_no: r.po_no, delivery_date: received ? r.gr_date : null, item: r.item_name, qty: r.qty, total: amount == null ? null : wholeMoney(currency) ? Math.round(amount) : Math.round(amount * 100) / 100, currency } };
    }
    case 'contracts': return { ...base, title: `${s('vendor_name')} ${s('title')}, ${s('contract_no')}`, values: { contract_no: r.contract_no, party: r.vendor_name, start_date: r.start_date, end_date: r.end_date, amount: r.amount_krw, unit_price: r.unit_price, signed_date: r.signed_date, currency } };
    case 'vendors': return { ...base, currency: 'KRW', amount_krw: null, title: `${s('vendor_name')}, 거래처 ${s('vendor_id')}`, values: { bank: r.bank_name, account: r.bank_account, holder: r.account_holder ?? r.vendor_name } };
    default: return { ...base, title: `${s('customer_name') || '이름 없는 고객'} 매출 ${s('ar_id')}, ${moneyText(n('amount') ?? 0, currency)}`, values: { bl_no: r.bl_no, ship_date: r.ship_date, shipper: r.entity_name, consignee: r.customer_name } };
  }
}

/** 글자 인식은 PO2610을 P02610이나 PO261O로 읽는다. 번호로 찾을 때 두 모양을 다 넣는다 */
const variants = (v: FieldValue): string => { const t = String(v ?? ''); return JSON.stringify([...new Set([t, t.toUpperCase(), t.replace(/(?<=^[A-Za-z]*)0/, 'O'), t.replace(/(?<=\d)[Oo]/g, '0')])]); };
const inCodes = 'a.entity_code IN (SELECT value FROM json_each(:codes))';

/** 번호로 한 건을 꺼낸다. 법인마다 같은 번호를 쓰므로 여러 건이 나올 수 있다 */
export function findRef(mart: Db, table: string, id: string, codes: string[], today: string): Ledger[] {
  const key = REF_KEY[table];
  if (!key) return [];
  return mart.all(`${BASE[table]} WHERE ${inCodes} AND a.${key} = :id`, { codes: JSON.stringify(codes), id }).map((r) => toLedger(table, r, today));
}

/** 그 달의 원화 환율. 없으면 그 앞 달 */
export function rateOf(mart: Db, currency: string, day: string): number | null {
  if (currency === 'KRW') return 1;
  const r = mart.get<{ r: number }>('SELECT rate_krw AS r FROM fx_rates WHERE currency = :c AND month <= :m ORDER BY month DESC LIMIT 1', { c: currency, m: day.slice(0, 7) });
  return r?.r ?? null;
}

// ───────────── 점수 ─────────────

const AUTO = 60;
const LEAD = 10;
const KEEP = 25;

type Point = [number, string];

/** 원장의 그 금액이 어느 통화인지. 계약금액은 외화 계약도 원화로만 적혀 있다 */
export const ledgerCurrency = (l: Ledger, key: string): string => (l.ref_type === 'contracts' && key === 'amount' ? 'KRW' : l.currency);

/** 문서 금액이 원장 금액과 맞는 정도. 외화는 원화로 바꾼 금액과도 견준다 */
function amountPoint(d: DocValues, key: string, l: Ledger, full: number): Point | null {
  const doc = d.values[key];
  if (typeof doc !== 'number' || !doc) return null;
  const same = !d.currency || d.currency === ledgerCurrency(l, key);
  const list = [same ? Number(l.values[key] ?? NaN) : NaN, !d.currency || d.currency === 'KRW' ? l.amount_krw ?? NaN : NaN].filter(Number.isFinite);
  // 취소 전표의 금액은 음수다. 원장은 취소를 음수 한 줄로 따로 올리거나, 원래 거래의 상태만 바꾼다
  if (doc < 0 && list.every((x) => x > 0)) {
    const p = amountPoint({ ...d, values: { ...d.values, [key]: -doc } }, key, l, full);
    return p && (l.row.approval_status === '취소' ? p : [p[0] * 0.55, '취소하기 전 거래와 금액이 비슷합니다']);
  }
  if (list.some((x) => Math.abs(x - doc) <= 1)) return [full, '금액이 같습니다'];
  // 45,000원과 49,000원처럼 0을 빼면 두 자리뿐인 금액은 우연히도 한 자리만 다르다
  const long = (x: number) => String(Math.round(Math.abs(x))).replace(/0+$/, '').length > 2;
  if (list.some((x) => { const slip = digitSlip(x, doc); return slip === '자리 바뀜' || (slip && (long(x) || long(doc))); })) return [full * 0.55, '금액의 숫자 한두 자리만 다릅니다'];
  // 부가세를 빼고 적은 문서가 있다
  if (list.some((x) => Math.abs(x - doc * 1.1) <= 2 || Math.abs(x * 1.1 - doc) <= 2)) return [full * 0.6, '부가세를 빼면 금액이 같습니다'];
  if (list.some((x) => Math.abs(x - doc) <= Math.abs(x) * 0.01)) return [full * 0.5, '금액이 거의 같습니다'];
  return null;
}
function namePoint(doc: FieldValue, erp: SqlValue, full: number, what: string): Point | null {
  const k = nameLike(doc, erp);
  return k === 1 ? [full, `${what} 이름이 같습니다`] : k >= 0.7 ? [full * 0.6, `${what} 이름이 비슷합니다`] : null;
}
const numberPoint = (doc: FieldValue, erp: SqlValue, full: number, what: string): Point | null => {
  if (!doc || !erp) return null;
  if (plain(doc) === plain(erp)) return [full, `${what}가 같습니다`];
  return lookalike(doc) === lookalike(erp) ? [full * 0.7, `${what}가 0과 O처럼 헷갈리는 글자만 다릅니다`] : null;
};
/** 두 가지로 읽히는 날짜는 원장에 가까운 쪽으로 센다 */
export function nearestDate(d: DocValues, key: string, erp: SqlValue): string | null {
  const own = d.values[key];
  if (typeof own !== 'string') return null;
  if (typeof erp !== 'string') return own;
  const gap = (x: string) => Math.abs(diffDays(x, erp));
  return [own, ...(d.alts[key] ?? [])].reduce((a, b) => (gap(b) < gap(a) ? b : a));
}
function datePoint(d: DocValues, key: string, erp: SqlValue, full: number, what: string): Point | null {
  const day = nearestDate(d, key, erp);
  if (!day || typeof erp !== 'string') return null;
  const gap = Math.abs(diffDays(day, erp));
  return gap === 0 ? [full, `${what}이 같습니다`] : gap <= 3 ? [full * 0.5, `${what}이 ${gap}일 차이입니다`] : null;
}

/** 쓴 때. 원장이 시각까지 아는데 서로 다르면 다른 거래라는 뜻이다. 같은 가게에서 같은 금액을 며칠마다 쓰는 일이 흔하다 */
function whenPoint(d: DocValues, l: Ledger): Point | null {
  const [at, erp] = [nearestDate(d, 'used_at', l.values.used_at), String(l.values.used_at ?? '')];
  if (!at || !erp) return null;
  const days = Math.abs(diffDays(at, erp));
  const how = days ? `쓴 날이 ${days}일 차이입니다` : '쓴 날이 같습니다';
  const loose: Point = [days ? 0 : 18, how];
  const abroad = l.currency !== 'KRW' || (l.row.country ?? 'KR') !== 'KR';
  // 날짜만 있는 원장은 카드사가 며칠 뒤에 매입한 날을 적어 두기도 한다
  if (!hasTime(erp)) return loose;
  // 취소는 쓴 때보다 늦다
  const later = Number(d.values.total) < 0 && at > erp;
  if (!hasTime(at)) return days > (abroad ? 1 : 0) && !later ? [-40, how] : loose;
  const gap = minutesApart(at, erp);
  if (gap <= 10) return gap <= 1 ? [25, '쓴 시각이 같습니다'] : [8, `쓴 시각이 ${gap}분 차이입니다`];
  // 날짜만 잘못 읽은 것은 하루 단위로, 해외 거래의 시차는 30분 단위로 벌어진다
  if (later || gap % 1440 === 0 || (abroad && gap <= 14 * 60 && Math.min(gap % 30, 30 - (gap % 30)) <= 1)) return loose;
  return days ? [-40, how] : [-22, '쓴 날은 같지만 시각이 다릅니다'];
}
/** 두 쪽에 다 있는 번호가 서로 다르다. 한 자리만 다르면 잘못 읽었을 수 있다 */
const otherNo = (a: unknown, b: unknown): boolean => { const [x, y] = [digitsOf(a), digitsOf(b)]; return x.length > 0 && x.length === y.length && distance(x, y) > 1; };

/** 맞는 것은 더하고 어긋나는 것은 뺀다 */
function points(d: DocValues, l: Ledger): Point[] {
  const v = d.values;
  const e = l.values;
  const out: (Point | null)[] = [];
  switch (d.kind) {
    case 'receipt': {
      const [when, name] = [whenPoint(d, l), namePoint(v.merchant, e.merchant, 20, '가맹점')];
      out.push(amountPoint(d, 'total', l, 40), when, name);
      // 가맹점 이름을 못 읽었어도 사업자번호가 같으면 같은 가게다
      if (v.biz_no && digitsOf(v.biz_no) === digitsOf(e.biz_no)) out.push([35 - (name?.[0] ?? 0), '사업자번호가 같습니다']);
      else if (!name && otherNo(v.biz_no, e.biz_no)) out.push([-25, '사업자번호가 다릅니다']);
      // 같은 카드를 같은 때에 두 곳에서 쓸 수는 없다
      if (v.card_last4 && v.card_last4 === e.card_last4) out.push([when?.[0] === 25 ? 35 : 10, '카드 끝자리가 같습니다']);
      else if (otherNo(v.card_last4, e.card_last4)) out.push([-25, '카드 끝자리가 다릅니다']);
      if (v.approval_no && sameApproval(v.approval_no, e.approval_no)) out.push([45, '승인번호가 같습니다']);
      else if (comparableApproval(v.approval_no, e.approval_no) && otherNo(v.approval_no, e.approval_no)) out.push([-25, '승인번호가 다릅니다']);
      // 날짜와 시각만 같은 것은 같은 때에 카드를 쓴 다른 사람일 뿐이다
      if (when && !out.some((p) => p && p !== when && p[0] > 0)) return [];
      break;
    }
    case 'tax_invoice': case 'invoice':
      out.push(numberPoint(v.invoice_no ?? v.approval_no, e.invoice_no, 50, '송장번호'), amountPoint(d, 'total', l, 25), namePoint(v.supplier, e.supplier, 15, '공급자'), datePoint(d, 'issue_date', e.issue_date, 10, '작성일'), numberPoint(v.po_no, e.po_no, 12, '발주번호'));
      if (v.biz_no && digitsOf(v.biz_no) === digitsOf(e.biz_no)) out.push([15, '사업자번호가 같습니다']);
      break;
    case 'statement':
      out.push(numberPoint(v.po_no, e.po_no, 45, '발주번호'), namePoint(v.supplier, e.supplier, 20, '공급자'), datePoint(d, 'delivery_date', e.delivery_date, 15, '납품일'), amountPoint(d, 'total', l, 15), namePoint(v.item, e.item, 10, '품목'));
      if (typeof v.qty === 'number' && v.qty === e.qty) out.push([15, '수량이 같습니다']);
      break;
    case 'contract':
      out.push(numberPoint(v.contract_no, e.contract_no, 50, '계약번호'), namePoint(v.party, e.party, 25, '계약 상대'), datePoint(d, 'start_date', e.start_date, 15, '시작일'), datePoint(d, 'end_date', e.end_date, 10, '만료일'), datePoint(d, 'signed_date', e.signed_date, 5, '서명일'), amountPoint(d, 'amount', l, 15));
      break;
    case 'bankbook':
      if (v.account && digitsOf(v.account) === digitsOf(e.account)) out.push([65, '계좌번호가 같습니다']);
      out.push(namePoint(v.holder, e.holder, 62, '예금주'), nameLike(v.bank, e.bank) === 1 ? [8, '은행이 같습니다'] : null);
      break;
    case 'bl':
      out.push(numberPoint(v.bl_no, e.bl_no, 65, '선하증권 번호'), datePoint(d, 'ship_date', e.ship_date, 20, '선적일'), namePoint(v.consignee, e.consignee, 25, '수하인'));
      break;
    default:
  }
  const all = out.filter((x): x is Point => x != null);
  // 승인번호나 발주번호는 법인마다 따로 매겨 다른 법인에 같은 번호가 있다. 상대도 금액도 다르면 번호가 같은 것을 절반만 믿는다
  const told = v[PARTY_KEY[d.kind] ?? ''] != null || v[TOTAL_KEY[d.kind] ?? ''] != null;
  const near = all.some((p) => p[0] > 0 && /이름이|금액이|사업자번호가|시각이|카드/.test(p[1]));
  return !told || near || d.kind === 'bankbook' || d.kind === 'bl' ? all : all.map((p): Point => (/번호가/.test(p[1]) ? [p[0] / 2, p[1]] : p));
}

export const minutesApart = (a: string, b: string): number => {
  const m = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16)) / 60_000;
  return Math.abs(m(a) - m(b));
};
/** 원장은 승인번호 앞에 기호를 붙여 두기도 한다. 숫자가 여덟 자리 이상 같으면 같은 번호로 본다 */
export const sameApproval = (a: unknown, b: unknown): boolean => plain(a) === plain(b) || (digitsOf(a).length >= 8 && digitsOf(a) === digitsOf(b));
/** 카드사 승인번호 대신 자체 번호를 쓰는 원장이 많다. 숫자로만 된 같은 길이일 때만 견준다 */
export const comparableApproval = (a: unknown, b: unknown): boolean => /^\d+$/.test(String(a)) && /^\d+$/.test(String(b)) && String(a).length === String(b).length;

/** 두 줄을 같은 것으로 견줄 만한 앞쪽 몇 글자. 거래처가 수만 곳이어도 이름을 하나씩 다 견주지 않게 먼저 거른다 */
function grams(name: FieldValue): string[] {
  const words = String(name ?? '').replace(/주식회사|유한회사|\(주\)|㈜|công ty|tnhh|co\.|ltd\.?|inc\.?|gmbh|corp\.?/gi, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  const out = words.flatMap((w) => (/[가-힣]/.test(w) ? Array.from({ length: Math.min(6, w.length - 1) }, (_, i) => w.slice(i, i + 2)) : [w.slice(0, 5).toLowerCase()]));
  return [...new Set(out)].slice(0, 8);
}
function vendorsLike(mart: Db, codes: string[], name: FieldValue, bizNo: FieldValue): { entity_code: string; vendor_id: string }[] {
  const g = grams(name);
  const p: Params = { codes: JSON.stringify(codes), biz: bizNo ? String(bizNo) : null, digits: digitsOf(bizNo) || null };
  g.forEach((x, i) => { p[`g${i}`] = x; });
  const hits = g.map((_, i) => `(instr(lower(vendor_name), :g${i}) > 0)`).join(' + ') || '0';
  const rows = mart.all<{ entity_code: string; vendor_id: string; vendor_name: string; same: number }>(`SELECT entity_code, vendor_id, vendor_name, (biz_no IN (:biz, :digits)) AS same, ${hits} AS hits FROM vendors
    WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND (biz_no IN (:biz, :digits)${g.length ? ` OR (${hits}) > 0` : ''}) ORDER BY same DESC, hits DESC LIMIT 300`, p);
  const key = nameKey(name);
  return rows.map((r) => ({ ...r, like: r.same ? 2 : key ? nameLike(name, r.vendor_name) : 0 })).filter((r) => r.like >= 0.7).sort((a, b) => b.like - a.like).slice(0, 12);
}

/** 후보가 될 만한 행을 색인이 있는 열로만 모은다 */
function pool(mart: Db, d: DocValues, codes: string[], today: string): Ledger[] {
  const v = d.values;
  const seen = new Map<string, Ledger>();
  const add = (table: string, where: string, params: Params): void => {
    for (const r of mart.all(`${BASE[table]} WHERE ${where} LIMIT 300`, { codes: JSON.stringify(codes), ...params })) { const l = toLedger(table, r, today); seen.set(`${l.entity_code}|${l.ref_type}|${l.ref_id}`, l); }
  };
  /** 날짜로 볼 수 있는 구간. 두 가지로 읽히면 둘 다 본다 */
  const spans = (key: string, n: number): [string, string][] => (typeof v[key] === 'string' ? [String(v[key]), ...(d.alts[key] ?? [])].map((x) => around(x.slice(0, 10), n)) : []);
  const total = typeof v.total === 'number' ? v.total : null;
  switch (d.kind) {
    case 'receipt': {
      if (v.approval_no) add('card_transactions', `${inCodes} AND a.txn_id = :id`, { id: String(v.approval_no) });
      const p: Params = { total: Math.abs(total ?? 0), merchant: v.merchant ?? null, biz: digitsOf(v.biz_no) || null, card: v.card_last4 ?? null };
      // 날짜 구간 안에서만 본다. 큰 법인은 사흘에 수천 건이라 금액, 가게, 카드, 시각이 많이 맞는 순으로 자른다
      for (const at of typeof v.used_at === 'string' ? [v.used_at, ...(d.alts.used_at ?? [])] : [null]) {
        const [from, to] = at ? around(at.slice(0, 10), 3) : around(today, 180);
        // 취소는 원래 거래보다 몇 주 늦기도 하다
        add('card_transactions', `${inCodes} AND a.used_at >= :from AND a.used_at < :to || ' 99' ORDER BY (abs(abs(a.amount) - :total) <= 1) + (a.merchant_name IS :merchant) + (replace(a.merchant_biz_no, '-', '') IS :biz) + (substr(a.card_id, -4) IS :card)
          + coalesce(a.used_at BETWEEN datetime(:at, '-10 minutes') AND datetime(:at, '+10 minutes'), 0) DESC, abs(abs(a.amount) - :total)`, { ...p, at, from: (total ?? 0) < 0 ? addDays(from, -60) : from, to });
      }
      break;
    }
    case 'tax_invoice': case 'invoice': {
      const no = v.invoice_no ?? v.approval_no;
      if (no) add('ap_invoices', `${inCodes} AND a.vendor_invoice_no IN (SELECT value FROM json_each(:no))`, { no: variants(no) });
      if (v.po_no) add('ap_invoices', `${inCodes} AND a.po_no IN (SELECT value FROM json_each(:no))`, { no: variants(v.po_no) });
      const vendors = vendorsLike(mart, codes, v.supplier, v.biz_no);
      const [from, to] = spans('issue_date', 62).reduce<[string, string]>((a, b) => [a[0] < b[0] ? a[0] : b[0], a[1] > b[1] ? a[1] : b[1]], spans('issue_date', 62)[0] ?? around(today, 400));
      for (const x of vendors) add('ap_invoices', 'a.entity_code = :e AND a.vendor_id = :v AND a.posting_date BETWEEN :from AND :to ORDER BY abs(a.amount - :total)', { e: x.entity_code, v: x.vendor_id, from, to, total: total ?? 0 });
      // 거래처를 못 알아봤을 때만 금액으로 찾는다. 이 길은 표를 다 읽는다
      if (!seen.size && total) add('ap_invoices', `${inCodes} AND a.posting_date BETWEEN :from AND :to AND a.amount BETWEEN :low AND :high`, { from, to, low: total - 1, high: total + 1 });
      break;
    }
    case 'statement': {
      if (v.po_no) { add('goods_receipts', `${inCodes} AND a.po_no IN (SELECT value FROM json_each(:no))`, { no: variants(v.po_no) }); if (!seen.size) add('purchase_orders', `${inCodes} AND a.po_no IN (SELECT value FROM json_each(:no))`, { no: variants(v.po_no) }); }
      if (seen.size) break;
      const [from, to] = spans('delivery_date', 90)[0] ?? around(today, 200);
      for (const x of vendorsLike(mart, codes, v.supplier, null)) {
        const pos = mart.all<{ po_no: string }>('SELECT po_no FROM purchase_orders WHERE entity_code = :e AND vendor_id = :v AND po_date BETWEEN :from AND :to ORDER BY po_date DESC LIMIT 60', { e: x.entity_code, v: x.vendor_id, from, to });
        add('goods_receipts', 'a.entity_code = :e AND a.po_no IN (SELECT value FROM json_each(:pos))', { e: x.entity_code, pos: JSON.stringify(pos.map((r) => r.po_no)) });
      }
      break;
    }
    case 'contract':
      if (v.contract_no) add('contracts', `${inCodes} AND a.contract_no IN (SELECT value FROM json_each(:no))`, { no: variants(v.contract_no) });
      for (const x of vendorsLike(mart, codes, v.party, null)) add('contracts', 'a.entity_code = :e AND a.vendor_id = :v', { e: x.entity_code, v: x.vendor_id });
      break;
    case 'bankbook':
      if (v.account) add('vendors', `${inCodes} AND a.bank_account = :no`, { no: String(v.account) });
      if (v.account && !seen.size) add('vendors', `${inCodes} AND digits(a.bank_account) = :no`, { no: digitsOf(v.account) });
      for (const x of vendorsLike(mart, codes, v.holder, null)) add('vendors', 'a.entity_code = :e AND a.vendor_id = :v', { e: x.entity_code, v: x.vendor_id });
      break;
    case 'bl':
      if (v.bl_no) add('ar_invoices', `${inCodes} AND a.bl_no IN (SELECT value FROM json_each(:no))`, { no: variants(v.bl_no) });
      if (!seen.size) for (const [from, to] of spans('ship_date', 3)) add('ar_invoices', `${inCodes} AND a.ship_date BETWEEN :from AND :to AND a.bl_no IS NOT NULL`, { from, to });
      break;
    default:
  }
  return [...seen.values()];
}

export interface Found { candidates: DocCandidate[]; best: Ledger | null; bestScore: number }

/** 어긋나는 것이 있어 점수가 깎였어도 맞는 것이 있으면 후보로는 보여 준다 */
function weigh(d: DocValues, l: Ledger): { score: number; raw: number; fits: number; reasons: string[] } {
  const ps = points(d, l);
  const raw = ps.reduce((t, p) => t + p[0], 0);
  return { raw, score: Math.max(0, Math.min(100, Math.round(raw))), fits: ps.reduce((t, p) => t + Math.max(0, p[0]), 0), reasons: ps.map((p) => p[1]) };
}

/** 점수가 낮거나 1위와 2위가 비슷하면 고르지 않고 사람이 고르게 한다 */
export function findMatches(mart: Db, d: DocValues, codes: string[], today: string): Found {
  if (d.kind === 'unknown' || !codes.length) return { candidates: [], best: null, bestScore: 0 };
  const scored = pool(mart, d, codes, today).map((l) => ({ l, ...weigh(d, l) }))
    .filter((x) => x.fits >= KEEP).sort((a, b) => b.raw - a.raw || a.l.ref_id.localeCompare(b.l.ref_id) || a.l.entity_code.localeCompare(b.l.entity_code));
  const [a, b] = scored;
  const auto = a && a.score >= AUTO && (!b || a.raw - b.raw >= LEAD) ? a : null;
  return {
    candidates: scored.slice(0, 5).map((x) => ({ ref_type: x.l.ref_type, ref_id: x.l.ref_id, entity_code: x.l.entity_code, title: x.l.title, score: x.score, reasons: x.reasons })),
    best: auto?.l ?? null, bestScore: auto?.score ?? 0,
  };
}
export const scoreOf = (d: DocValues, l: Ledger): number => weigh(d, l).score;

/** 원화로 바꾼 문서 금액. 취소 전표도 금액의 크기로 적는다 */
export function docKrw(mart: Db, d: DocValues, key: string | undefined, l: Ledger | null, day: string): number | null {
  const n = key ? d.values[key] : null;
  if (typeof n !== 'number') return null;
  // 계약금액은 외화 계약도 원화로 적는다
  const cur = d.currency ?? (l && key ? ledgerCurrency(l, key) : 'KRW');
  const rate = rateOf(mart, cur, day);
  return rate == null ? null : Math.round(Math.abs(n) * rate);
}
