// 이미 메모리에 있는 표를 원천처럼 읽는다. 올린 파일과 데모 원천이 함께 쓴다.
import { badRequest } from '../context.ts';
import { compareMarks, markOf, toText } from './parse.ts';
import type { SourceColumn, SourceConnection, SourceFilter, SourceRow, SourceTable, SourceValue } from './types.ts';

export interface MemoryTable extends Omit<SourceTable, 'rows'> { columns: SourceColumn[]; rows: SourceRow[] }

/** 숫자와 날짜는 그 크기로 견준다. 앞뒤를 알 수 없는 날짜는 빠뜨리지 않고 읽어 수집이 까닭을 알리게 한다 */
export function matches(row: SourceRow, f: SourceFilter): boolean {
  const v: SourceValue | undefined = row[f.column];
  if (f.op === 'in') { const s = toText(v) ?? ''; return f.value.some((x) => String(x).trim() === s); }
  const mark = markOf(v);
  if (mark === undefined) return true;
  if (mark === null) return false;
  const c = compareMarks(mark, f.value);
  return f.op === '>' ? c > 0 : c >= 0;
}

/** 열마다 서로 다른 값 몇 개를 보여 준다. 자동 매핑이 값의 모양을 볼 때도 쓴다 */
export function sampleOf(rows: SourceRow[], column: string, max = 5): string[] {
  const out = new Set<string>();
  for (const r of rows.slice(0, 200)) {
    const s = toText(r[column]);
    if (s != null) out.add(s.slice(0, 60));
    if (out.size >= max) break;
  }
  return [...out];
}

/** 화면이 멈추지 않게 숨을 돌린다 */
const breathe = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

export function memorySource(o: { version: string; tables: () => Promise<MemoryTable[]> }): SourceConnection {
  const find = async (name: string): Promise<MemoryTable> => {
    const t = (await o.tables()).find((x) => x.name === name);
    if (!t) throw badRequest(`원천에 '${name}' 표가 없습니다. 표 이름을 확인해 주세요.`);
    return t;
  };
  const known = (t: MemoryTable, names: string[]): void => {
    for (const n of names) if (!t.columns.some((c) => c.name === n)) throw badRequest(`원천의 '${t.name}' 표에 '${n}' 열이 없습니다.`);
  };
  return {
    local: true,
    ping: async () => ({ version: o.version }),
    tables: async () => (await o.tables()).map((t) => ({ name: t.name, label: t.label, rows: t.rows.length, kind: t.kind, ...(t.title ? { title: t.title } : {}) })),
    columns: async (name) => { const t = await find(name); return t.columns.map((c) => ({ ...c, sample: sampleOf(t.rows, c.name) })); },
    async count(name, where) {
      const t = await find(name);
      return where?.length ? t.rows.filter((r) => where.every((f) => matches(r, f))).length : t.rows.length;
    },
    async* read(name, opts) {
      const t = await find(name);
      known(t, [...(opts.columns ?? []), ...(opts.where ?? []).map((f) => f.column)]);
      let left = opts.limit ?? Infinity;
      let batch: SourceRow[] = [];
      for (const r of t.rows) {
        if (left <= 0) break;
        if (opts.where && !opts.where.every((f) => matches(r, f))) continue;
        batch.push(r);
        left -= 1;
        if (batch.length >= opts.batch) { yield batch; batch = []; await breathe(); }
      }
      if (batch.length) yield batch;
    },
    close: async () => {},
  };
}
