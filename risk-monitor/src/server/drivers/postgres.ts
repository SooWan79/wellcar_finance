import type { ConnectorConfig, SourceConnection } from '../../core/connect/types.ts';
import { friendly } from './errors.ts';
import type { Loader } from './errors.ts';
import { CONNECT_MS, sqlSource, text, tlsOptions } from './sql.ts';
import type { ColumnRef, Dialect, TableRef } from './sql.ts';

export async function openPostgres(c: ConnectorConfig, secret: string | null, load: Loader): Promise<SourceConnection> {
  const pg = await load('pg');
  const target = { label: 'PostgreSQL', host: text(c.host), port: Number(c.port ?? 5432), database: text(c.database), user: text(c.user), secret };
  const client = new pg.Client({
    host: target.host, port: target.port, database: target.database, user: target.user, password: secret ?? '', ssl: tlsOptions(c.tls, c.ca) ?? false,
    connectionTimeoutMillis: CONNECT_MS, application_name: 'risk-monitor',
    // 모든 값을 글자로 받는다. 날짜를 서버 시간대로 옮기거나 큰 숫자의 끝자리를 잃지 않게
    types: { getTypeParser: (oid: number) => (v: unknown) => (oid === 17 && typeof v === 'string' ? Buffer.from(v.replace(/^\\x/, ''), 'hex') : oid === 16 ? v === 't' : v) },
  });
  // 접속이 뒤늦게 끊겨도 서버가 죽지 않게 한다. 끊긴 사실은 다음 읽기에서 알린다
  client.on('error', () => {});
  try {
    await client.connect();
    // 이 세션에서는 원천이 쓰기를 거절한다
    await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
    await client.query("SET datestyle = 'ISO, YMD'");
  } catch (e) { await client.end().catch(() => {}); throw friendly(e, target); }
  const schema = text(c.schema);
  const rows = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => (await client.query(sql, params)).rows as T[];

  const d: Dialect = {
    homeSchema: schema ?? 'public',
    version: async () => (await rows<{ v: string }>("SELECT 'PostgreSQL ' || current_setting('server_version') AS v"))[0].v,
    tables: async () => (await rows<{ schema: string; name: string; label: string | null; rows: string; kind: string }>(
      `SELECT n.nspname AS schema, c.relname AS name, obj_description(c.oid, 'pg_class') AS label, c.reltuples::bigint AS rows, c.relkind AS kind
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema' AND ($1::text IS NULL OR n.nspname = $1)
         AND has_schema_privilege(n.oid, 'USAGE') AND has_any_column_privilege(c.oid, 'SELECT') ORDER BY 1, 2`, [schema ?? null]))
      // 통계를 낸 적이 없는 표는 -1로 나온다
      .map((r): TableRef => ({ schema: r.schema, name: r.name, label: r.label, rows: 'vm'.includes(r.kind) || Number(r.rows) < 0 ? null : Number(r.rows), view: 'vm'.includes(r.kind) })),
    columns: async (t) => (await rows<{ name: string; type: string; label: string | null; nullable: boolean }>(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, col_description(a.attrelid, a.attnum) AS label, NOT a.attnotnull AS nullable
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege(c.oid, a.attnum, 'SELECT') ORDER BY a.attnum`, [t.schema, t.name])) as ColumnRef[],
    quote: (id) => `"${id.replace(/"/g, '""')}"`,
    param: (n) => `$${n}`,
    limit: (sql, n) => `${sql} LIMIT ${Math.trunc(n)}`,
    async* stream(sql, params, batch) {
      await client.query('BEGIN TRANSACTION READ ONLY');
      try {
        await client.query(`DECLARE rm_cursor NO SCROLL CURSOR FOR ${sql}`, params);
        for (;;) {
          const part = await rows<Record<string, unknown>>(`FETCH ${Math.trunc(batch)} FROM rm_cursor`);
          if (part.length) yield part;
          if (part.length < batch) break;
        }
      } finally { await client.query('ROLLBACK').catch(() => {}); }
    },
    close: () => client.end(),
  };
  return sqlSource(d, target);
}
