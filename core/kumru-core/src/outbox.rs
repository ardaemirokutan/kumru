// Gönderim kuyruğu (gönderimi geri al + zamanlanmış gönderim), taslaklar, yüklemeler, yanıt/ilet ön doldurma. Node karşılığı: src/outbox.js.
// Demo'da gönderim yereldir: posta "Gönderilenler"e yazılır, ağa çıkılmaz. Demo dışında hesabın arka ucu SMTP ile gönderir.
use crate::app::App;
use crate::db::*;
use crate::mail::ensure_role_folder;
use crate::re;
use crate::store::{ingest, message_refs, Addr, NewAttachment, NewMessage};
use crate::util::*;
use rusqlite::{params, Connection};
use serde_json::json;
use std::sync::Arc;

const EMAIL: &str = r#"^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$"#;

/// "Ad <a@b>, c@d; ..." -> adresler. Tırnak içindeki ayraçlar bölmez.
// shortcut: RFC 5322 grup sözdizimi ve yorumlar ayrıştırılmaz; MIME kitaplığı gelince (aşama 2) onun ayrıştırıcısına geçilir.
fn split_addresses(s: &str) -> Vec<Addr> {
    let (mut out, mut cur, mut quoted, mut angle) = (Vec::new(), String::new(), false, false);
    let mut flush = |cur: &mut String| {
        let t = cur.trim().to_string();
        cur.clear();
        if t.is_empty() {
            return;
        }
        let a = match (t.rfind('<'), t.rfind('>')) {
            (Some(i), Some(j)) if i < j => Addr { name: t[..i].trim().trim_matches('"').replace("\\\"", "\"").trim().to_string(), email: t[i + 1..j].trim().to_string() },
            _ if t.contains('@') && !t.contains(char::is_whitespace) => Addr { name: String::new(), email: t },
            _ => Addr { name: t, email: String::new() },
        };
        out.push(a);
    };
    for c in s.chars() {
        match c {
            '"' => { quoted = !quoted; cur.push(c); }
            '<' if !quoted => { angle = true; cur.push(c); }
            '>' if !quoted => { angle = false; cur.push(c); }
            ',' | ';' if !quoted && !angle => flush(&mut cur),
            _ => cur.push(c),
        }
    }
    flush(&mut cur);
    out
}

pub fn parse_address_list(v: &J) -> Res<Vec<Addr>> {
    let list: Vec<&J> = match v { J::Array(a) => a.iter().collect(), x if truthy(x) => vec![x], _ => vec![] };
    let mut out = Vec::new();
    for item in list {
        match item {
            J::Object(o) => out.push(Addr { name: js_str(g(o, "name")), email: js_str(g(o, "email")).trim().to_string() }),
            x => out.extend(split_addresses(&js_str(x))),
        }
    }
    for a in &out {
        if !re!(EMAIL).is_match(&a.email) || a.name.contains(['\r', '\n']) {
            return Err(err(400, "bad_address", format!("Geçersiz adres: {}", if a.email.is_empty() { &a.name } else { &a.email })));
        }
    }
    Ok(out)
}
fn addrs_j(a: &[Addr]) -> J {
    J::Array(a.iter().map(|x| json!({ "name": x.name, "email": x.email })).collect())
}
fn addrs_from(v: &J) -> Vec<Addr> {
    v.as_array().map(|a| a.iter().map(|x| Addr { name: x["name"].as_str().unwrap_or("").into(), email: x["email"].as_str().unwrap_or("").into() }).collect()).unwrap_or_default()
}

fn account(db: &Connection, id: &J) -> Res<Obj> {
    let a = match safe_int(id) { Some(i) => row(db, "SELECT * FROM accounts WHERE id = ?", [i])?, None => None };
    a.ok_or_else(|| bad("account_id geçersiz"))
}
fn id_array(v: &J) -> Vec<i64> {
    v.as_array().map(|a| a.iter().map(|x| safe_int(x).unwrap_or(-1)).collect()).unwrap_or_default()
}

fn normalize(db: &Connection, p: &Obj) -> Res<Obj> {
    let acc = account(db, g(p, "account_id"))?;
    let (to, cc, bcc) = (parse_address_list(g(p, "to"))?, parse_address_list(g(p, "cc"))?, parse_address_list(g(p, "bcc"))?);
    if to.is_empty() && cc.is_empty() && bcc.is_empty() {
        return Err(bad("En az bir alıcı gerekli"));
    }
    for k in ["subject", "text", "html"] {
        if !g(p, k).is_null() && !g(p, k).is_string() {
            return Err(bad(format!("{k} metin olmalı")));
        }
    }
    let (uploads, fwd) = (id_array(g(p, "attachments")), id_array(g(p, "forward_attachment_ids")));
    for id in &uploads {
        if !exists(db, "SELECT 1 FROM uploads WHERE id = ?", [id])? { return Err(bad(format!("upload {id} yok"))); }
    }
    for id in &fwd {
        if !exists(db, "SELECT 1 FROM attachments WHERE id = ?", [id])? { return Err(bad(format!("ek {id} yok"))); }
    }
    let remind = match g(p, "remind_days") {
        J::Null => J::Null,
        v => json!(safe_int(v).filter(|n| (1..=60).contains(n)).ok_or_else(|| bad("remind_days 1-60 arası tam sayı olmalı"))?),
    };
    let (mut in_reply_to, mut references, mut reply_id) = (J::Null, Vec::new(), J::Null);
    if truthy(g(p, "reply_to_message_id")) {
        let m = match safe_int(g(p, "reply_to_message_id")) { Some(i) => row(db, "SELECT id, msgid FROM messages WHERE id = ?", [i])?, None => None }.ok_or_else(|| bad("reply_to_message_id geçersiz"))?;
        reply_id = m["id"].clone();
        if gb(&m, "msgid") {
            in_reply_to = m["msgid"].clone();
            references = message_refs(db, gi(&m, "id"))?.into_iter().filter(|r| r != gs(&m, "msgid")).collect();
            references.push(gs(&m, "msgid").to_string());
        }
    }
    let html = Some(gs(p, "html")).filter(|h| !h.is_empty());
    Ok(json!({
        "account_id": acc["id"], "to": addrs_j(&to), "cc": addrs_j(&cc), "bcc": addrs_j(&bcc), "subject": gs(p, "subject"), "text": gs(p, "text"), "html": html,
        "attachments": uploads, "forward_attachment_ids": fwd, "reply_to_message_id": reply_id, "in_reply_to": in_reply_to, "references": references, "remind_days": remind,
    }).as_object().cloned().unwrap_or_default())
}

pub fn queue_send(app: &App, db: &Connection, p: &Obj) -> Res<J> {
    let data = normalize(db, p)?;
    let undo_sec = gi(&crate::settings::get(app, db)?, "undo_send_seconds");
    let mut send_at = match g(p, "send_at") {
        J::Null => now_ms() + undo_sec * 1000,
        v => safe_int(v).ok_or_else(|| bad("send_at ms cinsinden zaman olmalı"))?,
    };
    send_at = send_at.max(now_ms());
    let id = tx(db, || {
        if truthy(g(p, "draft_id")) {
            exec(db, "DELETE FROM drafts WHERE id = ?", [jsql(&json!(safe_int(g(p, "draft_id"))))])?;
        }
        insert(db, "INSERT INTO outbox (account_id, data, send_at, status, created_at) VALUES (?, ?, ?, 'queued', ?)", params![gi(&data, "account_id"), J::Object(data.clone()).to_string(), send_at, now_ms()])
    })?;
    app.emit(db, "outbox", json!({ "id": id, "status": "queued" }));
    Ok(json!({ "id": id, "send_at": send_at, "status": "queued" }))
}

// Arayüzün ek adlarını gösterebilmesi için yükleme bilgisi (silinmiş yüklemeler listede yer almaz).
fn attachment_files(db: &Connection, ids: &J) -> Res<Vec<Obj>> {
    let mut out = Vec::new();
    for id in id_array(ids) {
        out.extend(row(db, "SELECT id, filename, size, mime FROM uploads WHERE id = ?", [id])?);
    }
    Ok(out)
}
fn parse_obj(s: &str) -> Obj {
    serde_json::from_str::<J>(s).ok().and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

pub fn list_outbox(db: &Connection) -> Res<J> {
    let mut out = Vec::new();
    for r in rows(db, "SELECT * FROM outbox WHERE status IN ('queued','sending','failed') ORDER BY send_at", [])? {
        let d = parse_obj(gs(&r, "data"));
        out.push(json!({ "id": r["id"], "account_id": r["account_id"], "send_at": r["send_at"], "status": r["status"], "error": r["error"], "to": d.get("to"), "subject": d.get("subject"),
            "attachment_files": attachment_files(db, g(&d, "attachments"))? }));
    }
    Ok(J::Array(out))
}

// İptal = "gönderimi geri al" / zamanlamayı kaldır. Posta taslak olarak geri gelir.
pub fn cancel_outbox(app: &App, db: &Connection, id: &str) -> Res<J> {
    let r = match safe_int_f(str_num(id)) { Some(i) => row(db, "SELECT * FROM outbox WHERE id = ?", [i])?, None => None }.ok_or_else(|| err(404, "not_found", "kuyrukta yok"))?;
    if !["queued", "failed"].contains(&gs(&r, "status")) {
        return Err(err(409, "too_late", "Posta gönderildi ya da gönderiliyor"));
    }
    let draft_id = tx(db, || {
        exec(db, "DELETE FROM outbox WHERE id = ?", [gi(&r, "id")])?;
        insert(db, "INSERT INTO drafts (account_id, data, updated_at) VALUES (?, ?, ?)", params![gi(&r, "account_id"), gs(&r, "data"), now_ms()])
    })?;
    app.emit(db, "outbox", json!({ "id": r["id"], "status": "cancelled" }));
    Ok(json!({ "ok": true, "draft_id": draft_id }))
}

// Yükleme, onu kullanan başka bir kuyruk kaydı ya da taslak varken silinmez.
fn upload_in_use(db: &Connection, id: i64) -> Res<bool> {
    for table in ["outbox", "drafts"] {
        for r in rows(db, &format!("SELECT data FROM {table}"), [])? { // tablo adı sabit listeden
            if id_array(g(&parse_obj(gs(&r, "data")), "attachments")).contains(&id) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Demo'daki uzak ek taklidi: parça adı "demo:<bayt>"; içerik üretilir (Node'daki demoBackend.fetchPart ile aynı baytlar).
pub fn demo_part_chunks(part: &str) -> Vec<Vec<u8>> {
    let size = part.split(':').nth(1).and_then(|s| s.parse::<usize>().ok()).filter(|n| *n > 0).unwrap_or(1024);
    (1..=8).map(|i| {
        let n = if i == 8 { size - (size / 8) * 7 } else { size / 8 };
        b"kumru demo dosyasi ".iter().cycle().take(n).copied().collect()
    }).collect()
}

fn uuid4() -> String {
    let mut b = random(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex(&b);
    format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}

/// Kuyruk kaydını yerelde "gönderir" (demo): Gönderilenler kopyası için ayrıştırılmış postayı kurar. -> (posta, Message-ID)
fn build_message(db: &Connection, data: &Obj, now: i64) -> Res<NewMessage> {
    let acc = account(db, g(data, "account_id"))?;
    let domain = gs(&acc, "email").split('@').nth(1).unwrap_or("localhost").to_string();
    // Ek kaybolduysa posta eksik gitmesin: gönderimden önce dur.
    let missing = || err(500, "attachment_missing", "attachment_missing");
    let mut atts = Vec::new();
    for id in id_array(g(data, "forward_attachment_ids")) {
        // İletilen ek henüz indirilmemişse (tembel ek) önce çekilir.
        if let Some(a) = row(db, "SELECT part, content IS NULL AS empty FROM attachments WHERE id = ?", [id])? {
            if gb(&a, "empty") && gb(&a, "part") {
                let content = demo_part_chunks(gs(&a, "part")).concat();
                exec(db, "UPDATE attachments SET content = ?, size = ? WHERE id = ?", params![content, content.len() as i64, id])?;
            }
        }
    }
    for (table, key) in [("uploads", "attachments"), ("attachments", "forward_attachment_ids")] {
        for id in id_array(g(data, key)) {
            let a = row(db, &format!("SELECT filename, mime FROM {table} WHERE id = ?"), [id])?.ok_or_else(missing)?; // tablo adı sabit
            let content = blob(db, &format!("SELECT content FROM {table} WHERE id = ?"), [id])?.unwrap_or_default();
            atts.push(NewAttachment { filename: gs(&a, "filename").into(), mime: gs(&a, "mime").into(), size: content.len() as i64, content: Some(content), ..Default::default() });
        }
    }
    let text = gs(data, "text");
    Ok(NewMessage {
        account_id: gi(&acc, "id"), msgid: Some(format!("<{}@{domain}>", uuid4())), in_reply_to: data.get("in_reply_to").and_then(|v| v.as_str()).map(String::from),
        references: g(data, "references").as_array().map(|a| a.iter().filter_map(|r| r.as_str().map(String::from)).collect()).unwrap_or_default(),
        subject: gs(data, "subject").into(), from: Addr { name: gs(&acc, "name").into(), email: gs(&acc, "email").to_lowercase() },
        to: lower(addrs_from(g(data, "to"))), cc: lower(addrs_from(g(data, "cc"))), date: now / 1000 * 1000,
        // Node'da gövde MIME'dan geri okunur; düz metin sonuna satır sonu eklenmiş gelir.
        text: if text.is_empty() || text.ends_with('\n') { text.to_string() } else { format!("{text}\n") },
        html: data.get("html").and_then(|v| v.as_str()).map(String::from), attachments: atts, seen: true, ..Default::default()
    })
}
fn lower(mut v: Vec<Addr>) -> Vec<Addr> {
    for a in &mut v {
        a.email = a.email.to_lowercase();
    }
    v
}

/// Kuyruk kaydından ham postayı kurar (gerçek gönderim). -> (ham posta, zarf alıcıları, Message-ID)
fn build_raw(db: &Connection, data: &Obj, now: i64) -> Res<(Vec<u8>, String, Vec<String>, String)> {
    let acc = account(db, g(data, "account_id"))?;
    let domain = gs(&acc, "email").split('@').nth(1).unwrap_or("localhost").to_string();
    // Ek kaybolduysa posta eksik gitmesin: gönderimden önce dur.
    let missing = || err(500, "attachment_missing", "attachment_missing");
    let mut files = Vec::new();
    for (table, key) in [("uploads", "attachments"), ("attachments", "forward_attachment_ids")] {
        for id in id_array(g(data, key)) {
            let a = row(db, &format!("SELECT filename, mime FROM {table} WHERE id = ?"), [id])?.ok_or_else(missing)?; // tablo adı sabit
            let content = blob(db, &format!("SELECT content FROM {table} WHERE id = ?"), [id])?.unwrap_or_default();
            files.push(crate::mime::File { filename: gs(&a, "filename").into(), mime: gs(&a, "mime").into(), content });
        }
    }
    let message_id = format!("<{}@{domain}>", uuid4());
    let (to, cc, bcc) = (addrs_from(g(data, "to")), addrs_from(g(data, "cc")), addrs_from(g(data, "bcc")));
    let references: Vec<String> = g(data, "references").as_array().map(|a| a.iter().filter_map(|r| r.as_str().map(String::from)).collect()).unwrap_or_default();
    let raw = crate::mime::build(&crate::mime::Outgoing {
        from: Addr { name: gs(&acc, "name").into(), email: gs(&acc, "email").into() }, to: &to, cc: &cc, subject: gs(data, "subject"), text: gs(data, "text"),
        html: data.get("html").and_then(|v| v.as_str()), message_id: &message_id, in_reply_to: data.get("in_reply_to").and_then(|v| v.as_str()), references: &references, date_ms: now, files,
    });
    let mut rcpt: Vec<String> = Vec::new();
    for a in to.iter().chain(&cc).chain(&bcc) {
        if !rcpt.iter().any(|x| x.eq_ignore_ascii_case(&a.email)) {
            rcpt.push(a.email.clone());
        }
    }
    Ok((raw, gs(&acc, "email").to_string(), rcpt, message_id))
}

/// Tek kuyruk kaydını gönderir. Err: kayıt "failed" olur (posta GİTMEDİ). Ok: gitti (kısmi ret dahil).
async fn send_one(app: &Arc<App>, r: &Obj, data: &Obj, now: i64) -> Res<()> {
    let (id, account_id) = (gi(r, "id"), gi(r, "account_id"));
    let backend = app.backend(account_id);
    // İletilen ek henüz indirilmemişse (tembel ek) önce posta sunucusundan çekilir.
    for att in id_array(g(data, "forward_attachment_ids")) {
        if backend.is_some() && exists(&app.db(), "SELECT 1 FROM attachments WHERE id = ?", [att])? {
            crate::extras::load_attachment(app, att).await?;
        }
    }
    // (Gönderilenler kopyası, Message-ID, reddedilen alıcılar, ham posta)
    let (mut copy, msgid, rejected, raw): (Option<NewMessage>, String, Vec<String>, Vec<u8>) = match &backend {
        None => {
            let m = build_message(&app.db(), data, now)?;
            let msgid = m.msgid.clone().unwrap_or_default();
            (Some(m), msgid, vec![], vec![])
        }
        Some(b) => {
            let (raw, from, rcpt, msgid) = build_raw(&app.db(), data, now)?;
            // Sunucu bazı alıcıları reddedip postayı yine de kabul edebilir (kısmi teslim).
            let rejected = b.send(app, &raw, &from, rcpt).await.map_err(|e| err(502, &e.code, format!("{} {}", e.message, e.detail).trim().to_string()))?;
            (None, msgid, rejected.into_iter().map(|x| x.to_lowercase()).collect(), raw)
        }
    };
    {
        let db = app.db();
        for a in ["to", "cc", "bcc"].iter().flat_map(|k| addrs_from(g(data, k))) {
            if !rejected.contains(&a.email.to_lowercase()) {
                exec(&db, "INSERT INTO contacts (email, sent_to) VALUES (?, 1) ON CONFLICT(email) DO UPDATE SET sent_to = 1", [a.email.to_lowercase()])?;
            }
        }
        // "Yanıt gelmezse hatırlat": gönderilen postanın Message-ID'siyle beklemeye alınır (mail.rs fire_reminders).
        if let Some(days) = gio(data, "remind_days").filter(|d| *d > 0) {
            exec(&db, "INSERT INTO reminders (account_id, msgid, subject, due_at, created_at) VALUES (?,?,?,?,?)", params![account_id, msgid, gs(data, "subject"), now + days * 86_400_000, now])?;
        }
        if let Some(rid) = gio(data, "reply_to_message_id") {
            exec(&db, "UPDATE messages SET answered = 1, needs_reply = 0 WHERE id = ?", [rid])?;
        }
    }
    // Posta gitti; Gönderilenler kopyası yazılamazsa kayıt "failed" olmamalı (yeniden deneme çift gönderir).
    let copied: Res<()> = async {
        let sent = ensure_role_folder(app, account_id, "sent").await?;
        if let Some(b) = &backend {
            // Gmail kendisi kaydeder (çift kopya olmasın): None. Diğerlerinde APPEND; uid sunucu bildirirse yazılır.
            if let Some(uid) = b.append_sent(app, gs(&sent, "path"), &raw).await.map_err(crate::backend::Fail::http)? {
                let seen = kumru_mail::Flags { seen: true, ..Default::default() };
                copy = Some(crate::backend::new_message(kumru_mail::parse_message(&raw, false), account_id, 0, uid, seen));
            }
        }
        if let Some(mut m) = copy.take() {
            m.folder_id = gi(&sent, "id");
            let db = app.db();
            ingest(app, &db, &m)?;
        }
        Ok(())
    }
    .await;
    if let Err(e) = copied {
        app.log(&format!("Gönderilenler kopyası yazılamadı (hesap {account_id}): {}", e.code));
    }
    let db = app.db();
    if rejected.is_empty() {
        exec(&db, "DELETE FROM outbox WHERE id = ?", [id])?;
        for up in id_array(g(data, "attachments")) {
            if !upload_in_use(&db, up)? {
                exec(&db, "DELETE FROM uploads WHERE id = ?", [up])?;
            }
        }
        app.emit(&db, "outbox", json!({ "id": id, "status": "sent" }));
    } else {
        // Kayıt kuyrukta kalır ama alıcıları yalnız reddedilenlerdir: "yeniden dene" kabul edenlere ikinci kez göndermez.
        let keep = |k: &str| J::Array(g(data, k).as_array().map(|l| l.iter().filter(|a| rejected.contains(&a["email"].as_str().unwrap_or("").to_lowercase())).cloned().collect()).unwrap_or_default());
        let error = format!("rejected: {}", rejected.join(", "));
        let error = cut(&error, 300);
        let mut d = data.clone();
        for k in ["to", "cc", "bcc"] {
            d.insert(k.into(), keep(k));
        }
        exec(&db, "UPDATE outbox SET status = 'failed', error = ?, data = ? WHERE id = ?", params![error, J::Object(d).to_string(), id])?;
        app.emit(&db, "outbox", json!({ "id": id, "status": "failed", "error": error, "rejected": rejected }));
    }
    app.emit(&db, "mail", json!({}));
    Ok(())
}

pub async fn process_outbox(app: &Arc<App>, now: i64) -> Res<()> {
    let _one = app.sending.lock().await;
    let due = rows(&app.db(), "SELECT * FROM outbox WHERE status = 'queued' AND send_at <= ? ORDER BY send_at", [now])?;
    for r in due {
        let id = gi(&r, "id");
        if app.is_closed() || exec(&app.db(), "UPDATE outbox SET status = 'sending' WHERE id = ? AND status = 'queued'", [id])? != 1 {
            continue;
        }
        let data = parse_obj(gs(&r, "data"));
        if let Err(e) = send_one(app, &r, &data, now).await {
            let msg = cut(&e.message, 300).to_string();
            let db = app.db();
            exec(&db, "UPDATE outbox SET status = 'failed', error = ? WHERE id = ?", params![msg, id])?;
            app.emit(&db, "outbox", json!({ "id": id, "status": "failed", "error": msg }));
            app.log(&format!("gönderim başarısız (outbox {id}): {}", e.code));
        }
    }
    Ok(())
}

pub fn retry_outbox(db: &Connection, id: &str) -> Res<J> {
    let n = match safe_int_f(str_num(id)) { Some(i) => exec(db, "UPDATE outbox SET status = 'queued', error = NULL, send_at = ? WHERE id = ? AND status = 'failed'", [now_ms(), i])?, None => 0 };
    if n == 0 {
        return Err(err(404, "not_found", "başarısız kuyruk kaydı yok"));
    }
    Ok(json!({ "ok": true }))
}

// ---- taslaklar (yalnız yerel) ----
pub fn save_draft(db: &Connection, id: Option<i64>, body: &Obj) -> Res<J> {
    let mut b = body.clone();
    let acc = g(body, "account_id").clone();
    b.insert("account_id".into(), acc.clone());
    let data = J::Object(b).to_string();
    if data.encode_utf16().count() > 2_000_000 {
        return Err(err(413, "too_large", "taslak çok büyük"));
    }
    if let Some(id) = id.filter(|i| *i != 0) {
        if exec(db, "UPDATE drafts SET data = ?, account_id = ?, updated_at = ? WHERE id = ?", params![data, jsql(&acc), now_ms(), id])? == 0 {
            return Err(err(404, "not_found", "taslak yok"));
        }
        return Ok(json!({ "id": id }));
    }
    Ok(json!({ "id": insert(db, "INSERT INTO drafts (account_id, data, updated_at) VALUES (?, ?, ?)", params![jsql(&acc), data, now_ms()])? }))
}
pub fn list_drafts(db: &Connection) -> Res<J> {
    let mut out = Vec::new();
    for d in rows(db, "SELECT * FROM drafts ORDER BY updated_at DESC", [])? {
        let data = parse_obj(gs(&d, "data"));
        let mut o = Obj::new();
        o.insert("id".into(), d["id"].clone());
        o.insert("updated_at".into(), d["updated_at"].clone());
        let files = attachment_files(db, g(&data, "attachments"))?;
        o.extend(data);
        o.insert("attachment_files".into(), json!(files));
        out.push(J::Object(o));
    }
    Ok(J::Array(out))
}

// ---- yüklemeler ----
pub fn save_upload(db: &Connection, filename: Option<&str>, mime: &str, content: &[u8]) -> Res<J> {
    let name = filename.filter(|f| !f.is_empty()).unwrap_or("ek").replace(['\r', '\n', '\\', '/'], "_");
    let name = cut(&name, 200);
    let mime = if mime.is_empty() { "application/octet-stream" } else { mime };
    let id = insert(db, "INSERT INTO uploads (filename, mime, size, content, created_at) VALUES (?, ?, ?, ?, ?)", params![name, cut(mime, 100), content.len() as i64, content, now_ms()])?;
    Ok(json!({ "id": id, "filename": name, "size": content.len(), "mime": mime }))
}

// ---- yanıt / ilet ön doldurma ----
pub fn compose_prefill(db: &Connection, mode: Option<&str>, message_id: Option<&str>, tz: Option<&str>) -> Res<J> {
    let m = match safe_int_f(message_id.map(str_num).unwrap_or(0.0)) { Some(i) => row(db, "SELECT * FROM messages WHERE id = ?", [i])?, None => None }.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    let acc = account(db, &m["account_id"])?;
    let mine = crate::store::my_emails(db)?;
    let reply_to = parse_arr(gs(&m, "reply_to_json"));
    let from_me = mine.contains(gs(&m, "from_email"));
    // tz: istemcinin Date#getTimezoneOffset() değeri (dakika). Sunucu saat dilimi tahmin etmez; verilmezse saat UTC diye etiketlenir.
    let off = match tz.filter(|t| !t.is_empty()) {
        None => None,
        Some(t) => Some(safe_int_f(str_num(t)).filter(|o| o.abs() <= 900).ok_or_else(|| bad("tz dakika cinsinden tam sayı olmalı"))?),
    };
    let when = format!("{}{}", &iso(gi(&m, "date") - off.unwrap_or(0) * 60000).replace('T', " ")[..16], if off.is_none() { " UTC" } else { "" });
    let (from_name, from_email, text, subject) = (gs(&m, "from_name"), gs(&m, "from_email"), gs(&m, "text"), gs(&m, "subject"));
    match mode.unwrap_or("") {
        mode @ ("reply" | "reply_all") => {
            let quote = format!("\n\n{when}, {} <{from_email}>:\n{}", if from_name.is_empty() { from_email } else { from_name }, text.split('\n').map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n"));
            let to = if from_me { parse_arr(gs(&m, "to_json")) } else if !reply_to.is_empty() { reply_to } else { vec![json!({ "name": from_name, "email": from_email })] };
            let mut cc = Vec::new();
            if mode == "reply_all" {
                let mut seen: Vec<String> = mine.iter().cloned().chain(to.iter().map(|a| a["email"].as_str().unwrap_or("").to_string())).collect();
                for a in parse_arr(gs(&m, "to_json")).into_iter().chain(parse_arr(gs(&m, "cc_json"))) {
                    let e = a["email"].as_str().unwrap_or("").to_string();
                    if !seen.contains(&e) {
                        seen.push(e);
                        cc.push(a);
                    }
                }
            }
            let subj = if re!(r"(?i)^(re|ynt|yanıt|aw|sv)\s*:\s*").is_match(subject) { subject.to_string() } else { format!("Re: {subject}") };
            Ok(json!({ "account_id": acc["id"], "to": to, "cc": cc, "bcc": [], "subject": subj, "text": quote, "reply_to_message_id": m["id"], "signature": acc["signature"], "quoted_date": m["date"] }))
        }
        "forward" => {
            let atts = rows(db, "SELECT id, filename, size FROM attachments WHERE message_id = ? AND inline = 0", [gi(&m, "id")])?;
            let head = format!("\n\n---------- İletilen ileti / Forwarded message ----------\nFrom: {from_name} <{from_email}>\nDate: {when}\nSubject: {subject}\n\n");
            let subj = if re!(r"(?i)^(fwd?|ilt|wg|tr)\s*:\s*").is_match(subject) { subject.to_string() } else { format!("Fwd: {subject}") };
            Ok(json!({ "account_id": acc["id"], "to": [], "cc": [], "bcc": [], "subject": subj, "text": format!("{head}{text}"), "forward_attachment_ids": atts.iter().map(|a| a["id"].clone()).collect::<Vec<_>>(),
                "forward_attachments": atts, "signature": acc["signature"], "quoted_date": m["date"] }))
        }
        _ => Err(bad("mode 'reply', 'reply_all' ya da 'forward' olmalı")),
    }
}
