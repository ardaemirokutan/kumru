// Hesap ekleme / sınama / güncelleme / silme. Node karşılığı: src/accounts.js.
// Aşama 1: bağlantı sınaması (IMAP/SMTP) yok; demo dışında sınama isteyen her iş doğrulamadan SONRA 501 döner.
use crate::app::App;
use crate::db::*;
use crate::demo::SEED;
use crate::netguard::is_loopback_host;
use crate::util::*;
use crate::re;
use rusqlite::{params, Connection};
use serde_json::json;

pub const EMAIL: &str = r#"^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$"#;
const DEMO_FOLDERS: [(&str, &str); 6] = [("INBOX", "inbox"), ("Drafts", "drafts"), ("Sent", "sent"), ("Archive", "archive"), ("Spam", "spam"), ("Trash", "trash")];

fn server(v: &J, label: &str) -> Res<(String, i64, String)> {
    let o = v.as_object().ok_or_else(|| bad(format!("{label} sunucu ayarı gerekli")))?;
    let host = js_str(g(o, "host")).trim().to_string();
    if !re!(r"(?i)^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$|^\[[0-9a-f:]+\]$").is_match(&host) {
        return Err(bad(format!("{label} sunucu adı geçersiz")));
    }
    let port = safe_int(g(o, "port")).filter(|p| (1..=65535).contains(p)).ok_or_else(|| bad(format!("{label} portu geçersiz")))?;
    let security = gs(o, "security");
    if !["tls", "starttls", "none"].contains(&security) {
        return Err(bad(format!("{label} güvenlik türü tls, starttls ya da none olmalı")));
    }
    // Şifresiz bağlantı yalnız aynı makinedeki sunucuya (ör. Proton Bridge, test sunucusu).
    if security == "none" && !is_loopback_host(&host) {
        return Err(err(400, "insecure_not_allowed", "Şifrelemesiz bağlantıya yalnız bu makinedeki sunucular için izin verilir"));
    }
    Ok((host, port, security.to_string()))
}

/// İstek gövdesini doğrular ve hesap satırına çevirir (şifre "password" alanında; yanıta asla konmaz).
pub fn resolve_config(body: &Obj) -> Res<Obj> {
    let providers = SEED["providers"].as_array().cloned().unwrap_or_default();
    let p = providers.iter().find(|p| p["id"] == *g(body, "provider") && !g(body, "provider").is_null())
        .ok_or_else(|| bad(format!("provider şunlardan biri olmalı: {}", providers.iter().map(|x| x["id"].as_str().unwrap_or("")).collect::<Vec<_>>().join(", "))))?;
    if truthy(&p["oauth_only"]) {
        return Err(err(400, "oauth_only", format!("{} şifreyle eklenemez; \"Microsoft ile giriş\" akışını kullanın (POST /api/oauth/microsoft/start)", p["name"].as_str().unwrap_or(""))));
    }
    let email = js_str(g(body, "email")).trim().to_string();
    if !re!(EMAIL).is_match(&email) {
        return Err(bad("E-posta adresi geçersiz"));
    }
    let password = Some(gs(body, "password")).filter(|s| !s.is_empty()).ok_or_else(|| bad("Şifre gerekli"))?;
    let pick = |k: &str, label: &str| -> Res<(String, i64, String)> { if p[k].is_object() { server(&p[k], label) } else { server(g(body, k), label) } };
    let (imap, smtp) = (pick("imap", "IMAP")?, pick("smtp", "SMTP")?);
    let name = Some(js_str(g(body, "name"))).filter(|n| !n.is_empty()).unwrap_or_else(|| email.split('@').next().unwrap_or("").to_string());
    Ok(json!({
        "provider": p["id"], "email": email, "name": cut(&name.replace(['\r', '\n'], " "), 100),
        // Google uygulama şifresini dörtlü öbeklerle gösterir; kopyalanan boşluklar şifrenin parçası değildir.
        "username": Some(js_str(g(body, "username"))).filter(|u| !u.is_empty()).unwrap_or(email.clone()),
        "password": if p["id"] == "gmail" { re!(r"\s+").replace_all(password, "").into_owned() } else { password.to_string() },
        "imap_host": imap.0, "imap_port": imap.1, "imap_security": imap.2, "smtp_host": smtp.0, "smtp_port": smtp.1, "smtp_security": smtp.2,
    }).as_object().cloned().unwrap_or_default())
}

// status: hesap satırında gösterilecek bağlantı durumu; arka uç gelene dek (demo dahil) hep "connected".
pub fn view(a: &Obj) -> J {
    json!({
        "auth": Some(gs(a, "auth")).filter(|s| !s.is_empty()).unwrap_or("password"), "status": { "state": "connected", "error": null, "last_sync": null },
        "id": a["id"], "name": a["name"], "email": a["email"], "provider": a["provider"], "username": a["username"], "signature": a["signature"], "is_gmail": gb(a, "is_gmail"),
        "imap": { "host": a["imap_host"], "port": a["imap_port"], "security": a["imap_security"] }, "smtp": { "host": a["smtp_host"], "port": a["smtp_port"], "security": a["smtp_security"] },
    })
}
pub fn list_accounts(db: &Connection) -> Res<J> {
    Ok(J::Array(rows(db, "SELECT * FROM accounts ORDER BY id", [])?.iter().map(view).collect()))
}
fn by_id(db: &Connection, id: i64) -> Res<Option<Obj>> {
    row(db, "SELECT * FROM accounts WHERE id = ?", [id])
}

pub fn test_account(app: &App, body: &Obj) -> Res<J> {
    resolve_config(body)?;
    app.remote("Hesap bağlantı sınaması (IMAP/SMTP)")?;
    Ok(json!({ "ok": true, "imap": { "ok": true }, "smtp": { "ok": true }, "is_gmail": false, "demo": true }))
}

pub fn add_account(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let c = resolve_config(body)?;
    if exists(db, "SELECT 1 FROM accounts WHERE lower(email) = lower(?)", [gs(&c, "email")])? {
        return Err(err(409, "account_exists", "Bu adres zaten ekli"));
    }
    app.remote("Hesap ekleme (IMAP/SMTP bağlantısı)")?;
    let id = tx(db, || {
        let id = insert(db, "INSERT INTO accounts (name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, signature, is_gmail, created_at, auth)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", params![gs(&c, "name"), gs(&c, "email"), gs(&c, "provider"), gs(&c, "imap_host"), gi(&c, "imap_port"), gs(&c, "imap_security"),
            gs(&c, "smtp_host"), gi(&c, "smtp_port"), gs(&c, "smtp_security"), gs(&c, "username"), crate::secret::encrypt(&app.key, gs(&c, "password")), "", 0, now_ms(), "password"])?;
        for (path, role) in DEMO_FOLDERS {
            exec(db, "INSERT INTO folders (account_id, path, name, role) VALUES (?,?,?,?)", params![id, path, path, role])?;
        }
        Ok(id)
    })?;
    app.emit(db, "accounts", json!({}));
    Ok(view(&by_id(db, id)?.unwrap_or_default()))
}

/// name / signature doğrudan; password, username, imap, smtp (bağlantı bilgisi) önce sınanır, başarılıysa saklanır.
/// Yerel postalar, kurallar, ertelemeler yerinde kalır. Şifre hiçbir yanıtta dönmez.
pub fn update_account(app: &App, db: &Connection, id: &str, b: &Obj) -> Res<J> {
    let a = by_id(db, safe_int_f(str_num(id)).unwrap_or(-1))?.ok_or_else(|| err(404, "not_found", "hesap yok"))?;
    if let Some(k) = b.keys().find(|k| !["name", "signature", "password", "username", "imap", "smtp"].contains(&k.as_str())) {
        return Err(bad(format!("değiştirilemeyen alan: {k}")));
    }
    for k in ["name", "signature"] {
        let v = g(b, k);
        if !v.is_null() && !v.as_str().is_some_and(|s| s.encode_utf16().count() <= 5000 && !(k == "name" && s.contains(['\r', '\n']))) {
            return Err(bad(format!("{k} geçersiz")));
        }
    }
    let has = |k: &str| b.contains_key(k);
    if gs(&a, "auth") == "oauth" && ["password", "username", "imap", "smtp"].iter().any(|k| has(k)) {
        return Err(err(400, "oauth_account", "Bu hesap OAuth ile bağlı: şifre ya da sunucu ayarı değiştirilemez; yeniden giriş akışını kullanın"));
    }
    let mut conn = Obj::new();
    let mut password = None;
    if has("password") {
        let p = Some(gs(b, "password")).filter(|p| !p.is_empty() && p.encode_utf16().count() <= 1000).ok_or_else(|| bad("Şifre gerekli"))?;
        password = Some(if gs(&a, "provider") == "gmail" { re!(r"\s+").replace_all(p, "").into_owned() } else { p.to_string() });
    }
    if has("username") {
        let u = Some(gs(b, "username")).filter(|u| !u.trim().is_empty() && u.encode_utf16().count() <= 320 && !u.contains(['\r', '\n'])).ok_or_else(|| bad("username geçersiz"))?;
        conn.insert("username".into(), json!(u.trim()));
    }
    for (k, label) in [("imap", "IMAP"), ("smtp", "SMTP")] {
        if !has(k) {
            continue;
        }
        if gs(&a, "provider") != "other" {
            return Err(bad("Sunucu ayarı yalnız \"Diğer\" sağlayıcılı hesapta değiştirilebilir"));
        }
        let (host, port, security) = server(g(b, k), label)?;
        conn.insert(format!("{k}_host"), json!(host));
        conn.insert(format!("{k}_port"), json!(port));
        conn.insert(format!("{k}_security"), json!(security));
    }
    conn.retain(|k, v| *v != a[k]); // değişmeyen ayar değişiklik sayılmaz
    // Kayıtlı şifre yalnız kaydedildiği sunucu + kullanıcı adına gider: bunlardan biri değişiyorsa şifre aynı istekte verilmelidir
    // (yoksa kayıtlı şifre istekte yazan başka bir sunucuya gönderilmiş olurdu; AI anahtarındaki kuralın aynısı).
    if !conn.is_empty() && password.is_none() {
        return Err(err(400, "password_required", "Sunucu, port, güvenlik türü ya da kullanıcı adı değişirken şifre de yeniden girilmelidir; kayıtlı şifre başka sunucuya gönderilmez"));
    }
    let changed = !conn.is_empty() || password.is_some();
    if changed {
        app.remote("Hesap bağlantı bilgisini değiştirme (IMAP/SMTP sınaması)")?;
    }
    let aid = gi(&a, "id");
    tx(db, || {
        // Sütun adları yukarıdaki sabit listeden gelir.
        for k in ["name", "signature"] {
            if let Some(v) = g(b, k).as_str() {
                exec(db, &format!("UPDATE accounts SET {k} = ? WHERE id = ?"), params![v, aid])?;
            }
        }
        for (k, v) in &conn {
            exec(db, &format!("UPDATE accounts SET {k} = ? WHERE id = ?"), params![jsql(v), aid])?;
        }
        if let Some(p) = &password {
            exec(db, "UPDATE accounts SET secret_enc = ? WHERE id = ?", params![crate::secret::encrypt(&app.key, p), aid])?;
        }
        if changed {
            exec(db, "UPDATE accounts SET is_gmail = ? WHERE id = ?", params![gi(&a, "is_gmail"), aid])?;
        }
        Ok(())
    })?;
    app.emit(db, "accounts", json!({}));
    Ok(view(&by_id(db, aid)?.unwrap_or_default()))
}

pub fn delete_account(app: &App, db: &Connection, id: &str) -> Res<J> {
    let aid = by_id(db, safe_int_f(str_num(id)).unwrap_or(-1))?.map(|a| gi(&a, "id")).ok_or_else(|| err(404, "not_found", "hesap yok"))?;
    tx(db, || {
        let ids: Vec<i64> = rows(db, "SELECT id FROM messages WHERE account_id = ?", [aid])?.iter().map(|r| gi(r, "id")).collect();
        crate::store::delete_messages(db, &ids)?;
        exec(db, "DELETE FROM threads WHERE account_id = ?", [aid])?;
        exec(db, "DELETE FROM drafts WHERE account_id = ?", [aid])?;
        exec(db, "DELETE FROM accounts WHERE id = ?", [aid])?;
        Ok(())
    })?;
    app.emit(db, "accounts", json!({}));
    app.emit(db, "mail", json!({}));
    Ok(json!({ "ok": true }))
}
