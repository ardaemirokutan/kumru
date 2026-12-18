//! Bildirim gecikmesi (yorum analizi madde 3: "Spark'ta bildirim 20-45 dk geç"): GreenMail'e SMTP ile posta -> motorun IDLE ile
//! görmesi -> Expo push isteğinin gönderilmesine kadar geçen süre. Expo ucu `AppOptions.fetch` taklidi (ağa çıkılmaz).
//! Ağır: GreenMail kabı ister (`KUMRU_GM_TEST=bildirim_greenmail core/greenmail-test.sh kumru-core`). Veri uydurma (example.com).
#![cfg(feature = "greenmail")]

use kumru_core::app::{App, AppOptions};
use kumru_core::http::{Fetch, NetError, Request, Response};
use kumru_core::server::{serve, ServerOptions};
use kumru_core::util::*;
use kumru_mail::smtp::{send, Envelope};
use kumru_mail::{AccountConfig, Auth, Credentials, Security, ServerConfig, Timeouts};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Hedef: yerel ağda yeni postadan push kararına en çok bu kadar.
const HEDEF: Duration = Duration::from_secs(5);

fn port(var: &str) -> u16 {
    std::env::var(var).unwrap_or_else(|_| panic!("{var} yok: core/greenmail-test.sh ile çalıştırın")).parse().unwrap()
}
async fn deliver(subject: &str) {
    let cfg = AccountConfig {
        imap: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_IMAP"), security: Security::None },
        smtp: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_SMTP"), security: Security::None },
        credentials: Credentials { username: "ali".into(), auth: Auth::Password("sifre456".into()) },
        timeouts: Timeouts { connect: Duration::from_secs(10), command: Duration::from_secs(30), idle: Duration::from_secs(60) },
    };
    let raw = format!("From: Ali Veli <ali@example.com>\r\nTo: ben@example.com\r\nSubject: {subject}\r\nMessage-ID: <{}@example.com>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nYarin bulusalim mi?\r\n", hex(&random(8)));
    let env = Envelope { from: "ali@example.com".into(), to: vec!["ben@example.com".into()] };
    send(&cfg, &env, raw.as_bytes()).await.expect("teslim");
}
async fn http(addr: std::net::SocketAddr, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, J, String) {
    let mut s = tokio::net::TcpStream::connect(addr).await.expect("bağlan");
    let mut req = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: {addr}\r\nContent-Length: {}\r\n", body.len());
    for (k, v) in headers {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    s.write_all(format!("{req}\r\n{body}").as_bytes()).await.expect("yaz");
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.expect("oku");
    let cut = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("başlık sonu");
    let head = String::from_utf8_lossy(&raw[..cut]).into_owned();
    let text = String::from_utf8_lossy(&raw[cut + 4..]).into_owned();
    (head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("durum"), serde_json::from_str(&text).unwrap_or(J::Null), head)
}

#[tokio::test(flavor = "multi_thread")]
async fn yeni_postadan_push_kararina_gecikme() {
    // Expo taklidi: her istekte (an, konu) kaydı; bilet "ok".
    let pushes: Arc<Mutex<Vec<(Instant, String)>>> = Default::default();
    let p = pushes.clone();
    let fetch: Fetch = Arc::new(move |r: Request| {
        let ok = r.url == "https://exp.host/--/api/v2/push/send";
        let body: J = serde_json::from_slice(&r.body).unwrap_or(J::Null);
        if ok {
            for m in body.as_array().cloned().unwrap_or_default() {
                p.lock().unwrap().push((Instant::now(), m["body"].as_str().unwrap_or("").to_string()));
            }
        }
        let n = body.as_array().map_or(0, |a| a.len());
        Box::pin(async move {
            Ok::<_, NetError>(Response { status: if ok { 200 } else { 404 }, headers: vec![], body: json!({ "data": vec![json!({ "status": "ok", "id": "x" }); n] }).to_string().into_bytes() })
        })
    });
    let dir = std::env::temp_dir().join(format!("kumru-bildirim-gm-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    // Periyodik yoklama 1 saat, IDLE turu 60 sn: posta yalnız IDLE bildirimiyle (EXISTS) hızlı gelebilir; yenileme döngüsüne yaslanmıyoruz.
    let app = App::create(AppOptions { data_dir: Some(dir.clone()), quiet: true, poll_ms: Some(3_600_000), idle_ms: Some(60_000), fetch: Some(fetch), ..Default::default() }).expect("uygulama");
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir.join("web"), ..Default::default() }).await.expect("sunucu");
    app.start();
    let o = srv.origin();
    let (_, _, head) = http(srv.addr, "POST", "/api/login", &[("Origin", &o)], &json!({ "key": srv.launch_key }).to_string()).await;
    let cookie = head.lines().find_map(|l| l.to_lowercase().starts_with("set-cookie: ").then(|| l[12..].split(';').next().unwrap().to_string())).expect("çerez");

    // Telefon eşleştirmesi: QR sırrıyla şifreli zarfta GreenMail hesabı (sunucu hesabı ekler ve IDLE ile izler).
    let (st, v, _) = http(srv.addr, "POST", "/api/push/pair-code", &[("Cookie", &cookie), ("Origin", &o)], "").await;
    assert_eq!(st, 200, "{v}");
    let qr: J = serde_json::from_str(v["qr"].as_str().unwrap()).unwrap();
    let code = v["code"].as_str().unwrap().to_string();
    let key = base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, qr["key"].as_str().unwrap()).unwrap();
    let account = json!({ "provider": "other", "name": "Ben", "email": "ben@example.com", "username": "ben", "password": "sifre123",
        "imap": { "host": "127.0.0.1", "port": port("KUMRU_GM_IMAP"), "security": "none" }, "smtp": { "host": "127.0.0.1", "port": port("KUMRU_GM_SMTP"), "security": "none" } });
    let sealed = kumru_core::push::seal(&kumru_core::push::pair_key(&key, "request"), &code, &json!({ "credentials_consent": true, "accounts": [account] }));
    let body = json!({ "code": code, "expo_token": "ExponentPushToken[gecikme]", "privacy": "minimal", "sealed": sealed });
    let (st, v, _) = http(srv.addr, "POST", "/api/pair", &[("Content-Type", "application/json")], &body.to_string()).await;
    assert_eq!((st, &v["summary"]), (200, &json!({ "ok": 1, "failed": 0 })), "{v}");

    // İlk eşitleme ve IDLE kurulsun (ilk eşitlemedeki postalar bildirilmez).
    deliver("Isinma").await;
    let start = Instant::now();
    while kumru_core::db::int(&app.db(), "SELECT COUNT(*) n FROM messages WHERE subject = 'Isinma'", []).unwrap() == 0 {
        assert!(start.elapsed() < Duration::from_secs(60), "ilk eşitleme gelmedi");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    tokio::time::sleep(Duration::from_secs(2)).await;
    pushes.lock().unwrap().clear();

    let mut olcum = Vec::new();
    // 4 ölçüm: cihaz başına dakikada 5 bildirim sınırı var (ısınma postası canlı sayılırsa o da sınıra girer).
    for i in 1..=4 {
        let before = pushes.lock().unwrap().len();
        let t0 = Instant::now();
        deliver(&format!("Olcum {i}")).await;
        loop {
            if let Some((t, _)) = pushes.lock().unwrap().get(before).cloned() {
                olcum.push(t - t0);
                break;
            }
            if t0.elapsed() > Duration::from_secs(90) {
                let r = kumru_core::db::rows(&app.db(), "SELECT m.subject, m.category, m.seen, m.screen, f.role FROM messages m JOIN folders f ON f.id = m.folder_id", []).unwrap();
                panic!("{i}. posta için push 90 sn'de gitmedi; yerel postalar: {r:?}; cihazlar: {}", http(srv.addr, "GET", "/api/push/devices", &[("Cookie", &cookie), ("Origin", &o)], "").await.1);
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let mut sirali = olcum.clone();
    sirali.sort();
    println!("  gecikme (SMTP teslimi -> Expo isteği): {:?}; ortanca {:?}, en çok {:?}", olcum, sirali[2], sirali[3]);
    assert!(sirali[3] < HEDEF, "hedef {HEDEF:?} aşıldı: {olcum:?}");
    // privacy: minimal -> konu gitmez
    assert!(pushes.lock().unwrap().iter().all(|(_, b)| !b.contains("Olcum")));
    srv.close();
    app.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}
