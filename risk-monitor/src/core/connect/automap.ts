// 원천의 표와 열을 표준 표에 짝지어 준다. 표준 ERP 이름 사전이 먼저고, 없으면 이름과 값의 모양을 견준다.
// 짝마다 연결 가능성(0~100)을 적어 사람이 낮은 것부터 확인하게 한다.
import type { ColumnDef, TableDef } from '../dict/tables.ts';
import { SOURCE_TABLES, TABLE } from '../dict/tables.ts';
import type { ColumnMapping, LinePair, Lookup, RowFilter, SourceColumn, SourceConnection, SourceTable, TableMapping } from './types.ts';
import { FAMILIES, listOf } from './presets.ts';
import type { Candidate, Preset, PresetFamily } from './presets.ts';
import { TABLE_ALIASES, aliasesOf, valueOf } from './aliases.ts';
import { awaySheets, ofCompany, ourNumbers, seekCompany } from './company.ts';
import { settleClocks, settleDates, withOrders } from './dates.ts';
import { plainSource } from './dots.ts';
import { SAME_FROM, alike } from './heads.ts';
import { markColumn } from './marks.ts';
import { WHO, canMake, contentOf, countsRows } from './made.ts';
import { renumbered } from './repeats.ts';
import { PER_HUNDRED, currencyOf, likelyRate, saysWon, unitOf } from './fx.ts';
import { plainName, similarity } from './names.ts';
import { TRADE, apartOf, canBe, opposed, sideOfTable, sided } from './trade.ts';
import type { Trade } from './trade.ts';
import { DEBIT, lineColumn, pairUp, pairedAmount, sideOf, sidesIn, sidesOf } from './lines.ts';
import { clockDigits, isShortDate, parseClock, parseNumber, toText } from './parse.ts';
import { coerce } from './transform.ts';

export interface AutomapOptions {
  entity: { currency: string; country: string; /** 이 법인의 이름들. 회사 이름이 적힌 열을 알아볼 때 쓴다 */ names?: string[]; /** 등록해 둔 다른 법인의 이름들 */ rivals?: string[] };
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

export async function automap(given: SourceConnection, o: AutomapOptions): Promise<TableMapping[]> {
  const source = await plainSource(given, o.entity.country);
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
  // 표준 표를 백업해 둔 표(LFA1_BAK)는 다른 자리에 넣지 않는다
  const done = new Set([...loaded.values()].filter((t) => used.has(t.name) && t.kind !== 'sheet' && t.columns.length >= SAME_FROM).map(headOf));
  const rest = tables.filter((t) => !used.has(t.name));
  const targets = SOURCE_TABLES.filter((t) => !out.has(t.name));
  const scan = rest.map((t) => ({ t, s: Math.max(0, ...targets.map((x) => tableNameScore(t, x))) })).sort((a, b) => b.s - a.s).slice(0, MAX_SCAN);
  const looked: Looked[] = [];
  for (const { t } of scan) {
    const l = await load(t);
    if (l.kind !== 'sheet' && done.has(headOf(l))) continue;
    for (const x of await lookInto(source, l, targets, o)) {
      const like = x.fits[0]?.m.target;
      if (source.local && !o.to) { const kept: Fit[] = []; for (const f of x.fits) if (!await repeatsKey(source, f.m, x.only)) kept.push(f); x.fits = kept; }
      looked.push({ ...x, like });
    }
  }
  // 계열사마다 시트를 나눈 파일에서는 이 법인의 시트만 읽는다
  const away = awaySheets(looked.filter((x) => x.l.kind === 'sheet').map((x) => ({ name: x.l.name, head: headOf(x.l) })), { code: o.company, names: o.entity.names, rivals: o.entity.rivals });
  // 열이 같은 표는 한 묶음으로 보고 넣을 곳을 하나만 정한다. 따로 정하면 11월 파일이 엉뚱한 표로 간다
  const groups = groupsOf(looked.filter((x) => !away.has(x.l.name)), headOf);
  for (const group of groups) await splitJournal(source, group, o);
  const pairs = groups.flatMap((group) => {
    const best = new Map<string, { score: number; list: { l: Loaded; m: TableMapping }[] }>();
    for (const x of [...group].sort((a, b) => natural.compare(a.l.name, b.l.name))) for (const f of x.fits) {
      const g = best.get(f.m.target) ?? { score: 0, list: [] };
      g.list.push({ l: x.l, m: f.m });
      // DB에서는 이름이 가장 비슷한 표 하나만 읽는다. 나머지는 백업일 수 있다
      if (x.l.kind !== 'sheet' && f.score >= g.score) g.list.unshift(g.list.pop()!);
      g.score = Math.max(g.score, f.score);
      best.set(f.m.target, g);
    }
    const sheets = group.map((x) => x.l);
    const only = group[0].only && { ...group[0].only, values: [...new Set(group.flatMap((x) => x.only!.values))] };
    return [...best.values()].map((g) => ({ score: g.score, m: g.list[0].m, group: sheets, only }));
  });
  const settled = new Set<Loaded[]>();
  const splits = new Set<TableMapping>();
  for (const { m, group, only } of pairs.sort((a, b) => b.score - a.score)) {
    if (settled.has(group) || (!only && used.has(m.source))) continue;
    const hit = out.get(m.target);
    if (hit) {
      // 열이 거의 같은 표가 이 자리를 먼저 차지했으면 둘은 같은 자료다(본사와 공장의 카드 내역). 남은 다른 자리로 보내지 않는다
      const main = loaded.get(hit.source);
      if (!main || !sameKey(hit, m) || !alike(namesOf(main), namesOf(group[0]))) continue;
      settled.add(group);
      // 읽는 열까지 같으면 이어 읽는다. 다르면 없는 열이 비어 있는 것으로 보이므로 사람이 정하게 남겨 둔다. 입금 목록과 출금 목록처럼 뜻이 반대인 것도 잇지 않는다
      if (main.kind !== 'sheet' || group[0].kind !== 'sheet' || readsOf(hit) !== readsOf(m) || only || splits.has(hit) || opposed(main, group[0], m.target)) continue;
      hit.more = [...(hit.more ?? []), ...group.map((t) => t.name)].sort(natural.compare);
      for (const t of group) used.add(t.name);
      continue;
    }
    out.set(m.target, m);
    settled.add(group);
    if (only) { splits.add(m); m.filter = [...(m.filter ?? []), only]; }
    const more = group.filter((t) => t.name !== m.source).map((t) => t.name).sort(natural.compare);
    if (more.length && group[0].kind === 'sheet') m.more = more;
    for (const t of group) used.add(t.name);
  }
  // 무엇인지 알아보지 못한 시트도 열이 같으면 이어 읽는다
  for (const m of out.values()) {
    const main = loaded.get(m.source)!;
    if (m.origin !== BY_NAME || main.kind !== 'sheet' || main.columns.length < SAME_FROM) continue;
    const more = [...loaded.values()].filter((t) => !used.has(t.name) && !away.has(t.name) && headOf(t) === headOf(main) && !splits.has(m) && !opposed(main, t, m.target) && canBe(t, m.target)).map((t) => t.name);
    if (more.length) { m.more = [...(m.more ?? []), ...more].sort(natural.compare); for (const n of more) used.add(n); }
  }
  if (o.to && !out.has(o.to) && tables.length === 1) out.set(o.to, byName(TABLE[o.to], await load(tables[0]), o, true)!);
  if (o.company) for (const [target, m] of out) out.set(target, await seekCompany(source, m, loaded.get(m.source)!.columns, o.company));
  await readLines(source, out, all, load, used, o);
  for (const m of out.values()) if (m.origin === BY_NAME) await tune(source, m, loaded);
  // 카드사가 그룹에 주는 자료의 '사업자번호'는 가맹점이 아니라 카드를 쓴 회사의 번호다
  if (source.local) for (const m of out.values()) {
    const ours = m.columns.merchant_biz_no?.from?.[0];
    if (ours && m.origin === BY_NAME && (await ourNumbers(source, m))?.column === ours) delete m.columns.merchant_biz_no;
  }
  evenZeros(out, loaded);
  for (const [target, m] of out) out.set(target, await settleClocks(source, TABLE[target], withOrders(m, await settleDates(source, TABLE[target], m, o.entity.country))));
  if (source.local) for (const m of out.values()) if (m.origin === BY_NAME) await ownNumber(source, m, o.entity.country);
  return SOURCE_TABLES.flatMap((t) => out.get(t.name) ?? []);
}

/** 이름은 번호인데 달마다 처음부터 다시 매긴 것이면, 그 번호 대신 내용으로 번호를 짓는다 */
async function ownNumber(source: SourceConnection, m: TableMapping, country: string): Promise<void> {
  const t = TABLE[m.target];
  const key = t.key.find((k) => k !== 'entity_code' && m.columns[k]?.from?.length && m.columns[k].transform !== 'made');
  const content = key && !m.pair && !m.once && canMake(t, key) ? contentOf(t, m.columns) : [];
  if (key && content.length > 1 && await renumbered(source, t, m, country === 'US')) m.columns[key] = { from: content, transform: 'made', confidence: 60 };
}

/** 기준정보의 번호가 거의 줄마다 되풀이되면 임직원 명부가 아니라 근태 기록 같은 다른 자료다. 이으면 그 표 때문에 수집이 모두 멈춘다 */
async function repeatsKey(source: SourceConnection, m: TableMapping, only?: RowFilter): Promise<boolean> {
  const t = TABLE[m.target];
  const keys = t.key.filter((k) => k !== 'entity_code');
  const from = keys.length === 1 && !t.dateColumn && !m.once && !m.lookups?.length ? m.columns[keys[0]]?.from : undefined;
  if (from?.length !== 1) return false;
  let rows = 0;
  const met = new Set<string>();
  for await (const part of source.read(m.source, { columns: from, where: [...(m.filter ?? []), ...(only ? [only] : [])].map((f) => ({ column: f.column, op: 'in' as const, value: f.values })), batch: LOOK })) for (const r of part) { const k = toText(r[from[0]]); if (k != null) { rows += 1; met.add(k); } }
  return met.size < rows / 2;
}

/** 계정마다 시트를 나눈 원장은 시트 하나만 보면 차변이나 대변뿐이다. 시트를 모두 합쳐 번호마다 맞으면 분개장이다 */
async function splitJournal(source: SourceConnection, group: Looked[], o: AutomapOptions): Promise<void> {
  const def = TABLE.journal_entries;
  const lines = group.length > 1 && group[0].l.kind === 'sheet' && !group.some((x) => x.fits.some((f) => f.m.target === def.name)) ? linesIn(group[0].l.columns) : null;
  const m = lines && byName(def, group[0].l, o);
  if (!m || (await numbering(source, { ...m, more: group.slice(1).map((x) => x.l.name) }, lines)).balanced < evenFrom(lines)) return;
  for (const x of group) x.fits.unshift({ score: 0.95, m: byName(def, x.l, o)! });
}

const namesOf = (t: Loaded): string[] => t.columns.map((c) => c.name);
const headOf = (t: Loaded): string => namesOf(t).sort().join('\n');
const readsOf = (m: TableMapping): string => JSON.stringify(TABLE[m.target].columns.map((c) => m.columns[c.name]?.from ?? null));
const sameKey = (a: TableMapping, b: TableMapping): boolean => TABLE[a.target].key.every((k) => k === 'entity_code' || String(a.columns[k]?.from ?? '') === String(b.columns[k]?.from ?? ''));
const natural = new Intl.Collator('ko', { numeric: true });

interface Fit { score: number; m: TableMapping }
/** 살펴본 표 하나. 매입과 매출을 함께 적은 표는 쪽마다 하나씩 둘로 나뉘고, only가 그쪽의 행을 고르는 조건이다 */
interface Looked { l: Loaded; fits: Fit[]; trade: Trade | null; only?: RowFilter; /** 처음에 가장 그럴듯했던 넣을 곳. 같은 자료를 나눈 시트를 묶을 때만 본다 */ like?: string }

/** 넣을 곳을 찾는다. '매입'과 '매출'을 함께 적은 장부는 둘로 나눠 읽는다 */
async function lookInto(source: SourceConnection, l: Loaded, targets: TableDef[], o: AutomapOptions): Promise<Looked[]> {
  const { trade, split } = await sideOfTable(source, l);
  const fits = await fitsOf(source, l, targets, o, trade);
  // 분개장이나 은행 거래처럼 어느 쪽도 아닌 자료면 나누지 않는다
  if (!split || !fits.length || !TRADE[fits[0].m.target]) return [{ l, fits, trade }];
  // 나누는 데 쓴 열은 지급 상태 같은 다른 열에 잇지 않는다
  const free = (m: TableMapping): TableMapping => ({ ...m, columns: Object.fromEntries(Object.entries(m.columns).filter(([, x]) => !(x.from?.length === 1 && x.from[0] === split.buy.column))) });
  return (['buy', 'sell'] as const).map((side) => ({ l, trade: side, only: split[side], fits: fits.filter((f) => TRADE[f.m.target] === side).map((f) => ({ ...f, m: free(f.m) })) })).filter((x) => x.fits.length);
}

/** 꼭 있어야 하는 열만으로는 무엇인지 알 수 없는 표. 거래번호와 거래일시는 은행에도 카드에도 있다 */
const TELLS: Record<string, string[]> = {
  card_transactions: ['card_id', 'merchant_name', 'merchant_category', 'merchant_biz_no'],
  bank_transactions: ['direction', 'counterparty_account', 'account_no'],
  // 사번과 시작일은 교육 이력에도 있다
  leaves: ['leave_type'],
  business_trips: ['country', 'city'],
  access_logs: ['action', 'record_count', 'ip_address'],
  vendor_changes: ['field', 'old_value', 'new_value'],
  inventory_adjustments: ['qty_diff'],
  goods_receipts: ['item_code', 'qty', 'po_no', 'inspected_by'],
};

/** 누구와 한 거래인지 알 수 있는 자료인지. 출금액과 입금액이 따로 있으면 상대 없이 적요만 있어도 통장 거래다. 현금출납장은 아니다. 분개장은 차변 계정과 대변 계정이 상대를 갈음한다 */
function tellsWho(def: TableDef, t: Loaded, columns: Record<string, ColumnMapping>): boolean {
  const sure = (name: string): boolean => !!columns[name]?.from && (columns[name].confidence ?? 0) >= 80;
  return def.columns.some((c) => WHO.test(c.name) && sure(c.name)) || (def.name === 'journal_entries' && sure('account_debit') && sure('account_credit')) || (def.name === 'bank_transactions' && columns.direction?.transform === 'side' && sure('memo') && !/현금|시재|출납|소액|cash/i.test(`${t.name} ${t.label ?? ''}`));
}

/** 이 표가 어느 표준 표일 수 있는지와 그럴듯한 정도 */
async function fitsOf(source: SourceConnection, l: Loaded, targets: TableDef[], o: AutomapOptions, trade: Trade | null): Promise<Fit[]> {
  const fits: (Fit & { read: number; full: boolean })[] = [];
  for (const target of targets) {
    if (!canBe(l, target.name, trade)) continue;
    const nameScore = tableNameScore(l, target);
    const m = byName(target, l, o);
    if (!m) continue;
    const mapped = target.columns.filter((c) => c.name !== 'entity_code' && m.columns[c.name]);
    const cover = mapped.length / (target.columns.length - 1);
    // 해외법인의 금액은 환율을 곱해야 해서 확신을 낮춰 두었을 뿐, 금액인 것은 분명하다
    const sure = (name: string): boolean => { const x = m.columns[name]; return !!x?.from && (x.confidence ?? 0) >= (x.transform === 'fx_krw' ? 70 : 80); };
    const tells = TELLS[target.name];
    if (target.name === 'card_transactions' && !tells.some((name) => m.columns[name]) && !/카드|card/i.test(l.name)) continue;
    const made = target.key.some((k) => m.columns[k]?.transform === 'made');
    const must = target.columns.filter((c) => c.name !== 'entity_code' && (c.required || target.key.includes(c.name) || (c.name === target.dateColumn && (made || !!tells))) && m.columns[c.name]?.transform !== 'made')
      .map((c) => (c.name === 'posting_date' && m.columns.posting_date?.from?.[0] === m.columns.invoice_date?.from?.[0] ? 'invoice_date' : c.name));
    // 표 이름이 낯설어도 꼭 있어야 할 열이 둘 이상이고 모두 분명하면 그 표로 본다. 번호, 날짜, 금액, 상대가 모두 분명해도 그렇다. 번호를 지어 붙일 표는 금액과 상대도 분명해야 한다
    // 금액이 없는 거래 자료는 표 이름까지 닮아야 한다. 계정 하나의 원장은 차변, 대변, 잔액만 있어 송장처럼 보인다
    const priced = !inTable(target, 'amount_krw') || ['amount', 'amount_krw'].some((name) => m.columns[name]?.from);
    const deal = !!target.dateColumn && sure(target.dateColumn) && ['amount', 'amount_krw'].some(sure) && tellsWho(target, l, m.columns);
    const full = priced && (deal || must.length + (made ? 2 : 0) > 1) && must.every(sure) && (!tells || tells.some(sure)) && (!made || ((!inTable(target, 'amount_krw') || ['amount', 'amount_krw'].some(sure)) && tellsWho(target, l, m.columns)));
    const score = Math.max(nameScore * 0.55 + cover * 0.45, full ? 0.45 + cover * 0.2 : 0) * (made ? 0.95 : 1);
    // 번호마다 차변과 대변의 합계가 같으면 이름이 무엇이든 분개장이다. 은행 거래도 입금과 출금을 대변과 차변으로 적지만 번호마다 한 줄이다
    const lines = target.name === 'journal_entries' ? linesIn(l.columns) : null;
    if (lines && (await numbering(source, m, lines)).balanced >= evenFrom(lines)) { fits.push({ score: 0.95, m, read: l.columns.length, full: true }); continue; }
    // '거래처'라고만 적은 열은 사는 쪽인지 파는 쪽인지 말해 주지 않는다. 다른 말이 없으면 물건을 사 오는 거래처로 본다
    const vague = TRADE[target.name] === 'sell' && trade !== 'sell' && ['customer_id', 'customer_name'].some((k) => /거래처|업체|상호|상대/.test(m.columns[k]?.from?.[0] ?? ''));
    if (score >= 0.45 && (full || nameScore >= 0.3 || cover >= 0.7)) fits.push({ score: vague ? score * 0.7 : score, m, read: new Set(Object.values(m.columns).flatMap((x) => x.from ?? [])).size, full });
  }
  // '법인카드_12월'처럼 이름은 카드 목록인데 열은 카드 사용 내역인 파일이 있다. 다른 표보다 훨씬 적은 열만 읽는 짝은 이름이 비슷해도 뒤로 미룬다
  const most = Math.max(...fits.map((f) => f.read));
  // 날짜와 금액, 상대가 모두 분명한 거래 자료에는 거래처의 번호와 이름도 적혀 있다. 그것만 읽어 거래처 명부로 보지 않는다
  const deal = Math.max(0, ...fits.map((f) => (f.full && TABLE[f.m.target].dateColumn ? f.read : 0)));
  return fits.map((f) => ({ score: f.score * Math.min(1, f.read / most / 0.6) * (!TABLE[f.m.target].dateColumn && deal > f.read ? 0.7 : 1), m: f.m })).sort((a, b) => b.score - a.score);
}

/** 파일 이름에서 기간과 사본 표시를 뺀 것. '지급내역_10월'과 '지급내역_11월'이 같다 */
const stemOf = (name: string): string => plainName(name.replace(/\d+\s*(년도?|월분?|일자?|분기|반기|차|호|주차?)?|[상하]반기|\(\d+\)|사본|복사본|최종|수정본?|copy|final|bak|backup/gi, ' '));

/** 열이 똑같은 표를 묶는다. 거래처와 고객처럼 열은 같아도 다른 자료가 있어, 가장 그럴듯한 넣을 곳이나 이름의 앞말까지 같은 것만 묶는다 */
function groupsOf(looked: Looked[], headOf: (t: Loaded) => string): Looked[][] {
  const groups: { head: string; stems: Set<string>; best: Set<string>; list: Looked[] }[] = [];
  for (const x of looked) {
    // 매입과 매출, 지급과 지급예정은 열이 같아도 다른 자료다. 계정마다 나눈 원장에는 상관없는 말이다
    const best = x.like ?? '';
    const [head, stem] = [[x.l.kind === 'sheet', !best || sided(best) ? x.trade : '', x.only?.column, apartOf(x.l, best || undefined), headOf(x.l)].join('|'), stemOf(x.l.name)];
    const hits = x.l.columns.length < SAME_FROM ? [] : groups.filter((g) => g.head === head && (g.stems.has(stem) || (best && g.best.has(best))));
    const into = hits[0] ?? { head, stems: new Set(), best: new Set(), list: [] };
    if (!hits.length) groups.push(into);
    // 앞에서 따로 묶은 둘을 이 표가 이어 주면 하나로 합친다
    for (const g of hits.slice(1)) { into.list.push(...g.list); g.stems.forEach((s) => into.stems.add(s)); g.best.forEach((b) => into.best.add(b)); groups.splice(groups.indexOf(g), 1); }
    into.stems.add(stem);
    if (best) into.best.add(best);
    into.list.push(x);
  }
  return groups.map((g) => g.list);
}

/** 이름이 가장 비슷한 표준 표. 사람이 고르기 시작할 자리로만 쓴다 */
export function guessTarget(t: SourceTable): string | null {
  const [best] = SOURCE_TABLES.filter((x) => canBe(t, x.name)).map((x) => ({ x, s: tableNameScore(t, x) })).sort((a, b) => b.s - a.s);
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
  return finish(def, main.columns, { target: p.target, source: main.name, ...(kept.length ? { lookups: kept } : {}), ...(pair ? { pair } : {}), ...(filter.length ? { filter } : {}), columns, mode: 'replace', enabled: true, origin: family.origin });
}

/** 원화 금액 열이 없으면 거래 통화 금액에 환율을 곱해 채운다 */
function addKrw(def: TableDef, columns: Record<string, ColumnMapping>): void {
  if (!columns.amount_krw && columns.amount && def.columns.some((c) => c.name === 'amount_krw')) columns.amount_krw = { transform: 'fx_krw', confidence: 80 };
}

/** 송장 목록은 날짜가 하나뿐일 때가 많다. 전기일이 따로 없으면 송장일을 전기일로도 읽어 기간을 볼 수 있게 하고, 맞는지 확인받는다 */
function oneDate(def: TableDef, columns: Record<string, ColumnMapping>): void {
  if (def.name === 'ap_invoices' && !columns.posting_date && columns.invoice_date) columns.posting_date = { ...columns.invoice_date, confidence: 60 };
}

function finish(def: TableDef, columns: SourceColumn[], m: TableMapping): TableMapping {
  oneDate(def, m.columns);
  const mark = markColumn(def, m, columns);
  return mark ? { ...m, watermarkColumn: mark } : m;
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

/** 코드가 아니라 사람이나 회사의 이름을 적은 열인지. 'NCC01', 'SUP-7'처럼 빈칸 없이 숫자가 붙은 로마자는 코드다 */
const isName = (v: string): boolean => !/\d{3,}/.test(v) && (/[가-힣]{2,}|\p{Script=Han}{2,}/u.test(v) || (/\p{L}{2,}\s?\p{L}/u.test(v) && !/^\S*\d\S*$/.test(v)));
const isNames = (c: SourceColumn | undefined): boolean => !!c?.sample?.length && c.sample.filter(isName).length / c.sample.length > 0.8;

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
    // SAP은 '공급업체'에 코드를, '공급업체명'에 이름을 적는다
    if (/_name$/.test(c.name) && ok((v) => /^[A-Za-z]{0,6}[-_]?\d[\w-]*$/.test(v)) > 0.8) return -0.4;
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

/** 외화 거래의 금액을 현지 통화로 따로 적은 열. '해외이용금액(원)'은 원화이고, 영어의 local currency는 장부의 통화라는 뜻이라 넣지 않는다 */
const abroad = (c: SourceColumn): boolean => !saysWon(c.name, c.label) && amounts(c)
  && [c.name, c.label ?? ''].some((x) => /외화|현지|해외|foreign|\(\s*(us\$|\$|usd|eur|jpy|cny|vnd|달러|유로|엔|위안)\s*\)/i.test(x) && /금액|액($|\()|amount|amt/i.test(x) && !/수수료|잔액|한도|환율|세액|부가세|fee|balance|limit|rate|tax|vat/i.test(x));

/**
 * 외화 거래의 현지 금액을 따로 적은 자료에서는 나머지 금액이 장부의 통화다. 통화 열만 보고 환율을 곱하면 1,000원이 1,000달러가 된다.
 * 거래 금액은 현지 금액이 있으면 그것을, 없으면 장부의 금액을 읽는다. 통화만 적고 금액에 원이라고 적었으면 그 금액은 원화이고 현지 금액은 모르는 것이다
 */
function twoMoneys(def: TableDef, t: Loaded, columns: Record<string, ColumnMapping>, currency: string): boolean {
  if (!inTable(def, 'amount') || !inTable(def, 'amount_krw')) return false;
  const taken = new Set(Object.entries(columns).flatMap(([k, x]) => (k === 'amount' || k === 'amount_krw' ? [] : x.from ?? [])));
  const free = t.columns.filter((c) => !taken.has(c.name));
  const out = free.find(abroad);
  const fit = (c: SourceColumn): number => Math.max(...['amount', 'amount_krw'].map((k) => columnScore(def, def.columns.find((x) => x.name === k)!, c)));
  // '금액'과 '원화금액'이 함께 있으면 원화라고 적힌 쪽이 장부의 금액이다
  const rank = (c: SourceColumn): number => fit(c) + (saysWon(c.name, c.label) ? 0.2 : 0);
  const [own] = free.filter((c) => !abroad(c) && amounts(c) && fit(c) >= 0.45).sort((a, b) => rank(b) - rank(a));
  const paid = !!columns.currency?.from;
  if (!own || (!out && !(paid && saysWon(own.name, own.label)))) return false;
  if (!paid) { columns.amount = { from: [own.name], transform: 'number', confidence: Math.round(Math.min(0.9, fit(own)) * 100) }; delete columns.amount_krw; return true; }
  const won = currency === 'KRW' || saysWon(own.name, own.label);
  const kept = columns.amount?.from?.[0];
  columns.amount_krw = { from: [own.name], transform: won ? 'number' : 'fx_krw', confidence: won && saysWon(own.name, own.label) ? 90 : 75 };
  if (out) columns.amount = { from: [out.name, own.name], transform: 'either', confidence: 75 };
  else if (kept === own.name) delete columns.amount;
  return true;
}

/** 금액의 통화와 단위를 정한다. 이름에 원화라고 적히지 않은 금액은 거래 통화 금액이고, 원화는 환율로 계산한다 */
function money(def: TableDef, t: Loaded, columns: Record<string, ColumnMapping>, currency: string): void {
  const names = (f: string): (string | undefined)[] => [f, t.columns.find((c) => c.name === f)?.label];
  const apart = twoMoneys(def, t, columns, currency);
  for (const c of def.columns) {
    const m = columns[c.name];
    const f = m?.from?.[0];
    if (!f || !['krw', 'num'].includes(c.type)) continue;
    const factor = unitOf(t.columns.find((x) => x.name === f) ?? { name: f });
    if (factor) columns[c.name] = { ...m, factor, confidence: lower(m, 70) };
  }
  const krw = columns.amount_krw;
  if (krw?.from && inTable(def, 'amount') && !(apart && columns.currency?.from)) {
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

interface Lines { account: [string, string]; pair: Omit<LinePair, 'entry'>; /** 차변은 양수, 대변은 음수로 적은 것 같다. 전표마다 더해 0인지 봐야 안다 */ signed?: boolean; /** 숫자만 적힌 구분 열을 차대 구분으로 짐작했다. 전표마다 맞는지 봐야 안다 */ guess?: boolean; code?: string; name?: string }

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
  // 뜻을 모르는 값이 섞여 있어도 차변과 대변이 다 보이면 차대 구분이다. 모르는 값은 수집할 때 멈추고 알린다
  const words = (c: SourceColumn): string[] => (c.sample ?? []).filter((v) => sideOf(v) !== undefined);
  const both = (c: SourceColumn): boolean => [0, 1].every((s) => words(c).some((v) => sideOf(v) === s));
  const said = columns.find((c) => like(c, SIDE) && (both(c) || sidesIn(c.sample))) ?? columns.find((c) => sidesIn(words(c), true));
  // 값이 3과 4뿐인 '구분' 열도 차대 구분일 수 있다
  const side = said ?? columns.find((c) => like(c, /^(전표)?구분(코드)?$/) && both(c) && sidesIn(c.sample));
  const won = columns.filter((c) => like(c, /금액$|^amt$|amount|^(am|amt)_/i) && !like(c, /부가세|세액|vat|tax|외화|foreign/i) && amounts(c));
  const amount = won.find((c) => like(c, /^(전표)?금액$|^amt$|^amount$|원화/i)) ?? won[0];
  const pair = side && sidesIn(words(side));
  if (!amount) return null;
  return { ...extra, pair: { debit: amount.name, credit: amount.name, ...(pair ? { side: { column: side!.name, debit: pair[0], credit: pair[1] } } : {}) }, ...(pair ? (said ? {} : { guess: true }) : { signed: true }) };
}

const LOOK_LINES = 20_000;
/** 금액 열 하나에 차변은 양수, 대변은 음수로 적었다고 보려면 전표의 이만큼은 더해 0이어야 한다 */
const SIGNED = 0.9;
/** 분개장으로 보려면 차변과 대변의 합계가 같은 전표가 이만큼은 있어야 한다 */
const evenFrom = (x: Lines): number => (x.signed ? SIGNED : 0.5);
/** 같은 번호가 다른 날짜에 또 나오는지(날마다 1번부터 매긴 번호), 번호가 전표의 첫 줄에만 있는지, 차변과 대변의 합계가 같은 전표가 얼마나 되는지 읽어 보고 안다 */
async function numbering(source: SourceConnection, m: TableMapping, x: Lines, whole = false): Promise<{ perDay: boolean; down: boolean; balanced: number; sides: string[] }> {
  const [no, date] = [m.columns.je_no.from![0], m.columns.posting_date?.from?.[0]];
  const days = new Map<string, string>();
  const sums = new Map<string, number>();
  const plain = new Map<string, number>();
  const sides = new Set<string>();
  let [perDay, down] = [false, false];
  const columns = [...new Set([no, ...(date ? [date] : []), x.pair.debit, x.pair.credit, ...(x.pair.side ? [x.pair.side.column] : []), ...x.account])];
  for (const name of [m.source, ...(m.more ?? [])]) {
    let [n, d]: (string | null)[] = [null, null];
    for await (const rows of source.read(name, { columns, where: (m.filter ?? []).map((f) => ({ column: f.column, op: 'in' as const, value: f.values })), batch: LOOK, limit: whole && source.local ? undefined : LOOK_LINES })) {
      for (const r of rows) {
        const own = toText(r[no]);
        const said = x.pair.side && sides.size < 20 ? toText(r[x.pair.side.column]) : null;
        if (said) sides.add(said);
        if (!own && x.account.some((a) => toText(r[a])) && (parseNumber(r[x.pair.debit]) || parseNumber(r[x.pair.credit]))) down = true;
        n = own ?? n;
        d = (date && toText(r[date])) || d;
        const { debit, credit } = sidesOf((f) => r[f], x.pair);
        if (n && (debit || credit)) for (const [map, key] of [[sums, `${d ?? ''}|${n}`], [plain, n]] as const) map.set(key, (map.get(key) ?? 0) + (debit ?? 0) - (credit ?? 0));
        if (!own || !d) continue;
        if ((days.get(own) ?? d) !== d) perDay = true;
        days.set(own, d);
      }
    }
  }
  const even = (map: Map<string, number>): number => (map.size ? [...map.values()].filter((v) => Math.abs(v) < 0.01).length / map.size : 0);
  // 증빙일자처럼 줄마다 다른 날짜를 이은 것이면 번호만으로 묶어야 차변과 대변이 맞는다
  if (perDay && even(plain) > even(sums)) perDay = false;
  return { perDay, down, balanced: perDay ? even(sums) : Math.max(even(sums), even(plain)), sides: [...sides] };
}

/** 차변과 대변이 줄로 나뉜 전표를 묶어 읽게 한다. 날짜와 작성자가 전표 머리에 따로 있으면 줄을 주 표로 삼고 머리를 붙인다 */
async function readLines(source: SourceConnection, out: Map<string, TableMapping>, tables: SourceTable[], load: (t: SourceTable) => Promise<Loaded>, used: Set<string>, o: AutomapOptions): Promise<void> {
  const main = out.get('journal_entries');
  if (main?.origin !== BY_NAME || !main.columns.je_no) return;
  const def = TABLE.journal_entries;
  const own = await load(tables.find((x) => x.name === main.source)!);
  const mine = linesIn(own.columns);
  let [m, sheet, lines, head]: [TableMapping, Loaded, Lines | null, TableMapping | null] = [main, own, mine, null];
  if (!mine && (main.columns.account_debit || main.columns.account_credit)) return;
  /** 열이 같은 다른 시트. 머리와 줄이 모두 달마다 나뉜 파일이 많다 */
  const kin = async (l: Loaded): Promise<string[] | undefined> => {
    const names: string[] = [];
    if (l.kind === 'sheet' && l.columns.length >= SAME_FROM) for (const t of tables) if (t.name !== l.name && !used.has(t.name) && headOf(await load(t)) === headOf(l)) names.push(t.name);
    return names.length ? names.sort(natural.compare) : undefined;
  };
  if (!mine || !main.columns.posting_date) {
    for (const t of tables.filter((x) => !used.has(x.name)).sort((a, b) => tableNameScore(b, def) - tableNameScore(a, def)).slice(0, 20)) {
      const l = await load(t);
      const found = linesIn(l.columns);
      let other = !found === !mine ? null : byName(def, l, o);
      if (!other || plainName(other.columns.je_no.from![0]) !== plainName(main.columns.je_no.from![0]) || (mine && !other.columns.posting_date)) continue;
      if ((found?.signed || found?.guess) && (await numbering(source, other, found)).balanced < evenFrom(found)) continue;
      if (o.company) other = await seekCompany(source, other, l.columns, o.company);
      used.add(t.name);
      other.more = await kin(l);
      for (const n of other.more ?? []) used.add(n);
      if (mine) head = other; else [m, sheet, lines, head] = [other, l, found, main];
      break;
    }
  }
  if (!lines) return;
  const { perDay, down, balanced, sides } = await numbering(source, m, lines, true);
  if ((lines.signed || lines.guess) && balanced < evenFrom(lines)) return;
  // 결산 전표처럼 뒤에서 처음 나오는 구분도 있다. 뜻을 아는 값은 모두 적고, 모르는 값은 수집할 때 알린다
  const words = lines.pair.side && sidesIn(sides.filter((v) => sideOf(v) !== undefined));
  if (words) lines.pair = { ...lines.pair, side: { column: lines.pair.side!.column, debit: words[0], credit: words[1] } };
  const no = m.columns.je_no.from![0];
  // 번호가 날마다 새로 시작하면 날짜까지 같아야 같은 전표다
  const day = perDay ? m.columns.posting_date!.from![0] : null;
  // 계정 이름은 계정과목으로 따로 쓴다. 적요나 작성자에 잘못 이어져 있으면 뺀다
  for (const [k, x] of Object.entries(m.columns)) if (x.from?.some((f) => f === lines.name || f === lines.code)) delete m.columns[k];
  if (head) {
    const { source: from, filter, more } = head;
    const date = head.columns.posting_date?.from?.[0];
    m.lookups = [{ source: from, ...(more?.length ? { more } : {}), on: { [head.columns.je_no.from![0]]: no, ...(day && date ? { [date]: day } : {}) }, required: true, ...(filter?.length ? { filter } : {}) }];
    for (const [k, x] of Object.entries(head.columns)) m.columns[k] = x.from ? { ...x, from: x.from.map((f) => `${from}.${f}`) } : x;
  }
  const pair: LinePair = { entry: [...(day ? [day] : []), no], ...lines.pair, ...(down && sheet.kind === 'sheet' ? { down: true } : {}) };
  const paired = pairUp(m, pair, lines.account, pairedAmount(sheet.columns.find((c) => c.name === lines.pair.debit)!, o.entity.currency), perDay ? 80 : 90);
  paired.watermarkColumn = markColumn(def, paired, sheet.columns);
  out.set('journal_entries', paired);
  // 계정과목 표가 따로 없으면 분개장에 적힌 계정과 이름을 쓴다. 코드만 있고 이름이 없으면 만들지 않는다
  const code = lines.code ?? lines.account[0];
  const named = lines.name ?? (sheet.columns.find((c) => c.name === code)?.sample?.some((v) => !/^[\d.-]+$/.test(v)) ? code : undefined);
  if (!out.has('accounts') && named) {
    out.set('accounts', { target: 'accounts', source: m.source, ...(m.more ? { more: m.more } : {}), ...(m.filter ? { filter: m.filter } : {}), columns: { account_code: { from: [code], transform: 'trim', confidence: 85 }, account_name: { from: [named], transform: 'trim', confidence: 85 } }, mode: 'replace', once: true, enabled: true, origin: BY_NAME });
  }
}

/** 시각을 적은 열인지. '소요시간'이나 '근무시간'은 시각이 아니다. 엑셀에서 앞의 0이 지워진 숫자(22005, 930)도 시각이다 */
function isClock(c: SourceColumn): boolean {
  const name = `${c.name} ${c.label ?? ''}`;
  if (!/시각|시간|time|_tm\b/i.test(name) || /소요|근무|근로|초과|연장|대기|경과|체류|누적|총|시간수|분\)|date|duration|elapsed/i.test(name) || !c.sample?.length) return false;
  const wide = Math.max(...c.sample.map(clockDigits));
  if (wide > 0 && wide < 3) return false;
  return c.sample.filter((v) => parseClock(v, wide > 4 ? 'hms' : 'hm') != null && !isShortDate(v) && !/^\d{4}[-./]/.test(v)).length / c.sample.length > 0.6;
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
    const times = near.filter((y) => !taken.has(y.name) && isClock(y));
    // '이용시간'과 '매입시간'이 함께 있으면 날짜와 앞말이 같은 쪽이다
    const mine = times.filter((y) => plainName(y.name.slice(at.prefix.length)).slice(0, 2) === plainName(at.column).slice(0, 2));
    const [time] = times.length === 1 ? times : mine.length === 1 ? mine : [];
    if (time) x.from = [x.from[0], time.name];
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
      const written = currencyOf(code);
      const k = (written?.code ?? '').toUpperCase();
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
    const codes = Object.fromEntries(values.flatMap((v) => { const to = valueOf(m.target, c, v, x.from![0]); return to ? [[v, to]] : []; }));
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

/** 은행 거래내역은 금액을 출금 열과 입금 열로 나눠 적는다. 있는 쪽의 금액을 읽고 어느 쪽인지로 출금과 입금을 가른다 */
const OUT = /^(출금|인출|지급|찾으신)(금액|액)?$|^(withdrawals?|debits?|moneyout|paidout)(amount|amt)?$/i;
const IN = /^(입금|예입|맡기신|받으신)(금액|액)?$|^(deposits?|credits?|moneyin|paidin)(amount|amt)?$/i;
function outAndIn(t: Loaded, columns: Record<string, ColumnMapping>, currency: string): void {
  const find = (re: RegExp) => t.columns.find((c) => [c.name, c.label ?? ''].some((x) => re.test(plainName(x))) && (c.sample ?? []).every((v) => parseNumber(v) != null || /^-+$/.test(v)));
  const [a, b] = [find(OUT), find(IN)];
  if (!a || !b) return;
  for (const [k, x] of Object.entries(columns)) if (x.from?.some((f) => f === a.name || f === b.name)) delete columns[k];
  const won = currency === 'KRW' || saysWon(a.name, a.label);
  const factor = unitOf(a);
  columns.amount_krw = { from: [a.name, b.name], transform: won ? 'either' : 'fx_either', ...(factor ? { factor } : {}), confidence: 85 };
  columns.direction = { from: [a.name, b.name], transform: 'side', confidence: 85 };
}

/** 매입 장부에 전표번호와 송장번호가 함께 있으면 전표번호가 우리 번호이고, 송장번호는 거래처가 적어 보낸 번호라 겹칠 수 있다 */
const VOUCHER = /^(매입|회계|구매|지급)?전표번호$|^매입번호$/;
function ourNumber(t: Loaded, columns: Record<string, ColumnMapping>): void {
  const own = t.columns.find((c) => [c.name, c.label ?? ''].some((x) => VOUCHER.test(plainName(x))));
  const [id, theirs] = [columns.invoice_id, columns.vendor_invoice_no];
  if (!own || !id?.from || id.from[0] === own.name || (theirs?.from && /거래처|공급/.test(theirs.from[0]))) return;
  if (!theirs?.from || theirs.from[0] === own.name) columns.vendor_invoice_no = { ...id, confidence: 85 };
  columns.invoice_id = { from: [own.name], transform: 'trim', confidence: 90 };
}

/** 전자세금계산서 목록에는 국세청 승인번호가 있다. 우리 번호가 따로 없으면 이것이 송장마다 하나뿐인 번호다 */
const APPROVAL = /^(전자)?(세금계산서|국세청|계산서)?승인번호$/;
function taxNumber(def: TableDef, t: Loaded, columns: Record<string, ColumnMapping>): void {
  const key = def.name === 'ap_invoices' ? 'invoice_id' : def.name === 'ar_invoices' ? 'ar_id' : null;
  const no = key && !columns[key] ? t.columns.find((c) => [c.name, c.label ?? ''].some((x) => APPROVAL.test(plainName(x)))) : undefined;
  if (key && no) columns[key] = { from: [no.name], transform: 'trim', confidence: 85 };
}

const TRANSFORM: Record<ColumnDef['type'], ColumnMapping['transform']> = { text: 'trim', date: 'date', datetime: 'datetime', month: 'month', flag: 'flag', int: 'int', num: 'number', pct: 'number', krw: 'number' };

/** 받는 쪽의 이름을 적는 열 */
const SELLER = /^(거래처|업체|공급처|공급사|공급자|공급업체|매입처|구매처|지급처|협력사|협력업체|벤더|vendor|supplier|payee)(명|명칭|이름|name)?$|^상호(명)?$/;
/** loose면 번호 열을 찾지 못해도 찾은 열만 이어 돌려준다 */
function byName(def: TableDef, t: Loaded, o: AutomapOptions, loose = false): TableMapping | null {
  const pairs: { c: ColumnDef; s: SourceColumn; score: number; name: number }[] = [];
  // 엑셀의 'No' 칸은 줄의 차례다. 번호를 지을 수 없는 표에서만, 다른 번호가 없을 때 번호로 쓴다
  const counters = new Set(t.kind === 'sheet' ? t.columns.filter(countsRows).map((c) => c.name) : []);
  for (const c of def.columns) {
    if (c.name === 'entity_code') continue;
    for (const s of t.columns) {
      if (counters.has(s.name) && (!def.key.includes(c.name) || canMake(def, c.name))) continue;
      const name = columnScore(def, c, s);
      const shape = shapeScore(c, s);
      // 이름이 전혀 달라도 사업자번호와 계좌는 모양으로 알아본다
      const score = name >= 0.4 ? Math.min(0.97, name + (name < 1 ? shape : Math.min(0, shape))) : shape >= 0.3 && !c.enum && s.sample!.some((v) => v.includes('-')) ? 0.5 : 0;
      if (score >= 0.45) pairs.push({ c, s, score, name });
    }
  }
  const columns: Record<string, ColumnMapping> = {};
  const taken = new Set<string>();
  // 전표일자와 전기일자가 함께 있으면 값의 모양은 같다. 이름이 더 맞는 쪽을 먼저 잇는다
  for (const { c, s, score } of pairs.sort((a, b) => b.score - a.score || b.name - a.name)) {
    if (columns[c.name] || taken.has(s.name)) continue;
    taken.add(s.name);
    columns[c.name] = { from: [s.name], transform: TRANSFORM[c.type], confidence: Math.round(score * 100) };
  }
  if (def.name === 'ap_invoices') ourNumber(t, columns);
  taxNumber(def, t, columns);
  // 작은 회사의 지급대장은 '거래처' 칸에 코드가 아니라 이름을 적거나 '거래처명'만 적는다. 그 이름을 받은 사람의 이름으로도 읽는다
  if (inTable(def, 'payee_name') && !columns.payee_name) {
    const who = t.columns.find((c) => (c.name === columns.vendor_id?.from?.[0] || (!taken.has(c.name) && [c.name, c.label ?? ''].some((x) => SELLER.test(plainName(x))))) && isNames(c));
    if (who) columns.payee_name = { from: [who.name], transform: 'trim', confidence: 85 };
  }
  money(def, t, columns, o.entity.currency);
  addKrw(def, columns);
  if (def.name === 'bank_transactions') outAndIn(t, columns, o.entity.currency);
  oneDate(def, columns);
  if (def.name === 'inventory_balances' && !columns.warehouse) columns.warehouse = { value: '전체', confidence: 60 };
  // 급여의 달을 따로 적지 않고 지급일만 적은 급여대장이 있다
  if (def.name === 'payroll' && !columns.month && columns.pay_date?.from) columns.month = { from: columns.pay_date.from, transform: 'month', confidence: 60 };
  const lost = def.key.filter((k) => k !== 'entity_code' && !columns[k]);
  // 은행이나 카드사에서 받은 자료에는 번호가 없다. 언제 얼마를 누구와 거래했는지 알면 그 내용으로 번호를 짓는다
  if (lost.length === 1 && canMake(def, lost[0])) {
    const content = contentOf(def, columns);
    const known = (list: string[]): boolean => list.some((k) => (columns[k]?.confidence ?? 0) >= 80);
    if (loose ? content.length > 1 : known([def.dateColumn!, 'invoice_date']) && (!inTable(def, 'amount_krw') || known(['amount', 'amount_krw'])) && tellsWho(def, t, columns)) {
      columns[lost[0]] = { from: content, transform: 'made', confidence: 60 };
      lost.pop();
    }
  }
  if (!loose && lost.length) return null;

  return finish(def, t.columns, ofCompany({
    target: def.name, source: t.name,
    columns: Object.fromEntries(def.columns.flatMap((c) => (columns[c.name] ? [[c.name, columns[c.name]]] : []))), mode: 'replace', enabled: true, origin: BY_NAME,
  }, t.columns, { code: o.company, names: o.entity.names }));
}
