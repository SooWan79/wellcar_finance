// 엑셀에 섞인 소계와 합계 줄을 가려낸다. 수집, 미리 보기, 값 살펴보기가 모두 이 판정만 쓴다.
// 자료를 합계로 잘못 보면 그 거래가 조용히 빠지므로, 합계라고 분명히 적힌 줄만 뺀다.
import type { ColumnDef, TableDef } from '../dict/tables.ts';
import { endsTotal, saysTotal } from './parse.ts';
import { coerce } from './transform.ts';
import type { Getter } from './transform.ts';
import type { SourceRow, TableMapping } from './types.ts';

/** 사람이 자유롭게 쓰는 칸. '12월 식대 합계'라고 적힌 거래가 있다 */
const FREE = /^(description|memo|purpose|reason|cause|title|address|attendees|field|old_value|new_value)$/;

/** 번호, 날짜, 이름 칸에 합계라고 적혔고 꼭 있어야 할 값이 비었으면 합계 줄이다. 번호 칸에 '합계'라고만 적혔으면 다른 칸을 보지 않는다 */
export function totalsIn(t: TableDef, m: TableMapping): (get: Getter, main: SourceRow) => boolean {
  const from = (name: string): string[] => m.columns[name]?.from ?? [];
  const made = (name: string): boolean => m.columns[name]?.transform === 'made';
  const lost = (c: ColumnDef, get: Getter): boolean => coerce(c.type, get(from(c.name)[0])) == null;
  const own = t.columns.filter((c) => c.name !== 'entity_code' && from(c.name).length && !made(c.name));
  const ids = own.filter((c) => t.key.includes(c.name)).map((c) => from(c.name)[0]);
  const date = own.find((c) => c.name === t.dateColumn);
  // 번호를 지어 붙이는 자료에는 빈 번호가 없으니 날짜가 있는지 본다
  const must = own.filter((c) => c.required || t.key.includes(c.name) || (c === date && t.key.some(made)));
  const named = own.filter((c) => ['text', 'date', 'datetime', 'month'].includes(c.type) && !FREE.test(c.name)).flatMap((c) => from(c.name));
  return (get, main) => {
    if (ids.some((f) => saysTotal(get(f)))) return true;
    if (!must.some((c) => lost(c, get))) return false;
    return named.some((f) => endsTotal(get(f))) || ((!date || lost(date, get)) && Object.values(main).some(saysTotal));
  };
}
