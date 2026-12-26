// 열 이름을 견주어 두 표가 같은 자료인지 본다. 함께 올린 파일을 한데 묶고, 새로 올린 시트를 이을 곳을 찾을 때 함께 쓴다.
import { TABLE } from '../dict/tables.ts';
import { lookupColumns, mainColumns } from './reader.ts';
import { canBe, opposed } from './trade.ts';
import type { SourceTable, TableMapping } from './types.ts';

/** 열이 이만큼은 있어야 열 이름이 같다는 것만으로 같은 자료로 본다 */
export const SAME_FROM = 3;

/** 열 이름이 열에 일곱은 같은지. 본사와 공장의 같은 장부는 한두 열만 다르다 */
export function alike(a: string[], b: string[]): boolean {
  const both = a.filter((x) => b.includes(x)).length;
  return both >= SAME_FROM && both >= Math.max(a.length, b.length) * 0.7;
}

/** 이 매핑이 읽는 원천 표 모두 */
export const sourcesOf = (m: TableMapping): string[] => [m.source, ...(m.more ?? []), ...(m.lookups ?? []).flatMap((l) => [l.source, ...(l.more ?? [])])];

/** 이미 맞춘 표에 이 시트를 이어 받을 수 있는지. source는 이을 자리의 앞 표(함께 읽는 전표 머리일 수도 있다), lack은 그 표가 읽는데 이 시트에는 없는 열, extra는 이 시트에만 있어 읽지 않을 열 */
export interface Kin { target: string; source: string; lack: string[]; extra: string[] }

/** 번호와 날짜로 이은 원천 열. 발주와 입고처럼 열이 많이 겹쳐도 이 열이 다르면 다른 자료다 */
function core(m: TableMapping): string[] {
  const t = TABLE[m.target];
  const from = (name: string | undefined): string[] => (name && m.columns[name]?.transform !== 'made' && m.columns[name]?.from) || [];
  return [...(m.pair?.entry ?? t.key.flatMap((k) => (k === 'entity_code' ? [] : from(k)))), ...from(t.dateColumn)];
}

/** 원천 표와 그 열 이름들 */
export type Heads = Map<string, { table: SourceTable; names: string[] }>;

/** 열이 같거나 거의 같은, 이미 맞춘 표들. 매입 목록에 매출 목록을 잇지 않게 뜻이 반대인 것은 뺀다 */
export function kinOf(mappings: TableMapping[], heads: Heads, sheet: string): Kin[] {
  const { table, names: mine } = heads.get(sheet)!;
  const near = (target: string, source: string, keys: string[], reads: string[]): Kin[] => {
    const main = heads.get(source)?.names;
    if (!main) return [];
    const [extra, gone] = [mine.filter((x) => !main.includes(x)), main.filter((x) => !mine.includes(x))];
    if ((extra.length || gone.length) && (!alike(mine, main) || keys.some((x) => gone.includes(x)))) return [];
    return [{ target, source, lack: reads.filter((x) => !mine.includes(x)), extra }];
  };
  return mappings.filter((m) => m.enabled).flatMap((m) => {
    const main = heads.get(m.source)?.table;
    const own = main && canBe(table, m.target) && !opposed(main, table, m.target) ? near(m.target, m.source, core(m), mainColumns(m)) : [];
    return own.length ? own : (m.lookups ?? []).flatMap((l, i) => near(m.target, l.source, Object.keys(l.on), lookupColumns(m, i))).slice(0, 1);
  });
}

/** 시트를 이어 읽거나 바꿔 읽게 한다. source는 이을 자리의 앞 표다. 함께 읽는 표를 바꾸면 열 이름 앞의 표 이름은 그대로 둔다 */
export function joinSheets(m: TableMapping, source: string, sheets: string[], swap = false): TableMapping {
  if (!sheets.length) return m;
  const all = (more: string[] | undefined): { source: string; more?: string[] } => { const [first, ...rest] = [...new Set([...(swap ? [] : [source, ...(more ?? [])]), ...sheets])]; return { source: first, more: rest.length ? rest : undefined }; };
  if (m.source === source) return { ...m, ...all(m.more) };
  return { ...m, lookups: m.lookups?.map((l) => (l.source !== source ? l : { ...l, ...all(l.more), ...(swap ? { as: l.as ?? l.source } : {}) })) };
}

/** 지운 파일의 시트를 뺀다. 읽을 것이 남지 않는 자리의 source는 빈 글자가 된다 */
export function dropSheets(m: TableMapping, gone: (sheet: string) => boolean): TableMapping {
  const left = <T extends { source: string; more?: string[] }>(x: T): T => { const [source = '', ...more] = [x.source, ...(x.more ?? [])].filter((s) => !gone(s)); return { ...x, source, more: more.length ? more : undefined }; };
  return { ...left(m), ...(m.lookups ? { lookups: m.lookups.map((l) => { const next = left(l); return next.source && next.source !== l.source ? { ...next, as: l.as ?? l.source } : next; }) } : {}) };
}
