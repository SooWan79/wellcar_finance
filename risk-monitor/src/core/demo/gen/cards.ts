// 법인카드. 사람마다 자주 가는 가맹점과 금액대가 있다.
import { addDays, diffDays, monthEnd, monthOf } from '../../time.ts';
import { CARD_MEMO, MEAL_MEMO, PLACE, PLACE_MEMO, merchantsOf } from './names.ts';
import type { MerchantCategory } from './names.ts';
import { journal } from './purchase.ts';
import { Rng } from './rng.ts';
import { at, clamp, digits, money, nearBiz, nextBiz, roundTo } from './world.ts';
import type { Ctx, Rec, Staff } from './world.ts';
import type { AccountName } from './accounts.ts';

interface Kind { center: number; spread: number; max: number; hours: [number, number]; purpose: string[] }
const KIND: Partial<Record<MerchantCategory, Kind>> = {
  일반음식점: { center: 46_000, spread: 0.62, max: 230_000, hours: [11, 20], purpose: ['회의비', '복리후생비', '회의비'] }, 카페: { center: 13_500, spread: 0.55, max: 60_000, hours: [8, 17], purpose: ['회의비', '복리후생비'] }, '택시와 대중교통': { center: 15_500, spread: 0.65, max: 90_000, hours: [7, 23], purpose: ['여비교통비'] },
  주유: { center: 62_000, spread: 0.35, max: 140_000, hours: [7, 21], purpose: ['차량유지비'] }, 주차: { center: 7_500, spread: 0.7, max: 40_000, hours: [8, 21], purpose: ['차량유지비'] }, 마트: { center: 38_000, spread: 0.6, max: 190_000, hours: [9, 19], purpose: ['소모품비', '복리후생비'] }, 편의점: { center: 8_200, spread: 0.6, max: 45_000, hours: [8, 21], purpose: ['복리후생비'] },
  온라인쇼핑: { center: 52_000, spread: 0.75, max: 420_000, hours: [9, 18], purpose: ['소모품비'] }, 사무용품: { center: 37_000, spread: 0.7, max: 320_000, hours: [9, 18], purpose: ['소모품비'] }, 통신: { center: 44_000, spread: 0.4, max: 180_000, hours: [9, 18], purpose: ['통신비'] }, 소프트웨어: { center: 118_000, spread: 0.7, max: 900_000, hours: [9, 18], purpose: ['소모품비'] },
  '택배와 물류': { center: 10_500, spread: 0.5, max: 60_000, hours: [9, 18], purpose: ['통신비'] }, 숙박: { center: 124_000, spread: 0.3, max: 330_000, hours: [17, 22], purpose: ['여비교통비'] }, 항공: { center: 390_000, spread: 0.45, max: 1_900_000, hours: [9, 18], purpose: ['여비교통비'] },
};
/** 물가 차이 */
const PRICE: Record<string, number> = { KR: 1, VN: 0.62, CN: 0.75, US: 1.45, DE: 1.3, ID: 0.55, JP: 1.1 };
const CURRENCY: Record<string, string> = { KR: 'KRW', VN: 'VND', CN: 'CNY', US: 'USD', DE: 'EUR', ID: 'IDR', JP: 'JPY' };
const HABIT: Record<string, [MerchantCategory, number][]> = {
  영업: [['일반음식점', 5], ['카페', 3], ['주유', 3], ['주차', 2.5], ['택시와 대중교통', 2.5]], 총무: [['사무용품', 3], ['마트', 3], ['온라인쇼핑', 3], ['택배와 물류', 2], ['통신', 1], ['일반음식점', 1.5]], 전산: [['소프트웨어', 3], ['온라인쇼핑', 1.5], ['통신', 1.5], ['일반음식점', 2], ['카페', 1.5]],
  현장: [['일반음식점', 5], ['주유', 2], ['편의점', 2], ['카페', 1.5], ['마트', 0.8]], 사무: [['일반음식점', 5], ['카페', 3], ['택시와 대중교통', 2.5], ['택배와 물류', 0.6], ['편의점', 1]],
};
const habitOf = (s: Staff): string => (/영업|브랜드/.test(s.job) ? '영업' : /총무|경영지원/.test(s.job) ? '총무' : /전산/.test(s.job) ? '전산' : /생산|시공|현장|운송|매장|창고/.test(s.job) ? '현장' : '사무');

export interface Swipe {
  category: MerchantCategory; merchant?: string; at: string; amount: number; purpose: string; attendees?: number | null; country?: string; city?: string;
  /** 정산 메모. 업종과 쓴 시각에 맞는 말로 적는다. 비우면 memosFor가 고른다 */
  memo?: string;
  /** 출장 중에 쓴 건 */
  trip?: boolean;
  /** true면 정산하지 않은 채로 둔다 */
  open?: boolean;
  /** 이날 정산했다. 적지 않으면 쓴 뒤 2~16일 */
  settled?: string;
  receipt?: boolean; canceled?: boolean;
}
const visitKey = (s: Staff, d: string, merchant: string): string => `${s.id}|${monthOf(d)}|${merchant}`;
/** 그달에 세 번 넘게 간 곳은 빼고 고른다 */
export function pickMerchant(c: Ctx, s: Staff, d: string, list: string[]): string {
  const fresh = list.filter((m) => (c.visits.get(visitKey(s, d, m)) ?? 0) < 3);
  return c.rng.pick(fresh.length ? fresh : list);
}
/** 업종과 용도에 맞는 메모. 식당에서 쓴 건은 쓴 시각도 본다 */
function memosFor(o: Swipe): string[] {
  if (o.category !== '일반음식점') return PLACE_MEMO[o.category] ?? CARD_MEMO[o.purpose];
  const h = +o.at.slice(11, 13);
  return MEAL_MEMO[o.trip ? '출장' : h >= 22 ? '밤' : h >= 16 ? '저녁' : '낮'][o.purpose];
}
export function swipe(c: Ctx, s: Staff, o: Swipe): Rec {
  const { w, rng } = c;
  const country = o.country ?? c.country;
  const cur = CURRENCY[country];
  const day = o.at.slice(0, 10);
  const merchant = o.merchant ?? pickMerchant(c, s, day, merchantsOf(country, o.category));
  c.spent.add(`${s.id}|${day}`);
  c.visits.set(visitKey(s, day, merchant), (c.visits.get(visitKey(s, day, merchant)) ?? 0) + 1);
  const rate = w.fx.of(cur, day);
  const amount = cur === 'KRW' ? o.amount : money(cur === 'VND' || cur === 'IDR' ? roundTo(o.amount / rate, 1000) : o.amount / rate, cur);
  const online = o.category === '온라인쇼핑' || o.category === '소프트웨어' || o.category === '통신';
  const settled = o.open ? null : o.settled ?? nearBiz(c, addDays(day, rng.int(2, 16)), s.id, addDays(day, 1));
  const done = settled != null && settled <= c.until;
  return w.add('card_transactions', {
    entity_code: c.code, card_id: s.card?.card_id ?? null, emp_id: s.id, used_at: o.at, merchant_name: merchant, merchant_biz_no: merchantNo(country, merchant), merchant_category: o.category, country, city: online ? '온라인' : o.city ?? PLACE[c.code].city,
    amount, currency: cur, amount_krw: Math.round(amount * rate), approval_status: o.canceled ? '취소' : '승인', purpose: done || o.purpose === '접대비' ? o.purpose : null, memo: done ? o.memo ?? rng.pick(memosFor(o)) : null,
    attendees: o.attendees ?? null, receipt_attached: o.receipt === false ? 0 : 1, settlement_status: done ? '정산완료' : '미정산', settled_date: done ? settled : null,
  });
}
const merchantNo = (country: string, name: string): string => { const r = new Rng(7, name); return country === 'KR' ? `${r.int(100, 899)}-${digits(r, 2)}-${digits(r, 5)}` : `${country}${digits(r, 8)}`; };

function issueCard(c: Ctx, s: Staff): void {
  const row = c.w.add('cards', { entity_code: c.code, card_id: `${c.rng.int(5200, 5599)}-${digits(c.rng, 2)}**-****-${String(c.w.list('cards', c.code).length + 1).padStart(4, '0')}`, emp_id: s.id, card_type: '개인형', issued_date: String(s.row.hire_date) < c.w.start ? addDays(c.w.start, -c.rng.int(30, 900)) : addDays(String(s.row.hire_date), 10), monthly_limit_krw: 0, status: s.resign ? '해지' : s.row.status === '휴직' ? '정지' : '사용' });
  if (String(row.issued_date) < String(s.row.hire_date)) row.issued_date = addDays(String(s.row.hire_date), 10);
  row.issued_date = nearBiz(c, String(row.issued_date), s.id, String(s.row.hire_date));
  s.card = row;
}
/** 그날 쓸 수 있는 금액과 시각으로 평소 사용 한 건을 만든다 */
function usual(c: Ctx, s: Staff, category: MerchantCategory, day: string, merchant: string | undefined, place: { country?: string; city?: string } = {}, cap = Infinity): Rec {
  const k = KIND[category] as Kind;
  const country = place.country ?? c.country;
  const krw = clamp(roundTo(k.center * PRICE[country] * c.rng.factor(k.spread), 100), 1_500, Math.min(k.max * PRICE[country], cap));
  const purpose = c.rng.pick(k.purpose);
  return swipe(c, s, { category, merchant, at: at(c.rng, day, k.hours[0], k.hours[1]), amount: krw, purpose, attendees: purpose === '회의비' ? c.rng.int(2, 6) : null, receipt: krw < 45_000 && c.rng.chance(0.06) ? false : undefined, canceled: c.rng.chance(0.006), ...place, trip: !!place.city });
}

export function makeCards(c: Ctx, must: Staff[]): void {
  const { w, rng, e } = c;
  const holders = c.staff.filter((s) => must.includes(s) || c.role.exec.includes(s) || c.role.salesHead.includes(s) || c.role.sales.includes(s) || c.role.admin.includes(s) || c.role.it.includes(s) || c.role.buyHead.includes(s) || s.position === '부장' || s.job === '현장소장' || rng.chance(s.job === '영업' ? 0.6 : 0.1));
  for (const s of holders) issueCard(c, s);
  // 같은 날 같은 가맹점은 한 번만 간다
  const seen = new Set<string>();

  for (const s of holders) {
    if (s.row.status === '휴직') continue;
    const habit = HABIT[habitOf(s)].map(([k, x]) => [k, x * rng.range(0.6, 1.5)] as [MerchantCategory, number]);
    const favorite = new Map<string, string[]>();
    for (const [k] of habit) favorite.set(k, rng.shuffle(merchantsOf(c.country, k)).slice(0, k === '일반음식점' ? 4 : 2));
    const from = String(s.card?.issued_date) > w.start ? String(s.card?.issued_date) : w.start;
    const to = s.resign ? addDays(s.resign, -1) : c.until;
    const n = Math.round((Math.max(0, diffDays(from, to)) / 30) * rng.range(1.5, 3.2));
    for (let i = 0; i < n; i += 1) {
      const category = rng.weighted(habit);
      const day = addDays(from, rng.int(0, Math.max(0, diffDays(from, to))));
      const off = w.cal.isOff(c.country, day);
      // 쉬는 날에는 이동과 작은 결제만 남긴다
      if (off && !(['주유', '주차', '택시와 대중교통'].includes(category) || (category === '편의점' && rng.chance(0.3)))) continue;
      if (s.busy.has(day)) continue;
      const merchant = rng.pick(favorite.get(category) ?? [undefined as never]);
      const key = `${s.id}|${day}|${merchant}`;
      if (seen.has(key) || (c.visits.get(visitKey(s, day, merchant)) ?? 0) >= 3) continue;
      seen.add(key);
      usual(c, s, category, day, merchant, {}, off && category === '편의점' ? 40_000 : Infinity);
    }
  }
  // 출장 중 사용
  const byId = new Map(holders.map((s) => [s.id, s]));
  for (const t of w.list('business_trips', c.code)) {
    const s = byId.get(String(t.emp_id));
    if (!s) continue;
    const place = { country: String(t.country), city: String(t.city) };
    const [a, b] = [String(t.start_date), String(t.end_date)];
    if (a < String(s.card?.issued_date)) continue;
    if (place.country !== c.country) { const d = nearBiz(c, addDays(a, -rng.int(4, 9)), s.id); if (d >= w.start && d < a && !s.busy.has(d) && !c.spent.has(`${s.id}|${d}`) && d >= String(s.card?.issued_date)) usual(c, s, '항공', d, undefined); }
    // 숙박비는 떠나는 날 아침에 한 번에 낸다
    if (b > a) swipe(c, s, { category: '숙박', at: at(rng, b, 7, 10), amount: roundTo(diffDays(a, b) * 118_000 * PRICE[place.country] * rng.range(0.85, 1.2), 100), purpose: '여비교통비', ...place });
    for (let d = a; d <= b; d = addDays(d, 1)) {
      const off = w.cal.isOff(c.country, d) || w.cal.isOff(place.country, d);
      if (rng.chance(0.6)) usual(c, s, '택시와 대중교통', d, undefined, place);
      if (!off && rng.chance(0.7)) usual(c, s, '일반음식점', d, undefined, place);
    }
  }
  // 접대. 매출에 견준 규모를 정해 놓고 1인당 한도 안에서 쓴다
  const hosts = holders.filter((s) => !s.resign && s.row.status === '재직' && (habitOf(s) === '영업' || s.position === '임원') && String(s.row.hire_date) < w.start && String(s.card?.issued_date) < w.start);
  for (const m of [...w.months, monthOf(w.today)]) {
    let budget = (e.monthly_revenue * c.profile.entertain) / 100 * rng.range(0.85, 1.15) * (m === monthOf(w.today) ? Math.min(1, +c.until.slice(8, 10) / 30) : 1);
    for (let guard = 0; budget > 30_000 && guard < 200; guard += 1) {
      const s = rng.pick(hosts);
      const day = nearBiz(c, addDays(`${m}-01`, rng.int(0, +monthEnd(m).slice(8, 10) - 1)), s.id, `${m}-01`, monthEnd(m));
      if (day > c.until || s.busy.has(day)) continue;
      const merchant = pickMerchant(c, s, day, merchantsOf(c.country, '일반음식점'));
      const key = `${s.id}|${day}|${merchant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lunch = rng.chance(0.4);
      const people = rng.int(3, 8);
      const krw = Math.min(roundTo(people * rng.range(21_000, 44_000), 1000), Math.max(60_000, budget * 1.2));
      swipe(c, s, { category: '일반음식점', merchant, at: at(rng, day, lunch ? 12 : 18, lunch ? 14 : 21), amount: krw, purpose: '접대비', attendees: people });
      budget -= krw;
    }
  }
}

const POST: Record<string, AccountName> = { 접대비: '접대비', 회의비: '복리후생비', 복리후생비: '복리후생비', 여비교통비: '여비교통비', 소모품비: '소모품비', 통신비: '통신비', 차량유지비: '운반비', 교육훈련비: '교육훈련비' };
/** 카드 사용액을 달마다 용도별로 묶어 전표로 옮긴다 */
export function postCards(c: Ctx): void {
  const sums = new Map<string, number>();
  for (const t of c.w.list('card_transactions', c.code)) if (t.approval_status === '승인' && POST[String(t.purpose)]) { const k = `${monthOf(String(t.used_at))}|${POST[String(t.purpose)]}`; sums.set(k, (sums.get(k) ?? 0) + Number(t.amount_krw)); }
  for (const k of [...sums.keys()].sort()) {
    const [m, account] = k.split('|');
    if (m > c.w.last) continue;
    const d = nextBiz(c, addDays(monthEnd(m), 3));
    if (d <= c.until) journal(c, { date: monthEnd(m), entry: at(c.rng, d, 9, 18), dr: account as AccountName, cr: '미지급금', amount: sums.get(k) ?? 0, text: `${+m.slice(5)}월 법인카드 정산`, by: c.role.ledger[0].id, ok: c.role.ledgerHead[0].id });
  }
}

/** 월 한도는 평소 가장 많이 쓴 달보다 넉넉하게 준다 */
export function setCardLimits(c: Ctx): void {
  const sums = new Map<string, Map<string, number>>();
  for (const t of c.w.list('card_transactions', c.code)) { const m = sums.get(String(t.card_id)) ?? new Map<string, number>(); const k = monthOf(String(t.used_at)); m.set(k, (m.get(k) ?? 0) + Number(t.amount_krw)); sums.set(String(t.card_id), m); }
  for (const card of c.w.list('cards', c.code)) {
    if (Number(card.monthly_limit_krw) > 0) continue;
    const peak = Math.max(0, ...(sums.get(String(card.card_id))?.values() ?? []));
    card.monthly_limit_krw = Math.max(1_000_000, Math.ceil((peak * 1.2) / 500_000) * 500_000);
  }
}
