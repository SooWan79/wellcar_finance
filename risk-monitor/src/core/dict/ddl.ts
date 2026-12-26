// 데이터 사전에서 SQLite 스키마를 만든다. 스키마를 따로 손으로 적지 않는다.
import type { Db } from '../db/types.ts';
import { SOURCE_TABLES, TABLES } from './tables.ts';
import type { ColType, TableDef } from './tables.ts';

const AFFINITY: Record<ColType, string> = {
  text: 'TEXT', date: 'TEXT', datetime: 'TEXT', month: 'TEXT',
  int: 'INTEGER', flag: 'INTEGER', num: 'REAL', pct: 'REAL', krw: 'NUMERIC',
};

/**
 * 행마다 어느 데이터 연결이 넣었는지 적는 열. 연결 여러 개가 한 표를 함께 채울 때 자기 것만 바꾸려고 둔다.
 * 비어 있으면 주인이 없는 행이다. 사전에 없으므로 화면과 질문하기에는 나오지 않는다.
 */
export const OWNER_COLUMN = '_src';
const owned = new Set(SOURCE_TABLES.map((t) => t.name));

export function createTableSql(t: TableDef): string {
  const cols = t.columns.map((c) => `  ${c.name} ${AFFINITY[c.type]}${t.key.includes(c.name) ? ' NOT NULL' : ''}`);
  if (owned.has(t.name)) cols.push(`  ${OWNER_COLUMN} TEXT`);
  return `CREATE TABLE IF NOT EXISTS ${t.name} (\n${cols.join(',\n')},\n  PRIMARY KEY (${t.key.join(', ')})\n)`;
}

export function createIndexSql(t: TableDef): string[] {
  return (t.indexes ?? []).map((cols) => `CREATE INDEX IF NOT EXISTS ix_${t.name}_${cols.map((c) => c.replace(/_(code|id|at|date)$/, '')).join('_')} ON ${t.name} (${cols.join(', ')})`);
}

/** 표와 색인을 만든다. 이미 있는 표에 사전에만 있는 열이 생겼으면 붙인다(기존 자료는 그대로 둔다). */
export function createMartSchema(db: Db): void {
  db.tx(() => {
    for (const t of TABLES) {
      db.exec(createTableSql(t));
      const have = new Set(db.columns(t.name));
      for (const c of t.columns) if (!have.has(c.name)) db.exec(`ALTER TABLE ${t.name} ADD COLUMN ${c.name} ${AFFINITY[c.type]}`);
      if (owned.has(t.name) && !have.has(OWNER_COLUMN)) db.exec(`ALTER TABLE ${t.name} ADD COLUMN ${OWNER_COLUMN} TEXT`);
      for (const sql of createIndexSql(t)) db.exec(sql);
    }
    db.exec('CREATE TABLE IF NOT EXISTS mart_meta (key TEXT PRIMARY KEY, value TEXT)');
    for (const name of [...owned, 'entities']) for (const sql of versionSql(name)) db.exec(sql);
  });
}

/**
 * 원장 표에 쓸 때마다 mart_meta의 'rev:표'를 새 값으로 바꾼다. 알림과 의견만 썼을 때는 그대로라, 원장을 다시 읽어야 하는지 이것으로 안다(detect/ready.ts).
 * 세어 올리지 않고 우연한 값을 적는 까닭: 되돌린 쓰기 뒤에 다른 것을 써도 앞서 본 값과 같아지지 않는다.
 */
export const VERSION = 'rev:';
const versionSql = (table: string): string[] => [
  `INSERT OR IGNORE INTO mart_meta (key, value) VALUES ('${VERSION}${table}', hex(randomblob(8)))`,
  ...['INSERT', 'UPDATE', 'DELETE'].map((op) => `CREATE TRIGGER IF NOT EXISTS rev_${table}_${op.toLowerCase()} AFTER ${op} ON ${table} BEGIN UPDATE mart_meta SET value = hex(randomblob(8)) WHERE key = '${VERSION}${table}'; END`),
];
