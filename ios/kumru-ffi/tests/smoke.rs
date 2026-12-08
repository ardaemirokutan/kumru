// C arayüzü üzerinden uçtan uca: başlat, anahtarla giriş, çerez, sabit uçlar, klasör dışına çıkış, durdur, aynı portla yeniden başlat.
use std::ffi::{CStr, CString};
use std::io::{Read, Write};
use std::net::TcpStream;

use kumru_ffi::{kumru_launch_key, kumru_start, kumru_stop, kumru_string_free};

fn http(port: i32, request: String) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port as u16)).expect("bağlanılamadı");
    s.write_all(request.as_bytes()).unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).unwrap();
    out
}

fn get(port: i32, path: &str, cookie: &str) -> String {
    http(port, format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nCookie: {cookie}\r\n\r\n"))
}

fn login(port: i32, key: &str) -> String {
    let body = format!(r#"{{"key":"{key}"}}"#);
    http(port, format!("POST /api/login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()))
}

fn launch_key() -> String {
    let p = kumru_launch_key();
    assert!(!p.is_null());
    let key = unsafe { CStr::from_ptr(p) }.to_str().unwrap().to_owned();
    unsafe { kumru_string_free(p) };
    key
}

#[test]
fn engine_lifecycle() {
    let dir = std::env::temp_dir().join(format!("kumru-ffi-smoke-{}", std::process::id()));
    let (data, web) = (dir.join("data"), dir.join("web"));
    std::fs::create_dir_all(&web).unwrap();
    std::fs::write(web.join("index.html"), "<!doctype html><title>Kumru</title>").unwrap();
    std::fs::write(dir.join("secret.txt"), "gizli").unwrap();
    let c = |p: &std::path::Path| CString::new(p.to_str().unwrap()).unwrap();
    let (cdata, cweb) = (c(&data), c(&web));

    assert_eq!(unsafe { kumru_start(std::ptr::null(), cweb.as_ptr()) }, -1);
    assert_eq!(unsafe { kumru_start(cdata.as_ptr(), cdata.as_ptr()) }, -2, "index.html yoksa başlamaz");
    assert!(kumru_launch_key().is_null(), "motor çalışmıyorken anahtar yok");

    let port = unsafe { kumru_start(cdata.as_ptr(), cweb.as_ptr()) };
    assert!(port > 0);
    assert_eq!(unsafe { kumru_start(cdata.as_ptr(), cweb.as_ptr()) }, port, "ikinci çağrı aynı motoru döner");

    // Statik dosyalar ve klasör dışına çıkış.
    assert!(get(port, "/", "").contains("<title>Kumru</title>"));
    assert!(get(port, "/?a=1", "").contains("<title>Kumru</title>"));
    for path in ["/../secret.txt", "/..%2fsecret.txt", "/%2e%2e/secret.txt", "//../secret.txt"] {
        let r = get(port, path, "");
        assert!(r.starts_with("HTTP/1.1 404") && !r.contains("gizli"), "{path}: {r}");
    }

    // Host ve Origin denetimi.
    assert!(http(port, "GET / HTTP/1.1\r\nHost: evil.example.com\r\n\r\n".into()).starts_with("HTTP/1.1 403"));
    assert!(http(port, format!("POST /api/login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://evil.example.com\r\nContent-Length: 0\r\n\r\n")).starts_with("HTTP/1.1 403"));

    // Oturumsuz: session açık, diğer uçlar 401.
    assert!(get(port, "/api/session", "").contains(r#""authenticated":false"#));
    assert!(get(port, "/api/folders", "").starts_with("HTTP/1.1 401"));
    assert!(login(port, "yanlis").starts_with("HTTP/1.1 401"));

    // Anahtarla giriş: çerez gelir, anahtar ikinci kez çalışmaz.
    let key = launch_key();
    let r = login(port, &key);
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    let cookie = r.lines().find_map(|l| l.strip_prefix("Set-Cookie: ")).unwrap().split(';').next().unwrap().to_owned();
    assert!(r.contains("HttpOnly") && r.contains("SameSite=Strict"));
    assert!(login(port, &key).starts_with("HTTP/1.1 401"), "anahtar tek kullanımlık");

    assert!(get(port, "/api/session", &cookie).contains(r#""authenticated":true"#));
    for path in ["/api/settings", "/api/ai/status", "/api/folders", "/api/accounts", "/api/searches", "/api/templates", "/api/threads?box=starred"] {
        assert!(get(port, path, &cookie).starts_with("HTTP/1.1 200"), "{path}");
    }
    let threads = get(port, "/api/threads?box=inbox&tab=important&limit=50", &cookie);
    assert!(threads.contains("1. başlatma") && threads.contains(&format!("127.0.0.1:{port}")), "{threads}");
    assert!(get(port, "/api/threads/3", &cookie).starts_with("HTTP/1.1 404"));

    // SSE: hello olayı hemen gelir.
    let mut s = TcpStream::connect(("127.0.0.1", port as u16)).unwrap();
    write!(s, "GET /api/events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nCookie: {cookie}\r\n\r\n").unwrap();
    let mut buf = [0u8; 512];
    let n = s.read(&mut buf).unwrap();
    assert!(String::from_utf8_lossy(&buf[..n]).contains("event: hello"));

    // Durdur: port kapanır. Yeniden başlat: aynı port, eski oturum geçersiz, sayaç artar.
    kumru_stop();
    kumru_stop();
    assert!(TcpStream::connect(("127.0.0.1", port as u16)).is_err());
    assert_eq!(unsafe { kumru_start(cdata.as_ptr(), cweb.as_ptr()) }, port, "port veri klasöründen geri okunur");
    assert!(get(port, "/api/session", &cookie).contains(r#""authenticated":false"#));
    assert!(login(port, &launch_key()).starts_with("HTTP/1.1 200"));
    kumru_stop();
    std::fs::remove_dir_all(&dir).unwrap();
}
