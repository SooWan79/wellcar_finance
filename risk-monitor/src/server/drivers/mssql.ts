import type { ConnectorConfig, SourceConnection } from '../../core/connect/types.ts';
import { friendly } from './errors.ts';
import type { Loader } from './errors.ts';
import { CONNECT_MS, TLS, sqlSource, text } from './sql.ts';
import type { ColumnRef, Dialect, TableRef } from './sql.ts';

const DATE = /^(date|datetime|datetime2|smalldatetime|datetimeoffset)\b/i;

export async function openMssql(c: ConnectorConfig, secret: string | null, load: Loader): Promise<SourceConnection> {
  const mssql = await load('mssql');
  const [server, instanceName] = String(c.host ?? '').split('\\');
  const target = { label: 'SQL Server', host: server, port: instanceName ? undefined : Number(c.port ?? 1433), database: text(c.database), user: text(c.user), secret };
  const pool = new mssql.ConnectionPool({
    server, port: target.port, database: target.database, user: target.user, password: secret ?? '', connectionTimeout: CONNECT_MS, requestTimeout: 300_000, pool: { min: 0, max: 1 },
    options: {
      encrypt: c.tls !== TLS.off, trustServerCertificate: c.tls === TLS.loose, readOnlyIntent: true, appName: 'risk-monitor', ...(instanceName ? { instanceName } : {}),
      ...(c.ca ? { cryptoCredentialsDetails: { ca: String(c.ca) } } : {}),
    },
  });
  pool.on('error', () => {});
  try { await pool.connect(); } catch (e) { await Promise.resolve(pool.close()).catch(() => {}); throw friendly(e, target); }
  const request = (params: (string | number)[] = []) => { const r = pool.request(); params.forEach((v, i) => r.input(`p${i + 1}`, v)); return r; };
  const rows = async <T>(sql: string, params: (string | number)[] = []): Promise<T[]> => (await request(params).query(sql)).recordset as T[];
  const schema = text(c.schema);

  const d: Dialect = {
    homeSchema: schema ?? 'dbo',
    version: async () => (await rows<{ v: string }>("SELECT 'SQL Server ' + CAST(SERVERPROPERTY('ProductVersion') AS varchar(50)) AS v"))[0].v,
    tables: async () => (await rows<{ schema_: string; name: string; label: string | null; n: string | null; kind: string }>(
      `SELECT s.name AS schema_, o.name AS name, CAST(e.value AS nvarchar(200)) AS label, o.type AS kind,
         (SELECT CONVERT(varchar(20), SUM(p.rows)) FROM sys.partitions p WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)) AS n
       FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id LEFT JOIN sys.extended_properties e ON e.major_id = o.object_id AND e.minor_id = 0 AND e.class = 1 AND e.name = 'MS_Description'
       WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0${schema ? ' AND s.name = @p1' : ''} ORDER BY 1, 2`, schema ? [schema] : []))
      .map((r): TableRef => ({ schema: r.schema_, name: r.name, label: r.label, rows: r.n == null ? null : Number(r.n), view: r.kind.trim() === 'V' })),
    columns: async (t) => (await rows<{ name: string; type: string; label: string | null; nullable: boolean }>(
      `SELECT c.name AS name, t.name AS type, CAST(e.value AS nvarchar(200)) AS label, c.is_nullable AS nullable
       FROM sys.columns c JOIN sys.objects o ON o.object_id = c.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id JOIN sys.types t ON t.user_type_id = c.system_type_id
       LEFT JOIN sys.extended_properties e ON e.major_id = c.object_id AND e.minor_id = c.column_id AND e.class = 1 AND e.name = 'MS_Description'
       WHERE s.name = @p1 AND o.name = @p2 ORDER BY c.column_id`, [t.schema, t.name])) as ColumnRef[],
    quote: (id) => `[${id.replace(/]/g, ']]')}]`,
    // 글자로 받은 날짜는 서버의 언어 설정에 따라 다르게 읽히므로 형식을 정해 준다
    param: (n, type) => (DATE.test(type) ? `CONVERT(datetime2, @p${n}, 121)` : `@p${n}`),
    select(col, q) {
      if (DATE.test(col.type)) return `CONVERT(varchar(19), ${q}, 120)`;
      if (/^time$/i.test(col.type)) return `CONVERT(varchar(8), ${q}, 108)`;
      if (/^(decimal|numeric|bigint)$/i.test(col.type)) return `CONVERT(varchar(50), ${q})`;
      return /^(money|smallmoney)$/i.test(col.type) ? `CONVERT(varchar(50), ${q}, 2)` : q;
    },
    limit: (sql, n) => sql.replace(/^SELECT /, `SELECT TOP (${Math.trunc(n)}) `),
    async* stream(sql, params, batch) {
      const r = request(params);
      const s = r.toReadableStream({ highWaterMark: batch });
      r.query(sql);
      let part: Record<string, unknown>[] = [];
      let done = false;
      try {
        for await (const row of s) {
          part.push(row as Record<string, unknown>);
          if (part.length >= batch) { yield part; part = []; }
        }
        done = true;
      } finally { if (!done) r.cancel(); }
      if (part.length) yield part;
    },
    close: async () => { await pool.close(); },
  };
  return sqlSource(d, target);
}
