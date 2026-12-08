// AI özellikleri: özet, taslak, sınıflandırma, gelen kutuna sor, düz dille kural, bugün, dönüştür, çevir. Node karşılığı: src/ai/.
// Güvenlik: araç yok; çıktı düz metin; model hiçbir şeyi göndermez/silmez/taşımaz: buradaki tek yazma yerel kategori etiketidir.
// Aşama 1: yalnız sahte sağlayıcı (demo ve ai_provider=mock). Gerçek sağlayıcılar (anthropic/openai/ollama) ağ ister: 501.
// shortcut: istem (system/user) metinleri ve JSON şema doğrulayıcı yok; sahte sağlayıcı yalnız yapılandırılmış girdiyi kullanır.
// Gerçek sağlayıcı eklenirken src/ai/index.js'teki SYSTEM, dataBlock ve validate() buraya taşınmalı.
use crate::app::App;
use crate::classify::{validate_rule, CATEGORIES};
use crate::db::*;
use crate::html::html_to_text;
use crate::mask::{mask, mask_reversible};
use crate::search::question_to_fts;
use crate::util::*;
use crate::{fre, re, settings};
use rusqlite::{params, params_from_iter, Connection};
use serde_json::json;
use std::collections::HashSet;

const MAX_MSG: usize = 6000;
const MAX_THREAD: usize = 40000;
const LANGS: [&str; 12] = ["tr", "en", "de", "fr", "es", "it", "ru", "ar", "nl", "pt", "ja", "zh"];
const MODES: [&str; 5] = ["shorten", "formal", "friendly", "fix", "translate"];
const INTENTS: [&str; 3] = ["accept", "decline", "later"];

/// Model çıktısını düz metne indirir: Markdown görsel/bağlantı ve HTML etiketleri ayıklanır.
pub fn plain(s: &str, max: usize) -> String {
    let s = re!(r"!\[[^\]]*\]\([^)]*\)").replace_all(s, "");
    let s = re!(r"\[([^\]]*)\]\([^)]*\)").replace_all(&s, "$1");
    let s = re!(r"(?i)</?[a-z][^>]{0,200}>").replace_all(&s, "");
    cut(crate::html::js_trim(&s), max).to_string()
}
fn no_urls(s: &str) -> String {
    re!(r"(?i)(?-u:\b)https?://\S+").replace_all(s, "[bağlantı]").into_owned()
}

// ---- sahte sağlayıcı (src/ai/mock.js): ağ yok, çıktı girdiden türetilir ----
fn tr(s: &str) -> bool {
    s.chars().any(|c| "çğışöüÇĞİŞÖÜ".contains(c))
}
fn squash(s: &str) -> String {
    crate::html::js_trim(&re!(r"\s+").replace_all(s, " ")).to_string()
}
fn first_sentence(s: &str) -> String {
    let t = squash(&re!(r"(?m)^>.*$").replace_all(s, ""));
    match fre!(r"^.{1,160}?[.!?](?=\s|$)").find(&t) {
        Ok(Some(m)) => m.as_str().to_string(),
        _ => cut(&squash(s), 160).to_string(),
    }
}
fn or<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.is_empty() { b } else { a }
}
fn s<'a>(v: &'a J, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn list<'a>(v: &'a J, k: &str) -> &'a [J] {
    v[k].as_array().map(|a| a.as_slice()).unwrap_or(&[])
}

pub fn mock_complete(task: &str, input: &J) -> Res<String> {
    Ok(match task {
        "summary" => {
            let msgs = list(input, "messages");
            let points: Vec<String> = msgs[msgs.len().saturating_sub(3)..].iter().map(|m| format!("{}: {}", or(s(m, "from_name"), s(m, "from_email")), first_sentence(s(m, "text")))).collect();
            let asked = msgs.iter().rev().find(|m| !truthy(&m["from_me"]) && s(m, "text").contains('?'))
                .and_then(|q| re!(r"[^.!?\n]{3,200}\?").find(&re!(r"\s+").replace_all(s(q, "text"), " ")).map(|m| crate::html::js_trim(m.as_str()).to_string())).unwrap_or_default();
            json!({ "points": points, "asked_of_you": asked }).to_string()
        }
        "draft" => {
            let msgs = list(input, "messages");
            let name = msgs.last().map(|m| s(m, "from_name")).unwrap_or("").split(' ').next().unwrap_or("");
            let ins = s(input, "instruction");
            let turkish = tr(ins) || (ins.is_empty() && tr(&msgs.iter().map(|m| s(m, "text")).collect::<Vec<_>>().join(" ")));
            let body = match (s(input, "intent"), turkish) {
                ("accept", true) => "Teşekkürler, bana uyar. Bu şekilde ilerleyelim.",
                ("accept", false) => "Thank you, that works for me. Let us go ahead.",
                ("decline", true) => "Teşekkür ederim ama ne yazık ki bu sefer katılamayacağım.",
                ("decline", false) => "Thank you, but unfortunately I will have to pass this time.",
                ("later", true) => "Mesajını aldım, en kısa sürede ayrıntılı dönüş yapacağım.",
                ("later", false) => "Got your message, I will get back to you with details shortly.",
                (_, true) => or(ins, "Mesajın için teşekkürler."),
                (_, false) => or(ins, "Thanks for your message."),
            };
            if turkish { format!("Merhaba {name},\n\n{body}\n\nİyi çalışmalar") } else { format!("Hi {name},\n\n{body}\n\nBest regards") }
        }
        "classify" => json!({ "items": list(input, "items").iter().map(|it| json!({ "n": it["n"], "category": it["rule_category"], "needs_reply": truthy(&it["rule_needs_reply"]) })).collect::<Vec<_>>() }).to_string(),
        "ask" => {
            let c = list(input, "candidates");
            let first = c.first().ok_or_else(|| internal("ask: aday yok"))?;
            let (subject, who, sent) = (s(first, "subject"), or(s(first, "from_name"), s(first, "from_email")), first_sentence(s(first, "text")));
            let answer = if tr(s(input, "question")) || tr(subject) {
                format!("Bu soruyla ilgili {} posta buldum. En ilgilisi: \"{subject}\" ({who}). {sent}", c.len())
            } else {
                format!("I found {} related messages. The most relevant: \"{subject}\" ({who}). {sent}", c.len())
            };
            json!({ "answer": answer, "sources": c.iter().take(3).map(|x| x["n"].clone()).collect::<Vec<_>>() }).to_string()
        }
        "rule" => {
            let text = s(input, "text");
            let cats: [(&str, &regex::Regex); 5] = [("invoice", re!(r"(?i)fatura|invoice|makbuz|receipt")), ("newsletter", re!(r"(?i)bülten|bulten|newsletter")),
                ("notification", re!(r"(?i)bildirim|notification")), ("important", re!(r"(?i)önemli|onemli|important")), ("other", re!(r"(?i)diğer|diger|other"))];
            let category = cats.iter().find(|(_, r)| r.is_match(text)).map(|(c, _)| *c).unwrap_or("other");
            let (senders, low) = (list(input, "senders"), tr_lower(text));
            let sender = senders.iter().find(|x| !s(x, "name").is_empty() && low.contains(&tr_lower(s(x, "name")))).or(senders.first());
            let m = match sender {
                Some(x) => json!({ "from_domain": s(x, "email").split('@').nth(1) }),
                None => json!({ "subject_contains": re!(r#""([^"]+)""#).captures(text).map(|c| c[1].to_string()).unwrap_or_else(|| re!(r"\s+").split(text).next().unwrap_or("").to_string()) }),
            };
            json!({ "match": m, "category": category }).to_string()
        }
        "today" => json!({ "items": list(input, "candidates").iter().take(8).map(|c| {
            let kind = if truthy(&c["waiting"]) { "waiting" } else if re!(r"(?i)(?-u:\b)\d{1,2}[./]\d{1,2}(?-u:\b)|yarın|tomorrow|cuma|friday|son tarih|deadline").is_match(s(c, "text")) { "date" } else { "important" };
            let fs = first_sentence(s(c, "text"));
            json!({ "n": c["n"], "kind": kind, "text": format!("{}: {}", or(s(c, "from_name"), s(c, "from_email")), or(&fs, s(c, "subject"))) })
        }).collect::<Vec<_>>() }).to_string(),
        "rewrite" => {
            let t = s(input, "text");
            match s(input, "mode") {
                "shorten" => { let f = first_sentence(t); if f.is_empty() { cut(t, 120).to_string() } else { f } }
                "formal" => if tr(t) { format!("Sayın ilgili,\n\n{t}\n\nSaygılarımla") } else { format!("Dear Sir or Madam,\n\n{t}\n\nYours sincerely") },
                "friendly" => if tr(t) { format!("Selam!\n\n{t}\n\nSevgiler") } else { format!("Hi there!\n\n{t}\n\nCheers") },
                "fix" => {
                    let a = re!(r"[ \t]{2,}").replace_all(t, " ");
                    let b = re!(r"\s+([.,!?])").replace_all(&a, "$1");
                    re!(r"(^|[.!?]\s+)(\p{Ll})").replace_all(&b, |c: &regex::Captures| format!("{}{}", &c[1], c[2].chars().map(tr_upper_char).collect::<String>())).into_owned()
                }
                _ => format!("[{}] {t}", s(input, "language")),
            }
        }
        "translate" => format!("[{}] {}\n\n{}", s(input, "language"), s(input, "subject"), s(input, "text")),
        _ => return Err(internal(format!("bilinmeyen görev: {task}"))),
    })
}

// ---- ortak ----
struct Ctx {
    masked: bool,
    lang: String,
}
fn begin(app: &App, db: &Connection, feature: &str) -> Res<Ctx> {
    let st = settings::get(app, db)?;
    let provider = gs(&st, "ai_provider");
    if provider.is_empty() {
        return Err(err(409, "ai_not_configured", "AI sağlayıcısı ayarlanmamış"));
    }
    if !gb(st["ai_features"].as_object().unwrap_or(&Obj::new()), feature) {
        return Err(err(403, "ai_feature_disabled", "Bu AI özelliği ayarlardan kapatılmış"));
    }
    // Demo ağ kullanmaz: ayarda hangi sağlayıcı seçilirse seçilsin sahte sağlayıcı yanıtlar.
    if !app.demo && provider != "mock" {
        return Err(not_implemented("Gerçek AI sağlayıcısı (anthropic/openai/ollama)"));
    }
    Ok(Ctx { masked: gb(&st, "ai_mask"), lang: gs(&st, "language").to_string() })
}
fn parse(out: &str) -> Res<J> {
    serde_json::from_str(out).map_err(|_| err(502, "ai_bad_output", "Model geçerli JSON döndürmedi"))
}
fn ai_text(m: &Obj) -> String {
    let h = gs(m, "html");
    cut(&if h.is_empty() { gs(m, "text").to_string() } else { html_to_text(h) }, MAX_MSG).to_string() // HTML'de gizlenmiş metin modele gitmez
}
fn from_j(c: &J) -> J {
    json!({ "name": c["from_name"], "email": c["from_email"] })
}

fn thread_messages(db: &Connection, thread_id: i64, upto: Option<i64>) -> Res<(Vec<J>, bool)> {
    let mut all = rows(db, "SELECT m.* FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.thread_id = ? AND COALESCE(f.role,'') NOT IN ('trash','spam') ORDER BY m.date", [thread_id])?;
    if let Some(i) = upto.and_then(|u| all.iter().position(|r| gi(r, "id") == u)) {
        all.truncate(i + 1);
    }
    if all.is_empty() {
        return Err(err(404, "not_found", "konuşma yok"));
    }
    let (mine, mut seen) = (crate::store::my_emails(db)?, HashSet::new());
    let msgs: Vec<J> = all.iter().filter(|r| gs(r, "msgid").is_empty() || seen.insert(gs(r, "msgid").to_string())).map(|r| json!({
        "id": r["id"], "from_name": r["from_name"], "from_email": r["from_email"], "from_me": mine.contains(gs(r, "from_email")), "date": r["date"], "subject": r["subject"], "text": ai_text(r) })).collect();
    let (mut total, mut truncated, mut kept) = (0, false, Vec::new());
    for x in msgs.into_iter().rev() { // en yeni postalar kalır
        total += s(&x, "text").chars().count();
        if !kept.is_empty() && total > MAX_THREAD {
            truncated = true;
            break;
        }
        kept.insert(0, x);
    }
    Ok((kept, truncated))
}

pub fn summarize(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    begin(app, db, "summary")?;
    let (msgs, truncated) = thread_messages(db, safe_int(g(body, "thread_id")).unwrap_or(-1), None)?;
    let out = parse(&mock_complete("summary", &json!({ "messages": msgs }))?)?;
    let points: Vec<String> = list(&out, "points").iter().map(|p| no_urls(&plain(p.as_str().unwrap_or(""), 400))).filter(|p| !p.is_empty()).take(3).collect();
    if points.is_empty() {
        return Err(err(502, "ai_bad_output", "Model boş özet döndürdü"));
    }
    let asked = Some(no_urls(&plain(s(&out, "asked_of_you"), 400))).filter(|a| !a.is_empty());
    Ok(json!({ "points": points, "asked_of_you": asked, "truncated": truncated }))
}

pub fn draft_reply(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    begin(app, db, "draft")?;
    let r = row(db, "SELECT id, thread_id, account_id FROM messages WHERE id = ?", [safe_int(g(body, "message_id"))])?.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    let intent = g(body, "intent");
    if !intent.is_null() && !INTENTS.contains(&intent.as_str().unwrap_or("")) {
        return Err(bad(format!("intent şunlardan biri olmalı: {}", INTENTS.join(", "))));
    }
    let wish = cut(crate::html::js_trim(&js_str(g(body, "instruction"))), 2000).to_string();
    if wish.is_empty() && intent.is_null() {
        return Err(bad("instruction ya da intent gerekli"));
    }
    let (msgs, truncated) = thread_messages(db, gi(&r, "thread_id"), Some(gi(&r, "id")))?;
    let text = plain(&mock_complete("draft", &json!({ "messages": msgs, "instruction": wish, "intent": intent }))?, 20000);
    if text.is_empty() {
        return Err(err(502, "ai_bad_output", "Model boş taslak döndürdü"));
    }
    Ok(json!({ "text": text, "truncated": truncated }))
}

/// message_ids verilmezse: gelen kutusunda henüz kural tabanlı etiketi olan en yeni postalar. Yalnız yerel etiketi değiştirir.
pub fn classify_messages(app: &App, db: &Connection, body: &J) -> Res<J> {
    begin(app, db, "classify")?;
    let ids: Vec<i64> = body["message_ids"].as_array().map(|a| a.iter().filter_map(safe_int).collect()).unwrap_or_default();
    let all = if !ids.is_empty() {
        rows(db, &format!("SELECT * FROM messages WHERE id IN ({}) AND category_source IN ('rule','ai')", ph(ids.len())), params_from_iter(ids.iter()))?
    } else {
        let limit = safe_int(&body["limit"]).filter(|n| *n != 0).unwrap_or(30).min(200);
        rows(db, "SELECT m.* FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'inbox' AND m.category_source = 'rule' AND m.date >= ? ORDER BY m.date DESC LIMIT ?",
            params![safe_int(&body["since"]).unwrap_or(0), limit])?
    };
    let mut changed = 0;
    for batch in all.chunks(15) {
        let items: Vec<J> = batch.iter().enumerate().map(|(j, r)| json!({ "n": j + 1, "rule_category": r["category"], "rule_needs_reply": r["needs_reply"] })).collect();
        let out = parse(&mock_complete("classify", &json!({ "items": items }))?)?;
        tx(db, || {
            for it in list(&out, "items") {
                // Modelin uydurduğu sıra numarası ya da kategori yok sayılır.
                let (Some(r), Some(cat)) = (it["n"].as_i64().and_then(|n| batch.get((n - 1) as usize)), CATEGORIES.iter().find(|c| Some(**c) == it["category"].as_str())) else { continue };
                let nr = truthy(&it["needs_reply"]);
                if gs(r, "category") != *cat || gb(r, "needs_reply") != nr {
                    changed += 1;
                }
                exec(db, "UPDATE messages SET category = ?, needs_reply = ?, category_source = 'ai' WHERE id = ? AND category_source IN ('rule','ai')", params![cat, nr, gi(r, "id")])?;
            }
            Ok(())
        })?;
    }
    if changed > 0 {
        app.emit(db, "mail", json!({}));
    }
    Ok(json!({ "classified": all.len(), "changed": changed }))
}

pub fn ask(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    begin(app, db, "ask")?;
    let q = cut(crate::html::js_trim(&js_str(g(body, "question"))), 500).to_string();
    if q.is_empty() {
        return Err(bad("question gerekli"));
    }
    let found = match question_to_fts(&q) {
        Some(fts) => rows(db, "SELECT m.* FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid JOIN folders f ON f.id = m.folder_id
    WHERE messages_fts MATCH ? AND COALESCE(f.role,'') NOT IN ('trash','spam') AND COALESCE(m.screen,'') <> 'blocked' ORDER BY bm25(messages_fts) LIMIT 8", [fts])?,
        None => vec![],
    };
    if found.is_empty() {
        return Ok(json!({ "answer": null, "sources": [], "no_results": true }));
    }
    let cands: Vec<J> = found.iter().enumerate().map(|(i, r)| json!({ "n": i + 1, "id": r["id"], "thread_id": r["thread_id"], "subject": r["subject"],
        "from_name": r["from_name"], "from_email": r["from_email"], "date": r["date"], "text": cut(&ai_text(r), 2500) })).collect();
    let out = parse(&mock_complete("ask", &json!({ "question": q, "candidates": cands }))?)?;
    let mut used = HashSet::new();
    let sources: Vec<J> = list(&out, "sources").iter().filter_map(|n| n.as_i64()).filter(|n| used.insert(*n)).filter_map(|n| cands.get((n - 1) as usize))
        .map(|c| json!({ "message_id": c["id"], "thread_id": c["thread_id"], "subject": c["subject"], "from": from_j(c), "date": c["date"] })).collect();
    Ok(json!({ "answer": plain(s(&out, "answer"), 4000), "no_results": false, "sources": sources }))
}

/// Düz dille kural -> yapılandırılmış kural + önizleme. Kaydetmez; kullanıcı onayı POST /api/rules ile gelir.
pub fn rule_from_text(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    begin(app, db, "rules")?;
    let t = cut(crate::html::js_trim(&js_str(g(body, "text"))), 500).to_string();
    if t.is_empty() {
        return Err(bad("text gerekli"));
    }
    // Modelin "Sepetim" gibi bir adı alan adına çevirebilmesi için kutudaki ilgili göndericiler veri olarak verilir.
    let low = tr_lower(&t);
    let words: Vec<&str> = re!(r"[\p{L}\p{N}]{3,}").find_iter(&low).map(|m| m.as_str()).collect();
    let senders: Vec<J> = rows(db, "SELECT from_name AS name, from_email AS email, COUNT(*) c FROM messages GROUP BY from_email ORDER BY c DESC", [])?.into_iter()
        .filter(|x| { let hay = tr_lower(&format!("{} {}", gs(x, "name"), gs(x, "email"))); words.iter().any(|w| hay.contains(w)) }).take(30).map(J::Object).collect();
    let out = parse(&mock_complete("rule", &json!({ "text": t, "senders": senders }))?)?;
    let m: Obj = out["match"].as_object().map(|o| o.iter().filter(|(_, v)| v.as_str() != Some("")).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
    let rule = json!({ "match": m, "category": out["category"] });
    if let Some(e) = validate_rule(&rule) {
        return Err(err(502, "ai_bad_output", format!("Model geçerli bir kural üretemedi ({e})")));
    }
    let (count, samples, _) = crate::routes::rule_preview(db, rule.as_object().unwrap_or(&Obj::new()))?;
    Ok(json!({ "rule": rule, "description": t, "preview": { "count": count, "samples": samples } }))
}

/// "Bugün" özeti: bugünkü önemli postalar + yanıt bekleyenler; her madde kaynak konuşmaya bağlanır. Hiçbir şeyi değiştirmez.
pub fn today(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    begin(app, db, "today")?;
    let tz = g(body, "tz");
    let off = if tz.is_null() || tz.as_str() == Some("") { Some(0) } else { safe_int(tz) }.filter(|o| o.abs() <= 900).ok_or_else(|| bad("tz dakika cinsinden tam sayı olmalı"))?;
    let now = now_ms();
    let start = (now - off * 60000).div_euclid(86_400_000) * 86_400_000 + off * 60000; // kullanıcının yerel gün başlangıcı
    let found = rows(db, "SELECT m.* FROM messages m JOIN folders f ON f.id = m.folder_id JOIN threads t ON t.id = m.thread_id
    WHERE f.role = 'inbox' AND m.screen IS NULL AND m.snoozed_until IS NULL AND t.muted = 0
      AND ((m.category = 'important' AND m.date >= ?) OR (m.needs_reply = 1 AND m.answered = 0 AND m.date >= ?)) ORDER BY m.date DESC LIMIT 60", [start, now - 14 * 86_400_000])?;
    let (mut seen, mut cands) = (HashSet::new(), Vec::new());
    for r in &found { // konuşma başına en yeni posta
        if cands.len() >= 20 || !seen.insert(gi(r, "thread_id")) {
            continue;
        }
        cands.push(json!({ "n": cands.len() + 1, "id": r["id"], "thread_id": r["thread_id"], "subject": r["subject"], "from_name": r["from_name"], "from_email": r["from_email"],
            "date": r["date"], "waiting": gb(r, "needs_reply") && !gb(r, "answered"), "text": cut(&ai_text(r), 1200) }));
    }
    if cands.is_empty() {
        return Ok(json!({ "items": [], "empty": true }));
    }
    let out = parse(&mock_complete("today", &json!({ "candidates": cands }))?)?;
    let (mut used, mut items) = (HashSet::new(), Vec::new());
    for it in list(&out, "items") {
        let text = re!(r"\s+").replace_all(&no_urls(&plain(s(it, "text"), 400)), " ").into_owned();
        // Modelin uydurduğu numara ya da yinelenen madde atılır.
        let Some(c) = it["n"].as_i64().and_then(|n| cands.get((n - 1) as usize)).filter(|c| !text.is_empty() && used.insert(c["n"].as_i64())) else { continue };
        let kind = Some(s(it, "kind")).filter(|k| ["important", "waiting", "date"].contains(k)).unwrap_or(if truthy(&c["waiting"]) { "waiting" } else { "important" });
        items.push(json!({ "text": text, "kind": kind, "thread_id": c["thread_id"], "message_id": c["id"], "subject": c["subject"], "from": from_j(c), "date": c["date"] }));
    }
    items.truncate(8);
    Ok(json!({ "items": items, "empty": false }))
}

fn language(code: &J, fallback: Option<&str>) -> Res<String> {
    let c = code.as_str().filter(|c| !c.is_empty()).or(if code.is_null() || code.as_str() == Some("") { fallback } else { None });
    c.filter(|c| LANGS.contains(c)).map(String::from).ok_or_else(|| bad(format!("language şunlardan biri olmalı: {}", LANGS.join(", "))))
}
/// Geri açılabilir maskeleme (çıktısı kullanıcıya metin olarak dönen dönüştürme/çeviri için): asıl değer makineden çıkmaz.
fn through_mask(cx: &Ctx, text: &str, f: impl FnOnce(&str) -> Res<String>) -> Res<String> {
    if !cx.masked {
        return f(text);
    }
    let m = mask_reversible(text);
    Ok(m.restore(&f(&m.text)?))
}

/// Yazarken metni dönüştür. Yalnız metin döner; kullanıcı önizleyip "uygula" der.
pub fn rewrite(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let cx = begin(app, db, "rewrite")?;
    let mode = gs(body, "mode");
    if !MODES.contains(&mode) {
        return Err(bad(format!("mode şunlardan biri olmalı: {}", MODES.join(", "))));
    }
    let t = crate::html::js_trim(gs(body, "text"));
    if t.is_empty() {
        return Err(bad("text gerekli"));
    }
    if t.encode_utf16().count() > 20000 {
        return Err(err(413, "too_large", "Metin çok uzun (en çok 20000 karakter)"));
    }
    let lang = if mode == "translate" { Some(language(g(body, "language"), None)?) } else { None };
    let out = through_mask(&cx, t, |x| Ok(plain(&mock_complete("rewrite", &json!({ "text": x, "mode": mode, "language": lang }))?, 30000)))?;
    if out.is_empty() {
        return Err(err(502, "ai_bad_output", "Model boş metin döndürdü"));
    }
    Ok(json!({ "text": out, "mode": mode, "language": lang }))
}

/// Postayı kullanıcının diline çevir (yalnız gösterim; posta değişmez).
pub fn translate(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let cx = begin(app, db, "translate")?;
    let r = row(db, "SELECT * FROM messages WHERE id = ?", [safe_int(g(body, "message_id"))])?.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    let lang = language(g(body, "language"), Some(if cx.lang == "en" { "en" } else { "tr" }))?;
    let full = if gs(&r, "html").is_empty() { gs(&r, "text").to_string() } else { html_to_text(gs(&r, "html")) };
    let part = cut(&full, MAX_MSG * 2);
    let subject = if cx.masked { mask(gs(&r, "subject")) } else { gs(&r, "subject").to_string() };
    let out = through_mask(&cx, part, |x| Ok(plain(&mock_complete("translate", &json!({ "subject": subject, "text": x, "language": lang }))?, 40000)))?;
    if out.is_empty() {
        return Err(err(502, "ai_bad_output", "Model boş çeviri döndürdü"));
    }
    Ok(json!({ "text": out, "language": lang, "truncated": full.len() > part.len() }))
}

pub fn status(app: &App, db: &Connection) -> Res<J> {
    let st = settings::get(app, db)?;
    let (p, on) = (gs(&st, "ai_provider"), !gs(&st, "ai_provider").is_empty());
    let model = Some(gs(&st, "ai_model")).filter(|m| !m.is_empty()).or((p == "anthropic").then_some("claude-haiku-5-5"));
    let feats: Obj = st["ai_features"].as_object().map(|f| f.iter().map(|(k, v)| (k.clone(), json!(on && truthy(v)))).collect()).unwrap_or_default();
    Ok(json!({ "configured": on, "provider": st["ai_provider"], "model": model, "local": p == "ollama", "mask": st["ai_mask"], "features": feats }))
}

pub fn test(app: &App, db: &Connection) -> Res<J> {
    if app.demo {
        return Ok(json!({ "ok": true, "demo": true })); // demo ağ kullanmaz
    }
    if gs(&settings::get(app, db)?, "ai_provider") == "mock" {
        return Ok(json!({ "ok": true }));
    }
    Err(not_implemented("AI sağlayıcı sınaması"))
}
