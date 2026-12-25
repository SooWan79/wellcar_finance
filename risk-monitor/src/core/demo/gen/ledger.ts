// 수기 전표, 월별 재무, 고정자산, 외화 노출, 공사 진행, 내부거래 잔액
import { addDays, monthEnd, monthOf } from '../../time.ts';
import { DEMO_ENTITIES } from '../entities.ts';
import { PROJECTS } from './names.ts';
import { bankOut, journal } from './purchase.ts';
import { payDate } from './people.ts';
import { MANUAL } from './texts.ts';
import { addVendor } from './master.ts';
import { at, clamp, nearBiz, nextBiz, prevBiz, roundTo } from './world.ts';
import type { Ctx, Rec, Vendor, World } from './world.ts';

/** 끝자리가 반듯해 보이지 않는 금액 */
export const uneven = (c: Ctx, n: number): number => { const v = Math.round(n); return v % 100_000 === 0 ? v + c.rng.int(1, 99) * 731 : v; };

/** 결산 전표. 월말 날짜로 다음 달 초까지 넣고 다른 사람이 승인한다 */
export function makeManualEntries(c: Ctx): void {
  const { w, rng, e } = c;
  const usual = rng.shuffle(MANUAL).slice(0, Math.min(MANUAL.length, Math.round(6 + 4 * e.volume)));
  const by = c.role.ledger; const ok = c.role.ledgerHead[0];
  for (const m of w.months) for (const [dr, cr, text, share] of usual) {
    const end = monthEnd(m);
    const day = rng.chance(0.55) ? prevBiz(c, addDays(end, -rng.int(0, 2))) : nextBiz(c, addDays(end, rng.int(1, 4)));
    const entry = day > addDays(end, 9) || day > c.until ? prevBiz(c, end) : day;
    journal(c, { date: end, entry: at(rng, entry, 9, 19), dr, cr, amount: uneven(c, (e.monthly_revenue * share) / 100 * rng.factor(0.12)), text: `${+m.slice(5)}월 ${text}`, source: '수기', by: rng.pick(by).id, ok: ok.id });
  }
  // 달 중간에 생기는 작은 정산. 그 법인이 늘 쓰는 계정으로만 적는다
  const small = usual.filter((x) => x[1] === '미지급금');
  for (const m of [...w.months, monthOf(w.today)]) for (let i = Math.round(2 + 2 * e.volume); i > 0; i -= 1) {
    const d = nearBiz(c, addDays(`${m}-01`, rng.int(1, 25)), String(i), `${m}-01`);
    if (d > c.until) continue;
    const [dr, cr, text] = rng.pick(small.length ? small : usual);
    journal(c, { date: d, entry: at(rng, d, 9, 18), dr, cr, amount: uneven(c, clamp(1_400_000 * rng.factor(0.7), 80_000, 30_000_000)), text, source: '수기', by: rng.pick(by).id, ok: ok.id });
  }
  // 출장비 가지급금은 한 달 남짓이면 정리한다
  for (const m of [...w.months, monthOf(w.today)]) for (let i = Math.round(1 + e.volume); i > 0; i -= 1) {
    const d = nearBiz(c, addDays(`${m}-01`, rng.int(1, 25)), String(i), `${m}-01`);
    if (d > c.until) continue;
    const back = nearBiz(c, addDays(d, rng.int(9, 36)), String(i));
    journal(c, { date: d, entry: at(rng, d, 9, 18), dr: '가지급금', cr: '보통예금', amount: uneven(c, 900_000 * rng.factor(0.5)), text: `출장비 선지급 ${rng.pick(c.role.sales).name}`, source: '수기', by: by[0].id, ok: ok.id, cleared: back <= c.until ? back : null });
  }
  for (const m of w.months) {
    const d = payDate(c, m);
    const sum = w.list('payroll', c.code).filter((p) => p.month === m).reduce((s, p) => s + Number(p.gross_pay_krw), 0);
    journal(c, { date: d, dr: '급여', cr: '보통예금', amount: sum, text: `${+m.slice(5)}월 급여 지급`, by: c.role.hr[0].id, ok: c.role.hrHead[0].id });
  }
}

/** 급여, 세금, 통신비처럼 정해진 날 빠져나가는 돈. 받는 계좌는 모두 거래처로 등록돼 있다 */
export function makeAutoDebits(c: Ctx): void {
  const { w, rng } = c;
  const mk = (name: string, category: Vendor['category'], center: number) => addVendor(c, { name, category, center, reserved: true, method: '단가계약', terms: 0, related: false });
  const local = c.country === 'KR';
  const payroll = mk(local ? '급여이체 지정계좌' : 'Payroll Transfer Service', '용역', 1);
  const tax = mk(local ? '관할 세무서 납부계좌' : 'Local Tax Office', '용역', 1);
  const phone = mk(local ? '이음텔레콤 기업회선' : 'Corporate Telecom Line', 'IT', 1);
  const insurance = mk(local ? '든든손해보험' : 'Harbor Mutual Insurance', '용역', 1);
  const out = (v: Vendor, when: string, amount: number, memo: string) => { if (when < c.cut) bankOut(c, { at: when, amount, name: v.name, account: String(v.row.bank_account), memo }); };
  for (const m of [...w.months, monthOf(w.today)]) {
    const total = w.list('payroll', c.code).filter((p) => p.month === m).reduce((s, p) => s + Number(p.gross_pay_krw), 0);
    if (total) out(payroll, at(rng, payDate(c, m), 9, 11), total, `${+m.slice(5)}월 급여`);
    const taxDay = nextBiz(c, `${m}-10`);
    out(tax, at(rng, taxDay, 10, 15), c.e.monthly_revenue * 0.012 * rng.range(0.8, 1.2), '원천세 납부');
    // 새벽 자동이체는 작은 금액뿐이다
    out(phone, `${nextBiz(c, `${m}-20`)} 04:${rng.int(10, 55)}:12`, clamp(c.e.headcount * 41_000 * rng.range(0.9, 1.1), 200_000, 6_000_000), '통신요금 자동이체');
    out(insurance, `${nextBiz(c, `${m}-15`)} 04:${rng.int(10, 55)}:40`, clamp(c.e.headcount * 58_000 * rng.range(0.95, 1.05), 300_000, 7_500_000), '보험료 자동이체');
  }
  out(phone, `${c.cut.slice(0, 10)} 0${Math.min(4, +c.cut.slice(11, 13) - 1)}:21:08`, clamp(c.e.headcount * 9_000, 100_000, 900_000), '데이터 회선 자동이체');
}

// ───────────── 월별 재무 ─────────────
/** 되돌아가려는 힘이 있는 작은 흔들림 */
function wobble(c: Ctx, n: number, size: number): number[] {
  let x = 0;
  return Array.from({ length: n }, () => { x = x * 0.5 + c.rng.normal() * size; return clamp(x, -size * 2, size * 2); });
}
export interface Figures { revenue: number[]; cogs: number[]; sga: number[] }

export function monthFigures(c: Ctx): Figures {
  const { w } = c;
  const n = w.months.length;
  const sum = (table: string, date: string, m: string) => w.list(table, c.code).filter((r) => monthOf(String(r[date])) === m).reduce((s, r) => s + Number(r.amount_krw), 0);
  const revenue = w.months.map((m) => sum('ar_invoices', 'revenue_date', m) - sum('sales_returns', 'return_date', m));
  const a = wobble(c, n, 0.55); const b = wobble(c, n, 0.35);
  const cogsPct = a.map((x) => c.profile.cogs + x); const sgaPct = b.map((x) => c.profile.sga + x);
  // 미국은 반품 처리와 할인으로 마지막 달 이익률이 떨어진다
  if (c.code === 'US13') { const mean = (xs: number[]) => xs.slice(n - 7, n - 1).reduce((x, y) => x + y, 0) / 6; cogsPct[n - 1] = mean(cogsPct) + 5.4; sgaPct[n - 1] = mean(sgaPct) + 1.3; }
  // 인도네시아는 매출이 그대로인데 판매관리비가 석 달 만에 두 배가 된다. 이익률은 5%p 넘게 움직이지 않는다
  if (c.code === 'ID61') { [5.6, 7.2, 8.4].forEach((x, i) => { sgaPct[n - 3 + i] = x; }); [87.6, 87.0, 86.7].forEach((x, i) => { cogsPct[n - 3 + i] = x; }); }
  return { revenue, cogs: revenue.map((r, i) => Math.round((r * cogsPct[i]) / 100)), sga: revenue.map((r, i) => Math.round((r * sgaPct[i]) / 100)) };
}

export function makeFinancials(c: Ctx, f: Figures): void {
  const { w, rng, e } = c;
  const n = w.months.length;
  const drift = wobble(c, n, 0.05); const debtWave = wobble(c, n, 3);
  let equity = e.monthly_revenue * (e.industry === 'HOLD' ? 40 : 4.2);
  w.months.forEach((m, i) => {
    const back = n - 1 - i;
    const cost = f.cogs.slice(Math.max(0, i - 2), i + 1).reduce((s, x, k) => s + x + f.sga[Math.max(0, i - 2) + k], 0) / Math.min(3, i + 1);
    const op = f.revenue[i] - f.cogs[i] - f.sga[i];
    const net = Math.round(op * 0.76);
    equity += net * 0.6;
    const months = c.code === 'ID61' ? [1.42, 1.62, 1.8, 2.0, 2.15, 2.3][Math.min(back, 5)] : c.profile.cashMonths * (1 + drift[i]);
    const ratio = c.code === 'KR30' ? [261, 254, 247, 240, 234, 229, 224][Math.min(back, 6)] : c.profile.debtRatio + debtWave[i];
    const cash = Math.round(cost * months);
    const debt = Math.round((equity * ratio) / 100);
    const closing = nextBiz(c, addDays(monthEnd(m), c.profile.closeDays - 1));
    const close = c.code === 'CN12' ? addDays(monthEnd(m), back > 4 ? 7 : 10) : c.code === 'ID61' ? addDays(monthEnd(m), back > 5 ? 9 : back > 2 ? 12 : 14) : closing > addDays(monthEnd(m), 7) ? addDays(monthEnd(m), 7) : closing;
    const receivable = c.sales.filter((s) => String(s.ar.revenue_date) <= monthEnd(m) && !(s.ar.collected_date && String(s.ar.collected_date) <= monthEnd(m))).reduce((s, x) => s + Number(x.ar.amount_krw), 0);
    const stock = w.list('inventory_balances', c.code).filter((r) => r.month === m).reduce((s, r) => s + Number(r.value_krw), 0);
    const currentDebt = Math.round(Math.min(debt * 0.62, cost * 2.2));
    w.add('monthly_financials', {
      entity_code: c.code, month: m, revenue_krw: Math.round(f.revenue[i]), cogs_krw: f.cogs[i], sga_krw: f.sga[i], operating_profit_krw: op, net_income_krw: net, current_assets_krw: Math.round(cash + receivable + stock + cost * 0.15 * rng.range(0.9, 1.1)), current_liabilities_krw: currentDebt,
      total_liabilities_krw: debt, equity_krw: Math.round(equity), cash_krw: cash, closed_date: close <= c.until ? close : null,
    });
  });
}

const ASSETS: Record<string, [string, string, number][]> = {
  기본: [['업무용 승용차', '차량', 38_000_000], ['회의실 영상장비', '비품', 14_000_000], ['사무용 가구', '비품', 26_000_000], ['회계 프로그램 사용권', '소프트웨어', 45_000_000]],
  생산: [['조립 설비', '기계장치', 640_000_000], ['검사 장비', '기계장치', 280_000_000], ['지게차', '차량', 42_000_000], ['공장동', '건물', 5_200_000_000], ['공조 설비', '기계장치', 190_000_000]],
  운송: [['화물차', '차량', 128_000_000], ['지게차', '차량', 42_000_000], ['창고동', '건물', 2_900_000_000], ['하역 장비', '기계장치', 175_000_000]],
};
export function addAsset(c: Ctx, name: string, category: string, cost: number, acquired: string, sold?: { date: string; book: number; price: number; to: string }): Rec {
  const months = Math.max(0, (+c.w.today.slice(0, 4) - +acquired.slice(0, 4)) * 12 + +c.w.today.slice(5, 7) - +acquired.slice(5, 7));
  const life = category === '건물' ? 360 : category === '차량' ? 72 : 96;
  const book = sold ? sold.book : roundTo(cost * Math.max(0.05, 1 - months / life), 1000);
  const id = `FA-${String(c.w.list('fixed_assets', c.code).length + 1).padStart(4, '0')}`;
  return c.w.add('fixed_assets', { entity_code: c.code, asset_id: id, asset_name: name, category, acquired_date: acquired, acquired_cost_krw: cost, book_value_krw: book, disposed_date: sold?.date ?? null, disposal_price_krw: sold?.price ?? null, disposed_to: sold?.to ?? null, approved_by: c.role.exec[1].id });
}
export function makeAssets(c: Ctx): void {
  const { w, rng, e } = c;
  const kinds = [...ASSETS.기본, ...(e.industry === 'LOGIS' ? ASSETS.운송 : ['HOLD', 'RETAIL'].includes(e.industry) || ['US13', 'DE21'].includes(c.code) ? [] : ASSETS.생산)];
  for (const [name, category, cost] of kinds) for (let i = rng.int(1, 3); i > 0; i -= 1) {
    const price = roundTo(cost * rng.range(0.8, 1.25), 10_000);
    const acquired = nearBiz(c, addDays(w.start, -rng.int(-300, 1500)), `${name}|${i}`);
    if (acquired <= c.until) addAsset(c, `${name} ${i}호`, category, price, acquired);
  }
  // 오래 쓴 자산은 장부가액 가까이에 판다
  for (let i = rng.int(1, 2); i > 0; i -= 1) {
    const d = nearBiz(c, addDays(w.start, rng.int(20, 360)), String(i));
    const book = roundTo(rng.range(4, 16) * 1_000_000, 1000);
    if (d <= c.until) addAsset(c, `업무용 승용차 구형 ${i}호`, '차량', 36_000_000, nearBiz(c, addDays(d, -rng.int(1200, 1900)), String(i)), { date: d, book, price: roundTo(book * rng.range(0.82, 1.15), 10_000), to: c.country === 'KR' ? '새길중고차상사' : 'Used Vehicle Dealer' });
  }
}

const EXPOSURE: Record<string, [string, number][]> = { KR10: [['USD', 0.42], ['EUR', 0.08], ['VND', 0.05]], KR20: [['USD', 0.31], ['EUR', 0.17]], KR40: [['USD', 0.05], ['CNY', 0.09]], KR50: [['USD', 0.12]], KR60: [['USD', 0.07]], VN11: [['USD', 0.55]], CN12: [['USD', 0.4]], US13: [['KRW', 0.45], ['EUR', 0.06]], DE21: [['USD', 0.3], ['KRW', 0.2]], ID61: [['USD', 0.22]] };
export function makeExposures(c: Ctx): void {
  const { w, rng, e } = c;
  const n = w.months.length;
  w.months.forEach((m, i) => {
    const back = n - 1 - i;
    // 베트남과 미국은 선물환을 새로 맺지 않아 헤지 비율이 내려왔다
    const ratio = c.code === 'VN11' ? [45, 47, 52, 58, 64, 69, 72][Math.min(back, 6)] : c.code === 'US13' ? [54.5, 56, 59, 63, 68, 71][Math.min(back, 5)] : (c.profile.hedge ?? 0) + rng.range(-3.5, 3.5);
    for (const [currency, share] of EXPOSURE[c.code] ?? []) {
      const exposure = roundTo(e.monthly_revenue * share * 1.6 * rng.range(0.92, 1.08), 100_000);
      w.add('fx_exposures', { entity_code: c.code, month: m, currency, exposure_krw: exposure, hedged_krw: Math.round((exposure * ratio) / 100) });
    }
  });
}

/** 건설의 공사별 진행. 가장 큰 공사는 예정원가가 도급금액 턱밑까지 올라간다 */
export function makeProjects(c: Ctx): void {
  if (c.code !== 'KR30') return;
  const { w, rng } = c;
  const n = w.months.length;
  PROJECTS.forEach((name, k) => {
    const contract = roundTo(rng.range(34, 92) * 1e9, 100_000_000);
    const length = rng.int(24, 32);
    const begin = -rng.int(2, 9) + (k > 5 ? 5 : 0);
    const planned = rng.range(83.5, 88.5);
    let est = contract * (planned / 100);
    w.months.forEach((m, i) => {
      const age = i - begin;
      if (age < 0) return;
      const back = n - 1 - i;
      const pct = k === 0 ? [98.1, 97.0, 95.4, 93.5, 91.2, 89.6][Math.min(back, 5)] : Math.min(90.6, planned + age * 0.12);
      est = roundTo((contract * pct) / 100, 1_000_000);
      const x = Math.min(0.985, (age + 1) / length);
      const progress = Math.round(x * x * (3 - 2 * x) * 1000) / 10; // 처음과 끝은 느리고 가운데가 빠르다
      const revenue = Math.round((contract * progress) / 100);
      const open = [16.2, 15.1, 13.6, 12.4, 11.2, 10.4, 9.2, 8.8][Math.min(back, 7)] * (k % 2 ? 0.9 : 1.08);
      w.add('project_monthly', { entity_code: c.code, project_code: `PJ-${String(k + 1).padStart(2, '0')}`, project_name: name, month: m, contract_amount_krw: contract, est_total_cost_krw: est, cost_to_date_krw: Math.round((est * progress) / 100), revenue_to_date_krw: revenue, billed_to_date_krw: Math.round(revenue * (1 - open / 100)), progress_pct: progress });
    });
  });
}

/** 상위 법인과 주고받는 돈. 같은 금액을 양쪽 장부에 적는다. [채권을 가진 쪽, 채무를 진 쪽, 월 매출 대비 크기] */
const INTERCOMPANY: [string, string, number][] = [
  ['HQ01', 'KR10', 0.012], ['HQ01', 'KR20', 0.012], ['HQ01', 'KR30', 0.01], ['HQ01', 'KR40', 0.01], ['HQ01', 'KR50', 0.01], ['HQ01', 'KR60', 0.012], ['VN11', 'KR10', 0.18], ['CN12', 'KR10', 0.16], ['KR10', 'VN11', 0.21], ['KR10', 'CN12', 0.2], ['KR10', 'US13', 0.52], ['KR20', 'DE21', 0.41], ['KR60', 'ID61', 0.12], ['KR60', 'KR40', 0.02],
];
export function makeIntercompany(w: World, rngOf: (code: string) => Ctx): void {
  for (const [a, b, share] of INTERCOMPANY) {
    const lower = DEMO_ENTITIES.find((e) => e.entity_code === (DEMO_ENTITIES.find((x) => x.entity_code === b)?.parent_code === a ? b : a)) ?? DEMO_ENTITIES[0];
    const { rng } = rngOf(a);
    for (const m of w.months) {
      const amount = Math.round(lower.monthly_revenue * share * rng.range(0.9, 1.1));
      w.add('intercompany_balances', { entity_code: a, month: m, counterparty_code: b, side: '채권', amount_krw: amount });
      w.add('intercompany_balances', { entity_code: b, month: m, counterparty_code: a, side: '채무', amount_krw: amount });
    }
  }
}
