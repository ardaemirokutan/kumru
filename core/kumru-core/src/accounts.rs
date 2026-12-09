// Hesap ekleme / sınama / güncelleme / silme. Node karşılığı: src/accounts.js.
use crate::app::App;
use crate::backend::{account_config, result_json};
use crate::db::*;
use crate::demo::SEED;
use crate::netguard::is_loopback_host;
use crate::util::*;
use crate::re;
use rusqlite::{params, Connection};
use serde_json::json;
use std::sync::Arc;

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

// status: hesap satırında gösterilecek bağlantı durumu (bkz. backend.rs set_status); demo'da hep "connected".
pub fn view(app: &App, a: &Obj) -> J {
    let status = app.backends.guard().get(&gi(a, "id")).map(|b| b.status()).filter(|_| !app.demo).unwrap_or_else(|| json!({ "state": "connected", "error": null, "last_sync": null }));
    json!({
        "auth": Some(gs(a, "auth")).filter(|s| !s.is_empty()).unwrap_or("password"), "status": status,
        "id": a["id"], "name": a["name"], "email": a["email"], "provider": a["provider"], "username": a["username"], "signature": a["signature"], "is_gmail": gb(a, "is_gmail"),
        "imap": { "host": a["imap_host"], "port": a["imap_port"], "security": a["imap_security"] }, "smtp": { "host": a["smtp_host"], "port": a["smtp_port"], "security": a["smtp_security"] },
        "school_suggestion": school_suggestion(gs(a, "email"), gs(a, "provider")),
    })
}
/// Okul hesabı olabilir (Microsoft 365 ya da .edu/.k12 alanı): arayüz "Bu alanı Okul'a ekle?" diye sorar (school_domains'te yoksa).
pub fn school_suggestion(email: &str, provider: &str) -> Option<String> {
    let d = email.to_lowercase().split('@').nth(1).unwrap_or("").to_string();
    (!d.is_empty() && (provider == "microsoft365" || re!(r"(^|\.)(edu|k12)(\.[a-z]{2,3})*$").is_match(&d))).then_some(d)
}
pub fn list_accounts(app: &App, db: &Connection) -> Res<J> {
    Ok(J::Array(rows(db, "SELECT * FROM accounts ORDER BY id", [])?.iter().map(|a| view(app, a)).collect()))
}
fn by_id(db: &Connection, id: i64) -> Res<Option<Obj>> {
    row(db, "SELECT * FROM accounts WHERE id = ?", [id])
}

/// Bağlantı sınaması (IMAP girişi + SMTP girişi). c: hesap satırı biçiminde ayarlar. -> (yanıt, başarılı mı, gmail mi)
pub async fn probe(app: &App, c: &Obj, auth: kumru_mail::Auth) -> Res<(J, bool, bool)> {
    let j = match &app.opts.probe {
        Some(f) => f(c, &auth),
        None => {
            let cfg = account_config(c, auth).map_err(|e| bad(e.message))?;
            let t = kumru_mail::test_connection(&cfg).await;
            json!({ "ok": t.ok(), "imap": result_json(&t.imap), "smtp": result_json(&t.smtp), "is_gmail": t.is_gmail })
        }
    };
    let (ok, gmail) = (truthy(&j["ok"]), truthy(&j["is_gmail"]));
    Ok((j, ok, gmail))
}
fn password_of(c: &Obj) -> kumru_mail::Auth {
    kumru_mail::Auth::Password(gs(c, "password").to_string())
}
fn connection_failed(t: &J) -> HttpError {
    let bad = if truthy(&t["imap"]["ok"]) { &t["smtp"] } else { &t["imap"] };
    let mut e = err(422, "connection_failed", bad["message"].as_str().unwrap_or(""));
    e.extra = json!({ "imap": t["imap"], "smtp": t["smtp"] }).as_object().cloned().map(Box::new);
    e
}

pub async fn test_account(app: &Arc<App>, body: &Obj) -> Res<J> {
    let c = resolve_config(body)?;
    if app.demo {
        return Ok(json!({ "ok": true, "imap": { "ok": true }, "smtp": { "ok": true }, "is_gmail": false, "demo": true }));
    }
    Ok(probe(app, &c, password_of(&c)).await?.0)
}

pub fn insert_account(app: &App, db: &Connection, c: &Obj, is_gmail: bool) -> Res<i64> {
    insert(db, "INSERT INTO accounts (name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, signature, is_gmail, created_at, auth)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", params![gs(c, "name"), gs(c, "email"), gs(c, "provider"), gs(c, "imap_host"), gi(c, "imap_port"), gs(c, "imap_security"),
        gs(c, "smtp_host"), gi(c, "smtp_port"), gs(c, "smtp_security"), gs(c, "username"), crate::secret::encrypt(&app.key, gs(c, "password")), gs(c, "signature"), is_gmail, now_ms(),
        Some(gs(c, "auth")).filter(|a| !a.is_empty()).unwrap_or("password")])
}

pub async fn add_account(app: &Arc<App>, body: &Obj) -> Res<J> {
    let c = resolve_config(body)?;
    let dup = |db: &Connection| -> Res<()> {
        if exists(db, "SELECT 1 FROM accounts WHERE lower(email) = lower(?)", [gs(&c, "email")])? { Err(err(409, "account_exists", "Bu adres zaten ekli")) } else { Ok(()) }
    };
    dup(&app.db())?;
    let mut is_gmail = false;
    if !app.demo {
        let (t, ok, gmail) = probe(app, &c, password_of(&c)).await?;
        if !ok {
            return Err(connection_failed(&t));
        }
        is_gmail = gmail;
    }
    let id = {
        let db = app.db();
        dup(&db)?; // sınama sürerken aynı adres eklenmiş olabilir
        tx(&db, || {
            let id = insert_account(app, &db, &c, is_gmail)?;
            if app.demo {
                for (path, role) in DEMO_FOLDERS {
                    exec(&db, "INSERT INTO folders (account_id, path, name, role) VALUES (?,?,?,?)", params![id, path, path, role])?;
                }
            }
            Ok(id)
        })?
    };
    if let Some(b) = app.backend(id) {
        b.start(app);
    }
    let db = app.db();
    app.emit(&db, "accounts", json!({}));
    Ok(view(app, &by_id(&db, id)?.unwrap_or_default()))
}

/// name / signature doğrudan; password, username, imap, smtp (bağlantı bilgisi) önce sınanır, başarılıysa saklanır ve bağlantı
/// yeniden kurulur; başarısızsa hiçbir şey değişmez. Yerel postalar, kurallar, ertelemeler yerinde kalır. Şifre hiçbir yanıtta dönmez.
pub async fn update_account(app: &Arc<App>, id: &str, b: &Obj) -> Res<J> {
    let a = by_id(&app.db(), safe_int_f(str_num(id)).unwrap_or(-1))?.ok_or_else(|| err(404, "not_found", "hesap yok"))?;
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
    let mut is_gmail = gb(&a, "is_gmail");
    if let (true, false, Some(pw)) = (changed, app.demo, &password) {
        // Sınama YALNIZ istekte gelen şifreyle yapılır (kayıtlı şifre buraya hiç girmez).
        let mut next = a.clone();
        next.extend(conn.clone());
        next.insert("password".into(), json!(pw));
        let (t, ok, gmail) = probe(app, &next, password_of(&next)).await?;
        if !ok {
            return Err(connection_failed(&t));
        }
        is_gmail = gmail;
    }
    let aid = gi(&a, "id");
    {
        let db = app.db();
        tx(&db, || {
            // Sütun adları yukarıdaki sabit listeden gelir.
            for k in ["name", "signature"] {
                if let Some(v) = g(b, k).as_str() {
                    exec(&db, &format!("UPDATE accounts SET {k} = ? WHERE id = ?"), params![v, aid])?;
                }
            }
            for (k, v) in &conn {
                exec(&db, &format!("UPDATE accounts SET {k} = ? WHERE id = ?"), params![jsql(v), aid])?;
            }
            if let Some(p) = &password {
                exec(&db, "UPDATE accounts SET secret_enc = ? WHERE id = ?", params![crate::secret::encrypt(&app.key, p), aid])?;
            }
            if changed {
                exec(&db, "UPDATE accounts SET is_gmail = ? WHERE id = ?", params![is_gmail, aid])?;
            }
            Ok(())
        })?;
    }
    // Yeni bilgilerle bağlantı baştan kurulur (kimlik hatasında bekleyen 15 dakikalık yeniden deneme beklenmez).
    if changed {
        restart_backend(app, aid).await;
    }
    let db = app.db();
    app.emit(&db, "accounts", json!({}));
    Ok(view(app, &by_id(&db, aid)?.unwrap_or_default()))
}

pub async fn restart_backend(app: &Arc<App>, id: i64) {
    let old = app.backends.guard().remove(&id);
    if let Some(b) = old {
        b.stop().await;
    }
    if let Some(b) = app.backend(id) {
        b.start(app);
    }
}

pub async fn delete_account(app: &Arc<App>, id: &str) -> Res<J> {
    let aid = by_id(&app.db(), safe_int_f(str_num(id)).unwrap_or(-1))?.map(|a| gi(&a, "id")).ok_or_else(|| err(404, "not_found", "hesap yok"))?;
    let old = app.backends.guard().remove(&aid);
    if let Some(b) = old {
        b.stop().await;
    }
    app.oauth.forget(aid);
    let db = app.db();
    tx(&db, || {
        let ids: Vec<i64> = rows(&db, "SELECT id FROM messages WHERE account_id = ?", [aid])?.iter().map(|r| gi(r, "id")).collect();
        crate::store::delete_messages(&db, &ids)?;
        exec(&db, "DELETE FROM threads WHERE account_id = ?", [aid])?;
        exec(&db, "DELETE FROM drafts WHERE account_id = ?", [aid])?;
        exec(&db, "DELETE FROM accounts WHERE id = ?", [aid])?;
        exec(&db, "DELETE FROM settings WHERE key = ?", [crate::oauth::client_key(aid)])?;
        Ok(())
    })?;
    app.emit(&db, "accounts", json!({}));
    app.emit(&db, "mail", json!({}));
    Ok(json!({ "ok": true }))
}
