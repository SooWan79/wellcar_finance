// 연결 하나를 수집한다. 새 자료를 임시 표에 모두 모은 뒤 한 트랜잭션으로 바꿔 넣으므로,
// 읽다가 끊기거나 점검에서 걸리면 지금 있던 자료가 그대로 남는다.
import type { LoadCheck, SyncEvent, SyncTable } from '../api/contract.ts';
import type { Db, SqlValue } from '../db/types.ts';
import { OWNER_COLUMN } from '../dict/ddl.ts';
import { SOURCE_TABLES, TABLE, hasEntity } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';
import { ApiError, badRequest } from '../context.ts';
import { int, josa } from '../format.ts';
import { checkLoad, checkRefs } from './checks.ts';
import type { LoadStats } from './checks.ts';
import { pairRange, voucherNo } from '../dict/voucher.ts';
import { pairStats } from './lines.ts';
import { joinedRows, mainFilters } from './reader.ts';
import { companiesIn, companyFilter, companyNote, companyValues, joinedCompany, respell, sameCompany } from './company.ts';
import { settleClocks, settleDates, withOrders } from './dates.ts';
import { plainNumbers } from './dots.ts';
import { likelyRate, saysWon, unitOf } from './fx.ts';
import { ORDER_LABEL, compareMarks, endsTotal, markOf, parseDate, toText } from './parse.ts';
import { settleRepeats } from './repeats.ts';
import { totalsIn } from './totals.ts';
import { compileRow, rateFinder, styleOf } from './transform.ts';
import type { ConvertEnv } from './transform.ts';
import type { SourceConnection, SourceValue, TableMapping } from './types.ts';
import { unreadRows } from './unread.ts';

export type Watermark = string | number;
/**
 * 새것만 더하고 난 뒤 원천에 있던 건수. total은 전체, tail은 기준값과 같거나 뒤인 것이다.
 * 다음에 읽기 전에 다시 세면, 기준값보다 앞에 늦게 들어와 읽지 못한 것이 몇 건인지 안다. missed는 지금까지 그렇게 놓친 건수다
 */
export interface Tally { total: number; tail: number; missed: number }

/** 같은 자료를 함께 채우는 다른 연결. id가 빈 글자면 주인이 적히지 않은 행(견본 자료)의 주인이다 */
export interface OtherSource { id: string; name: string }

export interface SyncInput {
  mart: Db;
  /** 넣는 행에 적을 주인. 견본은 비워 둔다 */
  src?: string | null;
  /** 표준 표마다, 지금도 그 표를 받고 있는 다른 연결 */
  others?: Map<string, OtherSource[]>;
  /** 맞춘 표에서 뺀 표. 이 연결이 넣었던 행을 지운다 */
  drop?: string[];
  /** 자료가 크게 줄어든 것을 사람이 확인했다 */
  allowDrop?: boolean;
  runId: string;
  entity: ConvertEnv['entity'] & { /** 이 법인의 이름들 */ names?: string[]; /** 등록해 둔 다른 법인의 이름들 */ rivals?: string[] };
  /** 연결 설정에 적은 이 법인의 회사 코드 */
  company?: string;
  source: SourceConnection;
  mappings: TableMapping[];
  watermarks: Map<string, Watermark>;
  /** 새것만 더하는 표마다 앞서 세어 둔 건수 */
  tallies?: Map<string, Tally>;
  /** 새것만 더하는 표도 이번에는 처음부터 다시 읽는다 */
  full?: boolean;
  today: string;
  send: (e: SyncEvent) => void;
}
export interface SyncOutput { status: '완료' | '주의' | '실패'; tables: SyncTable[]; checks: LoadCheck[]; watermarks: Map<string, Watermark>; tallies: Map<string, Tally>; error: string | null }

/** 점검에서 걸려 되돌릴 때 던진다 */
class Rejected extends Error {}

const BATCH = 2000;
const rateRows = (db: Db, from: string) => db.all<{ month: string; currency: string; rate_krw: number | null }>(`SELECT month, currency, rate_krw FROM ${from}`);

interface Stage { t: TableDef; m: TableMapping; name: string; stats: LoadStats; mark: Watermark | null; tally: Tally | null; ms: number }

export async function syncAll(o: SyncInput): Promise<SyncOutput> {
  // 환율과 기준정보가 먼저 들어와야 금액 계산과 점검을 할 수 있다. 사전 순서가 그 순서다
  const order = SOURCE_TABLES.map((t) => t.name);
  const mappings = o.mappings.filter((m) => m.enabled).sort((a, b) => order.indexOf(a.target) - order.indexOf(b.target));
  const total = mappings.length + 1;
  const stages: Stage[] = [];
  let rate = rateFinder(rateRows(o.mart, 'fx_rates'));
  const env = (stats: LoadStats): ConvertEnv => ({
    entity: o.entity, rate: (c, m) => rate(c, m),
    issue: (text, example = '', noRate) => { const x = stats.issues.get(text); if (x) x.n += 1; else stats.issues.set(text, { n: 1, example: example.slice(0, 40), ...(noRate ? { noRate } : {}) }); },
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
      // 어느 표에도 적은 회사 코드가 없으면 코드가 틀린 것이고, 다른 표에는 있으면 이 법인에 그런 자료가 없는 것이다
      const known = stages.some((s) => s.stats.filtered && !s.stats.absent);
      for (const s of stages) if (s.stats.absent) s.stats.absent.wrong = !known;
      o.send({ t: 'stage', text: '새 자료로 바꿔 넣고 점검하고 있습니다.', done: mappings.length, total });
      try {
        o.mart.tx(() => {
          for (const s of stages) s.stats.clashes = clashesOf(o, s);
          for (const s of stages) if (!s.stats.clashes?.length) swap(o, s);
          const dropped = dropTables(o);
          if (stages.some((s) => s.t.name === 'card_transactions' || s.t.name === 'cards')) fillCardHolder(o.mart, o.entity.entity_code);
          checks = [...stages.flatMap((s) => checkLoad(o.mart, o.entity.entity_code, s.stats, o.today)), ...dropped];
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
    // 분개장은 여러 줄이 한 행이 되고, 되풀이되는 값은 한 번만 넣으므로 뺀 줄을 따로 센다
    const x = s.stats;
    const skipped = x.once ? 0 : x.pairs ? x.dropped + (x.totals ?? 0) + [...x.skipped.values()].reduce((a, b) => a + b, 0) : x.read - x.staged;
    return { target: s.t.name, label: s.t.label, read: s.stats.read, written: loaded ? s.stats.staged : 0, skipped, ms: s.ms, error: bad.find((c) => c.table === s.t.name)?.detail ?? null };
  });
  if (failed) tables.push({ target: failed.m.target, label: TABLE[failed.m.target].label, read: 0, written: 0, skipped: 0, ms: 0, error: failed.error });
  for (const table of tables) o.send({ t: 'table', table });

  const watermarks = new Map(o.watermarks);
  const tallies = new Map(o.tallies);
  if (loaded) for (const s of stages) {
    if (s.m.mode !== 'append' || s.mark == null) continue;
    watermarks.set(s.t.name, s.mark);
    if (s.tally) tallies.set(s.t.name, s.tally); else tallies.delete(s.t.name);
  }
  const error = failed ? `${josa(TABLE[failed.m.target].label, '을', '를')} 읽지 못했습니다. ${failed.error} 기존 자료는 그대로 두었습니다.`
    : bad.length ? `${bad[0].label} 점검에서 멈췄습니다. ${bad[0].detail} 기존 자료는 그대로 두었습니다.` : null;
  return { status: error ? '실패' : checks.some((c) => c.status === '주의') ? '주의' : '완료', tables, checks, watermarks, tallies, error };
}

const stageName = (runId: string, target: string): string => `stage_${runId.replace(/\W/g, '')}_${target}`;

/** 원천을 끝까지 읽어 임시 표에 담는다 */
async function stage(input: SyncInput, t: TableDef, saved: TableMapping, envOf: (s: LoadStats) => ConvertEnv, tell: (text: string) => void): Promise<Stage> {
  const from = Date.now();
  const given = await respell(input.source, saved, input.company);
  const { source, dots } = await plainNumbers(input.source, given, input.entity.country);
  const o: SyncInput = { ...input, source };
  // 날짜 순서를 적어 두지 않은 매핑은 여기서 열마다 하나로 정한다
  const orders = await settleDates(o.source, t, given, o.entity.country);
  const m = await settleClocks(o.source, t, withOrders(given, orders));
  const name = stageName(o.runId, t.name);
  o.mart.exec(`CREATE TEMP TABLE ${name} AS SELECT * FROM ${t.name} WHERE 0`);
  // 예전에 합계 줄에서 잘못 적힌 기준값은 버리고 처음부터 다시 받는다
  const kept = m.mode === 'append' && !o.full ? o.watermarks.get(t.name) : undefined;
  const since = kept == null || endsTotal(kept) ? null : markOf(kept) ?? null;
  // 전체를 먼저 센다. 두 번 세는 사이에 들어온 거래를 놓친 것으로 보지 않게 하기 위해서다
  const past = since == null ? undefined : o.tallies?.get(t.name);
  const total = past ? await countAll(o.source, m, null) : null;
  const uneven = m.mode === 'append' && await comparesAsText(o.source, m);
  const filter = companyFilter(m) ?? (companyValues(m).length ? { column: joinedCompany(m)!.column, values: companyValues(m) } : undefined);
  const amount = t.columns.findIndex((c) => c.name === 'amount_krw');
  const stats: LoadStats = {
    table: t, mode: m.mode, expected: await countAll(o.source, m, since), read: 0, dropped: 0, skipped: new Map(), issues: new Map(), duplicates: 0, amountRead: 0, staged: 0, amountLoaded: 0,
    ...(m.pair ? { pairs: pairStats() } : {}), once: m.once, later: since != null, dots,
    companies: new Set(), loose: await companyNote(o.source, m, { code: o.company, names: o.entity.names, rivals: o.entity.rivals }) ?? undefined, before: existing(o, t), src: o.src ?? null, allowDrop: o.allowDrop,
    ...(filter ? { filtered: filter } : {}), filters: m.filter, kept: Object.fromEntries(t.columns.flatMap((c) => { const own = c.enum ? Object.values(m.columns[c.name]?.codes ?? {}).filter((v) => !c.enum!.includes(v)) : []; return own.length ? [[c.name, own]] : []; })), made: t.key.some((k) => m.columns[k]?.transform === 'made'), orders: orders.filter((x) => !x.sure).map((x) => ({ label: x.label, order: ORDER_LABEL[x.order], example: x.example })),
    asIs: o.entity.currency === 'KRW' ? [] : t.columns.filter((c) => { const x = m.columns[c.name]; return c.type === 'krw' && x?.from?.length && x.transform !== 'fx_krw' && x.transform !== 'fx_either' && !saysWon(...x.from); }).map((c) => c.label),
  };
  stats.units = await unitsIn(o.source, m);
  if (past) stats.missed = past.missed + (total != null && stats.expected != null ? Math.max(0, total - past.total - (stats.expected - past.tail)) : 0);
  const env = envOf(stats);
  const issues: Parameters<ConvertEnv['issue']>[] = [];
  let file = 0;
  const convert = compileRow(t, m.columns, { ...env, issue: (...x) => { issues.push(x); }, at: () => file });
  const names = t.columns.map((c) => c.name);
  // 번호를 지어 붙이는 자료는 번호가 비는 일이 없으니 날짜가 있어야 거래로 본다
  const must = t.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.name !== 'entity_code' && (c.required || t.key.includes(c.name) || (stats.made && c.name === t.dateColumn)));
  const isTotal = totalsIn(t, m);
  const ids = t.key.flatMap((k) => (k === 'entity_code' ? [] : m.columns[k]?.from ?? []));
  const company = m.columns.entity_code?.from?.[0];
  // 하루마다 고시한 환율은 달마다 마지막 날만 남긴다
  const day = t.name === 'fx_rates' && m.columns.month?.from?.length === 1 ? m.columns.month.from[0] : null;
  const daily = new Map<string, { day: string; row: SqlValue[] }>();
  const rateAt = names.indexOf('rate_krw');
  const met = new Set<string>();
  // 임시 표의 주인 열에는 몇 번째 파일의 행인지 적어 둔다. 번호가 같은 행이 겹친 것인지 다른 거래인지 가릴 때 쓴다
  const staged = [...names, OWNER_COLUMN];
  const put = (row: SqlValue[]): void => { row.push(String(file)); };
  let mark: Watermark | null = since;
  let told = 0;

  for await (const part of joinedRows(o.source, m, { batch: BATCH, since, pairs: stats.pairs })) {
    stats.read += part.read;
    stats.dropped += part.dropped;
    if (part.orphans) stats.orphans = part.orphans;
    file = part.at;
    const rows: SqlValue[][] = [];
    for (const [nth, get] of part.rows.entries()) {
      issues.length = 0;
      if (!m.once && isTotal(get, part.mains[nth])) { stats.totals = (stats.totals ?? 0) + 1; if (amount >= 0) stats.amountTotals = (stats.amountTotals ?? 0) + Number(convert(get)[amount] ?? 0); continue; }
      const row = convert(get);
      if (company && stats.companies.size < 5) { const c = toText(get(company)); if (c && ![...stats.companies].some((x) => sameCompany(x, c))) stats.companies.add(c); }
      if (m.mode === 'append') mark = later(mark, get(m.watermarkColumn!), uneven);
      if (t.name === 'fx_rates' && !(Number(row[rateAt]) > 0)) row[rateAt] = null;
      const empty = must.find(({ i }) => row[i] == null);
      if (m.once) {
        const key = t.key.map((k) => row[names.indexOf(k)]).join('|');
        if (!empty && !met.has(key) && !ids.some((f) => endsTotal(get(f)))) { met.add(key); put(row); rows.push(row); }
        continue;
      }
      for (const x of issues) env.issue(...x);
      if (amount >= 0) stats.amountRead += Number(row[amount] ?? 0);
      if (empty) { stats.skipped.set(empty.c.label, (stats.skipped.get(empty.c.label) ?? 0) + 1); continue; }
      put(row);
      const at = day ? parseDate(get(day), { ...styleOf(o.entity), order: m.columns.month.order }) : null;
      if (at) {
        const key = `${row[0]}|${row[1]}`;
        const hit = daily.get(key);
        if (hit) stats.daily = (stats.daily ?? 0) + 1;
        if (!hit || at >= hit.day) daily.set(key, { day: at, row });
        continue;
      }
      rows.push(row);
    }
    o.mart.insertMany(name, staged, rows);
    if (stats.read - told >= 20_000) { told = stats.read; tell(`${josa(t.label, '을', '를')} ${int(stats.read)}건 읽었습니다.`); }
  }
  o.mart.insertMany(name, staged, [...daily.values()].map((x) => x.row));
  if (stats.pairs?.totals) stats.totals = (stats.totals ?? 0) + stats.pairs.totals;
  // 거르지 않으면 자료가 있는데 이 회사의 것만 없다
  const code = o.company ?? filter?.values[0];
  if (code && since == null && stats.read === stats.dropped) {
    const seen = await companiesIn(o.source, m);
    if (seen.length || stats.read) stats.absent = { code, seen: seen.slice(0, 6), more: Math.max(0, seen.length - 6) };
  }
  if (!stats.absent) stats.unread = await unreadRows(o.source, m, o.mappings);
  stats.self = selfIn(o, t, name);
  if (t.name === 'fx_rates') stats.oddRates = o.mart.all<{ month: string; currency: string; rate_krw: number }>(`SELECT month, currency, rate_krw FROM ${name} ORDER BY month DESC`).filter((r) => !likelyRate(r.currency.toUpperCase(), r.rate_krw));
  if (!m.pair && !m.once && hasEntity(t)) {
    stats.repeats = settleRepeats({
      db: o.mart, stage: name, t, m, files: [m.source, ...(m.more ?? [])],
      ...(m.mode === 'append' && since != null ? { held: { where: `x.entity_code = :e AND NOT ${THEIRS}`, params: { e: o.entity.entity_code, others: othersOf(o, t) } } } : {}),
    });
    stats.amountRead -= stats.repeats.amount;
  }
  const keys = t.key.join(', ');
  const n = o.mart.get<{ all_: number; one: number }>(`SELECT (SELECT count(*) FROM ${name}) AS all_, (SELECT count(*) FROM (SELECT 1 FROM ${name} GROUP BY ${keys})) AS one`)!;
  stats.staged = Number(n.one);
  stats.duplicates = Number(n.all_) - stats.staged;
  if (amount >= 0) stats.amountLoaded = Number(o.mart.get<{ s: number | null }>(`SELECT total(amount_krw) AS s FROM ${name} WHERE rowid IN (SELECT max(rowid) FROM ${name} GROUP BY ${keys})`)?.s ?? 0);
  // 새것만 더하는 표를 처음부터 다시 읽었으면, 읽은 기간의 앞 자료는 이번 것으로 바꾼다. 원천에서 지웠거나 번호가 달라진 것이 두 번 남지 않는다
  if (m.mode === 'append' && since == null && t.dateColumn && hasEntity(t)) {
    const span = o.mart.get<{ a: string | null; b: string | null }>(`SELECT min(substr(${t.dateColumn}, 1, 10)) AS a, max(substr(${t.dateColumn}, 1, 10)) AS b FROM ${name}`);
    if (span?.a) { stats.span = [span.a, span.b!]; stats.before = existing(o, t, stats.span); }
  }
  let tally: Tally | null = null;
  if (m.mode === 'append' && mark != null) {
    const tail = await countAll(o.source, m, mark);
    const all = tail == null ? null : await countAll(o.source, m, null);
    if (tail != null && all != null) tally = { total: all, tail, missed: stats.missed ?? 0 };
  }
  return { t, m, name, stats, mark, tally, ms: Date.now() - from };
}

/** 거래의 상대를 적는 열에 우리 이름이 적힌 행이 얼마나 되는지. 받은 돈을 준 돈으로 이었거나, 상대가 아닌 우리 쪽 이름을 이은 것이다 */
const WHOM: Record<string, string> = { payments: 'payee_name', bank_transactions: 'counterparty_name' };
function selfIn(o: SyncInput, t: TableDef, from: string): LoadStats['self'] {
  const column = WHOM[t.name];
  if (!column || !o.entity.names?.length) return undefined;
  const list = o.mart.all<{ v: string; n: number }>(`SELECT ${column} AS v, count(*) AS n FROM ${from} WHERE ${column} <> '' GROUP BY 1 ORDER BY n DESC, v`);
  const ours = list.filter((x) => o.entity.names!.some((name) => sameCompany(name, x.v)));
  return { n: ours.reduce((n, x) => n + x.n, 0), of: list.reduce((n, x) => n + x.n, 0), name: ours[0]?.v ?? '' };
}

/** 표 위에 금액 단위를 적은 파일이 있으면, 파일마다 적힌 단위와 매핑에서 곱하는 수 */
async function unitsIn(source: SourceConnection, m: TableMapping): Promise<LoadStats['units']> {
  const paid = [m.columns.amount_krw, m.columns.amount].find((x) => x?.from?.length);
  const column = m.pair ? m.pair.debit : paid?.from?.[0];
  if (!column || !source.local) return undefined;
  const files: { name: string; unit: number }[] = [];
  for (const name of [m.source, ...(m.more ?? [])]) {
    const c = (await source.columns(name)).find((x) => x.name === column);
    if (c) files.push({ name, unit: (c.unit && unitOf(c)) ?? 1 });
  }
  return files.some((f) => f.unit !== 1) ? { used: paid?.factor ?? 1, files } : undefined;
}

async function countAll(source: SourceConnection, m: TableMapping, since: Watermark | null): Promise<number | null> {
  let sum = 0;
  for (const name of [m.source, ...(m.more ?? [])]) {
    const n = await source.count(name, mainFilters(m, since));
    if (n == null) return null;
    sum += n;
  }
  return sum;
}

const othersOf = (o: SyncInput, t: TableDef): string => JSON.stringify((o.others?.get(t.name) ?? []).map((x) => x.id));
/** 지금도 그 표를 받고 있는 다른 연결이 넣은 행 */
const THEIRS = `coalesce(x.${OWNER_COLUMN}, '') IN (SELECT value FROM json_each(:others))`;

const within = (t: TableDef): string => `substr(x.${t.dateColumn}, 1, 10) BETWEEN :from AND :to`;

/** 이 연결이 바꿀 수 있는 행: 이 연결이 넣었거나, 주인이 없거나, 지금은 받지 않는 연결의 것 */
function existing(o: SyncInput, t: TableDef, span?: [string, string]): LoadStats['before'] {
  const r = o.mart.get<{ n: number }>(`SELECT count(*) AS n FROM ${t.name} x WHERE ${hasEntity(t) ? 'x.entity_code = :e' : '1 = 1'} AND NOT ${THEIRS}${span ? ` AND ${within(t)}` : ''}`, { e: o.entity.entity_code, others: othersOf(o, t), ...(span ? { from: span[0], to: span[1] } : {}) });
  return { n: Number(r?.n ?? 0) };
}

/** 다른 연결의 행과 번호가 같은 자료. 그룹이 함께 쓰는 표(환율, 계정과목)는 누가 넣어도 같은 뜻이라 보지 않는다 */
function clashesOf(o: SyncInput, s: Stage): LoadStats['clashes'] {
  const others = o.others?.get(s.t.name) ?? [];
  if (!others.length || !hasEntity(s.t)) return [];
  const keys = s.t.key.filter((k) => k !== 'entity_code');
  return o.mart.all<{ src: string; n: number; example: string }>(`SELECT coalesce(x.${OWNER_COLUMN}, '') AS src, count(*) AS n, min(${keys.map((k) => `x.${k}`).join(" || ', ' || ")}) AS example
    FROM (SELECT DISTINCT ${keys.join(', ')} FROM temp.${s.name}) n CROSS JOIN ${s.t.name} x ON x.entity_code = :e AND ${keys.map((k) => `x.${k} = n.${k}`).join(' AND ')}
    WHERE ${THEIRS} GROUP BY 1 ORDER BY 2 DESC`, { e: o.entity.entity_code, others: othersOf(o, s.t) }).map((r) => ({ name: others.find((x) => x.id === r.src)!.name, n: r.n, example: r.example }));
}

/** 증분 기준값. uneven이면 원천이 번호를 글자로 견준다 */
function later(a: Watermark | null, raw: SourceValue | undefined, uneven: boolean): Watermark | null {
  const b = markOf(raw);
  if (b === undefined) throw badRequest(`새것을 가려낼 열의 값('${toText(raw)!.slice(0, 20)}')은 앞뒤를 견줄 수 없는 날짜 형식입니다. 다른 열을 고르거나 '전부 새로 받기'로 바꿔 주세요.`);
  if (b == null) return a;
  // 'P9' 다음이 'P10'이면 글자로는 P10이 앞이라 원천이 새 자료를 돌려주지 않는다. 0으로 자릿수를 맞췄거나 아주 긴 번호만 받는다
  const tail = uneven ? /(\d+)$/.exec(String(b))?.[1] : undefined;
  if (tail && tail.length < 6 && !tail.startsWith('0') && !/^\d{4}-\d{2}(-\d{2}|$)/.test(String(b))) throw badRequest(`새것을 가려낼 열의 값('${String(b).slice(0, 20)}')은 자릿수가 늘어나면 앞뒤가 뒤바뀌어 새 자료가 빠질 수 있습니다. 날짜가 적힌 열을 고르거나 '전부 새로 받기'로 바꿔 주세요.`);
  return a == null || compareMarks(b, a) > 0 ? b : a;
}

/** 기준 열이 DB의 글자 열인지. DB는 글자를 앞에서부터 한 글자씩 견준다 */
async function comparesAsText(source: SourceConnection, m: TableMapping): Promise<boolean> {
  if (!source.textOrder) return false;
  const c = (await source.columns(m.source)).find((x) => x.name === m.watermarkColumn);
  return !!c && /char|text|clob|string/i.test(c.type);
}

/** 카드사 자료에는 카드번호만 있고 사용자가 없는 일이 많다. 개인에게 준 카드는 카드 대장에서 사용자를 찾아 채운다 */
function fillCardHolder(mart: Db, entity: string): void {
  mart.run(`UPDATE card_transactions SET emp_id = (SELECT c.emp_id FROM cards c WHERE c.entity_code = card_transactions.entity_code AND c.card_id = card_transactions.card_id)
    WHERE entity_code = :e AND coalesce(emp_id, '') = '' AND EXISTS (SELECT 1 FROM cards c WHERE c.entity_code = card_transactions.entity_code AND c.card_id = card_transactions.card_id AND c.card_type IS NOT '공용' AND coalesce(c.emp_id, '') <> '')`, { e: entity });
}

/** 한 행이던 전표가 고쳐져 짝이 여럿이 되면 번호가 달라진다. 다시 받은 전표는 앞에 넣은 짝을 모두 지우고 넣는다 */
function dropVouchers(o: SyncInput, s: Stage): void {
  const numbers = new Set(o.mart.all<{ no: string }>(`SELECT je_no AS no FROM temp.${s.name}`).map((r) => voucherNo(r.no)));
  for (const no of numbers) o.mart.run(`DELETE FROM journal_entries AS x WHERE x.entity_code = :e AND (x.je_no = :no OR x.je_no BETWEEN :from AND :to) AND NOT ${THEIRS}`, { e: o.entity.entity_code, no, ...pairRange(no), others: othersOf(o, s.t) });
}

/** 맞춘 표에서 뺀 표에 이 연결이 넣었던 행을 지운다. 지급으로 잘못 넣었다가 은행 거래로 고치면 앞의 것이 지급에 남기 때문이다. 그룹이 함께 쓰는 표는 다른 법인도 보므로 두고 간다 */
function dropTables(o: SyncInput): LoadCheck[] {
  return (o.src ? o.drop ?? [] : []).map((name) => TABLE[name]).filter((t) => t && hasEntity(t)).flatMap((t): LoadCheck[] => {
    const { changes: n } = o.mart.run(`DELETE FROM ${t.name} WHERE entity_code = :e AND ${OWNER_COLUMN} = :src`, { e: o.entity.entity_code, src: o.src! });
    return n ? [{ table: t.name, label: t.label, name: '맞춘 표에서 뺀 자료', status: '통과', detail: `받을 표에서 뺐으므로 이 연결로 받았던 ${int(n)}건을 지웠습니다.` }] : [];
  });
}

function swap(o: SyncInput, s: Stage): void {
  const cols = s.t.columns.map((c) => c.name).join(', ');
  // 법인 구분이 없는 표(환율, 계정과목)는 그룹이 함께 쓰므로 지우지 않고 더하거나 고치기만 한다
  if (s.m.pair && s.m.mode === 'append') dropVouchers(o, s);
  if (s.m.mode === 'replace' && hasEntity(s.t)) o.mart.run(`DELETE FROM ${s.t.name} AS x WHERE x.entity_code = :e AND NOT ${THEIRS}`, { e: o.entity.entity_code, others: othersOf(o, s.t) });
  else if (s.stats.span) o.mart.run(`DELETE FROM ${s.t.name} AS x WHERE x.entity_code = :e AND NOT ${THEIRS} AND ${within(s.t)}`, { e: o.entity.entity_code, others: othersOf(o, s.t), from: s.stats.span[0], to: s.stats.span[1] });
  o.mart.run(`INSERT OR ${s.m.once ? 'IGNORE' : 'REPLACE'} INTO ${s.t.name} (${cols}, ${OWNER_COLUMN}) SELECT ${cols}, :src FROM temp.${s.name} ORDER BY rowid`, { src: o.src ?? null });
}
