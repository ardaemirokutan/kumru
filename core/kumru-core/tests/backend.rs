//! Arka uç (backend.rs) inceleme bulguları: taklit IMAP sunucusuyla (yalnız 127.0.0.1, şifrelemesiz; kumru-mail'in test sunucusu).
//! Gmail davranışları burada YALNIZ TAKLİTLE sınanır.
#[path = "../../kumru-mail/tests/common/mod.rs"]
mod common;

use common::{imap, lit, Fake};
use kumru_core::app::{App, AppOptions};
use kumru_core::backend::Backend;
use kumru_core::db::{exec, rows};
use kumru_core::util::*;
use serde_json::json;
use std::sync::{Arc, Mutex};

struct Msg {
    uid: u32,
    gm: Option<u64>,
    seen: bool,
}
/// Taklit posta kutusu. Bağlantı durumu tutulmaz: seçili klasör tektir (testler tek bağlantıyla ya da tek klasörle çalışır).
#[derive(Default)]
struct Mbox {
    /// (yol, LIST öznitelikleri, postalar)
    boxes: Vec<(String, &'static str, Vec<Msg>)>,
    selected: String,
    /// Bu uid'i içeren üst veri isteği NO ile reddedilir.
    fail_uid: Option<u32>,
    gmail: bool,
    login_ok: bool,
    /// Kabul edilen XOAUTH2 erişim anahtarları; `once` içindekiler yalnız bir kez kabul edilir.
    tokens: Vec<String>,
    once: Vec<String>,
    /// Başka istemcinin \Deleted işaretlediği (EXPUNGE edilmemiş) uid'ler.
    deleted: Vec<u32>,
}
type Shared = Arc<Mutex<Mbox>>;

fn ok(tag: &str, rest: &str) -> String {
    format!("{tag} OK {rest}")
}
fn uid_set(s: &str, max: u32) -> Vec<u32> {
    s.split(',').flat_map(|p| {
        let (a, b) = p.split_once(':').unwrap_or((p, p));
        let n = |x: &str| if x == "*" { max } else { x.parse().unwrap_or(0) };
        let (a, b) = (n(a), n(b));
        a.min(b)..=a.max(b)
    }).collect()
}
fn raw(uid: u32) -> String {
    format!("From: Ali <ali@example.net>\r\nTo: ben@example.com\r\nSubject: Posta {uid}\r\nMessage-ID: <p{uid}@example.net>\r\nDate: Tue, 1 Dec 2026 10:00:{:02} +0000\r\n\r\nmetin {uid}\r\n", uid % 60)
}
const BS: &str = r#"("text" "plain" ("charset" "utf-8") NIL NIL "7bit" 6 1)"#;

async fn server(m: Shared) -> Fake {
    imap("IDLE UIDPLUS MOVE", move |tag, cmd| {
        let mut st = m.lock().unwrap();
        let c = cmd.to_ascii_uppercase();
        let gm_caps = if st.gmail { " X-GM-EXT-1" } else { "" };
        if c == "CAPABILITY" {
            return vec![format!("* CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE AUTH=XOAUTH2{gm_caps}"), ok(tag, "tamam")];
        }
        if c == "IDLE" {
            return vec![]; // DONE'a dek sessiz
        }
        if c.starts_with("LOGIN") {
            return vec![if st.login_ok { ok(tag, "giris") } else { format!("{tag} NO [AUTHENTICATIONFAILED] gecersiz kimlik") }];
        }
        if let Some(rest) = cmd.strip_prefix("AUTHENTICATE XOAUTH2 ") {
            let tok = rest.split("auth=Bearer ").nth(1).unwrap_or("").trim_end_matches('\u{1}').to_string();
            if let Some(i) = st.once.iter().position(|t| *t == tok) {
                st.once.remove(i);
                return vec![ok(tag, "giris")];
            }
            return vec![if st.tokens.contains(&tok) { ok(tag, "giris") } else { format!("{tag} NO [AUTHENTICATIONFAILED] gecersiz anahtar") }];
        }
        if c.starts_with("LIST") {
            let mut out: Vec<String> = st.boxes.iter().map(|(p, a, _)| format!("* LIST ({a}) \"/\" \"{p}\"")).collect();
            out.push(ok(tag, "LIST tamam"));
            return out;
        }
        if c.starts_with("SELECT") || c.starts_with("EXAMINE") {
            let path = cmd.split('"').nth(1).unwrap_or("").to_string();
            let n = st.boxes.iter().find(|b| b.0 == path).map(|b| b.2.len()).unwrap_or(0);
            st.selected = path;
            return vec![format!("* {n} EXISTS"), "* OK [UIDVALIDITY 7] v".into(), ok(tag, "[READ-WRITE] secildi")];
        }
        if let Some(rest) = c.strip_prefix("UID STORE ") {
            let (set, op) = rest.split_once(' ').unwrap_or((rest, ""));
            let sel = st.selected.clone();
            if let Some(b) = st.boxes.iter_mut().find(|b| b.0 == sel) {
                let max = b.2.iter().map(|m| m.uid).max().unwrap_or(0);
                let want = uid_set(set, max);
                for m in b.2.iter_mut().filter(|m| want.contains(&m.uid)) {
                    if op.contains("\\SEEN") {
                        m.seen = op.starts_with('+');
                    }
                }
            }
            return vec![ok(tag, "STORE tamam")];
        }
        let gmail = st.gmail;
        let deleted = st.deleted.clone();
        let msgs: Vec<(usize, u32, Option<u64>, bool)> = st.boxes.iter().find(|b| b.0 == st.selected).map(|b| b.2.iter().enumerate().map(|(i, m)| (i + 1, m.uid, m.gm, m.seen)).collect()).unwrap_or_default();
        let max = msgs.iter().map(|m| m.1).max().unwrap_or(0);
        let gmx = |g: Option<u64>| g.filter(|_| gmail).map(|g| format!(" X-GM-MSGID {g} X-GM-THRID {g}")).unwrap_or_default();
        if let Some(rest) = c.strip_prefix("UID SEARCH UID ") {
            let (rest, undeleted) = rest.strip_suffix(" UNDELETED").map_or((rest, false), |r| (r, true));
            let want = uid_set(rest, max);
            let found: Vec<String> = msgs.iter().filter(|m| want.contains(&m.1) && !(undeleted && deleted.contains(&m.1))).map(|m| m.1.to_string()).collect();
            return vec![format!("* SEARCH {}", found.join(" ")), ok(tag, "SEARCH tamam")];
        }
        let (by_uid, rest) = match c.strip_prefix("UID FETCH ") {
            Some(r) => (true, r),
            None => match c.strip_prefix("FETCH ") {
                Some(r) => (false, r),
                None => return vec![ok(tag, "tamam")],
            },
        };
        let (set, items) = rest.split_once(' ').unwrap_or((rest, ""));
        let want = uid_set(set, if by_uid { max } else { msgs.len() as u32 });
        let sel: Vec<&(usize, u32, Option<u64>, bool)> = msgs.iter().filter(|m| want.contains(&if by_uid { m.1 } else { m.0 as u32 })).collect();
        if items.contains("BODYSTRUCTURE") && st.fail_uid.is_some_and(|f| sel.iter().any(|m| m.1 == f)) {
            return vec![format!("{tag} NO sunucu hatasi")];
        }
        let mut out: Vec<String> = sel.iter().map(|(seq, uid, g, seen)| {
            let fl = [if *seen { "\\Seen" } else { "" }, if deleted.contains(uid) { "\\Deleted" } else { "" }].join(" ");
            let fl = fl.trim();
            if items.contains("BODY.PEEK[]") {
                format!("* {seq} FETCH (UID {uid} BODY[] {})", lit(&raw(*uid)))
            } else if items.contains("BODYSTRUCTURE") {
                format!("* {seq} FETCH (UID {uid} FLAGS ({fl}) RFC822.SIZE 200{} BODYSTRUCTURE {BS})", gmx(*g))
            } else {
                format!("* {seq} FETCH (UID {uid} FLAGS ({fl}){})", gmx(*g))
            }
        }).collect();
        out.push(ok(tag, "FETCH tamam"));
        out
    })
    .await
}

fn mbox(boxes: Vec<(&str, &'static str, Vec<u32>)>) -> Shared {
    Arc::new(Mutex::new(Mbox {
        boxes: boxes.into_iter().map(|(p, a, u)| (p.to_string(), a, u.into_iter().map(|uid| Msg { uid, gm: None, seen: false }).collect())).collect(),
        login_ok: true,
        ..Default::default()
    }))
}
fn add_account(app: &App, port: u16, auth: &str, provider: &str) -> i64 {
    let c = json!({ "name": "Ben", "email": "ben@example.com", "provider": provider, "imap_host": "127.0.0.1", "imap_port": port, "imap_security": "none",
        "smtp_host": "127.0.0.1", "smtp_port": 9, "smtp_security": "none", "username": "ben@example.com", "password": "sifre", "auth": auth });
    kumru_core::accounts::insert_account(app, &app.db(), c.as_object().unwrap(), false).unwrap()
}
fn plain_app() -> Arc<App> {
    App::create(AppOptions { quiet: true, no_backends: true, ..Default::default() }).unwrap()
}
fn backend(app: &Arc<App>, id: i64) -> Arc<Backend> {
    let b = app.backend(id).unwrap();
    b.start(app); // no_backends: döngü kurulmaz, yalnız durdurulmuş işareti kalkar
    b
}
fn seen_of(app: &App) -> Vec<(String, i64)> {
    rows(&app.db(), "SELECT subject, seen FROM messages ORDER BY uid", []).unwrap().iter().map(|r| (gs(r, "subject").to_string(), gi(r, "seen"))).collect()
}

// P1: sonraki parti hata verince önceki partilerin varış işlemleri (kurallar, sessize alma, bildirim) atlanmamalı.
#[tokio::test]
async fn parti_hatasinda_onceki_partilerin_varis_islemleri_calisir() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1])]);
    let srv = server(m.clone()).await;
    let app = plain_app();
    let id = add_account(&app, srv.port, "password", "custom");
    let b = backend(&app, id);
    const K: u32 = kumru_mail::FETCH_CHUNK as u32; // parti boyu
    b.sync_all(&app).await.unwrap(); // ilk eşitleme: kurallar çalışmaz (canlı değil)
    exec(&app.db(), "INSERT INTO rules (description, rule, created_at, position) VALUES ('oku', ?, 0, 1)", [json!({ "match": { "from_domain": "example.net" }, "actions": { "mark_read": true } }).to_string()]).unwrap();
    {
        let mut st = m.lock().unwrap();
        st.boxes[0].2.extend((2..=K + 6).map(|uid| Msg { uid, gm: None, seen: false }));
        st.fail_uid = Some(K + 2); // ikinci parti (K+2..K+6) başarısız
    }
    let r = b.sync_all(&app).await;
    assert!(r.is_err(), "{:?} {:#?} {:?}", r.map(|_| ()).err().map(|e| e.code), srv.commands(), seen_of(&app));
    let s = seen_of(&app);
    assert_eq!(s.len(), K as usize + 1, "ilk parti (2..K+1) yerelde");
    assert!(s[1..].iter().all(|(_, seen)| *seen == 1), "kural ilk partiye uygulanmalı: {s:?}");
    assert!(srv.commands().iter().any(|c| c.starts_with("UID STORE") && c.contains("\\Seen")), "okundu sunucuya da yazılır");
    // Yeniden deneme: kalanlar gelir, kural onlara da uygulanır.
    m.lock().unwrap().fail_uid = None;
    b.sync_all(&app).await.unwrap();
    let s = seen_of(&app);
    assert_eq!(s.len(), K as usize + 6);
    assert!(s[1..].iter().all(|(_, seen)| *seen == 1), "{s:?}");
}

// Eşitleme partisi tek SQLite işlemine yazılır: partinin ortasında yazım hatası olursa parti bütünüyle geri alınır (yarım parti,
// FTS'siz posta kalmaz), hata giderilince sonraki eşitleme kaldığı yerden tamamlar.
#[tokio::test]
async fn parti_ortasinda_yazim_hatasi_partiyi_geri_alir() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1])]);
    let srv = server(m.clone()).await;
    let app = plain_app();
    let id = add_account(&app, srv.port, "password", "custom");
    let b = backend(&app, id);
    b.sync_all(&app).await.unwrap();
    m.lock().unwrap().boxes[0].2.extend((2..=6).map(|uid| Msg { uid, gm: None, seen: false }));
    app.db().execute_batch("CREATE TEMP TRIGGER boz BEFORE INSERT ON messages WHEN NEW.subject = 'Posta 4' BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
    let counts = |app: &App| {
        let db = app.db();
        (kumru_core::db::int(&db, "SELECT COUNT(*) n FROM messages", []).unwrap(), kumru_core::db::int(&db, "SELECT COUNT(*) n FROM messages_fts", []).unwrap())
    };
    assert!(b.sync_all(&app).await.is_err());
    assert_eq!(counts(&app), (1, 1), "Posta 2 ve 3 de geri alındı: {:?}", seen_of(&app));
    app.db().execute_batch("DROP TRIGGER temp.boz").unwrap();
    b.sync_all(&app).await.unwrap();
    assert_eq!(counts(&app), (6, 6));
    let hit = kumru_core::db::int(&app.db(), "SELECT COUNT(*) n FROM messages_fts WHERE messages_fts MATCH 'metin'", []).unwrap();
    assert_eq!(hit, 6, "FTS dizini her postayı buluyor");
}

// Uzlaştırma yalnız taşıma kanıtı olan uid'siz kopyayı siler: APPEND uid vermediği için uid'siz yazılan Gönderilenler kopyası
// (kendine gönderilen posta, Gönderilenler eşitlenmiyor) Gelen kutusundaki kopyası bulununca silinmemeli.
#[tokio::test]
async fn tasima_kaniti_olmayan_uidsiz_kopya_silinmez() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1]), ("Sent", "\\Sent \\HasNoChildren", vec![])]);
    let srv = server(m.clone()).await;
    let app = plain_app();
    let id = add_account(&app, srv.port, "password", "custom");
    let b = backend(&app, id);
    b.sync_all(&app).await.unwrap();
    let sent = kumru_core::db::int(&app.db(), "SELECT id n FROM folders WHERE role = 'sent'", []).unwrap();
    exec(&app.db(), "UPDATE folders SET synced = 0 WHERE id = ?", [sent]).unwrap();
    let msg = kumru_core::store::NewMessage { account_id: id, folder_id: sent, msgid: Some("<p1@example.net>".into()), subject: "Posta 1".into(), ..Default::default() };
    kumru_core::store::ingest(&app, &app.db(), &msg).unwrap();
    b.sync_all(&app).await.unwrap();
    let rows: Vec<(i64, bool)> = rows(&app.db(), "SELECT folder_id, uid IS NOT NULL AS u FROM messages ORDER BY folder_id = ?", [sent]).unwrap().iter().map(|r| (gi(r, "folder_id"), gi(r, "u") == 1)).collect();
    assert_eq!(rows.len(), 2, "Gönderilenler kopyası silinmemeli: {rows:?}");
    assert_eq!(rows[1], (sent, false));
}

// Uid'siz taşıma kanıtı veritabanındadır: yeniden başlatmadan sonra da bayat kopya uzlaştırılır, kanıt temizlenir.
// Taklit sunucu MOVE'a uid eşlemesi vermez ve postayı yerinde bırakır: yerelde Arşiv'de uid'siz kopya, sunucuda Gelen kutusunda tek kopya.
#[tokio::test]
async fn uidsiz_tasima_kaniti_yeniden_baslatmada_kalir() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1]), ("Archive", "\\Archive \\HasNoChildren", vec![])]);
    let srv = server(m.clone()).await;
    let dir = std::env::temp_dir().join(format!("kumru-kanit-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let open = || App::create(AppOptions { data_dir: Some(dir.clone()), quiet: true, no_backends: true, ..Default::default() }).unwrap();
    let app = open();
    let id = add_account(&app, srv.port, "password", "custom");
    backend(&app, id).sync_all(&app).await.unwrap();
    let mid = kumru_core::db::int(&app.db(), "SELECT id n FROM messages", []).unwrap();
    kumru_core::mail::apply_action(&app, json!({ "action": "archive", "message_ids": [mid] }).as_object().unwrap(), &kumru_core::mail::ActOpts { silent: true, no_undo: true }).await.unwrap();
    assert_eq!(kumru_core::db::int(&app.db(), "SELECT COUNT(*) n FROM messages WHERE uid IS NULL", []).unwrap(), 1);
    app.close();
    drop(app);
    let app = open();
    backend(&app, id).sync_all(&app).await.unwrap();
    let left: Vec<bool> = rows(&app.db(), "SELECT uid IS NOT NULL AS u FROM messages", []).unwrap().iter().map(|r| gi(r, "u") == 1).collect();
    assert_eq!(left, vec![true], "bayat uid'siz kopya silinmeli");
    assert_eq!(kumru_core::db::int(&app.db(), "SELECT COUNT(*) n FROM moved_no_uid", []).unwrap(), 0);
    let _ = std::fs::remove_dir_all(&dir);
}

// Eylem sırası hesap başınadır: yanıt vermeyen sunucudaki taşıma (A) başka hesabın (B) eylemini bekletmez.
#[tokio::test]
async fn eylem_sirasi_hesap_basina() {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let dead = l.local_addr().unwrap().port();
    tokio::spawn(async move { let mut held = Vec::new(); while let Ok((s, _)) = l.accept().await { held.push(s); } }); // kabul eder, hiç yanıt vermez
    let app = plain_app();
    let (a, b) = (add_account(&app, dead, "password", "custom"), add_account(&app, 9, "password", "custom"));
    let mut ids = Vec::new();
    for (acc, uid) in [(a, Some(1)), (b, None)] {
        let db = app.db();
        let inbox = kumru_core::db::insert(&db, "INSERT INTO folders (account_id, path, name, role) VALUES (?, 'INBOX', 'INBOX', 'inbox')", [acc]).unwrap();
        kumru_core::db::insert(&db, "INSERT INTO folders (account_id, path, name, role) VALUES (?, 'Archive', 'Archive', 'archive')", [acc]).unwrap();
        let m = kumru_core::store::NewMessage { account_id: acc, folder_id: inbox, uid, subject: format!("hesap {acc}"), ..Default::default() };
        ids.push(kumru_core::store::ingest(&app, &db, &m).unwrap());
    }
    let act = |id: i64| { let app = app.clone(); async move { kumru_core::mail::apply_action(&app, json!({ "action": "archive", "message_ids": [id] }).as_object().unwrap(), &kumru_core::mail::ActOpts { silent: false, no_undo: false }).await } };
    let slow = tokio::spawn(act(ids[0]));
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let other = tokio::time::timeout(std::time::Duration::from_secs(2), act(ids[1])).await;
    slow.abort();
    assert!(matches!(other, Ok(Ok(_))), "B hesabının eylemi A'yı beklememeli");
}

fn count(srv: &Fake, prefix: &str) -> usize {
    srv.commands().iter().filter(|c| c.starts_with(prefix)).count()
}
fn looping_app(poll_ms: u64, retry_ms: u64, fetch: Option<kumru_core::http::Fetch>) -> Arc<App> {
    App::create(AppOptions { quiet: true, poll_ms: Some(poll_ms), retry_ms: Some(retry_ms), fetch, ..Default::default() }).unwrap()
}

// P2: kimlik hatasından sonra yeniden deneme beklenirken yoklama zamanlayıcısı sunucuya ayrıca gitmemeli; toparlanınca sürmeli.
#[tokio::test]
async fn kimlik_hatasinda_yoklama_durur_toparlaninca_surer() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1])]);
    m.lock().unwrap().login_ok = false;
    let srv = server(m.clone()).await;
    let app = looping_app(100, 600, None);
    let id = add_account(&app, srv.port, "password", "custom");
    let b = app.backend(id).unwrap();
    b.start(&app);
    tokio::time::sleep(std::time::Duration::from_millis(1400)).await;
    let logins = count(&srv, "LOGIN");
    assert!(logins <= 3, "1,4 sn'de yalnız yeniden denemeler (0, 0,6, 1,2 sn) gitmeli; giden: {logins}");
    // Toparlanınca yoklama sürer.
    m.lock().unwrap().login_ok = true;
    tokio::time::sleep(std::time::Duration::from_millis(900)).await;
    let polls = count(&srv, "UID FETCH 1:* (UID FLAGS)");
    tokio::time::sleep(std::time::Duration::from_millis(600)).await;
    assert!(count(&srv, "UID FETCH 1:* (UID FLAGS)") > polls, "bağlantı kurulduktan sonra yoklama sürmeli");
    b.stop().await;
}

// P2: IDLE bağlantısı kimlik reddi alıp eylem bağlantısı ayakta kalırsa gözcü aynı (önbellekteki) anahtarla yeniden denememeli.
#[tokio::test]
async fn idle_kimlik_reddinde_gozcu_anahtari_yeniler() {
    let n = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let n2 = n.clone();
    let fetch: kumru_core::http::Fetch = Arc::new(move |_r: kumru_core::http::Request| {
        let i = n2.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let body = json!({ "access_token": format!("AT-{i}"), "expires_in": 3600 }).to_string().into_bytes();
        Box::pin(async move { Ok(kumru_core::http::Response { status: 200, headers: vec![], body }) })
    });
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1])]);
    {
        let mut st = m.lock().unwrap();
        st.once = vec!["AT-1".into()]; // ilk bağlantı (eylem) kabul edilir, sonra sağlayıcı AT-1'i geri almış gibi
        st.tokens = (2..20).map(|i| format!("AT-{i}")).collect();
    }
    let srv = server(m.clone()).await;
    let app = looping_app(3_600_000, 100, Some(fetch));
    kumru_core::settings::patch(&app, &app.db(), json!({ "oauth_microsoft_client_id": "ms-istemci" }).as_object().unwrap()).unwrap();
    let id = add_account(&app, srv.port, "oauth", "outlook");
    let b = app.backend(id).unwrap();
    b.start(&app);
    let auths = || srv.commands().iter().filter(|c| c.starts_with("AUTHENTICATE XOAUTH2")).map(|c| c.split("Bearer ").nth(1).unwrap_or("").trim_end_matches('\u{1}').to_string()).collect::<Vec<_>>();
    let end = tokio::time::Instant::now() + std::time::Duration::from_secs(3);
    while tokio::time::Instant::now() < end && !auths().iter().any(|t| t != "AT-1") {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    b.stop().await;
    let a = auths();
    assert!(a.iter().any(|t| t != "AT-1"), "gözcü taze anahtarla bağlanmalı; denenenler: {a:?}");
    assert!(a.iter().filter(|t| *t == "AT-1").count() <= 2, "reddedilen anahtar tekrar tekrar denenmemeli: {a:?}");
}

// P2: Gmail "Tüm Postalar"da "daha eskileri getir", başka klasörde (Gmail kimliğiyle) zaten olan postayı ikinci kez eklememeli.
#[tokio::test]
async fn gmail_tum_postalar_eski_sayfa_kopya_eklemez() {
    let m = Arc::new(Mutex::new(Mbox {
        boxes: vec![
            ("INBOX".into(), "\\HasNoChildren", vec![Msg { uid: 10, gm: Some(5003), seen: false }]),
            ("[Gmail]/All Mail".into(), "\\All \\HasNoChildren", (1..=15).map(|uid| Msg { uid, gm: Some(5000 + uid as u64), seen: false }).collect()),
        ],
        gmail: true,
        login_ok: true,
        ..Default::default()
    }));
    let srv = server(m.clone()).await;
    let app = plain_app();
    kumru_core::settings::patch(&app, &app.db(), json!({ "sync_limit": 10 }).as_object().unwrap()).unwrap();
    let id = add_account(&app, srv.port, "password", "gmail");
    let b = backend(&app, id);
    b.sync_all(&app).await.unwrap();
    let all = kumru_core::db::row(&app.db(), "SELECT * FROM folders WHERE role = 'archive'", []).unwrap().unwrap();
    let count = |gm: &str| kumru_core::db::int(&app.db(), "SELECT COUNT(*) FROM messages WHERE gm_msgid = ?", [gm]).unwrap();
    assert_eq!(kumru_core::db::int(&app.db(), "SELECT COUNT(*) FROM messages WHERE folder_id = ?", [gi(&all, "id")]).unwrap(), 10, "ilk eşitleme: son 10 (6..15)");
    // Eski sayfa uid 1..5; uid 3 (5003) gelen kutusunda zaten var.
    let n = b.load_older(&app, &all, 5).await.unwrap();
    assert_eq!(count("5003"), 1, "kopya eklenmemeli");
    assert_eq!(n, 4, "yalnız gerçekten eklenenler sayılır");
}

// Kendine gönderilen Gmail postası: aynı gm_msgid'li Gelen + Gönderilenler satırı.
async fn kendine_posta() -> (Shared, Fake, Arc<App>, Arc<Backend>) {
    let msg = |gm| vec![Msg { uid: 1, gm: Some(gm), seen: true }];
    let m = Arc::new(Mutex::new(Mbox {
        boxes: vec![
            ("INBOX".into(), "\\HasNoChildren", msg(9)),
            ("[Gmail]/Sent Mail".into(), "\\Sent \\HasNoChildren", msg(9)),
            ("[Gmail]/Trash".into(), "\\Trash \\HasNoChildren", vec![]),
        ],
        gmail: true,
        login_ok: true,
        ..Default::default()
    }));
    let srv = server(m.clone()).await;
    let app = plain_app();
    let id = add_account(&app, srv.port, "password", "gmail");
    let b = backend(&app, id);
    b.sync_all(&app).await.unwrap();
    (m, srv, app, b)
}
fn roles(app: &App) -> Vec<String> {
    rows(&app.db(), "SELECT f.role, m.uid FROM messages m JOIN folders f ON f.id = m.folder_id ORDER BY m.id", []).unwrap().iter().map(|r| format!("{}:{}", gs(r, "role"), r["uid"].is_null())).collect()
}

#[tokio::test]
async fn gmail_kendine_posta_cop_hayalet_birakmaz() {
    let (m, _srv, app, b) = kendine_posta().await;
    assert_eq!(roles(&app), ["inbox:false", "sent:false"]);
    let tid = kumru_core::db::int(&app.db(), "SELECT thread_id n FROM messages LIMIT 1", []).unwrap();
    let body = json!({ "action": "trash", "thread_ids": [tid] });
    let r = kumru_core::mail::apply_action(&app, body.as_object().unwrap(), &kumru_core::mail::LOUD).await.unwrap();
    assert_eq!(r["affected"], 1, "etiket kopyaları tek posta sayılır");
    // Gmail postayı Çöp'e koyar: Gelen ve Gönderilenler'den kalkar, Çöp tek bir uid gösterir.
    {
        let mut st = m.lock().unwrap();
        st.boxes[0].2.clear();
        st.boxes[1].2.clear();
        st.boxes[2].2.push(Msg { uid: 3, gm: Some(9), seen: true });
    }
    b.sync_all(&app).await.unwrap();
    assert_eq!(roles(&app), ["trash:false"], "Çöp'te uid'siz hayalet kalmamalı");
}

#[tokio::test]
async fn gmail_kendine_posta_roller_ve_gelen_kutusu() {
    let (_m, _srv, app, _b) = kendine_posta().await;
    let q: std::collections::HashMap<String, String> = [("box".to_string(), "inbox".to_string())].into();
    let l = kumru_core::store::list_threads(&app, &app.db(), &q).unwrap();
    let t = &l["threads"][0];
    let mut fr: Vec<&str> = t["folder_roles"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    fr.sort();
    assert_eq!(fr, ["inbox", "sent"]);
    let d = kumru_core::store::get_thread(&app, &app.db(), t["id"].as_i64().unwrap(), false, "").unwrap().unwrap();
    assert_eq!(d["messages"][0]["folder_role"], "inbox");
}

// Gönderilenler'e dışarıdan (başka istemciyle) inen posta elle eşitlemeden görünmeli: düzenli yoklama tüm klasörleri gezer.
#[tokio::test]
async fn gmail_gonderilenler_duzenli_yoklamayla_gorunur() {
    let m = Arc::new(Mutex::new(Mbox {
        boxes: vec![("INBOX".into(), "\\HasNoChildren", vec![]), ("[Gmail]/Sent Mail".into(), "\\Sent \\HasNoChildren", vec![])],
        gmail: true,
        login_ok: true,
        ..Default::default()
    }));
    let srv = server(m.clone()).await;
    let app = looping_app(150, 100, None);
    let id = add_account(&app, srv.port, "password", "gmail");
    let b = app.backend(id).unwrap();
    b.start(&app);
    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    m.lock().unwrap().boxes[1].2.push(Msg { uid: 1, gm: Some(77), seen: true });
    let end = tokio::time::Instant::now() + std::time::Duration::from_secs(3);
    while tokio::time::Instant::now() < end && roles(&app).is_empty() {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    b.stop().await;
    assert_eq!(roles(&app), ["sent:false"]);
}

// Senkron (yorumlar: "silinen posta geri geliyor"): başka istemcide \Deleted işaretlenen, henüz EXPUNGE edilmemiş posta
// yerelden kalkar, sonraki eşitlemede geri gelmez; ilk eşitlemede zaten işaretli olan hiç inmez.
#[tokio::test]
async fn deleted_isaretli_posta_yerelden_kalkar_ve_geri_gelmez() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1, 2, 3])]);
    m.lock().unwrap().deleted = vec![3];
    let srv = server(m.clone()).await;
    let app = plain_app();
    let id = add_account(&app, srv.port, "password", "custom");
    let b = backend(&app, id);
    let uids = || rows(&app.db(), "SELECT uid FROM messages ORDER BY uid", []).unwrap().iter().map(|r| gi(r, "uid")).collect::<Vec<_>>();
    b.sync_all(&app).await.unwrap();
    assert_eq!(uids(), vec![1, 2]);
    m.lock().unwrap().deleted.push(2);
    b.sync_all(&app).await.unwrap();
    assert_eq!(uids(), vec![1]);
    b.sync_all(&app).await.unwrap();
    assert_eq!(uids(), vec![1], "sonraki eşitlemede geri gelmez");
    b.stop().await;
}

// "Daha eskileri getir" de \Deleted işaretli postayı indirmez (sync_folder ile aynı kural).
#[tokio::test]
async fn daha_eskileri_getir_deleted_isaretliyi_indirmez() {
    let m = mbox(vec![("INBOX", "\\HasNoChildren", vec![1, 2, 3])]);
    m.lock().unwrap().deleted = vec![1];
    let srv = server(m.clone()).await;
    let app = plain_app();
    let id = add_account(&app, srv.port, "password", "custom");
    let b = backend(&app, id);
    b.sync_all(&app).await.unwrap();
    exec(&app.db(), "DELETE FROM messages WHERE uid = 2", []).unwrap(); // yalnız yerelden: "daha eskileri getir" ile gelmeli
    let folder = rows(&app.db(), "SELECT * FROM folders WHERE path = 'INBOX'", []).unwrap().remove(0);
    assert_eq!(b.load_older(&app, &folder, 10).await.unwrap(), 1);
    let uids: Vec<i64> = rows(&app.db(), "SELECT uid FROM messages ORDER BY uid", []).unwrap().iter().map(|r| gi(r, "uid")).collect();
    assert_eq!(uids, vec![2, 3]);
    b.stop().await;
}
