//! Dışa giden korumalı istekler: SSRF süzgeci + yönlendirme denetimi (Node security.test.js "SSRF"), görsel vekili (yalnız görsel,
//! SVG/HTML reddi) ve tek tık abonelikten çıkma (RFC 8058). Dış ağa çıkılmaz: hedefler 127.0.0.1'deki test sunucusu ya da taklittir.
use kumru_core::app::{App, AppOptions};
use kumru_core::db::exec;
use kumru_core::http::{safe_request, Fetch, NetError, Request, Response};
use kumru_core::netguard::is_public_address;
use kumru_core::server::{serve, ServerOptions};
use kumru_core::util::*;
use serde_json::json;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Yola göre yanıt veren küçük HTTP sunucusu (127.0.0.1, rastgele port).
async fn test_server() -> String {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut buf = vec![0; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let path = String::from_utf8_lossy(&buf[..n]).split(' ').nth(1).unwrap_or("").to_string();
                let (head, body): (&str, Vec<u8>) = match path.as_str() {
                    "/redir" => ("302 Found\r\nLocation: http://169.254.169.254/latest/meta-data/", vec![]),
                    "/self" => ("302 Found\r\nLocation: /x", vec![]),
                    "/big" => ("200 OK\r\nContent-Type: image/png", vec![0; 5000]),
                    _ => ("200 OK\r\nContent-Type: text/plain", b"ok".to_vec()),
                };
                let _ = s.write_all(format!("HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes()).await;
                let _ = s.write_all(&body).await;
            });
        }
    });
    base
}
fn allow_test(ip: &str) -> bool {
    ip == "127.0.0.1" || is_public_address(ip)
}

#[tokio::test]
async fn ssrf_yerel_hedef_ve_yonlendirme_reddi_boyut_siniri() {
    let base = test_server().await;
    let app = App::create(AppOptions { quiet: true, no_backends: true, ..Default::default() }).unwrap();
    let get = |u: String, allow: Option<fn(&str) -> bool>, max: usize| {
        let app = app.clone();
        async move {
            let mut r = Request::new("GET", u);
            r.allow = allow;
            r.max_bytes = max;
            safe_request(&app, r, Some(3)).await
        }
    };
    for u in [format!("{base}/x"), "http://localhost:1/x".into(), "http://[::1]:1/x".into(), "file:///etc/passwd".into(), "http://kullanici:sifre@93.184.216.34/".into()] {
        assert_eq!(get(u.clone(), None, 1 << 20).await.unwrap_err().code, "blocked_address", "{u}");
    }
    // Test sunucusuna izin verilse bile yönlendirme hedefi yeniden denetlenir.
    let ok = get(format!("{base}/x"), Some(allow_test), 1 << 20).await.unwrap();
    assert_eq!((ok.status, ok.body.as_slice()), (200, b"ok".as_slice()));
    assert_eq!(get(format!("{base}/redir"), Some(allow_test), 1 << 20).await.unwrap_err().code, "blocked_address");
    assert_eq!(get(format!("{base}/self"), Some(allow_test), 1 << 20).await.unwrap().body, b"ok", "göreli yönlendirme izlenir");
    assert_eq!(get(format!("{base}/big"), Some(allow_test), 1000).await.unwrap_err().code, "too_large");
}

type Replies = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;
/// Taklit: istenen adres -> (durum, içerik türü, gövde); "icag" geçen adres engelli sayılır.
fn image_fetch(seen: Replies) -> Fetch {
    Arc::new(move |r: Request| {
        seen.lock().unwrap().push((r.url.clone(), r.headers.iter().find(|(k, _)| *k == "accept").map(|(_, v)| v.clone()).unwrap_or_default(), r.body.clone()));
        let out = if r.url.contains("icag") {
            Err(NetError { code: "blocked_address", message: "x".into() })
        } else {
            let (status, t, body): (u16, &str, &[u8]) = match r.url.rsplit('/').next().unwrap_or("") {
                "a.png" => (200, "image/png", b"PNGDATA"),
                "x.svg" => (200, "image/svg+xml", b"<svg onload=\"alert(1)\"/>"),
                "page" => (200, "text/html", b"<script>1</script>"),
                "u" => (200, "text/plain", b""),
                _ => (404, "", b""),
            };
            Ok(Response { status, headers: vec![("content-type".into(), t.into())], body: body.to_vec() })
        };
        Box::pin(async move { out })
    })
}
async fn get(addr: std::net::SocketAddr, path: &str) -> (u16, String, Vec<u8>) {
    let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
    s.write_all(format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.unwrap();
    let cut = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..cut]).to_lowercase();
    (head.split(' ').nth(1).unwrap().parse().unwrap(), head, raw[cut + 4..].to_vec())
}

#[tokio::test]
async fn gorsel_vekili_yalniz_gorsel() {
    let seen: Replies = Default::default();
    let app = App::create(AppOptions { quiet: true, no_backends: true, fetch: Some(image_fetch(seen.clone())), ..Default::default() }).unwrap();
    let dir = std::env::temp_dir().join(format!("kumru-net-web-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), "x").unwrap();
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir, ..Default::default() }).await.unwrap();
    let img = |u: &str| {
        let p = kumru_core::store::proxy_url(&app, "", u);
        async move { get(srv.addr, &p).await } // çerez yok: imza yeterli
    };
    let (st, head, body) = img("https://img.example.com/a.png").await;
    assert_eq!((st, body.as_slice()), (200, b"PNGDATA".as_slice()));
    assert!(head.contains("content-type: image/png") && head.contains("x-content-type-options: nosniff") && head.contains("content-security-policy: default-src 'none'; sandbox"));
    assert_eq!(seen.lock().unwrap()[0].1, "image/*");
    assert_eq!(img("https://img.example.com/x.svg").await.0, 415);
    assert_eq!(img("https://img.example.com/page").await.0, 415);
    assert_eq!(img("https://img.example.com/404").await.0, 502);
    let (st, _, body) = img("http://icag.example.com/").await;
    assert_eq!((st, serde_json::from_slice::<J>(&body).unwrap()["error"]["code"].clone()), (403, json!("blocked_address")));
    let n = seen.lock().unwrap().len();
    assert_eq!(get(srv.addr, &format!("/img?u={}&s=AAAA", enc_uri("https://img.example.com/a.png"))).await.0, 403);
    let swapped = kumru_core::store::proxy_url(&app, "", "https://img.example.com/a.png").replace("a.png", "b.png");
    assert_eq!(get(srv.addr, &swapped).await.0, 403, "imza başka adrese taşınamaz");
    assert_eq!(seen.lock().unwrap().len(), n, "imzasız istek dışarı çıkmaz");
}

fn with_list(app: &App, header: &str, post: bool) -> i64 {
    let db = app.db();
    kumru_core::demo::seed(app, &db, now_ms()).unwrap();
    let id = kumru_core::db::int(&db, "SELECT MIN(id) FROM messages", []).unwrap();
    exec(&db, "UPDATE messages SET list_unsubscribe = ?, list_unsubscribe_post = ? WHERE id = ?", rusqlite::params![header, post, id]).unwrap();
    id
}

#[tokio::test]
async fn tek_tik_abonelikten_cikma() {
    let seen: Replies = Default::default();
    let app = App::create(AppOptions { quiet: true, no_backends: true, fetch: Some(image_fetch(seen.clone())), ..Default::default() }).unwrap();
    let id = with_list(&app, "<https://liste.example.com/u>, <mailto:cik@liste.example.com>", true);
    let out = kumru_core::mail::unsubscribe(&app, json!({ "message_id": id, "method": "one_click" }).as_object().unwrap()).await.unwrap();
    assert_eq!(out, json!({ "ok": true, "method": "one_click", "status": 200 }));
    let s = seen.lock().unwrap().clone();
    assert_eq!(s.len(), 1);
    assert_eq!((s[0].0.as_str(), s[0].2.as_slice()), ("https://liste.example.com/u", b"List-Unsubscribe=One-Click".as_slice()));

    // Post başlığı yoksa tek tık yok, istek de yok.
    let app2 = App::create(AppOptions { quiet: true, no_backends: true, fetch: Some(image_fetch(seen.clone())), ..Default::default() }).unwrap();
    let id2 = with_list(&app2, "<https://liste.example.com/u>", false);
    assert_eq!(kumru_core::mail::unsubscribe(&app2, json!({ "message_id": id2, "method": "one_click" }).as_object().unwrap()).await.unwrap_err().code, "no_one_click");
    assert_eq!(seen.lock().unwrap().len(), 1);

    // Gerçek istemci (taklit yok): yerel adrese tek tık isteği atılmaz.
    let app3 = App::create(AppOptions { quiet: true, no_backends: true, ..Default::default() }).unwrap();
    let id3 = with_list(&app3, "<https://127.0.0.1:1/u>", true);
    let e = kumru_core::mail::unsubscribe(&app3, json!({ "message_id": id3, "method": "one_click" }).as_object().unwrap()).await.unwrap_err();
    assert_eq!((e.status, e.code.as_str()), (502, "blocked_address"));
}

#[tokio::test]
async fn isleyicide_panik_500_doner_surec_ayakta_kalir() {
    // Dış istek taklidi paniklerse (işleyici içinde beklenmeyen hata) yanıt 500 olur ve sunucu sonraki isteklere yanıt verir.
    let f: Fetch = Arc::new(|_| panic!("taklit panik"));
    let app = App::create(AppOptions { quiet: true, no_backends: true, fetch: Some(f), ..Default::default() }).unwrap();
    let dir = std::env::temp_dir().join(format!("kumru-panic-web-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), "x").unwrap();
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir, ..Default::default() }).await.unwrap();
    let p = kumru_core::store::proxy_url(&app, "", "https://img.example.com/a.png");
    let (st, _, body) = get(srv.addr, &p).await;
    assert_eq!((st, serde_json::from_slice::<J>(&body).unwrap()["error"]["code"].clone()), (500, json!("internal")));
    assert_eq!(get(srv.addr, "/").await.0, 200, "süreç ayakta");
    assert_eq!(get(srv.addr, &p).await.0, 500);
}
