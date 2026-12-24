import { existsSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ConnectorConfig, SourceConnection } from '../../core/connect/types.ts';
import { friendly, sourceError } from './errors.ts';
import { sqlSource } from './sql.ts';
import type { ColumnRef, Dialect, TableRef } from './sql.ts';

/** 정해진 폴더 안의 파일만 연다. '..'이나 바로가기로 밖을 가리켜도 막는다 */
export async function openSqlite(c: ConnectorConfig, dir: string): Promise<SourceConnection> {
  const wanted = resolve(dir, String(c.file ?? ''));
  const lost = () => sourceError(`import 폴더에서 '${String(c.file ?? '')}' 파일을 찾지 못했습니다. 서버의 자료 폴더 안 import 폴더에 파일을 넣고 이름을 확인해 주세요.`);
  if (!existsSync(dir) || !existsSync(wanted)) throw lost();
  const [root, path] = [realpathSync(dir), realpathSync(wanted)];
  if (!path.startsWith(root + sep) || !statSync(path).isFile()) throw lost();
  const target = { label: 'SQLite' };
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    db.exec('PRAGMA query_only = 1; PRAGMA trusted_schema = 0; PRAGMA busy_timeout = 5000');
    db.prepare('SELECT count(*) FROM sqlite_schema').get();
  } catch (e) { throw /not a database|malformed/i.test(String(e)) ? sourceError('SQLite 파일이 아니거나 깨진 파일입니다.') : friendly(e, target); }

  const d: Dialect = {
    homeSchema: null,
    version: async () => `SQLite ${String((db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v)}`,
    tables: async () => (db.prepare("SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name").all() as { name: string; type: string }[])
      .map((r): TableRef => ({ schema: '', name: r.name, view: r.type === 'view' })),
    columns: async (t) => (db.prepare('SELECT name, type, "notnull" AS nn FROM pragma_table_info(?)').all(t.name) as { name: string; type: string; nn: number }[]).map((r): ColumnRef => ({ name: r.name, type: r.type, nullable: !r.nn })),
    quote: (id) => `"${id.replace(/"/g, '""')}"`,
    param: () => '?',
    limit: (sql, n) => `${sql} LIMIT ${Math.trunc(n)}`,
    async* stream(sql, params, batch) {
      const st = db.prepare(sql);
      st.setReadBigInts(true);
      let part: Record<string, unknown>[] = [];
      for (const row of st.iterate(...params)) {
        part.push(row as Record<string, unknown>);
        // 동기로 읽으므로 묶음마다 다른 요청이 끼어들 틈을 준다
        if (part.length >= batch) { yield part; part = []; await new Promise((r) => { setImmediate(r); }); }
      }
      if (part.length) yield part;
    },
    close: async () => { db.close(); },
  };
  return sqlSource(d, target);
}
