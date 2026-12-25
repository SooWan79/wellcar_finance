// 수주 → 출하와 매출 → 수금, 반품
import { addDays, addMonths, daysInMonth, monthEnd, monthOf, monthStart } from '../../time.ts';
import { journal } from './purchase.ts';
import { unitPrice } from './master.ts';
import { at, isWorkday, money, nearBiz, nextBiz, prevBiz } from './world.ts';
import type { Ctx, Customer, Rec, Sale } from './world.ts';

/** 업종별 달마다의 매출 높낮이(1월~12월) */
const SEASON: Record<string, number[]> = {
  MFG: [0.94, 0.93, 1.04, 1, 0.99, 1.02, 0.96, 0.95, 1.04, 1.05, 1.06, 1.02], CHEM: [0.95, 0.96, 1.03, 1.04, 1.03, 1.02, 0.97, 0.94, 1.02, 1.03, 1.02, 0.99], CONST: [0.88, 0.88, 0.99, 1.05, 1.06, 1.04, 0.98, 0.95, 1.04, 1.07, 1.06, 1.0], RETAIL: [1.05, 0.95, 0.97, 0.96, 1.01, 0.96, 0.98, 1, 1.04, 0.98, 1.02, 1.08],
  PHARMA: [1.03, 0.99, 1.02, 1, 0.98, 0.97, 0.97, 0.96, 1, 1.03, 1.02, 1.03], LOGIS: [0.95, 0.94, 1, 1, 1, 1, 0.98, 0.98, 1.04, 1.03, 1.05, 1.03], HOLD: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
};
const REASON = ['포장 파손', '주문 수량 착오', '품질 기준 미달', '납기 지연 취소', '규격 상이'];

/** 그달 매출 목표. 한 해 5%쯤 자란다 */
function revenueTarget(c: Ctx, m: string): number {
  const i = c.w.months.indexOf(m);
  const growth = 1 + 0.004 * ((i < 0 ? c.w.months.length : i) - 7);
  return c.e.monthly_revenue * growth * SEASON[c.e.industry][+m.slice(5, 7) - 1] * c.rng.range(0.975, 1.025);
}

export interface SellOptions { terms?: number; collect?: string | null; discount?: number }
/** 매출 한 건. collect를 주지 않으면 회수 조건에 맞춰 수금한다. null이면 받지 못한 채로 둔다 */
export function sell(c: Ctx, cu: Customer, date: string, krw: number, o: SellOptions = {}): Sale {
  const { w, rng } = c;
  const goods = c.items.filter((i) => i.spec.group === (c.e.industry === 'RETAIL' || c.code === 'US13' || c.code === 'DE21' ? '상품' : '제품'));
  const pool = goods.length ? goods : c.items.filter((i) => i.spec.group === '용역' && !i.spec.category);
  const item = pool[(cu.id.charCodeAt(4) + rng.int(0, 1)) % pool.length];
  const rate = w.fx.of(cu.currency, date);
  const discount = o.discount ?? rng.weighted([[0, 5], [2, 2], [3, 2], [5, 3], [7, 1.5], [10, 0.8]] as const);
  // 매출 단가는 원가의 1.3배쯤에서 시작한다
  let list = unitPrice(item.spec.cost * 1.32 * rng.range(0.99, 1.02), cu.currency, rate);
  let qty = Math.round(krw / rate / (list * (1 - discount / 100)));
  if (qty < 5) { qty = 1; list = unitPrice(krw / (1 - discount / 100), cu.currency, rate); }
  const price = money(list * (1 - discount / 100), cu.currency);
  const amount = money(qty * price, cu.currency);
  const value = Math.round(amount * rate);
  const soDate = nearBiz(c, addDays(date, -rng.int(2, 14)), cu.id, '', addDays(date, -1));
  const so = w.add('sales_orders', { entity_code: c.code, so_date: soDate, customer_id: cu.id, item_code: item.code, qty, list_price: list, unit_price: price, discount_pct: discount, amount, currency: cu.currency, amount_krw: value, salesperson_id: cu.seller.id, approver_id: discount >= 10 ? (cu.seller.id === c.role.salesHead[0].id ? c.role.exec[0].id : c.role.salesHead[0].id) : null, status: '출하완료' });
  const terms = o.terms ?? cu.terms;
  const due = addDays(date, terms);
  const ar = w.add('ar_invoices', { entity_code: c.code, so_no: so.so_no, customer_id: cu.id, ship_date: date, revenue_date: date, due_date: due, amount, currency: cu.currency, amount_krw: value, collected_krw: 0, collected_date: null, status: '미수', bl_no: ['US13', 'DE21', 'VN11', 'CN12'].includes(c.code) ? `BL${date.slice(2, 4)}${rng.int(100000, 999999)}` : null });
  const je = journal(c, { date, dr: '외상매출금', cr: '매출', amount: value, text: `${cu.row.customer_name} ${item.spec.name}`, by: c.role.ledger[0].id, ok: c.role.ledgerHead[0].id, ref: String(ar.ar_id) });
  const sale: Sale = { so, ar, receipt: null, je, used: false };
  c.sales.push(sale);
  if (o.collect !== null) collect(c, sale, o.collect ?? nearBiz(c, addDays(due, rng.weighted([[-3, 1], [0, 5], [2, 3], [6, 2], [12, 1]] as const)), cu.id, date));
  return sale;
}
export function collect(c: Ctx, s: Sale, date: string): void {
  if (date > c.until) return;
  Object.assign(s.ar, { collected_krw: s.ar.amount_krw, collected_date: date, status: '완납' });
  const cu = c.customers.find((x) => x.id === s.ar.customer_id);
  const b = c.bankAccounts[1] ?? c.bankAccounts[0];
  s.receipt = c.w.add('bank_transactions', { entity_code: c.code, txn_at: at(c.rng, date, 9, 17), bank_name: b.bank, account_no: b.no, direction: '입금', amount_krw: s.ar.amount_krw, counterparty_name: cu?.row.customer_name ?? null, counterparty_account: null, initiated_by: null, approved_by: null, memo: '매출 대금 입금', payment_id: null });
}
export function uncollect(c: Ctx, s: Sale): void {
  c.w.drop(s.receipt);
  s.receipt = null;
  Object.assign(s.ar, { collected_krw: 0, collected_date: null, status: '미수' });
}

/** 영업일에만 출하하고 월말로 갈수록 몰린다 */
function shipDay(c: Ctx, m: string): string {
  const n = daysInMonth(m);
  for (;;) {
    const d = `${m}-${String(c.rng.weighted([[c.rng.int(1, n), 3], [c.rng.int(n - 9, n), 2]] as const)).padStart(2, '0')}`;
    if (isWorkday(c, d)) return d;
  }
}

/** 특수관계자 매출 비중. 로지스는 그룹 물량이 해가 갈수록 늘어난다 */
const relatedShare = (c: Ctx, i: number): number => (c.code === 'KR60' ? [22, 22, 23, 23, 24, 25, 26, 28, 30, 32, 34, 37, 39, 40, 40][i] : c.profile.related) / 100;

export function makeSales(c: Ctx): void {
  const { w, rng, e } = c;
  const months = [...w.months, monthOf(w.today)];
  const regular = c.customers.filter((x) => !x.reserved);
  const related = regular.filter((x) => x.related);
  const others = regular.filter((x) => !x.related);
  months.forEach((m, i) => {
    const target = revenueTarget(c, m);
    const n = Math.max(6, Math.round(15 * e.volume));
    const share = relatedShare(c, i);
    const nRelated = Math.max(1, Math.round(n * Math.min(0.4, share)));
    const draw = (count: number, pool: Customer[], total: number) => {
      const xs = Array.from({ length: count }, (_, k) => ({ cu: k < pool.length && count >= pool.length ? pool[k] : rng.weighted(pool.map((p) => [p, p.weight] as const)), f: rng.factor(0.45) }));
      for (const x of xs) x.f *= x.cu.weight;
      const sum = xs.reduce((s, x) => s + x.f, 0);
      for (const x of xs) {
        const d = shipDay(c, m);
        if (d <= c.until) sell(c, x.cu, d, (total * x.f) / sum);
      }
    };
    draw(nRelated, related, target * share);
    draw(n - nRelated, others, target * (1 - share));
  });
  // 아직 출하하지 않은 최근 주문
  for (const cu of rng.shuffle(others).slice(0, 3)) {
    const s = sell(c, cu, c.until, (e.monthly_revenue / 40) * rng.factor(0.3), { collect: null });
    c.w.drop(s.ar); c.w.drop(s.je);
    c.sales.pop();
    s.so.status = '접수';
    s.so.so_date = nearBiz(c, addDays(c.until, -rng.int(0, 5)), cu.id, '', c.until);
  }
}

export const quarterEndGap = (d: string): number => {
  // 그 날짜가 든 분기의 말일까지 남은 날
  const m = +d.slice(5, 7);
  const q = `${d.slice(0, 4)}-${String(Math.ceil(m / 3) * 3).padStart(2, '0')}`;
  return Math.round((Date.UTC(+q.slice(0, 4), +q.slice(5, 7), 0) - Date.UTC(+d.slice(0, 4), m - 1, +d.slice(8, 10))) / 86_400_000);
};
export function giveBack(c: Ctx, s: Sale, date: string, krw: number, reason = c.rng.pick(REASON)): Rec {
  s.used = true;
  return c.w.add('sales_returns', { entity_code: c.code, ar_id: s.ar.ar_id, customer_id: s.ar.customer_id, return_date: date, amount_krw: Math.round(krw), reason });
}
/** 평소 반품. 분기 말 매출은 건드리지 않는다. 매출의 0.6% 안팎 */
export function makeReturns(c: Ctx): void {
  if (c.e.industry === 'HOLD' || c.e.industry === 'CONST') return;
  for (const s of c.sales) {
    if (s.used || quarterEndGap(String(s.ar.revenue_date)) < 8 || !c.rng.chance(0.06)) continue;
    const d = nearBiz(c, addDays(String(s.ar.revenue_date), c.rng.int(5, 38)), String(s.ar.customer_id));
    if (d <= c.until) giveBack(c, s, d, Number(s.ar.amount_krw) * c.rng.range(0.03, 0.17));
  }
}

/** 고객별 받지 못한 금액이 가장 컸을 때보다 넉넉하게 여신 한도를 정한다 */
export function setCreditLimits(c: Ctx): void {
  for (const cu of c.customers) {
    if (Number(cu.row.credit_limit_krw) > 0) continue;
    const ev: [string, number][] = [];
    for (const s of c.sales) {
      if (s.ar.customer_id !== cu.id) continue;
      ev.push([String(s.ar.revenue_date), Number(s.ar.amount_krw)]);
      if (s.ar.collected_date) ev.push([`${s.ar.collected_date}~`, -Number(s.ar.collected_krw)]);
    }
    ev.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    let sum = 0; let peak = 0;
    for (const [, v] of ev) { sum += v; peak = Math.max(peak, sum); }
    cu.row.credit_limit_krw = Math.ceil(Math.max(peak * 1.22, c.e.monthly_revenue * 0.02) / 10_000_000) * 10_000_000;
  }
}

/** 월말에 받지 못한 채권 ÷ 최근 석 달 매출 × 90이 목표 일수가 되게 수금일을 당기거나 미룬다. onlyAbove를 주면 그 일수를 넘은 달만 줄인다 */
export function tuneCollectionDays(c: Ctx, month: string, target: number, onlyAbove = 0): void {
  const end = monthEnd(month);
  const from = monthStart(addMonths(month, -2));
  const open = (s: Sale) => String(s.ar.revenue_date) <= end && !(s.ar.collected_date && String(s.ar.collected_date) <= end);
  const revenue = c.sales.filter((s) => String(s.ar.revenue_date) >= from && String(s.ar.revenue_date) <= end).reduce((a, s) => a + Number(s.ar.amount_krw), 0);
  const waiting = c.sales.filter(open).reduce((a, s) => a + Number(s.ar.amount_krw), 0);
  if ((90 * waiting) / revenue <= onlyAbove) return;
  let gap = (target / 90) * revenue - waiting;
  const byDue = c.sales.filter((s) => !s.used && String(s.ar.revenue_date) <= end).sort((a, b) => (String(a.ar.due_date) < String(b.ar.due_date) ? 1 : -1));
  if (gap > 0) {
    // 월말 직전에 받은 건을 다음 달 초로 미룬다
    for (const s of byDue) {
      const v = Number(s.ar.amount_krw);
      if (open(s) || v > gap * 1.15) continue;
      if (String(s.ar.collected_date) < addDays(end, -40)) continue;
      uncollect(c, s);
      collect(c, s, nextBiz(c, addDays(end, c.rng.int(2, 12))));
      gap -= v;
    }
  } else {
    for (const s of byDue.reverse()) {
      const v = Number(s.ar.amount_krw);
      if (!open(s) || v > -gap * 1.15) continue;
      const d = prevBiz(c, addDays(end, -c.rng.int(0, 6)));
      if (d <= String(s.ar.revenue_date)) continue;
      uncollect(c, s);
      collect(c, s, d);
      gap += v;
    }
  }
}
