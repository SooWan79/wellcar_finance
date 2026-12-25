// 월말 재고, 재고 조정, 생산, 품질 클레임
import { addDays, monthEnd, monthOf } from '../../time.ts';
import { PLACE } from './names.ts';
import { Rng } from './rng.ts';
import { at, bizDays, clamp, isWorkday, nearBiz, roundTo } from './world.ts';
import type { Ctx, Rec } from './world.ts';

const STOCKED = ['원자재', '부품', '반제품', '제품', '상품', '소모품'];
const warehouses = (c: Ctx): string[] => {
  const site = PLACE[c.code].sites.map((x) => (/창고|센터|저장소|Warehouse|Lager/.test(x) ? x : `${x} 창고`));
  return c.e.industry === 'CONST' ? ['현장 자재창고'] : c.e.industry === 'LOGIS' ? [site[0]] : site.slice(0, 2);
};
export const mainWarehouse = (c: Ctx): string => warehouses(c)[0];

/** 재고 회전일수의 달별 목표. 쑤저우는 여섯 달 사이에 크게 늘어난다 */
function targetDays(c: Ctx, i: number): number {
  const base = c.profile.inventoryDays;
  const back = c.w.months.length - 1 - i;
  if (c.code === 'CN12') return [105, 101, 95, 87, 79, 72, 67, 64][Math.min(back, 7)];
  return base * c.rng.range(0.95, 1.05);
}

/** 따로 넣은 재고(움직이지 않는 재고, 음수 재고)까지 더해 목표 회전일수에 맞춘다 */
export function makeInventory(c: Ctx, cogs: number[]): void {
  const { w, rng } = c;
  if (!c.profile.inventoryDays) return;
  const items = c.items.filter((i) => STOCKED.includes(i.spec.group) && !i.spec.name.startsWith('단종'));
  const weight = new Map(items.map((i) => [i.code, rng.factor(0.5) * (i.spec.group === '소모품' ? 0.15 : 1)]));
  const total = items.reduce((s, i) => s + (weight.get(i.code) ?? 0), 0);
  const places = warehouses(c);
  w.months.forEach((m, i) => {
    const near = cogs.slice(Math.max(0, i - 2), i + 1);
    const three = (near.reduce((s, x) => s + x, 0) / near.length) * 3;
    const extra = w.list('inventory_balances', c.code).filter((r) => r.month === m).reduce((s, r) => s + Number(r.value_krw), 0);
    const goal = (targetDays(c, i) / 90) * three - extra;
    const factors = items.map(() => rng.factor(0.07));
    const norm = items.reduce((s, it, k) => s + (weight.get(it.code) ?? 0) * factors[k], 0);
    items.forEach((it, k) => {
      const value = (goal * (weight.get(it.code) ?? 0) * factors[k]) / norm;
      const spread = places.length > 1 && (weight.get(it.code) ?? 0) / total > 0.05 ? [0.62, 0.38] : [1];
      spread.forEach((share, j) => {
        const qty = Math.max(1, Math.round((value * share) / it.spec.cost));
        w.add('inventory_balances', { entity_code: c.code, month: m, item_code: it.code, warehouse: places[j], qty, value_krw: qty * it.spec.cost, last_movement_date: nearBiz(c, addDays(monthEnd(m), -rng.int(0, 16)), `${it.code}|${j}`, '', monthEnd(m)) });
      });
    });
  });
}

const REASONS = ['실사차이', '실사차이', '파손', '폐기', '샘플', '단위오류'];
/** 재고가 늘 수 없는 사유 */
const ONLY_OUT = ['파손', '폐기', '샘플'];
export function adjust(c: Ctx, item: { code: string; spec: { cost: number } }, date: string, krw: number, reason: string, approver = c.role.exec[1]): Rec {
  const qty = Math.trunc(krw / item.spec.cost);
  return c.w.add('inventory_adjustments', { entity_code: c.code, adj_date: date, item_code: item.code, warehouse: mainWarehouse(c), qty_diff: qty, value_krw: qty * item.spec.cost, reason, created_by: c.role.store[0].id, approved_by: approver.id });
}
export function makeAdjustments(c: Ctx): void {
  const { w, rng, e } = c;
  if (!c.profile.inventoryDays) return;
  const items = c.items.filter((i) => STOCKED.includes(i.spec.group) && !i.spec.name.startsWith('단종') && i.spec.cost < 2_000_000);
  for (const m of [...w.months, monthOf(w.today)]) for (let i = Math.round(1.6 * e.volume + rng.range(0, 1.5)); i > 0; i -= 1) {
    const d = nearBiz(c, addDays(`${m}-01`, rng.int(0, 27)), String(i), `${m}-01`);
    const it = rng.pick(items);
    const value = clamp(1_900_000 * rng.factor(0.8), 2 * it.spec.cost, 14_000_000);
    if (d > c.until) continue;
    const down = rng.chance(0.76);
    const reason = rng.pick(REASONS);
    adjust(c, it, d, down || ONLY_OUT.includes(reason) ? -value : value, reason);
  }
}

const LINES: Record<string, string[]> = { KR10: ['1라인', '2라인', '3라인'], KR20: ['합성 1호기', '합성 2호기'], KR50: ['정제 라인', '주사제 라인'], VN11: ['A라인', 'B라인', 'C라인'], CN12: ['조립 1라인', '조립 2라인'] };
const DEFECT: Record<string, number> = { KR10: 1.7, KR20: 1.5, KR50: 1.2, VN11: 2.3, CN12: 2.1 };
/** 생산 실적. 베트남은 마지막 두 달에 불량이 두 배로 늘어난다 */
export function makeProduction(c: Ctx): void {
  const { w, rng } = c;
  const lines = LINES[c.code];
  if (!lines) return;
  const products = c.items.filter((i) => i.spec.group === '제품');
  for (let d = w.start; d <= c.until; d = addDays(d, 1)) {
    if (!isWorkday(c, d)) continue;
    const m = monthOf(d);
    const back = m > w.last ? -1 : w.months.length - 1 - w.months.indexOf(m);
    const rate = c.code === 'VN11' && back <= 1 ? (back === 1 ? 3.9 : back === 0 ? 5.6 : 5.4) : DEFECT[c.code];
    for (const line of lines) {
      if (!rng.chance(0.36)) continue;
      const it = products[(lines.indexOf(line) + rng.int(0, 1)) % products.length];
      const planned = roundTo((c.e.monthly_revenue / it.spec.cost / 55) * rng.range(0.8, 1.2), 10);
      const made = Math.round(planned * rng.range(0.95, 1.01));
      const bad = Math.round(made * (rate / 100) * rng.range(0.85, 1.15));
      w.add('production_orders', { entity_code: c.code, prod_date: d, item_code: it.code, line, planned_qty: planned, good_qty: made - bad, defect_qty: bad });
    }
  }
}

export function makeClaims(c: Ctx): void {
  const { w, rng, e } = c;
  if (e.industry === 'HOLD') return;
  const pool = c.items.filter((i) => ['제품', '상품'].includes(i.spec.group) || (i.spec.group === '용역' && !i.spec.category));
  for (const m of [...w.months, monthOf(w.today)]) for (let i = rng.int(0, Math.ceil(e.volume)); i > 0; i -= 1) {
    const d = nearBiz(c, addDays(`${m}-01`, rng.int(0, 27)), String(i), `${m}-01`);
    if (d > c.until) continue;
    w.add('quality_claims', { entity_code: c.code, claim_date: d, customer_id: rng.pick(c.customers).id, item_code: rng.pick(pool).code, claim_amount_krw: roundTo(clamp(3_400_000 * rng.factor(0.7), 200_000, 40_000_000), 10_000), cause: rng.pick(['외관 흠집', '성능 미달', '수량 부족', '포장 파손', '납기 지연']), status: d > addDays(w.today, -25) ? rng.pick(['접수', '조사중']) : rng.weighted([['보상완료', 5], ['기각', 2]] as const) });
  }
}

/** 안전사고와 정기 점검 */
export function makeSafety(c: Ctx): void {
  const { w, rng, e } = c;
  const sites = PLACE[c.code].sites;
  const risky = ['MFG', 'CHEM', 'CONST', 'PHARMA', 'LOGIS'].includes(e.industry) && !['US13', 'DE21'].includes(c.code);
  if (risky) for (const m of [...w.months, monthOf(w.today)]) {
    if (!rng.chance(e.industry === 'CONST' ? 0.75 : 0.45)) continue;
    const d = nearBiz(c, addDays(`${m}-01`, rng.int(0, 27)), '사고', `${m}-01`);
    if (d > c.until) continue;
    const near = rng.chance(0.6);
    addIncident(c, at(rng, d, 9, 18), rng.pick(sites), near ? '아차사고' : '경상', near ? 0 : rng.int(0, 2), rng.pick(['추락', '끼임', '충돌', '넘어짐', '전기']));
  }
  for (const site of sites) for (const m of [...w.months, monthOf(w.today)]) {
    // 사업장마다 점검하는 날이 다르다
    const planned = nearBiz(c, addDays(`${m}-01`, new Rng(w.seed, `${c.code}|${site}`).int(3, 20)), site, `${m}-01`);
    // 연휴가 끼어도 엿새 안에는 끝낸다. 이레를 넘기면 미뤄진 점검으로 걸린다
    const days = bizDays(c, planned, addDays(planned, 6));
    const done = days[Math.min(rng.int(0, 3), days.length - 1)];
    // 예정일이 지나면 며칠 안에 끝낸다. 아직 며칠 안 지난 점검만 남아 있다
    const finished = done <= c.until;
    w.add('safety_inspections', { entity_code: c.code, site, planned_date: planned, done_date: finished ? done : null, inspector_id: c.role.admin[0].id, findings: finished ? rng.weighted([[0, 4], [1, 3], [2, 2], [4, 1]] as const) : null });
  }
}
export function addIncident(c: Ctx, when: string, site: string, severity: string, lost: number, cause: string): Rec {
  const age = c.until >= addDays(when.slice(0, 10), 40) ? '완료' : c.until >= addDays(when.slice(0, 10), 12) ? '개선중' : '조사중';
  const reported = addDays(when.slice(0, 10), 1);
  return c.w.add('safety_incidents', { entity_code: c.code, occurred_at: when, site, severity, lost_days: lost, cause, reported_date: reported > c.until ? when.slice(0, 10) : reported, status: age });
}
