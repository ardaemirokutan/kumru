// Ayarlar: settings tablosunda anahtar -> JSON. Sırlar (AI anahtarı, parola özeti) ayrı anahtarlarda durur, get() ile dönmez.
use crate::app::App;
use crate::db::{exec, row};
use crate::secret::{decrypt, encrypt};
use crate::util::*;
use rusqlite::Connection;
use serde_json::json;

pub fn defaults() -> Obj {
    crate::demo::SEED["settings_defaults"].as_object().cloned().unwrap_or_default()
}
fn read(db: &Connection, k: &str) -> Res<Option<String>> {
    Ok(row(db, "SELECT value FROM settings WHERE key = ?", [k])?.map(|r| gs(&r, "value").to_string()))
}
fn write(db: &Connection, k: &str, v: &str) -> Res<()> {
    exec(db, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, v]).map(|_| ())
}
fn del(db: &Connection, k: &str) -> Res<()> {
    exec(db, "DELETE FROM settings WHERE key = ?", [k]).map(|_| ())
}

pub fn get(app: &App, db: &Connection) -> Res<Obj> {
    if let Some(c) = app.settings_cache.guard().clone() {
        return Ok(c);
    }
    let mut s = defaults();
    for k in defaults().keys() {
        let Some(raw) = read(db, k)? else { continue };
        let v: J = serde_json::from_str(&raw)?;
        if k == "ai_features" {
            if let (Some(cur), Some(new)) = (s.get_mut(k).and_then(|x| x.as_object_mut()), v.as_object()) {
                cur.extend(new.clone());
            }
        } else {
            s.insert(k.clone(), v);
        }
    }
    *app.settings_cache.guard() = Some(s.clone());
    Ok(s)
}

/// API'ye dönen görünüm: sır yok, yalnız "anahtar var mı".
pub fn public(app: &App, db: &Connection) -> Res<J> {
    let mut s = get(app, db)?;
    s.insert("ai_has_key".into(), json!(read(db, "ai_key_enc")?.is_some()));
    s.insert("oauth_google_has_secret".into(), json!(read(db, "oauth_google_secret_enc")?.is_some()));
    Ok(J::Object(s))
}

fn js_type(v: &J) -> &'static str {
    match v { J::Null | J::Array(_) | J::Object(_) => "object", J::Bool(_) => "boolean", J::Number(_) => "number", J::String(_) => "string" }
}
fn int_in(v: &J, lo: i64, hi: i64) -> bool {
    safe_int_f(v.as_f64().unwrap_or(f64::NAN)).is_some_and(|n| n >= lo && n <= hi)
}

pub fn patch(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let (cur, defs) = (get(app, db)?, defaults());
    let mut next = Obj::new();
    for (k, v) in body {
        if k == "ai_api_key" || k == "oauth_google_client_secret" {
            continue;
        }
        let Some(def) = defs.get(k) else { return Err(bad(format!("bilinmeyen ayar: {k}"))) };
        let enums: Option<Vec<J>> = match k.as_str() {
            "language" => Some(vec![json!("auto"), json!("tr"), json!("en")]),
            "theme" => Some(vec![json!("auto"), json!("light"), json!("dark")]),
            "ai_provider" => Some(vec![J::Null, json!("anthropic"), json!("openai"), json!("openrouter"), json!("ollama"), json!("mock")]),
            "notify_scope" => Some(["important", "approved", "school", "vip", "all", "off"].map(|x| json!(x)).to_vec()),
            "badge_scope" => Some(["important", "inbox", "off"].map(|x| json!(x)).to_vec()),
            _ => None,
        };
        if let Some(e) = enums {
            if !e.contains(v) { return Err(bad(format!("{k} geçersiz"))); }
        } else if k == "ai_features" {
            let feats = def.as_object().cloned().unwrap_or_default();
            if !v.as_object().is_some_and(|o| o.iter().all(|(f, on)| feats.contains_key(f) && on.is_boolean())) { return Err(bad("ai_features geçersiz")); }
        } else if k == "school_domains" {
            let ok = v.as_array().is_some_and(|a| a.len() <= 50 && a.iter().all(|d| d.as_str().is_some_and(|d| crate::re!(r"(?i)^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$").is_match(d.strip_prefix('@').unwrap_or(d)))));
            if !ok { return Err(bad("school_domains alan adı listesi olmalı (ör. \"okul.example.com\", en çok 50)")); }
        } else if k == "vip_senders" {
            let ok = v.as_array().is_some_and(|a| a.len() <= 500 && a.iter().all(|e| e.as_str().is_some_and(|e| crate::re!(r#"^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$"#).is_match(e.trim()))));
            if !ok { return Err(bad("vip_senders e-posta adresi listesi olmalı (en çok 500)")); }
        } else if js_type(v) != js_type(def) {
            return Err(bad(format!("{k} türü yanlış")));
        }
        if k == "undo_send_seconds" && !int_in(v, 0, 120) { return Err(bad("undo_send_seconds 0-120 olmalı")); }
        if k == "sync_limit" && !int_in(v, 10, 5000) { return Err(bad("sync_limit 10-5000 olmalı")); }
        if k == "attachment_lazy_bytes" && !int_in(v, 0, 100 * 1024 * 1024) { return Err(bad("attachment_lazy_bytes 0-104857600 olmalı")); }
        if k == "attachment_keep_days" && !int_in(v, 0, 3650) { return Err(bad("attachment_keep_days 0-3650 olmalı")); }
        let sv = v.as_str().unwrap_or("");
        if k == "quiet_hours" && !sv.is_empty() && !crate::re!(r"^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$").is_match(sv) { return Err(bad("quiet_hours \"\" ya da \"SS:DD-SS:DD\" olmalı")); }
        if k == "quiet_tz_offset" && !int_in(v, -840, 840) { return Err(bad("quiet_tz_offset -840..840 olmalı")); }
        if k == "ai_base_url" && !sv.is_empty() && !crate::re!(r"^https?://[^\s]+$").is_match(sv) { return Err(bad("ai_base_url http(s) adresi olmalı")); }
        if k.starts_with("oauth_") && !crate::re!(r"^[A-Za-z0-9_.-]{0,200}$").is_match(sv) { return Err(bad(format!("{k} geçersiz (harf, rakam, nokta, tire)"))); }
        let val = if k == "ai_features" {
            let mut f = cur["ai_features"].as_object().cloned().unwrap_or_default();
            f.extend(v.as_object().cloned().unwrap_or_default());
            J::Object(f)
        } else if k == "school_domains" {
            let mut out: Vec<String> = Vec::new();
            for d in v.as_array().into_iter().flatten().filter_map(|d| d.as_str()) {
                let d = d.strip_prefix('@').unwrap_or(d).to_lowercase();
                if !out.contains(&d) { out.push(d); }
            }
            json!(out)
        } else if k == "vip_senders" {
            let mut out: Vec<String> = Vec::new();
            for e in v.as_array().into_iter().flatten().filter_map(|e| e.as_str()) {
                let e = e.trim().to_lowercase();
                if !out.contains(&e) { out.push(e); }
            }
            json!(out)
        } else {
            v.clone()
        };
        next.insert(k.clone(), val);
    }
    // Screener açılırken eski postalar onaya düşmesin diye başlangıç anı yazılır.
    if next.get("screener") == Some(&J::Bool(true)) && !gb(&cur, "screener") && !next.contains_key("screener_since") {
        next.insert("screener_since".into(), json!(now_ms()));
    }
    for (k, v) in &next {
        write(db, k, &v.to_string())?;
    }
    // Yeni okul alanından önceden gelmiş postalar da Okul'a geçer (kullanıcının elle verdiği kategoriye dokunulmaz).
    // shortcut: alan listeden çıkarılınca eski postalar Okul'da kalır (başlıklar saklanmadığı için yeniden sınıflandırılamaz).
    for d in next.get("school_domains").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|d| d.as_str()) {
        // Önemli gönderen (vip_senders) Okul'a geçmez: yeni postası da Önemli'ye düşer.
        exec(db, &format!("UPDATE messages SET category = 'school', needs_reply = 0 WHERE category_source IN ('rule','ai') AND (lower(from_email) LIKE ? OR lower(from_email) LIKE ?)
          AND from_email NOT IN {}", crate::search::VIP_SQL), [format!("%@{d}"), format!("%.{d}")])?;
    }
    // Önemli gönderenin önceden gelmiş postaları da Önemli'ye geçer (elle verilen ya da kullanıcı kuralının kategorisine dokunulmaz).
    // shortcut: listeden çıkarılan göndericinin postaları Önemli'de kalır (school_domains ile aynı).
    for e in next.get("vip_senders").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|e| e.as_str()) {
        exec(db, "UPDATE messages SET category = 'important' WHERE category_source IN ('rule','ai') AND from_email = ?", [e])?;
        // Onay bekleyen postaları da serbest kalır (screener atlanır); engellenenlere (screen = 'blocked') dokunulmaz.
        exec(db, "UPDATE messages SET screen = NULL WHERE screen = 'pending' AND from_email = ?", [e])?;
    }
    // Anahtar, kaydedildiği sağlayıcı ve adrese bağlıdır: biri değişirse eski anahtar yeni adrese gitmesin diye silinir.
    if ["ai_provider", "ai_base_url"].iter().any(|k| next.get(*k).is_some_and(|v| v != g(&cur, k))) {
        del(db, "ai_key_enc")?;
    }
    // Google istemci sırrı kimliğiyle birlikte anlamlıdır: kimlik değişirken sır aynı istekte verilmezse silinir.
    if next.get("oauth_google_client_id").is_some_and(|v| v != g(&cur, "oauth_google_client_id")) {
        del(db, "oauth_google_secret_enc")?;
    }
    for (field, store) in [("ai_api_key", "ai_key_enc"), ("oauth_google_client_secret", "oauth_google_secret_enc")] {
        match body.get(field) {
            None => {}
            Some(J::Null) => del(db, store)?,
            Some(J::String(s)) if s.is_empty() => del(db, store)?,
            Some(J::String(s)) if s.encode_utf16().count() <= 500 => write(db, store, &encrypt(&app.key, s))?,
            Some(_) => return Err(bad(format!("{field} metin olmalı"))),
        }
    }
    *app.settings_cache.guard() = None;
    public(app, db)
}

fn secret(app: &App, db: &Connection, k: &str) -> Res<Option<String>> {
    match read(db, k)? {
        Some(e) => decrypt(&app.key, &e).map(Some).map_err(internal),
        None => Ok(None),
    }
}
pub fn ai_key(app: &App, db: &Connection) -> Res<Option<String>> {
    secret(app, db, "ai_key_enc")
}
pub fn google_secret(app: &App, db: &Connection) -> Res<Option<String>> {
    secret(app, db, "oauth_google_secret_enc")
}
pub fn password_hash(db: &Connection) -> Res<Option<String>> {
    read(db, "password_hash")
}
/// Parolayı belirler/değiştirir. revoke: var olan oturum çerezleri geçersiz kalır (barındırılan demonun açılışta ortamdan
/// parola yazması dışında her zaman true).
pub fn set_password_hash(db: &Connection, h: &str, revoke: bool) -> Res<()> {
    write(db, "password_hash", h)?;
    if revoke { bump_session_epoch(db) } else { Ok(()) }
}
/// Oturum dönemi (yoksa 0): çerez imzasına girer. Node motoruyla ortak şema: settings.session_epoch, tam sayı metni.
pub fn session_epoch(db: &Connection) -> Res<i64> {
    Ok(read(db, "session_epoch")?.and_then(|v| v.trim().parse().ok()).unwrap_or(0))
}
pub fn bump_session_epoch(db: &Connection) -> Res<()> {
    write(db, "session_epoch", &(session_epoch(db)? + 1).to_string())
}
