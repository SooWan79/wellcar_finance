// 발주 → 입고 → 송장 → 지급 → 은행 출금 → 전표
import { addDays, diffDays, monthOf, weekday } from '../../time.ts';
import { AC } from './accounts.ts';
import type { AccountName } from './accounts.ts';
import { accountNo } from './master.ts';
import { personName } from './names.ts';
import { Rng } from './rng.ts';
import { DIRECT_TEXT } from './texts.ts';
import { at, bizAfter, bizDays, clamp, isWorkday, money, nearBiz, nextBiz, plusMinutes, roundTo } from './world.ts';
import type { Chain, Ctx, Rec, Staff, Vendor, VendorItem } from './world.ts';

const DEBIT: Record<string, AccountName> = { 원자재: '원재료', 부품: '원재료', 물류: '운반비', 설비: '수선비', 공사: '외주비', 용역: '지급수수료', MRO: '소모품비', 광고: '광고선전비', IT: '지급수수료' };

export interface BuyOptions {
  /** 부가세를 뺀 금액(원) */
  amount?: number;
  item?: VendorItem; buyer?: Staff; payApprover?: Staff; method?: Vendor['method']; bids?: number; contract?: Rec | null;
  /** 발주만 하고 아직 받지 않은 건 */
  orderOnly?: boolean;
  /** 받을 때까지 걸리는 날, 지급 조건 */
  lead?: number; terms?: number;
  /** 이날 지급한다(지급 요일을 따르지 않는다) */
  payOn?: string;
  /** 정기 발주. 받는 날과 송장 날을 근무일로 세고(달력으로 세고 쉬는 날을 미루면 월요일에 몰린다), 가까운 날의 지급과 함께 낸다 */
  even?: boolean;
}

const contractFor = (v: Vendor, d: string): Rec | null => v.contracts.find((k) => String(k.start_date) <= d && d <= String(k.end_date)) ?? null;
/** 전결 한도 바로 아래 금액은 피한다 */
const avoidLimit = (n: number, limit: number): number => (n >= limit * 0.94 && n < limit * 1.01 ? n * 0.92 : n);
/** 화요일과 목요일에 모아 지급한다. 연휴가 끼면 다음 영업일 */
function payDay(c: Ctx, due: string): string {
  for (let i = 0; i < 7; i += 1) { const d = addDays(due, i); const w = weekday(d); if ((w === 2 || w === 4) && isWorkday(c, d)) return d; }
  return nextBiz(c, due);
}
/** 한 거래처에는 한 주에 한 번만 보낸다. 가까운 날에 나간 지급이 있으면 그날 함께 낸다. 화요일과 목요일에 잇달아 보내면 서둘러 보낸 돈으로 보인다 */
function payWith(c: Ctx, v: Vendor, due: string, posted: string): string {
  const d = payDay(c, due);
  return v.chains.map((x) => String(x.pay?.paid_at ?? '').slice(0, 10)).find((p) => p >= posted && Math.abs(diffDays(p, d)) <= 5) ?? d;
}
const accountAt = (c: Ctx, v: Vendor, d: string): string => {
  // 계좌를 바꾼 거래처는 그날 쓰던 계좌로 보낸다
  const later = c.w.list('vendor_changes', c.code).filter((x) => x.vendor_id === v.id && x.field === '계좌번호' && String(x.changed_at).slice(0, 10) > d).sort((a, b) => (String(a.changed_at) < String(b.changed_at) ? -1 : 1))[0];
  return String(later?.old_value ?? v.row.bank_account);
};

function vendorInvoiceNo(c: Ctx, v: Vendor, d: string): string {
  c.invoiceSeq = (c.invoiceSeq + 37) % 9000;
  const n = 1000 + c.invoiceSeq;
  const ym = d.slice(2, 7).replace('-', '');
  if (c.country === 'KR') return `${ym}-${v.id.slice(1)}-${n}0${c.rng.int(1, 9)}`;
  return `INV-${ym}${v.id.slice(2)}-${n}0`;
}

export function journal(c: Ctx, o: { date: string; entry?: string; dr: AccountName; cr: AccountName; amount: number; text: string; source?: '수기' | '자동' | '반제'; by: string; ok: string | null; ref?: string | null; cleared?: string | null; reversal?: boolean }): Rec {
  return c.w.add('journal_entries', {
    entity_code: c.code, posting_date: o.date, entry_at: o.entry ?? at(c.rng, o.date, 17, 19), account_debit: AC[o.dr], account_credit: AC[o.cr], amount_krw: Math.round(o.amount), description: o.text, source: o.source ?? '자동', created_by: o.by, approved_by: o.ok, is_reversal: o.reversal ? 1 : 0,
    cleared_date: o.cleared ?? null, ref_no: o.ref ?? null,
  });
}

/** 발주 한 건과 그 뒤 흐름을 만든다. 받은 자료에 있을 만큼만 만든다 */
export function buy(c: Ctx, v: Vendor, date: string, o: BuyOptions = {}): Chain {
  const { w, rng, e } = c;
  const item = o.item ?? v.items[v.items.length > 1 && rng.chance(0.35) ? 1 : 0];
  const contract = o.contract !== undefined ? o.contract : contractFor(v, date);
  const method = o.method ?? v.method;
  const months = diffDays(w.start, date) / 30;
  const drift = 1 + 0.0015 * months + rng.range(-0.012, 0.012);
  const price = contract ? Number(contract.unit_price ?? item.price) : money(item.price * drift, v.currency);
  const rate = w.fx.of(v.currency, date);
  const target = o.amount ?? avoidLimit(v.center * rng.factor(v.spread) * (1 + 0.004 * months), e.approval_limit_krw);
  const step = target / rate / price > 400 ? 10 : 1;
  let qty = Math.max(1, roundTo(target / rate / price, step));
  // 수량을 맞추다 한도 바로 아래로 들어왔으면 조금 줄이거나 하나 더 산다
  const near = (n: number) => n * price * rate >= e.approval_limit_krw * 0.945 && n * price * rate < e.approval_limit_krw * 1.001;
  if (o.amount == null && near(qty)) qty = qty > step * 15 ? roundTo(qty * 0.92, step) : qty + step;
  const amount = money(qty * price, v.currency);
  const krw = Math.round(amount * rate);
  const buyer = o.buyer ?? v.buyer;
  const approver = krw >= e.approval_limit_krw ? c.role.exec[v.id.charCodeAt(4) % 2] : v.approver;
  const lead = o.lead ?? (item.spec.group === '용역' ? rng.int(8, 18) : rng.int(4, 13));
  const after = (d: string, n: number) => (o.even ? bizAfter(c, d, n) : nextBiz(c, addDays(d, n)));
  const due = o.even ? nearBiz(c, addDays(date, lead), v.id, addDays(date, 2)) : nextBiz(c, addDays(date, lead));
  const po = w.add('purchase_orders', {
    entity_code: c.code, po_date: date, vendor_id: v.id, item_code: item.code, qty, unit_price: price, amount, currency: v.currency, amount_krw: krw, dept_code: buyer.dept, requester_id: buyer.id, approver_id: approver.id, approved_at: at(rng, date, 13, 18),
    contract_method: method, bid_count: method === '경쟁입찰' ? o.bids ?? rng.int(2, 6) : method === '수의계약' ? 1 : null, contract_no: contract?.contract_no ?? null, delivery_due: due, status: '발주',
  });
  const ch: Chain = { v, po, gr: null, inv: null, pay: null, bank: null, invJe: null, payJe: null, used: false };
  v.chains.push(ch);
  const grDate = after(due, rng.weighted([[0, 6], [1, 2], [2, 1]] as const));
  if (o.orderOnly || grDate > c.until) return ch;
  po.status = '입고완료';
  ch.gr = w.add('goods_receipts', { entity_code: c.code, po_no: po.po_no, vendor_id: v.id, gr_date: grDate, item_code: item.code, qty, inspected_by: c.role.store[0].id, result: rng.chance(0.96) ? '합격' : '조건부', defect_qty: rng.chance(0.12) ? Math.floor(qty * rng.range(0, 0.004)) : 0 });
  const invDate = after(grDate, rng.int(0, 2));
  const posting = after(invDate, rng.int(0, 1));
  if (posting > c.until) return ch;
  const terms = o.terms ?? v.terms;
  ch.inv = w.add('ap_invoices', {
    entity_code: c.code, vendor_id: v.id, vendor_invoice_no: vendorInvoiceNo(c, v, invDate), po_no: po.po_no, invoice_date: invDate, posting_date: posting, due_date: addDays(invDate, terms), qty, unit_price: price, currency: v.currency,
    description: `${item.spec.name} ${item.spec.group === '용역' ? '용역비' : '매입'}`, created_by: v.payer.id, approved_by: c.role.finHead[0].id, status: '미지급',
  });
  ch.invJe = journal(c, { date: posting, dr: DEBIT[v.category], cr: '외상매입금', amount: 0, text: `${v.name} ${item.spec.name}`, by: v.payer.id, ok: c.role.finHead[0].id, ref: String(ch.inv.invoice_id) });
  settle(c, ch);
  pay(c, ch, o.payOn ?? (o.even ? payWith(c, v, addDays(invDate, terms), posting) : payDay(c, addDays(invDate, terms))), o.payApprover);
  return ch;
}

/** 수량과 단가에서 금액을 다시 구해 송장, 지급, 은행, 전표에 똑같이 적는다 */
export function settle(c: Ctx, ch: Chain): void {
  const { po, inv, pay: p, bank } = ch;
  const cur = ch.v.currency;
  if (po) { po.amount = money(Number(po.qty) * Number(po.unit_price), cur); po.amount_krw = Math.round(Number(po.amount) * c.w.fx.of(cur, String(po.po_date))); }
  if (!inv) return;
  const supply = money(Number(inv.qty) * Number(inv.unit_price), cur);
  const vat = money(supply * (c.profile.vat / 100), cur);
  Object.assign(inv, { supply_amount: supply, vat_amount: vat, amount: money(supply + vat, cur) });
  inv.amount_krw = Math.round(Number(inv.amount) * c.w.fx.of(cur, String(inv.posting_date)));
  if (ch.invJe) ch.invJe.amount_krw = inv.amount_krw;
  if (p) { p.amount = inv.amount; p.amount_krw = inv.amount_krw; }
  if (bank) bank.amount_krw = inv.amount_krw;
  if (ch.payJe) ch.payJe.amount_krw = inv.amount_krw;
}

export function bankOut(c: Ctx, o: { at: string; amount: number; name: string; account: string; memo: string; payment?: string | null; by?: Staff; ok?: Staff }): Rec {
  const b = c.bankAccounts[0];
  return c.w.add('bank_transactions', { entity_code: c.code, txn_at: o.at, bank_name: b.bank, account_no: b.no, direction: '출금', amount_krw: Math.round(o.amount), counterparty_name: o.name, counterparty_account: o.account, initiated_by: (o.by ?? c.role.treasury[0]).id, approved_by: (o.ok ?? c.role.treasuryHead[0]).id, memo: o.memo, payment_id: o.payment ?? null });
}

/** 송장 한 건을 지급한다. 아직 오지 않은 날이면 미지급으로 남긴다 */
export function pay(c: Ctx, ch: Chain, date: string, approver?: Staff, exactAt?: string): void {
  const { rng, w } = c;
  const { v, inv } = ch;
  if (!inv || date > c.until) return;
  const paidAt = exactAt ?? at(rng, date, 10, 17);
  const ok = approver ?? v.payApprover;
  const payment = w.add('payments', {
    entity_code: c.code, invoice_id: inv.invoice_id, vendor_id: v.id, paid_at: paidAt, amount: inv.amount, currency: inv.currency, amount_krw: inv.amount_krw, payee_name: v.row.account_holder, payee_bank: v.row.bank_name, payee_account: accountAt(c, v, date), method: '계좌이체',
    created_by: v.payer.id, approved_by: ok.id, approved_at: plusMinutes(paidAt, -rng.int(12, 55)), memo: `${v.name} 대금`,
  });
  inv.status = '지급완료';
  ch.pay = payment;
  ch.bank = bankOut(c, { at: plusMinutes(paidAt, exactAt ? 0 : 1), amount: Number(inv.amount_krw), name: String(v.row.account_holder), account: String(payment.payee_account), memo: `${v.name} 대금`, payment: String(payment.payment_id) });
  ch.payJe = journal(c, { date, entry: plusMinutes(paidAt, exactAt ? 0 : rng.int(5, 60)), dr: '외상매입금', cr: '보통예금', amount: Number(inv.amount_krw), text: `${v.name} 대금 지급`, source: '반제', by: v.payer.id, ok: ok.id, ref: String(payment.payment_id) });
}
/** 지급을 없던 일로 한다 */
export function unpay(c: Ctx, ch: Chain): void {
  for (const r of [ch.pay, ch.bank, ch.payJe]) c.w.drop(r);
  ch.pay = null; ch.bank = null; ch.payJe = null;
  if (ch.inv) ch.inv.status = '미지급';
}

/** 정해진 간격으로 이어지는 정기 발주. 쉬는 날을 피해 당기더라도 가장 짧은 간격보다 붙이지 않는다. 붙으면 나눠 낸 발주로 보인다 */
export function flow(c: Ctx, v: Vendor, from: string, to: string, o: BuyOptions = {}): void {
  const { rng } = c;
  const gap = (x: number) => Math.max(8, Math.round(v.cadence * x));
  let d = nearBiz(c, addDays(from, rng.int(0, v.cadence)), v.id, from);
  while (d <= to) {
    buy(c, v, d, { ...o, even: true });
    d = nearBiz(c, addDays(d, gap(rng.range(0.82, 1.18))), v.id, addDays(d, gap(0.82)));
  }
}

/** 발주 없이 처리하는 작은 청구서(통신, 수리, 배달 같은 것). 5백만 원보다 작다 */
export function direct(c: Ctx, v: Vendor, date: string, supply: number, text: string): Chain {
  const { w } = c;
  const amount = money(supply / w.fx.of(v.currency, date), v.currency);
  const inv = w.add('ap_invoices', { entity_code: c.code, vendor_id: v.id, vendor_invoice_no: vendorInvoiceNo(c, v, date), po_no: null, invoice_date: date, posting_date: date, due_date: addDays(date, v.terms), qty: 1, unit_price: amount, currency: v.currency, description: text, created_by: v.payer.id, approved_by: c.role.finHead[0].id, status: '미지급' });
  const ch: Chain = { v, po: null, gr: null, inv, pay: null, bank: null, invJe: null, payJe: null, used: false };
  ch.invJe = journal(c, { date, dr: DEBIT[v.category], cr: '외상매입금', amount: 0, text: `${v.name} ${text}`, by: v.payer.id, ok: c.role.finHead[0].id, ref: String(inv.invoice_id) });
  settle(c, ch);
  pay(c, ch, payWith(c, v, addDays(date, v.terms), date));
  v.chains.push(ch);
  return ch;
}

export function makePurchases(c: Ctx): void {
  const { w, rng, e } = c;
  for (const v of c.vendors) if (!v.reserved) flow(c, v, w.start, c.until);
  const small = c.vendors.filter((v) => !v.reserved && ['용역', 'MRO', 'IT', '설비', '광고'].includes(v.category));
  if (!small.length) return;
  for (const m of [...w.months, monthOf(w.today)]) {
    const n = Math.round(2.6 * e.volume + 1);
    for (let i = 0; i < n; i += 1) {
      const d = nearBiz(c, addDays(`${m}-01`, rng.int(0, 27)), String(i), `${m}-01`);
      if (d <= c.until) { const v = rng.pick(small); direct(c, v, d, clamp(roundTo(650_000 * rng.factor(0.75), 1000), 60_000, 3_900_000), rng.pick(DIRECT_TEXT)); }
    }
  }
}

/** 거래처 정보 변경 이력. 계좌를 바꾼 곳은 그 뒤 두 주 동안 큰 지급이 없는 때로 잡는다 */
export function makeVendorChanges(c: Ctx): void {
  const { w, rng } = c;
  const pool = rng.shuffle(c.vendors.filter((v) => !v.reserved && !v.row.related_party));
  const base = (v: Vendor, field: string, oldValue: string, newValue: string, d: string) => w.add('vendor_changes', { entity_code: c.code, vendor_id: v.id, changed_at: at(rng, d, 9, 18), field, old_value: oldValue, new_value: newValue, changed_by: c.role.buyer[0].id, approved_by: c.role.buyHead[0].id });
  pool.slice(0, Math.max(2, Math.round(pool.length * 0.3))).forEach((v, i) => {
    const d = nearBiz(c, addDays(w.start, rng.int(20, Math.max(30, diffDays(w.start, w.today) - 20))), v.id);
    if (d > c.until) return;
    if (i % 3 === 0) base(v, '전화번호', String(v.row.phone).replace(/\d$/, (x) => String((+x + 5) % 10)), String(v.row.phone), d);
    else if (i % 3 === 1) base(v, '주소', `${String(v.row.address)} 별관`, String(v.row.address), d);
    else base(v, '대표자', personName(c.country, rng), String(v.row.ceo_name), d);
  });
  let changed = 0;
  for (const v of pool.slice(Math.round(pool.length * 0.3))) {
    if (changed >= 2) break;
    const paid = v.chains.map((x) => x.pay).filter((p): p is Rec => p != null).sort((a, b) => (String(a.paid_at) < String(b.paid_at) ? -1 : 1));
    // 지급과 다음 지급 사이가 18일 넘게 비는 곳에서 바꾼다
    const gap = paid.findIndex((p, i) => i > 3 && i < paid.length - 1 && diffDays(String(p.paid_at), String(paid[i + 1].paid_at)) >= 19);
    if (gap < 0) continue;
    const [a, b] = [paid[gap], paid[gap + 1]].map((p) => String(p.paid_at).slice(0, 10));
    const days = bizDays(c, addDays(a, 1), addDays(b, -16));
    if (!days.length) continue;
    const d = new Rng(w.seed, `${c.code}|${v.id}|${a}`).pick(days);
    const before = accountNo(c);
    base(v, '계좌번호', before, String(v.row.bank_account), d);
    for (const ch of v.chains) if (ch.pay && String(ch.pay.paid_at).slice(0, 10) < d) { ch.pay.payee_account = before; if (ch.bank) ch.bank.counterparty_account = before; }
    changed += 1;
  }
}

/** 수의계약 비중의 달별 목표(최근 달부터). 입찰하던 발주를 수의계약으로 바꿔 맞춘다 */
export function setPrivateShare(c: Ctx, targets: number[]): void {
  const { months } = c.w;
  const chains = c.vendors.flatMap((v) => v.chains).filter((x) => x.po);
  const amount = (x: Chain) => Number(x.po?.amount_krw);
  // 지표가 석 달을 묶어 보므로 오래된 달부터 차례로 맞춘다
  targets.map((target, i) => ({ target, at: months.length - 1 - i })).reverse().forEach(({ target, at: k }) => {
    const three = chains.filter((x) => months.slice(k - 2, k + 1).includes(monthOf(String(x.po?.po_date))));
    const total = three.reduce((s, x) => s + amount(x), 0);
    let gap = (total * target) / 100 - three.filter((x) => x.po?.contract_method === '수의계약').reduce((s, x) => s + amount(x), 0);
    for (const x of three.filter((y) => y.po?.contract_method === '경쟁입찰' && !y.used && !y.v.row.related_party && monthOf(String(y.po?.po_date)) === months[k]).sort((a, b) => amount(b) - amount(a))) {
      if (amount(x) > gap) continue;
      Object.assign(x.po as Rec, { contract_method: '수의계약', bid_count: 1 });
      gap -= amount(x);
    }
  });
}

/** 앞뒤 발주와 충분히 떨어진 날인지. 건설은 열흘 안의 발주를 나눠 낸 것으로 묶으므로 그보다 멀어야 한다 */
export const apart = (v: Vendor, d: string, except: Rec | null): boolean => v.chains.every((x) => !x.po || x.po === except || Math.abs(diffDays(String(x.po.po_date), d)) > 10);
