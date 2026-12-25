// sql.js 어댑터(브라우저 데모용)
import type { Database, SqlJsStatic, Statement } from 'sql.js';
import { SQL_FUNCTIONS } from './functions.ts';
import { pickParams } from './types.ts';
import type { Db, Params, Row, SqlValue } from './types.ts';

export function openSqlJsDb(SQL: SqlJsStatic, data?: Uint8Array | null): Db {
  const raw: Database = new SQL.Database(data ?? undefined);
  const setup = () => {
    // sql.js는 함수 인자 개수를 fn.length로 정한다
    for (const [name, fn] of Object.entries(SQL_FUNCTIONS)) raw.create_function(name, fn.length === 2 ? (a: SqlValue, b: SqlValue) => fn(a, b) : (a: SqlValue) => fn(a));
    raw.run('PRAGMA temp_store = MEMORY');
  };
  setup();

  let cache = new Map<string, Statement>();
  const prep = (sql: string): Statement => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      if (cache.size > 300) clear();
      cache.set(sql, s);
    }
    return s;
  };
  const clear = () => { for (const s of cache.values()) s.free(); cache = new Map(); };
  const bind = (sql: string, p?: Params) => pickParams(sql, p, ':');
  let depth = 0;

  const db: Db = {
    all<T = Row>(sql: string, p?: Params) {
      const st = prep(sql);
      const out: T[] = [];
      try {
        st.bind(bind(sql, p));
        const cols = st.getColumnNames();
        while (st.step()) {
          const v = st.get();
          const o: Row = {};
          for (let i = 0; i < cols.length; i += 1) o[cols[i]] = v[i] as SqlValue;
          out.push(o as T);
        }
      } finally { st.reset(); }
      return out;
    },
    get: <T = Row>(sql: string, p?: Params) => {
      const st = prep(sql);
      try {
        st.bind(bind(sql, p));
        if (!st.step()) return undefined;
        const cols = st.getColumnNames();
        const v = st.get();
        const o: Row = {};
        for (let i = 0; i < cols.length; i += 1) o[cols[i]] = v[i] as SqlValue;
        return o as T;
      } finally { st.reset(); }
    },
    run(sql, p) {
      const st = prep(sql);
      try { st.bind(bind(sql, p)); st.step(); } finally { st.reset(); }
      return { changes: raw.getRowsModified() };
    },
    exec: (sql) => { raw.exec(sql); },
    insertMany(table, columns, rows, mode = 'insert') {
      if (!rows.length) return 0;
      const verb = mode === 'replace' ? 'INSERT OR REPLACE' : mode === 'ignore' ? 'INSERT OR IGNORE' : 'INSERT';
      const st = raw.prepare(`${verb} INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
      try {
        return db.tx(() => {
          let n = 0;
          for (const r of rows) { st.run(r as SqlValue[]); n += raw.getRowsModified(); }
          return n;
        });
      } finally { st.free(); }
    },
    tx(fn) {
      const at = depth;
      const name = `sp${at}`;
      raw.run(at === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
      depth = at + 1;
      try {
        const out = fn();
        raw.run(at === 0 ? 'COMMIT' : `RELEASE ${name}`);
        return out;
      } catch (e) {
        try { if (at === 0) raw.run('ROLLBACK'); else { raw.run(`ROLLBACK TO ${name}`); raw.run(`RELEASE ${name}`); } } catch { /* 이미 되돌려졌다. node.ts와 같다 */ }
        throw e;
      } finally { depth = at; }
    },
    columns: (table) => (raw.exec(`PRAGMA table_info(${table})`)[0]?.values ?? []).map((r) => String(r[1])),
    raw(sql, p, maxRows = 1000) {
      const st = raw.prepare(sql);
      try {
        st.bind(bind(sql, p));
        const columns = st.getColumnNames();
        const rows: SqlValue[][] = [];
        let truncated = false;
        while (st.step()) {
          if (rows.length >= maxRows) { truncated = true; break; }
          rows.push(st.get() as SqlValue[]);
        }
        return { columns, rows, truncated };
      } finally { st.free(); }
    },
    bytes() {
      // export()는 DB를 닫았다 다시 열어 준비된 문장과 함수가 사라진다. 다시 붙인다.
      clear();
      const b = raw.export();
      setup();
      return b;
    },
    close: () => { clear(); raw.close(); },
  };
  return db;
}
