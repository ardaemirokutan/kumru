//! Zehirlenmiş kilitler: panik katmanı süreci ayakta tuttuğu için, panik anında tutulan bir kilit sonraki her isteği düşürmemeli
//! (kalıcı 500), yarım kalan veritabanı işlemi de sonraki yazımları yutmamalı.
use kumru_core::app::{App, AppOptions};
use kumru_core::server::{serve, Server, ServerOptions};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

async fn req(srv: &Server, method: &str, path: &str, cookie: &str, body: &str) -> (u16, String) {
    let mut s = tokio::net::TcpStream::connect(srv.addr).await.unwrap();
    let o = srv.origin();
    s.write_all(format!("{method} {path} HTTP/1.1\r\nHost: {}\r\nOrigin: {o}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", srv.addr, body.len()).as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.unwrap();
    let t = String::from_utf8_lossy(&raw).into_owned();
    (t.split(' ').nth(1).unwrap().parse().unwrap(), t)
}
async fn start(app: &Arc<App>, name: &str) -> (Server, String) {
    let dir = std::env::temp_dir().join(format!("kumru-poison-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), "x").unwrap();
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir, ..Default::default() }).await.unwrap();
    let (_, t) = req(&srv, "POST", "/api/login", "", &format!("{{\"key\":\"{}\"}}", srv.launch_key)).await;
    let cookie = t.lines().find_map(|l| l.strip_prefix("set-cookie: ").or(l.strip_prefix("Set-Cookie: "))).and_then(|c| c.split(';').next()).unwrap().to_string();
    (srv, cookie)
}

#[tokio::test]
async fn zehirlenen_kilit_sonraki_istekleri_dusurmez() {
    let app = App::create(AppOptions { quiet: true, no_backends: true, ..Default::default() }).unwrap();
    let c = serde_json::json!({ "name": "Ben", "email": "ben@example.com", "provider": "custom", "imap_host": "127.0.0.1", "imap_port": 9, "imap_security": "none",
        "smtp_host": "127.0.0.1", "smtp_port": 9, "smtp_security": "none", "username": "ben@example.com", "password": "x" });
    let id = kumru_core::accounts::insert_account(&app, &app.db(), c.as_object().unwrap(), false).unwrap();
    app.backend(id); // durum hesap görünümünde bu haritadan okunur
    let (srv, cookie) = start(&app, "map").await;
    assert_eq!(req(&srv, "GET", "/api/accounts", &cookie, "").await.0, 200);
    let a = app.clone();
    let _ = std::thread::spawn(move || {
        let _g = a.backends.lock();
        panic!("kilit tutulurken panik");
    })
    .join();
    assert!(app.backends.is_poisoned());
    for _ in 0..2 {
        assert_eq!(req(&srv, "GET", "/api/accounts", &cookie, "").await.0, 200, "zehirlenmiş kilit kalıcı 500 vermemeli");
    }
}

#[tokio::test]
async fn panikte_yarim_kalan_veritabani_islemi_geri_alinir() {
    let dir = std::env::temp_dir().join(format!("kumru-poison-db-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let app = App::create(AppOptions { data_dir: Some(dir.clone()), quiet: true, no_backends: true, ..Default::default() }).unwrap();
    let (srv, cookie) = start(&app, "db").await;
    let a = app.clone();
    let _ = std::thread::spawn(move || {
        let db = a.db();
        db.execute_batch("BEGIN; UPDATE settings SET value = value").unwrap();
        panic!("işlem ortasında panik");
    })
    .join();
    let (st, _) = req(&srv, "PATCH", "/api/settings", &cookie, r#"{"sync_limit": 123}"#).await;
    assert_eq!(st, 200);
    // Yazım diske işlenmiş olmalı (yarım işlemin içinde kalıp kaybolmamalı): ayrı bağlantıyla okunur.
    let other = rusqlite::Connection::open(dir.join("kumru.db")).unwrap();
    let v: String = other.query_row("SELECT value FROM settings WHERE key = 'sync_limit'", [], |r| r.get(0)).unwrap_or_default();
    assert_eq!(v, "123");
}
