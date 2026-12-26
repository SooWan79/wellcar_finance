// 이상거래를 한 가지씩 심는 도구. 이야기(stories.ts)와 지난 추이(history.ts)가 함께 쓴다.
// 심을 때는 이미 있는 정상 거래를 골라 한 군데만 바꾼다. 그래야 앞뒤 흐름이 그대로 이어진다.
import { josa, won } from '../../format.ts';
import { addDays, diffDays, monthEnd, monthOf } from '../../time.ts';
import type { AccountName } from './accounts.ts';
import { AC } from './accounts.ts';
import { pickMerchant, swipe } from './cards.ts';
import type { Swipe } from './cards.ts';
import { uneven } from './ledger.ts';
import { HOSPITAL_RESTAURANTS, MEAL_MEMO, TRIP_CITIES, merchantsOf } from './names.ts';
import { apart, bankOut, direct, journal, pay, settle } from './purchase.ts';
import { setOvertime } from './people.ts';
import { sell } from './sales.ts';
import { adjust } from './stock.ts';
import { at, bizDays, digits, isWorkday, money, nextBiz, plusMinutes, roundTo } from './world.ts';
import type { Chain, Ctx, Rec, Sale, Staff, Vendor } from './world.ts';

/** 심는 자리. from~to는 지표가 말하는 발생일의 범위 */
export interface Slot { id: string; from: string; to: string; n: number }
/** 심은 건수를 돌려준다. 알맞은 거래가 모자라면 n보다 작다 */
export type Planter = (c: Ctx, s: Slot) => number;

const day = (v: unknown): string => String(v ?? '').slice(0, 10);
const inside = (s: Slot, v: unknown): boolean => { const d = day(v); return d >= s.from && d <= s.to; };
const nameOf = (c: Ctx, id: unknown): string => c.staff.find((s) => s.id === id)?.name ?? String(id);

const who = (c: Ctx, id: unknown): string => josa(nameOf(c, id), '이', '가');

/** 이야기에 따로 쓰지 않고 계좌를 바꾼 적도 없는 거래처. 계좌를 바꾼 곳에 지급을 보태면 '계좌 변경 직후 지급'에도 걸린다 */
function steady(c: Ctx): Vendor[] {
  const moved = new Set(c.w.list('vendor_changes', c.code).filter((x) => x.field === '계좌번호').map((x) => x.vendor_id));
  return c.vendors.filter((v) => !v.reserved && !moved.has(v.id));
}
/** 조건에 맞는 매입 묶음을 무작위로 고른다. 되도록 거래처가 겹치지 않게 한다. related면 특수관계자에서만 고른다 */
export function pickChains(c: Ctx, n: number, ok: (ch: Chain) => boolean, related = false): Chain[] {
  const all = c.rng.shuffle(steady(c).flatMap((v) => v.chains).filter((ch) => !ch.used && (ch.v.row.related_party === 1) === related && ch.po && ch.gr && ch.inv && ok(ch)));
  const seen = new Set<string>();
  const first = all.filter((ch) => !seen.has(ch.v.id) && seen.add(ch.v.id));
  const out = [...first, ...all.filter((ch) => !first.includes(ch))].slice(0, n);
  for (const ch of out) ch.used = true;
  return out;
}
const limit = (c: Ctx): number => c.e.approval_limit_krw;

/** 금액은 그대로 두고 단가만 factor배로 올린다(수량이 그만큼 줄어든다) */
function reprice(c: Ctx, ch: Chain, factor: number): void {
  const po = ch.po as Rec;
  const price = money(Number(po.unit_price) * factor, ch.v.currency);
  // 수량을 맞추다 전결 한도 바로 아래로 들어가지 않게 한도에서 먼 쪽으로 끊는다
  const fit = Number(po.amount_krw) >= limit(c) ? Math.ceil : Math.floor;
  const qty = fit((Number(po.qty) * Number(po.unit_price)) / price);
  Object.assign(po, { unit_price: price, qty });
  if (ch.gr) ch.gr.qty = qty;
  if (ch.inv) Object.assign(ch.inv, { unit_price: price, qty });
  settle(c, ch);
}

// ───────────── 구매와 지급 ─────────────
export const duplicatePayment: Planter = (c, s) => pickChains(c, s.n, (ch) => !!ch.pay && day(ch.pay.paid_at) >= addDays(s.from, -16) && addDays(day(ch.pay.paid_at), 21) <= s.to && addDays(day(ch.pay.paid_at), 5) >= s.from).map((ch) => {
  const first = ch.pay as Rec;
  const date = nextBiz(c, addDays(day(first.paid_at), c.rng.int(6, 15)));
  pay(c, ch, date);
  c.w.plant(s.id, 'P2P-01', 'payments', ch.pay as Rec, `${ch.v.name} 송장 ${josa(String(ch.inv?.vendor_invoice_no), '을', '를')} ${day(first.paid_at)}에 이어 ${date}에 다시 지급`);
}).length;

export const noOrderInvoice: Planter = (c, s) => {
  const pool = steady(c).filter((v) => ['용역', 'IT', '광고', '설비', 'MRO'].includes(v.category));
  const days = bizDays(c, s.from, s.to);
  if (!pool.length || !days.length) return 0;
  for (let i = 0; i < s.n; i += 1) {
    const v = c.rng.pick(pool);
    const ch = direct(c, v, c.rng.pick(days), c.rng.int(6_200, 17_800) * 1000 + 300, c.rng.pick(['긴급 보수 용역', '행사 운영 대행', '추가 컨설팅 비용', '홍보물 추가 제작']));
    ch.used = true;
    c.w.plant(s.id, 'P2P-02', 'ap_invoices', ch.inv as Rec, `${josa(v.name, '이', '가')} 발주 없이 청구한 송장`);
  }
  return s.n;
};

export const nearLimitOrder: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.po?.po_date) && Number(ch.po?.amount_krw) > limit(c) * 0.3 && Number(ch.po?.amount_krw) < limit(c) * 3 && Number(ch.po?.unit_price) * c.w.fx.of(ch.v.currency, day(ch.po?.po_date)) < limit(c) * 0.004).map((ch) => {
  const po = ch.po as Rec;
  const qty = Math.round((limit(c) * c.rng.range(0.962, 0.988)) / (Number(po.unit_price) * c.w.fx.of(ch.v.currency, day(po.po_date))));
  for (const r of [po, ch.gr, ch.inv]) if (r) r.qty = qty;
  po.approver_id = c.role.buyHead[0].id;
  settle(c, ch);
  c.w.plant(s.id, 'P2P-04', 'purchase_orders', po, `${ch.v.name} 발주가 전결 한도 바로 아래 금액`);
}).length;

export const mismatch: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.inv?.posting_date) && Number(ch.po?.qty) >= 12 && Number(ch.inv?.amount_krw) >= 3_000_000).map((ch, i) => {
  const inv = ch.inv as Rec;
  if (i % 2 === 0) inv.qty = Math.ceil(Number(inv.qty) * c.rng.range(1.07, 1.19));
  else inv.unit_price = money(Number(inv.unit_price) * c.rng.range(1.055, 1.12), ch.v.currency) + (ch.v.currency === 'KRW' ? 1 : 0);
  settle(c, ch);
  c.w.plant(s.id, 'P2P-05', 'ap_invoices', inv, i % 2 === 0 ? `${josa(ch.v.name, '이', '가')} 받은 수량보다 많이 청구` : `${josa(ch.v.name, '이', '가')} 발주 단가보다 비싸게 청구`);
}).length;

export const selfApprovedPayment: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.pay?.paid_at) && Number(ch.pay?.amount_krw) >= 2_000_000).map((ch) => {
  const p = ch.pay as Rec;
  p.approved_by = p.created_by;
  c.w.plant(s.id, 'P2P-06', 'payments', p, `${who(c, p.created_by)} 작성하고 직접 승인한 ${ch.v.name} 지급`);
}).length;

export const priceJump: Planter = (c, s) => {
  const ready = (ch: Chain): boolean => {
    const d = day(ch.po?.po_date);
    const same = ch.v.chains.filter((x) => x.po?.item_code === ch.po?.item_code);
    // 앞선 여섯 달에 같은 품목을 세 번은 사 봤어야 평균이 뜻이 있다
    return inside(s, d) && !ch.po?.contract_no && Number(ch.po?.amount_krw) >= 6_000_000 && Number(ch.po?.qty) >= 40 && !same.some((x) => x.used) && same.filter((x) => day(x.po?.po_date) < d && diffDays(day(x.po?.po_date), d) <= 170).length >= 3;
  };
  let made = 0;
  // 같은 품목을 두 번 올리면 앞의 것이 평균을 올려 놓으므로 한 건씩 고른다
  for (; made < s.n; made += 1) {
    const [ch] = pickChains(c, 1, ready);
    if (!ch) break;
    const f = c.rng.range(1.34, 1.47);
    reprice(c, ch, f);
    c.w.plant(s.id, 'P2P-11', 'purchase_orders', ch.po as Rec, `${ch.v.name}의 단가가 지난 여섯 달 평균보다 약 ${Math.round((f - 1) * 100)}% 오른 발주`);
  }
  return made;
};

export const payBeforeReceipt: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.pay?.paid_at) && !ch.v.row.subcontract && Number(ch.pay?.amount_krw) >= 11_000_000 && addDays(day(ch.pay?.paid_at), 14) <= c.until).map((ch) => {
  const gr = ch.gr as Rec;
  gr.gr_date = nextBiz(c, addDays(day(ch.pay?.paid_at), c.rng.int(3, 8)));
  c.w.plant(s.id, 'P2P-12', 'payments', ch.pay as Rec, `${ch.v.name} 물건을 받기(${gr.gr_date}) 전에 나간 지급`);
}).length;

export const lateOrder: Planter = (c, s) => {
  const moved = (ch: Chain): string => nextBiz(c, addDays(day(ch.inv?.invoice_date) > day(ch.gr?.gr_date) ? day(ch.inv?.invoice_date) : day(ch.gr?.gr_date), 3));
  return pickChains(c, s.n, (ch) => !ch.po?.contract_no && Number(ch.po?.amount_krw) >= 1_500_000 && Math.abs(Number(ch.po?.amount_krw) / limit(c) - 0.97) > 0.08 && inside(s, moved(ch)) && moved(ch) <= c.until && apart(ch.v, moved(ch), ch.po)).map((ch) => {
    const po = ch.po as Rec;
    const d = moved(ch);
    Object.assign(po, { po_date: d, approved_at: at(c.rng, d, 13, 18) });
    settle(c, ch);
    c.w.plant(s.id, 'P2P-13', 'purchase_orders', po, `${ch.v.name} 물건을 ${ch.gr?.gr_date}에 받고 ${d}에 끊은 발주서`);
  }).length;
};

export const singleBid: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.po?.po_date) && ch.po?.contract_method === '경쟁입찰' && Number(ch.po?.amount_krw) >= 52_000_000).map((ch) => {
  (ch.po as Rec).bid_count = 1;
  c.w.plant(s.id, 'P2P-14', 'purchase_orders', ch.po as Rec, `${ch.v.name} 한 곳만 참여한 경쟁입찰`);
}).length;

export const overContractPrice: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.po?.po_date) && !!ch.po?.contract_no && Number(ch.po?.qty) >= 100).map((ch) => {
  const f = c.rng.range(1.05, 1.1);
  reprice(c, ch, f);
  c.w.plant(s.id, 'CTR-04', 'purchase_orders', ch.po as Rec, `${ch.v.name} 계약 단가보다 약 ${Math.round((f - 1) * 100)}% 비싼 발주`);
}).length;

export const relatedDeal: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.po?.po_date) && Number(ch.po?.amount_krw) >= 51_000_000, true).map((ch) => {
  Object.assign(ch.po as Rec, { contract_method: '수의계약', bid_count: 1 });
  c.w.plant(s.id, 'CMP-03', 'purchase_orders', ch.po as Rec, `특수관계자인 ${josa(ch.v.name, '과', '와')} 경쟁 없이 맺은 발주`);
}).length;

export const cashPayment: Planter = (c, s) => {
  const pick = (n: number, from: number, to: number) => pickChains(c, n, (ch) => inside(s, ch.pay?.paid_at) && Number(ch.pay?.amount_krw) >= from && Number(ch.pay?.amount_krw) < to);
  // 작은 지급에서 먼저 고르고, 모자라면 조금 큰 지급까지 본다
  const chains = pick(s.n, 6_000_000, 60_000_000);
  chains.push(...pick(s.n - chains.length, 60_000_000, 300_000_000));
  for (const ch of chains) {
    const p = ch.pay as Rec;
    Object.assign(p, { method: '현금', payee_bank: null, payee_account: null, memo: '현금 지급' });
    c.w.drop(ch.bank);
    ch.bank = null;
    if (ch.payJe) ch.payJe.account_credit = '1010';
    c.w.plant(s.id, 'SUB-03', 'payments', p, `${ch.v.name}에 현금으로 내준 지급`);
  }
  return chains.length;
};

// ───────────── 자금 ─────────────
export const soloTransfer: Planter = (c, s) => pickChains(c, s.n, (ch) => inside(s, ch.bank?.txn_at) && Number(ch.bank?.amount_krw) >= 12_000_000).map((ch) => {
  const b = ch.bank as Rec;
  b.approved_by = b.initiated_by;
  c.w.plant(s.id, 'TRY-03', 'bank_transactions', b, `${who(c, b.initiated_by)} 등록하고 직접 승인한 이체`);
}).length;

export const unknownAccount: Planter = (c, s) => {
  const days = bizDays(c, s.from, s.to);
  for (let i = 0; i < s.n; i += 1) {
    const who = c.country === 'KR' ? '한결유통대행' : 'CV Lestari Mandiri Jasa';
    const b = bankOut(c, { at: at(c.rng, c.rng.pick(days), 11, 16), amount: c.rng.int(21_000, 38_000) * 1000 + 500, name: who, account: digits(c.rng, 14), memo: '운송비 정산' });
    c.w.plant(s.id, 'TRY-01', 'bank_transactions', b, `등록되지 않은 계좌(${who})로 나간 출금`);
  }
  return s.n;
};

// ───────────── 매출 ─────────────
export function pickSales(c: Ctx, n: number, ok: (s: Sale) => boolean): Sale[] {
  const out = c.rng.shuffle(c.sales.filter((s) => !s.used && ok(s))).slice(0, n);
  for (const s of out) s.used = true;
  return out;
}
export const freeDiscount: Planter = (c, s) => pickSales(c, s.n, (x) => inside(s, x.so.so_date)).map(({ so }, i) => {
  const d = c.rng.int(16, 27);
  Object.assign(so, { discount_pct: d, list_price: money(Number(so.unit_price) / (1 - d / 100), String(so.currency)), approver_id: i % 2 ? so.salesperson_id : null });
  c.w.plant(s.id, 'O2C-04', 'sales_orders', so, `${who(c, so.salesperson_id)} 승인 없이 ${d}% 할인한 수주`);
}).length;

export const earlyRevenue: Planter = (c, s) => {
  const back = (x: Sale): string => monthEnd(addDays(`${monthOf(day(x.ar.ship_date))}-01`, -1));
  // 월초 출하가 모자라면 새로 만든다. 매출일은 앞달 말일로 당겨지므로 그 날이 범위 안이어야 한다
  const early = (x: Sale): boolean => +day(x.ar.ship_date).slice(8) <= 9 && inside(s, back(x)) && Number(x.ar.amount_krw) >= 2_000_000;
  const firsts = bizDays(c, s.from, s.to).filter((d) => +d.slice(8) <= 9 && monthEnd(addDays(`${monthOf(d)}-01`, -1)) >= s.from);
  const short = firsts.length ? s.n - c.sales.filter((x) => !x.used && early(x)).length : 0;
  for (let i = 0; i < short; i += 1) sell(c, c.rng.pick(c.customers.filter((x) => !x.reserved && !x.related)), c.rng.pick(firsts), c.e.monthly_revenue * 0.03 * c.rng.range(0.8, 1.2));
  return pickSales(c, s.n, early).map((x) => {
    const d = back(x);
    x.ar.revenue_date = d;
    x.je.posting_date = d;
    if (day(x.so.so_date) > addDays(d, -2)) x.so.so_date = c.w.cal.prev(c.country, addDays(d, -c.rng.int(2, 6)));
    c.w.plant(s.id, 'O2C-05', 'ar_invoices', x.ar, `${x.ar.ship_date}에 실은 물건을 ${d} 매출로 잡은 건`);
  }).length;
};

// ───────────── 전표 ─────────────
export interface ManualEntry { posting: string; entry: string; dr: AccountName; cr: AccountName; amount: number; text: string; by?: Staff; self?: boolean; cleared?: string | null }
export function manualEntry(c: Ctx, o: ManualEntry): Rec {
  const by = o.by ?? c.role.ledger[0];
  return journal(c, { date: o.posting, entry: o.entry, dr: o.dr, cr: o.cr, amount: o.amount, text: o.text, source: '수기', by: by.id, ok: o.self ? by.id : c.role.ledgerHead[0].id, cleared: o.cleared });
}
const PAIRS: [AccountName, AccountName, string][] = [['지급수수료', '미지급비용', '용역비 정산'], ['광고선전비', '미지급금', '광고비 정산'], ['임차료', '미지급비용', '임차료 정산'], ['보험료', '선급비용', '보험료 기간 배분']];
/** 그 법인이 평소에 쓰는 계정 짝에서 고른다. 심은 건이 계정 조합 때문에 눈에 띄지 않게 한다 */
function usualPair(c: Ctx): (typeof PAIRS)[number] {
  const used = new Set(c.w.list('journal_entries', c.code).filter((r) => r.source === '수기').map((r) => `${r.account_debit}|${r.account_credit}`));
  const own = PAIRS.filter(([dr, cr]) => used.has(`${AC[dr]}|${AC[cr]}`));
  return c.rng.pick(own.length ? own : PAIRS);
}
const bigAmount = (c: Ctx): number => uneven(c, c.rng.range(12, 46) * 1_000_000);

export const offHoursEntry: Planter = (c, s) => {
  for (let i = 0; i < s.n; i += 1) {
    const biz = bizDays(c, s.from, s.to);
    const off: string[] = [];
    for (let d = s.from; d <= s.to; d = addDays(d, 1)) if (!isWorkday(c, d)) off.push(d);
    const weekend = off.length > 0 && i % 2 === 0;
    const d = c.rng.pick(weekend ? off : biz);
    const [dr, cr, text] = usualPair(c);
    const je = manualEntry(c, { posting: d, entry: weekend ? at(c.rng, d, 11, 18) : `${d} 23:${c.rng.int(10, 48)}:${c.rng.int(10, 59)}`, dr, cr, amount: bigAmount(c), text });
    c.w.plant(s.id, 'R2R-01', 'journal_entries', je, weekend ? `휴일(${d})에 입력한 수기 전표` : `${String(je.entry_at).slice(0, 16)}에 입력한 수기 전표`);
  }
  return s.n;
};
export const roundEntry: Planter = (c, s) => {
  for (let i = 0; i < s.n; i += 1) {
    const d = c.rng.pick(bizDays(c, s.from, s.to));
    const [dr, cr, text] = usualPair(c);
    c.w.plant(s.id, 'R2R-03', 'journal_entries', manualEntry(c, { posting: d, entry: at(c.rng, d, 10, 18), dr, cr, amount: c.rng.int(5, 12) * 10_000_000, text }), '끝자리가 반듯한 고액 수기 전표');
  }
  return s.n;
};
export const selfApprovedEntry: Planter = (c, s) => {
  for (let i = 0; i < s.n; i += 1) {
    const d = c.rng.pick(bizDays(c, s.from, s.to));
    const [dr, cr, text] = usualPair(c);
    c.w.plant(s.id, 'R2R-04', 'journal_entries', manualEntry(c, { posting: d, entry: at(c.rng, d, 10, 18), dr, cr, amount: uneven(c, c.rng.range(2, 9) * 1_000_000), text, self: true }), '작성자가 직접 승인한 수기 전표');
  }
  return s.n;
};
export const vagueEntry: Planter = (c, s) => {
  for (let i = 0; i < s.n; i += 1) {
    const d = c.rng.pick(bizDays(c, s.from, s.to));
    const [dr, cr] = usualPair(c);
    const text = c.rng.pick(['임시 처리', '차이 조정분', '추후 정리 예정']);
    c.w.plant(s.id, 'R2R-05', 'journal_entries', manualEntry(c, { posting: d, entry: at(c.rng, d, 10, 18), dr, cr, amount: uneven(c, c.rng.range(6, 30) * 1_000_000), text }), `적요가 "${text}"인 수기 전표`);
  }
  return s.n;
};

// ───────────── 재고·급여 ─────────────
export const bigAdjustment: Planter = (c, s) => {
  const items = c.items.filter((i) => ['원자재', '부품', '제품', '상품'].includes(i.spec.group) && i.spec.cost < 1_000_000 && !i.spec.name.startsWith('단종'));
  if (!c.profile.inventoryDays || !items.length) return 0;
  const days = c.rng.shuffle(bizDays(c, s.from, s.to));
  for (let i = 0; i < s.n; i += 1) {
    const it = c.rng.pick(items);
    const krw = -c.rng.int(33_000, 78_000) * 1000;
    const reason = i % 2 ? '실사차이' : '폐기';
    c.w.plant(s.id, 'INV-02', 'inventory_adjustments', adjust(c, it, days[i % days.length], krw, reason), `${it.spec.name} 고액 재고를 ${reason}로 줄인 조정`);
  }
  return s.n;
};
export const longOvertime: Planter = (c, s) => {
  const shift = new Set(c.staff.filter((x) => ['생산', '시공', '운송 운영', '품질', '매장 운영'].includes(x.job)).map((x) => x.id));
  const rows = c.rng.shuffle(c.w.list('payroll', c.code).filter((p) => inside(s, p.pay_date) && shift.has(String(p.emp_id)) && Number(p.overtime_hours) <= 50));
  const picked = rows.slice(0, s.n);
  for (const p of picked) { setOvertime(p, c.rng.int(109, 142) / 2); c.w.plant(s.id, 'HRM-03', 'payroll', p, `${nameOf(c, p.emp_id)}의 ${p.month} 연장근로 ${p.overtime_hours}시간`); }
  return picked.length;
};

// ───────────── 법인카드 ─────────────
/** 심을 카드를 고르는 대상. 월 한도를 이미 정한 카드(S26)에 더 쓰면 그 건의 순서가 바뀌므로 뺀다 */
export const activeHolders = (c: Ctx): Staff[] => c.staff.filter((s) => s.card && !Number(s.card.monthly_limit_krw) && !s.resign && s.row.status === '재직' && String(s.card.issued_date) < c.w.start);
/** 휴가도 출장도 다른 결제도 없는 날. 앞뒤 하루도 비어 있어야 도시가 겹쳐 보이지 않는다 */
export function quietDay(c: Ctx, s: Staff, from: string, to: string, o: { off?: boolean; alone?: boolean } = {}): string | null {
  const ok: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (isWorkday(c, d) === (o.off ?? false) || s.busy.has(d) || c.spent.has(`${s.id}|${d}`)) continue;
    if (o.alone && (c.spent.has(`${s.id}|${addDays(d, 1)}`) || c.spent.has(`${s.id}|${addDays(d, -1)}`) || s.busy.has(addDays(d, 1)) || s.busy.has(addDays(d, -1)))) continue;
    ok.push(d);
  }
  return ok.length ? c.rng.pick(ok) : null;
}
/** 조용한 날을 가진 사람을 찾아 한 건씩 심는다 */
function eachSwipe(c: Ctx, s: Slot, indicator: string, make: (d: string, who: Staff) => { swipe: Swipe; label: string }, o: { off?: boolean; alone?: boolean; staff?: Staff[] } = {}): number {
  const pool = o.staff ?? activeHolders(c);
  let n = 0;
  for (let guard = 0; n < s.n && guard < s.n * 60; guard += 1) {
    const who = c.rng.pick(pool);
    const d = quietDay(c, who, s.from, s.to, o);
    if (!d) continue;
    const x = make(d, who);
    c.w.plant(s.id, indicator, 'card_transactions', swipe(c, who, x.swipe), `${who.name}${x.label}`);
    n += 1;
  }
  return n;
}
const krw100 = (c: Ctx, a: number, b: number): number => roundTo(c.rng.range(a, b), 100);

export const holidaySwipe: Planter = (c, s) => eachSwipe(c, s, 'CRD-01', (d) => {
  const category = c.rng.pick(['일반음식점', '마트', '백화점'] as const);
  return { swipe: { category, at: at(c.rng, d, 11, 20), amount: krw100(c, 64_000, 210_000), purpose: '복리후생비', memo: category === '일반음식점' ? '휴일 근무 식사' : '휴일 행사 준비물' }, label: `의 휴일(${d}) ${category} 사용` };
}, { off: true });
export const nightSwipe: Planter = (c, s) => eachSwipe(c, s, 'CRD-02', (d) => ({ swipe: { category: '일반음식점', at: `${d} 23:${c.rng.int(10, 52)}:${c.rng.int(10, 59)}`, amount: krw100(c, 72_000, 190_000), purpose: '복리후생비' }, label: '의 심야 음식점 사용' }));
export const barSwipe: Planter = (c, s) => eachSwipe(c, s, 'CRD-03', (d) => { const category = c.rng.pick(['유흥주점', '노래연습장'] as const); return { swipe: { category, at: at(c.rng, d, 20, 22), amount: krw100(c, 130_000, 420_000), purpose: '회의비', attendees: c.rng.int(3, 6), memo: '부서 회의 뒤 자리' }, label: `의 ${category} 사용` }; });
export const golfSwipe: Planter = (c, s) => eachSwipe(c, s, 'CRD-03', (d) => ({ swipe: { category: '골프장', at: at(c.rng, d, 9, 14), amount: krw100(c, 210_000, 480_000), purpose: '회의비', attendees: 4, memo: '고객 초청 행사' }, label: '의 골프장 사용' }));
export const splitSwipe: Planter = (c, s) => {
  let n = 0;
  for (let guard = 0; n < s.n && guard < s.n * 60; guard += 1) {
    const who = c.rng.pick(activeHolders(c));
    const d = quietDay(c, who, s.from, s.to);
    if (!d) continue;
    splitBill(c, s.id, who, d, c.rng.pick(merchantsOf(c.country, '일반음식점')), [krw100(c, 158_000, 196_000), krw100(c, 158_000, 196_000)]);
    n += 1;
  }
  return n;
};
export function splitBill(c: Ctx, id: string, who: Staff, d: string, merchant: string, amounts: number[]): Rec[] {
  const t = at(c.rng, d, 19, 21);
  const rows = amounts.map((amount, i) => swipe(c, who, { category: '일반음식점', merchant, at: plusMinutes(t, i * c.rng.int(4, 9)), amount, purpose: '회의비', attendees: 5, memo: '부서 회의 식사' }));
  c.w.plant(id, 'CRD-04', 'card_transactions', rows[0], `${josa(who.name, '이', '가')} ${merchant}에서 몇 분 간격으로 나눈 결제`);
  return rows;
}
export const abroadSwipe: Planter = (c, s) => eachSwipe(c, s, 'CRD-07', (d) => {
  const country = 'JP';
  const [category, memo] = c.rng.pick([['일반음식점', '현지 식사'], ['택시와 대중교통', '현지 이동'], ['카페', '현지 다과']] as const);
  return { swipe: { category, at: at(c.rng, d, 11, 19), amount: krw100(c, 21_000, 88_000), purpose: '여비교통비', country, city: c.rng.pick(TRIP_CITIES[country]), memo }, label: '의 출장 기록 없는 해외 사용' };
}, { alone: true });
export const costlyMeal: Planter = (c, s) => eachSwipe(c, s, 'CRD-09', (d, who) => {
  const people = c.rng.int(3, 5);
  const per = c.rng.int(58, 96) * 1000;
  return { swipe: { category: '일반음식점', merchant: c.code === 'KR50' ? pickMerchant(c, who, d, HOSPITAL_RESTAURANTS) : undefined, at: at(c.rng, d, 18, 21), amount: people * per, purpose: '접대비', attendees: people, memo: c.code === 'KR50' ? '제품 설명회 뒤 식사' : c.rng.pick(MEAL_MEMO.저녁.접대비) }, label: `의 1인당 ${won(per)} 접대` };
}, { staff: activeHolders(c).filter((x) => /영업/.test(x.job)) });
export const giftCard: Planter = (c, s) => eachSwipe(c, s, 'CRD-10', (d) => ({ swipe: { category: '상품권', at: at(c.rng, d, 10, 17), amount: c.rng.int(3, 10) * 100_000, purpose: '복리후생비', memo: '명절과 행사 준비' }, label: '의 상품권 구매' }), { staff: activeHolders(c).filter((x) => /영업|총무/.test(x.job)) });
/** 정산하지 않은 채 두거나 영수증이 없는 건. 날짜 범위는 사용일 기준이 아니라 기준 일수가 지난 날이다 */
export const unsettled: Planter = (c, s) => {
  const rows = c.rng.shuffle(c.w.list('card_transactions', c.code).filter((t) => inside({ ...s, from: addDays(s.from, -31), to: addDays(s.to, -31) }, t.used_at) && Number(t.amount_krw) >= 55_000 && t.approval_status === '승인' && t.purpose !== '접대비' && t.settlement_status === '정산완료' && !c.w.truth.some((x) => x.type === 'card_transactions' && x.entity === c.code && x.id() === t.txn_id))).slice(0, s.n);
  rows.forEach((t, i) => {
    if (i % 2) t.receipt_attached = 0; else Object.assign(t, { purpose: null, memo: null, settlement_status: '미정산', settled_date: null });
    c.w.plant(s.id, 'CRD-08', 'card_transactions', t, `${nameOf(c, t.emp_id)}의 ${t.merchant_name} ${i % 2 ? '영수증이 없는 건' : '오래 정산하지 않은 건'}`);
  });
  return rows.length;
};
