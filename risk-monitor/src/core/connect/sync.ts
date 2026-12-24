// 연결 하나를 수집한다. 새 자료를 임시 표에 모두 모은 뒤 한 트랜잭션으로 바꿔 넣으므로,
// 읽다가 끊기거나 점검에서 걸리면 지금 있던 자료가 그대로 남는다.
import type { LoadCheck, SyncEvent, SyncTable } from '../api/contract.ts';
import type { Db, SqlValue } from '../db/types.ts';
import { SOURCE_TABLES, TABLE, hasEntity } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';
import { ApiError, badRequest } from '../context.ts';
import { int, josa } from '../format.ts';
import { checkLoad, checkRefs } from './checks.ts';
import type { LoadStats } from './checks.ts';
import { joinedRows, mainFilters } from './reader.ts';
import { toText } from './parse.ts';
import { compileRow, rateFinder } from './transform.ts';
import type { ConvertEnv } from './transform.ts';
import type { SourceConnection, TableMapping } from './types.ts';

export type Watermark = string | number;

export interface SyncInput {
  mart: Db;
  runId: string;
  entity: ConvertEnv['entity'];
  source: SourceConnection;
  mappings: TableMapping[];
  watermarks: Map<string, Watermark>;
  today: string;
  send: (e: SyncEvent) => void;
}
export interface SyncOutput { status: '완료' | '주의' | '실패'; tables: SyncTable[]; checks: LoadCheck[]; watermarks: Map<string, Watermark>; error: string | null }

/** 점검에서 걸려 되돌릴 때 던진다 */
class Rejected extends Error {}

const BATCH = 2000;
const rateRows = (db: Db, from: string) => db.all<{ month: string; currency: string; rate_krw: number | null }>(`SELECT month, currency, rate_krw FROM ${from}`);

interface Stage { t: TableDef; m: TableMapping; name: string; stats: LoadStats; mark: Watermark | null; ms: number }

export async function syncAll(o: SyncInput): Promise<SyncOutput> {
  // 환율과 기준정보가 먼저 들어와야 금액 계산과 점검을 할 수 있다. 사전 순서가 그 순서다
  const order = SOURCE_TABLES.map((t) => t.name);
  const mappings = o.mappings.filter((m) => m.enabled).sort((a, b) => order.indexOf(a.target) - order.indexOf(b.target));
  const total = mappings.length + 1;
  const stages: Stage[] = [];
  let rate = rateFinder(rateRows(o.mart, 'fx_rates'));
  const env = (stats: LoadStats): ConvertEnv => ({
    entity: o.entity, rate: (c, m) => rate(c, m),
    issue: (text, example = '') => { const x = stats.issues.get(text); if (x) x.n += 1; else stats.issues.set(text, { n: 1, example: example.slice(0, 40) }); },
  });
  let failed: { m: TableMapping; error: string } | null = null;
  let checks: LoadCheck[] = [];

  try {
    for (const [i, m] of mappings.entries()) {
      const t = TABLE[m.target];
      o.send({ t: 'stage', text: `${josa(t.label, '을', '를')} 읽고 있습니다.`, done: i, total });
      try {
        const s = await stage(o, t, m, env, (text) => o.send({ t: 'stage', text, done: i, total }));
        stages.push(s);
        if (t.name === 'fx_rates') rate = rateFinder([...rateRows(o.mart, 'fx_rates').filter((r) => !rateRows(o.mart, s.name).some((n) => n.month === r.month && n.currency === r.currency)), ...rateRows(o.mart, s.name)]);
      } catch (e) {
        if (!(e instanceof ApiError)) console.error(e);
        failed = { m, error: e instanceof ApiError ? e.message : '자료를 읽다가 문제가 생겼습니다.' };
        break;
      }
    }
    if (!failed) {
      o.send({ t: 'stage', text: '새 자료로 바꿔 넣고 점검하고 있습니다.', done: mappings.length, total });
      try {
        o.mart.tx(() => {
          for (const s of stages) swap(o.mart, o.entity.entity_code, s);
          if (stages.some((s) => s.t.name === 'card_transactions' || s.t.name === 'cards')) fillCardHolder(o.mart, o.entity.entity_code);
          checks = stages.flatMap((s) => checkLoad(o.mart, o.entity.entity_code, s.stats, o.today));
          checks.push(...stages.filter((s) => hasEntity(s.t) && s.stats.staged).flatMap((s) => checkRefs(o.mart, o.entity.entity_code, s.t)));
          if (checks.some((c) => c.status === '실패')) throw new Rejected();
        });
      } catch (e) { if (!(e instanceof Rejected)) throw e; }
    }
  } finally {
    for (const m of mappings) o.mart.exec(`DROP TABLE IF EXISTS temp.${stageName(o.runId, m.target)}`);
  }

  const bad = checks.filter((c) => c.status === '실패');
  const loaded = !failed && !bad.length;
  const tables: SyncTable[] = stages.map((s) => {
    const skipped = s.stats.read - s.stats.staged;
    return { target: s.t.name, label: s.t.label, read: s.stats.read, written: loaded ? s.stats.staged : 0, skipped, ms: s.ms, error: bad.find((c) => c.table === s.t.name)?.detail ?? null };
  });
  if (failed) tables.push({ target: failed.m.target, label: TABLE[failed.m.target].label, read: 0, written: 0, skipped: 0, ms: 0, error: failed.error });
  for (const table of tables) o.send({ t: 'table', table });

  const watermarks = new Map(o.watermarks);
  if (loaded) for (const s of stages) if (s.m.mode === 'append' && s.mark != null) watermarks.set(s.t.name, s.mark);
  const error = failed ? `${josa(TABLE[failed.m.target].label, '을', '를')} 읽지 못했습니다. ${failed.error} 기존 자료는 그대로 두었습니다.`
    : bad.length ? `${bad[0].label} 점검에서 멈췄습니다. ${bad[0].detail} 기존 자료는 그대로 두었습니다.` : null;
  return { status: error ? '실패' : checks.some((c) => c.status === '주의') ? '주의' : '완료', tables, checks, watermarks, error };
}

const stageName = (runId: string, target: string): string => `stage_${runId.replace(/\W/g, '')}_${target}`;

/** 원천을 끝까지 읽어 임시 표에 담는다 */
async function stage(o: SyncInput, t: TableDef, m: TableMapping, envOf: (s: LoadStats) => ConvertEnv, tell: (text: string) => void): Promise<Stage> {
  const from = Date.now();
  const name = stageName(o.runId, t.name);
  o.mart.exec(`CREATE TEMP TABLE ${name} AS SELECT * FROM ${t.name} WHERE 0`);
  const since = m.mode === 'append' ? o.watermarks.get(t.name) ?? null : null;
  const amount = t.columns.findIndex((c) => c.name === 'amount_krw');
  const stats: LoadStats = {
    table: t, mode: m.mode, expected: await o.source.count(m.source, mainFilters(m, since)), read: 0, dropped: 0, skipped: new Map(), issues: new Map(), duplicates: 0, amountRead: 0, staged: 0, amountLoaded: 0,
    companies: new Set(), before: existing(o.mart, t, o.entity.entity_code),
  };
  const convert = compileRow(t, m.columns, envOf(stats));
  const names = t.columns.map((c) => c.name);
  const must = t.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.name !== 'entity_code' && (c.required || t.key.includes(c.name)));
  const company = m.columns.entity_code?.from?.[0];
  let mark: Watermark | null = since;
  let told = 0;

  for await (const part of joinedRows(o.source, m, { batch: BATCH, since })) {
    stats.read += part.read;
    stats.dropped += part.read - part.rows.length;
    const rows: SqlValue[][] = [];
    for (const get of part.rows) {
      if (company && stats.companies.size < 5) { const c = toText(get(company)); if (c) stats.companies.add(c); }
      const row = convert(get);
      if (amount >= 0) stats.amountRead += Number(row[amount] ?? 0);
      if (m.mode === 'append') mark = later(mark, get(m.watermarkColumn!));
      const empty = must.find(({ i }) => row[i] == null);
      if (empty) { stats.skipped.set(empty.c.label, (stats.skipped.get(empty.c.label) ?? 0) + 1); continue; }
      rows.push(row);
    }
    o.mart.insertMany(name, names, rows);
    if (stats.read - told >= 20_000) { told = stats.read; tell(`${josa(t.label, '을', '를')} ${int(stats.read)}건 읽었습니다.`); }
  }
  const keys = t.key.join(', ');
  const n = o.mart.get<{ all_: number; one: number }>(`SELECT (SELECT count(*) FROM ${name}) AS all_, (SELECT count(*) FROM (SELECT 1 FROM ${name} GROUP BY ${keys})) AS one`)!;
  stats.staged = Number(n.one);
  stats.duplicates = Number(n.all_) - stats.staged;
  if (amount >= 0) stats.amountLoaded = Number(o.mart.get<{ s: number | null }>(`SELECT total(amount_krw) AS s FROM ${name} WHERE rowid IN (SELECT max(rowid) FROM ${name} GROUP BY ${keys})`)?.s ?? 0);
  return { t, m, name, stats, mark, ms: Date.now() - from };
}

function existing(mart: Db, t: TableDef, entity: string): LoadStats['before'] {
  const own = hasEntity(t);
  const r = mart.get<{ n: number }>(`SELECT count(*) AS n FROM ${t.name}${own ? ' WHERE entity_code = :e' : ''}`, { e: entity });
  return { n: Number(r?.n ?? 0) };
}

/** 증분 기준값. 숫자끼리는 숫자로, 아니면 글자로 견준다 */
function later(a: Watermark | null, raw: Parameters<typeof toText>[0]): Watermark | null {
  const s = toText(raw);
  if (s == null) return a;
  // 24.12.2026 같은 글자는 앞뒤 순서를 견줄 수 없어 새 자료를 빠뜨린다
  if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(s)) throw badRequest(`증분 기준 열의 값('${s.slice(0, 20)}')은 앞뒤를 견줄 수 없는 날짜 형식입니다. 다른 열을 고르거나 전체 교체로 바꿔 주세요.`);
  const b: Watermark = typeof raw === 'number' ? raw : s;
  if (a == null) return b;
  const [x, y] = [Number(a), Number(b)];
  return (Number.isFinite(x) && Number.isFinite(y) ? y > x : String(b) > String(a)) ? b : a;
}

/** 카드사 자료에는 카드번호만 있고 사용자가 없는 일이 많다. 개인에게 준 카드는 카드 대장에서 사용자를 찾아 채운다 */
function fillCardHolder(mart: Db, entity: string): void {
  mart.run(`UPDATE card_transactions SET emp_id = (SELECT c.emp_id FROM cards c WHERE c.entity_code = card_transactions.entity_code AND c.card_id = card_transactions.card_id)
    WHERE entity_code = :e AND coalesce(emp_id, '') = '' AND EXISTS (SELECT 1 FROM cards c WHERE c.entity_code = card_transactions.entity_code AND c.card_id = card_transactions.card_id AND c.card_type IS NOT '공용' AND coalesce(c.emp_id, '') <> '')`, { e: entity });
}

function swap(mart: Db, entity: string, s: Stage): void {
  const cols = s.t.columns.map((c) => c.name).join(', ');
  // 법인 구분이 없는 표(환율, 계정과목)는 그룹이 함께 쓰므로 지우지 않고 더하거나 고치기만 한다
  if (s.m.mode === 'replace' && hasEntity(s.t)) mart.run(`DELETE FROM ${s.t.name} WHERE entity_code = :e`, { e: entity });
  mart.exec(`INSERT OR REPLACE INTO ${s.t.name} (${cols}) SELECT ${cols} FROM temp.${s.name} ORDER BY rowid`);
}
