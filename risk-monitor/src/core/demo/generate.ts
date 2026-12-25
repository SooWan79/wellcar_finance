// 데모 데이터 생성기. 같은 날짜와 씨앗이면 늘 같은 자료가 나온다.
import type { Db, SqlValue } from '../db/types.ts';
import { createMartSchema } from '../dict/ddl.ts';
import { SOURCE_TABLES, TABLE } from '../dict/tables.ts';
import { addDays } from '../time.ts';
import { DEMO_ENTITIES } from './entities.ts';
import type { DemoEntity } from './entities.ts';
import { ACCOUNT_ROWS, SOD_ROWS, WATCH_ROWS } from './gen/accounts.ts';
import { makeCards, postCards, setCardLimits, swipe } from './gen/cards.ts';
import { plantHistory } from './gen/history.ts';
import { makeAssets, makeAutoDebits, makeExposures, makeFinancials, makeIntercompany, makeManualEntries, makeProjects, monthFigures } from './gen/ledger.ts';
import { makeBankAccounts, makeContext, makeCustomers, makeGeneralContracts, makeItems, makeStaff, makeVendors } from './gen/master.ts';
import type { Cast } from './gen/master.ts';
import { addLog, makeAccounts, makeLeavesAndTrips, makeLogs, makePayroll } from './gen/people.ts';
import { makePurchases, makeVendorChanges, setPrivateShare } from './gen/purchase.ts';
import { makeReturns, makeSales, setCreditLimits, tuneCollectionDays } from './gen/sales.ts';
import { makeAdjustments, makeClaims, makeInventory, makeProduction, makeSafety } from './gen/stock.ts';
import { PlantError, plantIntercompany, plantMetrics, plantNegativeStock, plantStories, prepareStories } from './gen/stories.ts';
import { World, at } from './gen/world.ts';
import type { Ctx, Rec } from './gen/world.ts';

export interface DemoOptions {
  today: string;
  seed?: number;
  onProgress?: (p: { done: number; total: number; label: string }) => void;
  /** 브라우저 화면이 멈추지 않게 사이사이 양보한다 */
  pause?: () => Promise<void>;
}

export async function generateDemo(db: Db, opts: DemoOptions): Promise<{ rows: number; byTable: Record<string, number>; truth: number }> {
  const active = DEMO_ENTITIES.filter((e) => e.status === '운영');
  const total = active.length + SOURCE_TABLES.length + 3;
  let done = 0;
  const step = async (label: string) => { done += 1; opts.onProgress?.({ done, total, label }); await opts.pause?.(); };

  const seed = opts.seed ?? 20260701;
  let w: World | null = null;
  // 거래가 우연히 한쪽으로 쏠려 이야기를 다 심지 못하는 날이 드물게 있다. 그때는 씨앗을 바꿔 처음부터 다시 만든다
  for (let i = 0; !w; i += 1) {
    done = 0;
    try { w = await buildWorld(new World(seed + i * 7919, opts.today), active, step); } catch (e) { if (!(e instanceof PlantError) || i === 4) throw e; }
  }

  createMartSchema(db);
  for (const r of w.cal.holidays) for (const [holiday_date, holiday_name] of r[1]) w.add('holidays', { country: r[0], holiday_date, holiday_name });
  for (const [month, currency, rate_krw] of w.fx.rows) w.add('fx_rates', { month, currency, rate_krw });
  w.rows.set('accounts', ACCOUNT_ROWS); w.rows.set('sod_rules', SOD_ROWS); w.rows.set('watchlist', WATCH_ROWS);

  insert(db, 'entities', DEMO_ENTITIES.map((e) => ({ ...e })));
  const byTable: Record<string, number> = { entities: DEMO_ENTITIES.length };
  let rows = DEMO_ENTITIES.length;
  for (const t of SOURCE_TABLES) {
    const n = insert(db, t.name, w.list(t.name));
    byTable[t.name] = n;
    rows += n;
    await step(t.label);
  }
  const truth = insert(db, '_truth', w.truth.map((t) => ({ entity_code: t.entity, scenario_id: t.scenario, indicator_id: t.indicator, ref_type: t.type, ref_id: t.id(), label: t.label, ai_only: t.aiOnly ? 1 : 0 })));
  await step('정답 목록');
  return { rows, byTable, truth };
}

/** 거래를 모두 메모리에 만든다. DB에는 다 만든 뒤에 넣는다 */
async function buildWorld(w: World, active: DemoEntity[], step: (label: string) => Promise<void>): Promise<World> {
  const ctx = new Map<string, Ctx>();
  const cast: Record<string, Cast> = {};
  for (const e of active) {
    const c = makeContext(w, e);
    ctx.set(e.entity_code, c);
    cast[e.entity_code] = everyday(c);
    await step(`${e.entity_name}의 평소 거래`);
  }

  const of = (code: string): Ctx => { const c = ctx.get(code); if (!c) throw new Error(`없는 법인입니다: ${code}`); return c; };
  plantStories({ w, ctx: of, cast });
  for (const c of ctx.values()) plantHistory(c);
  await step('이상거래');

  // 거래가 다 정해진 뒤에 한도, 결산, 재고처럼 거래에서 따라 나오는 숫자를 맞춘다
  setPrivateShare(of('KR30'), [35, 33.5, 31, 28.5, 26, 24]);
  for (const c of ctx.values()) {
    if (c.code === 'US13') tuneCollectionDays(c, w.last, 80);
    else for (const m of w.months.slice(2)) tuneCollectionDays(c, m, 52, 56);
    postCards(c); setCardLimits(c); setCreditLimits(c);
    const figures = monthFigures(c);
    makeInventory(c, figures.cogs);
    if (c.code === 'CN12') plantNegativeStock(c);
    makeFinancials(c, figures);
  }
  makeIntercompany(w, of);
  plantIntercompany(w);
  plantMetrics(w);
  w.number();
  await step('월별 결산');
  return w;
}

/** 한 법인의 기준정보와 평소 거래 */
function everyday(c: Ctx): Cast {
  const cast = makeStaff(c);
  makeItems(c); makeBankAccounts(c); makeVendors(c); makeGeneralContracts(c); makeCustomers(c);
  makePurchases(c); makeVendorChanges(c); makeSales(c); makeReturns(c);
  const cardholders = prepareStories(c, cast);
  makeLeavesAndTrips(c); makeCards(c, cardholders); makePayroll(c);
  makeAccounts(c); makeLogs(c); makeManualEntries(c); makeAutoDebits(c);
  makeAdjustments(c); makeProduction(c); makeClaims(c); makeSafety(c);
  makeAssets(c); makeExposures(c); makeProjects(c);
  dawn(c);
  return cast;
}

/** 마지막으로 자료를 받은 날, 받기 전까지 생긴 일. 그날 자료는 이것과 자동이체뿐이다 */
function dawn(c: Ctx): void {
  const { w, rng } = c;
  const [day, hour] = [c.cut.slice(0, 10), +c.cut.slice(11, 13)];
  const night = Math.min(5, hour);
  const card = rng.pick(c.staff.filter((s) => s.card && s.job === '전산 담당'));
  swipe(c, card, { category: '소프트웨어', at: at(rng, day, night - 3, night), amount: rng.int(180, 960) * 100, purpose: '소모품비' });
  const accounts = w.list('user_accounts', c.code).filter((a) => a.status === '활성' && a.system_name === '그룹웨어' && String(a.created_date) < addDays(w.today, -30));
  for (let i = 0; i < 3; i += 1) {
    const a = rng.pick(accounts);
    addLog(c, a, at(rng, day, hour - 1, hour), '로그인', null);
    a.last_login_date = day;
  }
}

function insert(db: Db, table: string, rows: Rec[]): number {
  const columns = TABLE[table].columns.map((c) => c.name);
  return db.insertMany(table, columns, rows.map((r) => columns.map((k): SqlValue => r[k] ?? null)));
}
