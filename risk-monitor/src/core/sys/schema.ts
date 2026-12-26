// 시스템 DB(system.db): 사용자, 설정, 연결 정보, 대화, 문서, 감사 기록. 사용자가 쓴 SQL은 이 DB에 닿지 않는다.
import type { Db } from '../db/types.ts';

const DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, title TEXT, role TEXT NOT NULL, scope TEXT NOT NULL,
  pass_hash TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT, last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT, expires_at TEXT, ip TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, user_id TEXT, user_name TEXT, action TEXT, target TEXT, detail TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log (at);

CREATE TABLE IF NOT EXISTS indicator_config (
  indicator_id TEXT NOT NULL, entity_code TEXT NOT NULL, enabled INTEGER, params TEXT, thresholds TEXT, severity INTEGER, updated_by TEXT, updated_at TEXT,
  PRIMARY KEY (indicator_id, entity_code)
);
CREATE TABLE IF NOT EXISTS custom_indicators (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, process TEXT NOT NULL, logic TEXT, why TEXT, sql TEXT NOT NULL, severity INTEGER NOT NULL DEFAULT 2,
  entities TEXT NOT NULL, question TEXT, created_by TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS detector_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT, detector_id TEXT NOT NULL, entity_code TEXT NOT NULL, pattern TEXT NOT NULL, verdict TEXT NOT NULL,
  alert_id TEXT, at TEXT, user_id TEXT
);
CREATE INDEX IF NOT EXISTS ix_feedback ON detector_feedback (detector_id, entity_code, pattern);
CREATE TABLE IF NOT EXISTS detect_runs (
  id TEXT PRIMARY KEY, started_at TEXT, finished_at TEXT, trigger TEXT, scope TEXT, status TEXT, stats TEXT, error TEXT
);

CREATE TABLE IF NOT EXISTS pool_items (
  entity_code TEXT NOT NULL, risk_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT '적용', likelihood INTEGER, impact INTEGER,
  owner_id TEXT, note TEXT, source TEXT, reason TEXT, added_by TEXT, added_at TEXT, updated_at TEXT,
  PRIMARY KEY (entity_code, risk_id)
);
CREATE TABLE IF NOT EXISTS custom_risks (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_by TEXT, created_at TEXT);

CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY, entity_code TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, config TEXT NOT NULL, secret TEXT,
  schedule TEXT, status TEXT NOT NULL DEFAULT '미확인', message TEXT, last_test_at TEXT, last_sync_at TEXT, created_by TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS connector_mappings (
  connector_id TEXT NOT NULL, target TEXT NOT NULL, mapping TEXT NOT NULL, watermark TEXT, updated_at TEXT, PRIMARY KEY (connector_id, target)
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY, connector_id TEXT NOT NULL, started_at TEXT, finished_at TEXT, status TEXT, tables TEXT, checks TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS ix_sync_runs ON sync_runs (connector_id, started_at);
CREATE TABLE IF NOT EXISTS upload_files (id TEXT PRIMARY KEY, connector_id TEXT, name TEXT, data BLOB, uploaded_at TEXT);

CREATE TABLE IF NOT EXISTS ask_threads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS ask_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, seq INTEGER, question TEXT, payload TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS ix_ask_messages ON ask_messages (thread_id, seq);
CREATE TABLE IF NOT EXISTS agent_reports (id TEXT PRIMARY KEY, user_id TEXT, title TEXT, goal TEXT, scope TEXT, payload TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, name TEXT, owner_id TEXT, shared INTEGER DEFAULT 0, widgets TEXT, created_at TEXT, updated_at TEXT);

CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY, name TEXT, mime TEXT, kind TEXT, entity_code TEXT, status TEXT, engine TEXT, payload TEXT,
  ref_type TEXT, ref_id TEXT, alert_id TEXT, uploaded_by TEXT, uploaded_at TEXT, updated_at TEXT
);
-- 원본과 읽은 글은 따로 둔다. 문서 목록을 읽을 때 수십 MB의 파일을 지나가지 않게 하기 위해서다
CREATE TABLE IF NOT EXISTS doc_files (doc_id TEXT PRIMARY KEY, hash TEXT, raw_text TEXT, data BLOB);
CREATE INDEX IF NOT EXISTS ix_doc_files_hash ON doc_files (hash);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at TEXT, kind TEXT, title TEXT, body TEXT, link TEXT, read_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_notifications ON notifications (user_id, read_at);
`;

/** 이미 쓰는 DB에 나중에 더한 열. [표, 열, 정의] */
const ADDED_COLUMNS: [string, string, string][] = [
  // 새것만 더하는 표에서 원천의 건수를 세어 둔 것(connect/sync.ts의 Tally)
  ['connector_mappings', 'tally', 'TEXT'],
  // 쓰지 않기로 정한 시트의 이름들. 같은 자료로 보여도 다시 묻지 않는다
  ['connectors', 'unused', 'TEXT'],
  // 맞춘 표에서 뺀 표들. 다음 수집 때 이 연결이 넣은 행을 지운다
  ['connectors', 'gone', 'TEXT'],
];

export function createSystemSchema(db: Db): void {
  db.exec(DDL);
  for (const [table, col, def] of ADDED_COLUMNS) if (!db.columns(table).includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const r = db.get<{ value: string }>('SELECT value FROM settings WHERE key = :key', { key });
  if (!r) return fallback;
  try { return JSON.parse(r.value) as T; } catch { return fallback; }
}
export function setSetting(db: Db, key: string, value: unknown): void {
  db.run('INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value', { key, value: JSON.stringify(value) });
}
