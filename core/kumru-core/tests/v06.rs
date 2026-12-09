//! v0.6 motor (Node `test/unit/v06.test.js` karşılığı): arama süzgeçleri ve alaka sırası, göç 4, depolama, Okul sınıfı,
//! özet dayanakları, AI ana anahtarı. Ağ yok: AI sağlayıcısı `AppOptions.fetch` taklidiyle oynanır.
use kumru_core::app::{App, AppOptions};
use kumru_core::db::{exec, int, row};
use kumru_core::http::{Fetch, Request, Response};
use kumru_core::store::{Addr, NewAttachment, NewMessage};
use kumru_core::util::*;
use kumru_core::{ai, settings, storage, store};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const DAY: i64 = 86_400_000;
type Calls = Arc<Mutex<Vec<J>>>;

/// Bir hesap (ben@example.com) + gelen kutusu. replies: Anthropic taklidinin sırayla döndüreceği metinler.
fn setup(replies: Vec<&str>) -> (Arc<App>, Calls) {
    let calls: Calls = Default::default();
    let (c, queue) = (calls.clone(), Arc::new(Mutex::new(replies.into_iter().map(String::from).collect::<Vec<_>>())));
    let f: Fetch = Arc::new(move |r: Request| {
        c.lock().unwrap().push(serde_json::from_slice(&r.body).unwrap_or(J::Null));
        let mut q = queue.lock().unwrap();
        let text = if q.is_empty() { "{}".to_string() } else { q.remove(0) };
        Box::pin(async move { Ok(Response { status: 200, headers: vec![], body: json!({ "content": [{ "type": "text", "text": text }], "stop_reason": "end_turn" }).to_string().into_bytes() }) })
    });
    let app = App::create(AppOptions { quiet: true, no_backends: true, fetch: Some(f), ..Default::default() }).expect("uygulama");
    {
        let db = app.db();
        let a = json!({ "name": "Ben", "email": "ben@example.com", "provider": "other", "imap_host": "imap.example.com", "imap_port": 993, "imap_security": "tls",
            "smtp_host": "smtp.example.com", "smtp_port": 465, "smtp_security": "tls", "username": "ben@example.com", "password": "gizli" });
        kumru_core::accounts::insert_account(&app, &db, a.as_object().unwrap(), false).unwrap();
        exec(&db, "INSERT INTO folders (id, account_id, path, name, role) VALUES (1, 1, 'INBOX', 'INBOX', 'inbox')", []).unwrap();
    }
    (app, calls)
}
static UID: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(1);
fn add(app: &App, from: (&str, &str), subject: &str, text: &str, ago: i64, att: Option<(usize, Option<&str>)>) -> i64 {
    let m = NewMessage {
        account_id: 1, folder_id: 1, uid: Some(UID.fetch_add(1, std::sync::atomic::Ordering::SeqCst)), msgid: Some(format!("<{subject}-{ago}@example.net>")),
        subject: subject.into(), from: Addr { name: from.0.into(), email: from.1.into() }, to: vec![Addr { name: String::new(), email: "ben@example.com".into() }],
        date: now_ms() - ago, text: text.into(),
        attachments: att.map(|(n, part)| vec![NewAttachment { filename: "a.pdf".into(), mime: "application/pdf".into(), size: n as i64, content: Some(vec![1; n]), part: part.map(String::from), ..Default::default() }]).unwrap_or_default(),
        ..Default::default()
    };
    store::ingest(app, &app.db(), &m).unwrap()
}
fn subjects(app: &App, q: &str) -> Vec<String> {
    let m: HashMap<String, String> = [("box", "all"), ("q", q)].into_iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    store::list_threads(app, &app.db(), &m).unwrap()["threads"].as_array().unwrap().iter().map(|t| t["subject"].as_str().unwrap().to_string()).collect()
}
fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v
}
fn obj(v: J) -> Obj {
    v.as_object().unwrap().clone()
}

#[test]
fn arama_suzgecleri_turkce_esdegerlik_goreli_gunler() {
    let (app, _) = setup(vec![]);
    add(&app, ("İrem Işık", "irem@okul.example.com"), "IŞIK deneyi raporu", "Çağrı yarın son ödeme günü dedi.", 60_000, Some((10, None)));
    add(&app, ("Can", "can@example.net"), "Son gün ödeme", "ödeme son değil", 3 * DAY, None);
    let old = add(&app, ("Can", "can@example.net"), "Eski posta", "geçen ay", 40 * DAY, None);
    exec(&app.db(), "UPDATE messages SET seen = 1 WHERE subject = 'Son gün ödeme'", []).unwrap();
    exec(&app.db(), "INSERT INTO folders (id, account_id, path, name, role) VALUES (2, 1, 'Okul/Duyurular', 'Duyurular', NULL)", []).unwrap();
    exec(&app.db(), "UPDATE messages SET folder_id = 2 WHERE id = ?", [old]).unwrap();
    let one = vec!["IŞIK deneyi raporu".to_string()];
    for q in ["from:İREM", "from:ırem", "subject:ışık", "isik", "CAGRI", "has:attachment", "after:bugün", "\"son ödeme\""] {
        assert_eq!(subjects(&app, q), one, "{q}");
    }
    assert_eq!(subjects(&app, "is:unread can"), vec!["Eski posta"]);
    assert_eq!(subjects(&app, "in:\"okul/duyurular\""), vec!["Eski posta"]);
    assert_eq!(subjects(&app, "in:Duyurular"), vec!["Eski posta"]);
    assert_eq!(subjects(&app, "before:hafta"), vec!["Eski posta"]);
    assert_eq!(sorted(subjects(&app, "after:hafta")), vec!["IŞIK deneyi raporu", "Son gün ödeme"]);
    assert_eq!(sorted(subjects(&app, "son ödeme")), vec!["IŞIK deneyi raporu", "Son gün ödeme"]);
    assert!(subjects(&app, "after:dün before:bugün").is_empty());
}

#[test]
fn arama_yeni_posta_aninda_dizinde_alaka_sirasi_ve_suzgec_yaniti() {
    let (app, _) = setup(vec![]);
    add(&app, ("A", "a@example.net"), "Haftalık özet", "kapadokya kapadokya kapadokya gezisi", 5000, None);
    add(&app, ("A", "a@example.net"), "Kapadokya gezisi", "program ekte", 9000, None);
    add(&app, ("A", "a@example.net"), "Başka", "yalnız bir kez kapadokya geçer", 1000, None);
    let q = |pairs: &[(&str, &str)]| -> J {
        let m: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        store::search(&app, &app.db(), &m).unwrap()
    };
    assert_eq!(q(&[("q", "balon")])["threads"], json!([]));
    add(&app, ("A", "a@example.net"), "Balon turu", "yarın sabah", 0, None);
    let r = q(&[("q", "balon is:unread")]);
    assert_eq!(r["threads"][0]["subject"], "Balon turu");
    assert_eq!(r["filters"], json!([{ "key": "is", "value": "unread" }]));
    assert_eq!(r["terms"], json!(["balon"]));
    assert_eq!(r["sort"], "date");
    let rel = q(&[("q", "kapadokya"), ("sort", "relevance"), ("limit", "2")]);
    assert_eq!(rel["sort"], "relevance");
    assert_eq!(rel["threads"][0]["subject"], "Kapadokya gezisi");
    assert_eq!(rel["next_cursor"], "r2");
    let rest = q(&[("q", "kapadokya"), ("sort", "relevance"), ("limit", "2"), ("cursor", "r2")]);
    assert_eq!(rest["threads"].as_array().unwrap().len(), 1);
    assert_eq!(rest["next_cursor"], J::Null);
    let m: HashMap<String, String> = [("q".to_string(), "x".to_string()), ("sort".to_string(), "yanlis".to_string())].into();
    assert_eq!(store::search(&app, &app.db(), &m).unwrap_err().status, 400);
}

#[test]
fn goc_4_arama_dizinini_katlamayla_yeniden_kurar() {
    let dir = std::env::temp_dir().join(format!("kumru-g4-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("k.db");
    {
        let db = kumru_core::db::open_db(Some(&file)).unwrap();
        db.execute_batch("INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, created_at)
            VALUES (1, 'B', 'b@example.com', 'other', 'h', 993, 'tls', 'h', 465, 'tls', 'b', 'x', 0);
          INSERT INTO folders (id, account_id, path, name, role) VALUES (1, 1, 'INBOX', 'INBOX', 'inbox');
          INSERT INTO threads (id, account_id) VALUES (1, 1);
          INSERT INTO messages (id, account_id, folder_id, uid, thread_id, subject, from_name, from_email, date, text) VALUES (1, 1, 1, 1, 1, 'Çağrı', 'Işıl', 'isil@example.net', 0, 'ılık su');
          DELETE FROM messages_fts; INSERT INTO messages_fts (rowid, subject, sender, body) VALUES (1, 'Çağrı', 'Işıl isil@example.net', 'ılık su');
          DROP TABLE moved_no_uid; PRAGMA user_version = 3;").unwrap();
        assert_eq!(int(&db, "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH '\"ilik\"*'", []).unwrap(), 0);
    }
    let db = kumru_core::db::open_db(Some(&file)).unwrap();
    assert_eq!(int(&db, "PRAGMA user_version", []).unwrap(), kumru_core::db::SCHEMA_VERSION);
    for q in ["\"ilik\"*", "\"cagri\"*", "\"isil\"*"] {
        assert_eq!(int(&db, "SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH ?", [q]).unwrap(), 1, "{q}");
    }
    drop(db);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn depolama_yalniz_yeniden_indirilebilir_ek_ve_onbellek_silinir() {
    let (app, _) = setup(vec![]);
    let old = add(&app, ("A", "a@example.net"), "Eski ekli", "x", 40 * DAY, Some((5000, Some("2"))));
    let fresh = add(&app, ("A", "a@example.net"), "Yeni ekli", "x", 0, Some((3000, Some("2"))));
    let local = add(&app, ("A", "a@example.net"), "Parçasız", "x", 40 * DAY, Some((1000, None)));
    let st = storage::info(&app, &app.db()).unwrap();
    assert!(st["database"].as_i64().unwrap() > 0);
    assert_eq!((st["attachments"].as_i64(), st["attachments_removable"].as_i64(), st["cache"].as_i64()), (Some(9000), Some(8000), Some(0)));
    assert_eq!(storage::clear(&app, &app.db(), &Obj::new()).unwrap_err().status, 400);
    assert_eq!(storage::clear(&app, &app.db(), &obj(json!({ "attachments_older_than_days": -1 }))).unwrap_err().status, 400);
    let r = storage::clear(&app, &app.db(), &obj(json!({ "cache": true, "attachments_older_than_days": 30 }))).unwrap();
    assert_eq!((r["attachments_cleared"].as_i64(), r["attachment_bytes"].as_i64(), r["storage"]["attachments"].as_i64()), (Some(1), Some(5000), Some(4000)));
    assert_eq!(int(&app.db(), "SELECT COUNT(*) FROM messages", []).unwrap(), 3, "posta silinmez");
    let tid = int(&app.db(), "SELECT thread_id FROM messages WHERE id = ?", [old]).unwrap();
    assert_eq!(store::get_thread(&app, &app.db(), tid, false, "").unwrap().unwrap()["messages"][0]["attachments"][0]["state"], "remote");
    assert_eq!(int(&app.db(), "SELECT content IS NOT NULL FROM attachments WHERE message_id = ?", [local]).unwrap(), 1);
    assert_eq!(settings::patch(&app, &app.db(), &obj(json!({ "attachment_keep_days": 9999 }))).unwrap_err().status, 400);
    exec(&app.db(), "UPDATE messages SET date = ? WHERE id = ?", [now_ms() - 10 * DAY, fresh]).unwrap();
    settings::patch(&app, &app.db(), &obj(json!({ "attachment_keep_days": 7 }))).unwrap();
    app.tick(now_ms()).await;
    assert_eq!(int(&app.db(), "SELECT content IS NULL FROM attachments WHERE message_id = ?", [fresh]).unwrap(), 1);
}

#[test]
fn okul_alan_adi_ve_kalip_otomatik_ozet_bayragi() {
    let (app, _) = setup(vec![]);
    let cat = |id: i64| row(&app.db(), "SELECT category FROM messages WHERE id = ?", [id]).unwrap().map(|r| gs(&r, "category").to_string()).unwrap();
    let before = add(&app, ("Müdürlük", "mudur@okul.example.com"), "Gezi", "Kısa", 2000, None);
    assert_eq!(cat(before), "important");
    assert_eq!(cat(add(&app, ("Sistem", "bildirim@example.org"), "e-Okul: not girişi", "x", 1500, None)), "school");
    assert_eq!(settings::patch(&app, &app.db(), &obj(json!({ "school_domains": ["okul .example"] }))).unwrap_err().status, 400);
    assert_eq!(settings::patch(&app, &app.db(), &obj(json!({ "school_domains": "okul.example.com" }))).unwrap_err().status, 400);
    assert_eq!(settings::patch(&app, &app.db(), &obj(json!({ "school_domains": ["@OKUL.example.com"] }))).unwrap()["school_domains"], json!(["okul.example.com"]));
    assert_eq!(cat(before), "school");
    let long = add(&app, ("Öğretmen", "ogretmen@sinif.okul.example.com"), "Dönem planı", &"Ders planı ayrıntıları. ".repeat(80), 1000, None);
    assert_eq!(cat(long), "school");
    let flag = |id: i64| {
        let tid = int(&app.db(), "SELECT thread_id FROM messages WHERE id = ?", [id]).unwrap();
        store::get_thread(&app, &app.db(), tid, false, "").unwrap().unwrap()["auto_summary"].clone()
    };
    assert_eq!(flag(long), false);
    settings::patch(&app, &app.db(), &obj(json!({ "ai_provider": "mock" }))).unwrap();
    assert_eq!(flag(long), true);
    assert_eq!(flag(before), false);
    settings::patch(&app, &app.db(), &obj(json!({ "ai_features": { "auto_summary": false } }))).unwrap();
    assert_eq!(flag(long), false);
    assert_eq!(store::list_folders(&app.db()).unwrap()["counts"]["inbox"]["school"], 3);
    assert_eq!(kumru_core::accounts::school_suggestion("ogr@okul.example.com", "microsoft365").as_deref(), Some("okul.example.com"));
    assert_eq!(kumru_core::accounts::school_suggestion("a@uni.edu.tr", "other").as_deref(), Some("uni.edu.tr"));
    assert_eq!(kumru_core::accounts::school_suggestion("a@education.example.com", "other"), None);
}

#[tokio::test]
async fn ozet_dayanaklari_birebir_alinti_ve_sahte_saglayici() {
    let out = r#"{"points":["Kapora cumaya kadar.","Uydurma madde."],"asked_of_you":"","sources":[{"point":1,"quote":"Kapora cumaya kadar gönderilmeli."},{"point":2,"quote":"Bu cümle postada yok."},{"point":9,"quote":"Kişi başı 1.000 TL."}]}"#;
    let (app, calls) = setup(vec![out]);
    settings::patch(&app, &app.db(), &obj(json!({ "ai_provider": "anthropic", "ai_api_key": "sk-ant-test" }))).unwrap();
    let id = add(&app, ("Can", "can@example.net"), "Gezi", "Merhaba,\nKapora cumaya kadar\n  gönderilmeli. Kişi başı 1.000 TL.", 0, None);
    let tid = int(&app.db(), "SELECT thread_id FROM messages WHERE id = ?", [id]).unwrap();
    let r = ai::summarize(&app, &obj(json!({ "thread_id": tid }))).await.unwrap();
    assert_eq!(r["sources"], json!([{ "point": 1, "message_id": id, "quote": "Kapora cumaya kadar\n  gönderilmeli.", "offset": 9 }]));
    let system = calls.lock().unwrap()[0]["system"].to_string();
    assert!(system.contains("copied character for character") && system.contains("do not write that point"));
    // Sahte sağlayıcı (demo) da dayanak üretir; her alıntı postanın text alanında offset'te birebir durur.
    let demo = App::create(AppOptions { quiet: true, demo: true, no_backends: true, ..Default::default() }).unwrap();
    settings::patch(&demo, &demo.db(), &obj(json!({ "ai_provider": "mock" }))).unwrap();
    let dt = int(&demo.db(), "SELECT thread_id FROM messages WHERE subject LIKE '%Kapadokya%' LIMIT 1", []).unwrap();
    let d = ai::summarize(&demo, &obj(json!({ "thread_id": dt }))).await.unwrap();
    assert!(!d["sources"].as_array().unwrap().is_empty());
    for s in d["sources"].as_array().unwrap() {
        let text = row(&demo.db(), "SELECT text FROM messages WHERE id = ?", [s["message_id"].as_i64().unwrap()]).unwrap().map(|r| gs(&r, "text").to_string()).unwrap();
        let units: Vec<u16> = text.encode_utf16().collect();
        let off = s["offset"].as_u64().unwrap() as usize;
        let q: Vec<u16> = s["quote"].as_str().unwrap().encode_utf16().collect();
        assert_eq!(&units[off..off + q.len()], &q[..]);
    }
}

#[tokio::test]
async fn ai_ana_anahtari_kapaliyken_hicbir_istek_yapilmaz() {
    let (app, calls) = setup(vec![]);
    settings::patch(&app, &app.db(), &obj(json!({ "ai_provider": "anthropic", "ai_api_key": "sk-ant-test", "ai_features": { "classify": true }, "ai_enabled": false }))).unwrap();
    let id = add(&app, ("Can", "can@example.net"), "Soru", "Akşam uygun musun?", 0, None);
    let tid = int(&app.db(), "SELECT thread_id FROM messages WHERE id = ?", [id]).unwrap();
    let code = |r: Res<J>| r.unwrap_err().code;
    assert_eq!(code(ai::summarize(&app, &obj(json!({ "thread_id": tid }))).await), "ai_feature_disabled");
    assert_eq!(code(ai::classify_messages(&app, &json!({})).await), "ai_feature_disabled");
    assert_eq!(code(ai::ask(&app, &obj(json!({ "question": "akşam ne var" }))).await), "ai_feature_disabled");
    assert_eq!(code(ai::today(&app, &Obj::new()).await), "ai_feature_disabled");
    assert_eq!(code(ai::draft_reply(&app, &obj(json!({ "message_id": id, "intent": "accept" }))).await), "ai_feature_disabled");
    assert_eq!(code(ai::translate(&app, &obj(json!({ "message_id": id }))).await), "ai_feature_disabled");
    app.emit(&app.db(), "mail", json!({}));
    tokio::time::sleep(std::time::Duration::from_millis(2300)).await; // otomatik sınıflandırma gecikmesi
    assert_eq!(calls.lock().unwrap().len(), 0);
    let st = ai::status(&app, &app.db()).unwrap();
    assert_eq!((st["configured"].clone(), st["enabled"].clone()), (json!(false), json!(false)));
    assert!(st["features"].as_object().unwrap().values().all(|v| v == false));
    let mut keys: Vec<String> = settings::public(&app, &app.db()).unwrap()["ai_features"].as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["ask", "auto_summary", "classify", "draft", "rewrite", "rules", "summary", "today", "translate"]);
    assert_eq!(settings::patch(&app, &app.db(), &obj(json!({ "ai_enabled": "evet" }))).unwrap_err().status, 400);
    settings::patch(&app, &app.db(), &obj(json!({ "ai_enabled": true, "ai_features": { "translate": false } }))).unwrap();
    assert_eq!(code(ai::translate(&app, &obj(json!({ "message_id": id }))).await), "ai_feature_disabled");
    assert_eq!(calls.lock().unwrap().len(), 0, "kapalı tek özellik de istek yapmaz");
}

// Göreli gün yaz saati geçişinde de takvim günüyle: "dün" önceki günün yerel gece yarısı (24 saat çıkarmak 1 saat kaydırırdı).
// TZ yalnız bu testte; bu dosyada başka yerel saat kullanan test yok.
#[test]
fn arama_goreli_gun_yaz_saati_gecisinde_takvim_gunu() {
    unsafe { std::env::set_var("TZ", "Europe/Berlin") }; // 2026-03-29 23 saat, 2026-10-25 25 saat
    let p = |q: &str, now: i64| kumru_core::search::parse_query(q, now).params.iter().map(|v| match v { rusqlite::types::Value::Integer(n) => *n, _ => panic!("{v:?}") }).collect::<Vec<i64>>();
    assert_eq!(p("after:dün before:hafta", 1774864800000), [1774738800000, 1774220400000]); // 30 Mart 12:00 -> 29 Mart, 23 Mart 00:00
    assert_eq!(p("after:dün", 1793012400000), [1792879200000]); // 26 Ekim 12:00 -> 25 Ekim 00:00
}
