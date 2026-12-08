// Sunucu güvenlik sınamaları: Host/Origin reddi, oturum (açılış anahtarı, imzalı çerez, çıkışta iptal), giriş deneme sınırı,
// statik sunumda yol geçişi, görsel vekili imzası, kayıtlı sırrın başka adrese gitmemesi, kişi önerisinde spam göndericileri.
use kumru_core::app::{App, AppOptions};
use kumru_core::server::{serve, Server, ServerOptions, APP_CSP};
use kumru_core::util::J;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

struct Out {
    status: u16,
    head: String,
    raw_head: String,
    body: Vec<u8>,
}
impl Out {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
    fn json(&self) -> J {
        serde_json::from_slice(&self.body).unwrap_or(J::Null)
    }
    fn code(&self) -> String {
        self.json()["error"]["code"].as_str().unwrap_or("").to_string()
    }
    fn cookie(&self) -> String {
        self.raw_head.lines().find_map(|l| l.strip_prefix("set-cookie: ")).and_then(|c| c.split(';').next()).unwrap_or("").to_string()
    }
}

/// Ham HTTP/1.1 isteği (istemci kitaplığı bağımlılığı yok). path olduğu gibi gönderilir: tarayıcı gibi normalleştirilmez.
async fn http(srv: &Server, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Out {
    let mut s = tokio::net::TcpStream::connect(srv.addr).await.expect("bağlan");
    let mut req = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n", body.len());
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        req.push_str(&format!("Host: {}\r\n", srv.addr));
    }
    for (k, v) in headers {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    s.write_all(format!("{req}\r\n{body}").as_bytes()).await.expect("yaz");
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.expect("oku");
    let cut = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("başlık sonu");
    let raw_head = String::from_utf8_lossy(&raw[..cut]).into_owned();
    let head = raw_head.to_lowercase();
    let status = head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("durum");
    Out { status, head, raw_head, body: raw[cut + 4..].to_vec() }
}

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("kumru-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("web/js")).expect("geçici klasör");
    std::fs::write(d.join("web/index.html"), "<!doctype html>ARAYUZ").expect("yaz");
    std::fs::write(d.join("web/js/a.js"), "export const a = 1;").expect("yaz");
    std::fs::write(d.join("gizli.txt"), "COK-GIZLI").expect("yaz");
    d
}
async fn start(dir: &Path) -> (Arc<App>, Server) {
    let app = App::create(AppOptions { demo: true, quiet: true, ..Default::default() }).expect("uygulama");
    let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir.join("web"), ..Default::default() }).await.expect("sunucu");
    (app, srv)
}
fn origin(srv: &Server) -> String {
    srv.origin()
}
async fn login(srv: &Server) -> String {
    let r = http(srv, "POST", "/api/login", &[("Origin", &origin(srv)), ("Content-Type", "application/json")], &format!("{{\"key\":\"{}\"}}", srv.launch_key)).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.cookie()
}

#[tokio::test]
async fn host_ve_origin_reddi() {
    let dir = tmp("origin");
    let (_app, srv) = start(&dir).await;
    let o = origin(&srv);
    // DNS rebinding: bilinmeyen Host adı (statik dosyada bile) reddedilir.
    for host in ["kotu.example.net", "kotu.example.net:7878", "127.0.0.1.kotu.example.net", ""] {
        let r = http(&srv, "GET", "/", &[("Host", host)], "").await;
        assert_eq!((r.status, r.code().as_str()), (403, "bad_host"), "Host: {host}");
    }
    assert_eq!(http(&srv, "GET", "/api/session", &[("Host", "localhost:1")], "").await.status, 200);
    // CSRF: değiştiren istekte Origin şart ve Host ile aynı olmalı; Sec-Fetch-Site başka kaynak diyorsa GET de reddedilir.
    for h in [vec![], vec![("Origin", "http://kotu.example.net")], vec![("Origin", "null")], vec![("Origin", o.as_str()), ("Sec-Fetch-Site", "cross-site")], vec![("Origin", "http://127.0.0.1:1")]] {
        let r = http(&srv, "POST", "/api/login", &h, "{}").await;
        assert_eq!((r.status, r.code().as_str()), (403, "bad_origin"), "{h:?}");
    }
    assert_eq!(http(&srv, "GET", "/api/session", &[("Sec-Fetch-Site", "cross-site")], "").await.code(), "bad_origin");
    assert_eq!(http(&srv, "GET", "/api/session", &[("Origin", "http://kotu.example.net")], "").await.code(), "bad_origin");
    assert_eq!(http(&srv, "GET", "/api/session", &[("Sec-Fetch-Site", "same-origin"), ("Origin", &o)], "").await.status, 200);
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn oturum_acilis_anahtari_cerez_ve_cikis() {
    let dir = tmp("oturum");
    let (_app, srv) = start(&dir).await;
    let o = origin(&srv);
    let post = [("Origin", o.as_str()), ("Content-Type", "application/json")];
    assert_eq!(http(&srv, "GET", "/api/settings", &[], "").await.code(), "unauthorized");
    assert_eq!(http(&srv, "POST", "/api/login", &post, "{\"key\":\"yanlis\"}").await.code(), "bad_credentials");
    assert_eq!(http(&srv, "POST", "/api/login", &post, "[1]").await.code(), "bad_json");
    let cookie = login(&srv).await;
    assert!(cookie.starts_with("kumru_session="));
    // Açılış anahtarı tek kullanımlıktır.
    assert_eq!(http(&srv, "POST", "/api/login", &post, &format!("{{\"key\":\"{}\"}}", srv.launch_key)).await.code(), "bad_credentials");
    let s = http(&srv, "GET", "/api/session", &[("Cookie", &cookie)], "").await.json();
    assert_eq!((s["authenticated"].as_bool(), s["demo"].as_bool()), (Some(true), Some(true)));
    assert_eq!(http(&srv, "GET", "/api/settings", &[("Cookie", &cookie)], "").await.status, 200);
    // Oynanmış çerez: süre uzatılırsa ya da imza değişirse geçersiz.
    let (exp, sig) = cookie.trim_start_matches("kumru_session=").split_once('.').expect("çerez biçimi <exp>.<imza>");
    for bad in [format!("kumru_session={}9.{sig}", exp), format!("kumru_session={exp}.{}", sig.to_uppercase()), format!("kumru_session={exp}."), "kumru_session=1.x".to_string()] {
        assert_eq!(http(&srv, "GET", "/api/settings", &[("Cookie", &bad)], "").await.code(), "unauthorized", "{bad}");
    }
    // 404 / 405 / hata biçimi.
    assert_eq!(http(&srv, "GET", "/api/yok", &[("Cookie", &cookie)], "").await.code(), "not_found");
    assert_eq!(http(&srv, "DELETE", "/api/settings", &[("Cookie", &cookie), ("Origin", &o)], "").await.code(), "method_not_allowed");
    // AI uçları sahte sağlayıcıyla yanıt verir (düz metin).
    let sum = http(&srv, "POST", "/api/ai/summary", &[("Cookie", &cookie), ("Origin", &o)], "{\"thread_id\":49}").await;
    assert!(sum.json()["points"].as_array().is_some_and(|p| !p.is_empty()), "{}", sum.text());
    // Çıkış var olan çerezi geçersiz kılar (oturum dönemi artar): çalınmış çerez çıkıştan sonra işe yaramaz.
    assert_eq!(http(&srv, "POST", "/api/logout", &[("Origin", &o), ("Cookie", &cookie)], "").await.status, 200);
    assert_eq!(http(&srv, "GET", "/api/settings", &[("Cookie", &cookie)], "").await.code(), "unauthorized", "çıkıştan sonra eski çerez geçerli kalmamalı");
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn giris_deneme_siniri_eszamanli_isteklerde_asilmaz() {
    let dir = tmp("sinir");
    let (app, srv) = start(&dir).await;
    kumru_core::settings::set_password_hash(&app.db(), &kumru_core::secret::hash_password("dogru-parola-123"), true).expect("parola");
    let srv = Arc::new(srv);
    let mut tasks = Vec::new();
    for _ in 0..20 {
        let srv = srv.clone();
        tasks.push(tokio::spawn(async move {
            let o = srv.origin();
            http(&srv, "POST", "/api/login", &[("Origin", &o), ("Content-Type", "application/json")], "{\"password\":\"yanlis-parola\"}").await.status
        }));
    }
    let mut checked = 0;
    for t in tasks {
        match t.await.expect("görev") {
            401 => checked += 1,
            429 => {}
            other => panic!("beklenmeyen durum {other}"),
        }
    }
    assert!(checked <= 5, "parolası sınanan deneme sayısı sınırı (5) aştı: {checked}");
    // Kilit sürerken doğru parola da reddedilir.
    let o = srv.origin();
    assert_eq!(http(&srv, "POST", "/api/login", &[("Origin", &o), ("Content-Type", "application/json")], "{\"password\":\"dogru-parola-123\"}").await.status, 429);
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn statik_sunum_yol_gecisi_ve_basliklar() {
    let dir = tmp("statik");
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.join("gizli.txt"), dir.join("web/bag.txt")).expect("sembolik bağ");
        std::os::unix::fs::symlink(&dir, dir.join("web/ust")).expect("sembolik bağ");
    }
    let (_app, srv) = start(&dir).await;
    let ok = http(&srv, "GET", "/", &[], "").await;
    assert_eq!((ok.status, ok.text().as_str()), (200, "<!doctype html>ARAYUZ"));
    for (k, v) in [("content-security-policy", APP_CSP), ("x-frame-options", "deny"), ("x-content-type-options", "nosniff"), ("referrer-policy", "no-referrer"), ("cache-control", "no-cache")] {
        assert!(ok.head.contains(&format!("{k}: {}", v.to_lowercase())), "başlık eksik: {k}");
    }
    assert!(http(&srv, "GET", "/js/a.js", &[], "").await.head.contains("content-type: text/javascript"));
    assert_eq!(http(&srv, "POST", "/", &[], "").await.code(), "method_not_allowed");
    // Kod çözme tam bir kez yapılır; hiçbir biçim web klasörünün dışındaki dosyayı okutmaz.
    let abs = dir.join("gizli.txt").to_string_lossy().into_owned();
    let tries = ["/../gizli.txt", "/js/../../gizli.txt", "/%2e%2e/gizli.txt", "/%2E%2E%2Fgizli.txt", "/js/..%2f..%2fgizli.txt", "/..%5cgizli.txt", "/js%5c..%5c..%5cgizli.txt",
        "/%252e%252e/gizli.txt", "/%252e%252e%252fgizli.txt", "/..%00/gizli.txt", "/./../gizli.txt", "/.%2e/gizli.txt", "/C:/gizli.txt", "/C:%5cgizli.txt", "/js/a.js:gizli.txt",
        "/bag.txt", "/ust/gizli.txt", "/ust/web/../gizli.txt", "//gizli.txt"];
    for t in tries.iter().map(|s| s.to_string()).chain([format!("/{abs}"), format!("//{abs}"), format!("/%2f{}", abs.trim_start_matches('/'))]) {
        let r = http(&srv, "GET", &t, &[], "").await;
        assert!(!r.text().contains("COK-GIZLI"), "yol geçişi: {t} dışarıdaki dosyayı verdi");
        assert_eq!(r.status, 404, "yol: {t}");
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn gorsel_vekili_imza_ister() {
    let dir = tmp("vekil");
    let (app, srv) = start(&dir).await;
    let good = kumru_core::store::proxy_url(&app, "", "https://img.example.com/a.png");
    let r = http(&srv, "GET", &good, &[], "").await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert!(r.head.contains("content-type: image/png") && r.head.contains("content-security-policy: default-src 'none'; sandbox"));
    // İmza başka adrese taşınamaz (iç ağ adresi dahil); imzasız istek reddedilir.
    let sig = good.split("&s=").nth(1).expect("imza");
    for bad in [format!("/img?u=http%3A%2F%2F169.254.169.254%2Flatest&s={sig}"), "/img?u=https%3A%2F%2Fimg.example.com%2Fa.png".to_string(), "/img?u=https%3A%2F%2Fimg.example.com%2Fa.png&s=AAAA".to_string(), "/img".to_string()] {
        assert_eq!(http(&srv, "GET", &bad, &[], "").await.code(), "bad_signature", "{bad}");
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn kayitli_sir_baska_adrese_gitmez_ve_yanitta_donmez() {
    let dir = tmp("sir");
    let (_app, srv) = start(&dir).await;
    let (o, cookie) = (origin(&srv), login(&srv).await);
    let h = [("Origin", o.as_str()), ("Cookie", cookie.as_str()), ("Content-Type", "application/json")];
    let r = http(&srv, "PATCH", "/api/settings", &h, "{\"ai_provider\":\"openai\",\"ai_base_url\":\"https://ai.example.com/v1\",\"ai_api_key\":\"uydurma-sir-123\"}").await;
    assert_eq!(r.json()["ai_has_key"].as_bool(), Some(true), "{}", r.text());
    assert!(!r.text().contains("uydurma-sir-123"), "sır yanıtta dönmemeli");
    assert!(!http(&srv, "GET", "/api/settings", &h[1..2], "").await.text().contains("uydurma-sir-123"));
    // Adres değişirse kayıtlı anahtar silinir: eski anahtar yeni (saldırganın) adresine gönderilemez.
    let r = http(&srv, "PATCH", "/api/settings", &h, "{\"ai_base_url\":\"https://kotu.example.net/v1\"}").await;
    assert_eq!(r.json()["ai_has_key"].as_bool(), Some(false), "{}", r.text());
    // Hesapta sunucu değişirken şifre yeniden istenir; hesap yanıtında şifre alanı yoktur.
    let r = http(&srv, "PATCH", "/api/accounts/1", &h, "{\"imap\":{\"host\":\"imap.kotu.example.net\",\"port\":993,\"security\":\"tls\"}}").await;
    assert_eq!((r.status, r.code().as_str()), (400, "password_required"));
    let acc = http(&srv, "GET", "/api/accounts", &h[1..2], "").await.text();
    assert!(!acc.contains("secret") && !acc.contains("password\":"), "{acc}");
    // Bilinmeyen ayar ve yanlış tür reddedilir.
    assert_eq!(http(&srv, "PATCH", "/api/settings", &h, "{\"password_hash\":\"x\"}").await.status, 400);
    assert_eq!(http(&srv, "PATCH", "/api/settings", &h, "{\"undo_send_seconds\":\"10\"}").await.status, 400);
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn kisi_onerisinde_spam_gondericileri_yok() {
    let app = App::create(AppOptions { demo: true, quiet: true, ..Default::default() }).expect("uygulama");
    let db = app.db();
    let spam: Vec<String> = kumru_core::db::rows(&db, "SELECT DISTINCT m.from_email e FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role IN ('spam','trash')
        AND m.from_email NOT IN (SELECT m2.from_email FROM messages m2 JOIN folders f2 ON f2.id = m2.folder_id WHERE COALESCE(f2.role,'') NOT IN ('spam','trash'))", []).expect("sorgu")
        .iter().map(|r| r["e"].as_str().unwrap_or("").to_string()).collect();
    assert!(!spam.is_empty(), "demo kutusunda yalnız spam/çöpte görünen gönderici olmalı");
    for e in &spam {
        let got = kumru_core::store::suggest_contacts(&db, Some(e.split('@').next().unwrap_or("")), None).expect("öneri");
        assert!(!got.to_string().contains(e.as_str()), "spam göndericisi önerildi: {e}");
    }
    assert!(kumru_core::store::suggest_contacts(&db, Some("elif"), None).expect("öneri").to_string().contains("elif@example.net"));
}
