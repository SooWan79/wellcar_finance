// 열 이름을 견주어 두 표가 같은 자료인지 본다. 함께 올린 파일을 한데 묶고, 새로 올린 시트를 이을 곳을 찾을 때 함께 쓴다.
import { TABLE } from '../dict/tables.ts';
import { mainColumns } from './reader.ts';
import type { TableMapping } from './types.ts';

/** 열이 이만큼은 있어야 열 이름이 같다는 것만으로 같은 자료로 본다 */
export const SAME_FROM = 3;

/** 열 이름이 열에 일곱은 같은지. 본사와 공장의 같은 장부는 한두 열만 다르다 */
export function alike(a: string[], b: string[]): boolean {
  const both = a.filter((x) => b.includes(x)).length;
  return both >= SAME_FROM && both >= Math.max(a.length, b.length) * 0.7;
}

/** 이미 맞춘 표에 이 시트를 이어 받을 수 있는지. lack은 그 표가 읽는데 이 시트에는 없는 열, extra는 이 시트에만 있어 읽지 않을 열 */
export interface Kin { target: string; source: string; lack: string[]; extra: string[] }

/** 번호와 날짜로 이은 원천 열. 발주와 입고처럼 열이 많이 겹쳐도 이 열이 다르면 다른 자료다 */
function core(m: TableMapping): string[] {
  const t = TABLE[m.target];
  const from = (name: string | undefined): string[] => (name && m.columns[name]?.transform !== 'made' && m.columns[name]?.from) || [];
  return [...(m.pair?.entry ?? t.key.flatMap((k) => (k === 'entity_code' ? [] : from(k)))), ...from(t.dateColumn)];
}

/** 열이 같거나 거의 같은, 이미 맞춘 표들 */
export function kinOf(mappings: TableMapping[], heads: Map<string, string[]>, sheet: string): Kin[] {
  const mine = heads.get(sheet) ?? [];
  return mappings.flatMap((m) => {
    const main = heads.get(m.source);
    if (!main || !m.enabled) return [];
    const [extra, gone] = [mine.filter((x) => !main.includes(x)), main.filter((x) => !mine.includes(x))];
    if ((extra.length || gone.length) && (!alike(mine, main) || core(m).some((x) => gone.includes(x)))) return [];
    return [{ target: m.target, source: m.source, lack: mainColumns(m).filter((x) => !mine.includes(x)), extra }];
  });
}
