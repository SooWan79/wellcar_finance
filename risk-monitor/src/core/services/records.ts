// 알림의 근거가 된 원장 건과, 판단하는 데 함께 봐야 하는 자료를 모은다.
// 표마다 길을 하나씩 두고(PATHS), 어떤 지표에서만 필요한 자료는 그 안에서 indicator로 가른다.
// 원장이 커도 버티게 기본 키나 색인이 있는 열로만 찾고, 한 묶음은 10행을 넘기지 않는다.
import type { AppContext } from '../context.ts';
import type { Db, Params, Row, SqlValue } from '../db/types.ts';
import type { AlertRow, Evidence, Fact, Level, ValueFormat } from '../types.ts';
import { LEVEL_LABEL } from '../types.ts';
import type { RecordBlock, RecordField } from '../api/contract.ts';
import { TABLE, column, formatOf, hasEntity } from '../dict/tables.ts';
import { pairRange, voucherNo } from '../dict/voucher.ts';
import { INDICATOR } from '../detect/catalog.ts';
import { parseRef, refKey } from '../detect/refs.ts';
import { addMonths, monthEnd } from '../time.ts';
import { maskPii } from '../db/functions.ts';
import { pct, show } from '../format.ts';
import { shownValue } from './pii.ts';

const LIMIT = 10;

export type RecordTarget = Pick<AlertRow, 'entity_code' | 'indicator_id' | 'source' | 'ref_type' | 'ref_id' | 'event_date'> & { evidence: Evidence };
export interface RecordOptions {
  /** 개인정보를 가리지 않고 볼 수 있는지 */
  pii: boolean;
  /** 볼 수 있는 법인. 내부거래에서 상대 법인의 장부를 보여도 되는지 가른다 */
  codes: string[];
  /** 그 법인에 적용된 지표 기준값 */
  params?: Record<string, number | string[]>;
}
export interface Records {
  blocks: RecordBlock[];
  /** 같은 거래로 이어진 원장 건. 관련 알림을 찾을 때 쓴다 */
  links: { ref_type: string; ref_id: string }[];
}

/** 화면에 보일 열과 순서 */
const COLS: Record<string, string> = {
  payments: 'payment_id paid_at amount_krw amount currency payee_name payee_bank payee_account method invoice_id created_by approved_by approved_at memo',
  ap_invoices: 'invoice_id vendor_invoice_no vendor_id invoice_date posting_date due_date qty unit_price amount_krw currency po_no description created_by approved_by status',
  purchase_orders: 'po_no po_date vendor_id item_code qty unit_price currency amount_krw requester_id approver_id approved_at contract_method bid_count contract_no delivery_due status',
  goods_receipts: 'gr_no gr_date po_no item_code qty defect_qty result inspected_by',
  vendors: 'vendor_id vendor_name biz_no ceo_name category status bank_name bank_account account_holder phone address created_date created_by related_party subcontract payment_terms_days',
  vendor_changes: 'changed_at field old_value new_value changed_by approved_by',
  customers: 'customer_id customer_name country status credit_grade credit_limit_krw payment_terms_days created_date related_party',
  ar_invoices: 'ar_id customer_id so_no ship_date revenue_date due_date amount_krw collected_krw collected_date status bl_no',
  sales_orders: 'so_no so_date customer_id item_code qty list_price unit_price discount_pct currency amount_krw salesperson_id approver_id status',
  sales_returns: 'return_id return_date ar_id customer_id amount_krw reason',
  journal_entries: 'je_no posting_date entry_at account_debit account_credit amount_krw description source created_by approved_by is_reversal cleared_date ref_no',
  monthly_financials: 'month revenue_krw cogs_krw sga_krw operating_profit_krw total_liabilities_krw equity_krw current_liabilities_krw cash_krw closed_date',
  fixed_assets: 'asset_id asset_name category acquired_date acquired_cost_krw book_value_krw disposed_date disposal_price_krw disposed_to approved_by',
  project_monthly: 'project_name month contract_amount_krw est_total_cost_krw cost_to_date_krw revenue_to_date_krw billed_to_date_krw progress_pct',
  items: 'item_code item_name item_group unit std_cost_krw',
  inventory_balances: 'month warehouse item_code qty value_krw last_movement_date',
  inventory_adjustments: 'adj_id adj_date item_code warehouse qty_diff value_krw reason created_by approved_by',
  production_orders: 'prod_no prod_date line item_code planned_qty good_qty defect_qty',
  bank_transactions: 'txn_id txn_at direction amount_krw bank_name counterparty_name counterparty_account initiated_by approved_by payment_id memo',
  fx_exposures: 'month currency exposure_krw hedged_krw',
  payroll: 'month emp_id pay_date gross_pay_krw base_pay_krw overtime_hours overtime_pay_krw bank_account',
  employees: 'emp_id emp_name dept_code position job status hire_date resign_date bank_account phone',
  leaves: 'leave_id leave_type start_date end_date',
  business_trips: 'trip_id country city purpose start_date end_date',
  cards: 'card_id card_type emp_id status monthly_limit_krw issued_date',
  card_transactions: 'txn_id used_at emp_id merchant_name merchant_category country city amount_krw amount currency purpose memo attendees receipt_attached settlement_status approval_status',
  user_accounts: 'account_id emp_id system_name privilege status created_date last_login_date',
  user_roles: 'role_name granted_date granted_by',
  sod_rules: 'role_a role_b risk_desc',
  access_logs: 'log_id accessed_at account_id emp_id system_name action record_count ip_address',
  contracts: 'contract_no title contract_type vendor_id item_code unit_price currency amount_krw signed_date start_date end_date auto_renew owner_id status',
  safety_incidents: 'incident_id occurred_at site severity lost_days cause reported_date status',
  safety_inspections: 'inspection_id site planned_date done_date inspector_id findings',
  intercompany_balances: 'entity_code month counterparty_code side amount_krw',
  watchlist: 'party_name country reason listed_date',
};
const colsOf = (t: string): string[] => COLS[t]?.split(' ') ?? (TABLE[t]?.columns ?? []).map((c) => c.name).filter((n) => n !== 'entity_code').slice(0, 14);

/** 대표 건에서 문제가 된 열. 증거의 값과 맞춰 보는 것만으로는 놓치는 것(날짜, 사람, 비어 있는 칸)을 정해 둔다 */
const FLAGS: Record<string, string> = {
  'P2P-01': 'paid_at amount_krw invoice_id', 'P2P-02': 'po_no amount_krw', 'P2P-03': 'amount_krw', 'P2P-04': 'amount_krw', 'P2P-06': 'created_by approved_by', 'P2P-07': 'payee_account paid_at amount_krw',
  'P2P-08': 'bank_account', 'P2P-09': 'created_date', 'P2P-10': 'amount_krw', 'P2P-11': 'unit_price', 'P2P-12': 'paid_at', 'P2P-13': 'po_date', 'P2P-14': 'bid_count amount_krw',
  'O2C-01': 'credit_limit_krw', 'O2C-02': 'due_date collected_krw', 'O2C-03': 'return_date', 'O2C-04': 'discount_pct approver_id', 'O2C-05': 'ship_date revenue_date', 'O2C-08': 'created_date',
  'R2R-01': 'entry_at', 'R2R-02': 'posting_date entry_at', 'R2R-03': 'amount_krw', 'R2R-04': 'created_by approved_by', 'R2R-05': 'description', 'R2R-06': 'posting_date amount_krw cleared_date', 'R2R-07': 'disposal_price_krw book_value_krw',
  'INV-02': 'value_krw qty_diff', 'TRY-01': 'counterparty_account payment_id', 'TRY-02': 'txn_at', 'TRY-03': 'initiated_by approved_by', 'HRM-01': 'month gross_pay_krw', 'HRM-02': 'bank_account', 'HRM-03': 'overtime_hours',
  'CRD-01': 'used_at', 'CRD-02': 'used_at', 'CRD-03': 'merchant_category', 'CRD-04': 'amount_krw', 'CRD-05': 'amount_krw', 'CRD-06': 'used_at', 'CRD-07': 'country city', 'CRD-08': 'used_at', 'CRD-09': 'amount_krw attendees',
  'CRD-10': 'merchant_category amount_krw', 'CRD-11': 'used_at', 'CRD-12': 'merchant_name', 'CRD-13': 'used_at city', 'ITG-01': 'status last_login_date', 'ITG-03': 'last_login_date', 'ITG-04': 'record_count', 'ITG-05': 'action accessed_at',
  'CTR-01': 'po_date', 'CTR-02': 'po_date', 'CTR-03': 'end_date auto_renew', 'CTR-04': 'unit_price', 'CMP-02': 'vendor_name customer_name', 'CMP-03': 'contract_method', 'EHS-01': 'severity lost_days', 'EHS-02': 'planned_date done_date',
  'SUB-01': 'amount_krw', 'SUB-03': 'method amount_krw',
};

/** 다른 표를 가리키는 열을 이름으로 바꿀 때 쓰는 이름 열 */
const NAME_OF: Record<string, string> = { employees: 'emp_name', vendors: 'vendor_name', customers: 'customer_name', items: 'item_name', departments: 'dept_name', accounts: 'account_name', entities: 'short_name' };

interface Extra { name: string; label: string; value: SqlValue; format: ValueFormat; flag?: boolean }
interface Line { table: string; label: string; ref: string; row: Row; flags: Set<string>; extra: Extra[] }
interface PutOptions { flag?: string | ((r: Row) => string); extra?: (r: Row) => Extra[] }

const text = (v: SqlValue | undefined): string => (v == null ? '' : String(v));
const num = (v: SqlValue | undefined): number => Number(v ?? 0);
const digits = (v: SqlValue | undefined): string => text(v).replace(/\D/g, '');
const day = (v: SqlValue | undefined): string => text(v).slice(0, 10);

/** 한 알림의 자료를 차례로 모으는 곳 */
class Book {
  readonly lines: Line[] = [];
  readonly links: { ref_type: string; ref_id: string }[] = [];
  readonly db: Db;
  readonly a: RecordTarget;
  readonly o: RecordOptions;
  readonly today: string;

  constructor(db: Db, a: RecordTarget, o: RecordOptions, today: string) { this.db = db; this.a = a; this.o = o; this.today = today; }

  is(...ids: string[]): boolean { return ids.includes(this.a.indicator_id); }
  fact(label: string): Fact['value'] { return this.a.evidence.facts.find((f) => f.label === label)?.value ?? null; }

  /** 이 법인의 행. tail에 정렬을 적는다 */
  rows(table: string, where: string, params: Params, tail = '', limit = LIMIT): Row[] {
    return this.db.all(`SELECT * FROM ${table} t WHERE t.entity_code = :ent AND (${where}) ${tail} LIMIT ${limit}`, { ...params, ent: this.a.entity_code, d: this.a.event_date, today: this.today });
  }
  one(table: string, id: SqlValue | undefined): Row | undefined {
    if (id == null || id === '') return undefined;
    const key = parseRef(table, String(id));
    return key ? this.rows(table, Object.keys(key).map((k) => `t.${k} = :${k}`).join(' AND '), key, '', 1)[0] : undefined;
  }
  refOf(table: string, r: Row): string { return refKey(table).map((k) => text(r[k])).join('|'); }

  /** 같은 건은 한 번만 넣는다. 처음 넣은 묶음에 남는다 */
  put(table: string, label: string, rows: (Row | undefined)[], opt: PutOptions = {}): void {
    let room = LIMIT - this.lines.filter((l) => l.table === table && l.label === label).length;
    for (const row of rows) {
      if (!row || room <= 0) continue;
      const ref = `${table === 'intercompany_balances' && row.entity_code !== this.a.entity_code ? `${row.entity_code}|` : ''}${this.refOf(table, row)}`;
      const flag = typeof opt.flag === 'function' ? opt.flag(row) : opt.flag ?? '';
      const same = this.lines.find((l) => l.table === table && l.ref === ref);
      if (same) { for (const f of flag.split(' ').filter(Boolean)) same.flags.add(f); continue; }
      this.lines.push({ table, label, ref, row, flags: new Set(flag.split(' ').filter(Boolean)), extra: opt.extra?.(row) ?? [] });
      room -= 1;
    }
  }
  /** 같은 거래의 앞뒤 단계. 관련 알림을 찾을 때도 쓴다 */
  link(table: string, label: string, rows: (Row | undefined)[], opt: PutOptions = {}): void {
    this.put(table, label, rows, opt);
    for (const r of rows) if (r) this.links.push({ ref_type: table, ref_id: this.refOf(table, r) });
  }
  /** 이미 넣은 행에 표시를 더한다 */
  mark(table: string, row: Row | undefined, cols: string): void { if (row) this.put(table, '', [row], { flag: cols }); }
}

type Path = (b: Book, r: Row) => void;

// ───────────── 여러 길이 함께 쓰는 조각 ─────────────

const employee = (b: Book, id: SqlValue | undefined, label: string, flag = ''): Row | undefined => {
  const e = b.one('employees', id);
  b.put('employees', label, [e], { flag });
  return e;
};
function vendor(b: Book, id: SqlValue | undefined, flag = ''): Row | undefined {
  const v = b.one('vendors', id);
  b.put('vendors', '거래처', [v], { flag: () => `${flag} ${v && v.status && v.status !== '정상' ? 'status' : ''}` });
  return v;
}
/** 돈을 보낸 날의 앞 180일부터 지금까지 바뀐 계좌 */
function accountChanges(b: Book, vendorId: SqlValue | undefined, from: string): void {
  if (vendorId == null) return;
  const flag = (r: Row) => (b.is('P2P-07', 'P2P-08') && r.field === '계좌번호' ? 'new_value changed_at changed_by' : '');
  b.put('vendor_changes', '계좌 변경 이력', b.rows('vendor_changes', "t.vendor_id = :v AND t.field = '계좌번호' AND t.changed_at >= date(:from, '-180 days')", { v: vendorId, from }, 'ORDER BY t.changed_at DESC'), { flag });
}
const receipts = (b: Book, poNo: SqlValue | undefined): Row[] => (poNo ? b.rows('goods_receipts', 't.po_no = :po', { po: poNo }, 'ORDER BY t.gr_date, t.gr_no') : []);

/** 발주, 입고, 송장, 지급이 서로 어긋난 값을 찾아 양쪽에 표시한다 */
function crossCheck(b: Book, x: { po?: Row; inv?: Row; grs?: Row[]; pays?: Row[]; vendor?: Row; invoices?: Row[] }): void {
  const over = (a: SqlValue | undefined, c: SqlValue | undefined, pct: number) => a != null && c != null && num(c) > 0 && num(a) > num(c) * (1 + pct / 100);
  const pricePct = b.is('P2P-05') ? Number(b.o.params?.price_pct ?? 3) : 3;
  const qtyPct = b.is('P2P-05') ? Number(b.o.params?.qty_pct ?? 2) : 2;
  const invs = x.invoices ?? (x.inv ? [x.inv] : []);
  if (x.po) {
    for (const i of invs) {
      if (i.currency === x.po.currency && over(i.unit_price, x.po.unit_price, pricePct)) { b.mark('ap_invoices', i, 'unit_price'); b.mark('purchase_orders', x.po, 'unit_price'); }
      if (day(i.invoice_date) && day(i.invoice_date) < day(x.po.po_date)) { b.mark('ap_invoices', i, 'invoice_date'); b.mark('purchase_orders', x.po, 'po_date'); }
    }
    for (const g of x.grs ?? []) if (day(g.gr_date) && day(g.gr_date) < day(x.po.po_date)) { b.mark('goods_receipts', g, 'gr_date'); b.mark('purchase_orders', x.po, 'po_date'); }
  }
  // 다 받은 뒤의 청구만 견준다. 입고 기록이 하나도 없으면 수량을 견줄 수 없다
  const got = (x.grs ?? []).filter((g) => g.result !== '불합격');
  if (x.inv && got.length && got.length < LIMIT && over(x.inv.qty, got.reduce((s, g) => s + num(g.qty), 0), qtyPct)) {
    b.mark('ap_invoices', x.inv, 'qty');
    for (const g of got) b.mark('goods_receipts', g, 'qty');
  }
  for (const p of x.pays ?? []) {
    if (x.vendor && digits(p.payee_account) && digits(x.vendor.bank_account) && digits(p.payee_account) !== digits(x.vendor.bank_account)) { b.mark('payments', p, 'payee_account'); b.mark('vendors', x.vendor, 'bank_account'); }
    if (x.grs?.length && day(p.paid_at) < day(x.grs[0].gr_date)) { b.mark('payments', p, 'paid_at'); b.mark('goods_receipts', x.grs[0], 'gr_date'); }
  }
}

/** 계약과 발주를 견준다 */
function contractOf(b: Book, po: Row): void {
  const k = b.one('contracts', po.contract_no);
  if (!k) return;
  const bad: string[] = [];
  if (day(k.end_date) && day(k.end_date) < day(po.po_date) && k.auto_renew !== 1) bad.push('end_date');
  if (day(k.signed_date) && day(k.signed_date) > day(po.po_date)) bad.push('signed_date');
  if (bad.length) b.mark('purchase_orders', po, 'po_date');
  if (k.item_code === po.item_code && k.currency === po.currency && num(k.unit_price) > 0 && num(po.unit_price) > num(k.unit_price) * (1 + Number(b.is('CTR-04') ? b.o.params?.pct ?? 2 : 2) / 100)) { bad.push('unit_price'); b.mark('purchase_orders', po, 'unit_price'); }
  b.put('contracts', '계약', [k], { flag: bad.join(' ') });
}
const paymentsOf = (b: Book, invoiceId: SqlValue | undefined): Row[] => (invoiceId ? b.rows('payments', 't.invoice_id = :i', { i: invoiceId }, 'ORDER BY t.paid_at') : []);
const invoicesOf = (b: Book, poNo: SqlValue | undefined): Row[] => (poNo ? b.rows('ap_invoices', 't.po_no = :po', { po: poNo }, 'ORDER BY t.posting_date') : []);
/** 이름이 같은 명단 */
function watchlist(b: Book, name: SqlValue | undefined): void {
  if (!name) return;
  b.put('watchlist', '제재와 주의 명단', b.db.all('SELECT * FROM watchlist WHERE norm_name(party_name) = norm_name(:name) ORDER BY listed_date LIMIT 5', { name }), { flag: 'party_name reason' });
}

// ───────────── 표마다 가는 길 ─────────────

const PATHS: Record<string, Path> = {
  payments(b, p) {
    const inv = b.one('ap_invoices', p.invoice_id);
    b.link('ap_invoices', '송장', [inv], { flag: b.is('P2P-01') ? 'vendor_invoice_no' : '' });
    if (b.is('P2P-01')) {
      const key = "replace(replace(replace(replace(upper(i.vendor_invoice_no), ' ', ''), '-', ''), '/', ''), '.', '')";
      const others = b.rows('payments', `t.vendor_id = :v AND t.payment_id <> :id AND t.paid_at >= date(:d, '-400 days') AND (t.invoice_id = :inv OR t.payment_id = :prev OR (t.amount = :amount AND EXISTS (SELECT 1 FROM ap_invoices i WHERE i.entity_code = t.entity_code AND i.invoice_id = t.invoice_id AND ${key} = ${key.replace('i.vendor_invoice_no', ':no')})))`, { v: p.vendor_id, id: p.payment_id, inv: p.invoice_id, amount: p.amount, no: inv?.vendor_invoice_no ?? '', prev: b.fact('먼저 나간 지급번호') }, 'ORDER BY t.paid_at DESC');
      b.link('payments', '같은 송장의 다른 지급', others, { flag: 'paid_at amount_krw' });
      for (const o of others) if (o.invoice_id !== p.invoice_id) b.put('ap_invoices', '송장', [b.one('ap_invoices', o.invoice_id)], { flag: 'vendor_invoice_no' });
    }
    const po = b.one('purchase_orders', inv?.po_no);
    b.link('purchase_orders', '발주', [po]);
    const grs = receipts(b, inv?.po_no);
    b.put('goods_receipts', '입고', grs);
    if (po && b.is('P2P-12')) contractOf(b, po);
    const v = vendor(b, p.vendor_id ?? inv?.vendor_id, b.is('P2P-10') ? 'status' : '');
    accountChanges(b, v?.vendor_id, day(p.paid_at));
    b.link('bank_transactions', '은행 거래', b.rows('bank_transactions', 't.payment_id = :id', { id: p.payment_id }, 'ORDER BY t.txn_at'));
    if (b.is('AI-PAY') && p.vendor_id) b.put('payments', '같은 거래처의 앞선 지급', b.rows('payments', 't.vendor_id = :v AND t.paid_at <= :at AND t.payment_id <> :id', { v: p.vendor_id, at: p.paid_at, id: p.payment_id }, 'ORDER BY t.paid_at DESC', 8));
    if (b.is('P2P-06', 'P2P-07')) employee(b, p.created_by, '지급 작성자');
    crossCheck(b, { po, inv, grs, pays: [p], vendor: v });
  },

  ap_invoices(b, i) {
    if (b.is('AI-DUP')) {
      const twin = b.one('ap_invoices', b.fact('앞선 송장의 전표번호'));
      b.link('ap_invoices', '앞선 송장', [twin], { flag: 'vendor_invoice_no amount_krw' });
      b.put('payments', '앞선 송장의 지급', paymentsOf(b, twin?.invoice_id));
    }
    const po = b.one('purchase_orders', i.po_no);
    b.link('purchase_orders', '발주', [po]);
    const grs = receipts(b, i.po_no);
    b.put('goods_receipts', '입고', grs, { flag: b.is('CMP-01') ? 'gr_date' : '' });
    const pays = paymentsOf(b, i.invoice_id);
    b.link('payments', '지급', pays, { flag: b.is('CMP-01') ? 'paid_at' : '' });
    const v = vendor(b, i.vendor_id, b.is('CMP-01') ? 'subcontract' : '');
    if (b.is('P2P-02')) b.put('ap_invoices', '같은 거래처의 발주 없는 송장', b.rows('ap_invoices', "t.vendor_id = :v AND t.posting_date BETWEEN date(:d, '-180 days') AND :today AND t.po_no IS NULL AND t.invoice_id <> :id", { v: i.vendor_id, id: i.invoice_id }, 'ORDER BY t.posting_date DESC', 5));
    crossCheck(b, { po, inv: i, grs, pays, vendor: v });
  },

  goods_receipts(b, g) {
    const po = b.one('purchase_orders', g.po_no);
    b.link('purchase_orders', '발주', [po]);
    const grs = receipts(b, g.po_no);
    b.put('goods_receipts', '같은 발주의 다른 입고', grs);
    const invoices = invoicesOf(b, g.po_no);
    b.link('ap_invoices', '송장', invoices);
    const inv = invoices.length === 1 ? invoices[0] : undefined;
    const pays = paymentsOf(b, inv?.invoice_id);
    b.link('payments', '지급', pays);
    crossCheck(b, { po, inv, invoices, grs, pays, vendor: vendor(b, po?.vendor_id) });
  },

  purchase_orders(b, o) {
    if (b.is('P2P-03')) {
      const days = Number(b.o.params?.days ?? 7);
      const last = text(b.db.get<{ x: string }>('SELECT date(:p, :n) AS x', { p: day(o.po_date), n: `+${days - 1} days` })?.x);
      b.put('purchase_orders', '같은 거래처의 앞뒤 발주', b.rows('purchase_orders', "t.vendor_id = :v AND t.po_no <> :id AND t.po_date BETWEEN date(:p, '-30 days') AND date(:p, '+30 days')", { v: o.vendor_id, id: o.po_no, p: day(o.po_date) }, 'ORDER BY t.requester_id = :r DESC, abs(julianday(t.po_date) - julianday(:p)), t.po_no'.replace(':r', "'" + text(o.requester_id).replace(/'/g, "''") + "'")), {
        flag: (r) => (r.requester_id === o.requester_id && day(r.po_date) >= day(o.po_date) && (day(r.po_date) <= last || day(r.po_date) <= b.a.event_date) ? 'amount_krw' : ''),
      });
    }
    if (b.is('P2P-04')) b.put('purchase_orders', '같은 거래처의 앞뒤 발주', b.rows('purchase_orders', "t.vendor_id = :v AND t.po_no <> :id AND t.po_date BETWEEN date(:p, '-60 days') AND date(:p, '+60 days')", { v: o.vendor_id, id: o.po_no, p: day(o.po_date) }, 'ORDER BY t.po_date DESC, t.po_no DESC', 6));
    if (b.is('P2P-11')) b.put('purchase_orders', '같은 품목의 지난 발주', b.rows('purchase_orders', "t.vendor_id = :v AND t.po_no <> :id AND t.item_code = :item AND t.po_date BETWEEN date(:p, :n) AND :p", { v: o.vendor_id, id: o.po_no, item: o.item_code, p: day(o.po_date), n: `-${Number(b.o.params?.months ?? 6)} months` }, 'ORDER BY t.po_date DESC, t.po_no DESC'));
    if (b.is('P2P-14', 'CMP-03')) b.put('purchase_orders', '같은 거래처의 지난 발주', b.rows('purchase_orders', "t.vendor_id = :v AND t.po_no <> :id AND t.po_date BETWEEN date(:p, '-1 year') AND :p", { v: o.vendor_id, id: o.po_no, p: day(o.po_date) }, 'ORDER BY t.po_date DESC, t.po_no DESC', 5));
    const v = vendor(b, o.vendor_id, b.is('CMP-03') ? 'related_party' : '');
    contractOf(b, o);
    const grs = receipts(b, o.po_no);
    b.put('goods_receipts', '입고', grs);
    const invoices = invoicesOf(b, o.po_no);
    b.link('ap_invoices', '송장', invoices);
    crossCheck(b, { po: o, inv: invoices.length === 1 ? invoices[0] : undefined, invoices, grs, vendor: v });
  },

  vendors(b, v) {
    if (b.is('P2P-08') && digits(v.bank_account)) b.put('employees', '계좌가 같은 임직원', b.rows('employees', 'digits(t.bank_account) = digits(:acc)', { acc: v.bank_account }, 'ORDER BY t.emp_id', 5), { flag: 'bank_account' });
    if (b.is('AI-NET')) {
      const names = text(b.fact('이어진 거래처'));
      const p = { id: v.vendor_id, phone: digits(v.phone).slice(-8), acc: digits(v.bank_account), addr: v.address, names };
      const same = "(length(:phone) = 8 AND substr(digits(t.phone), -8) = :phone) OR (length(:acc) > 6 AND digits(t.bank_account) = :acc)";
      b.put('vendors', '이어진 거래처', b.rows('vendors', `t.vendor_id <> :id AND (${same} OR (t.address = :addr AND instr(:names, t.vendor_name) > 0) OR instr(:names, t.vendor_name) > 0)`, p, 'ORDER BY t.vendor_id'), {
        flag: (r) => [digits(r.phone).slice(-8) === p.phone && p.phone.length === 8 ? 'phone' : '', digits(r.bank_account) === p.acc && p.acc ? 'bank_account' : '', r.address && r.address === v.address ? 'address' : ''].join(' '),
      });
      b.put('employees', '이어진 임직원', b.rows('employees', same, p, 'ORDER BY t.emp_id', 5), { flag: (r) => `${digits(r.phone).slice(-8) === p.phone ? 'phone' : ''} ${digits(r.bank_account) === p.acc ? 'bank_account' : ''}` });
    }
    if (b.is('AI-DUP')) {
      const twin = b.one('vendors', /same-as:([^|]+)/.exec(b.a.evidence.pattern ?? '')?.[1]);
      b.put('vendors', '비슷한 거래처', [twin], { flag: twin ? ['vendor_name', 'biz_no', 'bank_account', 'phone', 'address'].filter((k) => k === 'vendor_name' || (v[k] && digits(v[k]) !== '' ? digits(v[k]) === digits(twin[k]) : v[k] && v[k] === twin[k])).join(' ') : '' });
    }
    if (b.is('CMP-02')) watchlist(b, v.vendor_name);
    b.put('vendor_changes', '등록 정보 변경 이력', b.rows('vendor_changes', 't.vendor_id = :v', { v: v.vendor_id }, 'ORDER BY t.changed_at DESC'), { flag: (r) => (b.is('P2P-08') && r.field === '계좌번호' && digits(r.new_value) === digits(v.bank_account) ? 'new_value changed_at' : '') });
    employee(b, v.created_by, '거래처 등록자');
    if (b.is('AI-BEN')) b.put('ap_invoices', '최근 송장', b.rows('ap_invoices', 't.vendor_id = :v AND t.posting_date <= :today', { v: v.vendor_id }, 'ORDER BY t.posting_date DESC, t.invoice_id DESC'), { flag: 'amount_krw' });
    else {
      const first = b.is('P2P-09');
      b.put('purchase_orders', first ? '등록 뒤 발주' : '최근 발주', b.rows('purchase_orders', 't.vendor_id = :v AND t.po_date >= :from', { v: v.vendor_id, from: first ? day(v.created_date) : '' }, `ORDER BY t.po_date ${first ? '' : 'DESC'}, t.po_no`, first ? LIMIT : 5), { flag: first ? 'amount_krw' : '' });
    }
    if (!b.is('P2P-09', 'AI-BEN')) b.put('payments', '최근 지급', b.rows('payments', 't.vendor_id = :v', { v: v.vendor_id }, 'ORDER BY t.paid_at DESC', b.is('P2P-08') ? LIMIT : 5), { flag: (r) => (b.is('P2P-08') && digits(r.payee_account) === digits(v.bank_account) ? 'payee_account' : '') });
  },

  customers(b, c) {
    if (b.is('CMP-02')) watchlist(b, c.customer_name);
    b.put('ar_invoices', '받지 못한 매출', b.rows('ar_invoices', "t.customer_id = :c AND t.revenue_date <= :today AND coalesce(t.amount_krw, 0) > coalesce(t.collected_krw, 0)", { c: c.customer_id }, 'ORDER BY t.due_date'), { flag: (r) => (day(r.due_date) < b.today ? 'due_date' : '') });
    b.put('sales_orders', '최근 수주', b.rows('sales_orders', 't.customer_id = :c', { c: c.customer_id }, 'ORDER BY t.so_date DESC, t.so_no DESC', 5));
    b.put('ar_invoices', '최근 매출', b.rows('ar_invoices', 't.customer_id = :c', { c: c.customer_id }, 'ORDER BY t.revenue_date DESC, t.ar_id DESC', 5));
  },

  ar_invoices(b, r) {
    b.put('customers', '고객', [b.one('customers', r.customer_id)]);
    b.link('sales_orders', '수주', [b.one('sales_orders', r.so_no)]);
    b.link('sales_returns', '반품', b.rows('sales_returns', 't.ar_id = :id', { id: r.ar_id }, 'ORDER BY t.return_date'), { flag: 'amount_krw' });
    if (b.is('O2C-02')) b.put('ar_invoices', '같은 고객의 받지 못한 매출', b.rows('ar_invoices', 't.customer_id = :c AND t.ar_id <> :id AND t.revenue_date <= :today AND coalesce(t.amount_krw, 0) > coalesce(t.collected_krw, 0)', { c: r.customer_id, id: r.ar_id }, 'ORDER BY t.due_date'), { flag: (x) => (day(x.due_date) < b.today ? 'due_date' : '') });
    if (b.is('O2C-05')) b.put('ar_invoices', '같은 고객의 앞뒤 매출', b.rows('ar_invoices', "t.customer_id = :c AND t.ar_id <> :id AND t.revenue_date BETWEEN date(:r, '-45 days') AND date(:r, '+45 days')", { c: r.customer_id, id: r.ar_id, r: day(r.revenue_date) }, 'ORDER BY t.revenue_date', 6));
  },

  sales_returns(b, r) {
    const ar = b.one('ar_invoices', r.ar_id);
    b.link('ar_invoices', '매출', [ar], { flag: 'revenue_date' });
    b.link('sales_orders', '수주', [b.one('sales_orders', ar?.so_no)]);
    b.put('customers', '고객', [b.one('customers', r.customer_id ?? ar?.customer_id)]);
    if (r.customer_id) b.put('ar_invoices', '같은 고객의 앞뒤 매출', b.rows('ar_invoices', "t.customer_id = :c AND t.revenue_date BETWEEN date(:r, '-60 days') AND date(:r, '+30 days')", { c: r.customer_id, r: day(r.return_date) }, 'ORDER BY t.revenue_date DESC', 6));
  },

  sales_orders(b, s) {
    b.put('customers', '고객', [b.one('customers', s.customer_id)]);
    b.put('items', '품목', [b.one('items', s.item_code)]);
    b.link('ar_invoices', '매출', b.rows('ar_invoices', "t.customer_id = :c AND t.so_no = :so AND t.revenue_date >= date(:p, '-60 days')", { c: s.customer_id, so: s.so_no, p: day(s.so_date) }, 'ORDER BY t.revenue_date'));
    b.put('sales_orders', '같은 고객의 지난 수주', b.rows('sales_orders', 't.customer_id = :c AND t.so_no <> :id AND t.so_date <= :p', { c: s.customer_id, id: s.so_no, p: day(s.so_date) }, 'ORDER BY t.so_date DESC, t.so_no DESC', 6));
    employee(b, s.salesperson_id, '영업 담당자');
  },

  journal_entries(b, j) {
    const src = text(j.ref_no);
    for (const [table, label] of [['payments', '원천 지급'], ['ap_invoices', '원천 송장'], ['ar_invoices', '원천 매출']]) if (src) b.link(table, label, [b.one(table, src)]);
    b.put('monthly_financials', '그달 결산 마감', [b.one('monthly_financials', day(j.posting_date).slice(0, 7))].filter((m) => m && m.closed_date != null), { flag: (m) => (day(j.entry_at) > day(m.closed_date) ? 'closed_date' : '') });
    employee(b, j.created_by, '작성자');
    // 차변이나 대변이 여러 줄인 전표는 계정의 짝마다 한 행이다
    const no = voucherNo(text(j.je_no));
    if (no !== j.je_no) b.link('journal_entries', '같은 전표의 다른 줄', b.rows('journal_entries', 't.je_no BETWEEN :from AND :to AND t.je_no <> :id', { ...pairRange(no), id: j.je_no }, 'ORDER BY length(t.je_no), t.je_no', 30));
    const other = 't.je_no <> :no AND t.je_no NOT BETWEEN :from AND :to';
    const near = { no: j.je_no, ...pairRange(no), p: day(j.posting_date) };
    if (b.is('AI-JNL')) b.put('journal_entries', '같은 계정 조합의 다른 전표', b.rows('journal_entries', `t.source = :s AND ${other} AND t.posting_date BETWEEN date(:p, '-1 year') AND :today AND t.account_debit = :dr AND t.account_credit = :cr`, { ...near, s: j.source, dr: j.account_debit, cr: j.account_credit }, 'ORDER BY t.posting_date DESC'));
    else if (b.is('R2R-06')) b.put('journal_entries', '같은 계정의 정리 안 된 전표', b.rows('journal_entries', `t.source = :s AND ${other} AND t.posting_date BETWEEN date(:p, '-180 days') AND :today AND t.account_debit = :dr AND t.cleared_date IS NULL`, { ...near, s: j.source, dr: j.account_debit }, 'ORDER BY t.posting_date', 6));
    else b.put('journal_entries', '같은 작성자의 앞뒤 수기 전표', b.rows('journal_entries', `t.source = '수기' AND ${other} AND t.posting_date BETWEEN date(:p, '-31 days') AND date(:p, '+31 days') AND t.created_by = :by`, { ...near, by: j.created_by }, 'ORDER BY abs(julianday(t.posting_date) - julianday(:p)), t.je_no', 6));
  },

  fixed_assets(b, f) {
    if (f.disposed_to) {
      b.put('bank_transactions', '처분 뒤 들어온 돈', f.disposed_date ? b.rows('bank_transactions', "t.txn_at >= date(:p, '-7 days') AND t.txn_at < date(:p, '+31 days') AND t.direction = '입금' AND t.counterparty_name = :n", { p: day(f.disposed_date), n: f.disposed_to }, 'ORDER BY t.txn_at', 5) : []);
      b.put('vendors', '사 간 곳', b.rows('vendors', 't.vendor_name = :n', { n: f.disposed_to }, '', 3));
      b.put('employees', '사 간 사람', b.rows('employees', 't.emp_name = :n', { n: f.disposed_to }, '', 3), { flag: 'emp_name' });
    }
    employee(b, f.approved_by, '처분 승인자');
    b.put('fixed_assets', '최근 1년에 처분한 다른 자산', b.rows('fixed_assets', "t.asset_id <> :id AND t.disposed_date BETWEEN date(:p, '-1 year') AND :today", { id: f.asset_id, p: day(f.disposed_date) || b.a.event_date }, 'ORDER BY t.disposed_date DESC', 5));
  },

  items(b, i) {
    const last = text(b.db.get<{ m: string }>('SELECT max(month) AS m FROM inventory_balances WHERE entity_code = :ent', { ent: b.a.entity_code })?.m) || b.a.event_date.slice(0, 7);
    const months = JSON.stringify([0, -1, -2, -3, -4, -5].map((n) => addMonths(last, n)));
    b.put('inventory_balances', '최근 여섯 달 재고', b.rows('inventory_balances', 't.month IN (SELECT value FROM json_each(:months)) AND t.item_code = :i', { months, i: i.item_code }, 'ORDER BY t.month DESC, t.warehouse'), {
      flag: (r) => `${num(r.qty) < 0 ? 'qty value_krw' : ''} ${b.is('INV-01') && r.month === last ? 'last_movement_date value_krw' : ''}`,
    });
    b.put('inventory_adjustments', '재고 조정', b.rows('inventory_adjustments', "t.item_code = :i AND t.adj_date >= date(:today, '-1 year')", { i: i.item_code }, 'ORDER BY t.adj_date DESC', 5));
  },

  inventory_adjustments(b, a) {
    b.put('items', '품목', [b.one('items', a.item_code)]);
    b.put('inventory_adjustments', '같은 담당자의 다른 조정', b.rows('inventory_adjustments', "t.created_by = :by AND t.adj_id <> :id AND t.adj_date BETWEEN date(:p, '-180 days') AND :today", { by: a.created_by, id: a.adj_id, p: day(a.adj_date) }, 'ORDER BY t.adj_date DESC'));
    b.put('inventory_balances', '그달과 앞 달 재고', b.rows('inventory_balances', 't.month IN (:m0, :m1) AND t.item_code = :i AND t.warehouse IS :w', { m0: day(a.adj_date).slice(0, 7), m1: addMonths(day(a.adj_date).slice(0, 7), -1), i: a.item_code, w: a.warehouse }, 'ORDER BY t.month'));
    employee(b, a.created_by, '작성자');
  },

  bank_transactions(b, t) {
    const p = b.one('payments', t.payment_id);
    b.link('payments', '지급', [p]);
    if (p) {
      b.link('ap_invoices', '송장', [b.one('ap_invoices', p.invoice_id)]);
      const v = vendor(b, p.vendor_id);
      accountChanges(b, p.vendor_id, day(t.txn_at));
      if (digits(p.payee_account) && digits(t.counterparty_account) && digits(p.payee_account) !== digits(t.counterparty_account)) { b.mark('payments', p, 'payee_account'); b.mark('bank_transactions', t, 'counterparty_account'); }
      crossCheck(b, { pays: [p], vendor: v });
    } else if (t.counterparty_name) {
      b.put('vendors', '이름이 같은 거래처', b.rows('vendors', 'norm_name(t.vendor_name) = norm_name(:n)', { n: t.counterparty_name }, '', 3), { flag: (v) => (digits(v.bank_account) !== digits(t.counterparty_account) ? 'bank_account' : '') });
    }
    b.put('bank_transactions', '같은 상대와 앞뒤 거래', t.counterparty_name ? b.rows('bank_transactions', "t.txn_at >= date(:p, '-45 days') AND t.txn_at < date(:p, '+31 days') AND t.counterparty_name = :n AND t.txn_id <> :id", { p: day(t.txn_at), n: t.counterparty_name, id: t.txn_id }, 'ORDER BY t.txn_at DESC', 6) : []);
    employee(b, t.initiated_by, '이체 등록자');
  },

  payroll(b, p) {
    const e = employee(b, p.emp_id, '직원');
    if (b.is('HRM-01')) b.mark('employees', e, 'resign_date status');
    const m = text(p.month);
    const months = JSON.stringify([1, -1, -2, -3, -4, -5].map((n) => addMonths(m, n)));
    b.put('payroll', '앞뒤 달 급여', b.rows('payroll', 't.month IN (SELECT value FROM json_each(:months)) AND t.emp_id = :e', { months, e: p.emp_id }, 'ORDER BY t.month DESC'), {
      flag: (r) => (b.is('HRM-03') && num(r.overtime_hours) > Number(b.o.params?.hours ?? 52) ? 'overtime_hours' : b.is('HRM-01') && day(e?.resign_date) && text(r.month) > day(e?.resign_date).slice(0, 7) ? 'month gross_pay_krw' : ''),
    });
    if (b.is('HRM-01')) b.put('user_accounts', '시스템 계정', b.rows('user_accounts', 't.emp_id = :e', { e: p.emp_id }, 'ORDER BY t.account_id', 5), { flag: (r) => (r.status === '활성' ? 'status' : '') });
  },

  employees(b, e) {
    if (b.is('HRM-02')) {
      const last = b.rows('payroll', "t.month = (SELECT max(month) FROM payroll WHERE entity_code = :ent) AND t.emp_id = :e", { e: e.emp_id }, '', 1)[0];
      const same = last ? b.rows('payroll', 't.month = :m AND digits(t.bank_account) = digits(:acc)', { m: last.month, acc: last.bank_account }, 'ORDER BY t.emp_id') : [];
      b.put('payroll', '한 계좌로 들어간 급여', same, { flag: 'bank_account' });
      b.put('employees', '계좌를 함께 쓰는 직원', same.filter((r) => r.emp_id !== e.emp_id).map((r) => b.one('employees', r.emp_id)), { flag: 'bank_account' });
      return;
    }
    b.put('card_transactions', '최근 카드 사용', b.rows('card_transactions', "t.emp_id = :e AND coalesce(t.approval_status, '승인') <> '취소'", { e: e.emp_id }, 'ORDER BY t.used_at DESC'), { flag: b.is('AI-BEN') ? 'amount_krw' : '' });
  },

  card_transactions(b, t) {
    const me = { e: t.emp_id, id: t.txn_id, at: t.used_at, p: day(t.used_at), m: t.merchant_name, k: t.card_id };
    const live = "coalesce(t.approval_status, '승인') <> '취소' AND t.txn_id <> :id";
    b.put('cards', '카드', [b.one('cards', t.card_id)], { flag: b.is('CRD-05') ? 'monthly_limit_krw' : b.is('CRD-11') ? 'status' : '' });
    const emp = employee(b, t.emp_id, '사용자');
    if (day(emp?.resign_date) && day(emp?.resign_date) < me.p) { b.mark('employees', emp, 'resign_date'); b.mark('card_transactions', t, 'used_at'); }
    // 원천에서 받지 않은 열에는 표시하지 않는다
    const noStatus = b.fact('정산 상태') === '알 수 없음';
    if (b.is('CRD-08')) b.mark('card_transactions', t, `${noStatus || t.settlement_status === '정산완료' ? '' : 'settlement_status'} ${t.receipt_attached || b.fact('영수증') === '알 수 없음' ? '' : 'receipt_attached'}`);
    if (t.emp_id) {
      b.put('leaves', '그날의 휴가', b.rows('leaves', 't.emp_id = :e AND t.start_date <= :p AND coalesce(t.end_date, t.start_date) >= :p', me, 'ORDER BY t.start_date', 3), { flag: 'leave_type start_date end_date' });
      b.put('business_trips', b.is('CRD-07') ? '앞뒤 60일의 출장' : '그날의 출장', b.is('CRD-07')
        ? b.rows('business_trips', "t.emp_id = :e AND t.start_date BETWEEN date(:p, '-60 days') AND date(:p, '+60 days')", me, 'ORDER BY t.start_date', 5)
        : b.rows('business_trips', 't.emp_id = :e AND t.start_date <= :p AND coalesce(t.end_date, t.start_date) >= :p', me, 'ORDER BY t.start_date', 3));
    }
    if (t.merchant_name) b.put('card_transactions', '같은 날 같은 가맹점 사용', b.rows('card_transactions', `t.used_at >= :p AND t.used_at < date(:p, '+1 day') AND t.merchant_name = :m AND ${live}`, me, 'ORDER BY t.used_at'), { flag: (r) => (b.is('CRD-04') && r.emp_id === t.emp_id ? 'amount_krw' : '') });
    if (!t.emp_id) return;
    if (b.is('CRD-05')) b.put('card_transactions', '그달 이 카드의 큰 사용', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= substr(:p, 1, 7) AND t.used_at < date(substr(:p, 1, 7) || '-01', '+1 month') AND t.card_id = :k AND ${live}`, me, 'ORDER BY t.amount_krw DESC'));
    else if (b.is('CRD-12')) b.put('card_transactions', '그달 이 가맹점 사용', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= substr(:p, 1, 7) AND t.used_at < date(substr(:p, 1, 7) || '-01', '+1 month') AND t.merchant_name = :m AND ${live}`, me, 'ORDER BY t.used_at'), { flag: 'merchant_name' });
    else if (b.is('CRD-13')) b.put('card_transactions', '바로 앞 사용', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= date(:p, '-1 day') AND t.used_at <= :at AND t.card_id = :k AND ${live}`, me, 'ORDER BY t.used_at DESC', 1), { flag: 'used_at city' });
    else if (b.is('CRD-08') && noStatus) b.put('card_transactions', '이 직원의 영수증 없는 다른 건', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= date(:today, '-180 days') AND coalesce(t.receipt_attached, 0) = 0 AND ${live}`, me, 'ORDER BY t.used_at'), { flag: 'receipt_attached' });
    else if (b.is('CRD-08')) b.put('card_transactions', '이 직원의 다른 미정산 건', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= date(:today, '-180 days') AND coalesce(t.settlement_status, '미정산') <> '정산완료' AND ${live}`, me, 'ORDER BY t.used_at'), { flag: 'settlement_status' });
    else if (b.is('AI-CRD', 'AI-TXT', 'CRD-03', 'CRD-10')) b.put('card_transactions', '이 직원의 같은 업종 사용', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= date(:p, '-180 days') AND t.used_at < date(:p, '+31 days') AND t.merchant_category = :c AND ${live}`, { ...me, c: t.merchant_category }, 'ORDER BY t.used_at DESC', 6));
    else b.put('card_transactions', '이 직원의 앞뒤 사용', b.rows('card_transactions', `t.emp_id = :e AND t.used_at >= date(:p, '-3 days') AND t.used_at < date(:p, '+4 days') AND ${live}`, me, 'ORDER BY abs(julianday(t.used_at) - julianday(:at))', 6));
  },

  user_accounts(b, u) {
    const e = employee(b, u.emp_id, '사용자');
    if (day(e?.resign_date) && u.status === '활성') { b.mark('employees', e, 'resign_date status'); b.mark('user_accounts', u, 'status'); }
    const roles = b.rows('user_roles', 't.account_id = :a', { a: u.account_id }, 'ORDER BY t.granted_date, t.role_name', 30);
    const held = new Set(roles.map((r) => text(r.role_name)));
    const clash = b.db.all('SELECT * FROM sod_rules ORDER BY rule_id').filter((r) => held.has(text(r.role_a)) && held.has(text(r.role_b)));
    const bad = new Set(clash.flatMap((r) => [text(r.role_a), text(r.role_b)]));
    b.put('user_roles', '가진 권한', [...roles.filter((r) => bad.has(text(r.role_name))), ...roles.filter((r) => !bad.has(text(r.role_name)))], { flag: (r) => (bad.has(text(r.role_name)) ? 'role_name' : '') });
    b.put('sod_rules', '함께 가지면 안 되는 권한', clash);
    b.put('access_logs', '최근 접속', u.emp_id ? b.rows('access_logs', 't.emp_id = :e AND t.account_id = :a', { e: u.emp_id, a: u.account_id }, 'ORDER BY t.accessed_at DESC') : [], { flag: (r) => (day(e?.resign_date) && day(r.accessed_at) > day(e?.resign_date) ? 'accessed_at' : '') });
  },

  access_logs(b, l) {
    b.put('user_accounts', '계정', [b.one('user_accounts', l.account_id)]);
    const e = employee(b, l.emp_id, '사용자');
    if (day(e?.resign_date) && day(e?.resign_date) < day(l.accessed_at)) { b.mark('employees', e, 'resign_date status'); b.mark('access_logs', l, 'accessed_at'); }
    if (!l.emp_id) return;
    const p = { e: l.emp_id, a: l.account_id, id: l.log_id, p: day(l.accessed_at) };
    if (b.is('ITG-05')) b.put('access_logs', '그날의 접속 시도', b.rows('access_logs', "t.emp_id = :e AND t.accessed_at >= :p AND t.accessed_at < date(:p, '+1 day') AND t.account_id = :a AND t.log_id <> :id", p, 'ORDER BY t.accessed_at'), { flag: (r) => (r.action === '로그인실패' ? 'action' : '') });
    b.put('access_logs', '같은 계정의 앞뒤 접속', b.rows('access_logs', "t.emp_id = :e AND t.accessed_at >= date(:p, '-90 days') AND t.accessed_at < date(:p, '+31 days') AND t.account_id = :a AND t.log_id <> :id", p, 'ORDER BY abs(julianday(t.accessed_at) - julianday(:p)), t.accessed_at', 8));
  },

  contracts(b, k) {
    vendor(b, k.vendor_id);
    const o = employee(b, k.owner_id, '계약 담당자');
    if (o && o.status !== '재직') b.mark('employees', o, 'status');
    b.put('purchase_orders', '이 계약으로 낸 발주', k.vendor_id ? b.rows('purchase_orders', 't.vendor_id = :v AND t.contract_no = :k', { v: k.vendor_id, k: k.contract_no }, 'ORDER BY t.po_date DESC, t.po_no DESC') : [], { flag: (r) => (day(k.end_date) && day(r.po_date) > day(k.end_date) ? 'po_date' : '') });
  },

  safety_incidents(b, s) {
    b.put('safety_incidents', '같은 사업장의 최근 1년 사고', b.rows('safety_incidents', "t.site IS :s AND t.incident_id <> :id AND t.occurred_at >= date(:p, '-1 year')", { s: s.site, id: s.incident_id, p: day(s.occurred_at) }, 'ORDER BY t.occurred_at DESC'));
    b.put('safety_inspections', '같은 사업장의 최근 점검', b.rows('safety_inspections', "t.site IS :s AND t.planned_date BETWEEN date(:p, '-180 days') AND :today", { s: s.site, p: day(s.occurred_at) }, 'ORDER BY t.planned_date DESC', 5), { flag: (r) => (!r.done_date ? 'done_date' : '') });
  },
  safety_inspections(b, s) {
    employee(b, s.inspector_id, '점검자');
    b.put('safety_inspections', '같은 사업장의 다른 점검', b.rows('safety_inspections', "t.site IS :s AND t.inspection_id <> :id AND t.planned_date BETWEEN date(:p, '-180 days') AND date(:today, '+31 days')", { s: s.site, id: s.inspection_id, p: day(s.planned_date) }, 'ORDER BY t.planned_date DESC', 6));
    b.put('safety_incidents', '같은 사업장의 최근 1년 사고', b.rows('safety_incidents', "t.site IS :s AND t.occurred_at >= date(:today, '-1 year')", { s: s.site }, 'ORDER BY t.occurred_at DESC', 5));
  },

  intercompany_balances(b, r) {
    const side = r.side === '채권' ? '채무' : '채권';
    // 상대 장부는 상대 법인을 볼 수 있는 사람에게만 보인다. 금액 자체는 알림 문장에 이미 있다
    if (b.o.codes.includes(text(r.counterparty_code))) b.put('intercompany_balances', '상대 법인 장부', b.db.all('SELECT * FROM intercompany_balances WHERE entity_code = :c AND month = :m AND counterparty_code = :me AND side = :side', { c: r.counterparty_code, m: r.month, me: r.entity_code, side }), { flag: 'amount_krw' });
    const months = JSON.stringify([-1, -2, -3, -4, -5, -6].map((n) => addMonths(text(r.month), n)));
    b.put('intercompany_balances', '앞선 달 잔액', b.rows('intercompany_balances', 't.month IN (SELECT value FROM json_each(:months)) AND t.counterparty_code = :c AND t.side = :side', { months, c: r.counterparty_code, side: r.side }, 'ORDER BY t.month DESC'));
  },
};

// ───────────── 비율형 지표 ─────────────

/** sold를 켜면 재무제표 매출 대신 매출 전표의 합으로 나눈다. 탐지기가 반품률을 그렇게 재므로 같은 숫자가 나와야 한다 */
const RATIO: Record<string, { label: string; num: string; den: string; monthly?: string; sold?: boolean }> = {
  sga_ratio: { label: '판매관리비율', num: 'sga_krw', den: 'revenue_krw' },
  gross_margin: { label: '매출총이익률', num: 'revenue_krw - cogs_krw', den: 'revenue_krw' },
  entertainment_ratio: { label: '매출 대비 접대비', num: '', den: 'revenue_krw', monthly: "SELECT substr(used_at, 1, 7) AS m, sum(amount_krw) AS x FROM card_transactions WHERE entity_code = :ent AND used_at >= :from AND used_at < :to AND purpose = '접대비' AND coalesce(approval_status, '승인') <> '취소' GROUP BY 1" },
  card_ratio: { label: '매출 대비 법인카드 사용', num: '', den: 'revenue_krw', monthly: "SELECT substr(used_at, 1, 7) AS m, sum(amount_krw) AS x FROM card_transactions WHERE entity_code = :ent AND used_at >= :from AND used_at < :to AND coalesce(approval_status, '승인') <> '취소' GROUP BY 1" },
  inventory_adjustment_ratio: { label: '매출원가 대비 재고 감액', num: '', den: 'cogs_krw', monthly: 'SELECT substr(adj_date, 1, 7) AS m, -sum(value_krw) AS x FROM inventory_adjustments WHERE entity_code = :ent AND adj_date >= :from AND adj_date < :to AND value_krw < 0 GROUP BY 1' },
  return_rate: { label: '매출 대비 반품', num: '', den: 'amount_krw', sold: true, monthly: 'SELECT substr(return_date, 1, 7) AS m, sum(amount_krw) AS x FROM sales_returns WHERE entity_code = :ent AND return_date >= :from AND return_date < :to GROUP BY 1' },
};

/** 지표 값의 최근 13개월과, 그 숫자를 만든 원장 건 가운데 큰 것 */
function kriBlocks(b: Book): RecordBlock[] {
  const [id, month] = b.a.ref_id.split(':');
  if (!/^\d{4}-\d{2}$/.test(month ?? '')) return [];
  const from = addMonths(month, -12);
  const p = { ent: b.a.entity_code, id, from, to: month };
  const meta = INDICATOR[id];
  const out: RecordBlock[] = [];
  const span = { m: month, m3: `${addMonths(month, -2)}-01`, m1: `${month}-01`, end: monthEnd(month), after: `${addMonths(month, 1)}-01` };
  if (meta) {
    const label = meta.format === 'num' && meta.unit ? `${meta.name}(${meta.unit})` : meta.name;
    for (const r of b.db.all<{ month: string; value: number | null; level: number }>('SELECT month, value, level FROM kri_values WHERE entity_code = :ent AND indicator_id = :id AND month BETWEEN :from AND :to ORDER BY month DESC', p)) {
      const hot = r.month === month;
      out.push({ table: 'kri_values', label: '월별 지표 값', ref_id: `${id}|${r.month}`, fields: [
        { name: 'month', label: '월', value: r.month, format: 'month', ...(hot ? { flag: true } : {}) },
        { name: 'value', label, value: r.value, format: meta.format, ...(hot ? { flag: true } : {}) },
        { name: 'level', label: '상태', value: LEVEL_LABEL[(r.level ?? 0) as Level], format: 'text', ...(hot ? { flag: true } : {}) },
      ] });
    }
  }
  const fin = (cols: string, n = 13) => {
    const names = cols.split(' ');
    for (const r of b.db.all('SELECT * FROM monthly_financials WHERE entity_code = :ent AND month BETWEEN :from AND :to ORDER BY month DESC LIMIT :n', { ...p, n })) {
      out.push({ table: 'monthly_financials', label: '월별 재무', ref_id: text(r.month), fields: ['month', ...names].map((c): RecordField => ({ name: c, label: column('monthly_financials', c)!.label, value: r[c], format: formatOf(column('monthly_financials', c)!.type) })) });
    }
  };
  const ratio = RATIO[id];
  if (ratio) {
    const since = ratio.monthly ? addMonths(month, -5) : from;
    const parts = ratio.monthly ? new Map(b.db.all<{ m: string; x: number }>(ratio.monthly, { ent: p.ent, from: `${since}-01`, to: span.after }).map((r) => [r.m, r.x])) : null;
    const top = ratio.label.replace(/^.*대비 /, '');
    const table = ratio.sold ? 'ar_invoices' : 'monthly_financials';
    const source = ratio.sold ? `(SELECT entity_code, substr(revenue_date, 1, 7) AS month, sum(amount_krw) AS amount_krw FROM ar_invoices WHERE entity_code = :ent AND revenue_date >= :from AND revenue_date < date(:to || '-01', '+1 month') GROUP BY 2)` : table;
    for (const r of b.db.all<{ month: string; n: number | null; d: number | null }>(`SELECT month, ${ratio.num || 'NULL'} AS n, ${ratio.den} AS d FROM ${source} WHERE entity_code = :ent AND month BETWEEN :from AND :to ORDER BY month DESC`, { ...p, from: since })) {
      const n = parts ? parts.get(r.month) ?? 0 : r.n;
      const hot = r.month === month ? { flag: true } : {};
      const value = n != null && r.d ? (100 * n) / r.d : null;
      // 0.05%처럼 작은 비율은 소수 첫째 자리까지만 적으면 0%로 보인다
      const tiny = value != null && value !== 0 && Math.abs(value) < 1;
      out.push({ table, label: '월별 값', ref_id: r.month, fields: [
        { name: 'month', label: '월', value: r.month, format: 'month', ...hot },
        { name: 'ratio', label: ratio.label, ...(tiny ? { value: pct(value, 3), format: 'text' as const } : { value, format: 'pct' as const }), ...hot },
        { name: 'numerator', label: parts ? `${top}(원)` : id === 'sga_ratio' ? '판매관리비(원)' : '매출총이익(원)', value: n, format: 'krw' },
        { name: ratio.den, label: column(table, ratio.den)!.label, value: r.d, format: 'krw' },
      ] });
    }
  }

  switch (id) {
    case 'P2P-15': b.put('purchase_orders', '금액이 큰 수의계약', b.rows('purchase_orders', "t.po_date BETWEEN :m3 AND :end AND t.contract_method = '수의계약' AND coalesce(t.status, '') <> '취소'", span, 'ORDER BY t.amount_krw DESC'), { flag: 'contract_method' }); break;
    case 'O2C-06': b.put('ar_invoices', '금액이 큰 특수관계자 매출', b.rows('ar_invoices', 't.revenue_date BETWEEN :m3 AND :end AND t.customer_id IN (SELECT customer_id FROM customers WHERE entity_code = :ent AND related_party = 1)', span, 'ORDER BY t.amount_krw DESC')); break;
    case 'O2C-07': case 'receivable_ratio': b.put('ar_invoices', '금액이 큰 미수 매출', b.rows('ar_invoices', "t.due_date >= date(:end, '-1 year') AND t.revenue_date <= :end AND coalesce(t.amount_krw, 0) > coalesce(t.collected_krw, 0)", span, 'ORDER BY t.amount_krw - coalesce(t.collected_krw, 0) DESC'), { flag: (r) => (day(r.due_date) < span.end ? 'due_date' : '') }); break;
    case 'R2R-08': b.put('project_monthly', '예정원가율이 높은 공사', b.rows('project_monthly', 't.month = :m AND t.contract_amount_krw > 0', span, 'ORDER BY t.est_total_cost_krw * 1.0 / t.contract_amount_krw DESC', 5), { flag: (r) => (text(b.fact('공사')) === r.project_name ? 'est_total_cost_krw contract_amount_krw' : '') }); break;
    case 'R2R-09': b.put('project_monthly', '청구하지 못한 금액이 큰 공사', b.rows('project_monthly', 't.month = :m', span, 'ORDER BY t.revenue_to_date_krw - t.billed_to_date_krw DESC', 8), { flag: (r) => (text(b.fact('미청구가 가장 큰 공사')) === r.project_name ? 'revenue_to_date_krw billed_to_date_krw' : '') }); break;
    case 'INV-04': b.put('inventory_balances', '금액이 큰 재고', b.rows('inventory_balances', 't.month = :m', span, 'ORDER BY t.value_krw DESC')); fin('cogs_krw revenue_krw', 6); break;
    case 'INV-05': b.put('production_orders', '불량이 많은 생산 지시', b.rows('production_orders', 't.prod_date BETWEEN :m1 AND :end AND t.defect_qty > 0', span, 'ORDER BY t.defect_qty DESC'), { flag: 'defect_qty' }); break;
    case 'TRY-04': fin('cash_krw cogs_krw sga_krw current_liabilities_krw', 6); break;
    case 'TRY-05': b.put('fx_exposures', '통화별 노출과 헤지', b.rows('fx_exposures', 't.month = :m', span, 'ORDER BY abs(t.exposure_krw) DESC'), { flag: (r) => (num(r.hedged_krw) < Math.abs(num(r.exposure_krw)) * 0.5 ? 'hedged_krw' : '') }); break;
    case 'TRY-06': fin('total_liabilities_krw equity_krw current_liabilities_krw cash_krw', 6); break;
    case 'HRM-04': b.put('employees', '그달 퇴사자', b.rows('employees', 't.resign_date BETWEEN :m1 AND :end', span, 'ORDER BY t.resign_date'), { flag: 'resign_date' }); break;
    case 'ITG-06': b.put('user_accounts', '오래 쓰지 않은 순서로 본 특권 계정', b.rows('user_accounts', "t.privilege = '특권' AND t.status = '활성'", span, 'ORDER BY coalesce(t.last_login_date, t.created_date), t.account_id'), { flag: 'privilege' }); break;
    case 'EHS-03': b.put('safety_incidents', '최근 12개월 휴업재해와 중대재해', b.rows('safety_incidents', "t.occurred_at >= :y AND t.occurred_at < :after AND t.severity IN ('휴업재해', '중대재해')", { ...span, y: `${addMonths(month, -11)}-01` }, 'ORDER BY t.occurred_at DESC'), { flag: 'severity lost_days' }); break;
    case 'SUB-02': fin('closed_date', 6); break;
    case 'SUB-04': fin('revenue_krw cogs_krw sga_krw operating_profit_krw', 8); break;
    case 'sga_ratio': case 'gross_margin': b.put('journal_entries', '그달의 큰 수기 전표', b.rows('journal_entries', "t.source = '수기' AND t.posting_date BETWEEN :m1 AND :end", span, 'ORDER BY t.amount_krw DESC')); break;
    case 'entertainment_ratio': case 'card_ratio': b.put('card_transactions', id === 'card_ratio' ? '금액이 큰 카드 사용' : '금액이 큰 접대비', b.rows('card_transactions', `t.used_at >= :m3 AND t.used_at < :after AND coalesce(t.approval_status, '승인') <> '취소'${id === 'card_ratio' ? '' : " AND t.purpose = '접대비'"}`, span, 'ORDER BY t.amount_krw DESC'), { flag: 'amount_krw' }); break;
    case 'inventory_adjustment_ratio': b.put('inventory_adjustments', '금액이 큰 재고 감액', b.rows('inventory_adjustments', 't.adj_date BETWEEN :m3 AND :end AND t.value_krw < 0', span, 'ORDER BY t.value_krw'), { flag: 'value_krw' }); break;
    case 'cash_payment_ratio': b.put('payments', '금액이 큰 현금 지급', b.rows('payments', "t.paid_at >= :m3 AND t.paid_at < :after AND t.method = '현금'", span, 'ORDER BY t.amount_krw DESC'), { flag: 'method' }); break;
    case 'return_rate': b.put('sales_returns', '금액이 큰 반품', b.rows('sales_returns', 't.return_date BETWEEN :m3 AND :end', span, 'ORDER BY t.amount_krw DESC'), { flag: 'amount_krw' }); break;
    case 'unit_price_index': b.put('ap_invoices', '그달의 큰 송장', b.rows('ap_invoices', 't.invoice_id IN (SELECT invoice_id FROM payments WHERE entity_code = :ent AND paid_at >= :m1) AND t.posting_date BETWEEN :m1 AND :end', span, 'ORDER BY t.amount_krw DESC'), { flag: 'unit_price' }); break;
    default:
  }
  return out;
}

// ───────────── 화면에 보일 모양으로 ─────────────

/** 가리키는 코드가 무엇인지 이름을 한꺼번에 찾는다 */
function namesFor(b: Book, lines: Line[]): Map<string, string> {
  const want = new Map<string, Set<string>>();
  for (const l of lines) {
    for (const c of colsOf(l.table)) {
      const target = column(l.table, c)?.ref?.split('.')[0];
      if (target && NAME_OF[target] && l.row[c] != null && l.row[c] !== '') want.set(target, (want.get(target) ?? new Set<string>()).add(String(l.row[c])));
    }
  }
  const out = new Map<string, string>();
  for (const [t, codes] of want) {
    const key = refKey(t)[0] ?? 'entity_code';
    const own = hasEntity(TABLE[t]) && t !== 'entities';
    for (const r of b.db.all<{ k: string; n: string | null }>(`SELECT ${key} AS k, ${NAME_OF[t]} AS n FROM ${t} WHERE ${own ? 'entity_code = :ent AND ' : ''}${key} IN (SELECT value FROM json_each(:codes))`, { ent: b.a.entity_code, codes: JSON.stringify([...codes]) })) if (r.n) out.set(`${t}|${r.k}`, r.n);
  }
  return out;
}

/** 코드 대신 이름을 보이는 열의 이름표. '거래처코드'는 '거래처', '사용자 사번'은 '사용자'가 된다 */
const nameLabel = (label: string): string => (label === '사번' ? '직원' : label.replace(/ ?(코드|사번)$/, ''));

const LEDGER_SIDE = '원장의 ';
/** 증빙 대사는 문서 쪽 값에만 표시를 남긴다. 짝이 되는 원장 쪽 값도 문제가 된 값으로 본다 */
function bothSides(facts: Fact[]): Fact[] {
  const bad = new Set(facts.filter((f) => f.flag && f.label.startsWith('문서의 ')).map((f) => f.label.replace('문서의 ', LEDGER_SIDE)));
  return bad.size ? facts.map((f) => (bad.has(f.label) ? { ...f, flag: true } : f)) : facts;
}

/** 증거에서 표시한 값과 같은 열인지. 작은 숫자는 우연히 같을 수 있어 이름표까지 같을 때만 본다 */
function flagged(facts: Fact[], label: string, raw: SqlValue, shown: SqlValue, pii: boolean): boolean {
  if (raw == null || raw === '') return facts.some((f) => f.flag && f.label === label && (f.value == null || f.value === '없음'));
  return facts.some((f) => {
    if (!f.flag || f.value == null) return false;
    if (typeof f.value === 'number') return typeof raw === 'number' && raw === f.value && (Math.abs(raw) >= 1000 || f.label === label || (f.label.startsWith(LEDGER_SIDE) && label.includes(f.label.slice(LEDGER_SIDE.length))));
    const v = f.value.trim();
    if (v.length < 2) return false;
    // 계좌는 증거에 가려서 남긴다
    return v === String(raw) || (pii && v === maskPii(raw)) || (typeof shown === 'string' && (shown === v || shown.startsWith(`${v}(`)));
  });
}

function toBlocks(b: Book): RecordBlock[] {
  const names = namesFor(b, b.lines);
  const groups = new Map<string, Line[]>();
  for (const l of b.lines) groups.set(`${l.table}|${l.label}`, [...(groups.get(`${l.table}|${l.label}`) ?? []), l]);
  const main = b.lines[0];
  const facts = bothSides(b.a.evidence.facts);
  const blocks: RecordBlock[] = [];
  for (const list of groups.values()) {
    // 묶음의 모든 행이 비어 있는 열은 뺀다. 비어 있는 것이 문제인 열은 남긴다
    const cols = colsOf(list[0].table).filter((c) => list.some((l) => l.flags.has(c) || (l.row[c] != null && l.row[c] !== '')))
      .filter((c, _, all) => !(c === 'amount' && all.includes('amount_krw') && list.every((l) => l.row.currency === 'KRW')));
    for (const l of list) {
      blocks.push({ table: l.table, label: l.label, ref_id: l.ref, fields: [...cols.map((c): RecordField => {
        const def = column(l.table, c)!;
        const target = def.ref?.split('.')[0];
        const raw = l.row[c];
        const name = target && raw != null ? names.get(`${target}|${raw}`) : undefined;
        let label = def.label;
        let value: SqlValue = shownValue(l.table, c, raw, b.o.pii);
        let format = formatOf(def.type);
        if (target && NAME_OF[target]) { label = nameLabel(label); if (name) value = `${name}(${raw})`; }
        if (def.type === 'flag' && raw != null) { value = raw === 1 ? '예' : '아니요'; format = 'text'; }
        const flag = l.flags.has(c) || (l === main && flagged(facts, label, raw, value, !!def.pii));
        if (flag && (value == null || value === '')) { value = '없음'; format = 'text'; }
        return { name: c, label, value: value === '' ? null : value, format, ...(flag ? { flag: true } : {}) };
      }), ...l.extra] });
    }
  }
  return blocks;
}

/** 원장에서 찾지 못한 건은 탐지하거나 등록할 때 남긴 값을 보인다. 원장 건을 잇지 않은 알림의 번호는 시스템이 붙인 것이라 보이지 않는다 */
function factBlock(a: RecordTarget): RecordBlock {
  return {
    table: 'custom', label: a.source === 'MANUAL' ? '등록한 내용' : '탐지할 때 본 값', ref_id: a.ref_type === 'custom' ? '' : a.ref_id,
    fields: a.evidence.facts.map((f, i) => ({ name: `fact_${i + 1}`, label: f.label, value: f.value, format: f.format ?? 'text', ...(f.flag ? { flag: true } : {}) })),
  };
}

/** 대표 건의 이름표. '발주', '송장'처럼 짧게 부른다 */
const MAIN_LABEL: Record<string, string> = { ap_invoices: '송장', purchase_orders: '발주', vendors: '거래처', customers: '고객', ar_invoices: '매출', sales_orders: '수주', sales_returns: '반품', card_transactions: '카드 사용', user_accounts: '계정', access_logs: '접속 기록', employees: '직원', intercompany_balances: '우리 장부' };

export function recordsOf(ctx: AppContext, a: RecordTarget, o: RecordOptions): Records {
  const b = new Book(ctx.mart, a, o, ctx.today());
  if (a.ref_type === 'kri') {
    const months = kriBlocks(b);
    const rest = toBlocks(b);
    return { blocks: months.length + rest.length ? [...months, ...rest] : [factBlock(a)], links: [] };
  }
  const table = TABLE[a.ref_type];
  const row = table && table.group !== 'RESULT' && hasEntity(table) ? b.one(a.ref_type, a.ref_id) : undefined;
  if (!row) return { blocks: [factBlock(a)], links: [] };
  b.put(a.ref_type, MAIN_LABEL[a.ref_type] ?? table.label, [row], { flag: FLAGS[a.indicator_id] ?? (a.indicator_id === 'AI-PAY' && a.evidence.pattern?.endsWith('|gap') ? 'paid_at' : '') });
  PATHS[a.ref_type]?.(b, row);
  return { blocks: toBlocks(b), links: b.links };
}

/** 묶음별로 나눠 글로 옮긴다. 설명에 쓸 자료다 */
export function recordsText(blocks: RecordBlock[]): string {
  const out: string[] = [];
  let last = '';
  for (const r of blocks) {
    const head = `${r.table}|${r.label}`;
    if (head !== last) out.push(`[${r.label}]`);
    last = head;
    out.push(`- ${r.fields.filter((f) => f.value != null).map((f) => `${f.label} ${show(f.value, f.format)}${f.flag ? ' (문제가 된 값)' : ''}`).join(', ')}`);
  }
  return out.join('\n');
}
