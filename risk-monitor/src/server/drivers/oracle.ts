import type { ConnectorConfig, SourceConnection } from '../../core/connect/types.ts';
import { friendly, sourceError } from './errors.ts';
import type { Loader } from './errors.ts';
import { TLS, sqlSource, text } from './sql.ts';
import type { ColumnRef, Dialect, TableRef } from './sql.ts';

const DATE = /^(DATE|TIMESTAMP)/;

export async function openOracle(c: ConnectorConfig, secret: string | null, load: Loader): Promise<SourceConnection> {
  const oracledb = await load('oracledb');
  const target = { label: 'Oracle', host: text(c.host), port: Number(c.port ?? 1521), database: text(c.service), user: text(c.user), secret };
  // 접속 문자열에 다른 설정이 끼어들지 못하게 한다
  if (!/^[\w.:-]+$/.test(target.host ?? '') || !/^[\w.$#-]+$/.test(target.database ?? '')) throw sourceError('서버 주소와 서비스 이름에는 글자, 숫자, 점, 밑줄, 하이픈만 쓸 수 있습니다.');
  const tls = c.tls && c.tls !== TLS.off;
  let conn: any;
  try {
    conn = await oracledb.getConnection({
      user: target.user, password: secret ?? '', connectString: `${tls ? 'tcps' : 'tcp'}://${target.host}:${target.port}/${target.database}`,
      connectTimeout: 10, transportConnectTimeout: 10, ...(tls ? { sslServerDNMatch: true, ...(c.ca ? { walletContent: String(c.ca) } : {}) } : {}),
    });
    conn.callTimeout = 300_000;
  } catch (e) { throw friendly(e, target); }
  const owner = text(c.schema)?.toUpperCase() ?? target.user!.toUpperCase();
  // 숫자는 글자로 받아 자릿수를 지키고, CLOB과 BLOB은 바로 값으로 받는다
  const options = {
    outFormat: oracledb.OUT_FORMAT_OBJECT,
    fetchTypeHandler: (m: { dbType: unknown }) => {
      if (m.dbType === oracledb.DB_TYPE_NUMBER || m.dbType === oracledb.DB_TYPE_CLOB || m.dbType === oracledb.DB_TYPE_NCLOB) return { type: oracledb.STRING };
      return m.dbType === oracledb.DB_TYPE_BLOB ? { type: oracledb.BUFFER } : undefined;
    },
  };
  const rows = async <T>(sql: string, binds: Record<string, string> = {}): Promise<T[]> => (await conn.execute(sql, binds, options)).rows as T[];

  const d: Dialect = {
    homeSchema: owner,
    version: async () => `Oracle ${conn.oracleServerVersionString}`,
    tables: async () => (await rows<{ NAME: string; LABEL: string | null; N: string | null; KIND: string }>(
      `SELECT o.object_name AS name, c.comments AS label, t.num_rows AS n, o.object_type AS kind
       FROM all_objects o LEFT JOIN all_tab_comments c ON c.owner = o.owner AND c.table_name = o.object_name LEFT JOIN all_tables t ON t.owner = o.owner AND t.table_name = o.object_name
       WHERE o.owner = :owner AND o.object_type IN ('TABLE', 'VIEW') AND (t.nested IS NULL OR t.nested = 'NO') ORDER BY 1`, { owner }))
      .map((r): TableRef => ({ schema: owner, name: r.NAME, label: r.LABEL, rows: r.N == null ? null : Number(r.N), view: r.KIND === 'VIEW' })),
    columns: async (t) => (await rows<{ NAME: string; TYPE: string; LABEL: string | null; NULLABLE: string }>(
      `SELECT c.column_name AS name, c.data_type AS type, m.comments AS label, c.nullable AS nullable
       FROM all_tab_columns c LEFT JOIN all_col_comments m ON m.owner = c.owner AND m.table_name = c.table_name AND m.column_name = c.column_name
       WHERE c.owner = :owner AND c.table_name = :name ORDER BY c.column_id`, { owner: t.schema, name: t.name }))
      .map((r): ColumnRef => ({ name: r.NAME, type: r.TYPE, label: r.LABEL, nullable: r.NULLABLE === 'Y' })),
    quote(id) {
      // Oracle은 이름 안에 큰따옴표를 둘 수 없다
      if (/["\0]/.test(id)) throw sourceError(`이름에 큰따옴표가 있는 표나 열은 읽을 수 없습니다: ${id}`);
      return `"${id}"`;
    },
    param: (n, type) => (DATE.test(type) ? `TO_TIMESTAMP(:${n}, 'YYYY-MM-DD HH24:MI:SS')` : `:${n}`),
    select: (col, q) => (DATE.test(col.type) ? `TO_CHAR(${q}, 'YYYY-MM-DD HH24:MI:SS')` : q),
    limit: (sql, n) => `SELECT * FROM (${sql}) WHERE ROWNUM <= ${Math.trunc(n)}`,
    async* stream(sql, params, batch) {
      await conn.execute('SET TRANSACTION READ ONLY');
      let rs: any = null;
      try {
        rs = (await conn.execute(sql, params, { ...options, resultSet: true, fetchArraySize: Math.min(batch, 1000) })).resultSet;
        for (;;) {
          const part = await rs.getRows(batch) as Record<string, unknown>[];
          if (part.length) yield part;
          if (part.length < batch) break;
        }
      } finally { await rs?.close().catch(() => {}); await conn.rollback().catch(() => {}); }
    },
    close: () => conn.close(),
  };
  return sqlSource(d, target);
}
