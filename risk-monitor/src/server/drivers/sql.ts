// 관계형 DB 드라이버의 공통 부분. 종류마다 다른 것(목록 조회, 따옴표, 매개변수, 스트림)만 Dialect로 받는다.
import type { ReadOptions, SourceColumn, SourceConnection, SourceFilter, SourceRow, SourceTable, SourceValue } from '../../core/connect/types.ts';
import { toText } from '../../core/connect/parse.ts';
import { friendly, sourceError } from './errors.ts';
import type { Target } from './errors.ts';

export interface TableRef { schema: string; name: string; label?: string | null; rows?: number | null; view: boolean }
export interface ColumnRef { name: string; type: string; label?: string | null; nullable: boolean }

export interface Dialect {
  version(): Promise<string>;
  /** 이름을 스키마 없이 보여 줄 기본 스키마 */
  homeSchema: string | null;
  tables(): Promise<TableRef[]>;
  columns(t: TableRef): Promise<ColumnRef[]>;
  quote(id: string): string;
  /** 조건의 매개변수 자리. 열 형식에 맞게 바꾸는 식을 붙일 수 있다. n은 1부터 */
  param(n: number, type: string): string;
  /** 읽는 식. 날짜를 글자로, 큰 숫자를 자릿수 그대로 받는다 */
  select?(c: ColumnRef, quoted: string): string;
  limit(sql: string, n: number): string;
  /** 읽기만 하는 상태로 행을 묶음씩 준다 */
  stream(sql: string, params: (string | number)[], batch: number): AsyncIterable<Record<string, unknown>[]>;
  close(): Promise<void>;
}

const META_MS = 60_000;
const BATCH_MS = 300_000;
/** 미리 보기 표본에서 읽지 않는 큰 열 */
const LARGE = /blob|bytea|binary|^image$|raw|clob|xml|^json|longtext|mediumtext|^ntext$/i;

async function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(sourceError('원천이 오래 답하지 않아 멈췄습니다. DB에 부하가 큰지 확인하고 한가한 시간에 다시 해 주세요.')), ms); })]);
  } finally { clearTimeout(timer); }
}

export function sqlSource(d: Dialect, target: Target): SourceConnection {
  const guard = async <T>(p: Promise<T>, ms = META_MS): Promise<T> => { try { return await within(p, ms); } catch (e) { throw friendly(e, target); } };
  let list: Map<string, TableRef> | null = null;
  const columnCache = new Map<string, ColumnRef[]>();

  const catalog = async (): Promise<Map<string, TableRef>> => {
    list ??= new Map((await guard(d.tables())).map((t) => [t.schema === d.homeSchema || !t.schema ? t.name : `${t.schema}.${t.name}`, t]));
    return list;
  };
  // 이름은 원천 목록에 있는 것만 쓴다. 요청에 실려 온 글자를 그대로 SQL에 넣지 않는다
  const find = async (name: string): Promise<TableRef> => {
    const t = (await catalog()).get(name);
    if (!t) throw sourceError(`원천에 '${name}' 표가 없거나 읽을 권한이 없습니다. 표 이름과 이 사용자의 조회 권한을 확인해 주세요.`);
    return t;
  };
  const columnsOf = async (name: string): Promise<ColumnRef[]> => {
    let c = columnCache.get(name);
    if (!c) { c = await guard(d.columns(await find(name))); columnCache.set(name, c); }
    return c;
  };
  const from = (t: TableRef): string => (t.schema ? `${d.quote(t.schema)}.${d.quote(t.name)}` : d.quote(t.name));
  const pick = (all: ColumnRef[], table: string, name: string): ColumnRef => {
    const c = all.find((x) => x.name === name);
    if (!c) throw sourceError(`원천의 '${table}' 표에 '${name}' 열이 없습니다. 맞춘 표에서 열을 다시 골라 주세요.`);
    return c;
  };
  const where = (all: ColumnRef[], table: string, list_: SourceFilter[] | null | undefined): { sql: string; params: (string | number)[] } => {
    const params: (string | number)[] = [];
    const parts = (list_ ?? []).map((f) => {
      const c = pick(all, table, f.column);
      const q = d.quote(c.name);
      const bind = (v: string | number): string => { params.push(v); return d.param(params.length, c.type); };
      if (f.op !== 'in') return `${q} ${f.op} ${bind(f.value)}`;
      // 빈 값을 NULL이나 빈칸 하나로 저장하는 DB가 있다
      const blank = f.value.includes('');
      const values = [...new Set(blank ? [...f.value, ' '] : f.value)];
      const hit = values.length ? `${q} IN (${values.map(bind).join(', ')})` : '1 = 0';
      return blank ? `(${hit} OR ${q} IS NULL)` : hit;
    });
    return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
  };

  async function* read(name: string, o: ReadOptions): AsyncGenerator<SourceRow[]> {
    const t = await find(name);
    const all = await columnsOf(name);
    const cols = o.columns?.length ? o.columns.map((c) => pick(all, name, c)) : all;
    const w = where(all, name, o.where);
    // 별명을 번호로 붙여 두면 열 이름이 겹치거나 대소문자가 달라져도 헷갈리지 않는다
    const list_ = cols.map((c, i) => `${d.select?.(c, d.quote(c.name)) ?? d.quote(c.name)} AS ${d.quote(`c${i}`)}`).join(', ') || `1 AS ${d.quote('c0')}`;
    let sql = `SELECT ${list_} FROM ${from(t)}${w.sql}`;
    if (o.limit) sql = d.limit(sql, o.limit);
    const it = d.stream(sql, w.params, o.batch)[Symbol.asyncIterator]();
    try {
      for (;;) {
        const r = await guard(it.next(), BATCH_MS);
        if (r.done) return;
        yield r.value.map((row) => Object.fromEntries(cols.map((c, i) => [c.name, plain(row[`c${i}`])])));
      }
    } finally { await it.return?.().then(undefined, () => {}); }
  }

  return {
    textOrder: true,
    ping: async () => ({ version: await guard(d.version()) }),
    tables: async () => [...await catalog()].map(([name, t]): SourceTable => ({ name, label: t.label || undefined, rows: t.rows != null && t.rows >= 0 ? Number(t.rows) : null, kind: t.view ? 'view' : 'table' })),
    async columns(name) {
      const all = await columnsOf(name);
      const small = all.filter((c) => !LARGE.test(c.type)).map((c) => c.name);
      const sample: SourceRow[] = [];
      if (small.length) for await (const rows of read(name, { columns: small, batch: 20, limit: 20 })) sample.push(...rows);
      return all.map((c): SourceColumn => ({ name: c.name, type: c.type, label: c.label || undefined, nullable: c.nullable, sample: [...new Set(sample.map((r) => toText(r[c.name])).filter((v) => v != null))].slice(0, 5).map((v) => v.slice(0, 60)) }));
    },
    async count(name, filters) {
      const t = await find(name);
      const w = where(filters?.length ? await columnsOf(name) : [], name, filters);
      const it = d.stream(`SELECT count(*) AS ${d.quote('c0')} FROM ${from(t)}${w.sql}`, w.params, 1)[Symbol.asyncIterator]();
      try { const r = await guard(it.next(), BATCH_MS); return r.done ? 0 : Number(r.value[0].c0); } finally { await it.return?.().then(undefined, () => {}); }
    },
    read,
    close: async () => { await within(d.close(), 5000).catch(() => {}); },
  };
}

/** 드라이버가 돌려준 값을 약속한 형식으로 맞춘다 */
function plain(v: unknown): SourceValue {
  if (v == null) return null;
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v instanceof Date || v instanceof Uint8Array) return v;
  return JSON.stringify(v);
}

export const TLS = { off: '끔', on: '켬', loose: '켬(인증서 확인 안 함)' } as const;
/** pg와 mysql2가 함께 쓰는 TLS 설정 */
export function tlsOptions(tls: unknown, ca: unknown): { rejectUnauthorized: boolean; ca?: string } | undefined {
  if (!tls || tls === TLS.off) return undefined;
  return { rejectUnauthorized: tls !== TLS.loose, ...(ca ? { ca: String(ca) } : {}) };
}
export const CONNECT_MS = 10_000;
export const text = (v: unknown): string | undefined => (v == null || v === '' ? undefined : String(v));
