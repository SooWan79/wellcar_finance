// 거르는 조건 때문에 읽지 않은 줄을 센다. 이 법인의 것이 섞여 빠졌거나 새로운 구분이 생겼으면 사람이 알아야 한다.
import { TABLE } from '../dict/tables.ts';
import { matches } from './memory.ts';
import { toText } from './parse.ts';
import { totalsIn } from './totals.ts';
import type { RowFilter, SourceConnection, SourceFilter, TableMapping } from './types.ts';

/** 조건 하나 때문에 읽지 않은 줄. 많은 값부터이고, value가 빈 글자면 그 칸이 빈 줄이다. none은 읽을 줄이 하나도 없는 파일과 거기 적힌 값 */
export interface Unread { column: string; values: { value: string; n: number }[]; none: { file: string; values: string[] }[] }

/** 사람이 정해야 하는 값. 다른 회사의 줄은 읽지 않는 것이 맞으므로, 회사를 거르는 조건(company)에서는 회사가 빈 줄과 읽을 줄이 하나도 없는 파일의 값만 묻는다 */
export function undecided(f: RowFilter, x: Unread, company: boolean): string[] {
  const list = company ? [...x.none.flatMap((y) => y.values), ...(x.values.some((v) => !v.value) ? [''] : [])] : x.values.map((v) => v.value);
  return [...new Set(list)].filter((v) => !f.skip?.includes(v));
}

const within = (f: RowFilter): SourceFilter => ({ column: f.column, op: 'in', value: f.values });
const files = (m: TableMapping): string[] => [m.source, ...(m.more ?? [])];

/**
 * 올린 파일에서만 센다. DB는 표 전체를 읽어야 해서 세지 않는다.
 * 매입매출장처럼 한 파일을 두 표로 나눠 읽으면 다른 쪽이 읽는 줄은 빠진 것이 아니다. 합계 줄과 글만 적힌 줄도 빼고 센다
 */
export async function unreadRows(source: SourceConnection, m: TableMapping, all: TableMapping[]): Promise<Unread[]> {
  if (!source.local || !m.filter?.length) return [];
  const isTotal = totalsIn(TABLE[m.target], m);
  const mapped = [...new Set(Object.values(m.columns).flatMap((x) => x.from ?? []))];
  const out: Unread[] = [];
  for (const f of m.filter) {
    const seen = new Map<string, number>();
    const none: Unread['none'] = [];
    for (const name of files(m)) {
      const theirs = all.filter((x) => x.target !== m.target && x.enabled && files(x).includes(name)).flatMap((x) => x.filter ?? []).filter((x) => x.column === f.column).map(within);
      const here = new Map<string, number>();
      let read = false;
      for await (const rows of source.read(name, { where: m.filter.filter((x) => x !== f).map(within), batch: 5000 })) for (const r of rows) {
        if (matches(r, within(f))) { read = true; continue; }
        if (theirs.some((x) => matches(r, x)) || isTotal((c) => r[c], r)) continue;
        const v = toText(r[f.column]) ?? '';
        if (!v && mapped.filter((c) => toText(r[c]) != null).length < 2) continue;
        here.set(v, (here.get(v) ?? 0) + 1);
      }
      for (const [v, n] of here) seen.set(v, (seen.get(v) ?? 0) + n);
      const said = [...here.keys()].filter(Boolean);
      if (!read && said.length && files(m).length > 1) none.push({ file: name, values: said });
    }
    out.push({ column: f.column, none, values: [...seen].sort((a, b) => b[1] - a[1]).map(([value, n]) => ({ value, n })) });
  }
  // 어느 파일에도 읽을 줄이 없으면 값을 잘못 고른 것이고, 그것은 따로 알린다
  return out.map((x) => (x.none.length === files(m).length ? { ...x, none: [] } : x));
}
