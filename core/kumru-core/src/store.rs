// Yerel posta deposu: içeri alma (konuşma -> sınıflandırma -> screener -> FTS) ve okuma sorguları. Node karşılığı: src/store.js.
// Ham RFC 822 ayrıştırması (MIME) aşama 2'de bu modülün önüne eklenir; ingest() ayrıştırılmış postayı alır.
use crate::app::App;
use crate::authcheck::sender_warning;
use crate::classify::{classify, rule_matches, ClassifyIn, RuleView};
use crate::db::*;
use crate::html::{analyze_html, html_to_text, render_html, RenderOpts};
use crate::search::{fts_fold, page_size, parse_query};
use crate::unsubscribe::parse_list_unsubscribe;
use crate::util::*;
use crate::{re, settings};
use rusqlite::types::Value as Sql;
use rusqlite::{params, params_from_iter, Connection};
use serde_json::json;
use std::collections::{HashMap, HashSet};

pub fn my_emails(db: &Connection) -> Res<HashSet<String>> {
    Ok(rows(db, "SELECT lower(email) e FROM accounts", [])?.iter().map(|r| gs(r, "e").to_string()).collect())
}

fn find_thread(db: &Connection, account_id: i64, gm_thrid: Option<&str>, msgid: Option<&str>, refs: &[String]) -> Res<i64> {
    if let Some(g) = gm_thrid {
        if let Some(t) = row(db, "SELECT id FROM threads WHERE account_id = ? AND gm_thrid = ?", params![account_id, g])? {
            return Ok(gi(&t, "id"));
        }
        return insert(db, "INSERT INTO threads (account_id, gm_thrid) VALUES (?, ?)", params![account_id, g]);
    }
    let mut ids: Vec<i64> = Vec::new();
    let look: Vec<&str> = refs.iter().map(|s| s.as_str()).chain(msgid).filter(|s| !s.is_empty()).collect();
    if !look.is_empty() {
        let p: Vec<Sql> = std::iter::once(Sql::Integer(account_id)).chain(look.iter().map(|s| Sql::Text(s.to_string()))).collect();
        for r in rows(db, &format!("SELECT DISTINCT thread_id FROM messages WHERE account_id = ? AND msgid IN ({})", ph(look.len())), params_from_iter(p))? {
            ids.push(gi(&r, "thread_id"));
        }
    }
    if let Some(m) = msgid {
        for r in rows(db, "SELECT DISTINCT m.thread_id FROM msg_refs r JOIN messages m ON m.id = r.message_id WHERE r.account_id = ? AND r.ref = ?", params![account_id, m])? {
            ids.push(gi(&r, "thread_id"));
        }
    }
    ids.sort();
    ids.dedup();
    let Some((keep, rest)) = ids.split_first() else { return insert(db, "INSERT INTO threads (account_id) VALUES (?)", [account_id]) };
    for t in rest {
        exec(db, "UPDATE messages SET thread_id = ? WHERE thread_id = ?", [keep, t])?;
        exec(db, "DELETE FROM threads WHERE id = ?", [t])?;
    }
    Ok(*keep)
}

pub fn screen_for(app: &App, db: &Connection, from_email: &str, folder_role: Option<&str>, date: i64) -> Res<Option<&'static str>> {
    let c = row(db, "SELECT screen, sent_to FROM contacts WHERE email = ?", [from_email])?.unwrap_or_default();
    if gs(&c, "screen") == "blocked" {
        return Ok(Some("blocked"));
    }
    let s = settings::get(app, db)?;
    if folder_role != Some("inbox") || !gb(&s, "screener") || (date as f64) < js_num(g(&s, "screener_since")) {
        return Ok(None);
    }
    if gs(&c, "screen") == "accepted" || gb(&c, "sent_to") || my_emails(db)?.contains(from_email) || is_vip(app, db, from_email)? {
        return Ok(None);
    }
    Ok(Some("pending"))
}

pub fn user_rules(db: &Connection) -> Res<Vec<Obj>> {
    Ok(rows(db, "SELECT id, rule, created_at FROM rules WHERE enabled = 1 ORDER BY position, id", [])?.into_iter().map(|r| {
        let mut o = Obj::new();
        o.insert("id".into(), r["id"].clone());
        o.insert("created_at".into(), r["created_at"].clone());
        o.extend(serde_json::from_str::<J>(gs(&r, "rule")).ok().and_then(|v| v.as_object().cloned()).unwrap_or_default());
        o
    }).collect())
}

#[derive(Default, Clone)]
pub struct Addr {
    pub name: String,
    pub email: String,
}
pub fn addrs_json(a: &[Addr]) -> String {
    J::Array(a.iter().map(|x| json!({ "name": x.name, "email": x.email })).collect()).to_string()
}
fn emails_of(json: &str) -> Vec<String> {
    parse_arr(json).iter().map(|a| a["email"].as_str().unwrap_or("").to_string()).collect()
}
/// to_json + cc_json içindeki adresler (kural eşleşmesi için).
pub fn recipients(m: &Obj) -> Vec<String> {
    let mut v = emails_of(gs(m, "to_json"));
    v.extend(emails_of(gs(m, "cc_json")));
    v
}

#[derive(Default)]
pub struct NewAttachment {
    pub filename: String,
    pub mime: String,
    pub size: i64,
    pub cid: Option<String>,
    pub inline: bool,
    pub content: Option<Vec<u8>>,
    /// Tembel ek: IMAP parça numarası (içerik istenince çekilir).
    pub part: Option<String>,
}
/// Ayrıştırılmış posta (MIME ayrıştırıcının çıktısı ya da yerelde kurulan gönderi).
#[derive(Default)]
pub struct NewMessage {
    pub account_id: i64,
    pub folder_id: i64,
    pub uid: Option<i64>,
    pub msgid: Option<String>,
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    pub subject: String,
    pub from: Addr,
    pub to: Vec<Addr>,
    pub cc: Vec<Addr>,
    pub reply_to: Vec<Addr>,
    pub date: i64,
    pub text: String,
    pub html: Option<String>,
    pub attachments: Vec<NewAttachment>,
    /// Küçük harfli başlık adı -> değer. Yinelenen başlıkta yalnız İLK (en üstteki) satır: Authentication-Results için bu bilerek
    /// böyledir (alıcı sunucu kendi başlığını en üste ekler; gönderenin sahte başlığı altta kalır ve okunmaz).
    pub headers: HashMap<String, String>,
    pub seen: bool,
    pub flagged: bool,
    pub answered: bool,
    pub gm_thrid: Option<String>,
    pub gm_msgid: Option<String>,
}

/// Bir postayı saklar. Yeni posta kimliğini (zaten varsa var olanı) döner.
/// Ayardaki okul alan adları (school_domains).
pub fn school_domains(app: &App, db: &Connection) -> Res<Vec<String>> {
    Ok(crate::settings::get(app, db)?["school_domains"].as_array().map(|a| a.iter().filter_map(|d| d.as_str().map(String::from)).collect()).unwrap_or_default())
}

/// Önemli gönderen mi (ayar vip_senders; adresler küçük harfle saklanır).
pub fn is_vip(app: &App, db: &Connection, email: &str) -> Res<bool> {
    Ok(crate::settings::get(app, db)?["vip_senders"].as_array().is_some_and(|a| a.iter().any(|e| e.as_str() == Some(email))))
}

pub fn ingest(app: &App, db: &Connection, m: &NewMessage) -> Res<i64> {
    let folder_role = row(db, "SELECT role FROM folders WHERE id = ?", [m.folder_id])?.and_then(|f| f["role"].as_str().map(String::from));
    let refs: Vec<String> = {
        let mut v: Vec<String> = Vec::new();
        for r in m.references.iter().chain(m.in_reply_to.iter()).filter(|r| !r.is_empty()) {
            if !v.contains(r) {
                v.push(r.clone());
            }
        }
        v
    };
    let html = m.html.as_deref().filter(|h| !h.is_empty());
    let text = if m.text.is_empty() { html.map(html_to_text).unwrap_or_default() } else { m.text.clone() };
    let (remote_images, trackers) = analyze_html(html);
    let h = |k: &str| m.headers.get(k).map(|s| s.as_str()).filter(|s| !s.is_empty());
    let mine = my_emails(db)?;
    let to_all: Vec<String> = m.to.iter().chain(m.cc.iter()).map(|a| a.email.clone()).collect();
    let to_only: Vec<String> = m.to.iter().map(|a| a.email.clone()).collect();
    let names: Vec<String> = m.attachments.iter().map(|a| a.filename.clone()).collect();
    let (mut category, mut needs_reply) = classify(
        &ClassifyIn { from_email: &m.from.email, subject: &m.subject, text: &text, headers: &m.headers, to: &to_only, attachment_names: &names, school_domains: &school_domains(app, db)? },
        &|e| mine.contains(e),
        &|e| exists(db, "SELECT 1 FROM contacts WHERE email = ? AND (sent_to = 1 OR screen = 'accepted')", [e]).unwrap_or(false),
    );
    // Önemli gönderen (vip_senders): kural tabanlı sınıf ne derse desin Önemli; kullanıcı kuralı yine üstündür.
    if is_vip(app, db, &m.from.email)? {
        category = "important";
    }
    let mut source = "rule";
    let view = RuleView { from_email: &m.from.email, subject: &m.subject, text: &text, to: &to_all };
    if let Some(cat) = user_rules(db)?.iter().find(|r| gb(r, "category") && rule_matches(r, &view)).and_then(|r| crate::classify::CATEGORIES.iter().find(|c| **c == gs(r, "category"))) {
        category = cat;
        source = "user_rule";
        needs_reply &= category == "important";
    }
    tx(db, || {
        if let Some(uid) = m.uid {
            if let Some(ex) = row(db, "SELECT id FROM messages WHERE folder_id = ? AND uid = ?", [m.folder_id, uid])? {
                return Ok(gi(&ex, "id"));
            }
            // Kendi taşıdığımız/gönderdiğimiz postanın uid'i sunucu bildirene dek NULL'dır.
            if let Some(mid) = &m.msgid {
                if let Some(p) = row(db, "SELECT id FROM messages WHERE folder_id = ? AND uid IS NULL AND msgid = ?", params![m.folder_id, mid])? {
                    exec(db, "UPDATE messages SET uid = ? WHERE id = ?", [uid, gi(&p, "id")])?;
                    return Ok(gi(&p, "id"));
                }
            }
        }
        let thread_id = find_thread(db, m.account_id, m.gm_thrid.as_deref(), m.msgid.as_deref(), &refs)?;
        let snippet = cut(re!(r"\s+").replace_all(&text, " ").trim(), 200).to_string();
        let screen = screen_for(app, db, &m.from.email, folder_role.as_deref(), m.date)?;
        let otp = if mine.contains(&m.from.email) { None } else { crate::otp::detect_code(&m.subject, &text) };
        let id = insert(db, "INSERT INTO messages (account_id, folder_id, uid, thread_id, msgid, in_reply_to, subject, from_name, from_email,
      to_json, cc_json, reply_to_json, date, snippet, text, html, seen, flagged, answered, has_attachments, category, category_source, needs_reply,
      list_unsubscribe, list_unsubscribe_post, remote_images, trackers, screen, auth_results, gm_msgid, otp)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", params![
            m.account_id, m.folder_id, m.uid, thread_id, m.msgid, m.in_reply_to, m.subject, m.from.name, m.from.email,
            addrs_json(&m.to), addrs_json(&m.cc), addrs_json(&m.reply_to), m.date, snippet, text, html,
            m.seen, m.flagged, m.answered, m.attachments.iter().any(|a| !a.inline), category, source, needs_reply,
            h("list-unsubscribe"), re!(r"(?i)one-click").is_match(h("list-unsubscribe-post").unwrap_or("")),
            remote_images, trackers, screen, h("authentication-results"), m.gm_msgid, otp])?;
        for r in &refs {
            exec(db, "INSERT INTO msg_refs (message_id, account_id, ref) VALUES (?,?,?)", params![id, m.account_id, r])?;
        }
        for a in &m.attachments {
            exec(db, "INSERT INTO attachments (message_id, filename, mime, size, cid, inline, content, part) VALUES (?,?,?,?,?,?,?,?)",
                params![id, a.filename, a.mime, a.size, a.cid, a.inline, a.content, a.part])?;
        }
        exec(db, &format!("INSERT INTO messages_fts (rowid, subject, sender, body) VALUES (?, {}, {}, {})", fts_fold("?"), fts_fold("?"), fts_fold("?")), params![id, m.subject, format!("{} {}", m.from.name, m.from.email), cut(&text, 100000)])?;
        if folder_role.as_deref() == Some("sent") {
            for a in &to_all {
                exec(db, "INSERT INTO contacts (email, sent_to) VALUES (?, 1) ON CONFLICT(email) DO UPDATE SET sent_to = 1", [a])?;
            }
        }
        Ok(id)
    })
}

/// Tam eşitlemeden sonra uzlaştırma (Gmail dışı; Gmail'in kendi hayalet temizliği var): taşınıp uid alamamış (moved_no_uid tablosu) yerel kopya, aynı Message-ID'li
/// sunucuda doğrulanmış (uid'li) kopya BAŞKA klasörde varsa bayattır (ör. aynı postaya eşzamanlı arşiv + çöp). Yanlış silinse de
/// posta sunucudaysa sonraki eşitleme onu yeniden indirir. Node: src/store.js STALE_COPIES (aynı metin).
pub const STALE_COPIES: &str = "SELECT g.id FROM messages g WHERE g.account_id = ? AND g.uid IS NULL AND g.msgid IS NOT NULL AND g.id IN (SELECT message_id FROM moved_no_uid)
    AND EXISTS (SELECT 1 FROM messages o WHERE o.account_id = g.account_id AND o.msgid = g.msgid AND o.folder_id <> g.folder_id AND o.uid IS NOT NULL)";

pub fn delete_messages(db: &Connection, ids: &[i64]) -> Res<()> {
    tx(db, || {
        for id in ids {
            exec(db, "DELETE FROM messages_fts WHERE rowid = ?", [id])?;
            exec(db, "DELETE FROM messages WHERE id = ?", [id])?;
        }
        Ok(())
    })
}

// ---------- okuma tarafı ----------

// Gelen kutusu + "yanıt gelmedi" hatırlatması dolan konuşmalar (yalnız Gönderilenler'de olsalar da başa döner).
pub const BOX_INBOX: &str = "((f.role = 'inbox' AND m.snoozed_until IS NULL AND m.screen IS NULL) OR m.thread_id IN (SELECT id FROM threads WHERE reminded_at IS NOT NULL))";
pub const BOX_STARRED: &str = "m.flagged = 1 AND COALESCE(f.role, '') NOT IN ('trash','spam') AND m.screen IS NULL";
fn box_sql(name: &str) -> Option<&'static str> {
    Some(match name {
        "inbox" => BOX_INBOX,
        "starred" => BOX_STARRED,
        "snoozed" => "m.snoozed_until IS NOT NULL",
        "screener" => "m.screen = 'pending'",
        "all" => "COALESCE(f.role, '') NOT IN ('trash','spam') AND COALESCE(m.screen, '') <> 'blocked'",
        "sent" => "f.role = 'sent'",
        "drafts" => "f.role = 'drafts'",
        "archive" => "f.role = 'archive'",
        "trash" => "f.role = 'trash'",
        "spam" => "f.role = 'spam'",
        _ => return None,
    })
}
/// Number(v) -> SQL değeri (NaN NULL olarak bağlanır).
fn num_sql(v: &str) -> Sql {
    let n = str_num(v);
    safe_int_f(n).map(Sql::Integer).unwrap_or(if n.is_nan() { Sql::Null } else { Sql::Real(n) })
}

/// sort: "date" (varsayılan) ya da "relevance" (FTS bm25; metin parçası yoksa tarih). Alaka sırasında cursor "r<kaydırma>".
pub fn list_threads(app: &App, db: &Connection, q: &HashMap<String, String>) -> Res<J> {
    let get = |k: &str| q.get(k).map(|s| s.as_str()).filter(|s| !s.is_empty());
    let sort = get("sort").unwrap_or("date");
    if sort != "date" && sort != "relevance" {
        return Err(bad("sort 'date' ya da 'relevance' olmalı"));
    }
    let (mut cte, mut join, mut rel) = (String::new(), "", false);
    let box_ = q.get("box").map(|s| s.as_str()).unwrap_or("inbox");
    let (mut where_, mut p): (Vec<String>, Vec<Sql>) = (vec![], vec![]);
    if box_ == "folder" {
        where_.push("m.folder_id = ?".into());
        p.push(q.get("folder_id").map(|v| num_sql(v)).unwrap_or(Sql::Null));
    } else if let Some(b) = box_sql(box_) {
        where_.push(b.into());
    } else {
        return Err(bad("geçersiz box"));
    }
    if let Some(a) = get("account_id") {
        where_.push("m.account_id = ?".into());
        p.push(num_sql(a));
    }
    if let (Some(tab), "inbox") = (get("tab"), box_) {
        where_.push("m.category = ?".into());
        p.push(Sql::Text(tab.into()));
    }
    if let Some(query) = get("q") {
        let pq = parse_query(query, app.now());
        where_.extend(pq.where_);
        p.extend(pq.params);
        match pq.fts {
            Some(fts) if sort == "relevance" => {
                // MATERIALIZED: düzleştirilen alt sorguda bm25() kullanılamaz. Konu ve gönderen gövdeden ağır basar.
                cte = "WITH s AS MATERIALIZED (SELECT rowid AS rid, bm25(messages_fts, 3.0, 2.0, 1.0) AS score FROM messages_fts WHERE messages_fts MATCH ?) ".into();
                join = "JOIN s ON s.rid = m.id";
                p.insert(0, Sql::Text(fts));
                rel = true;
            }
            Some(fts) => {
                where_.push("m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)".into());
                p.push(Sql::Text(fts));
            }
            None => {}
        }
    }
    let (mut having, mut offset) = ("", 0i64);
    if rel {
        let n = str_num(get("cursor").unwrap_or("r0").get(1..).unwrap_or(""));
        offset = if n.is_finite() { (n.trunc() as i64).max(0) } else { 0 };
    } else if let Some(c) = get("cursor") {
        let parts: Vec<f64> = c.split(':').map(str_num).collect();
        if parts.len() >= 2 && parts[0].is_finite() && parts[1].is_finite() {
            having = "HAVING sort_key < ? OR (sort_key = ? AND tid < ?)";
            p.extend([Sql::Real(parts[0]), Sql::Real(parts[0]), Sql::Real(parts[1])]);
        }
    }
    let lim = page_size(q.get("limit").map(|s| s.as_str()), 50, 200);
    p.extend([Sql::Integer(lim + 1), Sql::Integer(offset)]);
    let found = rows(db, &format!("{cte}SELECT m.thread_id AS tid, MAX(COALESCE(m.woke_at, m.date), COALESCE((SELECT reminded_at FROM threads t WHERE t.id = m.thread_id), 0)) AS sort_key{}
    FROM messages m JOIN folders f ON f.id = m.folder_id {join} WHERE {}
    GROUP BY m.thread_id {having} ORDER BY {}sort_key DESC, tid DESC LIMIT ? OFFSET ?", if rel { ", MIN(s.score) AS score" } else { "" }, where_.join(" AND "), if rel { "score ASC, " } else { "" }), params_from_iter(p))?;
    let more = found.len() as i64 > lim;
    let page = &found[..found.len().min(lim as usize)];
    let mut threads = Vec::new();
    for r in page {
        threads.push(thread_summary(db, gi(r, "tid"), box_, r["sort_key"].clone())?);
    }
    let next = page.last().filter(|_| more).map(|l| if rel { format!("r{}", offset + lim) } else { format!("{}:{}", l["sort_key"], l["tid"]) });
    Ok(json!({ "threads": threads, "next_cursor": next }))
}

/// GET /api/search: list_threads (varsayılan box=all) + uygulanan süzgeçler ve metin parçaları.
pub fn search(app: &App, db: &Connection, q: &HashMap<String, String>) -> Res<J> {
    let mut q = q.clone();
    q.entry("box".into()).or_insert_with(|| "all".into());
    let pq = parse_query(q.get("q").map(|s| s.as_str()).unwrap_or(""), app.now());
    let mut out = list_threads(app, db, &q)?;
    let sort = if q.get("sort").map(|s| s.as_str()) == Some("relevance") && pq.fts.is_some() { "relevance" } else { "date" };
    if let Some(o) = out.as_object_mut() {
        o.insert("sort".into(), json!(sort));
        o.insert("filters".into(), J::Array(pq.filters.iter().map(|(k, v)| json!({ "key": k, "value": v })).collect()));
        o.insert("terms".into(), json!(pq.terms));
    }
    Ok(out)
}

// Aynı Message-ID birden çok klasörde (Gmail etiketleri): biri tutulur; gelen kutusu kopyası, sonra arşiv dışı kopya yeğlenir.
fn dedupe(msgs: Vec<Obj>) -> Vec<Obj> {
    let (mut by_id, mut out): (HashMap<String, usize>, Vec<Obj>) = (HashMap::new(), Vec::new());
    for m in msgs {
        let id = gs(&m, "msgid").to_string();
        if id.is_empty() {
            out.push(m);
        } else if let Some(&i) = by_id.get(&id) {
            let (prev, now) = (gs(&out[i], "role"), gs(&m, "role"));
            if (prev == "archive" && now != "archive") || (now == "inbox" && prev != "inbox") {
                out[i] = m;
            }
        } else {
            by_id.insert(id, out.len());
            out.push(m);
        }
    }
    out
}

fn thread_summary(db: &Connection, thread_id: i64, box_: &str, sort_key: J) -> Res<J> {
    let in_trash = box_ == "trash" || box_ == "spam";
    let msgs = rows(db, &format!("SELECT m.*, f.role FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.thread_id = ?
    {} ORDER BY m.date ASC", if in_trash { "" } else { "AND COALESCE(f.role,'') NOT IN ('trash','spam')" }), [thread_id])?;
    let uniq = dedupe(msgs.clone());
    let Some(latest) = uniq.last() else { return Err(internal("konuşmada posta yok")) };
    let lead = uniq.iter().rev().find(|m| gs(m, "role") == "inbox").unwrap_or(latest);
    let t = row(db, "SELECT muted, reminded_at FROM threads WHERE id = ?", [thread_id])?.unwrap_or_default();
    let coded = uniq.iter().rev().find(|m| gb(m, "otp"));
    let mut people: Vec<J> = Vec::new();
    for m in &uniq {
        if !people.iter().any(|p| p["email"] == m["from_email"]) {
            people.push(json!({ "name": m["from_name"], "email": m["from_email"] }));
        }
    }
    let mut roles: Vec<&str> = Vec::new();
    for m in &msgs {
        let r = gs(m, "role");
        if !r.is_empty() && !roles.contains(&r) {
            roles.push(r);
        }
    }
    let snoozed = uniq.iter().map(|m| gi(m, "snoozed_until")).max().unwrap_or(0).max(0);
    Ok(json!({
        "id": thread_id, "account_id": latest["account_id"], "subject": uniq[0]["subject"], "snippet": latest["snippet"],
        "participants": people, "count": uniq.len(), "unread": uniq.iter().any(|m| !gb(m, "seen")), "flagged": uniq.iter().any(|m| gb(m, "flagged")),
        "has_attachments": uniq.iter().any(|m| gb(m, "has_attachments")), "date": latest["date"], "sort_date": sort_key,
        "category": lead["category"],
        // Yanıt bekliyor: son gelen posta soru soruyor, yanıtlanmamış ve konuşmada son sözü kullanıcı söylememiş.
        "needs_reply": gb(lead, "needs_reply") && !gb(lead, "answered") && !my_emails(db)?.contains(gs(latest, "from_email")),
        "snoozed_until": if snoozed > 0 { json!(snoozed) } else { J::Null },
        "woke": gb(lead, "woke_at"), "folder_roles": roles,
        "muted": gb(&t, "muted"), "reminded": gb(&t, "reminded_at"),
        "vip": exists(db, &format!("SELECT 1 FROM messages WHERE thread_id = ? AND from_email IN {}", crate::search::VIP_SQL), [thread_id])?,
        // Doğrulama kodu: konuşmadaki en yeni kodlu posta ("Kodu kopyala").
        "otp": coded.map(|c| json!({ "code": c["otp"], "message_id": c["id"], "date": c["date"] })),
    }))
}

pub fn proxy_sig(app: &App, url: &str) -> String {
    b64url(&crate::secret::hmac_sha256(&app.proxy_key, url.as_bytes()))
}
pub fn proxy_url(app: &App, origin: &str, url: &str) -> String {
    format!("{origin}/img?u={}&s={}", enc_uri(url), proxy_sig(app, url))
}
pub fn check_proxy_sig(app: &App, url: &str, sig: &str) -> bool {
    ct_eq(proxy_sig(app, url).as_bytes(), sig.as_bytes())
}

const AUTO_SUMMARY_CHARS: usize = 1500;

pub fn get_thread(app: &App, db: &Connection, thread_id: i64, remote: bool, origin: &str) -> Res<Option<J>> {
    let all = rows(db, "SELECT m.*, f.role, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.thread_id = ? ORDER BY m.date ASC", [thread_id])?;
    if all.is_empty() {
        return Ok(None);
    }
    let live: Vec<Obj> = all.iter().filter(|m| !["trash", "spam"].contains(&gs(m, "role"))).cloned().collect();
    let has_live = !live.is_empty();
    let msgs = dedupe(if has_live { live } else { all });
    let mine = my_emails(db)?;
    let mut out = Vec::new();
    for m in &msgs {
        let id = gi(m, "id");
        let atts = rows(db, "SELECT id, filename, mime, size, cid, inline, content IS NULL AND part IS NOT NULL AS remote FROM attachments WHERE message_id = ?", [id])?;
        let ics = atts.iter().find(|a| !gb(a, "remote") && (re!(r"(?i)^text/calendar").is_match(gs(a, "mime")) || re!(r"(?i)\.ics$").is_match(gs(a, "filename"))));
        let contact = row(db, "SELECT show_images, screen FROM contacts WHERE email = ?", [gs(m, "from_email")])?.unwrap_or_default();
        let show = remote || gb(&contact, "show_images") || gb(&crate::settings::get(app, db)?, "images_auto");
        let html_view = match m["html"].as_str().filter(|h| !h.is_empty()) {
            None => J::Null,
            Some(html) => {
                let cid = |cid: &str| -> Option<String> {
                    let a = row(db, "SELECT id, mime FROM attachments WHERE message_id = ? AND cid = ?", params![id, cid]).ok()??;
                    if !re!(r"(?i)^image/(png|gif|jpe?g|webp)$").is_match(gs(&a, "mime")) {
                        return None;
                    }
                    let c = blob(db, "SELECT content FROM attachments WHERE id = ?", [gi(&a, "id")]).ok()??;
                    (!c.is_empty() && c.len() < 2_000_000).then(|| format!("data:{};base64,{}", gs(&a, "mime"), b64(&c)))
                };
                let proxy = |u: &str| proxy_url(app, origin, u);
                let on = show && !origin.is_empty();
                let img = format!("{origin}/img");
                json!(render_html(html, &RenderOpts { cid: &cid, proxy: if on { Some(&proxy) } else { None }, img_src: if on { &img } else { "" } }))
            }
        };
        let role = gs(m, "role");
        let calendar = match ics {
            Some(a) => crate::ics::parse_ics(&String::from_utf8_lossy(&blob(db, "SELECT content FROM attachments WHERE id = ?", [gi(a, "id")])?.unwrap_or_default())),
            None => J::Null,
        };
        out.push(json!({
            "id": id, "account_id": m["account_id"], "folder_id": m["folder_id"], "folder_role": m["role"], "msgid": m["msgid"],
            "from": { "name": m["from_name"], "email": m["from_email"] }, "to": parse_arr(gs(m, "to_json")), "cc": parse_arr(gs(m, "cc_json")), "reply_to": parse_arr(gs(m, "reply_to_json")),
            "subject": m["subject"], "date": m["date"], "seen": gb(m, "seen"), "flagged": gb(m, "flagged"), "answered": gb(m, "answered"),
            "text": m["text"], "html_view": html_view, "remote_images": m["remote_images"], "trackers": m["trackers"], "images_shown": show,
            "attachments": atts.iter().map(|a| json!({ "id": a["id"], "filename": a["filename"], "mime": a["mime"], "size": a["size"], "inline": gb(a, "inline"),
                "url": format!("/api/attachments/{}", a["id"]), "state": if gb(a, "remote") { "remote" } else { "ready" } })).collect::<Vec<_>>(),
            "otp": if gb(m, "otp") { m["otp"].clone() } else { J::Null },
            "warning": if role == "sent" || role == "drafts" { J::Null } else { sender_warning(gs(m, "from_name"), gs(m, "from_email"), m["auth_results"].as_str(), mine.contains(gs(m, "from_email"))) },
            "calendar": calendar,
            "eml_url": format!("/api/messages/{id}/eml"),
            "list_unsubscribe": parse_list_unsubscribe(m["list_unsubscribe"].as_str(), if gb(m, "list_unsubscribe_post") { "List-Unsubscribe=One-Click" } else { "" }),
            "category": m["category"], "category_source": m["category_source"], "needs_reply": gb(m, "needs_reply"),
            "snoozed_until": m["snoozed_until"], "screen": m["screen"], "sender_status": if gb(&contact, "screen") { contact["screen"].clone() } else { J::Null },
        }));
    }
    let thread = thread_summary(db, thread_id, if has_live { "inbox" } else { "trash" }, J::Null)?;
    let st = crate::settings::get(app, db)?;
    let feat = |k: &str| gb(st["ai_features"].as_object().unwrap_or(&Obj::new()), k);
    // Uzun okul postası: arayüz açılışta özeti kendiliğinden ister (AI ve ilgili özellikler açıksa).
    let auto_summary = !gs(&st, "ai_provider").is_empty() && gb(&st, "ai_enabled") && feat("summary") && feat("auto_summary") && thread["category"] == "school"
        && msgs.iter().any(|m| gs(m, "text").encode_utf16().count() >= AUTO_SUMMARY_CHARS);
    Ok(Some(json!({ "thread": thread, "auto_summary": auto_summary, "messages": out })))
}

pub fn list_folders(db: &Connection) -> Res<J> {
    let mut folders = rows(db, "SELECT f.id, f.account_id, f.path, f.name, f.role, f.synced,
    (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id) AS total,
    (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id AND m.seen = 0) AS unread
    FROM folders f ORDER BY f.account_id, CASE f.role WHEN 'inbox' THEN 0 WHEN 'drafts' THEN 1 WHEN 'sent' THEN 2 WHEN 'archive' THEN 3 WHEN 'spam' THEN 4 WHEN 'trash' THEN 5 ELSE 6 END, f.path", [])?;
    for f in &mut folders {
        let s = gb(f, "synced");
        f.insert("synced".into(), json!(s));
    }
    let mut inbox = Obj::new();
    for r in rows(db, &format!("SELECT m.category c, COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE {BOX_INBOX} AND m.seen = 0 GROUP BY m.category"), [])? {
        inbox.insert(gs(&r, "c").to_string(), r["n"].clone());
    }
    Ok(json!({ "folders": folders, "counts": {
        "inbox": inbox,
        "screener": int(db, "SELECT COUNT(DISTINCT from_email) n FROM messages WHERE screen = 'pending'", [])?,
        "snoozed": int(db, "SELECT COUNT(DISTINCT thread_id) n FROM messages WHERE snoozed_until IS NOT NULL", [])?,
        "starred": int(db, &format!("SELECT COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id WHERE {BOX_STARRED}"), [])?,
        "outbox": int(db, "SELECT COUNT(*) n FROM outbox WHERE status IN ('queued','failed')", [])?,
        "drafts": int(db, "SELECT COUNT(*) n FROM drafts", [])?,
        "unread": unread_count(db)?,
    } }))
}

/// Gelen kutusundaki okunmamış konuşma sayısı (sekme başlığı ve uygulama simgesi rozeti için).
pub fn unread_count(db: &Connection) -> Res<i64> {
    int(db, &format!("SELECT COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id WHERE {BOX_INBOX} AND m.seen = 0"), [])
}

/// Uygulama simgesi ve sekme rozeti (tek kaynak): gelen kutusundaki okunmamış konuşmalar; scope "important" yalnız Önemli,
/// "inbox" bütün sekmeler, "off" 0. Spam/çöp/arşiv (klasör), ertelenmiş, onay bekleyen/engellenmiş ve sessize alınmış konuşma sayılmaz.
pub fn badge_count(db: &Connection, scope: &str) -> Res<i64> {
    if scope == "off" {
        return Ok(0);
    }
    int(db, &format!("SELECT COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id JOIN threads t ON t.id = m.thread_id
    WHERE f.role = 'inbox' AND m.seen = 0 AND m.snoozed_until IS NULL AND m.screen IS NULL AND t.muted = 0{}", if scope == "inbox" { "" } else { " AND m.category = 'important'" }), [])
}
/// Ayardaki kapsamla rozet sayısı (`counts.badge`, `badge` olayı).
pub fn badge(app: &crate::app::App, db: &Connection) -> Res<i64> {
    badge_count(db, gs(&crate::settings::get(app, db)?, "badge_scope"))
}

// Alıcı önerisi: yazdığım kişiler (ağırlıklı) ve bana yazan gerçek kişiler; otomatik göndericiler ve onaysızlar hariç.
// shortcut: her çağrıda tüm postalar taranır; on binlerce postada yavaşlarsa contacts tablosuna sayaç eklenmeli.
pub fn suggest_contacts(db: &Connection, q: Option<&str>, limit: Option<&str>) -> Res<J> {
    struct C { name: String, email: String, score: i64, date: i64, written: bool }
    let mine = my_emails(db)?;
    let mut found: Vec<C> = Vec::new();
    let mut bump = |name: &str, email: &str, weight: i64, date: i64, written: bool| {
        if email.is_empty() || mine.contains(email) {
            return;
        }
        let i = found.iter().position(|c| c.email == email).unwrap_or_else(|| {
            found.push(C { name: String::new(), email: email.into(), score: 0, date: 0, written: false });
            found.len() - 1
        });
        let c = &mut found[i];
        if !name.is_empty() && c.name.is_empty() {
            c.name = name.into();
        }
        c.score += weight;
        c.date = c.date.max(date);
        c.written |= written; // kullanıcının kendisinin yazdığı adres
    };
    for r in rows(db, "SELECT m.to_json, m.cc_json, m.date FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'sent'", [])? {
        for a in parse_arr(gs(&r, "to_json")).iter().chain(parse_arr(gs(&r, "cc_json")).iter()) {
            bump(a["name"].as_str().unwrap_or(""), a["email"].as_str().unwrap_or(""), 3, gi(&r, "date"), true);
        }
    }
    // Spam ve çöpteki postalar sayılmaz: benzer görünen sahte adres öneriye giremesin.
    for r in rows(db, "SELECT m.from_name n, m.from_email e, COUNT(*) c, MAX(m.date) d FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.category IN ('important','other') AND m.screen IS NULL AND COALESCE(f.role, '') NOT IN ('spam', 'trash') GROUP BY m.from_email", [])? {
        bump(gs(&r, "n"), gs(&r, "e"), gi(&r, "c"), gi(&r, "d"), false);
    }
    let fold = |x: &str| tr_lower(x).replace('ı', "i"); // "SIRKET" de "sirket" de eşleşsin
    let needle = fold(q.unwrap_or(""));
    let mut list: Vec<C> = found.into_iter().filter(|c| needle.is_empty() || fold(&format!("{} {}", c.name, c.email)).contains(&needle)).collect();
    list.sort_by(|a, b| b.written.cmp(&a.written).then(b.score.cmp(&a.score)).then(b.date.cmp(&a.date)));
    Ok(J::Array(list.iter().take(page_size(limit, 8, 20) as usize).map(|c| json!({ "name": c.name, "email": c.email })).collect()))
}

/// Kişi kartı (GET /api/contacts/:email): yazışma sayıları ve tarihleri, önemli/engel durumu. Hiç iz yoksa None (store.js contactCard).
pub fn contact_card(app: &App, db: &Connection, email: &str) -> Res<Option<J>> {
    let e = email.trim().to_lowercase();
    let got = row(db, "SELECT COUNT(DISTINCT COALESCE(m.msgid, m.id)) n, MIN(m.date) first, MAX(m.date) last FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.from_email = ? AND COALESCE(f.role, '') NOT IN ('trash','spam')", [&e])?.unwrap_or_default();
    // Alıcı listeleri JSON metni olarak saklanır; "email":"..." parçası iki motorda aynıdır.
    let needle = format!("\"email\":{}", json!(e));
    let sent = row(db, "SELECT COUNT(DISTINCT COALESCE(m.msgid, m.id)) n, MIN(m.date) first, MAX(m.date) last FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE f.role = 'sent' AND (instr(lower(m.to_json), ?) > 0 OR instr(lower(m.cc_json), ?) > 0)", [&needle, &needle])?.unwrap_or_default();
    let c = row(db, "SELECT screen, show_images FROM contacts WHERE email = ?", [&e])?;
    if gi(&got, "n") == 0 && gi(&sent, "n") == 0 && c.is_none() {
        return Ok(None);
    }
    let c = c.unwrap_or_default();
    let name = row(db, "SELECT from_name n FROM messages WHERE from_email = ? AND from_name <> '' ORDER BY date DESC LIMIT 1", [&e])?.map(|r| gs(&r, "n").to_string()).unwrap_or_default();
    let first = [gio(&got, "first"), gio(&sent, "first")].into_iter().flatten().min();
    Ok(Some(json!({
        "email": e, "name": name, "vip": is_vip(app, db, &e)?, "sender_status": c.get("screen").cloned().unwrap_or(J::Null), "images": gb(&c, "show_images"),
        "received": gi(&got, "n"), "sent": gi(&sent, "n"), "first_date": first, "last_received": gio(&got, "last"), "last_sent": gio(&sent, "last"),
    })))
}

/// "Listenin tamamını seç": sorgunun (box/tab/folder_id/account_id/q) konuşma kimlikleri, cursor'dan başlayarak en çok max tane;
/// ikinci değer kalanların devam imleci (store.js threadIdsFor). İmleç sıra konumudur: eylem listeden düşürse de düşürmese de ilerler.
pub fn thread_ids_for(app: &App, db: &Connection, query: &J, max: usize, cursor: &J) -> Res<(Vec<i64>, Option<String>)> {
    let Some(o) = query.as_object() else { return Err(bad("query nesne olmalı")) };
    let mut q: HashMap<String, String> = HashMap::new();
    for k in ["box", "tab", "folder_id", "account_id", "q"] {
        match g(o, k) {
            J::Null => {}
            J::String(s) if s.is_empty() => {}
            J::Number(n) => { q.insert(k.into(), n.to_string()); }
            v => { q.insert(k.into(), js_str(v)); }
        }
    }
    match cursor {
        J::Null => {}
        J::String(c) => { q.insert("cursor".into(), c.clone()); }
        _ => return Err(bad("cursor metin olmalı")),
    }
    let mut ids: Vec<i64> = Vec::new();
    // shortcut: sayfalar özetleriyle kurulur (kimlik için fazlası); binlerce konuşmada yavaşlarsa yalnız kimlik dönen sorgu yazılmalı.
    loop {
        q.insert("limit".into(), (max - ids.len()).min(200).to_string());
        let r = list_threads(app, db, &q)?;
        ids.extend(r["threads"].as_array().into_iter().flatten().map(|t| t["id"].as_i64().unwrap_or(0)));
        match r["next_cursor"].as_str() {
            Some(c) if ids.len() < max => { q.insert("cursor".into(), c.into()); }
            c => return Ok((ids, c.map(String::from))),
        }
    }
}

pub fn message_refs(db: &Connection, message_id: i64) -> Res<Vec<String>> {
    Ok(rows(db, "SELECT ref FROM msg_refs WHERE message_id = ?", [message_id])?.iter().map(|r| gs(r, "ref").to_string()).collect())
}
