// 만드는 동안 메모리에 두는 자료. 다 만든 뒤 번호를 날짜순으로 매기고 한꺼번에 넣는다.
import type { SqlValue } from '../../db/types.ts';
import { TABLE, TABLES } from '../../dict/tables.ts';
import { addDays, addMonths, monthOf, monthStart, monthsBetween } from '../../time.ts';
import type { DemoEntity } from '../entities.ts';
import { Calendar, Rates } from './calendar.ts';
import type { ItemSpec, VendorCategory } from './names.ts';
import { Rng } from './rng.ts';

export type Rec = Record<string, SqlValue>;

/** 거래 표의 번호 모양. 만들 때는 임시 번호를 쓰고 마지막에 날짜순으로 바꾼다 */
const NUMBERED: Record<string, { col: string; date: string; prefix: string }> = {
  vendor_changes: { col: 'change_id', date: 'changed_at', prefix: 'VC' }, purchase_orders: { col: 'po_no', date: 'po_date', prefix: 'PO' }, goods_receipts: { col: 'gr_no', date: 'gr_date', prefix: 'GR' },
  ap_invoices: { col: 'invoice_id', date: 'posting_date', prefix: 'AP' }, payments: { col: 'payment_id', date: 'paid_at', prefix: 'PM' }, sales_orders: { col: 'so_no', date: 'so_date', prefix: 'SO' },
  ar_invoices: { col: 'ar_id', date: 'revenue_date', prefix: 'AR' }, sales_returns: { col: 'return_id', date: 'return_date', prefix: 'RT' }, journal_entries: { col: 'je_no', date: 'entry_at', prefix: 'JE' },
  inventory_adjustments: { col: 'adj_id', date: 'adj_date', prefix: 'AD' }, production_orders: { col: 'prod_no', date: 'prod_date', prefix: 'WO' }, quality_claims: { col: 'claim_id', date: 'claim_date', prefix: 'QC' },
  bank_transactions: { col: 'txn_id', date: 'txn_at', prefix: 'BK' }, leaves: { col: 'leave_id', date: 'start_date', prefix: 'LV' }, business_trips: { col: 'trip_id', date: 'start_date', prefix: 'BT' },
  card_transactions: { col: 'txn_id', date: 'used_at', prefix: 'CT' }, access_logs: { col: 'log_id', date: 'accessed_at', prefix: 'LG' }, contracts: { col: 'contract_no', date: 'start_date', prefix: 'CN' },
  safety_incidents: { col: 'incident_id', date: 'occurred_at', prefix: 'SI' }, safety_inspections: { col: 'inspection_id', date: 'planned_date', prefix: 'SP' },
};

export interface Truth { entity: string; scenario: string; indicator: string; type: string; id: () => string; label: string; aiOnly: boolean }

export class World {
  readonly seed: number;
  readonly today: string;
  /** 자료가 시작하는 날 */
  readonly start: string;
  /** 끝난 달 14개 */
  readonly months: string[];
  /** 마지막으로 끝난 달 */
  readonly last: string;
  readonly cal: Calendar;
  readonly fx: Rates;
  readonly rows = new Map<string, Rec[]>();
  readonly truth: Truth[] = [];
  #dropped = new Set<Rec>();
  #n = 0;

  constructor(seed: number, today: string) {
    this.seed = seed;
    this.today = today;
    this.start = monthStart(addMonths(monthOf(today), -14));
    this.last = addMonths(monthOf(today), -1);
    this.months = monthsBetween(this.start, this.last);
    this.cal = new Calendar(+this.start.slice(0, 4) - 1, +today.slice(0, 4) + 1);
    this.fx = new Rates(seed, addMonths(monthOf(this.start), -1), monthOf(today));
  }

  add(table: string, row: Rec): Rec {
    const n = NUMBERED[table];
    if (n) { this.#n += 1; row[n.col] = `~${this.#n}`; }
    const list = this.rows.get(table);
    if (list) list.push(row); else this.rows.set(table, [row]);
    return row;
  }
  drop(row: Rec | null | undefined): void { if (row) this.#dropped.add(row); }
  isDropped(row: Rec): boolean { return this.#dropped.has(row); }
  /** 지우지 않은 행 */
  list(table: string, entity?: string): Rec[] {
    return (this.rows.get(table) ?? []).filter((r) => !this.#dropped.has(r) && (entity == null || r.entity_code === entity));
  }
  /** 비율형 지표나 월 흐름의 정답 */
  plantKri(entity: string, scenario: string, indicator: string, name: string, label: string, aiOnly = false, month = this.last): void {
    this.truth.push({ entity, scenario, indicator, type: 'kri', id: () => `${name}:${month}`, label, aiOnly });
  }
  /** 심은 건의 정답을 남긴다. 번호는 마지막에 정해지므로 행을 기억해 둔다 */
  plant(scenario: string, indicator: string, table: string, row: Rec, label: string, aiOnly = false): void {
    const keys = TABLE[table].key.filter((k) => k !== 'entity_code');
    this.truth.push({ entity: String(row.entity_code), scenario, indicator, type: table, id: () => keys.map((k) => row[k]).join('|'), label, aiOnly });
  }

  /** 거래 번호를 법인마다 날짜순으로 매기고, 그 번호를 가리키는 열도 함께 바꾼다 */
  number(): void {
    const final = new Map<SqlValue, string>();
    for (const [table, n] of Object.entries(NUMBERED)) {
      const rows = this.list(table);
      const order = rows.map((r, i) => ({ r, i, k: `${r.entity_code}|${r[n.date]}` })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i));
      const seq = new Map<string, number>();
      for (const { r } of order) {
        const ym = String(r[n.date]).slice(2, 7).replace('-', '');
        const k = `${r.entity_code}|${ym}`;
        const s = (seq.get(k) ?? 0) + 1;
        seq.set(k, s);
        const id = `${n.prefix}${ym}-${String(s).padStart(4, '0')}`;
        final.set(r[n.col], id);
      }
      this.rows.set(table, order.map((x) => x.r));
    }
    const owner = new Map(Object.entries(NUMBERED).map(([t, n]) => [`${t}.${n.col}`, t]));
    for (const t of TABLES) {
      const cols = t.columns.filter((c) => (c.ref && owner.has(c.ref)) || NUMBERED[t.name]?.col === c.name || (t.name === 'journal_entries' && c.name === 'ref_no')).map((c) => c.name);
      if (!cols.length) continue;
      for (const r of this.rows.get(t.name) ?? []) for (const c of cols) if (typeof r[c] === 'string' && (r[c] as string).startsWith('~')) r[c] = final.get(r[c]) ?? null;
    }
  }
}

export interface Staff { id: string; name: string; dept: string; position: string; job: string; row: Rec; expat: boolean; resign: string | null; card: Rec | null; busy: Map<string, { kind: 'leave' | 'trip'; country?: string; city?: string }> }

export interface VendorItem { code: string; spec: ItemSpec; price: number }
export interface Vendor {
  id: string; name: string; category: VendorCategory; row: Rec; items: VendorItem[]; currency: string; terms: number;
  method: '경쟁입찰' | '수의계약' | '단가계약';
  /** 평소 한 건 금액(원, 부가세 제외)과 흔들림 */
  center: number; spread: number;
  /** 평소 발주 간격(일) */
  cadence: number;
  buyer: Staff; approver: Staff; payer: Staff; payApprover: Staff;
  contracts: Rec[];
  /** 이야기에 쓰려고 따로 둔 거래처. 정기 발주를 만들지 않는다 */
  reserved: boolean;
  chains: Chain[];
}
/** 발주에서 지급까지 한 묶음 */
export interface Chain { v: Vendor; po: Rec | null; gr: Rec | null; inv: Rec | null; pay: Rec | null; bank: Rec | null; invJe: Rec | null; payJe: Rec | null; used: boolean }

export interface Customer { id: string; row: Rec; currency: string; terms: number; weight: number; related: boolean; seller: Staff; reserved: boolean }
export interface Sale { so: Rec; ar: Rec; receipt: Rec | null; je: Rec; used: boolean }

/** 한 법인을 만드는 동안 함께 쓰는 것 */
export interface Ctx {
  w: World; e: DemoEntity; code: string; country: string; rng: Rng;
  /** 마지막으로 자료를 받은 때(그 나라 시각). 이보다 뒤에 생긴 일은 자료에 없다 */
  cut: string;
  /** 하루가 온전히 담긴 마지막 날. 평소 거래는 이날까지만 만든다 */
  until: string;
  staff: Staff[];
  /** 담당 업무별 직원 */
  role: Record<RoleName, Staff[]>;
  vendors: Vendor[]; customers: Customer[]; sales: Sale[];
  items: { code: string; spec: ItemSpec }[];
  bankAccounts: { bank: string; no: string }[];
  /** 카드를 쓴 '사번|날짜'. 심는 건이 평소 사용과 부딪히지 않게 한다 */
  spent: Set<string>;
  /** '사번|월|가맹점'마다 결제한 횟수. 한 곳에 몰려 보이지 않게 한다 */
  visits: Map<string, number>;
  vendorName: (k: VendorCategory) => string;
  phoneSeq: number;
  invoiceSeq: number;
  profile: Profile;
}
export type RoleName = 'buyer' | 'buyHead' | 'exec' | 'payClerk' | 'finHead' | 'treasury' | 'treasuryHead' | 'ledger' | 'ledgerHead' | 'sales' | 'salesHead' | 'store' | 'hr' | 'hrHead' | 'it' | 'admin' | 'field' | 'research';

/** 업종과 법인의 숫자 성격 */
export interface Profile {
  /** 매출 대비 매입, 매출원가, 판매관리비(%) */
  purchase: number; cogs: number; sga: number;
  /** 매출채권 회수 조건(일) 후보 */
  terms: number[];
  vat: number;
  related: number;
  inventoryDays: number;
  cashMonths: number;
  debtRatio: number;
  hedge: number | null;
  closeDays: number;
  /** 매출 대비 접대비(%) */
  entertain: number;
}

/** 날마다 이 시각(한국)에 자료를 받는다. 한 곳은 오늘 새벽에 실패해 어제 받은 것이 마지막이다 */
export const SYNC_TIME = '05:00';
export const SYNC_FAILED = 'CN12';
export const lastSync = (e: DemoEntity, today: string): string =>
  // 스웨덴 표기가 '2026-12-24 12:00:00' 모양이다
  new Date(`${e.entity_code === SYNC_FAILED ? addDays(today, -1) : today}T${SYNC_TIME}:00+09:00`).toLocaleString('sv-SE', { timeZone: e.timezone });

export const isWorkday = (c: Ctx, d: string): boolean => !c.w.cal.isOff(c.country, d);
export const nextBiz = (c: Ctx, d: string): string => c.w.cal.next(c.country, d);
export const prevBiz = (c: Ctx, d: string): string => c.w.cal.prev(c.country, d);
export const bizDays = (c: Ctx, from: string, to: string): string[] => c.w.cal.between(c.country, from, to);
/**
 * 뽑은 날이 쉬는 날이면 앞뒤 사흘 안의 근무일로 옮긴다. 늘 다음 근무일로 미루면 월요일에, 앞 근무일로 당기면 금요일에 몰린다.
 * 어느 날로 갈지는 날짜와 key가 정하므로 난수를 더 뽑지 않는다. from과 to를 주면 그 사이에서 고른다. to가 없으면 받은 자료의 끝을 넘는 날은 넘은 채로 두어 부른 쪽이 거르게 한다.
 */
export function nearBiz(c: Ctx, d: string, key: string, from = '', to?: string): string {
  const next = nextBiz(c, d);
  if (next === d || (!to && next > c.until)) return next;
  const end = to ?? c.until;
  const [a, b] = [addDays(d, -3), addDays(d, 3)];
  const days = bizDays(c, a > from ? a : from, b < end ? b : end);
  if (days.length) return new Rng(c.w.seed, `${c.code}|${key}|${d}`).pick(days);
  return next <= end ? next : prevBiz(c, d);
}
/** 근무일로 세어 n일 뒤 */
export const bizAfter = (c: Ctx, d: string, n: number): string => bizDays(c, d, addDays(d, 20))[n];

const two = (n: number): string => String(n).padStart(2, '0');
/** 그날 from시부터 to시 전까지의 아무 때 */
export const at = (rng: Rng, date: string, from: number, to: number): string => {
  const s = rng.int(from * 3600, to * 3600 - 1);
  return `${date} ${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
export const plusMinutes = (ts: string, min: number): string => {
  const t = +ts.slice(11, 13) * 60 + +ts.slice(14, 16) + min;
  return `${addDays(ts.slice(0, 10), Math.floor(t / 1440))} ${two(Math.floor((((t % 1440) + 1440) % 1440) / 60))}:${two(((t % 60) + 60) % 60)}:${ts.slice(17, 19)}`;
};
export const roundTo = (n: number, unit: number): number => Math.round(n / unit) * unit;
/** 거래 통화의 최소 단위로 맞춘다 */
export const money = (n: number, currency: string): number => (currency === 'KRW' || currency === 'VND' || currency === 'IDR' ? Math.round(n) : Math.round(n * 100) / 100);
export const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));
/** 겹치지 않는 숫자 열. 전화번호와 계좌, 사업자번호에 쓴다 */
export const digits = (rng: Rng, n: number): string => Array.from({ length: n }, () => rng.int(0, 9)).join('');
