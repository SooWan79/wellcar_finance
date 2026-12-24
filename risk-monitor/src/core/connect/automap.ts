// 원천의 표와 열을 표준 표에 짝지어 준다. 표준 ERP 이름 사전이 먼저고, 없으면 이름과 값의 모양을 견준다.
// 짝마다 연결 가능성(0~100)을 적어 사람이 낮은 것부터 확인하게 한다.
import type { ColumnDef, TableDef } from '../dict/tables.ts';
import { SOURCE_TABLES, TABLE } from '../dict/tables.ts';
import type { ColumnMapping, Lookup, RowFilter, SourceColumn, SourceConnection, SourceTable, TableMapping } from './types.ts';
import { FAMILIES, listOf } from './presets.ts';
import type { Candidate, Preset, PresetFamily } from './presets.ts';
import { plainName, similarity, tokens } from './names.ts';
import { coerce } from './transform.ts';

export interface AutomapOptions {
  entity: { currency: string; country: string };
  /** 한 원천에 여러 회사가 있을 때 읽을 회사 코드 */
  company?: string;
  /** 이 원천 표만 본다 */
  only?: string[];
}

interface Loaded extends SourceTable { columns: SourceColumn[] }

/** 스키마나 파일 이름을 뺀 표 이름. 'SAPHANADB.LFA1'은 'LFA1', '구매/발주'는 '발주' */
export const baseName = (name: string): string => name.split(/[./]/).pop() ?? name;

/** 이름만 보고 열까지 살펴볼 표를 고른다. ERP에는 표가 수만 개 있어 모두 열어 볼 수 없다 */
const MAX_SCAN = 150;

export async function automap(source: SourceConnection, o: AutomapOptions): Promise<TableMapping[]> {
  const tables = (await source.tables()).filter((t) => !o.only?.length || o.only.includes(t.name));
  const byBase = new Map<string, SourceTable>();
  for (const t of tables) if (!byBase.has(baseName(t.name).toUpperCase())) byBase.set(baseName(t.name).toUpperCase(), t);
  const loaded = new Map<string, Loaded>();
  const load = async (t: SourceTable): Promise<Loaded> => {
    let hit = loaded.get(t.name);
    if (!hit) { hit = { ...t, columns: await source.columns(t.name) }; loaded.set(t.name, hit); }
    return hit;
  };

  const out = new Map<string, TableMapping>();
  for (const family of FAMILIES) {
    // 이름이 우연히 하나 겹친 것과 구분하려고, 주 표가 둘 이상 보이거나 고른 표일 때만 그 ERP로 본다
    const mains = family.presets.filter((p) => byBase.has(p.source));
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
    for (const target of targets) {
      const nameScore = tableNameScore(t, target);
      const m = byName(target, l, o);
      if (!m) continue;
      const mapped = target.columns.filter((c) => c.name !== 'entity_code' && m.columns[c.name]);
      const cover = mapped.length / (target.columns.length - 1);
      const score = nameScore * 0.55 + cover * 0.45;
      if (score >= 0.45 && (nameScore >= 0.3 || cover >= 0.7)) pairs.push({ score, m });
    }
  }
  for (const { m } of pairs.sort((a, b) => b.score - a.score)) if (!out.has(m.target) && !used.has(m.source)) { out.set(m.target, m); used.add(m.source); }
  return SOURCE_TABLES.flatMap((t) => out.get(t.name) ?? []);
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
  return finish(def, { target: p.target, source: main.name, ...(kept.length ? { lookups: kept } : {}), ...(filter.length ? { filter } : {}), columns, mode: 'replace', enabled: true, origin: family.origin });
}

/** 원화 금액 열이 없으면 거래 통화 금액에 환율을 곱해 채운다 */
function addKrw(def: TableDef, columns: Record<string, ColumnMapping>): void {
  if (!columns.amount_krw && columns.amount && def.columns.some((c) => c.name === 'amount_krw')) columns.amount_krw = { transform: 'fx_krw', confidence: 80 };
}

function finish(def: TableDef, m: TableMapping): TableMapping {
  const mark = def.dateColumn ? m.columns[def.dateColumn]?.from?.[0] : undefined;
  const own = mark && !(m.lookups ?? []).some((l) => mark.startsWith(`${l.as ?? l.source}.`));
  return own ? { ...m, watermarkColumn: mark } : m;
}

// ───────────── 이름과 값의 모양 ─────────────

function tableNameScore(t: SourceTable, target: TableDef): number {
  const mine = [target.name, target.label, ...(target.synonyms ?? []).map((s) => s)];
  // 엑셀 한 파일에 시트가 하나면 파일 이름에 뜻이 있다
  const theirs = [baseName(t.name), t.label ?? '', ...t.name.split('/')].filter(Boolean);
  let best = 0;
  for (const a of theirs) for (const [i, b] of mine.entries()) best = Math.max(best, similarity(a.replace(/^(tb|tbl|zt|z|t|mst|v|vw)_/i, ''), b) * (i < 2 ? 1 : 0.9));
  return best;
}

const COMPANY = /^(bukrs|cd_company|company_?(code|cd|id)?|comp_?cd|entity_?(code|cd|id)|corp_?(code|cd)|회사(코드)?|법인(코드)?)$/i;

function columnScore(c: ColumnDef, s: SourceColumn): number {
  const theirs = [s.name, s.label ?? ''].filter(Boolean);
  let best = 0;
  for (const a of theirs) {
    if (plainName(a) === plainName(c.name)) return 1;
    best = Math.max(best, similarity(a, c.name), similarity(a, c.label) * 0.98, ...(c.synonyms ?? []).map((x) => similarity(a, x) * 0.95));
  }
  return best;
}

/** 값 표본이 표준 열의 형식에 맞는지. 표본이 없으면 0, 맞으면 +, 어긋나면 크게 - */
function shapeScore(c: ColumnDef, s: SourceColumn): number {
  const sample = s.sample ?? [];
  if (!sample.length) return 0;
  const ok = (f: (v: string) => boolean) => sample.filter(f).length / sample.length;
  if (c.type === 'text') {
    if (/biz_no/.test(c.name)) return ok((v) => /^\d{3}-?\d{2}-?\d{5}$/.test(v)) > 0.6 ? 0.3 : -0.1;
    if (/account(_no)?$/.test(c.name) && c.pii) return ok((v) => /^[\d-]{8,}$/.test(v) || /^[A-Z]{2}\d{2}[A-Z0-9]{8,}$/.test(v)) > 0.6 ? 0.3 : -0.2;
    if (c.enum && ok((v) => c.enum!.includes(v)) > 0.6) return 0.3;
    if (/(_name|description|memo|reason|address)$/.test(c.name) && ok((v) => /^[\d.,\s-]+$/.test(v)) > 0.8) return -0.4;
    return 0;
  }
  const fits = ok((v) => coerce(c.type, v) !== undefined);
  const isDate = c.type === 'date' || c.type === 'datetime' || c.type === 'month';
  // 숫자 열은 아무 숫자나 맞으므로 가산하지 않는다
  return fits < 0.5 ? -1 : isDate ? 0.1 : 0;
}

const TRANSFORM: Record<ColumnDef['type'], ColumnMapping['transform']> = { text: 'trim', date: 'date', datetime: 'datetime', month: 'month', flag: 'flag', int: 'int', num: 'number', pct: 'number', krw: 'number' };

function byName(def: TableDef, t: Loaded, o: AutomapOptions): TableMapping | null {
  const pairs: { c: ColumnDef; s: SourceColumn; score: number }[] = [];
  for (const c of def.columns) {
    if (c.name === 'entity_code') continue;
    for (const s of t.columns) {
      const name = columnScore(c, s);
      const shape = shapeScore(c, s);
      // 이름이 전혀 달라도 사업자번호와 계좌는 모양으로 알아본다
      const score = name >= 0.4 ? Math.min(0.97, name + (name < 1 ? shape : Math.min(0, shape))) : shape >= 0.3 && !c.enum ? 0.5 : 0;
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
  // 금액 열이 하나뿐이면 거래 통화 금액으로 보고, 원화는 환율로 계산한다
  const only = columns.amount_krw?.from?.[0];
  if (only && !columns.amount && def.columns.some((c) => c.name === 'amount') && !tokens(only).includes('krw') && columns.currency) {
    columns.amount = { ...columns.amount_krw };
    delete columns.amount_krw;
  }
  addKrw(def, columns);
  if (def.key.some((k) => k !== 'entity_code' && !columns[k])) return null;

  const company = t.columns.find((c) => COMPANY.test(c.name) || COMPANY.test((c.label ?? '').replace(/\s/g, '')));
  if (company && def.columns.some((c) => c.name === 'entity_code')) columns.entity_code = { from: [company.name], transform: 'trim', confidence: 90 };
  return finish(def, {
    target: def.name, source: t.name, ...(company && o.company ? { filter: [{ column: company.name, values: [o.company] }] } : {}),
    columns: Object.fromEntries(def.columns.flatMap((c) => (columns[c.name] ? [[c.name, columns[c.name]]] : []))), mode: 'replace', enabled: true, origin: '이름 비교',
  });
}
