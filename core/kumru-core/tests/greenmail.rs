//! Gerçek IMAP/SMTP yolu, HTTP API üzerinden (Node `test/imap/greenmail.test.js` senaryolarının bu motora karşı karşılığı).
//! Ağır: `core/greenmail-test.sh` GreenMail kabını rastgele portlarla açar ve KUMRU_GM_IMAP / KUMRU_GM_SMTP verir.
//! Şifrelemesiz bağlantı yalnız 127.0.0.1'e ve yalnız bu test yapılandırmasıyla.
#![cfg(feature = "greenmail")]

use kumru_core::app::{App, AppOptions};
use kumru_core::db::{int, row, rows};
use kumru_core::server::{serve, Server, ServerOptions};
use kumru_core::util::*;
use kumru_mail::smtp::{send, Envelope};
use kumru_mail::{AccountConfig, Auth, Credentials, Flags, ImapClient, LocalFolder, Security, ServerConfig, Timeouts};
use serde_json::json;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn port(var: &str) -> u16 {
    std::env::var(var).unwrap_or_else(|_| panic!("{var} yok: core/greenmail-test.sh ile çalıştırın")).parse().unwrap()
}
fn cfg(user: &str, pass: &str) -> AccountConfig {
    AccountConfig {
        imap: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_IMAP"), security: Security::None },
        smtp: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_SMTP"), security: Security::None },
        credentials: Credentials { username: user.into(), auth: Auth::Password(pass.into()) },
        timeouts: Timeouts { connect: Duration::from_secs(10), command: Duration::from_secs(30), idle: Duration::from_secs(60) },
    }
}

fn b64_part(ctype: &str, extra: &str, data: &[u8]) -> String {
    let lines: Vec<String> = b64(data).as_bytes().chunks(76).map(|c| String::from_utf8_lossy(c).into_owned()).collect();
    format!("Content-Type: {ctype}\r\nContent-Transfer-Encoding: base64\r\n{extra}\r\n{}\r\n", lines.join("\r\n"))
}
/// Ali'den Ben'e posta (uydurma adresler).
fn mail(subject: &str, text: &str, html: Option<&str>, atts: &[(&str, &[u8])]) -> Vec<u8> {
    let head = format!("From: Ali Veli <ali@example.com>\r\nTo: ben@example.com\r\nSubject: =?UTF-8?B?{}?=\r\nMessage-ID: <{}@example.com>\r\nMIME-Version: 1.0\r\n", b64(subject.as_bytes()), hex(&random(8)));
    let mut body = b64_part("text/plain; charset=utf-8", "", text.as_bytes());
    if let Some(h) = html {
        body = format!("Content-Type: multipart/alternative; boundary=\"ALT\"\r\n\r\n--ALT\r\n{body}--ALT\r\n{}--ALT--\r\n", b64_part("text/html; charset=utf-8", "", h.as_bytes()));
    }
    if !atts.is_empty() {
        let files: String = atts.iter().map(|(n, d)| format!("--SINIR\r\n{}", b64_part("application/octet-stream", &format!("Content-Disposition: attachment; filename*=UTF-8''{}\r\n", enc_uri(n)), d))).collect();
        body = format!("Content-Type: multipart/mixed; boundary=\"SINIR\"\r\n\r\n--SINIR\r\n{body}{files}--SINIR--\r\n");
    }
    format!("{head}{body}").into_bytes()
}
async fn deliver(subject: &str, text: &str, html: Option<&str>, atts: &[(&str, &[u8])]) {
    let env = Envelope { from: "ali@example.com".into(), to: vec!["ben@example.com".into()] };
    send(&cfg("ali", "sifre456"), &env, &mail(subject, text, html, atts)).await.expect("teslim");
}
/// Klasörün sunucudaki hâli, bağımsız bir istemciyle: (konu, uid, bayraklar).
async fn server_box(user: &str, pass: &str, path: &str) -> Vec<(String, u32, Flags)> {
    let mut c = ImapClient::connect(&cfg(user, pass)).await.unwrap();
    let d = c.sync_folder(path, &LocalFolder::default(), 1000).await.unwrap();
    let ms = c.fetch_messages(path, &d.new_uids, 0).await.unwrap();
    c.logout().await;
    ms.into_iter().map(|m| (m.parsed.subject, m.uid, m.flags)).collect()
}
async fn subjects(path: &str) -> Vec<String> {
    server_box("ben", "sifre123", path).await.into_iter().map(|x| x.0).collect()
}

struct Out {
    status: u16,
    head: String,
    raw_head: String,
    body: Vec<u8>,
}
impl Out {
    fn json(&self) -> J {
        serde_json::from_slice(&self.body).unwrap_or(J::Null)
    }
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}
struct Api {
    srv: Server,
    cookie: String,
}
impl Api {
    async fn req(&self, method: &str, path: &str, body: Option<J>) -> Out {
        let mut s = tokio::net::TcpStream::connect(self.srv.addr).await.expect("bağlan");
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let req = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: {}\r\nOrigin: {}\r\nCookie: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", self.srv.addr, self.srv.origin(), self.cookie, body.len());
        s.write_all(req.as_bytes()).await.expect("yaz");
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).await.expect("oku");
        let cut = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("başlık sonu");
        let raw_head = String::from_utf8_lossy(&raw[..cut]).into_owned();
        let head = raw_head.to_lowercase();
        Out { raw_head, status: head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("durum"), head, body: raw[cut + 4..].to_vec() }
    }
    async fn get(&self, path: &str) -> Out {
        self.req("GET", path, None).await
    }
    async fn post(&self, path: &str, body: J) -> Out {
        self.req("POST", path, Some(body)).await
    }
}

fn local(app: &App, subject: &str) -> Option<Obj> {
    row(&app.db(), "SELECT m.*, f.role, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.subject = ?", [subject]).unwrap()
}
async fn until(what: &str, mut f: impl FnMut() -> bool) {
    for _ in 0..200 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    panic!("zaman aşımı: {what}");
}
fn account() -> J {
    json!({ "provider": "other", "name": "Ben", "email": "ben@example.com", "username": "ben", "password": "sifre123",
        "imap": { "host": "127.0.0.1", "port": port("KUMRU_GM_IMAP"), "security": "none" }, "smtp": { "host": "127.0.0.1", "port": port("KUMRU_GM_SMTP"), "security": "none" } })
}
fn with(mut a: J, k: &str, v: J) -> J {
    a[k] = v;
    a
}

// Senaryolar tek testte sırayla: aynı GreenMail kutusunu ve aynı veri klasörünü paylaşıyorlar.
#[tokio::test(flavor = "multi_thread")]
async fn greenmail_http_uctan_uca() {
    let dir = std::env::temp_dir().join(format!("kumru-gm-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    // Periyodik eşitleme kapalı gibi: yeni postayı IDLE getirmeli.
    let app = App::create(AppOptions { data_dir: Some(dir.clone()), quiet: true, poll_ms: Some(3_600_000), idle_ms: Some(3000), ..Default::default() }).expect("uygulama");
    kumru_core::settings::patch(&app, &app.db(), json!({ "undo_send_seconds": 0 }).as_object().unwrap()).unwrap();
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir.join("web"), ..Default::default() }).await.expect("sunucu");
    app.start();
    let mut s = Api { srv, cookie: String::new() };
    let login = s.post("/api/login", json!({ "key": s.srv.launch_key })).await;
    s.cookie = login.raw_head.lines().find_map(|l| l.strip_prefix("set-cookie: ")).and_then(|c| c.split(';').next()).expect("çerez").to_string();

    // 1) Bağlantı sınama: yanlış şifre anlaşılır nedenle reddedilir.
    let bad = s.post("/api/accounts/test", with(account(), "password", json!("yanlis"))).await.json();
    assert_eq!((bad["ok"].clone(), bad["imap"]["code"].clone()), (json!(false), json!("auth_failed")), "{bad}");
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let dead = s.post("/api/accounts/test", with(account(), "imap", json!({ "host": "127.0.0.1", "port": closed, "security": "none" }))).await.json();
    assert_eq!((dead["imap"]["ok"].clone(), dead["imap"]["code"].clone(), dead["smtp"]["ok"].clone()), (json!(false), json!("connect_failed"), json!(true)), "{dead}");
    let add = s.post("/api/accounts", with(account(), "password", json!("yanlis"))).await;
    assert_eq!((add.status, add.json()["error"]["code"].clone(), add.json()["error"]["imap"]["code"].clone()), (422, json!("connection_failed"), json!("auth_failed")), "{}", add.text());
    assert_eq!(s.post("/api/accounts/test", account()).await.json()["ok"], json!(true));

    // 2) Hesap ekleme ve ilk eşitleme.
    deliver("Birinci", "ilk posta", None, &[]).await;
    deliver("İkinci (ekli)", "ekli posta", None, &[("not.txt", "ek içeriği".as_bytes())]).await;
    deliver("Re: Birinci", "yanıt", None, &[]).await;
    let r = s.post("/api/accounts", account()).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let account_id = r.json()["account"]["id"].as_i64().unwrap();
    until("ilk eşitleme", || int(&app.db(), "SELECT COUNT(*) n FROM messages", []).unwrap() == 3).await;
    let list = s.get("/api/threads?box=inbox").await.json();
    let mut subj: Vec<String> = list["threads"].as_array().unwrap().iter().map(|t| t["subject"].as_str().unwrap().to_string()).collect();
    subj.sort();
    assert_eq!(subj, ["Birinci", "Re: Birinci", "İkinci (ekli)"]);
    assert!(list["threads"].as_array().unwrap().iter().all(|t| t["unread"] == json!(true)));
    let m = local(&app, "İkinci (ekli)").unwrap();
    assert!(gi(&m, "uid") > 0 && gi(&m, "has_attachments") == 1);
    let th = s.get(&format!("/api/threads/{}", gi(&m, "thread_id"))).await.json();
    let att = th["messages"][0]["attachments"][0].clone();
    assert_eq!(s.get(att["url"].as_str().unwrap()).await.text(), "ek içeriği");
    let db_file = std::fs::read(dir.join("kumru.db")).unwrap();
    assert!(!db_file.windows(8).any(|w| w == b"sifre123"), "şifre diskte düz durmaz");

    // 3) Bayraklar iki yönlü: Kumru -> sunucu ve sunucu -> Kumru.
    let first = local(&app, "Birinci").unwrap();
    assert_eq!(s.post("/api/actions", json!({ "action": "read", "message_ids": [first["id"]] })).await.status, 200);
    assert_eq!(s.post("/api/actions", json!({ "action": "star", "message_ids": [first["id"]] })).await.status, 200);
    let f = server_box("ben", "sifre123", "INBOX").await.into_iter().find(|x| x.0 == "Birinci").unwrap().2;
    assert!(f.seen && f.flagged);
    // başka bir istemci sunucuda okundu işaretler: IDLE bildirimiyle yerele yansımalı
    let mut other = ImapClient::connect(&cfg("ben", "sifre123")).await.unwrap();
    other.set_flags("INBOX", &[gi(&m, "uid") as u32], Some(true), None).await.unwrap();
    other.logout().await;
    until("sunucudaki bayrağın yerele gelmesi", || gi(&local(&app, "İkinci (ekli)").unwrap(), "seen") == 1).await;

    // 4) IDLE: yeni posta eşitleme istenmeden görünür.
    tokio::time::sleep(Duration::from_secs(2)).await;
    deliver("Canlı gelen", "IDLE ile gelmeli", None, &[]).await;
    let t0 = std::time::Instant::now();
    until("yeni postanın IDLE ile gelmesi", || local(&app, "Canlı gelen").is_some()).await;
    println!("  yeni posta {} ms içinde göründü", t0.elapsed().as_millis());
    assert_eq!(gs(&local(&app, "Canlı gelen").unwrap(), "role"), "inbox");

    // 5) SMTP ile gönderim: alıcıya ulaşır, Gönderilenler'e kopya düşer.
    let q = s.post("/api/send", json!({ "account_id": account_id, "to": ["ali@example.com"], "subject": "Re: Birinci", "text": "Kumru'dan yanıt", "reply_to_message_id": first["id"] })).await;
    assert_eq!(q.status, 200, "{}", q.text());
    app.tick(now_ms() + 1000).await;
    assert_eq!(s.get("/api/outbox").await.json()["outbox"], json!([]));
    let mut ali = ImapClient::connect(&cfg("ali", "sifre456")).await.unwrap();
    let d = ali.sync_folder("INBOX", &LocalFolder::default(), 100).await.unwrap();
    let got = ali.fetch_messages("INBOX", &d.new_uids, 0).await.unwrap();
    let source = String::from_utf8_lossy(&ali.fetch_source("INBOX", d.new_uids[0]).await.unwrap().unwrap()).into_owned();
    ali.logout().await;
    assert_eq!(got.iter().map(|x| (x.parsed.subject.as_str(), x.parsed.from.email.as_str())).collect::<Vec<_>>(), [("Re: Birinci", "ben@example.com")]);
    assert!(source.contains("Kumru'dan yan=C4=B1t"), "gövde quoted-printable: {source}");
    assert_eq!(got[0].parsed.text.as_deref().map(str::trim_end), Some("Kumru'dan yanıt"));
    let sent = server_box("ben", "sifre123", "Sent").await;
    assert_eq!(sent.iter().map(|x| (x.0.as_str(), x.2.seen)).collect::<Vec<_>>(), [("Re: Birinci", true)]);
    let mine = row(&app.db(), "SELECT m.thread_id, m.uid FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'sent'", []).unwrap().unwrap();
    assert_eq!(mine["thread_id"], first["thread_id"], "gönderilen yanıt aynı konuşmada");
    assert_eq!(gi(&local(&app, "Birinci").unwrap(), "answered"), 1);

    // 6) Arşivle, sil ve geri al sunucuda da uygulanır.
    let arch = s.post("/api/actions", json!({ "action": "archive", "message_ids": [m["id"]] })).await.json();
    assert!(arch["undo_token"].is_string(), "{arch}");
    assert!(!subjects("INBOX").await.contains(&"İkinci (ekli)".to_string()));
    assert_eq!(subjects("Archive").await, ["İkinci (ekli)"]);
    assert_eq!(gs(&local(&app, "İkinci (ekli)").unwrap(), "role"), "archive");
    assert_eq!(s.post("/api/undo", json!({ "token": arch["undo_token"] })).await.status, 200);
    assert!(subjects("INBOX").await.contains(&"İkinci (ekli)".to_string()));
    assert!(subjects("Archive").await.is_empty());
    let del = s.post("/api/actions", json!({ "action": "trash", "message_ids": [local(&app, "İkinci (ekli)").unwrap()["id"]] })).await;
    assert_eq!(del.status, 200, "{}", del.text());
    assert_eq!(subjects("Trash").await, ["İkinci (ekli)"]);
    assert!(!subjects("INBOX").await.contains(&"İkinci (ekli)".to_string()));
    // tam eşitleme sonrası yerel durum sunucuyla aynı kalır (çift kayıt yok)
    let backend = app.backend(account_id).unwrap();
    backend.sync_all(&app).await.expect("tam eşitleme");
    assert_eq!(int(&app.db(), "SELECT COUNT(*) n FROM messages WHERE subject = 'İkinci (ekli)'", []).unwrap(), 1);
    let t = local(&app, "İkinci (ekli)").unwrap();
    assert!(gs(&t, "role") == "trash" && gi(&t, "uid") > 0);

    // 7) Tembel ek: büyük ek parça parça alınır, istenince indirilir, posta okundu olmaz.
    kumru_core::settings::patch(&app, &app.db(), json!({ "attachment_lazy_bytes": 2000 }).as_object().unwrap()).unwrap();
    let big: Vec<u8> = "kumru büyük ek ".bytes().cycle().take(40000).collect();
    deliver("Büyük ekli", "gövde burada, ek sonra", Some("<p>gövde <b>burada</b></p>"), &[("küçük.txt", b"kisa"), ("yıllık rapor.bin", &big)]).await;
    until("büyük ekli postanın gelmesi", || local(&app, "Büyük ekli").is_some()).await;
    let bm = local(&app, "Büyük ekli").unwrap();
    assert!(gs(&bm, "text").contains("gövde burada") && gs(&bm, "html").contains("<b>burada</b>"));
    let att_row = |name: &str| row(&app.db(), "SELECT id, part, size, content IS NULL AS remote FROM attachments WHERE message_id = ? AND filename = ?", rusqlite::params![gi(&bm, "id"), name]).unwrap().unwrap_or_else(|| panic!("{name} yok"));
    assert_eq!(gi(&att_row("küçük.txt"), "remote"), 0);
    assert_eq!(gi(&att_row("yıllık rapor.bin"), "remote"), 1, "büyük ek ilk eşitlemede indirilmedi");
    assert!((gi(&att_row("yıllık rapor.bin"), "size") - big.len() as i64).abs() < 2000);
    let view = s.get(&format!("/api/threads/{}", gi(&bm, "thread_id"))).await.json()["messages"][0].clone();
    let mut states: Vec<(String, String)> = view["attachments"].as_array().unwrap().iter().map(|a| (a["filename"].as_str().unwrap().to_string(), a["state"].as_str().unwrap().to_string())).collect();
    states.sort();
    assert_eq!(states, [("küçük.txt".to_string(), "ready".to_string()), ("yıllık rapor.bin".to_string(), "remote".to_string())]);
    let url = view["attachments"].as_array().unwrap().iter().find(|a| a["state"] == "remote").unwrap()["url"].as_str().unwrap().to_string();
    let got = s.get(&url).await;
    assert_eq!(got.status, 200);
    assert!(got.body == big, "indirilen ek özgün içerikle aynı");
    assert_eq!(gi(&att_row("yıllık rapor.bin"), "remote"), 0);
    let f = server_box("ben", "sifre123", "INBOX").await.into_iter().find(|x| x.0 == "Büyük ekli").unwrap().2;
    assert!(!f.seen, "indirme \\Seen koymadı");
    // .eml: ham kaynak sunucudan gelir
    let eml = s.get(&format!("/api/messages/{}/eml", gi(&bm, "id"))).await;
    assert_eq!(eml.status, 200);
    assert!(eml.text().contains("Subject: =?UTF-8?"));
    assert!(eml.head.contains("content-disposition: attachment;"));
    kumru_core::settings::patch(&app, &app.db(), json!({ "attachment_lazy_bytes": 1048576 }).as_object().unwrap()).unwrap();

    // 8) Kural eylemi yeni postada eşitlemeyi kilitlemez: posta arşivlenir + okunur, sonraki eşitleme tamamlanır.
    let rule = s.post("/api/rules", json!({ "description": "depo", "rule": { "match": { "subject_contains": "Kuralla" }, "actions": { "archive": true, "mark_read": true } }, "apply_existing": false })).await;
    assert_eq!(rule.status, 200, "{}", rule.text());
    deliver("Kuralla gelen", "bu posta kendiliğinden arşivlenmeli", None, &[]).await;
    until("kuralın yeni postaya uygulanması", || local(&app, "Kuralla gelen").is_some_and(|m| gs(&m, "role") == "archive" && gi(&m, "seen") == 1)).await;
    let archived = server_box("ben", "sifre123", "Archive").await;
    assert_eq!(archived.iter().filter(|x| x.0 == "Kuralla gelen").map(|x| x.2.seen).collect::<Vec<_>>(), [true]);
    assert!(!subjects("INBOX").await.contains(&"Kuralla gelen".to_string()));
    tokio::time::timeout(Duration::from_secs(15), backend.sync_all(&app)).await.expect("eşitleme kilitlendi").expect("eşitleme");
    deliver("Kuraldan sonra", "bağlantı hâlâ çalışıyor", None, &[]).await;
    until("sonraki postanın gelmesi", || local(&app, "Kuraldan sonra").is_some()).await;
    assert_eq!(s.req("DELETE", &format!("/api/rules/{}", rule.json()["id"]), None).await.status, 200);

    // 9) Daha eskileri getir: yerelde en eski postadan öncekiler istenince iner.
    let inbox = row(&app.db(), "SELECT id FROM folders WHERE role = 'inbox'", []).unwrap().unwrap();
    let oldest = int(&app.db(), "SELECT MIN(id) n FROM messages WHERE folder_id = ?", [gi(&inbox, "id")]).unwrap();
    {
        let db = app.db();
        let ids: Vec<i64> = rows(&db, "SELECT id FROM messages WHERE folder_id = ? ORDER BY uid LIMIT 2", [gi(&inbox, "id")]).unwrap().iter().map(|r| gi(r, "id")).collect();
        kumru_core::store::delete_messages(&db, &ids).unwrap(); // yalnız yerelden: sunucuda duruyorlar
    }
    let _ = oldest;
    let older = s.post(&format!("/api/folders/{}/older", gi(&inbox, "id")), json!({ "count": 10 })).await;
    assert_eq!((older.status, older.json()["loaded"].clone()), (200, json!(2)), "{}", older.text());

    // 10) Hesap durumu API'de görünür.
    let a = s.get("/api/accounts").await.json()["accounts"][0].clone();
    assert_eq!(a["status"]["state"], json!("connected"), "{a}");
    assert!(a["status"]["last_sync"].as_i64().unwrap_or(0) > 0);

    // 11) Şifre değişimi: yanlış şifre reddedilir ve hiçbir şey değişmez; sunucu değişirken şifresiz istek reddedilir.
    let bad = s.req("PATCH", &format!("/api/accounts/{account_id}"), Some(json!({ "password": "yanlis" }))).await;
    assert_eq!((bad.status, bad.json()["error"]["code"].clone()), (422, json!("connection_failed")));
    let moved = s.req("PATCH", &format!("/api/accounts/{account_id}"), Some(json!({ "imap": { "host": "127.0.0.1", "port": closed, "security": "none" } }))).await;
    assert_eq!((moved.status, moved.json()["error"]["code"].clone()), (400, json!("password_required")), "kayıtlı şifre başka sunucuya gitmez");
    let good = s.req("PATCH", &format!("/api/accounts/{account_id}"), Some(json!({ "password": "sifre123" }))).await;
    assert_eq!(good.status, 200, "{}", good.text());
    assert!(!good.text().contains("sifre123"), "şifre yanıtta dönmez");
    deliver("Yeniden bağlandıktan sonra", "bağlantı yeniden kuruldu", None, &[]).await;
    until("yeniden başlatılan arka ucun postayı getirmesi", || local(&app, "Yeniden bağlandıktan sonra").is_some()).await;

    // 11b) Eşitleme kümesi tek işlemdir: kümenin ortasında yazım hatası olursa küme geri alınır, sonraki eşitleme kaldığı yerden
    // devam eder; FTS dizini ve sayaçlar postalarla tutarlı kalır; WAL açık (eşitleme sürerken okuma yazmayı beklemez).
    let wal: String = app.db().query_row("PRAGMA journal_mode", [], |r| r.get(0)).unwrap();
    assert_eq!(wal, "wal");
    let counts = |app: &App| {
        let db = app.db();
        (int(&db, "SELECT COUNT(*) n FROM messages", []).unwrap(), int(&db, "SELECT COUNT(*) n FROM messages_fts", []).unwrap())
    };
    let before = counts(&app);
    assert_eq!(before.0, before.1, "FTS satırı her postaya bir");
    // Aynı bağlantıda geçici tetik: "Küme bozuk" yazılırken hata (kopma/disk hatası yerine).
    app.db().execute_batch("CREATE TEMP TRIGGER kume_boz BEFORE INSERT ON messages WHEN NEW.subject = 'Küme bozuk' BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
    let backend = app.backend(account_id).unwrap();
    // Bozuk posta önce: sonraki postayı indiren her eşitleme (IDLE dahil) onu da aynı kümede alır.
    deliver("Küme bozuk", "kümede hata", None, &[]).await;
    deliver("Küme sonraki", "kümeyle geri alınmalı zebercet", None, &[]).await;
    assert!(backend.sync_all(&app).await.is_err(), "tetik eşitlemeyi bozmalı");
    assert!(local(&app, "Küme sonraki").is_none(), "hatalı kümedeki diğer posta da geri alındı");
    assert_eq!(counts(&app), before, "yarım küme iz bırakmadı (posta ve FTS)");
    app.db().execute_batch("DROP TRIGGER temp.kume_boz").unwrap();
    backend.sync_all(&app).await.expect("hata giderilince eşitleme kaldığı yerden");
    assert!(local(&app, "Küme bozuk").is_some() && local(&app, "Küme sonraki").is_some());
    let after = counts(&app);
    assert_eq!((after.0, after.1), (before.0 + 2, before.1 + 2));
    let hit = s.get("/api/search?q=zebercet").await.json();
    assert_eq!(hit["threads"].as_array().map(|a| a.len()), Some(1), "{hit}");
    let inbox_total = s.get("/api/folders").await.json()["folders"].as_array().unwrap().iter().find(|f| f["role"] == "inbox").unwrap()["total"].as_i64().unwrap();
    assert_eq!(inbox_total, int(&app.db(), "SELECT COUNT(*) n FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'inbox'", []).unwrap());

    // 12) Hesap silme ve kapatma.
    assert_eq!(s.req("DELETE", &format!("/api/accounts/{account_id}"), None).await.status, 200);
    assert_eq!(int(&app.db(), "SELECT COUNT(*) n FROM messages", []).unwrap(), 0);
    assert!(app.backends.lock().unwrap().is_empty());
    s.srv.close();
    app.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}
