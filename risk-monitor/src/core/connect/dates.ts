// 12/01/2026처럼 어느 것이 월인지 적히지 않은 날짜의 순서를 열마다 하나로 정한다.
// 줄마다 따로 정하면 12월 자료가 1월부터 12월까지 흩어진다.
import type { TableDef } from '../dict/tables.ts';
import { dateOrder, isShortDate } from './parse.ts';
import { joinedRows } from './reader.ts';
import type { ColumnMapping, DateOrder, SourceConnection, SourceValue, TableMapping } from './types.ts';

export interface Settled { column: string; label: string; order: DateOrder; /** 값만 봐서도 분명한지 */ sure: boolean; example: string }

/** 그런 날짜가 있는지 볼 때 읽는 행과, 있으면 순서를 정하려고 읽는 행 */
const PEEK = 50;
const LOOK = 100_000;

/** 사람이 고른 순서인지. 짐작해 적어 둔 순서는 확신이 낮고, 새 자료를 보고 다시 정한다 */
const chosen = (x: ColumnMapping): boolean => !!x.order && (x.confidence ?? 100) >= 80;

/** 순서를 아직 정하지 않은 날짜 열 가운데 그렇게 적힌 열의 순서. 표준 ERP는 날짜를 늘 연월일로 적으므로 보지 않는다 */
export async function settleDates(source: SourceConnection, t: TableDef, m: TableMapping, country: string): Promise<Settled[]> {
  const cols = t.columns.filter((c) => ['date', 'datetime', 'month'].includes(c.type) && m.columns[c.name]?.from?.length && !chosen(m.columns[c.name]) && !(c.type === 'month' && m.columns[c.name].from![1]));
  if (!cols.length || / 표준$/.test(m.origin ?? '')) return [];
  const read = async (names: string[], limit: number): Promise<Map<string, SourceValue[]>> => {
    const out = new Map(names.map((n) => [n, [] as SourceValue[]]));
    const need = m.pair ? m.columns : Object.fromEntries(names.map((n) => [n, m.columns[n]]));
    for await (const part of joinedRows(source, { ...m, columns: need }, { batch: 5000, limit })) {
      for (const get of part.rows) for (const n of names) { const v = get(m.columns[n].from![0]); if (isShortDate(v)) out.get(n)!.push(v!); }
    }
    return out;
  };
  const seen = await read(cols.map((c) => c.name), PEEK);
  const some = cols.filter((c) => seen.get(c.name)!.length);
  if (!some.length) return [];
  const all = await read(some.map((c) => c.name), LOOK);
  return some.flatMap((c) => {
    const list = all.get(c.name)!;
    const hit = dateOrder(list, country);
    return hit ? [{ column: c.name, label: c.label, ...hit, example: String(list[0]) }] : [];
  });
}

/** 정한 순서를 매핑에 적는다. 분명하지 않으면 사람이 확인하게 확신을 낮춘다 */
export const withOrders = (m: TableMapping, list: Settled[]): TableMapping => (!list.length ? m : {
  ...m, columns: { ...m.columns, ...Object.fromEntries(list.map((s) => { const x: ColumnMapping = m.columns[s.column]; return [s.column, { ...x, order: s.order, ...(s.sure ? {} : { confidence: Math.min(x.confidence ?? 100, 60) }) }]; })) },
});
