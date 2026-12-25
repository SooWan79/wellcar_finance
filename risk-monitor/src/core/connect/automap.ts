// 원천의 표와 열을 표준 표에 짝지어 준다. 표준 ERP 이름 사전이 먼저고, 없으면 이름과 값의 모양을 견준다.
// 짝마다 연결 가능성(0~100)을 적어 사람이 낮은 것부터 확인하게 한다.
import type { ColumnDef, TableDef } from '../dict/tables.ts';
import { SOURCE_TABLES, TABLE } from '../dict/tables.ts';
import type { ColumnMapping, LinePair, Lookup, RowFilter, SourceColumn, SourceConnection, SourceTable, TableMapping } from './types.ts';
import { FAMILIES, listOf } from './presets.ts';
import type { Candidate, Preset, PresetFamily } from './presets.ts';
import { TABLE_ALIASES, aliasesOf, companyColumn, ofCompany, valueOf } from './aliases.ts';
import { PER_HUNDRED, currencyUnit, likelyRate, saysWon, scaleOf } from './fx.ts';
import { plainName, similarity } from './names.ts';
import { DEBIT, lineColumn, pairUp, pairedAmount, sidesIn, sidesOf } from './lines.ts';
import { parseNumber, toText } from './parse.ts';
import { coerce } from './transform.ts';

export interface AutomapOptions {
  entity: { currency: string; country: string };
  /** 한 원천에 여러 회사가 있을 때 읽을 회사 코드 */
  company?: string;
  /** 이 원천 표만 본다 */
  only?: string[];
  /** 사람이 고른 넣을 곳. 표 이름이 낯설고 빠진 열이 있어도 비슷한 열을 이어 준다 */
  to?: string;
}

interface Loaded extends SourceTable { columns: SourceColumn[] }

/** 스키마나 파일 이름을 뺀 표 이름. 'SAPHANADB.LFA1'은 'LFA1', '구매/발주'는 '발주' */
export const baseName = (name: string): string => name.split(/[./]/).pop() ?? name;

/** 이름만 보고 열까지 살펴볼 표를 고른다. ERP에는 표가 수만 개 있어 모두 열어 볼 수 없다 */
const MAX_SCAN = 150;

export async function automap(source: SourceConnection, o: AutomapOptions): Promise<TableMapping[]> {
  // 표 하나만 골라 맞출 때도 회사 코드나 전표 줄은 다른 표에 있을 수 있어, 함께 읽을 표는 모두에서 찾는다
  const all = await source.tables();
  const tables = all.filter((t) => !o.only?.length || o.only.includes(t.name));
  const byBase = new Map<string, SourceTable>();
  for (const t of [...tables, ...all]) if (!byBase.has(baseName(t.name).toUpperCase())) byBase.set(baseName(t.name).toUpperCase(), t);
  const loaded = new Map<string, Loaded>();
  const load = async (t: SourceTable): Promise<Loaded> => {
    let hit = loaded.get(t.name);
    if (!hit) { hit = { ...t, columns: await source.columns(t.name) }; loaded.set(t.name, hit); }
    return hit;
  };

  const out = new Map<string, TableMapping>();
  for (const family of FAMILIES) {
    // 이름이 우연히 하나 겹친 것과 구분하려고, 주 표가 둘 이상 보이거나 고른 표일 때만 그 ERP로 본다
    const mains = family.presets.filter((p) => tables.includes(byBase.get(p.source)!));
    if (mains.length < 2 && !o.only?.length) continue;
    for (const p of mains) {
      if (out.has(p.target)) continue;
      const found = new Map<string, Loaded>();
      for (const name of new Set([p.source, ...(p.lookups ?? []).map((l) => l.source)])) { const t = byBase.get(name); if (t) found.set(name, await load(t)); }
      const m = fromPreset(p, family, found, o);
      if (m) out.set(p.target, m);
    }
  }

  const used = new Set([...out.values()].flatMap((m) => [m.source, ...(m.lookups ?? []).map((l) => l.source)]));
  const rest = tables.filter((t) => !used.has(t.name));
  const targets = SOURCE_TABLES.filter((t) => !out.has(t.name));
  const scan = rest.map((t) => ({ t, s: Math.max(0, ...targets.map((x) => tableNameScore(t, x))) })).sort((a, b) => b.s - a.s).slice(0, MAX_SCAN);
  const pairs: { score: number; m: TableMapping }[] = [];
  for (const { t } of scan) {
    const l = await load(t);
    const fits: { score: number; m: TableMapping; read: number }[] = [];
    for (const target of targets) {
      const nameScore = tableNameScore(t, target);
      const m = byName(target, l, o);
      if (!m) continue;
      const mapped = target.columns.filter((c) => c.name !== 'entity_code' && m.columns[c.name]);
      const cover = mapped.length / (target.columns.length - 1);
      const must = target.columns.filter((c) => c.name !== 'entity_code' && (c.required || target.key.includes(c.name)));
      // 표 이름이 낯설어도 꼭 있어야 할 열이 둘 이상이고 모두 분명하면 그 표로 본다
      const full = must.length > 1 && must.every((c) => m.columns[c.name]?.from && (m.columns[c.name].confidence ?? 0) >= 80);
      const score = Math.max(nameScore * 0.55 + cover * 0.45, full ? 0.45 + cover * 0.2 : 0);
      // 번호마다 차변과 대변의 합계가 같으면 이름이 무엇이든 분개장이다. 은행 거래도 입금과 출금을 대변과 차변으로 적지만 번호마다 한 줄이다
      const lines = target.name === 'journal_entries' ? linesIn(l.columns) : null;
      if (lines && (await numbering(source, m, lines)).balanced >= (lines.signed ? SIGNED : 0.5)) { fits.push({ score: 0.95, m, read: l.columns.length }); continue; }
      if (score >= 0.45 && (full || nameScore >= 0.3 || cover >= 0.7)) fits.push({ score, m, read: new Set(Object.values(m.columns).flatMap((x) => x.from ?? [])).size });
    }
    // '법인카드_12월'처럼 이름은 카드 목록인데 열은 카드 사용 내역인 파일이 있다. 다른 표보다 훨씬 적은 열만 읽는 짝은 이름이 비슷해도 뒤로 미룬다
    const most = Math.max(...fits.map((f) => f.read));
    for (const f of fits) pairs.push({ score: f.score * Math.min(1, f.read / most / 0.6), m: f.m });
  }
  for (const { m } of pairs.sort((a, b) => b.score - a.score)) if (!out.has(m.target) && !used.has(m.source)) { out.set(m.target, m); used.add(m.source); }
  // 달마다 나뉜 파일은 열 이름이 같다. DB에서는 백업해 둔 표일 수 있어 시트만 이어 읽는다
  const heads = (t: Loaded) => t.columns.map((c) => c.name).sort().join('\n');
  for (const m of out.values()) {
    const main = loaded.get(m.source)!;
    if (m.origin !== BY_NAME || main.kind !== 'sheet' || main.columns.length < 3) continue;
    const more = [...loaded.values()].filter((t) => !used.has(t.name) && heads(t) === heads(main)).map((t) => t.name).sort();
    if (more.length) { m.more = more; for (const n of more) used.add(n); }
  }
  if (o.to && !out.has(o.to) && tables.length === 1) out.set(o.to, byName(TABLE[o.to], await load(tables[0]), o, true)!);
  await readLines(source, out, all, load, used, o);
  for (const m of out.values()) if (m.origin === BY_NAME) await tune(source, m, loaded);
  evenZeros(out, loaded);
  return SOURCE_TABLES.flatMap((t) => out.get(t.name) ?? []);
}

/** 이름이 가장 비슷한 표준 표. 사람이 고르기 시작할 자리로만 쓴다 */
export function guessTarget(t: SourceTable): string | null {
  const [best] = SOURCE_TABLES.map((x) => ({ x, s: tableNameScore(t, x) })).sort((a, b) => b.s - a.s);
  return best && best.s >= 0.4 ? best.x.name : null;
}

// ───────────── ERP 표준 이름 ─────────────

function fromPreset(p: Preset, family: PresetFamily, found: Map<string, Loaded>, o: AutomapOptions): TableMapping | null {
  const def = TABLE[p.target];
  const main = found.get(p.source)!;
  const col = (t: Loaded | undefined, name: string) => t?.columns.find((c) => c.name.toUpperCase() === name.toUpperCase());
  const lookups = (p.lookups ?? []).filter((l) => { const t = found.get(l.source); return t && Object.keys(l.on).every((k) => col(t, k)); });
  const keyOf = (l: Lookup) => l.as ?? l.source;
  /** 사전의 열 이름을 실제 원천의 이름으로 바꾼다. 없으면 null */
  const real = (f: string): { name: string; c: SourceColumn } | null => {
    if (p.pair) {
      const own = lineColumn(f);
      const c = col(main, own ?? p.pair.debit);
      if (own !== f) return c ? { name: own ? f.slice(0, DEBIT.length) + c.name : f, c } : null;
    }
    const at = f.indexOf('.');
    if (at < 0) { const c = col(main, f); return c ? { name: c.name, c } : null; }
    const l = lookups.find((x) => keyOf(x) === f.slice(0, at));
    const c = l && col(found.get(l.source), f.slice(at + 1));
    return c ? { name: `${f.slice(0, at)}.${c.name}`, c } : null;
  };
  const resolve = (c: Candidate): ColumnMapping | null => {
    if (c.krwBooks && o.entity.currency !== 'KRW') return null;
    const { when, krwBooks, from, ...m } = c;
    if (!from) return { ...m, confidence: 60 };
    const hit = from.map(real);
    // 가격 단위와 시각은 없어도 읽을 수 있다
    const need = c.transform === 'sap_amount' ? Math.min(2, from.length) : c.transform === 'datetime' ? 1 : from.length;
    if (hit.slice(0, need).some((x) => !x)) return null;
    if (when && !hit[0]!.c.sample?.some((s) => when.test(s))) return null;
    return { from: hit.filter((x) => x).map((x) => x!.name), ...m, confidence: 95 };
  };

  const columns: Record<string, ColumnMapping> = {};
  for (const c of def.columns) {
    for (const cand of listOf(p.columns[c.name] ?? [])) { const m = resolve(cand); if (m) { columns[c.name] = m; break; } }
  }
  addKrw(def, columns);
  if (def.key.some((k) => k !== 'entity_code' && !columns[k])) return null;
  let pair: LinePair | undefined;
  if (p.pair) {
    const { entry, debit, credit, side } = p.pair;
    const no = listOf(entry).map(resolve).find((x) => x)?.from;
    const [d, c, s] = [debit, credit, side?.column].map((f) => f && col(main, f)?.name);
    if (!no || !d || !c || (side && !s)) return null;
    pair = { entry: no, debit: d, credit: c, ...(side ? { side: { ...side, column: s! } } : {}) };
  }

  const filter: RowFilter[] = (p.filter ?? []).filter((f) => col(main, f.column));
  const company = columns.entity_code?.from?.[0];
  const reals: Lookup[] = lookups.map((l) => ({ ...l, source: found.get(l.source)!.name, as: found.get(l.source)!.name === keyOf(l) ? undefined : keyOf(l), filter: l.filter?.filter((f) => col(found.get(l.source), f.column)), sum: l.sum?.filter((s) => col(found.get(l.source), s)) }));
  if (o.company && company) {
    const only = { column: company.slice(company.indexOf('.') + 1), values: [o.company] };
    if (!company.includes('.')) filter.push(only);
    for (const l of reals) if (company.startsWith(`${keyOf(l)}.`)) { l.filter = [...(l.filter ?? []), only]; l.required = true; }
  }
  // 실제로 쓰는 표만 남긴다. 다른 표를 붙일 열쇠를 주는 표도 쓰는 것이다
  const needed = new Set(Object.values(columns).flatMap((m) => m.from ?? []));
  const kept: Lookup[] = [];
  for (const l of [...reals].reverse()) {
    if (![...needed].some((f) => f.startsWith(`${keyOf(l)}.`))) continue;
    for (const f of Object.values(l.on)) needed.add(f);
    kept.unshift({ source: l.source, on: l.on, ...(l.as ? { as: l.as } : {}), ...(l.sum?.length ? { sum: l.sum } : {}), ...(l.filter?.length ? { filter: l.filter } : {}), ...(l.required ? { required: true } : {}) });
  }
  return finish(def, { target: p.target, source: main.name, ...(kept.length ? { lookups: kept } : {}), ...(pair ? { pair } : {}), ...(filter.length ? { filter } : {}), columns, mode: 'replace', enabled: true, origin: family.origin });
}

/** 원화 금액 열이 없으면 거래 통화 금액에 환율을 곱해 채운다 */
function addKrw(def: TableDef, columns: Record<string, ColumnMapping>): void {
  if (!columns.amount_krw && columns.amount && def.columns.some((c) => c.name === 'amount_krw')) columns.amount_krw = { transform: 'fx_krw', confidence: 80 };
}

function finish(def: TableDef, m: TableMapping): TableMapping {
  // 송장 목록은 날짜가 하나뿐일 때가 많다. 전기일이 따로 없으면 송장일을 전기일로도 읽어 기간을 볼 수 있게 하고, 맞는지 확인받는다
  if (m.target === 'ap_invoices' && !m.columns.posting_date && m.columns.invoice_date) m.columns.posting_date = { ...m.columns.invoice_date, confidence: 60 };
  const mark = def.dateColumn ? m.columns[def.dateColumn]?.from?.[0] : undefined;
  const own = mark && !(m.lookups ?? []).some((l) => mark.startsWith(`${l.as ?? l.source}.`));
  return own ? { ...m, watermarkColumn: mark } : m;
}

// ───────────── 이름과 값의 모양 ─────────────

function tableNameScore(t: SourceTable, target: TableDef): number {
  const mine = [target.name, target.label, ...(target.synonyms ?? []), ...(TABLE_ALIASES[target.name] ?? [])];
  // 엑셀 한 파일에 시트가 하나면 파일 이름에 뜻이 있다
  const theirs = [baseName(t.name), t.label ?? '', ...t.name.split('/')].filter(Boolean);
  let best = 0;
  for (const a of theirs) for (const [i, b] of mine.entries()) best = Math.max(best, similarity(a.replace(/^(tb|tbl|zt|z|t|mst|v|vw)_/i, ''), b) * (i < 2 ? 1 : 0.9));
  return best;
}

function columnScore(def: TableDef, c: ColumnDef, s: SourceColumn): number {
  const theirs = [s.name, s.label ?? ''].filter(Boolean);
  let best = 0;
  for (const a of theirs) {
    if (plainName(a) === plainName(c.name)) return 1;
    const known = aliasesOf(def.name, c.name).findIndex((x) => plainName(x) === plainName(a));
    if (known >= 0) best = Math.max(best, Math.max(0.85, 0.96 - known * 0.01));
    best = Math.max(best, similarity(a, c.name), similarity(a, c.label) * 0.98, ...(c.synonyms ?? []).map((x) => similarity(a, x) * 0.95));
  }
  return best;
}

/** 계좌번호 모양. 날짜, 전화번호, 사업자번호도 숫자와 줄표뿐이라 먼저 뺀다 */
const isAccount = (v: string): boolean => !/^(19|20)\d{2}-?(0[1-9]|1[0-2])-?([0-2]\d|3[01])$/.test(v) && !/^0\d{1,2}-\d{3,4}-\d{4}$/.test(v) && !/^\d{3}-\d{2}-\d{5}$/.test(v)
  && (/^[\d-]{8,}$/.test(v) || /^[A-Z]{2}\d{2}[A-Z0-9]{8,}$/.test(v));

/** 값 표본이 표준 열의 형식에 맞는지. 표본이 없으면 0, 맞으면 +, 어긋나면 크게 - */
function shapeScore(c: ColumnDef, s: SourceColumn): number {
  const sample = s.sample ?? [];
  if (!sample.length) return 0;
  const ok = (f: (v: string) => boolean) => sample.filter(f).length / sample.length;
  if (c.type === 'text') {
    if (/biz_no/.test(c.name)) return ok((v) => /^\d{3}-?\d{2}-?\d{5}$/.test(v)) > 0.6 ? 0.3 : -0.1;
    if (/account(_no)?$/.test(c.name) && c.pii) return ok(isAccount) > 0.6 ? 0.3 : -0.2;
    if (c.enum && ok((v) => c.enum!.includes(v)) > 0.6) return 0.3;
    if (/(_name|description|memo|reason|address)$/.test(c.name) && ok((v) => /^[\d.,\s-]+$/.test(v)) > 0.8) return -0.4;
    return 0;
  }
  const fits = ok((v) => coerce(c.type, v) !== undefined);
  const isDate = c.type === 'date' || c.type === 'datetime' || c.type === 'month';
  // 숫자 열은 아무 숫자나 맞으므로 가산하지 않는다
  return fits < 0.5 ? -1 : isDate ? 0.1 : 0;
}

const BY_NAME = '이름 비교';
const inTable = (def: TableDef, name: string): boolean => def.columns.some((c) => c.name === name);
const lower = (m: ColumnMapping, to: number): number => Math.min(m.confidence ?? 100, to);

/** 금액의 통화와 단위를 정한다. 이름에 원화라고 적히지 않은 금액은 거래 통화 금액이고, 원화는 환율로 계산한다 */
function money(def: TableDef, t: Loaded, columns: Record<string, ColumnMapping>, currency: string): void {
  const names = (f: string): (string | undefined)[] => [f, t.columns.find((c) => c.name === f)?.label];
  for (const c of def.columns) {
    const m = columns[c.name];
    const f = m?.from?.[0];
    if (!f || !['krw', 'num'].includes(c.type)) continue;
    const factor = scaleOf(...names(f));
    if (factor) columns[c.name] = { ...m, factor, confidence: lower(m, 70) };
  }
  const krw = columns.amount_krw;
  if (krw?.from && inTable(def, 'amount')) {
    if (!saysWon(...names(krw.from[0]))) { columns.amount ??= krw; delete columns.amount_krw; }
    else if (currency === 'KRW' && !columns.amount && !columns.currency) columns.amount = krw;
  }
  if (inTable(def, 'currency') && inTable(def, 'amount') && !columns.currency && (columns.amount || columns.unit_price)) columns.currency = { value: currency, confidence: currency === 'KRW' ? 90 : 60 };
  if (currency === 'KRW') return;
  for (const c of def.columns) {
    const m = columns[c.name];
    if (c.type !== 'krw' || (c.name === 'amount_krw' && inTable(def, 'amount')) || !m?.from || saysWon(...names(m.from[0]))) continue;
    const cur = columns.currency?.from?.[0];
    columns[c.name] = { ...m, from: [m.from[0], ...(cur ? [cur] : [])], transform: 'fx_krw', confidence: lower(m, 70) };
  }
}

// ───────────── 차변과 대변이 줄로 나뉜 전표 ─────────────

const SIDE = /^(차대(변)?(구분)?|차변대변(구분)?|차\/대(변)?(구분)?|dc(구분)?|d\/c|tp_?drcr|dr_?cr(_?(cd|gb|flag|code))?|shkzg|debit_?credit(_?(cd|flag|code))?)$/i;
const MONEY = { debit: /^차변(금액|액)$|^(dr|debit)_?(amt|amount)$|^(am|amt|amount)_?(dr|debit)$/i, credit: /^대변(금액|액)$|^(cr|credit)_?(amt|amount)$|^(am|amt|amount)_?(cr|credit)$/i };
/** 계정이 따로 적혀 있을 때만 금액으로 본다. '차변 | 대변 | 금액'이면 앞의 둘은 계정이다 */
const BARE = { debit: /^(차변|dr|debit)$/i, credit: /^(대변|cr|credit)$/i };
const OWN = { debit: /^차변(계정|과목)/, credit: /^대변(계정|과목)/ };
const ACCOUNT = /^((gl|g\/l)_?(acct|account)?_?(cd|code|no|number)?\.?|(acct|account|acc)_?(cd|code|no|number)?\.?|hkont|cd_acct|(gl|g\/l|원장)?계정)$/i;

/** 열의 이름과 설명. '차변금액(원)'의 괄호와 빈칸은 뺀다 */
const spelled = (c: SourceColumn): string[] => [c.name, c.label ?? ''].map((x) => x.replace(/\(.*?\)|\s/g, '')).filter(Boolean);
const like = (c: SourceColumn, re: RegExp): boolean => spelled(c).some((x) => re.test(x));
const known = (c: SourceColumn, column: string): boolean => spelled(c).some((x) => aliasesOf('accounts', column).some((y) => plainName(y) === plainName(x)));
const amounts = (c: SourceColumn): boolean => (c.sample ?? []).every((v) => parseNumber(v) != null);

interface Lines { account: [string, string]; pair: Omit<LinePair, 'entry'>; /** 차변은 양수, 대변은 음수로 적은 것 같다. 전표마다 더해 0인지 봐야 안다 */ signed?: boolean; code?: string; name?: string }

/** 이 표가 차변과 대변을 줄로 나눠 적은 분개장이면 그 열들 */
function linesIn(columns: SourceColumn[]): Lines | null {
  const code = columns.find((c) => known(c, 'account_code')) ?? columns.find((c) => like(c, ACCOUNT));
  const name = columns.find((c) => c !== code && known(c, 'account_name'));
  const one = code ?? name;
  const own = (['debit', 'credit'] as const).map((s) => columns.find((c) => like(c, OWN[s]) && !like(c, MONEY[s])));
  const account = own[0] && own[1] ? own as [SourceColumn, SourceColumn] : one ? [one, one] as const : null;
  if (!account) return null;
  const extra = { account: [account[0].name, account[1].name] as [string, string], ...(own[0] && own[1] ? {} : { code: code?.name, name: name?.name }) };
  const money = (s: 'debit' | 'credit') => columns.find((c) => like(c, MONEY[s]) && amounts(c)) ?? (one && !account.some((a) => like(a, BARE[s])) ? columns.find((c) => like(c, BARE[s]) && amounts(c)) : undefined);
  const [debit, credit] = [money('debit'), money('credit')];
  if (debit && credit) return { ...extra, pair: { debit: debit.name, credit: credit.name } };
  if (!one) return null;
  // '차변', '대변'이라고 적혀 있으면 열 이름이 무엇이든 차대 구분이다
  const side = columns.find((c) => like(c, SIDE) && sidesIn(c)) ?? columns.find((c) => c.sample?.length === 2 && sidesIn(c, true));
  const won = columns.filter((c) => like(c, /금액$|^amt$|amount|^(am|amt)_/i) && !like(c, /부가세|세액|vat|tax|외화|foreign/i) && amounts(c));
  const amount = won.find((c) => like(c, /^(전표)?금액$|^amt$|^amount$|원화/i)) ?? won[0];
  const pair = side && sidesIn(side);
  if (!amount) return null;
  return { ...extra, pair: { debit: amount.name, credit: amount.name, ...(pair ? { side: { column: side!.name, debit: pair[0], credit: pair[1] } } : {}) }, ...(pair ? {} : { signed: true }) };
}

const LOOK_LINES = 20_000;
/** 금액 열 하나에 차변은 양수, 대변은 음수로 적었다고 보려면 전표의 이만큼은 더해 0이어야 한다 */
const SIGNED = 0.9;
/** 같은 번호가 다른 날짜에 또 나오는지(날마다 1번부터 매긴 번호), 번호가 전표의 첫 줄에만 있는지, 차변과 대변의 합계가 같은 전표가 얼마나 되는지 읽어 보고 안다 */
async function numbering(source: SourceConnection, m: TableMapping, x: Lines): Promise<{ perDay: boolean; down: boolean; balanced: number }> {
  const [no, date] = [m.columns.je_no.from![0], m.columns.posting_date?.from?.[0]];
  const days = new Map<string, string>();
  const sums = new Map<string, number>();
  let [perDay, down] = [false, false];
  const columns = [...new Set([no, ...(date ? [date] : []), x.pair.debit, x.pair.credit, ...(x.pair.side ? [x.pair.side.column] : []), ...x.account])];
  for (const name of [m.source, ...(m.more ?? [])]) {
    let [n, d]: (string | null)[] = [null, null];
    for await (const rows of source.read(name, { columns, where: (m.filter ?? []).map((f) => ({ column: f.column, op: 'in' as const, value: f.values })), batch: LOOK, limit: LOOK_LINES })) {
      for (const r of rows) {
        const own = toText(r[no]);
        if (!own && x.account.some((a) => toText(r[a])) && (parseNumber(r[x.pair.debit]) || parseNumber(r[x.pair.credit]))) down = true;
        n = own ?? n;
        d = (date && toText(r[date])) || d;
        const { debit, credit } = sidesOf((f) => r[f], x.pair);
        if (n && (debit || credit)) sums.set(`${d ?? ''}|${n}`, (sums.get(`${d ?? ''}|${n}`) ?? 0) + (debit ?? 0) - (credit ?? 0));
        if (!own || !d) continue;
        if ((days.get(own) ?? d) !== d) perDay = true;
        days.set(own, d);
      }
    }
  }
  return { perDay, down, balanced: sums.size ? [...sums.values()].filter((v) => Math.abs(v) < 0.01).length / sums.size : 0 };
}

/** 차변과 대변이 줄로 나뉜 전표를 묶어 읽게 한다. 날짜와 작성자가 전표 머리에 따로 있으면 줄을 주 표로 삼고 머리를 붙인다 */
async function readLines(source: SourceConnection, out: Map<string, TableMapping>, tables: SourceTable[], load: (t: SourceTable) => Promise<Loaded>, used: Set<string>, o: AutomapOptions): Promise<void> {
  const main = out.get('journal_entries');
  if (main?.origin !== BY_NAME || !main.columns.je_no) return;
  const def = TABLE.journal_entries;
  const own = await load(tables.find((x) => x.name === main.source)!);
  const mine = linesIn(own.columns);
  let [m, sheet, lines, head]: [TableMapping, Loaded, Lines | null, TableMapping | null] = [main, own, mine, null];
  if (!mine && (main.columns.account_debit || main.columns.account_credit || main.more?.length)) return;
  if (!mine || !main.columns.posting_date) {
    for (const t of tables.filter((x) => !used.has(x.name)).sort((a, b) => tableNameScore(b, def) - tableNameScore(a, def)).slice(0, 20)) {
      const l = await load(t);
      const found = linesIn(l.columns);
      const other = !found === !mine ? null : byName(def, l, o);
      if (!other || plainName(other.columns.je_no.from![0]) !== plainName(main.columns.je_no.from![0]) || (mine && !other.columns.posting_date)) continue;
      if (found?.signed && (await numbering(source, other, found)).balanced < SIGNED) continue;
      if (mine) head = other; else [m, sheet, lines, head] = [other, l, found, main];
      used.add(t.name);
      break;
    }
  }
  if (!lines) return;
  const { perDay, down, balanced } = await numbering(source, m, lines);
  if (lines.signed && balanced < SIGNED) return;
  const no = m.columns.je_no.from![0];
  // 번호가 날마다 새로 시작하면 날짜까지 같아야 같은 전표다
  const day = perDay ? m.columns.posting_date!.from![0] : null;
  // 계정 이름은 계정과목으로 따로 쓴다. 적요나 작성자에 잘못 이어져 있으면 뺀다
  for (const [k, x] of Object.entries(m.columns)) if (x.from?.some((f) => f === lines.name || f === lines.code)) delete m.columns[k];
  if (head) {
    const { source: from, filter } = head;
    const date = head.columns.posting_date?.from?.[0];
    m.lookups = [{ source: from, on: { [head.columns.je_no.from![0]]: no, ...(day && date ? { [date]: day } : {}) }, required: true, ...(filter?.length ? { filter } : {}) }];
    for (const [k, x] of Object.entries(head.columns)) m.columns[k] = x.from ? { ...x, from: x.from.map((f) => `${from}.${f}`) } : x;
    delete m.watermarkColumn;
  }
  const pair: LinePair = { entry: [...(day ? [day] : []), no], ...lines.pair, ...(down && sheet.kind === 'sheet' ? { down: true } : {}) };
  out.set('journal_entries', pairUp(m, pair, lines.account, pairedAmount(sheet.columns.find((c) => c.name === lines.pair.debit)!, o.entity.currency), perDay ? 80 : 90));
  // 계정과목 표가 따로 없으면 분개장에 적힌 계정과 이름을 쓴다. 코드만 있고 이름이 없으면 만들지 않는다
  const code = lines.code ?? lines.account[0];
  const named = lines.name ?? (sheet.columns.find((c) => c.name === code)?.sample?.some((v) => !/^[\d.-]+$/.test(v)) ? code : undefined);
  if (!out.has('accounts') && named) {
    out.set('accounts', { target: 'accounts', source: m.source, ...(m.more ? { more: m.more } : {}), ...(m.filter ? { filter: m.filter } : {}), columns: { account_code: { from: [code], transform: 'trim', confidence: 85 }, account_name: { from: [named], transform: 'trim', confidence: 85 } }, mode: 'replace', once: true, enabled: true, origin: BY_NAME });
  }
}

/** 값을 실제로 읽어 봐야 정할 수 있는 것: 코드값, 환율 단위, 날짜와 나뉜 시각 */
async function tune(source: SourceConnection, m: TableMapping, loaded: Map<string, Loaded>): Promise<void> {
  const def = TABLE[m.target];
  const t = loaded.get(m.source)!;
  const taken = new Set(Object.values(m.columns).flatMap((x) => x.from ?? []));
  for (const c of def.columns) {
    const x = m.columns[c.name];
    if (c.type !== 'datetime' || x?.from?.length !== 1) continue;
    const at = placeOf(m, x.from[0]);
    const near = loaded.get(at.table)!.columns.map((y) => ({ ...y, name: at.prefix + y.name }));
    if (near.find((y) => y.name === x.from![0])?.sample?.some((v) => /\d{1,2}:\d{2}/.test(v))) continue;
    const times = near.filter((y) => !taken.has(y.name) && /시각|시간|time|_tm$/i.test(`${y.name} ${y.label ?? ''}`) && !!y.sample?.length && y.sample.every((v) => /^([01]\d|2[0-3]):?[0-5]\d(:?[0-5]\d)?$/.test(v)));
    if (times.length === 1) x.from = [x.from[0], times[0].name];
  }
  const enums = def.columns.filter((c) => c.enum && m.columns[c.name]?.from?.length === 1);
  const rate = m.target === 'fx_rates' ? m.columns.rate_krw?.from?.[0] : undefined;
  if (!enums.length && !rate) return;
  const unit = rate ? t.columns.find((c) => /단위|unit|^per$/i.test(`${c.name} ${c.label ?? ''}`) && c.name !== rate) : undefined;
  const cur = m.columns.currency?.from?.[0];
  const seen = new Map(enums.map((c) => [c.name, new Set<string>()]));
  const spots = enums.map((c) => ({ c, at: placeOf(m, m.columns[c.name].from![0]) }));
  // 환율을 그대로 읽을 때, 단위 열로 나눌 때, 100으로 나눌 때 가운데 있을 법한 값이 가장 많은 것을 고른다
  const fit = { asIs: 0, byUnit: 0, hundred: 0 };
  for (const table of new Set([...spots.map((x) => x.at.table), ...(rate && cur ? [m.source] : [])])) {
    const own = spots.filter((x) => x.at.table === table);
    const need = [...own.map((x) => x.at.column), ...(rate && cur ? [rate, cur, ...(unit ? [unit.name] : [])] : [])];
    const where = (table === m.source ? m.filter : own[0].at.filter)?.map((f) => ({ column: f.column, op: 'in' as const, value: f.values }));
    for await (const rows of source.read(table, { columns: [...new Set(need)], where, batch: LOOK, limit: LOOK })) for (const r of rows) {
      for (const { c, at } of own) { const v = toText(r[at.column]); if (v) seen.get(c.name)!.add(v); }
      if (!rate || !cur) continue;
      const code = toText(r[cur]);
      const written = currencyUnit(code);
      const k = (written?.code ?? code ?? '').toUpperCase();
      const n = parseNumber(r[rate]);
      if (!n || !k) continue;
      if (likelyRate(k, n)) fit.asIs += 1;
      if (likelyRate(k, n / (written?.unit ?? (PER_HUNDRED.has(k) ? 100 : 1)))) fit.hundred += 1;
      if (unit && likelyRate(k, n / (parseNumber(r[unit.name]) || 1))) fit.byUnit += 1;
    }
  }
  const x = m.columns.rate_krw;
  if (rate && unit && fit.byUnit >= Math.max(fit.asIs, fit.hundred)) m.columns.rate_krw = { ...x, from: [rate, unit.name], transform: 'fx_rate' };
  else if (rate && fit.hundred > fit.asIs) m.columns.rate_krw = { ...x, transform: 'fx_rate', confidence: 60 };
  for (const c of enums) {
    const values = [...seen.get(c.name)!];
    const x = m.columns[c.name];
    if (values.every((v) => c.enum!.includes(v))) continue;
    const codes = Object.fromEntries(values.flatMap((v) => { const to = valueOf(m.target, c, v); return to ? [[v, to]] : []; }));
    m.columns[c.name] = { ...x, transform: 'code', codes, confidence: lower(x, Object.keys(codes).length < values.length ? 40 : 75) };
  }
}
const LOOK = 5000;

/** 열이 있는 표. 전표 머리처럼 붙여 읽는 표의 열은 '표.열'로 적혀 있다 */
function placeOf(m: TableMapping, f: string): { table: string; column: string; prefix: string; filter?: RowFilter[] } {
  const l = m.lookups?.find((x) => f.startsWith(`${x.as ?? x.source}.`));
  const prefix = l ? `${l.as ?? l.source}.` : '';
  return { table: l?.source ?? m.source, column: f.slice(prefix.length), prefix, filter: l ? l.filter : m.filter };
}

/** 어떤 표는 번호 앞의 0을 빼고 적어 서로 이어지지 않는다. 섞여 있으면 모두 뺀다 */
function evenZeros(out: Map<string, TableMapping>, loaded: Map<string, Loaded>): void {
  for (const [target, key] of [['vendors', 'vendor_id'], ['customers', 'customer_id'], ['employees', 'emp_id'], ['items', 'item_code']]) {
    if (out.get(target)?.origin !== BY_NAME) continue;
    const sampleOf = (m: TableMapping, f: string): string[] => { const at = placeOf(m, f); return loaded.get(at.table)?.columns.find((y) => y.name === at.column)?.sample ?? []; };
    const spots = [...out.values()].flatMap((m) => TABLE[m.target].columns.filter((c) => (m.target === target ? c.name === key : c.ref === `${target}.${key}`) && m.columns[c.name]?.from?.length === 1)
      .map((c) => ({ x: m.columns[c.name], sample: sampleOf(m, m.columns[c.name].from![0]) }))).filter((s) => s.sample.length && s.sample.every((v) => /^\d+$/.test(v)));
    const zero = (s: { sample: string[] }) => s.sample.every((v) => /^0\d/.test(v));
    if (spots.some(zero) && !spots.every(zero)) for (const s of spots) if (zero(s)) { s.x.transform = 'strip_zero'; s.x.confidence = lower(s.x, 75); }
  }
}

const TRANSFORM: Record<ColumnDef['type'], ColumnMapping['transform']> = { text: 'trim', date: 'date', datetime: 'datetime', month: 'month', flag: 'flag', int: 'int', num: 'number', pct: 'number', krw: 'number' };

/** loose면 번호 열을 찾지 못해도 찾은 열만 이어 돌려준다 */
function byName(def: TableDef, t: Loaded, o: AutomapOptions, loose = false): TableMapping | null {
  const pairs: { c: ColumnDef; s: SourceColumn; score: number }[] = [];
  for (const c of def.columns) {
    if (c.name === 'entity_code') continue;
    for (const s of t.columns) {
      const name = columnScore(def, c, s);
      const shape = shapeScore(c, s);
      // 이름이 전혀 달라도 사업자번호와 계좌는 모양으로 알아본다
      const score = name >= 0.4 ? Math.min(0.97, name + (name < 1 ? shape : Math.min(0, shape))) : shape >= 0.3 && !c.enum && s.sample!.some((v) => v.includes('-')) ? 0.5 : 0;
      if (score >= 0.45) pairs.push({ c, s, score });
    }
  }
  const columns: Record<string, ColumnMapping> = {};
  const taken = new Set<string>();
  for (const { c, s, score } of pairs.sort((a, b) => b.score - a.score)) {
    if (columns[c.name] || taken.has(s.name)) continue;
    taken.add(s.name);
    columns[c.name] = { from: [s.name], transform: TRANSFORM[c.type], confidence: Math.round(score * 100) };
  }
  money(def, t, columns, o.entity.currency);
  addKrw(def, columns);
  if (!loose && def.key.some((k) => k !== 'entity_code' && !columns[k])) return null;

  return finish(def, ofCompany({
    target: def.name, source: t.name,
    columns: Object.fromEntries(def.columns.flatMap((c) => (columns[c.name] ? [[c.name, columns[c.name]]] : []))), mode: 'replace', enabled: true, origin: BY_NAME,
  }, t.columns, o.company));
}
