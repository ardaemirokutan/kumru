//! Rozet ve bildirim kuralları (Node `test/unit/bildirim.test.js` karşılığı): rozet kapsamı ve dışlamalar, bildirim kapsamı,
//! sessiz saatler, engelli/sessize alınmış gönderici, aynı konuşmanın art arda postalarının tek bildirimde toplanması. Ağ yok.
use kumru_core::app::{App, AppOptions};
use kumru_core::db::exec;
use kumru_core::store::{Addr, NewMessage};
use kumru_core::util::*;
use kumru_core::{mail, settings, store};
use serde_json::json;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

fn setup(clock: Arc<AtomicI64>) -> Arc<App> {
    let app = App::create(AppOptions { quiet: true, no_backends: true, now: Some(Arc::new(move || clock.load(Ordering::SeqCst))), ..Default::default() }).expect("uygulama");
    {
        let db = app.db();
        let a = json!({ "name": "Ben", "email": "ben@example.com", "provider": "other", "imap_host": "imap.example.com", "imap_port": 993, "imap_security": "tls",
            "smtp_host": "smtp.example.com", "smtp_port": 465, "smtp_security": "tls", "username": "ben@example.com", "password": "gizli" });
        kumru_core::accounts::insert_account(&app, &db, a.as_object().unwrap(), false).unwrap();
        for (id, role) in [(1, "inbox"), (2, "spam"), (3, "trash"), (4, "archive")] {
            exec(&db, "INSERT INTO folders (id, account_id, path, name, role) VALUES (?, 1, ?, ?, ?)", rusqlite::params![id, role, role, role]).unwrap();
        }
    }
    app
}
static UID: AtomicI64 = AtomicI64::new(1);
/// Posta ekler; kategori doğrudan yazılır (sınıflandırıcı ayrı sınanıyor). refs: konuşma bağı (ilk eleman In-Reply-To).
fn add(app: &App, folder: i64, from: &str, subject: &str, category: &str, msgid: &str, refs: &[&str]) -> i64 {
    let m = NewMessage {
        account_id: 1, folder_id: folder, uid: Some(UID.fetch_add(1, Ordering::SeqCst)), msgid: Some(format!("<{msgid}@example.net>")),
        in_reply_to: refs.last().map(|r| format!("<{r}@example.net>")), references: refs.iter().map(|r| format!("<{r}@example.net>")).collect(),
        subject: subject.into(), from: Addr { name: String::new(), email: from.into() }, to: vec![Addr { name: String::new(), email: "ben@example.com".into() }],
        date: now_ms(), text: "Merhaba".into(), ..Default::default()
    };
    let db = app.db();
    let id = store::ingest(app, &db, &m).unwrap();
    exec(&db, "UPDATE messages SET category = ?, screen = NULL WHERE id = ?", rusqlite::params![category, id]).unwrap();
    id
}
fn sql(app: &App, q: &str, id: i64) {
    exec(&app.db(), q, [id]).unwrap();
}
fn patch(app: &App, v: serde_json::Value) -> Result<J, kumru_core::util::HttpError> {
    let r = settings::patch(app, &app.db(), v.as_object().unwrap());
    app.emit(&app.db(), "settings", json!({}));
    r
}
fn events(rx: &mut tokio::sync::broadcast::Receiver<Arc<(String, String)>>, kind: &str, field: &str) -> Vec<J> {
    let mut out = Vec::new();
    while let Ok(e) = rx.try_recv() {
        if e.0 == kind {
            out.push(serde_json::from_str::<J>(&e.1).unwrap()[field].clone());
        }
    }
    out
}

#[tokio::test]
async fn rozet_yalniz_okunmamis_onemli_gelen() {
    let app = setup(Arc::new(AtomicI64::new(now_ms())));
    let mut rx = app.subscribe();
    let sayilan = add(&app, 1, "elif@example.net", "Sayılır", "important", "r1", &[]);
    let okunmus = add(&app, 1, "can@example.net", "Okunmuş", "important", "r2", &[]);
    sql(&app, "UPDATE messages SET seen = 1 WHERE id = ?", okunmus);
    add(&app, 1, "b@liste.example.com", "Bülten", "newsletter", "r3", &[]);
    for (f, s) in [(2, "spam"), (3, "çöp"), (4, "arşiv")] {
        add(&app, f, "elif@example.net", s, "important", s, &[]);
    }
    let muted = add(&app, 1, "ali@example.net", "Sessize alınmış", "important", "r4", &[]);
    sql(&app, "UPDATE threads SET muted = 1 WHERE id = (SELECT thread_id FROM messages WHERE id = ?)", muted);
    let blocked = add(&app, 1, "r@example.org", "Engelli", "important", "r5", &[]);
    sql(&app, "UPDATE messages SET screen = 'blocked' WHERE id = ?", blocked);
    let pending = add(&app, 1, "y@example.org", "Onay bekliyor", "important", "r6", &[]);
    sql(&app, "UPDATE messages SET screen = 'pending' WHERE id = ?", pending);
    let snoozed = add(&app, 1, "elif@example.net", "Ertelendi", "important", "r7", &[]);
    exec(&app.db(), "UPDATE messages SET snoozed_until = ? WHERE id = ?", [now_ms() + 3_600_000, snoozed]).unwrap();

    assert_eq!(store::badge_count(&app.db(), "important").unwrap(), 1);
    assert_eq!(store::badge_count(&app.db(), "inbox").unwrap(), 2, "Tüm gelen: bülten de sayılır");
    assert_eq!(store::badge_count(&app.db(), "off").unwrap(), 0);
    assert_eq!(store::badge(&app, &app.db()).unwrap(), 1);
    events(&mut rx, "badge", "count");
    patch(&app, json!({ "badge_scope": "inbox" })).unwrap();
    assert_eq!(store::badge(&app, &app.db()).unwrap(), 2);
    assert!(patch(&app, json!({ "badge_scope": "hepsi" })).is_err());
    exec(&app.db(), "UPDATE messages SET seen = 1 WHERE id = ?", [sayilan]).unwrap();
    app.emit(&app.db(), "mail", json!({}));
    app.emit(&app.db(), "mail", json!({}));
    let n = events(&mut rx, "badge", "count");
    assert_eq!(n[n.len() - 2..], [json!(2), json!(1)], "kapsam değişince ve okununca badge olayı: {n:?}");
    assert!(n.windows(2).all(|w| w[0] != w[1]), "sayı değişmediyse yinelenmez: {n:?}");
}

#[test]
fn sessiz_saatler() {
    let at = |h: i64, m: i64| chrono_utc(2026, 12, 10, h, m);
    assert!(mail::in_quiet_hours("23:00-07:00", -180, at(20, 30))); // 23:30 Türkiye
    assert!(mail::in_quiet_hours("23:00-07:00", -180, at(3, 59)));
    assert!(!mail::in_quiet_hours("23:00-07:00", -180, at(4, 0)));
    assert!(!mail::in_quiet_hours("23:00-07:00", -180, at(19, 59)));
    assert!(!mail::in_quiet_hours("23:00-07:00", 0, at(20, 30)));
    assert!(mail::in_quiet_hours("13:00-14:00", -180, at(10, 15)));
    assert!(!mail::in_quiet_hours("", -180, at(20, 30)));
}
fn chrono_utc(y: i32, mo: u32, d: u32, h: i64, mi: i64) -> i64 {
    // 2026-12-10 00:00 UTC'den gün/saat farkı (chrono'ya test bağımlılığı eklemeden)
    assert_eq!((y, mo), (2026, 12));
    1_796_860_800_000 + (d as i64 - 10) * 86_400_000 + h * 3_600_000 + mi * 60_000
}

#[tokio::test]
async fn bildirim_kurallari() {
    let clock = Arc::new(AtomicI64::new(chrono_utc(2026, 12, 10, 9, 0))); // 12:00 Türkiye
    let app = setup(clock.clone());
    let mut rx = app.subscribe();
    let gelsin = |from: &str, subject: &str, category: &str, msgid: &str, refs: &[&str]| {
        let id = add(&app, 1, from, subject, category, msgid, refs);
        let (app, clock) = (app.clone(), clock.clone());
        async move {
            mail::on_new_inbox_message(&app, id, true).await.unwrap();
            clock.fetch_add(60_000, Ordering::SeqCst);
            id
        }
    };
    let got = |rx: &mut tokio::sync::broadcast::Receiver<Arc<(String, String)>>| events(rx, "new_mail", "subject");

    gelsin("elif@example.net", "Önemli 1", "important", "a1", &[]).await;
    gelsin("b@liste.example.com", "Bülten 1", "newsletter", "a2", &[]).await;
    gelsin("duyuru@okul.example.org", "Okul 1", "school", "a3", &[]).await;
    assert_eq!(got(&mut rx), [json!("Önemli 1")]);

    patch(&app, json!({ "notify_scope": "school" })).unwrap();
    gelsin("duyuru@okul.example.org", "Okul 2", "school", "a4", &[]).await;
    gelsin("b@liste.example.com", "Bülten 2", "newsletter", "a5", &[]).await;
    assert_eq!(got(&mut rx), [json!("Okul 2")]);

    patch(&app, json!({ "notify_scope": "approved" })).unwrap();
    exec(&app.db(), "INSERT INTO contacts (email, screen) VALUES ('b@liste.example.com', 'accepted')", []).unwrap();
    exec(&app.db(), "INSERT INTO contacts (email, sent_to) VALUES ('can@example.net', 1)", []).unwrap();
    gelsin("elif@example.net", "Önemli ama onaysız", "important", "a6", &[]).await;
    gelsin("b@liste.example.com", "Bülten onaylı", "newsletter", "a7", &[]).await;
    gelsin("can@example.net", "Yazıştığım kişi", "other", "a8", &[]).await;
    assert_eq!(got(&mut rx), [json!("Bülten onaylı"), json!("Yazıştığım kişi")]);

    patch(&app, json!({ "notify_scope": "all" })).unwrap();
    gelsin("b2@liste.example.com", "Bülten 3", "newsletter", "a9", &[]).await;
    patch(&app, json!({ "notify_scope": "off" })).unwrap();
    gelsin("elif@example.net", "Kapalıyken", "important", "a10", &[]).await;
    assert_eq!(got(&mut rx), [json!("Bülten 3")]);
    assert!(patch(&app, json!({ "notify_scope": "hepsi" })).is_err());

    // Engellenen gönderici "Hepsi"nde bile bildirilmez. (Sessize alınmış konuşmanın postası arşive gider, bildirim çıkmaz: arşiv
    // sunucu ister, burada arka uç yok; Node testi ve kenar GreenMail testleri sınıyor.)
    patch(&app, json!({ "notify_scope": "all" })).unwrap();
    let blocked = add(&app, 1, "r@example.org", "Engelli", "important", "b1", &[]);
    sql(&app, "UPDATE messages SET screen = 'blocked' WHERE id = ?", blocked);
    mail::on_new_inbox_message(&app, blocked, true).await.unwrap();
    assert_eq!(got(&mut rx), Vec::<J>::new());

    // Aynı konuşmadan art arda gelenler tek bildirim; sessizlik süresi aşılınca yeniden.
    gelsin("d@example.net", "Sohbet", "important", "s1", &[]).await;
    gelsin("d@example.net", "Re: Sohbet", "important", "s2", &["s1"]).await;
    gelsin("e@example.net", "Başka konu", "important", "s9", &[]).await;
    clock.fetch_add(30 * 60_000, Ordering::SeqCst);
    gelsin("d@example.net", "Re: Sohbet 2", "important", "s3", &["s1", "s2"]).await;
    assert_eq!(got(&mut rx), [json!("Sohbet"), json!("Başka konu"), json!("Re: Sohbet 2")]);

    // Sessiz saatler (Türkiye 23:00-07:00).
    patch(&app, json!({ "quiet_hours": "23:00-07:00", "quiet_tz_offset": -180 })).unwrap();
    clock.store(chrono_utc(2026, 12, 10, 21, 0), Ordering::SeqCst);
    gelsin("elif@example.net", "Gece", "important", "q1", &[]).await;
    clock.store(chrono_utc(2026, 12, 11, 5, 0), Ordering::SeqCst);
    gelsin("elif@example.net", "Sabah", "important", "q2", &[]).await;
    assert_eq!(got(&mut rx), [json!("Sabah")]);
    assert!(patch(&app, json!({ "quiet_hours": "25:00-07:00" })).is_err());
    assert!(patch(&app, json!({ "quiet_tz_offset": 5000 })).is_err());
}
