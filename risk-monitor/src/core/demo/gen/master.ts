// 부서, 임직원, 품목, 거래처, 고객, 계약 같은 기준정보
import { addDays, addMonths, diffDays, monthOf, monthStart } from '../../time.ts';
import { DEMO_ENTITIES } from '../entities.ts';
import type { DemoEntity } from '../entities.ts';
import { WATCHED_NAME } from './accounts.ts';
import { ITEMS, PLACE, SERVICE_SALES, companyNamer, customerNamer, personName } from './names.ts';
import type { ItemSpec, VendorCategory } from './names.ts';
import { Rng } from './rng.ts';
import { digits, lastSync, money, nearBiz, nextBiz, roundTo } from './world.ts';
import type { Ctx, Customer, Profile, Rec, RoleName, Staff, Vendor, World } from './world.ts';

const P = (purchase: number, cogs: number, sga: number, terms: number[], vat: number, related: number, inventoryDays: number, cashMonths: number, debtRatio: number, hedge: number | null, closeDays: number, entertain: number): Profile =>
  ({ purchase, cogs, sga, terms, vat, related, inventoryDays, cashMonths, debtRatio, hedge, closeDays, entertain });
const PROFILE: Record<string, Profile> = {
  HQ01: P(24, 46, 33, [15, 30], 10, 18, 0, 6.2, 62, null, 5, 0.021), KR10: P(52, 79, 12.5, [30, 30, 45], 10, 17, 47, 3.4, 118, 78, 5, 0.013), KR20: P(50, 77, 13, [30, 30, 45], 10, 13, 44, 3.1, 132, 74, 5, 0.013), KR30: P(54, 85, 8.5, [30, 30, 45], 10, 9, 9, 2.7, 246, null, 6, 0.014),
  KR40: P(58, 71, 24, [15, 30], 10, 6, 33, 2.9, 141, 71, 5, 0.012), KR50: P(34, 57, 30, [30, 30, 45], 10, 4, 61, 4.4, 74, 76, 6, 0.028), KR60: P(48, 82, 11, [30, 30, 45], 10, 22, 4, 2.9, 156, 73, 5, 0.013),
  VN11: P(50, 83, 8.6, [30, 30, 45], 8, 21, 43, 2.8, 149, 46, 6, 0.056), CN12: P(49, 82, 10, [30, 30, 45], 13, 19, 94, 2.9, 127, 70, 9, 0.013), US13: P(60, 80, 14, [60, 60], 0, 5, 51, 3.0, 161, 57, 6, 0.013), DE21: P(55, 78, 15, [30, 30, 45], 19, 8, 49, 3.3, 96, 77, 6, 0.012), ID61: P(46, 88, 4.1, [30, 30], 11, 14, 5, 1.7, 168, 69, 13, 0.013),
};

interface Dept { code: string; name: string; division: string; job: string; role: RoleName }
const DEPT: Record<string, Dept> = Object.fromEntries(([
  ['MGT', '경영지원팀', '관리본부', '경영지원', 'admin'], ['FIN', '재무회계팀', '관리본부', '회계', 'ledger'], ['HRD', '인사팀', '관리본부', '인사', 'hr'], ['PUR', '구매팀', '관리본부', '구매', 'buyer'], ['SAL', '영업팀', '영업본부', '영업', 'sales'], ['ITD', '정보기술팀', '관리본부', '전산', 'it'],
  ['PRD', '생산팀', '생산본부', '생산', 'field'], ['QAS', '품질팀', '생산본부', '품질', 'field'], ['RND', '연구소', '연구본부', '연구원', 'research'], ['WHS', '자재관리팀', '생산본부', '창고', 'store'], ['CON', '공사팀', '현장본부', '시공', 'field'], ['STO', '매장운영팀', '영업본부', '매장 운영', 'field'],
  ['OPS', '운영팀', '현장본부', '운송 운영', 'field'], ['STR', '전략기획팀', '경영본부', '기획', 'admin'], ['BRD', '브랜드팀', '경영본부', '브랜드', 'admin'],
] as const).map(([code, name, division, job, role]) => [code, { code, name, division, job, role }]));
/** 업종별로 나머지 인원이 가는 부서와 비중 */
const REST: Record<string, [string, number][]> = {
  MFG: [['PRD', 5], ['QAS', 1.5], ['RND', 2], ['SAL', 1.5], ['WHS', 0.6]], CHEM: [['PRD', 5], ['QAS', 1.5], ['RND', 1.5], ['SAL', 1.5]], CONST: [['CON', 7], ['SAL', 1], ['MGT', 1]], RETAIL: [['STO', 6], ['SAL', 3], ['WHS', 1]],
  PHARMA: [['PRD', 3], ['QAS', 1], ['RND', 2], ['SAL', 4]], LOGIS: [['OPS', 7], ['SAL', 1.5], ['WHS', 1]], HOLD: [['STR', 3], ['BRD', 2], ['MGT', 1]],
};

/** 이야기에 나오는 직원. 이름표로 찾는다 */
export type Cast = Record<string, Staff>;

export function makeContext(w: World, e: DemoEntity): Ctx {
  const cut = lastSync(e, w.today);
  return {
    w, e, cut, until: addDays(cut.slice(0, 10), -1), code: e.entity_code, country: e.country, rng: new Rng(w.seed, e.entity_code), staff: [], role: {} as Ctx['role'], vendors: [], customers: [], sales: [], items: [], bankAccounts: [], spent: new Set(), visits: new Map(), vendorName: companyNamer(e.country, new Rng(w.seed, `${e.entity_code}-vendor`)),
    phoneSeq: DEMO_ENTITIES.indexOf(e) * 1000, invoiceSeq: 0, profile: PROFILE[e.entity_code],
  };
}

const employeePhone = (c: Ctx): string => {
  c.phoneSeq += 1;
  const n = String(c.phoneSeq % 1000).padStart(3, '0');
  if (c.country === 'KR') return `010-0000-${String(c.phoneSeq).padStart(4, '0')}`;
  return c.country === 'US' ? `${PLACE[c.code].phone}-0${n}` : `${PLACE[c.code].phone}-000-0${n}`;
};
const officePhone = (c: Ctx): string => {
  if (c.country !== 'KR') return employeePhone(c);
  c.phoneSeq += 1;
  return `${PLACE[c.code].phone}-000-${String(c.phoneSeq).padStart(4, '0')}`;
};
export const accountNo = (c: Ctx): string => (c.country === 'KR' ? `${c.rng.int(100, 999)}-${digits(c.rng, 6)}-${digits(c.rng, 5)}` : digits(c.rng, 13));
const bizNo = (c: Ctx): string => (c.country === 'KR' ? `${c.rng.int(100, 899)}-${digits(c.rng, 2)}-${digits(c.rng, 5)}` : `${c.country}${digits(c.rng, 9)}`);
const addressOf = (c: Ctx): string => `${c.rng.pick(PLACE[c.code].address)} ${c.rng.int(3, 480)}`;

interface Draft { dept: string; position: string; job: string; role: RoleName; hire: string; resign: string | null; expat: boolean; tag?: string }

/** 임직원. 이야기에 필요한 사람은 cast에 이름을 붙여 돌려준다 */
export function makeStaff(c: Ctx): Cast {
  const { w, rng, e } = c;
  const small = e.headcount < 30;
  const drafts: Draft[] = [];
  const old = (): string => addDays(w.start, -rng.int(400, 5200));
  const put = (role: RoleName, dept: string, position: string, job: string, n = 1, tag?: string) => {
    for (let i = 0; i < n; i += 1) drafts.push({ dept, position, job, role, hire: old(), resign: null, expat: false, tag });
  };
  put('exec', 'MGT', '임원', e.entity_type === 'OVERSEAS' ? '법인장' : '본부장'); put('exec', 'MGT', '임원', '경영관리 총괄');
  put('buyHead', 'PUR', '부장', '구매팀장'); put('buyer', 'PUR', '과장', '구매 담당', small ? 2 : 4);
  put('finHead', 'FIN', '부장', '재무회계팀장'); put('payClerk', 'FIN', '대리', '지급 담당', small ? 1 : 2); put('treasury', 'FIN', '과장', '자금 담당'); put('ledger', 'FIN', '대리', '회계 담당', small ? 1 : 3);
  if (!small) { put('treasuryHead', 'FIN', '차장', '자금파트장'); put('ledgerHead', 'FIN', '차장', '결산파트장'); put('hrHead', 'HRD', '부장', '인사팀장'); }
  put('salesHead', 'SAL', '부장', '영업팀장'); put('sales', 'SAL', '대리', '영업 담당', small ? 2 : 4);
  put('store', c.code === 'KR30' ? 'CON' : c.code === 'KR60' || c.code === 'ID61' ? 'OPS' : e.industry === 'HOLD' ? 'MGT' : 'WHS', '과장', '창고 담당'); put('hr', 'HRD', '대리', '인사 담당'); put('it', 'ITD', '과장', '전산 담당', small ? 1 : 2); put('admin', 'MGT', '대리', '총무 담당');
  if (e.entity_type === 'OVERSEAS') for (const r of ['exec', 'finHead', 'salesHead'] as const) { const d = drafts.find((x) => x.role === r); if (d) d.expat = true; }
  if (c.code === 'KR30') put('field', 'CON', '차장', '현장소장', 3);

  // 나머지 인원. 그만둔 사람은 이 가운데서 나온다
  const generic = (hire: string, resign: string | null, tag?: string, deptCode?: string) => {
    const d = DEPT[deptCode ?? rng.weighted(REST[e.industry])];
    const position = rng.weighted([['사원', 42], ['대리', 27], ['과장', 19], ['차장', 9], ['부장', 3]] as const);
    drafts.push({ dept: d.code, position, job: d.job, role: d.role, hire, resign, expat: false, tag });
  };
  const resignDates: [string, string?, string?][] = [];
  const ago = (n: number) => w.cal.prev(c.country, addDays(w.today, -n));
  if (c.code === 'HQ01') resignDates.push([ago(11), 'S09', 'STR']);
  if (c.code === 'KR10') resignDates.push([ago(66), 'S26', 'RND'], [ago(43), 'S09b', 'PRD'], [ago(19), 'S09c', 'RND'], [addDays(monthStart(addMonths(lastPayMonth(w), -2)), rng.int(9, 19)), 'S10', 'PRD']);
  if (c.code === 'KR40') resignDates.push([ago(34), 'S09', 'SAL']);
  if (c.code === 'ID61') resignDates.push([`${w.last}-${String(rng.int(6, 12)).padStart(2, '0')}`], [`${w.last}-${String(rng.int(16, 24)).padStart(2, '0')}`]);
  const quota = Math.floor(e.headcount * 0.027);
  const quiet = addMonths(w.last, c.code === 'KR10' || c.code === 'KR40' ? -3 : 0);
  for (const m of w.months) {
    // 작은 법인은 한 명만 그만둬도 퇴직률이 기준을 넘으므로 이야기에 나오는 사람만 둔다
    const n = quota > 1 && m >= quiet ? 0 : rng.int(0, quota);
    for (let i = 0; i < n; i += 1) resignDates.push([addDays(monthStart(m), rng.int(2, 27))]);
  }
  for (const [d, tag, dept] of resignDates) generic(addDays(d, -rng.int(420, 3600)), d, tag, dept);
  if (c.code === 'KR60') {
    // 유령 직원 두 명. 최근 급여부터 다른 직원의 계좌로 나간다
    const from = monthStart(addMonths(lastPayMonth(w), -1));
    generic(addDays(from, 3), null, 'S10a', 'OPS'); generic(addDays(from, 9), null, 'S10b', 'OPS');
  }
  const joiners = resignDates.length;
  const active = drafts.filter((d) => !d.resign).length;
  for (let i = active; i < e.headcount; i += 1) {
    const isNew = i >= e.headcount - joiners;
    generic(isNew ? nextBiz(c, addDays(w.start, rng.int(10, Math.max(20, diffDays(w.start, w.today) - 25)))) : old(), null);
  }
  // 휴직자 한 명
  if (c.code === 'KR10' || c.code === 'KR40') { const d = drafts.findLast((x) => !x.resign && !x.tag && x.role === 'field' && x.hire < w.start); if (d) d.tag = '휴직'; }

  const cast: Cast = {};
  const names = new Set<string>();
  drafts.map((d, i) => ({ d, i })).sort((a, b) => (a.d.hire < b.d.hire ? -1 : a.d.hire > b.d.hire ? 1 : a.i - b.i)).forEach(({ d }, i) => {
    let name = personName(d.expat ? 'KR' : c.country, rng);
    while (names.has(name)) name = personName(d.expat ? 'KR' : c.country, rng);
    names.add(name);
    const id = `E${1001 + i}`;
    const row = w.add('employees', {
      entity_code: c.code, emp_id: id, emp_name: name, dept_code: d.dept, position: d.position, job: d.job, hire_date: d.hire, resign_date: d.resign, status: d.resign ? '퇴직' : d.tag === '휴직' ? '휴직' : '재직',
      bank_account: accountNo(c), phone: employeePhone(c), home_area: rng.pick(PLACE[c.code].areas), email: `${id.toLowerCase()}@${c.code.toLowerCase()}.example.com`,
    });
    const s: Staff = { id, name, dept: d.dept, position: d.position, job: d.job, row, expat: d.expat, resign: d.resign, card: null, busy: new Map() };
    c.staff.push(s);
    if (d.tag) cast[d.tag] = s;
    if (!d.resign && d.tag !== '휴직') (c.role[d.role] ??= []).push(s);
  });
  // 역할에는 오래 다닌 담당자가 앞에 오도록 직무 이름으로 다시 추린다
  const byJob = (role: RoleName, re: RegExp) => { c.role[role] = c.staff.filter((s) => !s.resign && s.row.status === '재직' && re.test(s.job)); };
  byJob('buyer', /^구매 담당/); byJob('buyHead', /구매팀장/); byJob('exec', /법인장|본부장|총괄/); byJob('payClerk', /지급 담당/); byJob('finHead', /재무회계팀장/); byJob('treasury', /자금 담당/); byJob('treasuryHead', /자금파트장/); byJob('ledger', /회계 담당/); byJob('ledgerHead', /결산파트장/);
  byJob('sales', /영업 담당/); byJob('salesHead', /영업팀장/); byJob('store', /창고 담당/); byJob('hr', /인사 담당/); byJob('hrHead', /인사팀장/); byJob('it', /전산 담당/); byJob('admin', /총무 담당/);
  if (!c.role.treasuryHead.length) c.role.treasuryHead = [c.role.exec[1]];
  if (!c.role.ledgerHead.length) c.role.ledgerHead = c.role.finHead;
  if (!c.role.hrHead.length) c.role.hrHead = [c.role.exec[0]];
  if (c.code === 'KR20') { c.role.buyer[1].row.position = '차장'; c.role.buyer[1].position = '차장'; }
  if (c.code === 'KR60') { const real = c.staff.find((s) => s.job === '운송 운영' && !s.resign && s.row.hire_date as string < w.start) as Staff; for (const k of ['S10a', 'S10b']) cast[k].row.bank_account = real.row.bank_account; cast.S10 = real; }

  const used = new Set(c.staff.map((s) => s.dept));
  for (const d of Object.values(DEPT)) if (used.has(d.code)) w.add('departments', { entity_code: c.code, dept_code: d.code, dept_name: d.name, division: d.division });
  return cast;
}

/** 급여가 나간 마지막 달. 매월 25일이 지나야 그달 급여가 있다 */
export const lastPayMonth = (w: World): string => (+w.today.slice(8, 10) > 25 ? monthOf(w.today) : w.last);

export function makeItems(c: Ctx): void {
  const base = ITEMS[c.e.industry];
  // 해외 판매법인은 본사 제품을 들여와 판다
  const trading = c.code === 'US13' || c.code === 'DE21';
  const specs: ItemSpec[] = [...(trading ? base.filter((x) => x.group === '제품').map((x): ItemSpec => ({ ...x, group: '상품' })) : []), ...base.filter((x) => !trading || (x.group !== '제품' && x.group !== '반제품' && x.group !== '원자재')), ...(SERVICE_SALES[c.e.industry] ?? [])];
  const PREFIX: Record<string, string> = { 원자재: 'RM', 부품: 'PT', 반제품: 'SF', 제품: 'FG', 상품: 'GD', 소모품: 'SP', 용역: 'SV' };
  const seq = new Map<string, number>();
  for (const spec of specs) {
    const n = (seq.get(spec.group) ?? 0) + 1;
    seq.set(spec.group, n);
    addItem(c, `${PREFIX[spec.group]}-${String(n).padStart(3, '0')}`, spec);
  }
}
export function addItem(c: Ctx, code: string, spec: ItemSpec): { code: string; spec: ItemSpec } {
  c.w.add('items', { entity_code: c.code, item_code: code, item_name: spec.name, item_group: spec.group, unit: spec.unit, std_cost_krw: spec.cost });
  const it = { code, spec };
  c.items.push(it);
  return it;
}

// ───────────── 거래처 ─────────────
const MIX: Record<string, [VendorCategory, number][]> = {
  MFG: [['부품', 5], ['원자재', 3], ['물류', 1], ['설비', 1], ['용역', 1], ['MRO', 1], ['IT', 0.6], ['광고', 0.4]], CHEM: [['원자재', 5], ['부품', 2], ['물류', 1.5], ['설비', 1.2], ['용역', 1], ['MRO', 1], ['IT', 0.5]],
  CONST: [['공사', 6], ['원자재', 3], ['설비', 1], ['물류', 0.8], ['부품', 0.8], ['MRO', 0.8], ['용역', 0.8]], RETAIL: [['원자재', 6], ['물류', 1.5], ['공사', 0.8], ['설비', 0.6], ['광고', 1.2], ['용역', 1], ['IT', 0.6], ['MRO', 0.6]],
  PHARMA: [['원자재', 4], ['부품', 2], ['용역', 1.8], ['물류', 1], ['설비', 1], ['MRO', 0.8], ['IT', 0.6]], LOGIS: [['물류', 6], ['원자재', 1], ['설비', 2], ['부품', 1], ['MRO', 1], ['용역', 0.8], ['IT', 0.5]], HOLD: [['용역', 4], ['IT', 2], ['광고', 2], ['공사', 1], ['부품', 1], ['MRO', 1]],
};
const WEIGHT: Record<VendorCategory, number> = { 원자재: 4, 부품: 3, 물류: 1.4, 설비: 0.8, 공사: 3, 용역: 0.4, MRO: 0.15, 광고: 0.5, IT: 0.35 };
const RELATED: Record<string, [string, VendorCategory]> = {
  HQ01: ['누리벨리테일', '용역'], KR10: ['누리벨로지스', '물류'], KR20: ['누리벨로지스', '물류'], KR30: ['누리벨케미칼', '원자재'], KR40: ['누리벨로지스', '물류'], KR50: ['누리벨로지스', '물류'], KR60: ['누리벨홀딩스', '용역'],
  VN11: ['누리벨전자', '부품'], CN12: ['누리벨전자', '부품'], US13: ['누리벨전자', '부품'], DE21: ['누리벨케미칼', '원자재'], ID61: ['누리벨로지스', '용역'],
};

export interface VendorSpec {
  category: VendorCategory; center: number; name?: string; cadence?: number; spread?: number; terms?: number; method?: Vendor['method']; created?: string; subcontract?: boolean; related?: boolean; status?: string; reserved?: boolean; buyer?: Staff; itemCount?: number;
  /** 품목을 정해 줄 때 */
  items?: { code: string; spec: ItemSpec }[];
}

export function addVendor(c: Ctx, s: VendorSpec): Vendor {
  const { w, rng } = c;
  const id = `V${1001 + c.vendors.length}`;
  const buyer = s.buyer ?? rng.pick(c.role.buyer);
  const created = s.created ?? nearBiz(c, addDays(w.start, -rng.int(150, 3400)), id);
  const vendorName = s.name ?? c.vendorName(s.category);
  const home = DEMO_ENTITIES.find((e) => s.related && e.entity_name === s.name);
  const row = w.add('vendors', {
    entity_code: c.code, vendor_id: id, vendor_name: vendorName, biz_no: bizNo(c), ceo_name: personName(s.related ? 'KR' : c.country, rng), country: s.related ? 'KR' : c.country, bank_name: rng.pick(PLACE[c.code].banks), bank_account: accountNo(c), account_holder: vendorName,
    address: home ? `${PLACE[home.entity_code].address[0]} 12` : addressOf(c), phone: officePhone(c), created_date: created, created_by: c.role.buyer[0].id, status: s.status ?? '정상', category: s.category, related_party: s.related ? 1 : 0, payment_terms_days: s.terms ?? rng.pick([30, 30, 45, 60]), subcontract: s.subcontract ? 1 : 0,
  });
  const pool = s.items ?? c.items.filter((i) => i.spec.category === s.category);
  const chosen = rng.shuffle(pool.length ? pool : c.items.filter((i) => i.spec.category)).slice(0, s.itemCount ?? (rng.chance(0.4) ? 2 : 1));
  const currency = c.e.currency;
  const v: Vendor = {
    id, name: vendorName, category: s.category, row, currency, terms: Number(row.payment_terms_days), method: s.method ?? '경쟁입찰', center: s.center, spread: s.spread ?? rng.range(0.1, 0.2), cadence: s.cadence ?? 28, buyer, approver: c.role.buyHead[0],
    payer: rng.pick(c.role.payClerk), payApprover: rng.weighted([[c.role.finHead[0], 5], [c.role.exec[0], 3], [c.role.exec[1], 2]]), contracts: [], reserved: s.reserved ?? false, chains: [],
    items: chosen.map((i) => ({ code: i.code, spec: i.spec, price: unitPrice(i.spec.cost * rng.range(0.93, 1.07), currency, w.fx.of(currency, w.start)) })),
  };
  c.vendors.push(v);
  return v;
}
/** 원화 표준단가를 거래 통화 단가로 바꾸고 보기 좋은 자리에서 끊는다 */
export function unitPrice(krw: number, currency: string, rate: number): number {
  const p = krw / rate;
  if (currency === 'KRW') return Math.max(1, roundTo(p, p > 100_000 ? 1000 : p > 1000 ? 10 : 1));
  if (currency === 'VND' || currency === 'IDR') return roundTo(p, p > 1_000_000 ? 1000 : 100);
  return Math.max(0.01, money(p, currency));
}

/** 정기 거래처. 매출에서 정한 매입 규모에 맞춰 건수와 금액을 나눈다 */
export function makeVendors(c: Ctx): void {
  const { rng, e } = c;
  const budget = e.monthly_revenue * (c.profile.purchase / 100);
  const [rn, rk] = RELATED[c.code];
  const relatedItems = c.code === 'US13' || c.code === 'DE21' ? c.items.filter((i) => i.spec.group === '상품') : undefined;
  const relatedCenter = c.code === 'KR10' ? 132e6 : c.code === 'HQ01' ? 64e6 : relatedItems ? budget * 0.42 : e.approval_limit_krw * 0.55;
  addVendor(c, { category: rk, name: rn, related: true, center: relatedCenter, cadence: 25, method: '단가계약', items: relatedItems, itemCount: relatedItems ? 2 : 1, terms: 45 });

  let rate = 30 / 25;
  const plan: { category: VendorCategory; cadence: number; weight: number }[] = [];
  const mix = c.code === 'US13' || c.code === 'DE21' ? MIX[e.industry].filter((x) => x[0] !== '원자재') : MIX[e.industry];
  while (rate < 20 * e.volume) {
    const category = plan.length < mix.length ? mix[plan.length][0] : rng.weighted(mix);
    const cadence = ['원자재', '부품', '공사', '물류'].includes(category) ? rng.int(13, 25) : rng.int(25, 38);
    plan.push({ category, cadence, weight: WEIGHT[category] * rng.factor(0.8) });
    rate += 30 / cadence;
  }
  // 한 거래처가 매입을 좌우하지 않게 가장 큰 몫을 누른다
  const total = plan.reduce((s, x) => s + x.weight, 0);
  for (const x of plan) x.weight = Math.min(x.weight, total * 0.16);
  const sum = plan.reduce((s, x) => s + x.weight, 0);
  const rest = budget - relatedCenter * (30 / 25);
  let small = 0;
  const bySize = [...plan].sort((a, b) => a.weight - b.weight);
  const priv = new Set(bySize.filter((x) => { small += x.weight / sum; return small < (c.code === 'KR30' ? 0.1 : 0.07); }));
  for (const x of plan) {
    const center = Math.max(600_000, (rest * x.weight) / sum / (30 / x.cadence));
    const unitBased = ['원자재', '부품', '물류'].includes(x.category);
    const sub = c.country === 'KR' && (x.category === '공사' || (c.code === 'KR10' && x.category === '부품' && rng.chance(0.45)));
    addVendor(c, { category: x.category, center, cadence: x.cadence, method: priv.has(x) ? '수의계약' : unitBased && rng.chance(0.65) ? '단가계약' : '경쟁입찰', subcontract: sub, terms: sub ? 30 : undefined });
  }
  if (c.code === 'DE21') { const v = c.vendors.filter((x) => x.method === '경쟁입찰').sort((a, b) => a.cadence - b.cadence)[0] ?? c.vendors[1]; v.name = WATCHED_NAME; v.row.vendor_name = WATCHED_NAME; v.row.account_holder = WATCHED_NAME; }
  for (const v of c.vendors) if (v.method === '단가계약') priceContracts(c, v);
}

/** 해마다 다시 맺는 단가계약. 단가는 조금씩 오른다 */
export function priceContracts(c: Ctx, v: Vendor, until?: string): void {
  const { w, rng } = c;
  const item = v.items[0];
  v.items = [item];
  let from = addDays(w.start, -rng.int(5, 330));
  let price = item.price;
  while (from <= w.today) {
    const year = addDays(`${addMonths(from, 12)}-${from.slice(8, 10) > '28' ? '28' : from.slice(8, 10)}`, -1);
    const end = until && year > until ? until : year;
    v.contracts.push(addContract(c, v, { title: `${item.spec.name} 단가계약`, contract_type: '단가계약', item_code: item.code, unit_price: price, currency: v.currency, amount_krw: roundTo(v.center * (365 / v.cadence), 1_000_000), start_date: from, end_date: end, signed_date: nearBiz(c, addDays(from, -rng.int(7, 25)), v.id, '', addDays(from, -1)) }));
    if (until && end >= until) break;
    from = addDays(end, 1);
    price = unitPrice(price * rng.range(1.005, 1.035), v.currency, 1);
  }
}
/** 곧 끝나는 계약은 자동 갱신으로 둔다. 갱신을 놓친 계약은 이야기에서만 만든다 */
export function addContract(c: Ctx, v: Vendor, r: Rec, renew?: number): Rec {
  const { w, rng } = c;
  const end = String(r.end_date);
  const soon = end >= c.until && end <= addDays(w.today, 45);
  return w.add('contracts', { entity_code: c.code, vendor_id: v.id, item_code: null, unit_price: null, ...r, auto_renew: renew ?? (soon || rng.chance(0.35) ? 1 : 0), owner_id: v.buyer.id, status: end < w.today ? '만료' : '유효' });
}

/** 발주와 묶이지 않는 일반 계약 */
export function makeGeneralContracts(c: Ctx): void {
  const { w, rng } = c;
  const service = c.vendors.filter((v) => !v.reserved && v.contracts.length === 0);
  for (const v of service) {
    if (!rng.chance(0.7)) continue;
    const start = addDays(w.start, rng.int(-300, 250));
    const type = v.category === '공사' ? '공사도급' : ['용역', '광고', 'IT', '물류'].includes(v.category) ? '용역' : '물품공급';
    addContract(c, v, { title: `${v.items[0].spec.name} 기본계약`, contract_type: type, currency: v.currency, amount_krw: roundTo(v.center * rng.int(8, 24), 1_000_000), start_date: start, end_date: addDays(start, 365 * rng.int(1, 3) - 1), signed_date: nearBiz(c, addDays(start, -rng.int(3, 20)), v.id, '', addDays(start, -1)) });
  }
}

// ───────────── 고객 ─────────────
const RELATED_CUSTOMER: Record<string, string[]> = { HQ01: ['누리벨전자', '누리벨케미칼'], KR10: ['누리벨전자 아메리카', '누리벨리테일'], KR20: ['누리벨케미칼 유럽', '누리벨건설'], KR30: ['누리벨리테일'], KR40: ['누리벨홀딩스'], KR50: ['누리벨리테일'], KR60: ['누리벨리테일', '누리벨전자', '누리벨케미칼'], VN11: ['누리벨전자'], CN12: ['누리벨전자'], US13: ['누리벨케미칼 유럽'], DE21: ['누리벨케미칼'], ID61: ['누리벨로지스'] };

export function addCustomer(c: Ctx, name: string, o: { related?: boolean; weight?: number; terms?: number; created?: string; reserved?: boolean; grade?: string } = {}): Customer {
  const { rng, w } = c;
  const id = `C${1001 + c.customers.length}`;
  const terms = o.terms ?? rng.pick(c.profile.terms);
  const row = w.add('customers', {
    entity_code: c.code, customer_id: id, customer_name: name, biz_no: bizNo(c), country: o.related ? 'KR' : c.country, created_date: o.created ?? nearBiz(c, addDays(w.start, -rng.int(200, 3200)), id), credit_limit_krw: 0, credit_grade: o.grade ?? rng.weighted([['A', 3], ['B', 4], ['C', 2]] as const),
    related_party: o.related ? 1 : 0, status: '정상', payment_terms_days: terms,
  });
  const cu: Customer = { id, row, currency: c.e.currency, terms, weight: o.weight ?? rng.range(0.5, 2.2), related: o.related ?? false, seller: rng.pick([...c.role.sales, ...c.role.sales, c.role.salesHead[0]]), reserved: o.reserved ?? false };
  c.customers.push(cu);
  return cu;
}
export function makeCustomers(c: Ctx): void {
  const next = customerNamer(c.country, c.e.industry, new Rng(c.w.seed, `${c.code}-customer`));
  for (const n of RELATED_CUSTOMER[c.code]) addCustomer(c, n, { related: true });
  const n = Math.round(6 + c.e.volume * 9);
  for (let i = 0; i < n; i += 1) addCustomer(c, next());
}

export function makeBankAccounts(c: Ctx): void {
  const banks = PLACE[c.code].banks;
  c.bankAccounts = banks.slice(0, 2).map((bank) => ({ bank, no: accountNo(c) }));
}
