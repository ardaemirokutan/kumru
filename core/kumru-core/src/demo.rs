// --demo: ağ kullanmayan uydurma posta kutusu. Tek doğruluk kaynağı Node'un src/demo.js tohumudur: core/tools/export.mjs onu
// tablo dökümü olarak data/seed.json'a aktarır (Node'a dokunmadan); burada yalnız göreli zamanlar ve sırlar açılışta hesaplanır.
// Tüm adresler example.com / example.org / example.net altındadır; hiçbiri gerçek değildir.
use crate::app::App;
use crate::db::*;
use crate::store::{ingest, Addr, NewMessage};
use crate::util::*;
use rusqlite::types::Value as Sql;
use rusqlite::{params_from_iter, Connection};
use serde_json::json;
use std::sync::atomic::Ordering;
use std::sync::{Arc, LazyLock};

pub static SEED: LazyLock<J> = LazyLock::new(|| serde_json::from_str(include_str!("../data/seed.json")).expect("seed.json"));

/// 1x1 saydam PNG; demo kipinde görsel vekili ağa çıkmak yerine bunu döner.
pub fn demo_png() -> Vec<u8> {
    b64_decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==").unwrap_or_default()
}

// Sütun adları derleme anında gömülen döküm dosyasından gelir (kullanıcı girdisi değil); yine de yalnız [a-z_] kabul edilir.
fn ident(s: &str) -> Res<&str> {
    if !s.is_empty() && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') { Ok(s) } else { Err(internal("tohum: geçersiz ad")) }
}

pub fn seed(app: &App, db: &Connection, now: i64) -> Res<()> {
    let now = now / 1000 * 1000; // posta tarihleri saniye duyarlıklıdır (Node'da Date başlığından gelir)
    let day3 = iso(now + 3 * 86_400_000)[..10].replace('-', "");
    let tables = SEED["tables"].as_object().ok_or_else(|| internal("tohum: tables yok"))?;
    tx(db, || {
        for (table, list) in tables {
            for r in list.as_array().into_iter().flatten().filter_map(|r| r.as_object()) {
                let cols = r.keys().map(|k| ident(k)).collect::<Res<Vec<_>>>()?;
                let vals: Vec<Sql> = r.values().map(|v| match v.as_object() {
                    Some(o) if o.contains_key("$t") => Sql::Integer(now + gi(o, "$t")),
                    Some(o) if o.contains_key("$secret") => Sql::Text(crate::secret::encrypt(&app.key, gs(o, "$secret"))),
                    Some(o) if o.contains_key("$b64") => Sql::Blob(b64_decode(gs(o, "$b64")).unwrap_or_default()),
                    Some(o) if o.contains_key("$tpl") => Sql::Blob(gs(o, "$tpl").replace("@@DAY3@@", &day3).into_bytes()),
                    _ => jsql(v),
                }).collect();
                exec(db, &format!("INSERT INTO {} ({}) VALUES ({})", ident(table)?, cols.join(", "), ph(cols.len())), params_from_iter(vals))?;
            }
        }
        // FTS dizini dökümde yoktur; postalardan yeniden kurulur (ingest ile aynı içerik).
        exec(db, "INSERT INTO messages_fts (rowid, subject, sender, body) SELECT id, subject, from_name || ' ' || from_email, substr(text, 1, 100000) FROM messages", [])?;
        Ok(())
    })?;
    *app.settings_cache.lock().expect("kilit") = None;
    Ok(())
}

/// POST /api/demo/event (yalnız demo): arayüz testleri için olay üretir. type: 'new_mail' | 'reminder'.
pub async fn demo_event(app: &Arc<App>, body: &Obj) -> Res<J> {
    match gs(body, "type") {
        "new_mail" => {
            let id = {
                let db = app.db();
                let f = row(&db, "SELECT id, account_id FROM folders WHERE role = 'inbox' ORDER BY id LIMIT 1", [])?.ok_or_else(|| err(404, "not_found", "klasör yok"))?;
                let (seq, now) = (app.demo_seq.fetch_add(1, Ordering::SeqCst) + 1, now_ms());
                ingest(app, &db, &NewMessage {
                    account_id: gi(&f, "account_id"), folder_id: gi(&f, "id"), msgid: Some(format!("<demo-olay-{now}-{seq}@example.com>")),
                    subject: format!("Yeni posta (demo {seq})"), from: Addr { name: "Elif Kaya".into(), email: "elif@example.net".into() },
                    to: vec![Addr { name: "Deniz Yılmaz".into(), email: "deniz@example.com".into() }], date: now - 1000,
                    text: "Bu posta demo tetiğiyle şimdi geldi. Akşam müsait misin?".into(), ..Default::default()
                })?
            };
            crate::mail::on_new_inbox_message(app, id, true).await?; // gerçek yeni postayla aynı yol: new_mail olayı buradan çıkar
            let db = app.db();
            let t = int(&db, "SELECT thread_id FROM messages WHERE id = ?", [id])?;
            app.emit(&db, "mail", json!({ "thread_ids": [t] }));
            Ok(json!({ "ok": true, "message_id": id, "thread_id": t }))
        }
        "reminder" => {
            let db = &app.db();
            let t = match g(body, "thread_id") {
                J::Null => row(db, "SELECT m.thread_id AS id FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'sent' ORDER BY m.date DESC LIMIT 1", [])?,
                v => row(db, "SELECT id FROM threads WHERE id = ?", [jsql(&json!(js_num(v)))])?,
            }.map(|r| gi(&r, "id")).ok_or_else(|| err(404, "not_found", "konuşma yok"))?;
            exec(db, "UPDATE threads SET reminded_at = ? WHERE id = ?", [now_ms(), t])?;
            app.emit(db, "reminder", json!({ "thread_ids": [t] }));
            Ok(json!({ "ok": true, "thread_id": t }))
        }
        _ => Err(bad("type 'new_mail' ya da 'reminder' olmalı")),
    }
}
