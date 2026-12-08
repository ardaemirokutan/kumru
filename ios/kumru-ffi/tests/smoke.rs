// C arayüzü üzerinden uçtan uca, gerçek motor (kumru-core) demo kipinde: başlat, anahtarla giriş, çerez, demo postası,
// FTS5 araması, yeni anahtar, durdur, aynı portla yeniden başlat.
use std::ffi::{CStr, CString};
use std::io::{Read, Write};
use std::net::TcpStream;

use kumru_ffi::{kumru_launch_key, kumru_start, kumru_stop, kumru_string_free};

fn http(port: i32, request: String) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port as u16)).expect("bağlanılamadı");
    s.write_all(request.as_bytes()).unwrap();
    let mut out = Vec::new();
    s.read_to_end(&mut out).unwrap();
    String::from_utf8_lossy(&out).into_owned()
}

fn get(port: i32, path: &str, cookie: &str) -> String {
    http(port, format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nCookie: {cookie}\r\nConnection: close\r\n\r\n"))
}

/// Anahtarla giriş yapar; başarılıysa oturum çerezini döner.
fn login(port: i32, key: &str) -> Option<String> {
    let body = format!(r#"{{"key":"{key}"}}"#);
    let r = http(port, format!("POST /api/login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()));
    if !r.starts_with("HTTP/1.1 200") {
        return None;
    }
    let line = r.lines().find(|l| l.to_ascii_lowercase().starts_with("set-cookie:")).expect("çerez yok");
    assert!(line.contains("HttpOnly") && line.contains("SameSite=Strict"), "{line}");
    Some(line.split_once(':').unwrap().1.trim().split(';').next().unwrap().to_owned())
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
    std::env::set_var("KUMRU_DEMO", "1");
    let data = std::env::temp_dir().join(format!("kumru-ffi-smoke-{}", std::process::id()));
    let web = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../web");
    let c = |p: &std::path::Path| CString::new(p.to_str().unwrap()).unwrap();
    let (cdata, cweb) = (c(&data), c(&web));

    assert_eq!(unsafe { kumru_start(std::ptr::null(), cweb.as_ptr()) }, -1);
    assert_eq!(unsafe { kumru_start(cdata.as_ptr(), cdata.as_ptr()) }, -2, "index.html yoksa başlamaz");
    assert!(kumru_launch_key().is_null(), "motor çalışmıyorken anahtar yok");

    // Başlat: açılıştaki FTS5 sınaması geçmezse kumru_start -2 döner.
    let port = unsafe { kumru_start(cdata.as_ptr(), cweb.as_ptr()) };
    assert!(port > 0);
    assert_eq!(unsafe { kumru_start(cdata.as_ptr(), cweb.as_ptr()) }, port, "ikinci çağrı aynı motoru döner");

    assert!(get(port, "/", "").contains("<title>Kumru</title>"));
    assert!(get(port, "/api/session", "").contains(r#""authenticated":false"#));
    assert!(get(port, "/api/folders", "").starts_with("HTTP/1.1 401"));

    // Anahtarla giriş: çerez gelir, anahtar ikinci kez çalışmaz.
    let key = launch_key();
    let cookie = login(port, &key).expect("anahtarla giriş");
    assert!(login(port, &key).is_none(), "anahtar tek kullanımlık");
    let session = get(port, "/api/session", &cookie);
    assert!(session.contains(r#""authenticated":true"#) && session.contains(r#""demo":true"#), "{session}");

    // Demo kutusu ve FTS5 araması.
    assert!(get(port, "/api/threads?box=inbox&tab=important&limit=50", &cookie).contains("Kapadokya gezisi"));
    let found = get(port, "/api/threads?box=all&q=kapadokya&limit=50", &cookie);
    assert!(found.starts_with("HTTP/1.1 200") && found.contains("Kapadokya gezisi"), "{found}");

    // Yeni anahtar: sunucu aynı portta yeniden açılır, eski çerez geçerli kalır.
    let key2 = launch_key();
    assert_ne!(key, key2);
    assert!(get(port, "/api/session", &cookie).contains(r#""authenticated":true"#));
    assert!(login(port, &key2).is_some(), "ikinci anahtarla giriş");

    // Durdur: port kapanır. Yeniden başlat: aynı port; demo kutusu bellekte olduğundan eski oturum geçersiz.
    kumru_stop();
    kumru_stop();
    assert!(TcpStream::connect(("127.0.0.1", port as u16)).is_err());
    assert_eq!(unsafe { kumru_start(cdata.as_ptr(), cweb.as_ptr()) }, port, "port veri klasöründen geri okunur");
    assert!(get(port, "/api/session", &cookie).contains(r#""authenticated":false"#));
    assert!(login(port, &launch_key()).is_some());
    kumru_stop();
    std::fs::remove_dir_all(&data).unwrap();
}
