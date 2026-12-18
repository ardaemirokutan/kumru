// SQLite deposu. Şema ve göçler Node'un src/db.js dosyasıyla BİREBİR aynıdır (aynı SQL metni, aynı user_version):
// Node'un oluşturduğu veritabanını bu motor, bu motorun oluşturduğunu Node açabilir. Şema değişirse iki taraf birlikte değişir.
use crate::util::{internal, Obj, Res, J};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, Params};

pub const SCHEMA: &str = r#"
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
"#;

const MIGRATION_1: &str = r#"
      ALTER TABLE messages ADD COLUMN gm_msgid TEXT;
      ALTER TABLE messages ADD COLUMN otp TEXT;
      CREATE INDEX messages_gm ON messages(account_id, gm_msgid);
      CREATE INDEX messages_from ON messages(from_email);
      ALTER TABLE attachments ADD COLUMN part TEXT;
      ALTER TABLE threads ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE threads ADD COLUMN reminded_at INTEGER;
      ALTER TABLE rules ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE rules ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
      UPDATE rules SET position = id;
      CREATE TABLE reminders (id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        msgid TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', due_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE templates (id INTEGER PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
      CREATE TABLE saved_searches (id INTEGER PRIMARY KEY, name TEXT NOT NULL, query TEXT NOT NULL, created_at INTEGER NOT NULL);
    "#;
pub const SCHEMA_VERSION: i64 = 5;
/// src/db.js MIGRATION_5 ile aynı metin.
pub const MIGRATION_5: &str = "CREATE TABLE moved_no_uid (message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE)";

pub fn migration_4() -> String {
    use crate::search::fts_fold as f;
    format!("DELETE FROM messages_fts;\nINSERT INTO messages_fts (rowid, subject, sender, body) SELECT id, {}, {}, {} FROM messages;", f("subject"), f("from_name || ' ' || from_email"), f("substr(text, 1, 100000)"))
}

pub fn open_db(file: Option<&std::path::Path>) -> Result<Connection, String> {
    let e = |e: rusqlite::Error| format!("veritabanı açılamadı: {e}");
    let db = match file {
        Some(f) => Connection::open(f),
        None => Connection::open_in_memory(),
    }
    .map_err(e)?;
    // FTS5 sistem SQLite'ında kapalı olabilir (iOS dahil): açılışta sınanır, yoksa anlaşılır hata.
    if db.execute_batch("CREATE VIRTUAL TABLE temp.fts_probe USING fts5(x); DROP TABLE temp.fts_probe;").is_err() {
        return Err("Bu SQLite derlemesi FTS5 içermiyor. Kumru'yu gömülü SQLite ile (bundled-sqlite özelliği) derleyin.".into());
    }
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;").map_err(e)?;
    db.execute_batch(SCHEMA).map_err(e)?;
    migrate(&db)?;
    Ok(db)
}

/// Göçler: SCHEMA v0.1 tabanıdır (user_version 0); her adım kendi işleminde yürür (yarıda kalırsa sürüm artmaz).
pub fn migrate(db: &Connection) -> Result<(), String> {
    let e = |e: rusqlite::Error| format!("şema göçü başarısız: {e}");
    let mut v: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(e)?;
    if v > SCHEMA_VERSION {
        return Err(format!("Veritabanı daha yeni bir Kumru sürümüyle yazılmış (şema {v}); bu sürüm {SCHEMA_VERSION} biliyor. Kumru'yu güncelleyin."));
    }
    while v < SCHEMA_VERSION {
        db.execute_batch("BEGIN").map_err(e)?;
        let step = || -> rusqlite::Result<()> {
            match v {
                // 1 (v0.2): Gmail tekilleştirme, tembel ekler, doğrulama kodu, sessize alma, hatırlatma, kural sırası, şablonlar, kayıtlı aramalar.
                0 => {
                    db.execute_batch(MIGRATION_1)?;
                    let mut q = db.prepare("SELECT id, subject, text FROM messages")?;
                    let rows: Vec<(i64, String, String)> = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
                    for (id, subject, text) in rows {
                        if let Some(c) = crate::otp::detect_code(&subject, &text) {
                            db.execute("UPDATE messages SET otp = ? WHERE id = ?", (c, id))?;
                        }
                    }
                }
                // 2 (v0.2): engellenen göndericinin önceki screener durumu.
                1 => db.execute_batch("ALTER TABLE contacts ADD COLUMN screen_before TEXT")?,
                // 3 (v0.3): hesabın kimlik türü ('oauth' hesabında secret_enc yenileme anahtarını tutar).
                2 => db.execute_batch("ALTER TABLE accounts ADD COLUMN auth TEXT NOT NULL DEFAULT 'password'")?,
                // 4 (v0.6): arama dizini Türkçe ı/İ -> i katlamasıyla yeniden kurulur (src/db.js MIGRATION_4 ile aynı metin).
                3 => db.execute_batch(&migration_4())?,
                // 5 (v0.6): uid'siz taşıma kanıtı (store.rs STALE_COPIES) yeniden başlatmada kaybolmasın; posta silinince kanıt da gider.
                _ => db.execute_batch(MIGRATION_5)?,
            }
            db.execute_batch(&format!("PRAGMA user_version = {}", v + 1))
        };
        match step() {
            Ok(()) => db.execute_batch("COMMIT").map_err(e)?,
            Err(x) => {
                let _ = db.execute_batch("ROLLBACK");
                return Err(e(x));
            }
        }
        v += 1;
    }
    Ok(())
}

/// fn'i tek işlemde yürütür; iç içe çağrı dıştaki işleme katılır.
pub fn tx<T>(db: &Connection, f: impl FnOnce() -> Res<T>) -> Res<T> {
    if !db.is_autocommit() {
        return f();
    }
    db.execute_batch("BEGIN")?;
    match f() {
        Ok(v) => {
            db.execute_batch("COMMIT")?;
            Ok(v)
        }
        Err(e) => {
            let _ = db.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

fn to_obj(r: &rusqlite::Row, names: &[String]) -> rusqlite::Result<Obj> {
    let mut o = Obj::new();
    for (i, n) in names.iter().enumerate() {
        let v = match r.get_ref(i)? {
            ValueRef::Null => J::Null,
            ValueRef::Integer(n) => J::from(n),
            ValueRef::Real(f) => serde_json::Number::from_f64(f).map(J::Number).unwrap_or(J::Null),
            ValueRef::Text(t) => J::String(String::from_utf8_lossy(t).into_owned()),
            ValueRef::Blob(_) => J::Null, // ikili içerik JSON satırına girmez; blob() ile ayrıca okunur
        };
        o.insert(n.clone(), v);
    }
    Ok(o)
}

/// Satırları JSON nesnesi olarak döner (sütun adı -> değer). Tüm sorgular parametrelidir.
pub fn rows<P: Params>(db: &Connection, sql: &str, p: P) -> Res<Vec<Obj>> {
    let mut st = db.prepare(sql)?;
    let names: Vec<String> = st.column_names().map(|s| s.to_string()).collect();
    let out = st.query_map(p, |r| to_obj(r, &names))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(out)
}
pub fn row<P: Params>(db: &Connection, sql: &str, p: P) -> Res<Option<Obj>> {
    Ok(rows(db, sql, p)?.into_iter().next())
}
pub fn exec<P: Params>(db: &Connection, sql: &str, p: P) -> Res<usize> {
    Ok(db.prepare(sql)?.execute(p)?)
}
pub fn insert<P: Params>(db: &Connection, sql: &str, p: P) -> Res<i64> {
    db.prepare(sql)?.execute(p)?;
    Ok(db.last_insert_rowid())
}
pub fn int<P: Params>(db: &Connection, sql: &str, p: P) -> Res<i64> {
    let mut st = db.prepare(sql)?;
    let mut r = st.query(p)?;
    match r.next()? {
        Some(x) => Ok(x.get::<_, Option<i64>>(0)?.unwrap_or(0)),
        None => Ok(0),
    }
}
pub fn exists<P: Params>(db: &Connection, sql: &str, p: P) -> Res<bool> {
    let mut st = db.prepare(sql)?;
    let found = st.query(p)?.next()?.is_some();
    Ok(found)
}
pub fn blob<P: Params>(db: &Connection, sql: &str, p: P) -> Res<Option<Vec<u8>>> {
    let mut st = db.prepare(sql)?;
    let mut r = st.query(p)?;
    match r.next()? {
        Some(x) => match x.get_ref(0)? {
            ValueRef::Blob(b) => Ok(Some(b.to_vec())),
            ValueRef::Text(t) => Ok(Some(t.to_vec())),
            ValueRef::Null => Ok(None),
            _ => Err(internal("blob bekleniyordu")),
        },
        None => Ok(None),
    }
}
/// "?,?,?" (IN listeleri için; değerler her zaman bağlanır).
pub fn ph(n: usize) -> String {
    vec!["?"; n].join(",")
}
/// JSON değerini SQL parametresine çevirir (node:sqlite bağlamasıyla aynı: bool -> 0/1, nesne/dizi bağlanmaz -> NULL).
pub fn jsql(v: &J) -> rusqlite::types::Value {
    use rusqlite::types::Value as S;
    match v {
        J::Bool(b) => S::Integer(*b as i64),
        J::Number(n) => n.as_i64().map(S::Integer).or(n.as_f64().map(S::Real)).unwrap_or(S::Null),
        J::String(s) => S::Text(s.clone()),
        _ => S::Null,
    }
}
