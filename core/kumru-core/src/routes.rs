// API uç noktaları (oturum uçları ve SSE dışında). Sözleşme: docs/API.md; doğruluk kaynağı Node'un src/routes.js, src/extras.js ve
// src/ai/index.js dosyalarındaki davranış. Posta sunucusu ya da dış ağ isteyen uçlar demo dışında 501 döner (aşama 2).
use crate::app::App;
use crate::classify::{rule_matches, validate_rule, RuleView, CATEGORIES};
use crate::db::*;
use crate::demo::SEED;
use crate::extras::{email_of, int_param, SEARCHES, TEMPLATES};
use crate::mail::{LOUD, MAX_IDS};
use crate::util::*;
use crate::{accounts, ai, extras, mail, outbox, settings, store};
use rusqlite::{params, Connection};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

pub struct Req<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub query: Vec<(String, String)>,
    pub body: &'a [u8],
    pub content_type: &'a str,
    /// İsteğin geldiği kaynak ("http://127.0.0.1:7878"): görsel vekili bağlantıları bununla kurulur.
    pub origin: String,
    /// İstek bu makineden geldiyse sunucunun loopback adresi, değilse None (Google OAuth yalnız bununla sunulur).
    pub loopback_base: Option<String>,
}
pub enum Reply {
    Json(J),
    Raw { body: Vec<u8>, headers: Vec<(&'static str, String)> },
}

const TABLE: &[(&str, &str)] = &[
    ("GET", "/api/avatar"), ("GET", "/api/providers"), ("GET", "/api/settings"), ("PATCH", "/api/settings"),
    ("GET", "/api/accounts"), ("POST", "/api/accounts/test"), ("POST", "/api/accounts"), ("PATCH", "/api/accounts/:id"), ("DELETE", "/api/accounts/:id"), ("POST", "/api/accounts/:id/sync"),
    ("GET", "/api/oauth/status"), ("POST", "/api/oauth/microsoft/start"), ("POST", "/api/oauth/google/start"), ("POST", "/api/oauth/google/exchange"), ("GET", "/api/oauth/flows/:id"), ("DELETE", "/api/oauth/flows/:id"),
    ("GET", "/api/folders"), ("POST", "/api/folders/:id/older"), ("GET", "/api/search"), ("GET", "/api/storage"), ("POST", "/api/storage/clear"),
    ("GET", "/api/threads"), ("GET", "/api/threads/:id"), ("POST", "/api/actions"), ("POST", "/api/undo"), ("POST", "/api/snooze"), ("POST", "/api/categorize"),
    ("GET", "/api/attachments/:id"), ("POST", "/api/uploads"), ("DELETE", "/api/uploads/:id"),
    ("GET", "/api/compose/prefill"), ("GET", "/api/drafts"), ("POST", "/api/drafts"), ("PUT", "/api/drafts/:id"), ("DELETE", "/api/drafts/:id"),
    ("POST", "/api/send"), ("GET", "/api/outbox"), ("DELETE", "/api/outbox/:id"), ("POST", "/api/outbox/:id/retry"),
    ("GET", "/api/contacts"), ("GET", "/api/contacts/:email"), ("POST", "/api/calendar/respond"), ("GET", "/api/screener"), ("POST", "/api/screener"), ("POST", "/api/senders/images"), ("POST", "/api/unsubscribe"),
    ("GET", "/api/rules"), ("POST", "/api/rules/preview"), ("POST", "/api/rules"), ("PATCH", "/api/rules/:id"), ("PUT", "/api/rules/order"), ("DELETE", "/api/rules/:id"),
    ("GET", "/api/subscriptions"), ("POST", "/api/subscriptions/archive"), ("GET", "/api/attachments"), ("GET", "/api/messages/:id/eml"),
    ("POST", "/api/threads/mute"), ("POST", "/api/senders/block"), ("GET", "/api/reminders"), ("DELETE", "/api/reminders/:id"), ("POST", "/api/threads/remind/dismiss"),
    ("POST", "/api/demo/event"),
    ("GET", "/api/templates"), ("POST", "/api/templates"), ("PATCH", "/api/templates/:id"), ("DELETE", "/api/templates/:id"),
    ("GET", "/api/searches"), ("POST", "/api/searches"), ("PATCH", "/api/searches/:id"), ("DELETE", "/api/searches/:id"),
    ("GET", "/api/ai/status"), ("POST", "/api/ai/test"), ("POST", "/api/ai/summary"), ("POST", "/api/ai/draft"), ("POST", "/api/ai/classify"), ("POST", "/api/ai/ask"),
    ("POST", "/api/ai/today"), ("POST", "/api/ai/rewrite"), ("POST", "/api/ai/translate"), ("POST", "/api/ai/rule"),
    ("GET", "/api/ai/budget"), ("PATCH", "/api/ai/budget"), ("GET", "/api/ai/models"), ("POST", "/api/ai/openrouter/exchange"),
    ("POST", "/api/push/pair-code"), ("GET", "/api/push/devices"), ("DELETE", "/api/push/devices/:id"),
];

/// Kalıp yolla eşleşirse ":ad" parçalarının değerleri.
fn matches(pattern: &str, path: &str) -> Option<Vec<String>> {
    let (a, b): (Vec<&str>, Vec<&str>) = (pattern.split('/').collect(), path.split('/').collect());
    if a.len() != b.len() {
        return None;
    }
    let mut out = Vec::new();
    for (x, y) in a.iter().zip(&b) {
        if x.starts_with(':') {
            if y.is_empty() {
                return None;
            }
            out.push(dec_uri(y).unwrap_or_else(|| y.to_string()));
        } else if x != y {
            return None;
        }
    }
    Some(out)
}

pub fn rule_preview(db: &Connection, rule: &Obj) -> Res<(usize, Vec<J>, Vec<i64>)> {
    let hits: Vec<Obj> = rows(db, "SELECT id, thread_id, from_name, from_email, subject, text, date, to_json, cc_json FROM messages ORDER BY date DESC", [])?.into_iter()
        .filter(|m| rule_matches(rule, &RuleView { from_email: gs(m, "from_email"), subject: gs(m, "subject"), text: gs(m, "text"), to: &store::recipients(m) })).collect();
    let samples = hits.iter().take(5).map(|m| json!({ "message_id": m["id"], "thread_id": m["thread_id"], "from": { "name": m["from_name"], "email": m["from_email"] }, "subject": m["subject"], "date": m["date"] })).collect();
    Ok((hits.len(), samples, hits.iter().map(|m| gi(m, "id")).collect()))
}
fn checked_rule(rule: &J) -> Res<Obj> {
    if let Some(e) = validate_rule(rule) {
        return Err(err(400, "bad_rule", e));
    }
    let mut out = Obj::new();
    out.insert("match".into(), rule["match"].clone());
    if truthy(&rule["category"]) {
        out.insert("category".into(), rule["category"].clone());
    }
    let actions: Obj = rule["actions"].as_object().map(|a| a.iter().filter(|(_, v)| truthy(v)).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
    if !actions.is_empty() {
        out.insert("actions".into(), J::Object(actions));
    }
    Ok(out)
}
fn rule_view(r: &Obj) -> J {
    let mut o = json!({ "id": r["id"], "description": r["description"], "created_at": r["created_at"], "position": r["position"], "enabled": gb(r, "enabled") }).as_object().cloned().unwrap_or_default();
    o.extend(serde_json::from_str::<Obj>(gs(r, "rule")).unwrap_or_default());
    J::Object(o)
}

/// İndirilen her şey (ek, .eml) "attachment" olarak ve tür koklanmadan gider; asla tarayıcıda açılmaz.
fn download(filename: &str, body: Vec<u8>) -> Reply {
    let ascii: String = filename.chars().map(|c| if (' '..='~').contains(&c) && c != '"' && c != '\\' { c } else { '_' }).collect();
    Reply::Raw { body, headers: vec![
        ("Content-Type", "application/octet-stream".into()),
        ("Content-Disposition", format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{}", enc_uri(filename))),
        ("Content-Security-Policy", "default-src 'none'; sandbox".into()),
    ] }
}

pub async fn handle(app: &Arc<App>, rq: &Req<'_>) -> Res<Reply> {
    let mut path_matched = false;
    let mut found = None;
    for (m, pat) in TABLE {
        if let Some(p) = matches(pat, rq.path) {
            path_matched = true;
            if *m == rq.method {
                found = Some((*pat, p));
                break;
            }
        }
    }
    let Some((pat, p)) = found else {
        return Err(if path_matched { err(405, "method_not_allowed", "Bu yol için yöntem desteklenmiyor") } else { err(404, "not_found", "Böyle bir uç nokta yok") });
    };
    let id = || int_param(p.first().map(|s| s.as_str()).unwrap_or(""), "id");
    let p0 = p.first().map(|s| s.as_str()).unwrap_or("");
    let json = || -> Res<Obj> {
        if rq.body.is_empty() {
            return Ok(Obj::new());
        }
        match serde_json::from_slice::<J>(rq.body) {
            Ok(J::Object(o)) => Ok(o),
            _ => Err(err(400, "bad_json", "Gövde geçerli bir JSON nesnesi değil")),
        }
    };
    // Posta sunucusuyla konuşabilen uçlar: veritabanı kilidi await boyunca tutulmaz.
    let v: J = match (rq.method, pat) {
        ("GET", "/api/attachments/:id") => {
            let (name, content) = extras::load_attachment(app, id()?).await?; // tembel ek ise önce indirilir
            return Ok(download(&name, content));
        }
        ("GET", "/api/messages/:id/eml") => {
            let (name, raw) = extras::eml_of(app, id()?).await?;
            return Ok(download(&name, raw));
        }
        ("DELETE", "/api/push/devices/:id") => crate::push::remove(app, p0).await?,
        ("POST", "/api/push/pair-code") => crate::push::new_code(app, &rq.origin)?,
        ("GET", "/api/push/devices") => crate::push::list(app)?,
        ("GET", "/api/ai/budget") => crate::budget::status(app, &app.db())?,
        ("PATCH", "/api/ai/budget") => crate::budget::set_limit(app, &app.db(), &json()?)?,
        ("POST", "/api/accounts/test") => accounts::test_account(app, &json()?).await?,
        ("POST", "/api/accounts") => json!({ "account": accounts::add_account(app, &json()?).await? }),
        ("PATCH", "/api/accounts/:id") => json!({ "account": accounts::update_account(app, p0, &json()?).await? }),
        ("DELETE", "/api/accounts/:id") => accounts::delete_account(app, p0).await?,
        ("POST", "/api/accounts/:id/sync") => {
            let aid = id()?;
            if !exists(&app.db(), "SELECT 1 FROM accounts WHERE id = ?", [aid])? {
                return Err(err(404, "not_found", "hesap yok"));
            }
            if let Some(b) = app.backend(aid) {
                let app = app.clone();
                tokio::spawn(async move {
                    let _ = b.sync_all(&app).await; // sonuç SSE "sync" olayıyla gelir
                });
            }
            json!({ "ok": true })
        }
        ("POST", "/api/folders/:id/older") => {
            let f = row(&app.db(), "SELECT * FROM folders WHERE id = ?", [id()?])?.ok_or_else(|| err(404, "not_found", "klasör yok"))?;
            let b = json()?;
            let count = {
                let db = app.db();
                let c = g(&b, "count");
                crate::search::page_size(if c.is_null() { None } else { Some(js_str(c)) }.as_deref(), gi(&settings::get(app, &db)?, "sync_limit"), 2000)
            };
            match app.backend(gi(&f, "account_id")) {
                Some(be) => json!({ "loaded": be.load_older(app, &f, count as usize).await.map_err(crate::backend::Fail::http)? }),
                None => json!({ "loaded": 0 }),
            }
        }
        ("POST", "/api/unsubscribe") => mail::unsubscribe(app, &json()?).await?,
        // AI uçları ağa çıkar: veritabanı kilidi istek boyunca tutulmaz.
        ("POST", "/api/ai/test") => ai::test(app, &json()?).await?,
        ("GET", "/api/ai/models") => ai::models(app, rq.query.iter().find(|(k, _)| k == "provider").map(|(_, v)| v.as_str()).unwrap_or("")).await?,
        ("POST", "/api/ai/openrouter/exchange") => ai::openrouter_exchange(app, &json()?).await?,
        ("POST", "/api/ai/summary") => ai::summarize(app, &json()?).await?,
        ("POST", "/api/ai/draft") => ai::draft_reply(app, &json()?).await?,
        ("POST", "/api/ai/classify") => ai::classify_messages(app, &J::Object(json()?)).await?,
        ("POST", "/api/ai/ask") => ai::ask(app, &json()?).await?,
        ("POST", "/api/ai/today") => ai::today(app, &json()?).await?,
        ("POST", "/api/ai/rewrite") => ai::rewrite(app, &json()?).await?,
        ("POST", "/api/ai/translate") => ai::translate(app, &json()?).await?,
        ("POST", "/api/ai/rule") => ai::rule_from_text(app, &json()?).await?,
        // OAuth uçları veritabanı kilidini kendileri alır: kilit tutan sync_route'a girmez.
        ("GET", "/api/oauth/status") => {
            let lb = rq.loopback_base.is_some();
            json!({ "microsoft": crate::oauth::availability(app, "microsoft", lb), "google": crate::oauth::availability(app, "google", lb) })
        }
        ("POST", "/api/oauth/google/start") => crate::oauth::google_start(app, &json()?, rq.loopback_base.as_deref())?,
        ("DELETE", "/api/oauth/flows/:id") => crate::oauth::cancel(app, p0)?,
        ("POST", "/api/oauth/microsoft/start") => crate::oauth::microsoft_start(app, &json()?).await?,
        ("GET", "/api/oauth/flows/:id") => crate::oauth::flow_status(app, p0).await?,
        ("POST", "/api/oauth/google/exchange") => crate::oauth::google_exchange(app, &json()?).await?,
        // Profil resmi: görsel ya da 404 (arayüz baş harfe düşer). SVG yalnız güvenli alt küme ve sandbox CSP ile.
        ("GET", "/api/avatar") => {
            let email = rq.query.iter().find(|(k, _)| k == "email").map(|(_, v)| v.as_str()).unwrap_or("");
            let (typ, body) = crate::avatar::get(app, email).await?.ok_or_else(|| err(404, "not_found", "profil resmi yok"))?;
            return Ok(Reply::Raw { body, headers: vec![
                ("Content-Type", typ),
                ("Cache-Control", "private, max-age=86400".into()),
                ("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox".into()),
            ] });
        }
        ("POST", "/api/actions") => {
            let b = json()?;
            match b.get("query") {
                None => mail::apply_action(app, &b, &LOUD).await?,
                // "Listenin tamamını seç": kimlikler sorgudan çözülür (en çok MAX_IDS konuşma); kalanlar için next_cursor "cursor" olarak geri verilir.
                Some(query) => {
                    if !g(&b, "thread_ids").is_null() || !g(&b, "message_ids").is_null() {
                        return Err(bad("query ile thread_ids/message_ids birlikte verilmez"));
                    }
                    if !mail::ACTIONS.contains(&gs(&b, "action")) {
                        return Err(bad("geçersiz action"));
                    }
                    let (ids, next) = store::thread_ids_for(app, &app.db(), query, MAX_IDS, g(&b, "cursor"))?;
                    if ids.is_empty() {
                        json!({ "ok": true, "affected": 0, "undo_token": null, "more": false, "next_cursor": null })
                    } else {
                        let body = json!({ "action": b["action"], "folder_id": g(&b, "folder_id"), "thread_ids": ids });
                        let mut r = mail::apply_action(app, body.as_object().unwrap_or(&Obj::new()), &LOUD).await?;
                        r["more"] = json!(next.is_some());
                        r["next_cursor"] = json!(next);
                        r
                    }
                }
            }
        }
        ("POST", "/api/undo") => mail::undo(app, &js_str(g(&json()?, "token"))).await?,
        ("POST", "/api/threads/mute") => mail::mute_threads(app, &json()?).await?,
        ("POST", "/api/rules") => {
            let b = json()?;
            let rule = checked_rule(g(&b, "rule"))?;
            let (rid, ids) = {
                let db = app.db();
                let (_, _, ids) = rule_preview(&db, &rule)?;
                let pos = int(&db, "SELECT MAX(position) p FROM rules", [])? + 1;
                (insert(&db, "INSERT INTO rules (description, rule, created_at, position) VALUES (?,?,?,?)", params![cut(&js_str(g(&b, "description")), 300), J::Object(rule.clone()).to_string(), now_ms(), pos])?, ids)
            };
            // Kullanıcı önizlemeyi onayladı: kural saklanır ve (apply_existing: false denmediyse) var olan postalara da uygulanır.
            let apply = g(&b, "apply_existing") != &J::Bool(false);
            let undo_token = if apply { mail::apply_rule_to_existing(app, &rule, &ids).await? } else { None };
            app.emit(&app.db(), "mail", json!({}));
            json!({ "id": rid, "applied": if apply { ids.len() } else { 0 }, "undo_token": undo_token })
        }
        ("POST", "/api/subscriptions/archive") => {
            let e = email_of(g(&json()?, "email"))?;
            let ids: Vec<i64> = rows(&app.db(), "SELECT m.id FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.from_email = ? AND f.role = 'inbox' ORDER BY m.date DESC LIMIT ?", params![e, MAX_IDS as i64])?.iter().map(|r| gi(r, "id")).collect();
            if ids.is_empty() {
                json!({ "ok": true, "affected": 0, "undo_token": null })
            } else {
                mail::apply_action(app, json!({ "action": "archive", "message_ids": ids }).as_object().unwrap_or(&Obj::new()), &LOUD).await?
            }
        }
        ("POST", "/api/demo/event") => {
            // Yalnız --demo kipinde: arayüz testleri ve tanıtım için olay tetiği. Demo dışında uç yokmuş gibi 404 döner.
            if !app.demo {
                return Err(err(404, "not_found", "Böyle bir uç nokta yok"));
            }
            crate::demo::demo_event(app, &json()?).await?
        }
        _ => {
            let db = app.db();
            return sync_route(app, &db, rq, pat, &p).map(Reply::Json);
        }
    };
    Ok(Reply::Json(v))
}

fn sync_route(app: &Arc<App>, db: &Connection, rq: &Req, pat: &str, p: &[String]) -> Res<J> {
    let json = || -> Res<Obj> {
        if rq.body.is_empty() {
            return Ok(Obj::new());
        }
        match serde_json::from_slice::<J>(rq.body) {
            Ok(J::Object(o)) => Ok(o),
            _ => Err(err(400, "bad_json", "Gövde geçerli bir JSON nesnesi değil")),
        }
    };
    let q = |k: &str| rq.query.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
    let qmap = || rq.query.iter().cloned().collect::<HashMap<String, String>>();
    let p0 = p.first().map(|s| s.as_str()).unwrap_or("");
    let id = || int_param(p0, "id");
    let ok = || json!({ "ok": true });
    let del = |table: &str| -> Res<J> {
        exec(db, &format!("DELETE FROM {table} WHERE id = ?"), [id()?])?; // tablo adı aşağıdaki sabitlerden
        Ok(ok())
    };
    let v: J = match (rq.method, pat) {
        ("GET", "/api/providers") => json!({ "providers": SEED["providers"], "unsupported": SEED["unsupported"] }),
        ("GET", "/api/settings") => settings::public(app, db)?,
        ("PATCH", "/api/settings") => {
            let s = settings::patch(app, db, &json()?)?;
            app.emit(db, "settings", json!({}));
            s
        }

        ("GET", "/api/accounts") => json!({ "accounts": accounts::list_accounts(app, db)? }),


        ("GET", "/api/folders") => {
            let mut v = store::list_folders(db)?;
            v["counts"]["badge"] = json!(store::badge(app, db)?);
            v
        }

        ("GET", "/api/threads") => store::list_threads(app, db, &qmap())?,
        ("GET", "/api/search") => store::search(app, db, &qmap())?,
        ("GET", "/api/storage") => crate::storage::info(app, db)?,
        ("POST", "/api/storage/clear") => crate::storage::clear(app, db, &json()?)?,
        ("GET", "/api/threads/:id") => store::get_thread(app, db, id()?, q("images") == Some("1"), &rq.origin)?.ok_or_else(|| err(404, "not_found", "konuşma yok"))?,
        ("POST", "/api/snooze") => mail::snooze(app, db, &json()?)?,
        ("POST", "/api/categorize") => {
            let b = json()?;
            let cat = CATEGORIES.iter().find(|c| Some(**c) == g(&b, "category").as_str()).ok_or_else(|| bad(format!("category şunlardan biri olmalı: {}", CATEGORIES.join(", "))))?;
            mail::categorize(app, db, g(&b, "thread_ids"), cat)?
        }

        ("POST", "/api/uploads") => {
            if rq.body.is_empty() {
                return Err(bad("Boş dosya"));
            }
            let mime = Some(rq.content_type).filter(|c| !c.is_empty()).unwrap_or("application/octet-stream").split(';').next().unwrap_or("");
            outbox::save_upload(db, q("filename"), mime, rq.body)?
        }
        ("DELETE", "/api/uploads/:id") => del("uploads")?,

        ("GET", "/api/compose/prefill") => outbox::compose_prefill(db, q("mode"), q("message_id"), q("tz"))?,
        ("GET", "/api/drafts") => json!({ "drafts": outbox::list_drafts(db)? }),
        ("POST", "/api/drafts") => outbox::save_draft(db, None, &json()?)?,
        ("PUT", "/api/drafts/:id") => outbox::save_draft(db, Some(id()?), &json()?)?,
        ("DELETE", "/api/drafts/:id") => del("drafts")?,
        ("POST", "/api/send") => outbox::queue_send(app, db, &json()?)?,
        ("GET", "/api/outbox") => json!({ "outbox": outbox::list_outbox(db)? }),
        ("DELETE", "/api/outbox/:id") => outbox::cancel_outbox(app, db, p0)?,
        ("POST", "/api/outbox/:id/retry") => outbox::retry_outbox(db, p0)?,

        ("GET", "/api/contacts/:email") => json!({ "contact": store::contact_card(app, db, p.first().map(|s| s.as_str()).unwrap_or(""))?.ok_or_else(|| err(404, "not_found", "kişi yok"))? }),
        ("POST", "/api/calendar/respond") => mail::respond_invite(app, db, &json()?)?,
        ("GET", "/api/contacts") => json!({ "contacts": store::suggest_contacts(db, q("q"), q("limit"))? }),
        ("GET", "/api/screener") => json!({ "senders": mail::screener_list(db)?,
            "blocked": rows(db, "SELECT email FROM contacts WHERE screen = 'blocked' ORDER BY email", [])?.iter().map(|r| r["email"].clone()).collect::<Vec<_>>() }),
        ("POST", "/api/screener") => {
            let b = json()?;
            mail::screener_decide(app, db, &js_str(g(&b, "email")), gs(&b, "decision"))?
        }
        ("POST", "/api/senders/images") => mail::set_sender_images(db, &json()?)?,

        ("GET", "/api/rules") => json!({ "rules": rows(db, "SELECT * FROM rules ORDER BY position, id", [])?.iter().map(rule_view).collect::<Vec<_>>() }),
        ("POST", "/api/rules/preview") => {
            let (count, samples, _) = rule_preview(db, &checked_rule(g(&json()?, "rule"))?)?;
            json!({ "count": count, "samples": samples })
        }
        ("PATCH", "/api/rules/:id") => {
            let (rid, b) = (id()?, json()?);
            if !exists(db, "SELECT 1 FROM rules WHERE id = ?", [rid])? {
                return Err(err(404, "not_found", "kural yok"));
            }
            if b.contains_key("rule") {
                exec(db, "UPDATE rules SET rule = ? WHERE id = ?", params![J::Object(checked_rule(g(&b, "rule"))?).to_string(), rid])?;
            }
            if b.contains_key("description") {
                exec(db, "UPDATE rules SET description = ? WHERE id = ?", params![cut(&js_str(g(&b, "description")), 300), rid])?;
            }
            if b.contains_key("enabled") {
                let on = g(&b, "enabled").as_bool().ok_or_else(|| bad("enabled true/false olmalı"))?;
                exec(db, "UPDATE rules SET enabled = ? WHERE id = ?", params![on, rid])?;
            }
            json!({ "rule": rule_view(&row(db, "SELECT * FROM rules WHERE id = ?", [rid])?.unwrap_or_default()) })
        }
        // Sıra: ilk eşleşen kuralın kategorisi geçerlidir; eylemler eşleşen tüm kurallardan toplanır.
        ("PUT", "/api/rules/order") => {
            let b = json()?;
            let all: Vec<i64> = rows(db, "SELECT id FROM rules", [])?.iter().map(|r| gi(r, "id")).collect();
            let ids: Vec<i64> = g(&b, "ids").as_array().map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
            let unique: std::collections::HashSet<&i64> = ids.iter().collect();
            if !g(&b, "ids").is_array() || ids.len() != all.len() || unique.len() != ids.len() || ids.iter().any(|x| !all.contains(x)) {
                return Err(bad("ids tüm kural kimliklerini tam bir kez içermeli"));
            }
            tx(db, || {
                for (i, rid) in ids.iter().enumerate() {
                    exec(db, "UPDATE rules SET position = ? WHERE id = ?", params![i as i64 + 1, rid])?;
                }
                Ok(())
            })?;
            ok()
        }
        ("DELETE", "/api/rules/:id") => del("rules")?,

        ("GET", "/api/subscriptions") => json!({ "subscriptions": extras::list_subscriptions(db)? }),
        ("GET", "/api/attachments") => extras::list_attachments(db, &qmap())?,
        ("POST", "/api/senders/block") => {
            let b = json()?;
            let blocked = g(&b, "blocked").as_bool().ok_or_else(|| bad("blocked true/false olmalı"))?;
            let e = email_of(g(&b, "email"))?;
            if blocked { mail::screener_decide(app, db, &e, "block")? } else { mail::unblock_sender(app, db, &e)? }
        }
        ("GET", "/api/reminders") => json!({ "reminders": rows(db, "SELECT id, account_id, subject, due_at, created_at FROM reminders ORDER BY due_at", [])? }),
        ("DELETE", "/api/reminders/:id") => del("reminders")?,
        ("POST", "/api/threads/remind/dismiss") => {
            let b = json()?;
            let ids = g(&b, "thread_ids").as_array().filter(|a| !a.is_empty() && a.len() <= MAX_IDS).ok_or_else(|| bad(format!("thread_ids gerekli (en çok {MAX_IDS})")))?;
            let mut nums = Vec::new();
            for t in ids {
                let n = safe_int(t).ok_or_else(|| bad("thread_id sayı olmalı"))?;
                exec(db, "UPDATE threads SET reminded_at = NULL WHERE id = ?", [n])?;
                nums.push(n);
            }
            app.emit(db, "mail", json!({ "thread_ids": nums }));
            ok()
        }
        ("GET", "/api/templates") => TEMPLATES.list(db)?,
        ("POST", "/api/templates") => TEMPLATES.create(app, db, &json()?)?,
        ("PATCH", "/api/templates/:id") => TEMPLATES.update(app, db, p0, &json()?)?,
        ("DELETE", "/api/templates/:id") => TEMPLATES.delete(app, db, p0)?,
        ("GET", "/api/searches") => SEARCHES.list(db)?,
        ("POST", "/api/searches") => SEARCHES.create(app, db, &json()?)?,
        ("PATCH", "/api/searches/:id") => SEARCHES.update(app, db, p0, &json()?)?,
        ("DELETE", "/api/searches/:id") => SEARCHES.delete(app, db, p0)?,

        ("GET", "/api/ai/status") => ai::status(app, db)?,
        _ => return Err(err(404, "not_found", "Böyle bir uç nokta yok")),
    };
    Ok(v)
}
