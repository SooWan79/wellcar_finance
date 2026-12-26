// 천 단위를 점으로 나눈 숫자(203.237.000)를 읽는다. 베트남, 인도네시아, 독일 같은 나라의 자료에 흔하다.
// 줄마다 따로 읽으면 500.000이 500이 되어, 백만이 안 되는 거래만 금액이 천분의 일로 줄어든다. 열마다 하나로 정한다.
import { TABLE } from '../dict/tables.ts';
import type { ColumnDef } from '../dict/tables.ts';
import { unitOf } from './fx.ts';
import { lineColumn } from './lines.ts';
import { undot } from './parse.ts';
import { locate } from './reader.ts';
import type { ColumnMapping, SourceColumn, SourceConnection, TableMapping } from './types.ts';

/** 천 단위를 점으로 나누는 나라 */
const DOTTED = new Set(['VN', 'ID', 'DE', 'AT', 'ES', 'IT', 'NL', 'BE', 'PT', 'GR', 'DK', 'RO', 'TR', 'BR', 'AR', 'CL', 'CO']);

/** 어떻게 읽었는지. sure는 값만 봐도 분명한 것이고, 아니면 어림한 것이다 */
export interface Dotted { label: string; grouped: boolean; sure: boolean }

/** 숫자로 읽는 열인지. 출금 열과 입금 열로 가르는 구분도 금액을 읽는다 */
export const readsNumber = (c: ColumnDef, x: ColumnMapping): boolean => ['krw', 'num', 'int', 'pct'].includes(c.type) || ['side', 'either', 'fx_either'].includes(x.transform ?? '');
const isAmount = (c: ColumnDef): boolean => c.type === 'krw' || /(^|_)amount$/.test(c.name);
/**
 * 500.000처럼 어느 쪽인지 모르는 값만 있을 때의 어림. 비율은 소수점이다. 금액을 소수 세 자리까지 적는 일은 드물어 천 단위로 본다.
 * 백만원 단위로 적은 금액은 12.500처럼 적기도 하므로 나라를 따른다
 */
const guess = (c: ColumnDef, from: SourceColumn, country: string): boolean => c.type !== 'pct' && (DOTTED.has(country) || (isAmount(c) && !unitOf(from)));

/** 점을 천 단위로 읽을 열이 있으면, 그 열의 값을 점 없는 숫자로 바꿔 주는 원천을 돌려준다. 맞추기, 미리 보기, 수집이 함께 쓴다 */
export async function plainNumbers(source: SourceConnection, m: TableMapping, country: string): Promise<{ source: SourceConnection; dots: Dotted[] }> {
  if (!source.local) return { source, dots: [] };
  const t = TABLE[m.target];
  // 읽을 열마다 무엇으로 쓰는지. 여러 열에 쓰면 금액이 먼저다
  const uses = new Map<string, { c: ColumnDef; said?: ColumnMapping['dots'] }>();
  const use = (name: string, c: ColumnDef, said?: ColumnMapping['dots']): void => { const was = uses.get(name); uses.set(name, { c: was && (isAmount(was.c) || !isAmount(c)) ? was.c : c, said: was?.said ?? said }); };
  for (const c of t.columns) {
    const x = m.columns[c.name];
    if (x?.from && readsNumber(c, x)) for (const f of x.from) use((m.pair && lineColumn(f)) || f, c, x.dots);
    if (x && m.pair && c.name === 'amount_krw') for (const f of [m.pair.debit, m.pair.credit]) use(f, c, x.dots);
  }

  const dots: Dotted[] = [];
  const plain = new Map<string, Set<string>>();
  for (const [name, x] of uses) {
    const [at, column] = locate(m, name);
    const from = at ? m.lookups![at - 1] : m;
    const files = [from.source, ...(from.more ?? [])];
    // 백만이 안 되는 거래만 있는 달의 파일은 다른 달의 파일을 보고 안다
    const seen = (await Promise.all(files.map((f) => source.columns(f)))).flatMap((list) => list.find((c) => c.name === column && c.dots) ?? []);
    if (!seen.length) continue;
    const sure = seen.some((s) => s.dots === 'sure');
    const grouped = x.said ? x.said === 'group' : sure || guess(x.c, seen[0], country);
    if (!dots.some((d) => d.label === x.c.label)) dots.push({ label: x.c.label, grouped, sure: sure || !!x.said });
    if (grouped) for (const f of files) plain.set(f, (plain.get(f) ?? new Set()).add(column));
  }
  return { source: plain.size ? undotted(source, (name) => [...plain.get(name) ?? []]) : source, dots };
}

/** 어디에 이을지 정하기 전에 읽을 때. 점으로 천 단위를 나눈 것으로 보이는 열은 모두 바꾼다. 합계가 맞는지 보는 데만 쓴다 */
export async function plainSource(source: SourceConnection, country: string): Promise<SourceConnection> {
  if (!source.local) return source;
  const list = new Map<string, string[]>();
  for (const t of await source.tables()) {
    const names = (await source.columns(t.name)).filter((c) => c.dots === 'sure' || (c.dots && DOTTED.has(country))).map((c) => c.name);
    if (names.length) list.set(t.name, names);
  }
  return list.size ? undotted(source, (name) => list.get(name) ?? []) : source;
}

const undotted = (source: SourceConnection, columns: (name: string) => string[]): SourceConnection => ({
  ...source,
  async* read(name, opts) {
    const list = columns(name);
    for await (const rows of source.read(name, opts)) yield list.length ? rows.map((r) => ({ ...r, ...Object.fromEntries(list.filter((c) => c in r).map((c) => [c, undot(r[c])])) })) : rows;
  },
});
