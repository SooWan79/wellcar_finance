// scenarios.ts의 이야기 S01~S38을 자료로 옮긴다. 비율형 지표의 흐름은 ledger.ts·stock.ts·sales.ts의 달별 목표에 들어 있다.
import { josa } from '../../format.ts';
import { addDays, addMonths, diffDays, monthEnd, monthOf, monthStart, weekday } from '../../time.ts';
import { addAsset } from './ledger.ts';
import { addContract, addCustomer, addItem, addVendor, lastPayMonth, priceContracts } from './master.ts';
import type { Cast } from './master.ts';
import { PLACE } from './names.ts';
import { addAccount, addLeave, addLog, basePay, grant, outsideIp, payRow } from './people.ts';
import {
  activeHolders, barSwipe, bigAdjustment, cashPayment, costlyMeal, duplicatePayment, earlyRevenue, freeDiscount, giftCard, golfSwipe, holidaySwipe, lateOrder, longOvertime, manualEntry, mismatch, noOrderInvoice, offHoursEntry, overContractPrice, payBeforeReceipt, pickChains, pickSales, priceJump, quietDay, relatedDeal,
  roundEntry, selfApprovedPayment, singleBid, soloTransfer, splitBill, splitSwipe, unknownAccount, unsettled,
} from './plant.ts';
import type { Planter } from './plant.ts';
import { swipe } from './cards.ts';
import { apart, buy, flow, pay, settle, unpay } from './purchase.ts';
import { giveBack, quarterEndGap, sell, uncollect } from './sales.ts';
import { addIncident, mainWarehouse } from './stock.ts';
import { at, bizDays, digits, isWorkday, nextBiz, prevBiz, roundTo } from './world.ts';
import type { Ctx, Rec, Staff, Vendor, World } from './world.ts';

const day = (v: unknown): string => String(v ?? '').slice(0, 10);

export interface Stage { w: World; ctx: (code: string) => Ctx; cast: Record<string, Cast> }

/** 이야기에 맞는 거래가 모자라 정해진 건수를 심지 못했을 때 */
export class PlantError extends Error {}
const fail = (what: string): never => { throw new PlantError(`데모 자료를 심지 못했습니다: ${what}`); };
/** 개수가 모자라면 바로 알린다. 이야기는 정해진 건수를 꼭 지켜야 한다 */
function must(c: Ctx, id: string, indicator: string, f: Planter, n: number, when: 'recent' | 'window', to = c.until): void {
  const got = f(c, { id, n, from: addDays(c.w.today, when === 'recent' ? -28 : -87), to });
  if (got !== n) fail(`${id} ${c.code} ${indicator} ${got}/${n}`);
}

// ───────────── 평소 자료를 만들기 전에 정해 둘 것 ─────────────
/** 카드를 꼭 가져야 하는 사람과 미리 잡아 둘 휴가. 휴가와 출장, 카드 사용을 만들기 전에 부른다 */
export function prepareStories(c: Ctx, cast: Cast): Staff[] {
  const { w } = c;
  const need: Staff[] = [];
  const usable = (job: string) => c.staff.filter((s) => s.job === job && !s.resign && s.row.status === '재직' && String(s.row.hire_date) < w.start && !s.expat);
  if (c.code === 'KR40') {
    const lead = c.role.salesHead[0];
    // 근무일이 나흘 넘게 든 가장 가까운 주를 통째로 쉰다
    for (let i = 1; ; i += 1) {
      const end = addDays(w.today, -i);
      if (weekday(end) !== 5) continue;
      const start = addDays(end, -4);
      if (bizDays(c, start, end).length < 4) continue;
      cast.leave = lead;
      addLeave(c, lead, '연차', start, end);
      break;
    }
    need.push(lead);
  }
  if (c.code === 'KR10') { cast.S30 = usable('연구원')[0] ?? fail('S30 연구원'); need.push(cast.S30, cast.S26); }
  if (c.code === 'VN11') { cast.S30 = usable('연구원')[0] ?? usable('품질')[0] ?? usable('생산')[0]; need.push(cast.S30); }
  if (c.code === 'KR50' || c.code === 'KR60') need.push(...usable(c.code === 'KR50' ? '영업' : '운송 운영').slice(0, 3));
  return need;
}

// ───────────── 구매와 지급 이야기 ─────────────
function s01(c: Ctx): void {
  const { w } = c;
  const thief = c.role.buyer[0];
  const v = addVendor(c, { category: '부품', center: 318e6, spread: 0.1, cadence: 27, reserved: true, buyer: c.role.buyer[1], terms: 30, itemCount: 1 });
  // 지급은 3~5일 전 평일 밤이고 계좌는 그 이틀 전에 바꿨다. 둘 다 근무일이 되는 날까지 앞당긴다
  let paid = addDays(w.today, -3);
  while (!isWorkday(c, paid) || !isWorkday(c, addDays(paid, -2))) paid = addDays(paid, -1);
  const changed = addDays(paid, -2);
  const before = digits(c.rng, 13);
  const fresh = String(v.row.bank_account);
  w.add('vendor_changes', { entity_code: c.code, vendor_id: v.id, changed_at: `${changed} 10:26:14`, field: '계좌번호', old_value: before, new_value: fresh, changed_by: thief.id, approved_by: null });
  flow(c, v, w.start, addDays(paid, -95));
  const ch = buy(c, v, nextBiz(c, addDays(paid, -55)), { lead: 9, terms: 38, amount: 353.7e6, payOn: paid, payApprover: c.role.finHead[0] });
  const { inv, pay: p, bank, payJe, po, gr } = ch;
  if (!inv || !p || !bank || !payJe || !po || !gr) return fail('S01 지급');
  const rate = w.fx.of('VND', String(inv.posting_date));
  // 평소 단가를 지키는 수량으로 정확히 3억 8,200만 원을 맞춘다
  const supply = 382e6 / 1.08 / rate;
  const qty = Math.round(supply / Number(inv.unit_price));
  for (const r of [po, gr, inv]) r.qty = qty;
  for (const r of [po, inv]) r.unit_price = Math.round(supply / qty);
  settle(c, ch);
  for (const r of [inv, p, bank, payJe, ch.invJe]) if (r) r.amount_krw = 382_000_000;
  Object.assign(p, { paid_at: `${paid} 23:41:00`, approved_at: `${paid} 23:38:20`, created_by: thief.id });
  bank.txn_at = `${paid} 23:41:00`;
  payJe.entry_at = `${paid} 23:47:10`;
  w.plant('S01', 'P2P-07', 'payments', p, `${v.name}의 계좌를 ${changed}에 바꾸고 ${paid} 밤 11시 41분에 3억 8,200만 원 지급`);
  w.plant('S01', 'TRY-02', 'bank_transactions', bank, `${paid} 밤 11시 41분에 나간 3억 8,200만 원 이체`);
}

/** 며칠 사이에 나눠 낸 발주 묶음. 첫 발주를 정답으로 남긴다 */
function splitOrders(c: Ctx, v: Vendor, days: string[], amounts: number[], id: string, orderOnly: boolean): Rec[] {
  const rows = days.map((d, i) => buy(c, v, d, { amount: amounts[i], method: '수의계약', orderOnly }).po as Rec);
  c.w.plant(id, 'P2P-03', 'purchase_orders', rows[0], `${josa(v.buyer.name, '이', '가')} ${v.name}에 ${days[0]}부터 ${days.length}번 나눠 낸 발주`);
  return rows;
}
/** from과 to 사이에서 span일 안에 든 근무일 n개. 첫날과 마지막 날이 되도록 멀리 떨어지게 고른다 */
function burst(c: Ctx, from: string, to: string, n: number, span: number): string[] {
  for (let d = to; d >= from; d = addDays(d, -1)) {
    if (!isWorkday(c, d)) continue;
    const start = addDays(d, 1 - span);
    const biz = bizDays(c, start, d);
    if (biz.length >= n && start >= from) return [...biz.slice(0, n - 1), d];
  }
  return fail(`${c.code} 분할 발주 날짜`);
}
function s02(st: Stage): void {
  const c = st.ctx('KR30');
  const { w } = c;
  const buyer = c.role.buyer[1];
  const v = addVendor(c, { category: '공사', center: 13e6, cadence: 26, reserved: true, buyer, method: '수의계약', terms: 30, created: addDays(w.start, -260), items: c.items.filter((i) => i.spec.name === '방수 공사') });
  const changed = nextBiz(c, addDays(w.today, -58));
  const before = `${c.rng.int(100, 999)}-${digits(c.rng, 6)}-${digits(c.rng, 5)}`;
  v.row.bank_account = buyer.row.bank_account;
  w.add('vendor_changes', { entity_code: c.code, vendor_id: v.id, changed_at: `${changed} 17:52:09`, field: '계좌번호', old_value: before, new_value: buyer.row.bank_account, changed_by: buyer.id, approved_by: c.role.buyHead[0].id });
  flow(c, v, w.start, addDays(w.today, -150));
  const rows = splitOrders(c, v, burst(c, addDays(w.today, -26), addDays(w.today, -4), 4, 6), [46.8e6, 48.1e6, 48.6e6, 49.2e6], 'S02', true);
  for (const r of rows.slice(1)) w.plant('S02', 'P2P-04', 'purchase_orders', r, `${v.name} 발주가 전결 한도 5천만 원 바로 아래 금액`);
  w.plant('S02', 'P2P-08', 'vendors', v.row, `${v.name}의 계좌가 구매팀 ${buyer.name}의 급여 계좌와 같음`);
  w.plant('S33', 'AI-NET', 'vendors', v.row, `${josa(v.name, '과', '와')} 발주 요청자 ${josa(buyer.name, '이', '가')} 같은 계좌로 이어짐`);
  for (const [code, share] of [['KR10', 0.38], ['KR40', 0.39]] as const) {
    const k = st.ctx(code);
    const u = addVendor(k, { category: 'MRO', center: k.e.approval_limit_krw * 0.3, cadence: 27, reserved: true, method: '수의계약', terms: 30, itemCount: 1 });
    const days = burst(k, addDays(w.today, -72), addDays(w.today, -46), 3, 6);
    flow(k, u, w.start, addDays(days[0], -20));
    splitOrders(k, u, days, [1, 0.94, 1.05].map((x) => x * share * k.e.approval_limit_krw), 'S02', false);
  }
}

function s08(c: Ctx): void {
  const { w, rng } = c;
  const v = addVendor(c, { category: '물류', center: 34e6, spread: 0.05, reserved: true, created: addDays(w.today, -36), terms: 30, items: c.items.filter((i) => i.spec.name === '간선 운송 위탁') });
  for (const [ago, krw] of [[33, 33e6], [25, 36e6], [16, 38e6], [7, 31e6]]) buy(c, v, nextBiz(c, addDays(w.today, -ago)), { amount: krw, bids: 2 });
  w.plant('S08', 'P2P-09', 'vendors', v.row, `등록한 지 한 달 남짓인 ${v.name}에 발주 1억 원 이상`);

  // 첫 자리가 5~8에 몰린 송장. 두 사람이 번갈아 주문해 발주를 나눈 모습은 아니다
  const item = addItem(c, 'SV-901', { name: '구간 화물 운송', group: '용역', unit: 'km', cost: 1450, category: '물류' });
  const u = addVendor(c, { category: '물류', center: 6e6, cadence: 5, reserved: true, created: addDays(w.start, -720), terms: 30, items: [item] });
  let d = nextBiz(c, addDays(w.start, 2));
  // 마지막 송장이 어제 것이면 오늘 아침 알림이 되어 상황판 첫 줄(베트남 송금)을 밀어낸다
  for (let i = 0; d <= addDays(w.today, -9); i += 1) {
    let krw = 0;
    const rate = w.fx.of('IDR', d);
    const lead = (x: number) => +String(Math.round(x))[0];
    do { krw = rng.range(5.3, 7.5) * (rng.chance(0.7) ? 1e6 : 1e5); } while (lead(krw / rate) < 5 || lead(krw / rate) > 8);
    buy(c, u, d, { amount: krw / 1.11, buyer: c.role.buyer[i % 2], lead: 3 });
    d = nextBiz(c, addDays(d, rng.int(4, 5)));
  }
  w.plant('S08', 'AI-BEN', 'vendors', u.row, `${u.name}의 송장 금액이 5에서 8로 시작하는 숫자에 몰림`, true);
}

function s11(st: Stage): void {
  must(st.ctx('KR20'), 'S11', 'P2P-01', duplicatePayment, 3, 'window');
  must(st.ctx('VN11'), 'S11', 'P2P-01', duplicatePayment, 1, 'window');
  const c = st.ctx('KR10');
  const { w } = c;
  const twist: ((s: string) => string)[] = [(s) => s.replace(/0(?=\d$)/, 'O'), (s) => s.replace(/-/g, '').replace(/0(?=\d$)/, 'O'), (s) => s.replace(/1/, 'I'), (s) => s.replace(/-(\d+)$/, ' $1').replace(/0(?=\d$)/, 'O')];
  const band = (n: number) => n < c.e.approval_limit_krw * 0.94 || n > c.e.approval_limit_krw * 1.01;
  const picked = pickChains(c, 4, (ch) => !ch.v.row.subcontract && day(ch.inv?.posting_date) >= addDays(w.today, -75) && day(ch.inv?.posting_date) <= addDays(w.today, -13) && band(2 * Number(ch.po?.amount_krw)));
  if (picked.length < 4) fail('S11 AI-DUP');
  picked.forEach((ch, i) => {
    // 두 번에 나눠 청구하기로 한 발주. 두 번째 송장이 첫 송장의 번호만 바꿔 들어온다
    const first = ch.inv as Rec;
    for (const r of [ch.po, ch.gr]) if (r) r.qty = 2 * Number(r.qty);
    settle(c, ch);
    const posting = nextBiz(c, addDays(day(first.posting_date), c.rng.int(4, 9)));
    const inv = w.add('ap_invoices', { ...first, vendor_invoice_no: twist[i](String(first.vendor_invoice_no)), posting_date: posting, due_date: addDays(day(first.due_date), 7), status: '미지급' });
    const je = w.add('journal_entries', { ...(ch.invJe as Rec), posting_date: posting, entry_at: at(c.rng, posting, 17, 19), ref_no: inv.invoice_id });
    const again = { ...ch, inv, invJe: je, pay: null, bank: null, payJe: null, used: true };
    ch.v.chains.push(again);
    pay(c, again, nextBiz(c, String(inv.due_date)));
    w.plant('S11', 'AI-DUP', 'ap_invoices', inv, `${ch.v.name} 송장 ${josa(String(first.vendor_invoice_no), '과', '와')} 번호만 조금 다르고 금액이 같은 송장 ${inv.vendor_invoice_no}`, true);
  });
}

function s12(st: Stage): void {
  for (const [code, n, status] of [['KR40', 2, '폐업'], ['KR30', 1, '휴업']] as const) {
    const c = st.ctx(code);
    const v = addVendor(c, { category: 'MRO', center: 16e6, reserved: true, status, terms: 30, itemCount: 1 });
    for (let i = 0; i < n; i += 1) {
      const ch = buy(c, v, nextBiz(c, addDays(c.w.today, -(86 - i * 20))), { amount: (14 + i * 5) * 1e6, lead: 6, payOn: nextBiz(c, addDays(c.w.today, -(45 - i * 20))) });
      c.w.plant('S12', 'P2P-10', 'payments', ch.pay ?? fail('S12 지급'), `${status} 상태인 ${v.name}에 나간 지급`);
    }
  }
}

function s18(st: Stage): void {
  for (const [code, n] of [['KR30', 6], ['KR10', 2]] as const) {
    const c = st.ctx(code);
    const { today } = c.w;
    const pick = (k: number) => pickChains(c, k, (ch) => ch.v.row.subcontract === 1 && day(ch.gr?.gr_date) >= addDays(today, -147) && day(ch.gr?.gr_date) <= addDays(today, -63));
    const rows = pick(n);
    // 하도급 거래가 모자라면 앞뒤 발주와 떨어진 날에 한 건씩 보탠다
    for (let i = 0; rows.length < n && i < 200; i += 1) {
      const v = c.rng.pick(c.vendors.filter((x) => !x.reserved && x.row.subcontract === 1));
      const d = c.rng.pick(bizDays(c, addDays(today, -138), addDays(today, -82)));
      if (apart(v, d, null)) { buy(c, v, d, { lead: 6 }); rows.push(...pick(1)); }
    }
    if (rows.length < n) fail(`S18 ${code}`);
    for (const ch of rows) {
      const got = day(ch.gr?.gr_date);
      const paid = nextBiz(c, addDays(got, c.rng.int(66, 94)));
      unpay(c, ch);
      pay(c, ch, paid);
      c.w.plant('S18', 'CMP-01', 'ap_invoices', ch.inv as Rec, `${ch.v.name}에서 ${got}에 받은 일의 대금을 ${ch.pay ? `${diffDays(got, paid)}일 만에 지급` : `${diffDays(got, c.until)}일 넘게 미지급`}`);
    }
  }
}

function s27(st: Stage): void {
  const { w } = st;
  for (const [code, n] of [['KR10', 3], ['KR40', 2]] as const) {
    const c = st.ctx(code);
    const v = addVendor(c, { category: '원자재', center: c.e.approval_limit_krw * 0.42, cadence: 24, reserved: true, method: '단가계약', terms: 30, itemCount: 1 });
    const end = addDays(w.today, -96);
    priceContracts(c, v, end);
    for (const k of v.contracts) k.auto_renew = 0;
    const old = v.contracts[v.contracts.length - 1];
    flow(c, v, w.start, addDays(end, -3));
    for (let i = 0; i < n; i += 1) {
      const po = buy(c, v, nextBiz(c, addDays(w.today, -(82 - i * 25))), { contract: old }).po as Rec;
      w.plant('S27', 'CTR-01', 'purchase_orders', po, `${end}에 끝난 계약으로 ${v.name}에 낸 발주`);
    }
  }
  const c = st.ctx('KR30');
  const v = addVendor(c, { category: '공사', center: 27e6, reserved: true, method: '경쟁입찰', terms: 30, subcontract: true, itemCount: 1 });
  const first = nextBiz(c, addDays(w.today, -64));
  const signed = nextBiz(c, addDays(first, 27));
  const k = addContract(c, v, { title: `${v.items[0].spec.name} 하도급 계약`, contract_type: '공사도급', currency: 'KRW', amount_krw: 168_000_000, start_date: first, end_date: addDays(first, 364), signed_date: signed });
  for (const d of [first, nextBiz(c, addDays(first, 13))]) w.plant('S27', 'CTR-02', 'purchase_orders', buy(c, v, d, { contract: k }).po as Rec, `계약서에 서명한 ${signed}보다 앞서 ${v.name}에 낸 발주`);
}

function s31(st: Stage): void {
  for (const [code, center, cadence] of [['DE21', 34e6, 28], ['KR20', 41e6, 28]] as const) {
    const c = st.ctx(code);
    const { w } = c;
    const v = addVendor(c, { category: code === 'DE21' ? '부품' : '원자재', center, cadence, spread: 0.08, reserved: true, terms: 30, itemCount: 1 });
    v.payApprover = c.role.finHead[0];
    flow(c, v, w.start, addDays(w.today, -108));
    // 간격은 평소의 절반, 금액은 다섯 배, 승인자는 이 거래처를 맡은 적이 없는 사람
    for (let i = 0; i < 3; i += 1) {
      const ch = buy(c, v, nextBiz(c, addDays(w.today, -(88 - i * 14))), { amount: center * (4.8 + 0.35 * i), payApprover: c.role.exec[1], lead: 5, terms: 30 });
      w.plant('S31', 'AI-PAY', 'payments', ch.pay ?? fail(`S31 ${code}`), `${v.name}에 평소보다 다섯 배 큰 금액을 절반 간격으로 지급`, true);
    }
  }
}

function s33(c: Ctx): void {
  const deputy = c.role.buyer[1];
  const address = `울산 남구 바닷들로 ${c.rng.int(20, 90)}`;
  const made = ([['물류', '한결나름운수', 7e6], ['용역', '맑은터청소', 4.2e6], ['용역', '든든지기경비', 5.1e6]] as const).map(([category, name, center]) => {
    const v = addVendor(c, { category, name, center, cadence: 30, reserved: true, buyer: deputy, method: '경쟁입찰', terms: 30, itemCount: 1 });
    Object.assign(v.row, { address, phone: deputy.row.phone });
    flow(c, v, c.w.start, c.until);
    return v;
  });
  c.w.plant('S33', 'AI-NET', 'vendors', made[0].row, `${josa(made.map((v) => v.name).join(', '), '이', '가')} 주소와 전화번호를 함께 쓰고 구매팀 ${deputy.name}의 번호와 같음`, true);
}

// ───────────── 매출 이야기 ─────────────
function s04(c: Ctx): void {
  const { w, rng } = c;
  const { today } = w;
  // 반품이 최근 90일 안에 들어오도록 가장 가까운 분기 말을 고른다
  let end = monthEnd(w.last);
  while (quarterEndGap(end) !== 0 || diffDays(end, today) < 20) end = monthEnd(addDays(monthStart(end), -1));
  const dealer = addCustomer(c, 'Copper Basin Wholesale Inc.', { weight: 0, terms: 60, reserved: true, grade: 'B' });
  for (const m of w.months) {
    const d = nextBiz(c, `${m}-${String(rng.int(6, 18)).padStart(2, '0')}`);
    // 분기 말을 앞둔 달에는 몰아 받은 매출만 있다
    if (m !== monthOf(end) && d <= c.until) sell(c, dealer, d, c.e.monthly_revenue * 0.05 * rng.factor(0.12)).used = true;
  }
  const last4 = bizDays(c, addDays(end, -3), end);
  const days = last4.length ? last4 : [prevBiz(c, end)];
  const push = Array.from({ length: 7 }, (_, i) => sell(c, dealer, days[i % days.length], c.e.monthly_revenue * 0.045 * rng.range(0.85, 1.2), { collect: null }));
  for (const s of push) s.used = true;
  const total = push.reduce((s, x) => s + Number(x.ar.amount_krw), 0);
  const from = addDays(end, 4) > addDays(today, -87) ? addDays(end, 4) : addDays(today, -87);
  const to = addDays(end, 35) < c.until ? addDays(end, 35) : c.until;
  const back = bizDays(c, from, to);
  push.slice(0, 6).forEach((s, i) => {
    const r = giveBack(c, s, back[Math.floor(((i + 0.5) * back.length) / 6)], (total * 0.18) / 6 * [1.2, 0.8, 1.1, 0.9, 1.05, 0.95][i], '판매 부진 반품');
    w.plant('S04', 'O2C-03', 'sales_returns', r, `${s.ar.revenue_date} 분기 말 매출이 ${r.return_date}에 돌아온 반품`);
  });
  // 한도는 최근 한 달 안의 매출에서 처음 넘게 정한다
  const recent = sell(c, dealer, nextBiz(c, addDays(today, -13)), c.e.monthly_revenue * 0.06, { collect: null });
  recent.used = true;
  const open = c.sales.filter((s) => s.ar.customer_id === dealer.id && s.ar.status === '미수').sort((a, b) => (day(a.ar.revenue_date) < day(b.ar.revenue_date) ? -1 : 1));
  for (const s of open) s.used = true;
  const first = open.find((s) => day(s.ar.revenue_date) >= addDays(today, -28)) as typeof recent;
  const before = open.slice(0, open.indexOf(first)).reduce((s, x) => s + Number(x.ar.amount_krw), 0);
  dealer.row.credit_limit_krw = roundTo(before + Number(first.ar.amount_krw) * 0.4, 1_000_000);
  w.plant('S04', 'O2C-01', 'customers', dealer.row, `${dealer.row.customer_name}의 미수금이 여신 한도를 넘음`);
}

function s17(st: Stage): void {
  for (const [code, n] of [['KR20', 4], ['KR60', 3]] as const) {
    const c = st.ctx(code);
    const { today } = c.w;
    const rows = pickSales(c, n, (s) => day(s.ar.due_date) >= addDays(today, -177) && day(s.ar.due_date) <= addDays(today, -93) && Number(s.ar.amount_krw) >= 40e6 && Number(s.ar.amount_krw) < c.e.monthly_revenue * 0.07 && !c.customers.find((x) => x.id === s.ar.customer_id)?.related);
    if (rows.length < n) fail(`S17 ${code} ${rows.length}`);
    for (const s of rows) { uncollect(c, s); c.w.plant('S17', 'O2C-02', 'ar_invoices', s.ar, `회수 기일이 ${diffDays(day(s.ar.due_date), today)}일 지난 미수금`); }
  }
  const c = st.ctx('KR60');
  const cu = addCustomer(c, '새아름푸드', { created: addDays(c.w.today, -52), terms: 45, reserved: true, grade: 'C' });
  for (const [ago, krw] of [[37, 82e6], [15, 146e6]]) sell(c, cu, nextBiz(c, addDays(c.w.today, -ago)), krw, { collect: null }).used = true;
  cu.row.credit_limit_krw = 400_000_000;
  c.w.plant('S17', 'O2C-08', 'customers', cu.row, `등록한 지 두 달이 안 된 ${cu.row.customer_name}에 미수금 1억 원 이상`);
}

/** 로지스의 반품이 마지막 달에 갑자기 늘었다 */
function s35(c: Ctx): void {
  const { w } = c;
  const goal = c.sales.filter((s) => monthOf(day(s.ar.revenue_date)) === w.last).reduce((s, x) => s + Number(x.ar.amount_krw), 0) * 0.052;
  const pool = c.rng.shuffle(c.sales.filter((s) => !s.used && s.ar.collected_date && quarterEndGap(day(s.ar.revenue_date)) >= 8 && day(s.ar.revenue_date) >= addDays(monthStart(w.last), -45) && day(s.ar.revenue_date) <= addDays(monthStart(w.last), 12))).slice(0, 5);
  const sum = pool.reduce((s, x) => s + Number(x.ar.amount_krw), 0);
  if (sum < goal * 1.2) fail('S35 반품');
  for (const s of pool) giveBack(c, s, nextBiz(c, addDays(monthStart(w.last), c.rng.int(14, 24))), (goal * Number(s.ar.amount_krw)) / sum, '배송 중 파손');
  w.plantKri(c.code, 'S35', 'AI-TRD', 'return_rate', '매출 대비 반품이 한 달 만에 몇 배로 늘어남', true);
}

// ───────────── 결산과 재고 이야기 ─────────────
function s06(c: Ctx): void {
  const { w, rng } = c;
  let end = monthEnd(w.last);
  if (diffDays(end, w.today) < 17) end = monthEnd(addMonths(w.last, -1));
  const from = addDays(end, 11) > addDays(w.today, -28) ? addDays(end, 11) : addDays(w.today, -28);
  const stop = monthEnd(addDays(end, 1)) < c.until ? monthEnd(addDays(end, 1)) : c.until;
  const days = bizDays(c, from, stop);
  const texts = ['차이 조정', '추후 정리', '지난달 차이 조정', '용역비 추가 계상'];
  const by = c.role.ledger[1];
  texts.forEach((text, i) => {
    const d = days[Math.floor((i * days.length) / 4)] ?? fail('S06 입력일');
    const self = i < 3;
    const je = manualEntry(c, { posting: end, entry: at(rng, d, 10, 18), dr: i === 1 ? '광고선전비' : '지급수수료', cr: i === 1 ? '미지급금' : '미지급비용', amount: rng.int(12_400, 48_700) * 1000 + 730, text, by, self });
    w.plant('S06', 'R2R-02', 'journal_entries', je, `${end} 날짜로 ${d}에 넣은 수기 전표`);
    if (!self) return;
    w.plant('S06', 'R2R-04', 'journal_entries', je, `${josa(by.name, '이', '가')} 작성하고 직접 승인한 전표`);
    w.plant('S06', 'R2R-05', 'journal_entries', je, `적요에 ${josa(`"${text}"`, '이라고만', '라고만')} 적은 전표`);
  });
  must(c, 'S06', 'R2R-01', offHoursEntry, 2, 'window');
}

function s05Items(c: Ctx): void {
  const { w, rng } = c;
  const names = ['단종 백라이트 모듈', '단종 전원 기판', '단종 케이블 뭉치', '단종 금형 부속', '단종 액정 패널', '단종 방수 커넥터'];
  const lastEnd = monthEnd(w.last);
  names.forEach((name, i) => {
    const it = addItem(c, `PT-9${String(i + 1).padStart(2, '0')}`, { name, group: '부품', unit: '개', cost: rng.int(14, 220) * 100, category: '부품' });
    // 기준 일수 180일을 최근 한 달 안에 넘긴다. 월말 기준으로 세어도 같은 결과가 나오게 되도록 지난달 말 전으로 잡는다
    const from = addDays(w.today, -28);
    const to = lastEnd > from ? lastEnd : addDays(from, 3);
    const moved = addDays(rng.pick(Array.from({ length: diffDays(from, to) + 1 }, (_, k) => addDays(from, k))), -181);
    const qty = Math.round((rng.range(12.5, 46) * 1e6) / it.spec.cost);
    for (const m of w.months) w.add('inventory_balances', { entity_code: c.code, month: m, item_code: it.code, warehouse: mainWarehouse(c), qty, value_krw: qty * it.spec.cost, last_movement_date: monthEnd(m) < moved ? prevBiz(c, addDays(monthEnd(m), -rng.int(1, 20))) : moved });
    w.plant('S05', 'INV-01', 'items', c.w.list('items', c.code).find((r) => r.item_code === it.code) as Rec, `${name} 재고가 180일 넘게 움직이지 않음`);
  });
}
/** 월말 재고를 만든 뒤에 부른다 */
export function plantNegativeStock(c: Ctx): void {
  const month = c.w.list('inventory_balances', c.code).filter((r) => r.month === c.w.last);
  const total = (): number => month.reduce((s, r) => s + Number(r.value_krw), 0);
  const before = total();
  for (const code of ['PT-005', 'RM-004']) {
    const r = month.find((x) => x.item_code === code) ?? fail(`S05 ${code}`);
    const unit = Number(r.value_krw) / Number(r.qty);
    r.qty = -c.rng.int(18, 140);
    r.value_krw = Math.round(r.qty * unit);
    const it = c.w.list('items', c.code).find((x) => x.item_code === code) as Rec;
    c.w.plant('S05', 'INV-03', 'items', it, `${it.item_name}의 월말 수량이 ${r.qty}`);
  }
  // 두 품목이 줄어든 만큼 나머지에 고루 보태 회전일수를 지킨다
  const rest = month.filter((r) => Number(r.qty) > 0 && !['PT-005', 'RM-004'].includes(String(r.item_code)) && !String(r.item_code).startsWith('PT-9'));
  const factor = 1 + (before - total()) / rest.reduce((s, r) => s + Number(r.value_krw), 0);
  for (const r of rest) { const unit = Number(r.value_krw) / Number(r.qty); r.qty = Math.round(Number(r.qty) * factor); r.value_krw = Math.round(r.qty * unit); }
}

/** 내부거래 잔액을 만든 뒤에 부른다 */
export function plantIntercompany(w: World): void {
  const months = [addMonths(w.last, -1), w.last];
  const rows = (code: string, m: string, other: string, side: string) => w.list('intercompany_balances', code).find((r) => r.month === m && r.counterparty_code === other && r.side === side) as Rec;
  months.forEach((m, i) => {
    const r = rows('CN12', m, 'KR10', '채권');
    r.amount_krw = Number(r.amount_krw) + [186_400_000, 243_700_000][i];
    w.plant('S05', 'SUB-01', 'intercompany_balances', r, `${m} 쑤저우의 채권이 전자의 채무보다 큼`);
  });
  const r = rows('DE21', w.last, 'KR20', '채무');
  r.amount_krw = Number(r.amount_krw) - 158_300_000;
  w.plant('S22', 'SUB-01', 'intercompany_balances', r, `${w.last} 케미칼 유럽의 채무가 케미칼의 채권보다 작음`);
}

// ───────────── 카드 이야기 ─────────────
function s03(c: Ctx, cast: Cast): void {
  const { w, rng } = c;
  const lead = cast.leave;
  const leave = w.list('leaves', c.code).filter((l) => l.emp_id === lead.id).sort((a, b) => (String(a.start_date) < String(b.start_date) ? 1 : -1))[0];
  const off = bizDays(c, String(leave.start_date), String(leave.end_date));
  ([['숙박', '머무름비즈니스호텔', 412_000, 15, '거래처 방문 숙박'], ['일반음식점', '노을횟집', 238_000, 18, '거래처 상담 식사'], ['마트', '큰장터할인점', 186_400, 11, '거래처 행사 물품'], ['주유', '새길주유소', 94_000, 10, '업무 차량 주유'], ['백화점', '별빛백화점', 743_600, 14, '거래처 선물'], ['일반음식점', '참나무숯불', 466_000, 19, '거래처 상담 식사']] as const).forEach(([category, merchant, amount, hour, memo], i) => {
    const d = off[Math.min(off.length - 1, Math.floor((i * off.length) / 6))];
    const t = swipe(c, lead, { category, merchant, at: at(rng, d, hour, hour + 1), amount, purpose: category === '주유' ? '차량유지비' : '회의비', attendees: category === '일반음식점' ? 6 : null, memo, city: '강릉' });
    w.plant('S03', 'CRD-06', 'card_transactions', t, `${lead.name}의 휴가 중(${d}) ${merchant} 사용`);
  });
  const lateDay = (n: number, m?: string) => {
    // 자정을 넘긴 결제도 평일 날짜가 되게 앞뒤가 모두 근무일인 날을 고른다
    for (let i = 0; i < 80; i += 1) { const d = quietDay(c, lead, m ? monthStart(m) : addDays(w.today, -86), m ? monthEnd(m) : addDays(w.today, -3)); if (d && (m || isWorkday(c, addDays(d, -1))) && (m || monthOf(d) !== w.last || i > 50)) return d; }
    return fail(`S03 날짜 ${n}`);
  };
  ([['블루문라운지', '23:22:41', 384_000], ['샹들리에클럽', '00:47:18', 452_000], ['블루문라운지', '23:51:09', 297_000], ['밤그늘바', '00:19:55', 338_000], ['샹들리에클럽', '23:38:30', 415_000]] as const).forEach(([merchant, time, amount], i) => {
    const t = swipe(c, lead, { category: '유흥주점', merchant, at: `${lateDay(i)} ${time}`, amount, purpose: '회의비', attendees: 5, memo: '거래처 회의 뒤 자리' });
    w.plant('S03', 'CRD-03', 'card_transactions', t, `${lead.name}의 ${merchant}(유흥주점) 사용`);
    w.plant('S03', 'CRD-02', 'card_transactions', t, `${lead.name}의 ${String(t.used_at).slice(0, 16)} 심야 사용`);
  });
  const late = swipe(c, lead, { category: '일반음식점', merchant: '달빛초밥', at: `${lateDay(6)} 23:14:26`, amount: 176_000, purpose: '회의비', attendees: 4, memo: '거래처 회의 뒤 식사' });
  w.plant('S03', 'CRD-02', 'card_transactions', late, `${lead.name}의 심야 음식점 사용`);
  // 한 달에 여섯 번, 그달 사용액의 40% 넘게 같은 식당에서 나눠 결제한다
  const merchant = '마당깊은집';
  const month = w.list('card_transactions', c.code).filter((t) => t.emp_id === lead.id && monthOf(day(t.used_at)) === w.last);
  for (const t of month) if (t.merchant_name === merchant) t.merchant_name = '솔잎한정식';
  const others = month.reduce((s, t) => s + Number(t.amount_krw), 0);
  const each = Math.max(178_000, roundTo((others * 0.95) / 6, 1000));
  const rows = [0, 1, 2].map((i) => splitBill(c, 'S03', lead, lateDay(7 + i, w.last), merchant, [each + 4000 * i, each - 3000 * i])).flat().sort((a, b) => (String(a.used_at) < String(b.used_at) ? -1 : 1));
  w.plant('S03', 'CRD-12', 'card_transactions', rows[0], `${josa(lead.name, '이', '가')} ${w.last}에 ${merchant}에서 여섯 번, 사용액의 40% 넘게 결제`);
}

function s07(c: Ctx): void {
  must(c, 'S07', 'CRD-09', costlyMeal, 7, 'window');
  // 월말마다 산 상품권
  const ends = [0, 1, 2].map((back) => monthEnd(addMonths(c.w.last, -back))).filter((d) => d >= addDays(c.w.today, -80));
  const buyers = activeHolders(c).filter((s) => /영업/.test(s.job));
  for (let i = 0; i < 4; i += 1) {
    const end = ends[i % ends.length];
    let done = false;
    for (let k = 0; k < buyers.length * 2 && !done; k += 1) {
      const got = giftCard({ ...c, staff: [buyers[(i + k) % buyers.length]] } as Ctx, { id: 'S07', n: 1, from: addDays(end, -6), to: end });
      done = got === 1;
    }
    if (!done) fail('S07 상품권');
  }
}

function s26(st: Stage): void {
  const { w } = st;
  const k10 = st.ctx('KR10');
  const gone = st.cast.KR10.S26;
  (gone.card as Rec).status = '사용';
  for (let i = 0; i < 3; i += 1) {
    const d = quietDay(k10, gone, addDays(gone.resign as string, 2 + i * 13), addDays(gone.resign as string, 14 + i * 13)) ?? fail('S26 퇴직자 카드');
    const t = swipe(k10, gone, { category: i === 1 ? '주유' : '일반음식점', at: at(k10.rng, d, 12, 19), amount: [42_300, 71_000, 38_900][i], purpose: i === 1 ? '차량유지비' : '복리후생비', memo: i === 1 ? '업무 차량 주유' : '업무 식사' });
    w.plant('S26', 'CRD-11', 'card_transactions', t, `${gone.resign}에 퇴사한 ${gone.name}의 카드 사용`);
  }
  const lg = st.ctx('KR60');
  // 두 사람이 이틀씩 해외에서 썼다
  const people = activeHolders(lg).filter((s) => s.job === '운송 운영');
  let n = 0;
  for (const s of lg.rng.shuffle(people.length ? people : activeHolders(lg))) {
    for (let i = 0; i < 40 && n < 4; i += 1) {
      const d = quietDay(lg, s, addDays(w.today, -80), addDays(w.today, -6), { alone: true });
      const e = d && addDays(d, 1);
      if (!d || !e || !isWorkday(lg, e) || w.cal.isOff('VN', d) || w.cal.isOff('VN', e) || lg.spent.has(`${s.id}|${addDays(e, 1)}`) || s.busy.has(addDays(e, 1))) continue;
      for (const [x, category, krw, memo] of [[d, '일반음식점', 47_000, '현지 식사'], [e, '택시와 대중교통', 23_000, '현지 이동']] as const) {
        w.plant('S26', 'CRD-07', 'card_transactions', swipe(lg, s, { category, at: at(lg.rng, x, 11, 19), amount: krw, purpose: '여비교통비', memo, country: 'VN', city: '다낭' }), `${s.name}의 출장 기록 없는 다낭 사용`);
        n += 1;
      }
      break;
    }
    if (n >= 4) break;
  }
  if (n < 4) fail('S26 해외 사용');

  const ph = st.ctx('KR50');
  let s: Staff; let d: string | null = null;
  do { s = ph.rng.pick(activeHolders(ph)); d = quietDay(ph, s, addDays(w.today, -84), addDays(w.today, -4), { alone: true }); } while (!d);
  swipe(ph, s, { category: '일반음식점', merchant: '솔잎한정식', at: `${d} 13:04:12`, amount: 48_000, purpose: '회의비', attendees: 3, city: '서울' });
  const far = swipe(ph, s, { category: '카페', merchant: '볕드는카페', at: `${d} 13:34:50`, amount: 13_500, purpose: '회의비', attendees: 2, city: '부산' });
  w.plant('S26', 'CRD-13', 'card_transactions', far, `${s.name}의 카드가 서울에서 결제하고 30분 뒤 부산에서 결제`);

  for (const code of ['KR10', 'KR40']) overLimit(st.ctx(code), st.cast[code]);
  must(st.ctx('KR30'), 'S26', 'CRD-03', barSwipe, 2, 'window');
  must(st.ctx('VN11'), 'S26', 'CRD-03', golfSwipe, 2, 'window');
  must(st.ctx('KR20'), 'S26', 'CRD-04', splitSwipe, 1, 'window');
}
/** 지난달에만 평소보다 훨씬 많이 쓴 카드. 한도는 그 달만 넘게 정한다 */
function overLimit(c: Ctx, cast: Cast): void {
  const { w } = c;
  const planted = new Set(w.truth.filter((t) => t.entity === c.code && t.type === 'card_transactions').map((t) => t.id()));
  const mine = (s: Staff) => w.list('card_transactions', c.code).filter((t) => t.emp_id === s.id);
  const s = activeHolders(c).find((x) => /영업|구매팀장|총괄/.test(x.job) && x !== cast.leave && x !== cast.S30 && !mine(x).some((t) => planted.has(String(t.txn_id))) && bizDays(c, monthStart(w.last), monthEnd(w.last)).filter((d) => !x.busy.has(d) && !c.spent.has(`${x.id}|${d}`)).length >= 6) ?? fail(`S26 ${c.code} 한도`);
  const sums = new Map<string, number>();
  for (const t of mine(s)) if (t.approval_status === '승인') sums.set(monthOf(day(t.used_at)), (sums.get(monthOf(day(t.used_at))) ?? 0) + Number(t.amount_krw));
  const peak = Math.max(...[...sums].filter(([m]) => m !== w.last).map((x) => x[1]), 500_000);
  const need = peak * 1.6 - (sums.get(w.last) ?? 0) + 600_000;
  for (let i = 0; i < 4; i += 1) {
    const d = quietDay(c, s, monthStart(w.last), monthEnd(w.last)) ?? fail(`S26 ${c.code} 한도 날짜`);
    swipe(c, s, { category: (['온라인쇼핑', '사무용품', '마트', '사무용품'] as const)[i], at: at(c.rng, d, 10, 17), amount: roundTo(Math.max(90_000, (need / 4) * c.rng.range(0.92, 1.08)), 100), purpose: '소모품비', memo: '행사 준비 물품' });
  }
  const rows = mine(s).filter((t) => monthOf(day(t.used_at)) === w.last && t.approval_status === '승인').sort((a, b) => (String(a.used_at) < String(b.used_at) ? -1 : 1));
  const total = rows.reduce((x, t) => x + Number(t.amount_krw), 0);
  const cap = roundTo((Math.max(peak, sums.get(monthOf(w.today)) ?? 0) + total) / 2, 100_000);
  (s.card as Rec).monthly_limit_krw = cap;
  let run = 0;
  const over = rows.find((t) => { run += Number(t.amount_krw); return run > cap; }) as Rec;
  w.plant('S26', 'CRD-05', 'card_transactions', over, `${s.name}의 ${w.last} 카드 사용액이 월 한도를 넘음`);
}

function s30(c: Ctx, s: Staff, n: number, when: 'recent' | 'window'): void {
  const { w, rng } = c;
  const kinds = ['백화점', '온라인쇼핑', '마트', '온라인쇼핑', '백화점', '마트', '온라인쇼핑', '백화점'] as const;
  for (let i = 0; i < n; i += 1) {
    const d = quietDay(c, s, addDays(w.today, when === 'recent' ? -29 : -20), c.until) ?? fail(`S30 ${c.code}`);
    const category = kinds[i];
    const t = swipe(c, s, { category, at: rng.chance(0.5) ? at(rng, d, 12, 13) : at(rng, d, 17, 19), amount: rng.int(1180, 2790) * 100, purpose: '소모품비', memo: '실험실 비품', settled: c.until });
    w.plant('S30', 'AI-CRD', 'card_transactions', t, `${josa(s.name, '이', '가')} 평소 쓰지 않던 ${category}에서 결제`, true);
  }
}

// ───────────── 인사·보안 이야기 ─────────────
function s09(st: Stage): void {
  const open = (c: Ctx, s: Staff, system: string, login: string): Rec => {
    const a = c.w.list('user_accounts', c.code).find((x) => x.emp_id === s.id && x.system_name === system) ?? addAccount(c, s, system);
    Object.assign(a, { status: '활성', last_login_date: login });
    c.w.plant('S09', 'ITG-01', 'user_accounts', a, `${s.resign}에 퇴사한 ${s.name}의 ${system} 계정이 아직 살아 있음`);
    return a;
  };
  const hq = st.ctx('HQ01');
  const who = st.cast.HQ01.S09;
  const night = addDays(who.resign as string, 4);
  const account = open(hq, who, '고객정보', night);
  const log = addLog(hq, account, `${night} 03:12:37`, '다운로드', 48_210, outsideIp(hq));
  st.w.plant('S09', 'ITG-04', 'access_logs', log, `퇴사 나흘 뒤 새벽 ${josa(who.name, '이', '가')} 고객정보 48,210건을 내려받음`);
  const k10 = st.ctx('KR10');
  for (const [k, system] of [['S26', '설계도면'], ['S09b', '그룹웨어'], ['S09c', '설계도면']] as const) open(k10, st.cast.KR10[k], system, st.cast.KR10[k].resign as string);
  open(st.ctx('KR40'), st.cast.KR40.S09, 'ERP', st.cast.KR40.S09.resign as string);
}

function s10(st: Stage): void {
  const c = st.ctx('KR10');
  const s = st.cast.KR10.S10;
  for (const m of [addMonths(lastPayMonth(st.w), -1), lastPayMonth(st.w)]) st.w.plant('S10', 'HRM-01', 'payroll', payRow(c, s, m, basePay.get(s) as number, 0), `${s.resign}에 퇴사한 ${s.name}에게 나간 ${m} 급여`);
  const real = st.cast.KR60.S10;
  st.w.plant('S10', 'HRM-02', 'employees', real.row, `${real.name}의 계좌로 세 사람의 급여가 함께 들어감`);
}

function s24(st: Stage): void {
  const conflict = (code: string, s: Staff, role: string) => {
    const c = st.ctx(code);
    const a = c.w.list('user_accounts', code).find((x) => x.emp_id === s.id && x.system_name === 'ERP') as Rec;
    const d = c.rng.pick(bizDays(c, addDays(c.w.today, -80), addDays(c.w.today, -5)));
    grant(c, a, role, d);
    st.w.plant('S24', 'ITG-02', 'user_accounts', a, `${josa(s.name, '이', '가')} ${d}부터 함께 가지면 안 되는 두 권한을 모두 가짐`);
  };
  const vn = st.ctx('VN11');
  conflict('VN11', vn.role.admin[0], '지급실행'); conflict('VN11', vn.role.payClerk[0], '지급실행');
  conflict('KR30', st.ctx('KR30').role.admin[0], '지급실행'); conflict('ID61', st.ctx('ID61').role.admin[0], '지급실행');

  const c = st.ctx('KR40');
  const accounts = c.rng.shuffle(c.w.list('user_accounts', 'KR40').filter((a) => a.status === '활성' && a.system_name === 'ERP' && String(a.created_date) < c.w.start)).slice(0, 2);
  accounts.forEach((a, i) => {
    const d = addDays(c.w.today, -(5 + i * 9));
    const n = [31, 18][i];
    const ip = outsideIp(c);
    const rows = Array.from({ length: n }, (_, k) => addLog(c, a, `${d} 0${3 + Math.floor((k * 2) / 60)}:${String((k * 2) % 60).padStart(2, '0')}:${String((k * 7) % 60).padStart(2, '0')}`, '로그인실패', null, ip));
    st.w.plant('S24', 'ITG-05', 'access_logs', rows[0], `${d} 새벽 한 계정에서 로그인 실패 ${n}번`);
  });
}

function safety(st: Stage): void {
  const { w } = st;
  const chem = st.ctx('KR20');
  w.plant('S21', 'EHS-01', 'safety_incidents', addIncident(chem, `${prevBiz(chem, addDays(w.today, -9))} 15:22:00`, '울산 합성공장', '휴업재해', 14, '끼임'), '울산 합성공장 끼임 사고로 휴업재해 발생');
  const con = st.ctx('KR30');
  // 연 재해율은 끝난 달까지만 세므로 두 건 모두 지난달 말 전에 난 것이어야 한다
  w.plant('S21', 'EHS-01', 'safety_incidents', addIncident(con, `${prevBiz(con, addDays(w.today, -46))} 10:41:00`, PLACE.KR30.sites[0], '휴업재해', 21, '추락'), `${PLACE.KR30.sites[0]} 추락 사고로 휴업재해 발생`);
  w.plant('H00', 'EHS-01', 'safety_incidents', addIncident(con, `${prevBiz(con, addDays(w.today, -214))} 14:08:00`, PLACE.KR30.sites[2], '휴업재해', 9, '충돌'), `${PLACE.KR30.sites[2]} 충돌 사고로 휴업재해 발생`);
  for (const [code, site, ago] of [['KR30', 0, 33], ['KR30', 1, 26], ['KR30', 0, 16], ['VN11', 1, 21]] as const) {
    const c = st.ctx(code);
    const r = w.add('safety_inspections', { entity_code: code, site: PLACE[code].sites[site], planned_date: nextBiz(c, addDays(w.today, -ago)), done_date: null, inspector_id: c.role.admin[0].id, findings: null });
    w.plant('S21', 'EHS-02', 'safety_inspections', r, `${r.site}의 ${r.planned_date} 점검을 아직 하지 않음`);
  }
}

function s29(st: Stage): void {
  for (const [code, name, ago, krw] of [['KR30', '현장소장', 131, 18_400_000], ['KR30', '현장소장', 118, 7_650_000], ['HQ01', '본부장', 96, 4_300_000]] as const) {
    const c = st.ctx(code);
    const who = c.staff.find((s) => s.job === name && !s.resign) as Staff;
    const d = nextBiz(c, addDays(st.w.today, -ago));
    const je = manualEntry(c, { posting: d, entry: at(c.rng, d, 10, 17), dr: '가지급금', cr: '보통예금', amount: krw, text: `${code === 'KR30' ? '현장 운영비' : '행사 준비금'} 선지급 ${who.name}` });
    st.w.plant('S29', 'R2R-06', 'journal_entries', je, `${who.name}에게 ${d}에 준 가지급금이 아직 정리되지 않음`);
  }
}

function strangeEntries(st: Stage): void {
  const put = (code: string, id: string, n: number, make: (i: number) => Parameters<typeof manualEntry>[1] | null, label: (r: Rec) => string) => {
    const c = st.ctx(code);
    const days = c.rng.shuffle(bizDays(c, addDays(st.w.today, -82), addDays(st.w.today, -4)));
    for (let i = 0; i < n; i += 1) {
      const o = make(i);
      if (!o) continue;
      const je = manualEntry(c, { ...o, posting: days[i], entry: at(c.rng, days[i], 10, 17) });
      st.w.plant(id, id === 'S32' ? 'AI-JNL' : 'AI-TXT', 'journal_entries', je, label(je), true);
    }
  };
  const none = { posting: '', entry: '' };
  put('KR50', 'S32', 4, (i) => ({ ...none, dr: '판매촉진비', cr: '현금', amount: [8_640_000, 12_380_000, 6_950_000, 15_270_000][i], text: '지역 판촉 행사비' }), () => '판매촉진비를 현금으로 바로 처리한 전표');
  put('HQ01', 'S32', 2, (i) => ({ ...none, dr: '선급비용', cr: '가수금', amount: [21_450_000, 33_870_000][i], text: '선급비용 정산' }), () => '선급비용을 가수금과 상계한 전표');
  put('KR40', 'S34', 2, (i) => ({ ...none, dr: '교육훈련비', cr: '미지급금', amount: [9_870_000, 3_460_000][i], text: ['임원 자녀 어학캠프 참가비', '임원 자녀 어학캠프 항공료'][i] }), (r) => `적요에 ${josa(`"${r.description}"`, '이라고', '라고')} 적힌 전표`);
  put('KR30', 'S34', 1, () => ({ ...none, dr: '복리후생비', cr: '미지급금', amount: 2_890_000, text: '현장소장 개인 차량 수리비' }), (r) => `적요에 ${josa(`"${r.description}"`, '이라고', '라고')} 적힌 전표`);
  const c = st.ctx('KR50');
  ['원장님 개인 모임 지원', '원장님 가족 식사 대접', '원장님 개인 골프 모임 뒤 식사'].forEach((memo) => {
    let s: Staff; let d: string | null;
    do { s = c.rng.pick(activeHolders(c).filter((x) => /영업/.test(x.job))); d = quietDay(c, s, addDays(st.w.today, -78), addDays(st.w.today, -19)); } while (!d);
    const people = c.rng.int(4, 6);
    const t = swipe(c, s, { category: '일반음식점', at: at(c.rng, d, 18, 21), amount: people * c.rng.int(33, 46) * 1000, purpose: '접대비', attendees: people, memo });
    st.w.plant('S34', 'AI-TXT', 'card_transactions', t, `접대비 메모에 ${josa(`"${memo}"`, '이라고', '라고')} 적힌 건`, true);
  });
}

function s38(st: Stage): void {
  must(st.ctx('KR10'), 'S38', 'CRD-01', holidaySwipe, 3, 'window');
  must(st.ctx('KR30'), 'S38', 'CRD-01', holidaySwipe, 2, 'window');
  must(st.ctx('KR20'), 'S38', 'R2R-03', roundEntry, 2, 'window');
  const { w } = st;
  const c = st.ctx('KR40');
  const recent = new Map<string, Rec[]>();
  for (const l of w.list('access_logs', 'KR40')) if (day(l.accessed_at) > addDays(w.today, -178)) recent.set(String(l.account_id), [...(recent.get(String(l.account_id)) ?? []), l]);
  const told = new Set(w.truth.filter((t) => t.entity === 'KR40').map((t) => t.id()));
  const roles = new Set(w.list('user_roles', 'KR40').filter((r) => r.role_name !== '조회').map((r) => r.account_id));
  const logsOf = (a: Rec): Rec[] => recent.get(String(a.account_id)) ?? [];
  // 접속 기록이 적은 계정부터 고르고, 남은 기록은 지워 로그인하지 않은 것과 맞춘다
  const idle = c.rng.shuffle(w.list('user_accounts', 'KR40').filter((a) => a.status === '활성' && a.system_name === 'ERP' && a.privilege === '일반' && String(a.created_date) < w.start
    && !roles.has(a.account_id) && !told.has(String(a.account_id)) && !logsOf(a).some((l) => told.has(String(l.log_id)) || l.action === '로그인실패'))).sort((a, b) => logsOf(a).length - logsOf(b).length).slice(0, 3);
  if (idle.length < 3) fail('S38 미사용 계정');
  for (const a of idle) for (const l of logsOf(a)) w.drop(l);
  for (const a of idle) { a.last_login_date = addDays(w.today, -c.rng.int(95, 172)); w.plant('S38', 'ITG-03', 'user_accounts', a, `${a.last_login_date} 뒤로 쓰지 않은 계정`); }
  for (const [code, n] of [['KR10', 2], ['KR50', 1]] as const) {
    const k = st.ctx(code);
    const pool = k.vendors.filter((v) => !v.reserved && !v.contracts.length && !['원자재'].includes(v.category));
    for (let i = 0; i < n; i += 1) {
      const v = pool[i];
      const end = addDays(w.today, 9 + i * 11);
      const r = addContract(k, v, { title: `${v.items[0].spec.name} 연간 계약`, contract_type: '용역', currency: 'KRW', amount_krw: 96_000_000 + i * 21_000_000, start_date: addDays(end, -364), end_date: end, signed_date: addDays(end, -376) }, 0);
      w.plant('S38', 'CTR-03', 'contracts', r, `${v.name} 계약이 ${end}에 끝나는데 자동 갱신이 없음`);
    }
  }
}

/** 이야기를 모두 심는다. 평소 자료를 만든 뒤, 월별 재무를 계산하기 전에 부른다 */
export function plantStories(st: Stage): void {
  const x = st.ctx;
  // 거래처를 새로 만드는 이야기를 먼저 넣고, 이미 있는 거래를 바꾸는 이야기를 뒤에 넣는다
  s01(x('VN11')); s02(st); s08(x('ID61')); s12(st); s27(st); s31(st); s33(x('KR20'));
  s04(x('US13')); s18(st);
  must(x('KR10'), 'S20', 'CMP-03', relatedDeal, 2, 'window'); must(x('HQ01'), 'S20', 'CMP-03', relatedDeal, 1, 'window');
  s11(st);
  must(x('KR10'), 'S13', 'P2P-11', priceJump, 4, 'window'); must(x('KR20'), 'S13', 'CTR-04', overContractPrice, 3, 'window');
  must(x('KR10'), 'S28', 'P2P-14', singleBid, 1, 'window'); must(x('KR30'), 'S28', 'P2P-14', singleBid, 3, 'window');
  must(x('KR40'), 'S28', 'P2P-13', lateOrder, 3, 'window'); must(x('KR50'), 'S28', 'P2P-13', lateOrder, 2, 'window');
  must(x('KR60'), 'S14', 'P2P-12', payBeforeReceipt, 2, 'window'); must(x('VN11'), 'S14', 'P2P-12', payBeforeReceipt, 2, 'window');
  must(x('KR10'), 'S14', 'P2P-05', mismatch, 4, 'window'); must(x('VN11'), 'S14', 'P2P-05', mismatch, 3, 'window');
  must(x('KR50'), 'S28', 'P2P-02', noOrderInvoice, 4, 'window'); must(x('KR40'), 'S28', 'P2P-02', noOrderInvoice, 2, 'window');
  must(x('CN12'), 'S05', 'SUB-03', cashPayment, 3, 'window'); must(x('CN12'), 'S05', 'INV-02', bigAdjustment, 4, 'window'); s05Items(x('CN12'));
  must(x('DE21'), 'S23', 'P2P-06', selfApprovedPayment, 3, 'window'); must(x('ID61'), 'S23', 'P2P-06', selfApprovedPayment, 2, 'window');
  // 어제 일어난 큰 이체는 오늘 아침 알림으로 올라와 상황판 첫 줄(베트남 송금)을 밀어낸다. 그래서 일주일보다 앞에서 고른다
  must(x('VN11'), 'S23', 'TRY-03', soloTransfer, 2, 'window', addDays(st.w.today, -7)); must(x('KR60'), 'S23', 'TRY-01', unknownAccount, 1, 'recent'); must(x('ID61'), 'S23', 'TRY-01', unknownAccount, 1, 'window');
  const watched = x('DE21').vendors.find((v) => v.name.startsWith('Vostrikon')) ?? fail('S19 거래처');
  st.w.plant('S19', 'CMP-02', 'vendors', watched.row, `${josa(watched.name, '이', '가')} 수출통제 명단에 있는 이름과 같음`);
  must(x('KR10'), 'S15', 'O2C-05', earlyRevenue, 3, 'window'); must(x('US13'), 'S15', 'O2C-05', earlyRevenue, 2, 'window');
  must(x('KR40'), 'S16', 'O2C-04', freeDiscount, 5, 'window'); must(x('US13'), 'S16', 'O2C-04', freeDiscount, 2, 'window');
  s17(st); s35(x('KR60'));
  s06(x('HQ01')); s29(st); strangeEntries(st);
  s09(st); s10(st); s24(st); safety(st);
  s03(x('KR40'), st.cast.KR40); s07(x('KR50')); s30(x('KR10'), st.cast.KR10.S30, 8, 'recent'); s30(x('VN11'), st.cast.VN11.S30, 4, 'window'); s26(st);
  must(x('VN11'), 'S37', 'HRM-03', longOvertime, 4, 'window'); must(x('KR10'), 'S37', 'HRM-03', longOvertime, 3, 'window');
  s38(st);
  must(x('KR30'), 'S37', 'CRD-08', unsettled, 4, 'window'); must(x('KR40'), 'S37', 'CRD-08', unsettled, 4, 'window');
  const chem = x('KR20');
  for (const [i, ago] of [[1, 24], [2, 51]]) {
    const sold = prevBiz(chem, addDays(st.w.today, -ago));
    const a = addAsset(chem, `업무용 승용차 신형 ${i}호`, '차량', 46_800_000 + i * 1_900_000, addDays(sold, -213), { date: sold, book: 41_200_000 + i * 1_300_000, price: 13_600_000 + i * 400_000, to: '새길중고차상사' });
    st.w.plant('S25', 'R2R-07', 'fixed_assets', a, '산 지 7개월 된 차량을 장부가액의 3분의 1에 처분');
  }
}

/** 비율형 지표의 정답. 값이 다 정해진 뒤에 부른다 */
export function plantMetrics(w: World): void {
  const kri = (id: string, entity: string, label: string, scenario = 'S36') => w.plantKri(entity, scenario, id, id, label);
  kri('INV-05', 'VN11', '두 달 사이에 두 배로 오른 불량률'); kri('R2R-08', 'KR30', '도급금액에 다가선 공사 예정원가'); kri('R2R-09', 'KR30', '늘어난 미청구공사'); kri('P2P-15', 'KR30', '늘어난 수의계약'); kri('TRY-04', 'ID61', '두 달 치에 못 미치는 현금');
  // 월초에는 지난달 결산이 늦었다고 아직 말할 수 없어, 그 앞 달에 늦게 끝낸 결산이 마지막 값이다
  const closed = diffDays(monthEnd(w.last), w.today) >= 8 ? w.last : addMonths(w.last, -1);
  for (const code of ['ID61', 'CN12']) w.plantKri(code, 'S36', 'SUB-02', 'SUB-02', '늦어진 결산', false, closed);
  kri('TRY-05', 'VN11', '낮아진 환헤지 비율'); kri('TRY-05', 'US13', '낮아진 환헤지 비율'); kri('TRY-06', 'KR30', '높은 부채비율'); kri('O2C-07', 'US13', '길어진 채권 회수일수'); kri('INV-04', 'CN12', '길어진 재고 회전일수'); kri('HRM-04', 'ID61', '한 달에 두 명 퇴사');
  kri('ITG-06', 'KR40', '늘어난 특권 계정'); kri('O2C-06', 'KR60', '그룹 물량에 기댄 매출'); kri('EHS-03', 'KR30', '휴업재해 두 건으로 오른 재해율', 'S38'); kri('SUB-04', 'US13', '반품과 할인으로 떨어진 영업이익률', 'S38');
  // 케미칼의 사고가 지난달에 났으면 그달 재해율도 함께 기준을 넘는다
  if (w.list('safety_incidents', 'KR20').some((r) => r.severity === '휴업재해' && day(r.occurred_at) <= monthEnd(w.last))) kri('EHS-03', 'KR20', '끼임 사고로 오른 재해율', 'S21');
  w.plantKri('ID61', 'S35', 'AI-TRD', 'sga_ratio', '석 달 만에 두 배가 된 판매관리비 비율', true);
  w.plantKri('VN11', 'S35', 'AI-PEER', 'entertainment_ratio', '다른 제조 법인의 네 배인 매출 대비 접대비', true);
}
