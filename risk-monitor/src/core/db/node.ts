// node:sqlite 어댑터(서버용)
import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { registerFunctions } from './functions.ts';
import { pickParams } from './types.ts';
import type { Db, Params, Row, SqlValue } from './types.ts';

export interface NodeDbOptions { readOnly?: boolean }

export function openNodeDb(path: string, opts: NodeDbOptions = {}): Db {
  const raw = new DatabaseSync(path, { readOnly: opts.readOnly ?? false, enableForeignKeyConstraints: false });
  if (!opts.readOnly && path !== ':memory:') raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  raw.exec('PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;');
  registerFunctions((name, fn) => raw.function(name, { deterministic: true, varargs: true }, fn as (...a: unknown[]) => SqlValue));

  const cache = new Map<string, StatementSync>();
  const prep = (sql: string): StatementSync => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      if (cache.size > 400) cache.clear();
      cache.set(sql, s);
    }
    return s;
  };
  // node:sqlite는 콜론 없는 이름도 받는다
  const bind = (sql: string, p?: Params) => pickParams(sql, p, '');
  let depth = 0;

  const db: Db = {
    all: <T = Row>(sql: string, p?: Params) => prep(sql).all(bind(sql, p)) as T[],
    get: <T = Row>(sql: string, p?: Params) => prep(sql).get(bind(sql, p)) as T | undefined,
    run: (sql, p) => ({ changes: Number(prep(sql).run(bind(sql, p)).changes) }),
    exec: (sql) => { raw.exec(sql); },
    insertMany(table, columns, rows, mode = 'insert') {
      if (!rows.length) return 0;
      const verb = mode === 'replace' ? 'INSERT OR REPLACE' : mode === 'ignore' ? 'INSERT OR IGNORE' : 'INSERT';
      const st = raw.prepare(`${verb} INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
      return db.tx(() => {
        let n = 0;
        for (const r of rows) n += Number(st.run(...(r as SqlValue[])).changes);
        return n;
      });
    },
    tx(fn) {
      const name = `sp${depth}`;
      raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
      depth += 1;
      try {
        const out = fn();
        depth -= 1;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
        return out;
      } catch (e) {
        depth -= 1;
        raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
        throw e;
      }
    },
    columns: (table) => (raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name),
    raw(sql, p, maxRows = 1000) {
      const st = raw.prepare(sql);
      const columns = st.columns().map((c) => c.name);
      st.setReturnArrays(true);
      const rows: SqlValue[][] = [];
      let truncated = false;
      for (const r of st.iterate(bind(sql, p)) as Iterable<unknown>) {
        if (rows.length >= maxRows) { truncated = true; break; }
        rows.push(r as SqlValue[]);
      }
      return { columns, rows, truncated };
    },
    bytes() {
      const f = join(tmpdir(), `rm-${randomUUID()}.db`);
      raw.prepare('VACUUM INTO ?').run(f);
      try { return new Uint8Array(readFileSync(f)); } finally { rmSync(f, { force: true }); }
    },
    close: () => { cache.clear(); raw.close(); },
  };
  return db;
}
