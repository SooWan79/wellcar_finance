import { isIP } from 'node:net';
import type { ConnectorConfig, SourceConnection } from '../../core/connect/types.ts';
import { friendly, sourceError } from './errors.ts';
import type { Loader } from './errors.ts';
import { CONNECT_MS, sqlSource, text, tlsOptions } from './sql.ts';
import type { ColumnRef, Dialect, TableRef } from './sql.ts';

export async function openMysql(c: ConnectorConfig, secret: string | null, load: Loader): Promise<SourceConnection> {
  const mysql = await load('mysql2');
  const target = { label: 'MySQL', host: text(c.host), port: Number(c.port ?? 3306), database: text(c.database), user: text(c.user), secret };
  const ssl = tlsOptions(c.tls, c.ca);
  // mysql2는 IP로 접속하면 인증서의 이름을 견주지 못한다
  if (ssl?.rejectUnauthorized && isIP(target.host ?? '')) throw sourceError('MySQL에서 인증서를 확인하려면 서버 주소에 IP 대신 인증서에 적힌 이름을 써 주세요.');
  const conn = mysql.createConnection({
    host: target.host, port: target.port, database: target.database, user: target.user, password: secret ?? '', ssl: ssl && { ...ssl, verifyIdentity: ssl.rejectUnauthorized }, connectTimeout: CONNECT_MS,
    // 서버가 어떤 문자 집합으로 저장했든 UTF-8로 바꿔 받는다
    charset: 'utf8mb4', dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: false, multipleStatements: false,
  });
  conn.on('error', () => {});
  const query = <T>(sql: string, params: unknown[] = []): Promise<T[]> => new Promise((ok, no) => { conn.query(sql, params, (e: unknown, r: T[]) => (e ? no(e) : ok(r))); });
  try {
    await new Promise<void>((ok, no) => { conn.connect((e: unknown) => (e ? no(e) : ok())); });
    await query('SET SESSION TRANSACTION READ ONLY');
  } catch (e) { conn.destroy(); throw friendly(e, target); }
  let reading = false;

  const d: Dialect = {
    homeSchema: null,
    version: async () => { const v = (await query<{ v: string }>('SELECT version() AS v'))[0].v; return /mariadb/i.test(v) ? `MariaDB ${v.split('-')[0]}` : `MySQL ${v}`; },
    tables: async () => (await query<{ name: string; label: string; n: string | null; kind: string }>(
      "SELECT table_name AS name, table_comment AS label, table_rows AS n, table_type AS kind FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type IN ('BASE TABLE', 'VIEW') ORDER BY table_name"))
      .map((r): TableRef => ({ schema: '', name: r.name, label: r.kind === 'VIEW' ? null : r.label, rows: r.n == null ? null : Number(r.n), view: r.kind === 'VIEW' })),
    columns: async (t) => (await query<{ name: string; type: string; label: string; nullable: string }>(
      'SELECT column_name AS name, column_type AS type, column_comment AS label, is_nullable AS nullable FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position', [t.name]))
      .map((r): ColumnRef => ({ ...r, nullable: r.nullable === 'YES' })),
    quote: (id) => `\`${id.replace(/`/g, '``')}\``,
    param: () => '?',
    limit: (sql, n) => `${sql} LIMIT ${Math.trunc(n)}`,
    async* stream(sql, params, batch) {
      const s = conn.execute(sql, params).stream({ objectMode: true, highWaterMark: batch });
      let part: Record<string, unknown>[] = [];
      reading = true;
      try {
        for await (const row of s) {
          part.push(row as Record<string, unknown>);
          if (part.length >= batch) { yield part; part = []; }
        }
        reading = false;
      } finally {
        // 도중에 멈춰도 남은 행을 흘려보내야 다음 질의가 나간다
        if (reading) conn.resume();
      }
      if (part.length) yield part;
    },
    // 읽다가 멈췄으면 남은 행을 기다리지 않고 끊는다
    close: () => new Promise((ok) => { if (reading) { conn.destroy(); ok(); } else conn.end(() => ok()); }),
  };
  return sqlSource(d, target);
}
