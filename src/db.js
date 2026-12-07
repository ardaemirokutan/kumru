import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, provider TEXT NOT NULL,
  imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL, imap_security TEXT NOT NULL,
  smtp_host TEXT NOT NULL, smtp_port INTEGER NOT NULL, smtp_security TEXT NOT NULL,
  username TEXT NOT NULL, secret_enc TEXT NOT NULL, signature TEXT NOT NULL DEFAULT '',
  is_gmail INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, role TEXT, synced INTEGER NOT NULL DEFAULT 1,
  uidvalidity TEXT, oldest_uid INTEGER, UNIQUE(account_id, path)
);
CREATE TABLE IF NOT EXISTS threads (id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL, gm_thrid TEXT);
CREATE INDEX IF NOT EXISTS threads_gm ON threads(account_id, gm_thrid);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE, uid INTEGER,
  thread_id INTEGER NOT NULL, msgid TEXT, in_reply_to TEXT,
  subject TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', from_email TEXT NOT NULL DEFAULT '',
  to_json TEXT NOT NULL DEFAULT '[]', cc_json TEXT NOT NULL DEFAULT '[]', reply_to_json TEXT NOT NULL DEFAULT '[]',
  date INTEGER NOT NULL, snippet TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', html TEXT,
  seen INTEGER NOT NULL DEFAULT 0, flagged INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0,
  has_attachments INTEGER NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'other', category_source TEXT NOT NULL DEFAULT 'rule', needs_reply INTEGER NOT NULL DEFAULT 0,
  list_unsubscribe TEXT, list_unsubscribe_post INTEGER NOT NULL DEFAULT 0,
  remote_images INTEGER NOT NULL DEFAULT 0, trackers INTEGER NOT NULL DEFAULT 0,
  snoozed_until INTEGER, woke_at INTEGER, screen TEXT, auth_results TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS messages_folder_uid ON messages(folder_id, uid);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id);
CREATE INDEX IF NOT EXISTS messages_msgid ON messages(account_id, msgid);
CREATE INDEX IF NOT EXISTS messages_date ON messages(date);
CREATE TABLE IF NOT EXISTS msg_refs (message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, account_id INTEGER NOT NULL, ref TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS msg_refs_ref ON msg_refs(account_id, ref);
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, cid TEXT, inline INTEGER NOT NULL DEFAULT 0, content BLOB
);
CREATE INDEX IF NOT EXISTS attachments_msg ON attachments(message_id);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(subject, sender, body, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS contacts (
  email TEXT PRIMARY KEY, screen TEXT, show_images INTEGER NOT NULL DEFAULT 0, sent_to INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS drafts (id INTEGER PRIMARY KEY, account_id INTEGER, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS uploads (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, content BLOB NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, data TEXT NOT NULL,
  send_at INTEGER NOT NULL, status TEXT NOT NULL, error TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY, description TEXT NOT NULL, rule TEXT NOT NULL, created_at INTEGER NOT NULL);
`;

export function openDb(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE VIRTUAL TABLE temp.fts_probe USING fts5(x); DROP TABLE temp.fts_probe;');
  } catch {
    throw new Error('Bu Node sürümündeki SQLite FTS5 içermiyor. Resmî Node.js >= 22.13 ikilisini kullanın.');
  }
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

// Wraps fn in a transaction; nested calls join the outer one.
export function tx(db, fn) {
  if (db._inTx) return fn();
  db.exec('BEGIN');
  db._inTx = true;
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db._inTx = false; }
}
