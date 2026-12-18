// Depolama: boyutlar ve yeniden indirilebilir önbelleğin temizliği. Posta asla silinmez. Node karşılığı: src/storage.js.
use crate::app::App;
use crate::db::{exec, int, row};
use crate::util::*;
use rusqlite::Connection;
use serde_json::json;

const DAY: i64 = 86_400_000;
// Yalnız posta sunucusundan yeniden çekilebilen ekler: IMAP parça numarası ve posta uid'i bilinen (tembel indirilip açılmış) ekler.
const REMOVABLE: &str = "a.content IS NOT NULL AND a.part IS NOT NULL AND m.uid IS NOT NULL";

pub fn info(app: &App, db: &Connection) -> Res<J> {
    Ok(json!({
        "database": int(db, "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()", [])?,
        "attachments": int(db, "SELECT COALESCE(SUM(length(content)), 0) FROM attachments WHERE content IS NOT NULL", [])?,
        "attachments_removable": int(db, &format!("SELECT COALESCE(SUM(length(a.content)), 0) FROM attachments a JOIN messages m ON m.id = a.message_id WHERE {REMOVABLE}"), [])?,
        "cache": app.avatars.cache_bytes(app),
    }))
}

/// Postası `days` günden eski, yeniden indirilebilir eklerin içeriğini yerelden siler (açılınca yeniden indirilir). -> (adet, bayt)
pub fn drop_attachments(db: &Connection, days: i64, now: i64) -> Res<(i64, i64)> {
    let w = format!("{REMOVABLE} AND m.date < ?");
    let before = now - days * DAY;
    let r = row(db, &format!("SELECT COUNT(*) AS c, COALESCE(SUM(length(a.content)), 0) AS n FROM attachments a JOIN messages m ON m.id = a.message_id WHERE {w}"), [before])?.unwrap_or_default();
    let (c, n) = (gi(&r, "c"), gi(&r, "n"));
    if c > 0 {
        exec(db, &format!("UPDATE attachments SET content = NULL WHERE id IN (SELECT a.id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE {w})"), [before])?;
    }
    Ok((c, n))
}

/// POST /api/storage/clear {cache?: true, attachments_older_than_days?: 0-3650}
pub fn clear(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let cache = g(body, "cache");
    if !cache.is_null() && !cache.is_boolean() {
        return Err(bad("cache true/false olmalı"));
    }
    let days = match g(body, "attachments_older_than_days") {
        J::Null => None,
        v => Some(safe_int(v).filter(|d| (0..=3650).contains(d)).ok_or_else(|| bad("attachments_older_than_days 0-3650 olmalı"))?),
    };
    if !truthy(cache) && days.is_none() {
        return Err(bad("cache ya da attachments_older_than_days gerekli"));
    }
    let cache_bytes = if truthy(cache) { app.avatars.clear_cache(app) } else { 0 };
    let (count, bytes) = match days { Some(d) => drop_attachments(db, d, app.now())?, None => (0, 0) };
    if count > 0 {
        db.execute_batch("VACUUM")?; // dosya gerçekten küçülsün (yalnız kullanıcı isteyince)
        app.emit(db, "mail", json!({}));
    }
    Ok(json!({ "ok": true, "cache_bytes": cache_bytes, "attachments_cleared": count, "attachment_bytes": bytes, "storage": info(app, db)? }))
}
