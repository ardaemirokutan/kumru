// Gündelik kullanışlılık uçları: abonelikler, ekler listesi, uzak ek indirme, şablonlar, kayıtlı aramalar, .eml. Node karşılığı: src/extras.js.
// Tüm sorgular parametrelidir; saklanan metinler arayüze düz metin gider.
use crate::app::App;
use crate::db::*;
use crate::search::page_size;
use crate::unsubscribe::parse_list_unsubscribe;
use crate::util::*;
use crate::re;
use rusqlite::types::Value as Sql;
use rusqlite::{params, params_from_iter, Connection};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

const VISIBLE: &str = "COALESCE(f.role, '') NOT IN ('trash','spam') AND COALESCE(m.screen, '') <> 'blocked'";

pub fn int_param(v: &str, name: &str) -> Res<i64> {
    safe_int_f(str_num(v)).ok_or_else(|| bad(format!("{name} sayı olmalı")))
}
pub fn email_of(v: &J) -> Res<String> {
    let e = js_str(v).trim().to_lowercase();
    if re!(r"^[^@\s]+@[^@\s]+$").is_match(&e) { Ok(e) } else { Err(bad("email gerekli")) }
}

// ---- abonelikler ----
pub fn list_subscriptions(db: &Connection) -> Res<J> {
    let rules = rows(db, "SELECT id, rule FROM rules", [])?;
    let mut out = Vec::new();
    for mut sub in rows(db, &format!("SELECT m.from_email AS email, MAX(m.from_name) AS name, COUNT(DISTINCT COALESCE(m.msgid, m.id)) AS count, MAX(m.date) AS latest_date,
      COUNT(DISTINCT CASE WHEN f.role = 'inbox' THEN m.thread_id END) AS in_inbox, COUNT(DISTINCT CASE WHEN m.seen = 0 THEN COALESCE(m.msgid, m.id) END) AS unread
    FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.list_unsubscribe IS NOT NULL AND {VISIBLE} AND COALESCE(f.role, '') NOT IN ('sent','drafts') GROUP BY m.from_email ORDER BY latest_date DESC LIMIT 500"), [])? {
        let email = gs(&sub, "email").to_string();
        // Çıkış hedefi de listeyle AYNI süzgeçten seçilir: spam/çöp/engelli postadaki (saldırganın yazabileceği) adres sunulmaz.
        let last = row(db, &format!("SELECT m.id, m.list_unsubscribe, m.list_unsubscribe_post FROM messages m JOIN folders f ON f.id = m.folder_id
      WHERE m.from_email = ? AND m.list_unsubscribe IS NOT NULL AND {VISIBLE} AND COALESCE(f.role, '') NOT IN ('sent','drafts') ORDER BY m.date DESC LIMIT 1"), [&email])?.unwrap_or_default();
        let lu = parse_list_unsubscribe(last["list_unsubscribe"].as_str(), if gb(&last, "list_unsubscribe_post") { "List-Unsubscribe=One-Click" } else { "" }).map(|lu| {
            let mut o = Obj::new();
            o.insert("message_id".into(), last["id"].clone());
            o.extend(lu.as_object().cloned().unwrap_or_default());
            J::Object(o)
        });
        let rule = rules.iter().find(|r| {
            let v: J = serde_json::from_str(gs(r, "rule")).unwrap_or(J::Null);
            v["category"] == "newsletter" && v["match"]["from"].as_str().unwrap_or("").to_lowercase() == email
        });
        sub.insert("unsubscribe".into(), lu.unwrap_or(J::Null));
        sub.insert("newsletter_rule_id".into(), rule.map(|r| r["id"].clone()).unwrap_or(J::Null));
        out.push(J::Object(sub));
    }
    Ok(J::Array(out))
}

// ---- ekler ----
const KINDS: [(&str, &[&str], &[&str]); 9] = [
    ("image", &["image/"], &["png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "svg"]),
    ("pdf", &["application/pdf"], &["pdf"]),
    ("document", &["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml", "application/vnd.oasis.opendocument.text", "text/plain", "application/rtf"], &["doc", "docx", "odt", "txt", "rtf", "md"]),
    ("spreadsheet", &["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml", "application/vnd.oasis.opendocument.spreadsheet", "text/csv"], &["xls", "xlsx", "ods", "csv"]),
    ("presentation", &["application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml"], &["ppt", "pptx", "odp", "key"]),
    ("archive", &["application/zip", "application/x-7z", "application/x-rar", "application/gzip", "application/x-tar"], &["zip", "7z", "rar", "gz", "tar"]),
    ("audio", &["audio/"], &["mp3", "wav", "m4a", "ogg", "flac"]),
    ("video", &["video/"], &["mp4", "mov", "mkv", "webm", "avi"]),
    ("calendar", &["text/calendar"], &["ics"]),
];
pub fn kind_of(filename: &str, mime: &str) -> &'static str {
    let ext = re!(r"(?i)\.([a-z0-9]+)$").captures(filename).map(|c| c[1].to_lowercase()).unwrap_or_default();
    let mt = mime.to_lowercase();
    // Uzantı önce: postalar eki sık sık application/octet-stream diye yollar.
    KINDS.iter().find(|k| k.2.contains(&ext.as_str())).or_else(|| KINDS.iter().find(|k| k.1.iter().any(|p| mt.starts_with(p)))).map(|k| k.0).unwrap_or("other")
}

pub fn list_attachments(db: &Connection, q: &HashMap<String, String>) -> Res<J> {
    let p = |k: &str| q.get(k).map(|s| s.as_str()).filter(|s| !s.is_empty());
    let kind = p("type");
    if kind.is_some_and(|t| t != "other" && !KINDS.iter().any(|k| k.0 == t)) {
        return Err(bad(format!("type şunlardan biri olmalı: {}, other", KINDS.iter().map(|k| k.0).collect::<Vec<_>>().join(", "))));
    }
    let (mut wh, mut args): (Vec<String>, Vec<Sql>) = (vec!["a.inline = 0".into(), VISIBLE.into()], vec![]);
    if let Some(s) = p("q") {
        let like = format!("%{}%", re!(r"[\\%_]").replace_all(&s.to_lowercase(), r"\$0"));
        wh.push(r"(lower(a.filename) LIKE ? ESCAPE '\' OR lower(m.subject) LIKE ? ESCAPE '\' OR lower(m.from_name) LIKE ? ESCAPE '\' OR lower(m.from_email) LIKE ? ESCAPE '\')".into());
        args.extend(std::iter::repeat_n(Sql::Text(like), 4));
    }
    if let Some(f) = p("from") {
        wh.push("m.from_email = ?".into());
        args.push(Sql::Text(f.to_lowercase()));
    }
    if let Some(a) = p("account_id") {
        wh.push("m.account_id = ?".into());
        args.push(Sql::Integer(int_param(a, "account_id")?));
    }
    if let Some((d, i)) = p("cursor").and_then(|c| c.split_once(':')).and_then(|(d, i)| Some((safe_int_f(str_num(d))?, safe_int_f(str_num(i))?))) {
        wh.push("(m.date < ? OR (m.date = ? AND a.id < ?))".into());
        args.extend([Sql::Integer(d), Sql::Integer(d), Sql::Integer(i)]);
    }
    let lim = page_size(p("limit"), 50, 200) as usize;
    // Tür süzgeci uzantı/MIME'dan hesaplanır; SQL'de değil burada süzülür.
    let all = rows(db, &format!("SELECT a.id, a.filename, a.mime, a.size, a.content IS NULL AND a.part IS NOT NULL AS remote, m.id AS message_id, m.thread_id, m.account_id,
      m.subject, m.from_name, m.from_email, m.date
    FROM attachments a JOIN messages m ON m.id = a.message_id JOIN folders f ON f.id = m.folder_id
    WHERE {} ORDER BY m.date DESC, a.id DESC", wh.join(" AND ")), params_from_iter(args))?;
    let (mut out, mut next) = (Vec::new(), J::Null);
    for r in all.iter().filter(|r| kind.is_none_or(|t| kind_of(gs(r, "filename"), gs(r, "mime")) == t)) {
        if out.len() == lim {
            next = out.last().map(|l: &J| json!(format!("{}:{}", l["date"], l["id"]))).unwrap_or(J::Null);
            break;
        }
        out.push(json!({ "id": r["id"], "filename": r["filename"], "mime": r["mime"], "size": r["size"], "type": kind_of(gs(r, "filename"), gs(r, "mime")),
            "state": if gb(r, "remote") { "remote" } else { "ready" }, "url": format!("/api/attachments/{}", r["id"]),
            "message_id": r["message_id"], "thread_id": r["thread_id"], "account_id": r["account_id"], "subject": r["subject"],
            "from": { "name": r["from_name"], "email": r["from_email"] }, "date": r["date"] }));
    }
    Ok(json!({ "attachments": out, "next_cursor": next }))
}

/// Uzak ekin içeriğini getirir: demo'da taklit (8 adım, sahte gecikme), demo dışında posta sunucusundan (BODY.PEEK).
async fn fetch_remote(app: &Arc<App>, id: i64, a: &Obj) -> Result<Vec<u8>, String> {
    let (part, size) = (gs(a, "part").to_string(), gi(a, "size"));
    let progress = |app: &App, n: usize| app.emit(&app.db(), "attachment", json!({ "id": id, "state": "downloading", "received": n, "size": size }));
    let Some(backend) = app.backend(gi(a, "account_id")) else {
        let (mut content, mut last) = (Vec::new(), 0);
        for chunk in crate::outbox::demo_part_chunks(&part) {
            tokio::time::sleep(std::time::Duration::from_millis(app.opts.demo_delay_ms.unwrap_or(250))).await;
            content.extend(chunk);
            if now_ms() - last > 500 {
                last = now_ms();
                progress(app, content.len());
            }
        }
        return Ok(content);
    };
    let mut c = backend.client(app).await.map_err(|e| e.code)?;
    let app2 = app.clone();
    c.fetch_part(gs(a, "path"), gi(a, "uid") as u32, &part, move |n| progress(&app2, n as usize)).await
        .map_err(|e| if e.kind == kumru_mail::ErrorKind::NotFound { "attachment_gone".to_string() } else { "download_failed".to_string() })
}

/// Ek içeriği. Uzak (tembel) ek ise önce indirilir, saklanır; aynı ek için eşzamanlı istekler tek indirmeyi paylaşır.
/// İlerleme "attachment" olayıyla yayılır.
pub async fn load_attachment(app: &Arc<App>, id: i64) -> Res<(String, Vec<u8>)> {
    let wait = {
        let db = app.db();
        let a = row(&db, "SELECT a.id, a.filename, a.size, a.content IS NOT NULL AS has, a.part, m.uid, m.account_id, f.path FROM attachments a JOIN messages m ON m.id = a.message_id
      JOIN folders f ON f.id = m.folder_id WHERE a.id = ?", [id])?.ok_or_else(|| err(404, "not_found", "ek yok"))?;
        if gb(&a, "has") || gs(&a, "part").is_empty() {
            return Ok((gs(&a, "filename").to_string(), blob(&db, "SELECT content FROM attachments WHERE id = ?", [id])?.unwrap_or_default()));
        }
        let mut loading = app.loading.lock().expect("kilit");
        match loading.get(&id) {
            Some(tx) => Some(tx.subscribe()),
            None => {
                if a["uid"].is_null() && !app.demo {
                    return Err(err(409, "attachment_unavailable", "Ek şu an indirilemiyor (posta taşınmış olabilir); eşitlemeden sonra yeniden deneyin"));
                }
                let (tx, rx) = tokio::sync::broadcast::channel(1);
                loading.insert(id, tx);
                app.emit(&db, "attachment", json!({ "id": id, "state": "downloading", "received": 0, "size": a["size"] }));
                let app = app.clone();
                tokio::spawn(async move {
                    let got = fetch_remote(&app, id, &a).await;
                    let db = app.db();
                    let r = got.and_then(|content| {
                        exec(&db, "UPDATE attachments SET content = ?, size = ? WHERE id = ?", params![content, content.len() as i64, id]).map(|_| content.len()).map_err(|_| "download_failed".to_string())
                    });
                    match &r {
                        Ok(n) => app.emit(&db, "attachment", json!({ "id": id, "state": "ready", "size": n })),
                        Err(code) => app.emit(&db, "attachment", json!({ "id": id, "state": "failed", "error": code })),
                    }
                    if let Some(tx) = app.loading.lock().expect("kilit").remove(&id) {
                        let _ = tx.send(r.map(|_| ()).map_err(|_| err(502, "attachment_download_failed", "Ek posta sunucusundan indirilemedi")));
                    }
                });
                Some(rx)
            }
        }
    };
    if let Some(mut rx) = wait {
        rx.recv().await.map_err(|_| err(502, "attachment_download_failed", "Ek posta sunucusundan indirilemedi"))??;
    }
    let db = app.db();
    let name = row(&db, "SELECT filename FROM attachments WHERE id = ?", [id])?.map(|r| gs(&r, "filename").to_string()).unwrap_or_default();
    Ok((name, blob(&db, "SELECT content FROM attachments WHERE id = ?", [id])?.unwrap_or_default()))
}

// ---- .eml ----
// Ham kaynak yerelde saklanmaz. Sunucudaki posta (uid'li) için özgün kaynak IMAP'ten alınır; sunucuda olmayan posta (demo, henüz
// eşitlenmemiş gönderi) saklanan alanlardan yeniden kurulur.
fn hdr(s: &str) -> String {
    let s = s.replace(['\r', '\n'], " ");
    if s.is_ascii() { s } else { format!("=?UTF-8?B?{}?=", b64(s.as_bytes())) }
}
fn addr_line(json: &str) -> String {
    parse_arr(json).iter().map(|a| {
        let (n, e) = (a["name"].as_str().unwrap_or(""), a["email"].as_str().unwrap_or("").replace(['\r', '\n', '<', '>'], ""));
        if n.is_empty() { e } else { format!("\"{}\" <{e}>", hdr(&n.replace(['"', '\\'], ""))) }
    }).collect::<Vec<_>>().join(", ")
}
fn b64_lines(data: &[u8]) -> String {
    b64(data).as_bytes().chunks(76).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("\r\n")
}
fn part(ctype: &str, extra: &str, data: &[u8]) -> String {
    format!("Content-Type: {ctype}\r\nContent-Transfer-Encoding: base64\r\n{extra}\r\n{}\r\n", b64_lines(data))
}
fn multipart(kind: &str, parts: &[String]) -> String {
    let b = format!("kumru-{}", hex(&random(12)));
    format!("Content-Type: multipart/{kind}; boundary=\"{b}\"\r\n\r\n{}--{b}--\r\n", parts.iter().map(|p| format!("--{b}\r\n{p}")).collect::<String>())
}
fn eml_name(subject: &str) -> String {
    let clean = re!(r#"[\\/:*?"<>|\x00-\x1f]+"#).replace_all(Some(subject).filter(|s| !s.is_empty()).unwrap_or("posta"), " ");
    let clean = re!(r"\s+").replace_all(&clean, " ");
    format!("{}.eml", Some(cut(clean.trim(), 80)).filter(|s| !s.is_empty()).unwrap_or("posta"))
}
pub async fn eml_of(app: &Arc<App>, id: i64) -> Res<(String, Vec<u8>)> {
    let m = row(&app.db(), "SELECT m.id, m.subject, m.uid, m.account_id, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?", [id])?.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    if let (Some(uid), Some(b)) = (gio(&m, "uid"), app.backend(gi(&m, "account_id"))) {
        let raw = match b.client(app).await {
            Ok(mut c) => c.fetch_source(gs(&m, "path"), uid as u32).await.ok().flatten(),
            Err(_) => None,
        };
        return Ok((eml_name(gs(&m, "subject")), raw.ok_or_else(|| err(502, "eml_unavailable", "Postanın kaynağı posta sunucusundan alınamadı"))?));
    }
    let db = app.db();
    rebuild_eml(&db, id)
}
fn rebuild_eml(db: &Connection, id: i64) -> Res<(String, Vec<u8>)> {
    let m = row(db, "SELECT * FROM messages WHERE id = ?", [id])?.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    let name = eml_name(gs(&m, "subject"));
    let mut body = part("text/plain; charset=utf-8", "", gs(&m, "text").as_bytes());
    if !gs(&m, "html").is_empty() {
        body = multipart("alternative", &[body, part("text/html; charset=utf-8", "", gs(&m, "html").as_bytes())]);
    }
    let atts = rows(db, "SELECT id, filename, mime, cid FROM attachments WHERE message_id = ? AND content IS NOT NULL", [id])?;
    if !atts.is_empty() {
        let mut parts = vec![body];
        for a in &atts {
            let (fname, mime) = (gs(a, "filename"), gs(a, "mime").replace(['\r', '\n'], " "));
            let mut extra = format!("Content-Disposition: attachment; filename*=UTF-8''{}\r\n", enc_uri(fname));
            if !gs(a, "cid").is_empty() {
                extra.push_str(&format!("Content-ID: <{}>\r\n", gs(a, "cid").replace(['\r', '\n', '<', '>'], "")));
            }
            parts.push(part(&mime, &extra, &blob(db, "SELECT content FROM attachments WHERE id = ?", [gi(a, "id")])?.unwrap_or_default()));
        }
        body = multipart("mixed", &parts);
    }
    let date = chrono::DateTime::from_timestamp_millis(gi(&m, "date")).map(|d| d.format("%a, %d %b %Y %H:%M:%S +0000").to_string()).unwrap_or_default();
    let mut head = format!("From: {}\r\nTo: {}\r\n", addr_line(&json!([{ "name": m["from_name"], "email": m["from_email"] }]).to_string()), addr_line(gs(&m, "to_json")));
    if !parse_arr(gs(&m, "cc_json")).is_empty() {
        head.push_str(&format!("Cc: {}\r\n", addr_line(gs(&m, "cc_json"))));
    }
    head.push_str(&format!("Subject: {}\r\nDate: {date}\r\n", hdr(gs(&m, "subject"))));
    if !gs(&m, "msgid").is_empty() {
        head.push_str(&format!("Message-ID: {}\r\n", gs(&m, "msgid").replace(['\r', '\n'], "")));
    }
    head.push_str("X-Kumru-Reconstructed: yes\r\nMIME-Version: 1.0\r\n");
    Ok((name, format!("{head}{body}").into_bytes()))
}

// ---- küçük CRUD tabloları (şablon, kayıtlı arama); tablo ve sütun adları sabit listeden ----
pub struct Crud {
    pub table: &'static str,
    pub key: &'static str,
    /// (alan, en çok karakter, zorunlu mu)
    pub fields: &'static [(&'static str, usize, bool)],
}
pub const TEMPLATES: Crud = Crud { table: "templates", key: "templates", fields: &[("name", 100, true), ("subject", 300, false), ("text", 20000, false)] };
pub const SEARCHES: Crud = Crud { table: "saved_searches", key: "searches", fields: &[("name", 100, true), ("query", 500, true)] };

impl Crud {
    fn read(&self, b: &Obj, partial: bool) -> Res<Vec<(&'static str, String)>> {
        let mut out = Vec::new();
        for (f, max, required) in self.fields {
            if partial && !b.contains_key(*f) {
                continue;
            }
            let v = match g(b, f) {
                J::Null => "",
                J::String(s) if s.encode_utf16().count() <= *max => s.as_str(),
                _ => return Err(bad(format!("{f} en çok {max} karakterlik metin olmalı"))),
            };
            if v.is_empty() && *required {
                return Err(bad(format!("{f} gerekli")));
            }
            out.push((*f, v.to_string()));
        }
        Ok(out)
    }
    fn one(&self, db: &Connection, id: i64) -> Res<J> {
        Ok(row(db, &format!("SELECT * FROM {} WHERE id = ?", self.table), [id])?.map(J::Object).unwrap_or(J::Null))
    }
    pub fn list(&self, db: &Connection) -> Res<J> {
        let all: Vec<J> = rows(db, &format!("SELECT * FROM {} ORDER BY id", self.table), [])?.into_iter().map(J::Object).collect();
        Ok(json!({ self.key: all }))
    }
    pub fn create(&self, app: &App, db: &Connection, b: &Obj) -> Res<J> {
        let v = self.read(b, false)?;
        if int(db, &format!("SELECT COUNT(*) n FROM {}", self.table), [])? >= 200 {
            return Err(bad("En çok 200 kayıt saklanabilir"));
        }
        let cols: Vec<&str> = v.iter().map(|x| x.0).collect();
        let mut args: Vec<Sql> = v.iter().map(|x| Sql::Text(x.1.clone())).collect();
        args.push(Sql::Integer(now_ms()));
        let id = insert(db, &format!("INSERT INTO {} ({}, created_at) VALUES ({})", self.table, cols.join(", "), ph(cols.len() + 1)), params_from_iter(args))?;
        app.emit(db, "settings", json!({}));
        self.one(db, id)
    }
    pub fn update(&self, app: &App, db: &Connection, id: &str, b: &Obj) -> Res<J> {
        let (id, v) = (int_param(id, "id")?, self.read(b, true)?);
        if !exists(db, &format!("SELECT 1 FROM {} WHERE id = ?", self.table), [id])? {
            return Err(err(404, "not_found", "kayıt yok"));
        }
        for (f, val) in v {
            exec(db, &format!("UPDATE {} SET {f} = ? WHERE id = ?", self.table), params![val, id])?;
        }
        app.emit(db, "settings", json!({}));
        self.one(db, id)
    }
    pub fn delete(&self, app: &App, db: &Connection, id: &str) -> Res<J> {
        exec(db, &format!("DELETE FROM {} WHERE id = ?", self.table), [int_param(id, "id")?])?;
        app.emit(db, "settings", json!({}));
        Ok(json!({ "ok": true }))
    }
}
