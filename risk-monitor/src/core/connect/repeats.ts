// 번호가 같은 행이 또 있을 때 무엇으로 볼지 정한다. 한 건을 품목마다 나눠 적은 줄, 기간이 겹친 파일, 카드의 승인과 취소,
// 처음부터 다시 매긴 번호가 모두 '같은 번호'로 들어온다. 뭉뚱그려 마지막 것만 남기면 그만큼 금액이 사라진다.
import type { Db, Params, SqlValue } from '../db/types.ts';
import { OWNER_COLUMN } from '../dict/ddl.ts';
import type { TableDef } from '../dict/tables.ts';
import { canMake, plainText, shortHash } from './made.ts';
import { parseDate, parseNumber, toText } from './parse.ts';
import type { SourceConnection, SourceRow, TableMapping } from './types.ts';

/** 한 건을 여러 줄로 적기도 하는 표와, 줄마다 다를 수 있는 앞 문서의 번호. 그 번호가 다르면 더하지 않고 나눈다(발주마다 송장 금액을 견주므로) */
export const LINED: Record<string, string | null> = { purchase_orders: null, sales_orders: null, goods_receipts: 'po_no', ap_invoices: 'po_no', payments: 'invoice_id', ar_invoices: 'so_no', sales_returns: 'ar_id' };
/** 줄을 모을 때 더하는 열과, 줄마다 다르면 한 건에는 적을 수 없는 열 */
const ADDS = ['amount', 'amount_krw', 'supply_amount', 'vat_amount', 'qty', 'defect_qty', 'collected_krw'];
const PER_LINE = ['item_code', 'unit_price', 'list_price', 'discount_pct'];
const IDS = /^(account_no|card_id|vendor_id|customer_id|emp_id|account_id|payee_account|counterparty_account)$/;

/** 한 달에 한 줄인 표. 급여와 상여, 로트마다 적은 재고처럼 나눠 적은 줄은 더해야 맞다. most보다 많은 줄이 겹치면 나눠 적은 것이 아니라 열을 잘못 이은 것이다 */
const MONTHLY: Record<string, { adds: string[]; most: number; why: string }> = {
  payroll: { adds: ['base_pay_krw', 'overtime_hours', 'overtime_pay_krw', 'gross_pay_krw'], most: 3, why: '급여와 상여처럼 같은 달에 나눠 준 것' },
  inventory_balances: { adds: ['qty', 'value_krw'], most: 20, why: '로트나 위치마다 나눠 적은 것' },
  intercompany_balances: { adds: ['amount_krw'], most: 20, why: '계정마다 나눠 적은 것' },
  fx_exposures: { adds: ['exposure_krw', 'hedged_krw'], most: 20, why: '계정마다 나눠 적은 것' },
};
/** 다달이 주는 급여와 따로 주는 돈 */
const BONUS = /상여|성과급|보너스|인센티브|격려금|연차\s*수당|소급|퇴직금|bonus|incentive|奖金|賞与|thưởng/i;
/** 고쳐 적은 지급일은 며칠 차이고, 급여와 상여를 주는 날은 이보다 떨어져 있다 */
const PAY_DAYS = 3;

/** 이만큼은 있어야 하고, 한 파일의 행 가운데 이 비율을 넘으면 번호를 처음부터 다시 매긴 것으로 본다 */
const AGAIN_FROM = 3;
const AGAIN_SHARE = 0.2;
const restarts = (n: number, of: number): boolean => n >= AGAIN_FROM && n >= of * AGAIN_SHARE;
/** 두 파일에 다 있는 날의 거래가 이만큼 같으면 같은 자료를 다시 내려받은 것이고, 아니면 다른 계좌의 자료다 */
const SAME_PERIOD = 0.7;
/** 번호가 같은 거래의 열에 여덟은 날짜와 상대까지 같아야 한 건을 여러 줄로 나눈 자료로 본다 */
const LINES_SHARE = 0.8;
/** 여러 줄로 적은 건의 열에 아홉이 줄마다 금액이 같으면 합계를 되풀이해 적은 자료다 */
const FLAT_SHARE = 0.9;

export interface Repeats {
  /** 한 건을 여러 줄로 적은 자료. sum은 줄을 더한 것, once는 줄마다 합계를 되풀이해 적어 한 번만 센 것, voucher는 전표의 줄에 차례를 붙인 것 */
  lines?: { how: 'sum' | 'once' | 'voucher'; rows: number; entries: number; /** 품목이나 단가가 여러 가지인 건 */ mixed: number; /** 앞 문서의 번호가 달라 나눈 건 */ divided: number; example: string };
  /** 한 달치를 여러 줄로 나눠 적어 더한 것 */
  monthly?: { rows: number; entries: number; example: string; why: string };
  /** 전표번호가 날마다 처음부터라 앞에 날짜를 붙인 전표 */
  dated?: number;
  /** 다른 파일에도 똑같이 있어 한 번만 남긴 것. close는 겹친 날의 거래가 얼마나 같은지(지어 붙인 번호일 때만) */
  overlap: number;
  close?: number;
  /** 다른 파일의 똑같은 거래지만 다른 계좌의 것으로 보아 둘 다 남긴 것 */
  apart?: number;
  /** 번호가 같고 날짜나 상대, 금액 하나만 달라 뒤의 것으로 바꾼 것 */
  changed: number;
  changedExample?: string;
  /** 번호를 처음부터 다시 매긴 것 같아 넣을 수 없다. where는 어디에서 되풀이되는지 */
  restart?: { n: number; example: string; where: '파일' | '한 파일' | '앞에 받은 자료' };
  /** 번호는 같은데 다른 거래라 뒤에 -2를 붙여 모두 넣은 것 */
  renamed: number;
  renamedExample?: string;
  /** 카드 사용과 그 취소를 짝지은 것 */
  cancels: number;
  canceled: number;
  /** 일부만 취소해 따로 둔 것 */
  partial: number;
  /** 되풀이해 적혀 뺀 원화 금액. 원천의 합계와 견줄 때 쓴다 */
  amount: number;
}
export const noRepeats = (): Repeats => ({ overlap: 0, changed: 0, renamed: 0, cancels: 0, canceled: 0, partial: 0, amount: 0 });

/** 누구와 한 거래인지 견줄 열. 이름은 파일마다 다르게 적으므로 번호가 있으면 번호만 본다 */
function parties(t: TableDef, m: TableMapping): string[] {
  const has = (name: string | undefined): name is string => !!name && !!m.columns[name]?.from?.length && m.columns[name].transform !== 'made' && t.columns.some((c) => c.name === name);
  const ids = t.columns.map((c) => c.name).filter((n) => IDS.test(n) && !t.key.includes(n) && has(n));
  if (ids.length) return ids;
  if (has(t.titleColumn) && /_name$/.test(t.titleColumn)) return [t.titleColumn];
  return t.columns.map((c) => c.name).filter((n) => /_name$/.test(n) && has(n)).slice(0, 1);
}

/** 거래마다 번호가 하나씩 있는 표면 그 번호의 열. 거래처나 계약처럼 번호가 그 자체인 표는 같은 번호의 뒤엣것이 고친 것이다 */
function numberOf(t: TableDef): string | null {
  const own = t.key.filter((k) => k !== 'entity_code');
  return own.length === 1 && t.dateColumn && (canMake(t, own[0]) || t.name in LINED || t.name === 'journal_entries') ? own[0] : null;
}

/**
 * 지금 이은 번호가 처음부터 다시 매긴 것인지 원천을 읽어 본다. '전표번호'라고 적혀 있어도 달마다 1번부터면 다른 거래의 번호와 겹친다.
 * 여러 번 끝까지 읽어도 되는 원천에서만 부른다
 */
export async function renumbered(source: SourceConnection, t: TableDef, m: TableMapping, monthFirst: boolean): Promise<boolean> {
  const number = numberOf(t);
  const from = (n: string | undefined): string[] => (n && m.columns[n]?.from) || [];
  const [no, date] = [number ? from(number)[0] : undefined, from(t.dateColumn)[0]];
  if (!no || !date || m.lookups?.length) return false;
  const who = parties(t, m).map((n) => from(n)[0]);
  const back = t.name === 'card_transactions' ? [...from('approval_status'), ...from('amount_krw'), ...from('amount')] : [];
  const canceled = (r: SourceRow): boolean => back.some((f) => { const s = toText(r[f]); return !!s && (/취소|cancel|void/i.test(s) || (parseNumber(s) ?? 0) < 0); });
  const money = ['amount_krw', 'amount', 'qty', 'qty_diff'].flatMap(from).slice(0, 1);
  const met = new Map<string, { what: string; at: number; sizes: Set<string> }>();
  for (const [at, name] of [m.source, ...(m.more ?? [])].entries()) {
    let [rows, again] = [0, 0];
    for await (const part of source.read(name, { columns: [...new Set([no, date, ...who, ...money, ...back])], where: (m.filter ?? []).map((f) => ({ column: f.column, op: 'in' as const, value: f.values })), batch: 5000 })) for (const r of part) {
      const k = toText(r[no]);
      if (k == null || canceled(r)) continue;
      rows += 1;
      const what = [parseDate(r[date], { monthFirst, order: m.columns[t.dateColumn!].order }) ?? '', ...who.map((f) => plainText(r[f]))].join('|');
      const size = money.map((f) => plainText(r[f])).join('|');
      const was = met.get(k);
      if (!was) met.set(k, { what, at, sizes: new Set([size]) });
      // 한 파일 안에서 금액만 다르면 품목마다 나눈 줄이고, 다른 파일이면 본사와 공장처럼 따로 매긴 번호다
      else if (was.what !== what || (was.at !== at && !was.sizes.has(size))) again += 1;
      else if (was.at === at) was.sizes.add(size);
    }
    if (restarts(again, rows)) return true;
  }
  return false;
}

export interface RepeatInput {
  db: Db;
  /** 임시 표의 이름. 주인 열(_src)에는 몇 번째 파일의 행인지 적혀 있다 */
  stage: string;
  t: TableDef;
  m: TableMapping;
  files: string[];
  /** 새것만 더할 때, 이 연결이 앞에 넣어 둔 행을 고르는 조건. 표의 별명은 x다 */
  held?: { where: string; params: Params };
}

type Sql = (alias: string) => string;
/** 견줄 때 보는 것: 번호, 날짜, 상대, 금액 */
interface Deal { id: number; f: number; no: string; day: string; who: string; size: string }
interface Ctx extends RepeatInput { number: string | null; made: boolean; has: (column: string) => boolean; day: Sql; who: Sql; size: Sql; on: (a: string, b: string) => string; keys: Sql; out: Repeats }

const FILE = OWNER_COLUMN;
const fileOf: Sql = (a) => `CAST(${a}.${FILE} AS INTEGER)`;
const get = <T>(x: Ctx, sql: string, params?: Params): T => x.db.get<Record<string, SqlValue>>(sql, params) as T;
const count = (x: Ctx, sql: string, params?: Params): number => Number(get<{ n: number } | undefined>(x, sql, params)?.n ?? 0);
const dealOf = (x: Ctx, a: string): string => `${x.day(a)} AS day, ${x.who(a)} AS who, ${x.size(a)} AS size`;
/** 번호가 같은 두 거래에서 날짜, 상대, 금액 가운데 다른 것의 수. 하나만 다르면 고쳐 적은 같은 거래로, 둘부터는 다른 거래로 본다 */
const gap = (a: Omit<Deal, 'id' | 'f' | 'no'>, b: Omit<Deal, 'id' | 'f' | 'no'>): number => Number(a.day !== b.day) + Number(a.who !== b.who) + Number(String(a.size) !== String(b.size));
const sameDoc = (a: Deal, b: Deal): boolean => a.day === b.day && a.who === b.who;

export function settleRepeats(input: RepeatInput): Repeats {
  const x = context(input);
  const { db, stage, t, files, held, number, made, out } = x;
  const all = count(x, `SELECT count(*) AS n FROM ${stage}`);
  const some = count(x, `SELECT count(*) AS n FROM (SELECT 1 FROM ${stage} s GROUP BY ${x.keys('s')} HAVING count(*) > 1 LIMIT 1)`) > 0;
  if (!all || (!some && !held)) return out;
  if (some) db.exec(`CREATE INDEX temp.${stage}_no ON ${stage}(${t.key.join(', ')}, ${FILE})`);
  // 고치는 동안 줄어든 금액은 원천에 되풀이해 적혀 있던 것이다
  const total = (): number => (x.has('amount_krw') ? Number(get<{ s: number }>(x, `SELECT total(amount_krw) AS s FROM ${stage}`).s) : 0);
  const was = total();
  if (t.name === 'card_transactions') pairCancels(x);
  if (some && t.name in MONTHLY) { monthly(x); out.amount = was - total(); return out; }
  if (some && number && !made) {
    if (t.name === 'journal_entries') vouchers(x);
    else if (t.name in LINED) lines(x);
    inFile(x, all / files.length);
  }
  if (some && files.length > 1 && !out.restart) { if (made) madeTwice(x); else acrossFiles(x); }
  if (held && number && !made && !out.restart) againstHeld(x);
  out.amount = was - total();
  return out;
}

function context(input: RepeatInput): Ctx {
  const { t, m } = input;
  const has = (name: string): boolean => t.columns.some((c) => c.name === name);
  const number = numberOf(t);
  const who = parties(t, m);
  const money = ['amount_krw', 'amount', 'qty', 'qty_diff'].filter(has);
  // 번호가 그 자체인 표는 나머지 열이 모두 같아야 같은 내용이다
  const rest = t.columns.map((c) => c.name).filter((n) => !t.key.includes(n));
  const bare = (s: string): string => `replace(replace(replace(coalesce(${s}, ''), ' ', ''), '(주)', ''), '㈜', '')`;
  return {
    ...input, has, number, made: !!number && m.columns[number]?.transform === 'made', out: noRepeats(),
    day: (a) => (t.dateColumn ? `substr(coalesce(${a}.${t.dateColumn}, ''), 1, 10)` : "''"),
    who: (a) => (who.length ? who.map((c) => bare(`${a}.${c}`)).join(" || '|' || ") : "''"),
    size: (a) => (!number ? `json_array(${rest.map((c) => `${a}.${c}`).join(', ')})` : money.length ? `coalesce(${[...money.map((c) => `${a}.${c}`), "''"].join(', ')})` : "''"),
    on: (a, b) => t.key.map((k) => `${a}.${k} = ${b}.${k}`).join(' AND '),
    keys: (a) => t.key.map((k) => `${a}.${k}`).join(', '),
  };
}

/** 임시로 쓸 표를 만들어 일을 하고 지운다 */
function withTable(x: Ctx, select: string, f: (name: string) => void): void {
  const name = `${x.stage}_h`;
  x.db.exec(`CREATE TEMP TABLE ${name} AS ${select}`);
  try { f(`temp.${name}`); } finally { x.db.exec(`DROP TABLE temp.${name}`); }
}

/** 번호 뒤에 차례를 붙인다. file을 주면 그 파일에서만 비어 있으면 된다. 겹친 파일에서도 같은 줄은 같은 번호가 되어야 한 번만 센다 */
function rename(x: Ctx, id: number, no: string, o: { file?: number; from?: number; tail?: string; free?: (next: string) => boolean } = {}): void {
  for (let k = o.from ?? 2; ; k += 1) {
    const next = o.tail ? `${no}-${o.tail}${k > 2 ? k - 1 : ''}` : `${no}-${k}`;
    if (x.db.get(`SELECT 1 AS hit FROM ${x.stage} WHERE ${x.number} = :next ${o.file == null ? '' : `AND ${FILE} = '${o.file}'`} LIMIT 1`, { next }) || (o.free && !o.free(next))) continue;
    x.db.run(`UPDATE ${x.stage} SET ${x.number} = :next WHERE rowid = :id`, { next, id });
    return;
  }
}
const renamed = (x: Ctx, no: string): void => { x.out.renamed += 1; x.out.renamedExample ??= no; };
const changed = (x: Ctx, no: string): void => { x.out.changed += 1; x.out.changedExample ??= no; };

/** 한 달에 한 줄인 표에서 겹친 줄. 나눠 적은 것은 더하고, 다시 내려받은 것은 한 번만 세고, 고쳐 적은 것은 뒤 파일의 것으로 바꾼다 */
function monthly(x: Ctx): void {
  const { db, stage, t, files, out } = x;
  const { adds, most, why } = MONTHLY[t.name];
  const label = t.key.find((k) => /^(item_code|counterparty_code)$/.test(k)) ?? t.key.at(-1)!;
  const what = `json_array(${t.columns.map((c) => c.name).filter((n) => !t.key.includes(n)).map((n) => `s.${n}`).join(', ')})`;
  /** 금액이 가장 큰 줄에 나머지를 더한다. 계좌와 지급일은 그 줄의 것이다 */
  const add = (select: string): number => {
    let gone = 0;
    withTable(x, `SELECT id, g, first_value(id) OVER (PARTITION BY g ORDER BY size DESC, id) AS first FROM (${select})`, (h) => {
      db.run(`UPDATE ${stage} AS s SET ${adds.map((c) => `${c} = g.${c}`).join(', ')} FROM (SELECT h.first, ${adds.map((c) => `sum(s.${c}) AS ${c}`).join(', ')} FROM ${h} h JOIN ${stage} s ON s.rowid = h.id GROUP BY h.first) g WHERE s.rowid = g.first`);
      gone = db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT id FROM ${h} WHERE id <> first)`).changes;
    });
    return gone;
  };
  const tell = (rows: number, entries: number, example: string): void => { out.monthly = { rows: rows + (out.monthly?.rows ?? 0), entries: entries + (out.monthly?.entries ?? 0), example: out.monthly?.example ?? example, why }; };
  const size = `abs(coalesce(s.${t.amountColumn}, 0)) AS size`;

  const g = get<{ keys: number; rows: number; flat: number; example: string }>(x, `SELECT count(*) AS keys, total(n) AS rows, total(kinds = 1) AS flat, min(no) AS example FROM (SELECT count(*) AS n, count(DISTINCT ${what}) AS kinds, min(s.${label}) AS no FROM ${stage} s GROUP BY ${x.keys('s')}, s.${FILE} HAVING count(*) > 1)`);
  if (g.keys) {
    if (g.rows > g.keys * most) return;
    const dup = `SELECT ${x.keys('s')}, s.${FILE} AS f FROM ${stage} s GROUP BY ${x.keys('s')}, s.${FILE} HAVING count(*) > 1`;
    // 겹친 줄이 거의 다 똑같으면 나눠 적은 것이 아니라 같은 줄이 되풀이된 것이다
    if (g.flat >= g.keys * FLAT_SHARE) out.overlap += db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT id FROM (SELECT s.rowid AS id, row_number() OVER (PARTITION BY ${x.keys('s')}, s.${FILE}, ${what} ORDER BY s.rowid) AS nth FROM ${stage} s) WHERE nth > 1)`).changes;
    else { add(`SELECT s.rowid AS id, json_array(${x.keys('s')}, s.${FILE}) AS g, ${size} FROM ${stage} s JOIN (${dup}) d ON ${x.on('s', 'd')} AND s.${FILE} = d.f`); tell(g.rows, g.keys, g.example); }
  }
  if (files.length < 2) return;
  interface Part { id: number; f: number; no: string; day: string; what: string }
  const seen = new Map<string, Part[]>();
  const drop: number[] = [];
  const edits: string[] = [];
  const paid = t.name === 'payroll';
  const far = (a: string, b: string): boolean => !!a && !!b && Math.abs(Date.parse(a) - Date.parse(b)) > PAY_DAYS * 86_400_000;
  for (const { key, ...r } of db.all<Part & { key: string }>(`SELECT s.rowid AS id, ${fileOf('s')} AS f, s.${label} AS no, json_array(${x.keys('s')}) AS key, ${paid ? "substr(coalesce(s.pay_date, ''), 1, 10)" : "''"} AS day, ${what} AS what FROM ${stage} s
    JOIN (SELECT ${x.keys('s')} FROM ${stage} s GROUP BY ${x.keys('s')} HAVING count(DISTINCT s.${FILE}) > 1) g ON ${x.on('s', 'g')} ORDER BY s.${FILE}, s.rowid`)) {
    const list = seen.get(key);
    if (!list) { seen.set(key, [r]); continue; }
    const apart = (k: Part): boolean => paid && k.what !== r.what && (BONUS.test(files[k.f]) !== BONUS.test(files[r.f]) || far(k.day, r.day));
    const at = list.findIndex((k) => !apart(k));
    if (at < 0) { list.push(r); continue; }
    drop.push(list[at].id);
    if (list[at].what === r.what) out.overlap += 1; else edits.push(r.no);
    list[at] = r;
  }
  db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(drop) });
  for (const no of edits) changed(x, no);
  const parts = [...seen.values()].filter((l) => l.length > 1);
  if (!parts.length) return;
  db.exec(`CREATE TEMP TABLE ${stage}_p (id INTEGER, g INTEGER)`);
  try {
    db.run(`INSERT INTO temp.${stage}_p SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(:rows)`, { rows: JSON.stringify(parts.flatMap((l, i) => l.map((k) => [k.id, i]))) });
    add(`SELECT p.id, p.g, ${size} FROM temp.${stage}_p p JOIN ${stage} s ON s.rowid = p.id`);
  } finally { db.exec(`DROP TABLE temp.${stage}_p`); }
  tell(parts.reduce((n, l) => n + l.length, 0), parts.length, parts[0][0].no);
}

/** 한 파일 안에서 한 건을 품목이나 앞 문서마다 한 줄로 적은 자료를 한 건으로 모은다 */
function lines(x: Ctx): void {
  const { db, stage, t, number, has, out } = x;
  const link = LINED[t.name];
  const linked = link && x.m.columns[link]?.from?.length ? `coalesce(s.${link}, '')` : null;
  const one = `count(DISTINCT ${x.day('s')}) = 1 AND count(DISTINCT ${x.who('s')}) = 1`;
  // 수량에 단가를 곱한 것이 금액이면 그 줄의 금액이고, 아니면 한 건의 합계를 줄마다 되풀이해 적은 것일 수 있다
  const own = has('qty') && has('unit_price') ? `total(${['supply_amount', 'amount'].filter(has).map((c) => `abs(s.qty * s.unit_price - s.${c}) <= abs(s.${c}) * 0.01`).join(' OR ')})` : '0';
  const flat = `count(DISTINCT ${x.size('s')}) = 1 AND ${own} < count(*)`;
  const g = get<{ groups: number; same: number; flat: number; docs: number; example: string }>(x, `SELECT count(*) AS groups, total(one) AS same, total(one AND flat) AS flat, total(one AND docs > 1) AS docs, min(CASE WHEN one THEN no END) AS example FROM (
    SELECT min(s.${number}) AS no, (${one}) AS one, (${flat}) AS flat, ${linked ? `count(DISTINCT ${linked})` : '1'} AS docs FROM ${stage} s GROUP BY ${x.keys('s')}, s.${FILE} HAVING count(*) > 1)`);
  if (!g.same || g.same < g.groups * LINES_SHARE) return;
  const once = g.flat >= g.same * FLAT_SHARE && !(link === 'invoice_id' && g.docs);
  const doc = once || !linked ? "''" : linked;
  const items = has('item_code') ? `count(DISTINCT coalesce(s.item_code, '')${has('unit_price') ? " || '|' || coalesce(s.unit_price, '')" : ''})` : '1';
  withTable(x, `WITH g AS (SELECT ${x.keys('s')}, s.${FILE} AS f FROM ${stage} s GROUP BY ${x.keys('s')}, s.${FILE} HAVING count(*) > 1 AND ${one}${once ? ` AND ${flat}` : ''}),
    d AS (SELECT ${x.keys('s')}, s.${FILE} AS f, ${doc} AS doc, min(s.rowid) AS first, ${items} AS items FROM ${stage} s JOIN g ON ${x.on('s', 'g')} AND s.${FILE} = g.f GROUP BY ${x.keys('s')}, s.${FILE}, doc),
    n AS (SELECT d.*, row_number() OVER (PARTITION BY ${x.keys('d')}, d.f ORDER BY d.first) AS nth FROM d)
    SELECT s.rowid AS id, n.first, n.items, n.nth FROM ${stage} s JOIN n ON ${x.on('s', 'n')} AND s.${FILE} = n.f AND ${doc} = n.doc`, (h) => {
    const n = get<{ n: number; entries: number; mixed: number; divided: number }>(x, `SELECT count(*) AS n, total(id = first AND nth = 1) AS entries, total(id = first AND items > 1) AS mixed, total(id = first AND nth = 2) AS divided FROM ${h}`);
    out.lines = { how: once ? 'once' : 'sum', rows: n.n, entries: n.entries, mixed: once ? 0 : n.mixed, divided: n.divided, example: g.example };
    if (!once) {
      const [adds, blanks] = [ADDS.filter(has), PER_LINE.filter(has)];
      db.run(`UPDATE ${stage} AS s SET ${[...adds.map((c) => `${c} = g.${c}`), ...blanks.map((c) => `${c} = CASE WHEN g.items > 1 THEN NULL ELSE s.${c} END`)].join(', ')}
        FROM (SELECT h.first, max(h.items) AS items, ${adds.map((c) => `sum(s.${c}) AS ${c}`).join(', ')} FROM ${h} h JOIN ${stage} s ON s.rowid = h.id GROUP BY h.first HAVING count(*) > 1) g WHERE s.rowid = g.first`);
    }
    db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT id FROM ${h} WHERE id <> first)`);
    db.run(`UPDATE ${stage} AS s SET ${number} = s.${number} || '-' || h.nth FROM ${h} h WHERE h.id = s.rowid AND h.nth > 1`);
  });
}

/** 차변과 대변을 한 줄에 적은 분개장은 전표 하나가 여러 줄이다. 줄마다 차례를 붙이고, 번호가 날마다 처음부터면 날짜도 붙인다 */
function vouchers(x: Ctx): void {
  const { db, stage, files, number, out } = x;
  const n = get<{ all_: number; again: number }>(x, `SELECT count(*) AS all_, total(days > 1) AS again FROM (SELECT count(DISTINCT ${x.day('s')}) AS days FROM ${stage} s GROUP BY ${x.keys('s')})`);
  if (n.again) {
    db.run(`UPDATE ${stage} AS s SET ${number} = replace(${x.day('s')}, '-', '') || '-' || s.${number}${restarts(n.again, n.all_) ? '' : ` WHERE s.${number} IN (SELECT s.${number} FROM ${stage} s GROUP BY ${x.keys('s')} HAVING count(DISTINCT ${x.day('s')}) > 1)`}`);
    out.dated = n.again;
  }
  const again = `SELECT ${x.keys('s')} FROM ${stage} s GROUP BY ${x.keys('s')} HAVING count(*) > 1`;
  if (files.length > 1) {
    // 겹친 파일에서 똑같은 줄은 그 파일에 있는 만큼만 센다
    withTable(x, `SELECT s.rowid AS id, ${x.keys('s')}, ${fileOf('s')} AS f, what, row_number() OVER (PARTITION BY ${x.keys('s')}, s.${FILE}, what ORDER BY s.rowid) AS k
      FROM (SELECT s.rowid, s.*, json_array(${x.day('s')}, s.account_debit, s.account_credit, s.amount_krw) AS what FROM ${stage} s JOIN (${again}) g ON ${x.on('s', 'g')}) s`, (h) => {
      out.overlap += db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY ${x.keys('h')}, what, k ORDER BY f, id) AS nth FROM ${h} h) WHERE nth > 1)`).changes;
    });
  }
  withTable(x, `SELECT s.rowid AS id, row_number() OVER (PARTITION BY ${x.keys('s')} ORDER BY s.rowid) AS nth FROM ${stage} s JOIN (${again}) g ON ${x.on('s', 'g')}`, (h) => {
    const c = get<{ n: number; entries: number; example: string }>(x, `SELECT count(*) AS n, total(nth = 1) AS entries, (SELECT s.${number} FROM ${h} h JOIN ${stage} s ON s.rowid = h.id LIMIT 1) AS example FROM ${h}`);
    if (!c.n) return;
    out.lines = { how: 'voucher', rows: c.n, entries: c.entries, mixed: 0, divided: 0, example: c.example };
    // 붙이는 모양은 dict/voucher.ts의 pairNo와 같아야 한다
    db.run(`UPDATE ${stage} AS s SET ${number} = replace(replace(s.${number}, '[', '('), ']', ')') || '[' || h.nth || ']' FROM ${h} h WHERE h.id = s.rowid`);
  });
}

/** 한 파일 안에서 번호가 같은데 날짜나 상대, 금액이 다른 거래 */
function inFile(x: Ctx, rows: number): void {
  const { db, stage, number, out } = x;
  const what = `json_array(${x.day('s')}, ${x.who('s')}, ${x.size('s')})`;
  const g = get<{ again: number; example: string }>(x, `SELECT total(kinds - 1) AS again, min(CASE WHEN kinds > 1 THEN no END) AS example FROM (SELECT min(s.${number}) AS no, count(DISTINCT ${what}) AS kinds FROM ${stage} s GROUP BY ${x.keys('s')}, s.${FILE} HAVING count(*) > 1)`);
  if (!g.again) return;
  if (restarts(g.again, rows)) { out.restart = { n: g.again, example: g.example, where: '한 파일' }; return; }
  const seen = new Map<string, Set<string>>();
  for (const r of db.all<{ id: number; no: string; f: number; what: string }>(`SELECT s.rowid AS id, s.${number} AS no, ${fileOf('s')} AS f, ${what} AS what FROM ${stage} s JOIN (SELECT ${x.keys('s')}, s.${FILE} AS f FROM ${stage} s GROUP BY ${x.keys('s')}, s.${FILE} HAVING count(*) > 1) g ON ${x.on('s', 'g')} AND s.${FILE} = g.f ORDER BY s.rowid`)) {
    const key = `${r.f}|${r.no}`;
    const met = seen.get(key);
    if (!met) { seen.set(key, new Set([r.what])); continue; }
    if (met.has(r.what)) continue;
    met.add(r.what);
    rename(x, r.id, r.no, { file: r.f });
    renamed(x, r.no);
  }
}

/** 이어 읽은 파일 사이에서 번호가 같은 것. 똑같은 것은 뒤 파일의 것만 남기고, 하나만 다르면 고친 것으로, 나머지는 다른 거래로 본다 */
function acrossFiles(x: Ctx): void {
  const { db, stage, t, number, out } = x;
  out.overlap += db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT a.rowid FROM ${stage} a WHERE EXISTS (SELECT 1 FROM ${stage} b WHERE ${x.on('b', 'a')} AND ${fileOf('b')} > ${fileOf('a')} AND ${x.day('b')} = ${x.day('a')} AND ${x.who('b')} = ${x.who('a')} AND ${x.size('b')} = ${x.size('a')}))`).changes;
  const kinds = new Map<string, Deal[]>();
  const again = new Map<number, { n: number; example: string }>();
  const drop: number[] = [];
  const edits: string[] = [];
  const label = number ?? t.key.at(-1)!;
  for (const { key, ...r } of db.all<Deal & { key: string }>(`SELECT s.rowid AS id, ${fileOf('s')} AS f, s.${label} AS no, json_array(${x.keys('s')}) AS key, ${dealOf(x, 's')} FROM ${stage} s JOIN (SELECT ${x.keys('s')} FROM ${stage} s GROUP BY ${x.keys('s')} HAVING count(DISTINCT s.${FILE}) > 1) g ON ${x.on('s', 'g')} ORDER BY ${fileOf('s')}, s.rowid`)) {
    const list = kinds.get(key);
    if (!list) { kinds.set(key, [r]); continue; }
    if (list.some((k) => k.f === r.f)) continue;
    // 다시 내려받은 자료라면 거의 다 똑같아야 한다. 많은 것이 다르면 고친 것이 아니라 따로 매긴 번호다
    const a = again.get(r.f) ?? { n: 0, example: r.no };
    a.n += 1;
    again.set(r.f, a);
    const at = number ? list.findIndex((k) => gap(k, r) < 2) : 0;
    if (at < 0) { list.push(r); continue; }
    drop.push(list[at].id);
    edits.push(r.no);
    list[at] = r;
  }
  if (number) for (const [f, a] of again) {
    if (!restarts(a.n, count(x, `SELECT count(*) AS n FROM ${stage} s WHERE s.${FILE} = '${f}'`))) continue;
    out.restart = { n: [...again.values()].reduce((n, y) => n + y.n, 0), example: a.example, where: '파일' };
    return;
  }
  db.run(`DELETE FROM ${stage} WHERE rowid IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(drop) });
  for (const no of edits) changed(x, no);
  // 앞 파일의 것은 번호를 그대로 두어, 다음 달 파일을 더해도 이미 본 거래의 번호가 달라지지 않게 한다
  for (const list of kinds.values()) for (const [i, k] of list.entries()) if (i) { rename(x, k.id, k.no, { from: i + 1 }); renamed(x, k.no); }
}

/** 새것만 더할 때, 이 연결이 앞에 넣어 둔 것과 번호가 같은 것. 다른 거래면 덮어쓰지 않는다 */
function againstHeld(x: Ctx): void {
  const { db, stage, t, number, out } = x;
  const { where, params } = x.held!;
  const deal = (r: Record<string, SqlValue>, p: string): Deal => ({ id: Number(r.id), f: 0, no: String(r.no), day: String(r[`${p}day`]), who: String(r[`${p}who`]), size: String(r[`${p}size`]) });
  const rows = db.all<Record<string, SqlValue>>(`SELECT s.rowid AS id, s.${number} AS no, ${dealOf(x, 's')}, ${x.day('x')} AS wday, ${x.who('x')} AS wwho, ${x.size('x')} AS wsize FROM ${stage} s JOIN ${t.name} x ON x.entity_code = s.entity_code AND x.${number} = s.${number}
    WHERE ${where} AND NOT (${x.day('s')} = ${x.day('x')} AND ${x.who('s')} = ${x.who('x')} AND ${x.size('s')} = ${x.size('x')})`, params).map((r) => ({ now: deal(r, ''), was: deal(r, 'w') }));
  const others = rows.filter((r) => !sameDoc(r.now, r.was));
  if (restarts(others.length, count(x, `SELECT count(*) AS n FROM ${stage}`))) { out.restart = { n: others.length, example: others[0].now.no, where: '앞에 받은 자료' }; return; }
  for (const { now, was } of rows) {
    if (gap(now, was) < 2) { changed(x, now.no); continue; }
    // 지난번에 -2를 붙여 넣은 바로 그 거래면 같은 번호로 다시 넣는다
    rename(x, now.id, now.no, { free: (next) => { const y = db.get<Deal>(`SELECT ${dealOf(x, 'x')} FROM ${t.name} x WHERE x.${number} = :next AND ${where}`, { ...params, next }); return !y || gap(y, now) < 2; } });
    renamed(x, now.no);
  }
}

/**
 * 지어 붙인 번호가 두 파일에 다 있으면 같은 자료를 겹쳐 내려받았거나, 두 계좌에서 같은 날 똑같은 금액이 오간 것이다(이체 수수료 500원).
 * 두 파일에 다 있는 날의 거래를 통째로 견주어 거의 같으면 앞의 것으로 보고, 아니면 뒤 파일의 번호를 달리해 둘 다 남긴다
 */
function madeTwice(x: Ctx): void {
  const { db, stage, number, files, out } = x;
  const days = (f: string): string => `(SELECT ${x.day('s')} AS d, count(*) AS n FROM ${stage} s WHERE s.${FILE} = :${f} GROUP BY 1)`;
  let [hits, least] = [0, 0];
  const split = new Set<number>();
  for (const p of db.all<{ a: number; b: number; hit: number }>(`SELECT ${fileOf('a')} AS a, ${fileOf('b')} AS b, count(*) AS hit FROM ${stage} a JOIN ${stage} b ON ${x.on('b', 'a')} WHERE ${fileOf('a')} < ${fileOf('b')} GROUP BY 1, 2 ORDER BY 2, 1`)) {
    const both = count(x, `SELECT total(min(a.n, b.n)) AS n FROM ${days('a')} a JOIN ${days('b')} b ON a.d = b.d`, { a: String(p.a), b: String(p.b) });
    if (p.hit >= both * SAME_PERIOD) { hits += p.hit; least += both; } else split.add(p.b);
  }
  // 다른 계좌의 자료는 시트 이름으로 번호를 달리한다. 같은 파일을 다시 올려도 번호가 같다
  for (const b of split) out.apart = (out.apart ?? 0) + db.run(`UPDATE ${stage} SET ${number} = ${number} || '-${shortHash(files[b]).slice(0, 3)}' WHERE ${FILE} = '${b}' AND ${number} IN (SELECT s.${number} FROM ${stage} s WHERE ${fileOf('s')} < ${b})`).changes;
  out.overlap += db.run(`DELETE FROM ${stage} WHERE rowid NOT IN (SELECT min(s.rowid) FROM ${stage} s GROUP BY ${x.keys('s')})`).changes;
  if (least) out.close = hits / least;
}

interface CardRow extends Record<string, SqlValue> { id: number; f: string }

/** 카드 취소는 앞의 승인과 같은 승인번호로 다시 적힌다. 모두 취소했으면 승인 줄을 '취소'로 바꾸고, 일부만 취소했으면 취소한 금액을 음수로 따로 둔다 */
function pairCancels(x: Ctx): void {
  const { db, stage, held, out } = x;
  const number = x.number!;
  const back = (r: Record<string, SqlValue>): boolean => r.approval_status === '취소' || Number(r.amount_krw ?? r.amount ?? 0) < 0;
  const near = (a: SqlValue, b: SqlValue, slack = 0): boolean => a != null && b != null && Math.abs(Math.abs(Number(a)) - Math.abs(Number(b))) <= Math.abs(Number(a)) * slack;
  // 해외에서 쓴 것은 취소한 날의 환율이 달라 원화 금액이 조금 다르다
  const equal = (a: Record<string, SqlValue>, b: Record<string, SqlValue>): boolean => near(a.amount_krw, b.amount_krw) || near(a.amount, b.amount) || (a.currency !== 'KRW' && near(a.amount_krw, b.amount_krw, 0.05));
  const part = (r: CardRow): void => {
    const minus = (v: SqlValue): SqlValue => (v == null ? null : -Math.abs(Number(v)));
    db.run(`UPDATE ${stage} SET amount = :a, amount_krw = :k, approval_status = NULL WHERE rowid = :id`, { a: minus(r.amount), k: minus(r.amount_krw), id: r.id });
    rename(x, r.id, String(r[number]), { tail: '취소' });
    out.partial += 1;
  };
  const groups = new Map<string, CardRow[]>();
  for (const r of db.all<CardRow>(`SELECT x.rowid AS id, x.${FILE} AS f, x.* FROM ${stage} x JOIN (SELECT ${number} AS no FROM ${stage} GROUP BY 1 HAVING count(*) BETWEEN 2 AND 20) g ON g.no = x.${number} ORDER BY CAST(x.${FILE} AS INTEGER), x.rowid`)) {
    const list = groups.get(String(r[number]));
    if (list) list.push(r); else groups.set(String(r[number]), [r]);
  }
  for (const list of groups.values()) {
    if (!list.some(back)) continue;
    // 기간이 겹친 파일에 똑같이 적힌 줄은 먼저 하나만 남긴다
    const seen = new Map<string, string>();
    const rows = list.filter((r) => {
      const what = JSON.stringify([r.used_at, r.card_id, r.amount, r.amount_krw, r.approval_status]);
      if ((seen.get(what) ?? r.f) !== r.f) { db.run(`DELETE FROM ${stage} WHERE rowid = :id`, { id: r.id }); out.overlap += 1; return false; }
      seen.set(what, r.f);
      return true;
    });
    const uses = rows.filter((r) => !back(r));
    for (const c of rows.filter(back)) {
      const at = uses.findIndex((u) => equal(u, c) && (u.card_id == null || c.card_id == null || u.card_id === c.card_id));
      if (at >= 0) {
        const [u] = uses.splice(at, 1);
        db.run(`UPDATE ${stage} SET approval_status = '취소' WHERE rowid = :id`, { id: u.id });
        db.run(`DELETE FROM ${stage} WHERE rowid = :id`, { id: c.id });
        out.cancels += 1;
        out.canceled += Number(u.amount_krw ?? 0);
      } else if (uses.some((u) => Math.abs(Number(u.amount_krw ?? u.amount ?? 0)) > Math.abs(Number(c.amount_krw ?? c.amount ?? 0)))) part(c);
    }
  }
  if (!held) return;
  // 새것만 더할 때는 앞에 넣어 둔 승인을 취소로 바꾼다. 같은 줄을 다시 읽어도 결과가 같다
  const columns = db.columns('card_transactions').filter((c) => c !== FILE);
  for (const c of db.all<CardRow>(`SELECT n.rowid AS id, n.* FROM ${stage} n WHERE (n.approval_status = '취소' OR n.amount_krw < 0) AND EXISTS (SELECT 1 FROM card_transactions x WHERE x.entity_code = n.entity_code AND x.${number} = n.${number} AND ${held.where})`, held.params)) {
    const u = db.get<Record<string, SqlValue>>(`SELECT x.* FROM card_transactions x WHERE x.entity_code = :entity AND x.${number} = :no AND ${held.where}`, { ...held.params, entity: c.entity_code, no: c[number] })!;
    if (Number(u.amount_krw ?? 0) <= 0) continue;
    if (equal(u, c)) {
      db.run(`UPDATE ${stage} SET ${columns.map((k) => `${k} = :${k}`).join(', ')} WHERE rowid = :id`, { ...Object.fromEntries(columns.map((k) => [k, k === 'approval_status' ? '취소' : u[k]])), id: c.id });
      out.cancels += 1;
      out.canceled += Number(u.amount_krw ?? 0);
    } else if (Number(u.amount_krw) > Math.abs(Number(c.amount_krw ?? 0))) part(c);
  }
}
