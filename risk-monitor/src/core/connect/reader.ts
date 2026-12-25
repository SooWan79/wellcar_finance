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
function locate(m: TableMapping, name: string): [number, string] {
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

type Index = Map<string, SourceRow>;

async function loadIndex(source: SourceConnection, l: Lookup, columns: string[], keys?: string[]): Promise<Index> {
  const index: Index = new Map();
  const on = Object.keys(l.on);
  const sum = (l.sum ?? []).filter((s) => columns.includes(s));
  const parts = keys ? Array.from({ length: Math.ceil(keys.length / 200) }, (_, i) => keys.slice(i * 200, i * 200 + 200)) : [null];
  for (const part of parts) {
    const where: SourceFilter[] = [...filters(l.filter), ...(part ? [{ column: on[0], op: 'in' as const, value: part }] : [])];
    for await (const rows of source.read(l.source, { columns, where, batch: 5000 })) {
      for (const r of rows) {
        const key = on.map((k) => keyText(r[k])).join('\u0001');
        const hit = index.get(key);
        if (!hit) { index.set(key, sum.length ? { ...r } : r); continue; }
        // 0.1을 여러 번 더해 생기는 꼬리를 자른다
        for (const s of sum) hit[s] = Number(((parseNumber(hit[s]) ?? 0) + (parseNumber(r[s]) ?? 0)).toPrecision(15));
      }
    }
  }
  return index;
}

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
  const full = plan.limit ? null : await loadAll();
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
  // 접속 하나로는 두 표를 번갈아 읽을 수 없다. 미리 보기는 주 표를 다 읽은 뒤에 붙일 표를 읽는다
  for await (const { rows: main, at } of plan.limit ? await collect(mains) : mains) {
    let rows: (SourceRow | undefined)[][] = main.map((r) => [r]);
    const get = (row: (SourceRow | undefined)[], name: string): SourceValue | undefined => { const [i, c] = place(name); return row[i]?.[c]; };
    for (const [i, l] of lookups.entries()) {
      const refs = Object.values(l.on);
      const index = full?.[i] ?? await loadIndex(source, l, need[i + 1], [...new Set(rows.map((r) => get(r, refs[0])).filter((v) => v != null).map(String))]);
      for (const r of rows) r[i + 1] = index.get(refs.map((f) => keyText(get(r, f))).join('\u0001'));
      if (l.required) rows = rows.filter((r) => r[i + 1]);
    }
    yield { rows: rows.map((r) => (name) => get(r, name)), mains: rows.map((r) => r[0]!), read: main.length, dropped: main.length - rows.length, at };
  }
}
