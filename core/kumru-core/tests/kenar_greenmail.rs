//! Gerçek IMAP (GreenMail) ve araya girilmiş bir TCP vekiliyle kenar durumları: bağlantı kopması ortasında arşivleme,
//! aynı postada eşzamanlı iki eylem, 25 MB ekin tembel indirilmesi, IDLE'ın bağlantı kopunca yeniden kurulması.
//! Ağır: `KUMRU_GM_TEST=kenar_greenmail core/greenmail-test.sh kumru-core` (GreenMail kabını rastgele portlarla açar).
//! Şifrelemesiz bağlantı yalnız 127.0.0.1'e ve yalnız bu test yapılandırmasıyla. Senaryolar tek GreenMail kutusunu paylaşır:
//! sıraya girerler (KILIT) ve konuları benzersizdir.
#![cfg(feature = "greenmail")]

use kumru_core::app::{App, AppOptions};
use kumru_core::db::{int, row};
use kumru_core::server::{serve, Server, ServerOptions};
use kumru_core::util::*;
use kumru_mail::smtp::{send, Envelope};
use kumru_mail::{AccountConfig, Auth, Credentials, Flags, ImapClient, LocalFolder, Security, ServerConfig, Timeouts};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Mutex};

static KILIT: Mutex<()> = Mutex::const_new(());

fn port(var: &str) -> u16 {
    std::env::var(var).unwrap_or_else(|_| panic!("{var} yok: core/greenmail-test.sh ile çalıştırın")).parse().unwrap()
}
fn cfg(user: &str, pass: &str) -> AccountConfig {
    AccountConfig {
        imap: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_IMAP"), security: Security::None },
        smtp: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_SMTP"), security: Security::None },
        credentials: Credentials { username: user.into(), auth: Auth::Password(pass.into()) },
        timeouts: Timeouts { connect: Duration::from_secs(10), command: Duration::from_secs(60), idle: Duration::from_secs(60) },
    }
}

// --- IMAP vekili: motorla GreenMail arasında; bağlantıları kesebilir -----------------------------------------------
struct Proxy {
    port: u16,
    /// true iken yeni bağlantılar hemen kapatılır (sunucu "ulaşılamaz").
    blocked: Arc<AtomicBool>,
    /// true iken istemciden gelen ilk MOVE/COPY komutu sunucuya iletilir, YANIT istemciye ulaşmadan bağlantı kesilir.
    cut_on_move: Arc<AtomicBool>,
    generation: watch::Sender<u64>,
}
impl Proxy {
    async fn start() -> Proxy {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_port = l.local_addr().unwrap().port();
        let (blocked, cut_on_move) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
        let (generation, _) = watch::channel(0u64);
        let (b, c, g) = (blocked.clone(), cut_on_move.clone(), generation.clone());
        tokio::spawn(async move {
            loop {
                let Ok((client, _)) = l.accept().await else { return };
                if b.load(Ordering::SeqCst) {
                    drop(client);
                    continue;
                }
                let Ok(up) = TcpStream::connect(("127.0.0.1", port("KUMRU_GM_IMAP"))).await else { continue };
                let (c2, mut gen) = (c.clone(), g.subscribe());
                tokio::spawn(async move {
                    let (mut cr, mut cw) = client.into_split();
                    let (mut ur, mut uw) = up.into_split();
                    let to_up = async {
                        let mut buf = vec![0u8; 65536];
                        loop {
                            let n = cr.read(&mut buf).await.unwrap_or(0);
                            if n == 0 { break; }
                            let text = String::from_utf8_lossy(&buf[..n]).to_ascii_uppercase();
                            let trigger = (text.contains(" MOVE ") || text.contains(" COPY ")) && c2.swap(false, Ordering::SeqCst);
                            if uw.write_all(&buf[..n]).await.is_err() { break; }
                            if trigger {
                                tokio::time::sleep(Duration::from_millis(300)).await; // sunucu komutu işlesin; yanıt istemciye gitmesin
                                break;
                            }
                        }
                    };
                    let to_client = async {
                        let mut buf = vec![0u8; 65536];
                        loop {
                            let n = ur.read(&mut buf).await.unwrap_or(0);
                            if n == 0 || cw.write_all(&buf[..n]).await.is_err() { break; }
                        }
                    };
                    tokio::select! { _ = to_up => {}, _ = to_client => {}, _ = gen.changed() => {} }
                });
            }
        });
        Proxy { port: proxy_port, blocked, cut_on_move, generation }
    }
    /// Var olan tüm bağlantıları keser; `block` ile yenileri de reddedilir.
    fn cut_all(&self, block: bool) {
        self.blocked.store(block, Ordering::SeqCst);
        self.generation.send_modify(|g| *g += 1);
    }
    fn restore(&self) {
        self.blocked.store(false, Ordering::SeqCst);
    }
}

// --- yardımcılar (greenmail.rs ile aynı kalıp) -----------------------------------------------------------------------
fn b64_part(ctype: &str, extra: &str, data: &[u8]) -> String {
    let lines: Vec<String> = b64(data).as_bytes().chunks(76).map(|c| String::from_utf8_lossy(c).into_owned()).collect();
    format!("Content-Type: {ctype}\r\nContent-Transfer-Encoding: base64\r\n{extra}\r\n{}\r\n", lines.join("\r\n"))
}
fn mail(subject: &str, text: &str, atts: &[(&str, &[u8])]) -> Vec<u8> {
    let head = format!("From: Ali Veli <ali@example.com>\r\nTo: ben@example.com\r\nSubject: =?UTF-8?B?{}?=\r\nMessage-ID: <{}@example.com>\r\nMIME-Version: 1.0\r\n", b64(subject.as_bytes()), hex(&random(8)));
    let mut body = b64_part("text/plain; charset=utf-8", "", text.as_bytes());
    if !atts.is_empty() {
        let files: String = atts.iter().map(|(n, d)| format!("--SINIR\r\n{}", b64_part("application/octet-stream", &format!("Content-Disposition: attachment; filename*=UTF-8''{}\r\n", enc_uri(n)), d))).collect();
        body = format!("Content-Type: multipart/mixed; boundary=\"SINIR\"\r\n\r\n--SINIR\r\n{body}{files}--SINIR--\r\n");
    }
    format!("{head}{body}").into_bytes()
}
async fn deliver(subject: &str, text: &str, atts: &[(&str, &[u8])]) {
    let env = Envelope { from: "ali@example.com".into(), to: vec!["ben@example.com".into()] };
    send(&cfg("ali", "sifre456"), &env, &mail(subject, text, atts)).await.expect("teslim");
}
/// Sunucudaki gerçek durum, vekilsiz bağımsız istemciyle: (klasör yolu, konu, uid, bayraklar).
async fn server_state() -> Vec<(String, String, u32, Flags)> {
    let mut c = ImapClient::connect(&cfg("ben", "sifre123")).await.unwrap();
    let mut out = Vec::new();
    for f in c.list_folders().await.unwrap() {
        let d = match c.sync_folder(&f.path, &LocalFolder::default(), 5000).await { Ok(d) => d, Err(_) => continue };
        if d.new_uids.is_empty() { continue; }
        for m in c.fetch_messages(&f.path, &d.new_uids, 0).await.unwrap() {
            out.push((f.path.clone(), m.parsed.subject, m.uid, m.flags));
        }
    }
    c.logout().await;
    out
}
fn copies(state: &[(String, String, u32, Flags)], subject: &str) -> Vec<(String, bool, bool)> {
    state.iter().filter(|x| x.1 == subject).map(|x| (x.0.clone(), x.3.seen, x.3.flagged)).collect()
}

struct Out { status: u16, head: String, raw_head: String, body: Vec<u8> }
impl Out {
    fn json(&self) -> J { serde_json::from_slice(&self.body).unwrap_or(J::Null) }
}
struct Api { srv: Server, cookie: String }
impl Api {
    async fn req(&self, method: &str, path: &str, body: Option<J>) -> Out {
        let mut s = TcpStream::connect(self.srv.addr).await.expect("bağlan");
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let req = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: {}\r\nOrigin: http://{}\r\nCookie: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", self.srv.addr, self.srv.addr, self.cookie, body.len());
        s.write_all(req.as_bytes()).await.expect("yaz");
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).await.expect("oku");
        let cut = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("başlık sonu");
        let raw_head = String::from_utf8_lossy(&raw[..cut]).into_owned();
        let head = raw_head.to_lowercase();
        Out { raw_head, status: head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("durum"), head, body: raw[cut + 4..].to_vec() }
    }
    async fn get(&self, p: &str) -> Out { self.req("GET", p, None).await }
    async fn post(&self, p: &str, b: J) -> Out { self.req("POST", p, Some(b)).await }
}
async fn until(what: &str, secs: u64, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end {
        if f() { return; }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("zaman aşımı: {what}");
}
fn local(app: &App, subject: &str) -> Option<Obj> {
    row(&app.db(), "SELECT m.*, f.role, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.subject = ?", [subject]).unwrap()
}
fn local_count(app: &App, subject: &str) -> i64 {
    int(&app.db(), "SELECT COUNT(*) n FROM messages WHERE subject = ?", [subject]).unwrap()
}

struct Ortam { app: Arc<App>, api: Api, proxy: Proxy, dir: std::path::PathBuf, account_id: i64 }
async fn ortam(ad: &str) -> Ortam {
    let proxy = Proxy::start().await;
    let dir = std::env::temp_dir().join(format!("kumru-kenar-{ad}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    // Periyodik eşitleme kapalı gibi (1 saat): yeni postayı IDLE getirmeli. IDLE turu kısa: bağlantı kopması çabuk fark edilir.
    let app = App::create(AppOptions { data_dir: Some(dir.clone()), quiet: true, poll_ms: Some(3_600_000), idle_ms: Some(3000), ..Default::default() }).expect("uygulama");
    kumru_core::settings::patch(&app, &app.db(), json!({ "undo_send_seconds": 0 }).as_object().unwrap()).unwrap();
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir.join("web"), ..Default::default() }).await.expect("sunucu");
    app.start();
    let mut api = Api { srv, cookie: String::new() };
    let login = api.post("/api/login", json!({ "key": api.srv.launch_key })).await;
    api.cookie = login.raw_head.lines().find_map(|l| l.strip_prefix("set-cookie: ")).and_then(|c| c.split(';').next()).expect("çerez").to_string();
    let acc = json!({ "provider": "other", "name": "Ben", "email": "ben@example.com", "username": "ben", "password": "sifre123",
        "imap": { "host": "127.0.0.1", "port": proxy.port, "security": "none" }, "smtp": { "host": "127.0.0.1", "port": port("KUMRU_GM_SMTP"), "security": "none" } });
    let r = api.post("/api/accounts", acc).await;
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    let account_id = r.json()["account"]["id"].as_i64().unwrap();
    Ortam { app, api, proxy, dir, account_id }
}
impl Ortam {
    async fn bitir(self) {
        self.api.srv.close();
        self.app.shutdown().await;
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
/// Yerel ve sunucu durumu aynı konuda uyuşuyor mu: tek kopya, aynı klasör rolü.
fn tek_kopya_ve_uyumlu(o: &Ortam, state: &[(String, String, u32, Flags)], subject: &str) -> String {
    let s = copies(state, subject);
    assert_eq!(s.len(), 1, "{subject}: sunucuda tam bir kopya olmalı: {s:?}");
    let yerel = kumru_core::db::rows(&o.app.db(), "SELECT m.id, m.uid, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.subject = ?", [subject]).unwrap();
    assert_eq!(yerel.len(), 1, "{subject}: yerelde tam bir kopya olmalı; yerel kayıtlar: {yerel:?}; sunucu: {s:?}");
    let l = local(&o.app, subject).unwrap();
    let want = match gs(&l, "role") { "inbox" => "INBOX", "archive" => "Archive", "trash" => "Trash", r => r };
    assert_eq!(s[0].0.to_lowercase(), want.to_lowercase(), "{subject}: yerel klasör ({}) ile sunucu ({}) ayrışmış", gs(&l, "role"), s[0].0);
    s[0].0.clone()
}

/// Kopuk bağlantıdan sonra ilk eşitleme eski (ölü) bağlantıya çarpıp düşebilir; en çok 3 denemede toparlamalı.
async fn sync_dene(o: &Ortam) {
    let backend = o.app.backend(o.account_id).unwrap();
    let mut son = None;
    for i in 1..=3 {
        match tokio::time::timeout(Duration::from_secs(60), backend.sync_all(&o.app)).await.expect("eşitleme kilitlendi") {
            Ok(()) => { if i > 1 { println!("  eşitleme {i}. denemede toparladı (ilk hata: {son:?})"); } return; }
            Err(e) => { println!("  eşitleme {i}. deneme düştü: {e:?}"); son = Some(e); tokio::time::sleep(Duration::from_secs(1)).await; }
        }
    }
    panic!("3 denemede toparlanamadı: {son:?}");
}

// --- senaryolar ------------------------------------------------------------------------------------------------------

/// Arşivleme sırasında bağlantı kopar (sunucu MOVE'u işlemiş, yanıt istemciye ulaşmamış): işlem sessizce çift kayıt,
/// kayıp posta ya da yerel/sunucu ayrışması bırakmamalı; bağlantı gelince durum kendiliğinden doğrulanmalı.
#[tokio::test(flavor = "multi_thread")]
async fn baglanti_kopmasi_arsivleme_ortasinda() {
    let _k = KILIT.lock().await;
    let o = ortam("kopma").await;
    deliver("Kopma arşiv", "arşivlenirken bağlantı kopacak", &[]).await;
    until("ilk eşitleme", 30, || local(&o.app, "Kopma arşiv").is_some()).await;
    let id = gi(&local(&o.app, "Kopma arşiv").unwrap(), "id");

    o.proxy.cut_on_move.store(true, Ordering::SeqCst);
    let r = o.api.post("/api/actions", json!({ "action": "archive", "message_ids": [id] })).await;
    println!("  kopan arşiv isteği: HTTP {} {}", r.status, String::from_utf8_lossy(&r.body).chars().take(160).collect::<String>());
    assert!(r.status == 200 || (400..600).contains(&r.status), "sunucu çökmedi: {}", r.status);
    // Motor ayakta ve sağlıklı mı?
    assert_eq!(o.api.get("/api/accounts").await.status, 200);

    // Bağlantı geri geldi: tam eşitleme sonrası yerel durum sunucuyla aynı, tek kopya.
    o.proxy.restore();
    sync_dene(&o).await;
    let st = server_state().await;
    let yer = tek_kopya_ve_uyumlu(&o, &st, "Kopma arşiv");
    println!("  sonuç: posta sunucuda '{yer}' içinde");

    // Aynı postayı yeniden arşivlemek (ya da zaten arşivdeyse sessizce geçmek) çalışmaya devam eder.
    let again = o.api.post("/api/actions", json!({ "action": "trash", "message_ids": [gi(&local(&o.app, "Kopma arşiv").unwrap(), "id")] })).await;
    assert_eq!(again.status, 200, "{}", String::from_utf8_lossy(&again.body));
    tek_kopya_ve_uyumlu(&o, &server_state().await, "Kopma arşiv");
    o.bitir().await;
}

/// Aynı postaya aynı anda okundu + yıldız (bayraklar): ikisi de uygulanır, hiçbiri ötekini ezmez.
#[tokio::test(flavor = "multi_thread")]
async fn ayni_postada_eszamanli_okundu_ve_yildiz() {
    let _k = KILIT.lock().await;
    let o = ortam("bayrak").await;
    deliver("Eşzamanlı bayrak", "okundu ve yıldız yarışacak", &[]).await;
    until("ilk eşitleme", 30, || local(&o.app, "Eşzamanlı bayrak").is_some()).await;
    let id = gi(&local(&o.app, "Eşzamanlı bayrak").unwrap(), "id");
    let (a, b) = tokio::join!(
        o.api.post("/api/actions", json!({ "action": "read", "message_ids": [id] })),
        o.api.post("/api/actions", json!({ "action": "star", "message_ids": [id] })),
    );
    assert_eq!((a.status, b.status), (200, 200));
    let l = local(&o.app, "Eşzamanlı bayrak").unwrap();
    assert_eq!((gi(&l, "seen"), gi(&l, "flagged")), (1, 1), "yerelde ikisi de");
    let s = copies(&server_state().await, "Eşzamanlı bayrak");
    assert_eq!(s, vec![("INBOX".to_string(), true, true)], "sunucuda ikisi de");
    o.bitir().await;
}

/// 25 MB ek: eşitlemede indirilmez (tembel), veritabanı şişmez; istenince tam ve bozulmadan iner; posta okundu olmaz.
#[tokio::test(flavor = "multi_thread")]
async fn buyuk_ek_25mb_tembel_indirme() {
    let _k = KILIT.lock().await;
    let o = ortam("buyukek").await;
    let big: Vec<u8> = (0..25 * 1024 * 1024u32).map(|i| (i.wrapping_mul(2654435761) >> 24) as u8).collect();
    let t0 = Instant::now();
    deliver("25 MB ekli", "büyük ek tembel inmeli", &[("devasa.bin", &big)]).await;
    println!("  25 MB teslim: {} ms", t0.elapsed().as_millis());
    until("büyük ekli postanın gelmesi", 120, || local(&o.app, "25 MB ekli").is_some()).await;
    let m = local(&o.app, "25 MB ekli").unwrap();
    let att = row(&o.app.db(), "SELECT id, size, content IS NULL AS remote FROM attachments WHERE message_id = ? AND filename = 'devasa.bin'", [gi(&m, "id")]).unwrap().expect("ek satırı");
    assert_eq!(gi(&att, "remote"), 1, "25 MB ek ilk eşitlemede indirilmedi");
    let db_len = std::fs::metadata(o.dir.join("kumru.db")).unwrap().len();
    println!("  eşitleme sonrası kumru.db: {} KB", db_len / 1024);
    assert!(db_len < 4 * 1024 * 1024, "veritabanı ek yüzünden şişti: {db_len} bayt");

    let th = o.api.get(&format!("/api/threads/{}", gi(&m, "thread_id"))).await.json();
    let a = th["messages"][0]["attachments"].as_array().unwrap().iter().find(|a| a["filename"] == "devasa.bin").unwrap().clone();
    assert_eq!(a["state"], json!("remote"));
    let t1 = Instant::now();
    let got = o.api.get(a["url"].as_str().unwrap()).await;
    println!("  25 MB indirme: {} ms", t1.elapsed().as_millis());
    assert_eq!(got.status, 200);
    assert_eq!(got.body.len(), big.len(), "boyut");
    assert!(got.body == big, "içerik bozulmadan geldi");
    assert!(got.head.contains("content-disposition: attachment"), "ek tarayıcıda açılmaz, indirilir: {}", got.head);
    // İkinci istek yerelden (artık sunucuya gitmez)
    assert_eq!(int(&o.app.db(), "SELECT COUNT(*) n FROM attachments WHERE id = ? AND content IS NOT NULL", [gi(&att, "id")]).unwrap(), 1);
    let flags = copies(&server_state().await, "25 MB ekli");
    assert_eq!(flags, vec![("INBOX".to_string(), false, false)], "indirme \\Seen koymadı");
    o.bitir().await;
}

/// IDLE: bağlantı kopar ve sunucu bir süre ulaşılamaz olur; bu sırada gelen posta, bağlantı dönünce eşitleme istenmeden görünür.
#[tokio::test(flavor = "multi_thread")]
async fn idle_baglanti_kopunca_yeniden_baglanir() {
    let _k = KILIT.lock().await;
    let o = ortam("idle").await;
    deliver("IDLE öncesi", "ilk eşitleme", &[]).await;
    until("ilk eşitleme", 30, || local(&o.app, "IDLE öncesi").is_some()).await;
    tokio::time::sleep(Duration::from_secs(2)).await; // IDLE kurulsun
    deliver("IDLE canlı 1", "kopmadan önce", &[]).await;
    until("IDLE ile ilk canlı posta", 20, || local(&o.app, "IDLE canlı 1").is_some()).await;

    o.proxy.cut_all(true);
    tokio::time::sleep(Duration::from_secs(2)).await;
    deliver("IDLE kopukken", "bağlantı yokken gelen", &[]).await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert!(local(&o.app, "IDLE kopukken").is_none(), "vekil kapalıyken posta gelmemeli (test düzeneği)");
    o.proxy.restore();
    let t = Instant::now();
    until("kopma sonrası yeniden bağlanıp postanın gelmesi", 60, || local(&o.app, "IDLE kopukken").is_some()).await;
    println!("  yeniden bağlanma + eşitleme: {} ms", t.elapsed().as_millis());

    // Sonra yine canlı posta IDLE ile gelir (yeni bağlantı gerçekten IDLE'da).
    tokio::time::sleep(Duration::from_secs(2)).await;
    deliver("IDLE canlı 2", "yeniden bağlandıktan sonra", &[]).await;
    until("yeniden bağlandıktan sonra canlı posta", 30, || local(&o.app, "IDLE canlı 2").is_some()).await;
    let a = o.api.get("/api/accounts").await.json()["accounts"][0].clone();
    assert_eq!(a["status"]["state"], json!("connected"), "{a}");
    o.bitir().await;
}
