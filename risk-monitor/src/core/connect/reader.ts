// 매핑대로 원천을 읽는다. 여러 표로 나뉜 자료는 열쇠로 찾아 붙여 한 행으로 만든다.
import type { Lookup, SourceConnection, SourceFilter, SourceRow, SourceValue, TableMapping } from './types.ts';
import type { Getter } from './transform.ts';
import { lineColumn, pairColumns, pairLines, pairStats } from './lines.ts';
import type { PairStats, RowPart } from './lines.ts';
import { parseNumber, toText } from './parse.ts';

const prefixOf = (l: Lookup): string => `${l.as ?? l.source}.`;
const keyText = (v: SourceValue | undefined): string => toText(v) ?? '';
const filters = (list: TableMapping['filter']): SourceFilter[] => (list ?? []).map((f) => ({ column: f.column, op: 'in', value: f.values }));

/** 이름이 가리키는 표. 0은 주 표, n은 n번째로 붙인 표 */
export function locate(m: TableMapping, name: string): [number, string] {
  const at = (m.lookups ?? []).findIndex((l) => name.startsWith(prefixOf(l)));
  return at < 0 ? [0, name] : [at + 1, name.slice(prefixOf(m.lookups![at]).length)];
}

/** 매핑에 쓰는 원천 열. 표마다 필요한 열만 읽는다 */
function columnsNeeded(m: TableMapping): string[][] {
  const out: Set<string>[] = [new Set(), ...(m.lookups ?? []).map(() => new Set<string>())];
  const want = (name: string) => { const [i, c] = locate(m, name); out[i].add(c); };
  for (const c of Object.values(m.columns)) for (const f of c.from ?? []) { const x = m.pair ? lineColumn(f) : f; if (x) want(x); }
  for (const f of m.pair ? pairColumns(m.pair) : []) want(f);
  (m.lookups ?? []).forEach((l, i) => { for (const [mine, theirs] of Object.entries(l.on)) { out[i + 1].add(mine); want(theirs); } });
  if (m.watermarkColumn) out[0].add(m.watermarkColumn);
  // 상수만 채우는 매핑이라도 행 수는 읽어야 한다
  return out.map((s) => [...s]);
}

/** 매핑이 주 표에서 읽는 열. 거르는 열도 함께 읽는다 */
export const mainColumns = (m: TableMapping): string[] => [...new Set([...columnsNeeded(m)[0], ...(m.filter ?? []).map((f) => f.column)])];

/** 함께 읽는 표에서 읽는 열. 새로 올린 시트를 거기 이어도 되는지 볼 때 쓴다 */
export const lookupColumns = (m: TableMapping, i: number): string[] => [...new Set([...columnsNeeded(m)[i + 1], ...(m.lookups![i].filter ?? []).map((f) => f.column)])];

/** 엑셀은 번호 앞의 0을 지우거나 뒤에 .0을 붙이고, 날짜는 파일마다 적는 모양이 다르다. 그 차이를 없앤 열쇠 */
const bareKey = (key: string): string => key.split('\u0001').map((s) => {
  const d = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T]0?0:00(?::00)?(?:\.0+)?)?$/.exec(s);
  return d ? d[1] + d[2].padStart(2, '0') + d[3].padStart(2, '0') : /^\d+(\.0+)?$/.test(s) ? s.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '') : s;
}).join('\u0001');

/** 열쇠로 찾는 표. 적힌 그대로 맞는 것이 없을 때만 모양의 차이를 없애고 찾는다. 그렇게 둘이 맞으면 어느 것인지 알 수 없어 찾지 못한 것으로 본다 */
class Index {
  private exact = new Map<string, SourceRow>();
  private bare: Map<string, SourceRow | null> | null = null;
  /** 뒤 파일에 같은 번호가 있으면 뒤의 것이 고친 것이다 */
  add(rows: Map<string, SourceRow>): void { for (const [k, r] of rows) this.exact.set(k, r); this.bare = null; }
  find(key: string): SourceRow | undefined {
    const hit = this.exact.get(key);
    if (hit) return hit;
    if (!this.bare) { this.bare = new Map(); for (const [k, r] of this.exact) { const b = bareKey(k); this.bare.set(b, this.bare.has(b) ? null : r); } }
    return this.bare.get(bareKey(key)) ?? undefined;
  }
}

async function loadIndex(source: SourceConnection, l: Lookup, columns: string[], keys?: string[]): Promise<Index> {
  const index = new Index();
  const on = Object.keys(l.on);
  const sum = (l.sum ?? []).filter((s) => columns.includes(s));
  const parts = keys ? Array.from({ length: Math.ceil(keys.length / 200) }, (_, i) => keys.slice(i * 200, i * 200 + 200)) : [null];
  for (const name of [l.source, ...(l.more ?? [])]) {
    const found = new Map<string, SourceRow>();
    for (const part of parts) {
      const where: SourceFilter[] = [...filters(l.filter), ...(part ? [{ column: on[0], op: 'in' as const, value: part }] : [])];
      for await (const rows of source.read(name, { columns, where, batch: 5000 })) {
        for (const r of rows) {
          const key = on.map((k) => keyText(r[k])).join('\u0001');
          const hit = found.get(key);
          if (!hit) { found.set(key, sum.length ? { ...r } : r); continue; }
          // 0.1을 여러 번 더해 생기는 꼬리를 자른다
          for (const s of sum) hit[s] = Number(((parseNumber(hit[s]) ?? 0) + (parseNumber(r[s]) ?? 0)).toPrecision(15));
        }
      }
    }
    index.add(found);
  }
  return index;
}

/** DB에서 머리를 찾지 못한 번호를 이만큼까지만 다시 확인한다. 다른 회사의 줄이 수백만 건일 수 있다 */
const MAX_LOST = 2000;

async function collect<T>(parts: AsyncIterable<T>): Promise<T[]> { const out: T[] = []; for await (const p of parts) out.push(p); return out; }

export interface ReadPlan { batch: number; limit?: number; since?: string | number | null; /** 분개장을 묶은 결과를 여기에 적는다 */ pairs?: PairStats }

export const mainFilters = (m: TableMapping, since?: string | number | null): SourceFilter[] =>
  [...filters(m.filter), ...(since != null && m.watermarkColumn ? [{ column: m.watermarkColumn, op: '>=' as const, value: since }] : [])];

/** 표준 표의 한 행이 될 것을 묶음으로 돌려준다. mains는 주 표에서 읽은 그대로의 행이다. 차변과 대변이 줄로 나뉜 전표는 짝지은 뒤에 돌려준다 */
export function joinedRows(source: SourceConnection, m: TableMapping, plan: ReadPlan): AsyncGenerator<RowPart> {
  const lines = joinedLines(source, m, plan);
  return m.pair ? pairLines(lines, m, plan.pairs ?? pairStats(), plan.limit) : lines;
}

/** 주 표의 행마다 다른 표를 열쇠로 찾아 붙인다. limit을 주면(미리 보기) 붙일 표도 필요한 열쇠만 읽는다 */
async function* joinedLines(source: SourceConnection, m: TableMapping, plan: ReadPlan): AsyncGenerator<RowPart> {
  const lookups = m.lookups ?? [];
  const need = columnsNeeded(m);
  // 올린 파일은 이미 다 읽어 두었으니 미리 보기에서도 통째로 찾는다. 0이 지워진 번호까지 수집할 때와 똑같이 이어진다
  const full = plan.limit && !source.local ? null : await loadAll();
  async function loadAll(): Promise<Index[]> {
    const out: Index[] = [];
    for (const [i, l] of lookups.entries()) out.push(await loadIndex(source, l, need[i + 1]));
    return out;
  }
  const where = new Map<string, [number, string]>();
  const place = (name: string): [number, string] => { let p = where.get(name); if (!p) { p = locate(m, name); where.set(name, p); } return p; };

  const mains = readAll();
  async function* readAll(): AsyncGenerator<{ rows: SourceRow[]; at: number }> {
    let left = plan.limit;
    for (const [at, name] of [m.source, ...(m.more ?? [])].entries()) {
      if (left === 0) return;
      for await (const rows of source.read(name, { columns: need[0], where: mainFilters(m, plan.since), batch: plan.batch, limit: left })) { if (left != null) left -= rows.length; yield { rows, at }; }
    }
  }
  const lost = lookups.map(() => new Map<string, number>());
  // 접속 하나로는 두 표를 번갈아 읽을 수 없다. 미리 보기는 주 표를 다 읽은 뒤에 붙일 표를 읽는다
  for await (const { rows: main, at } of plan.limit ? await collect(mains) : mains) {
    let rows: (SourceRow | undefined)[][] = main.map((r) => [r]);
    const get = (row: (SourceRow | undefined)[], name: string): SourceValue | undefined => { const [i, c] = place(name); return row[i]?.[c]; };
    for (const [i, l] of lookups.entries()) {
      const refs = Object.values(l.on);
      const index = full?.[i] ?? await loadIndex(source, l, need[i + 1], [...new Set(rows.map((r) => get(r, refs[0])).filter((v) => v != null).map(String))]);
      const keyOf = (r: (SourceRow | undefined)[]): string => refs.map((f) => keyText(get(r, f))).join('\u0001');
      for (const r of rows) r[i + 1] = index.find(keyOf(r));
      if (!l.required) continue;
      for (const r of rows) if (!r[i + 1]) { const k = keyOf(r); const n = lost[i].get(k); if (n || source.local || lost[i].size < MAX_LOST) lost[i].set(k, (n ?? 0) + 1); }
      rows = rows.filter((r) => r[i + 1]);
    }
    yield { rows: rows.map((r) => (name) => get(r, name)), mains: rows.map((r) => r[0]!), read: main.length, dropped: main.length - rows.length, at };
  }
  if (plan.limit) return;
  // 거르는 조건 때문에 빠진 줄은 다른 회사의 것이고, 조건이 없어도 찾을 수 없는 줄은 머리가 빠진 것이다
  for (const [i, l] of lookups.entries()) {
    if (!lost[i].size) continue;
    const keys = [...lost[i].keys()];
    const all = l.filter?.length ? await loadIndex(source, { ...l, filter: undefined, sum: undefined }, Object.keys(l.on), source.local ? undefined : [...new Set(keys.map((k) => k.split('\u0001')[0]))]) : null;
    const alone = keys.filter((k) => !all?.find(k));
    if (alone.length) { yield { rows: [], mains: [], read: 0, dropped: 0, at: 0, orphans: { n: alone.reduce((n, k) => n + lost[i].get(k)!, 0), example: alone[0].split('\u0001').filter(Boolean).join(' ') || '빈칸', table: l.source } }; return; }
  }
}
