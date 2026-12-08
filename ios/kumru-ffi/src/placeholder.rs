//! YER TUTUCU motor: iOS hattını gerçek motor (kumru-core) bitmeden uçtan uca sınamak için.
//! 127.0.0.1'de `web/` dosyalarını sunar, docs/API.md'deki giriş akışını (açılış anahtarı -> oturum çerezi)
//! gerçekten uygular ve arayüzün açılışta istediği birkaç uca sabit JSON döner. Posta yok, disk yalnız port dosyası.
//! Gerçek motor aynı üç işlemi (`start`, `launch_key`, `stop`) sağlayıp bu modülün yerine geçer.
// shortcut: bağlantı başına bir iş parçacığı ve elle HTTP ayrıştırma; yalnız kendi WKWebView'umuz konuşur, gerçek motor gelince silinir.

use std::collections::{HashMap, HashSet};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const KEY_TTL: Duration = Duration::from_secs(300);
const MAX_BODY: usize = 64 * 1024;
// src/server.js'teki APP_CSP ile aynı.
const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

/// Bu süreçte motor kaçıncı kez başlatıldı: gelen kutusundaki ilk satırda görünür, yeniden başlatmayı kanıtlar.
static STARTS: AtomicU32 = AtomicU32::new(0);

struct Shared {
    web: PathBuf,
    port: u16,
    start_no: u32,
    stop: AtomicBool,
    keys: Mutex<HashMap<String, Instant>>,
    sessions: Mutex<HashSet<String>>,
}

pub struct Engine {
    shared: Arc<Shared>,
    accept: JoinHandle<()>,
}

impl Engine {
    pub fn start(data_dir: &Path, web_dir: &Path) -> io::Result<Engine> {
        std::fs::create_dir_all(data_dir)?;
        if !web_dir.join("index.html").is_file() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "web klasöründe index.html yok"));
        }
        // Aynı port = aynı köken: arayüzün yerel depolaması (tema, dil) açılışlar arasında korunur. Doluysa rastgele boş port.
        let port_file = data_dir.join("port");
        let last: Option<u16> = std::fs::read_to_string(&port_file).ok().and_then(|s| s.trim().parse().ok());
        let listener = match last.and_then(|p| TcpListener::bind((Ipv4Addr::LOCALHOST, p)).ok()) {
            Some(l) => l,
            None => TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?,
        };
        let port = listener.local_addr()?.port();
        std::fs::write(&port_file, port.to_string())?;

        let shared = Arc::new(Shared {
            web: web_dir.to_path_buf(),
            port,
            start_no: STARTS.fetch_add(1, Ordering::SeqCst) + 1,
            stop: AtomicBool::new(false),
            keys: Mutex::new(HashMap::new()),
            sessions: Mutex::new(HashSet::new()),
        });
        let s = shared.clone();
        let accept = thread::spawn(move || {
            for conn in listener.incoming() {
                if s.stop.load(Ordering::SeqCst) {
                    break;
                }
                // Kabul hatası (ör. iOS uygulama askıdayken soketi geri aldıysa): dinlemeyi bırak.
                // Kabuk öne gelince yanıt alamaz ve motoru yeniden başlatır.
                let Ok(stream) = conn else { break };
                let s = s.clone();
                thread::spawn(move || {
                    let _ = handle(&s, stream);
                });
            }
        });
        Ok(Engine { shared, accept })
    }

    pub fn port(&self) -> u16 {
        self.shared.port
    }

    /// Yeni, tek kullanımlık açılış anahtarı.
    pub fn launch_key(&self) -> io::Result<String> {
        let key = token()?;
        let mut keys = lock(&self.shared.keys);
        keys.retain(|_, born| born.elapsed() < KEY_TTL);
        keys.insert(key.clone(), Instant::now());
        Ok(key)
    }

    pub fn stop(self) {
        self.shared.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, self.shared.port)); // bekleyen accept'i uyandır
        let _ = self.accept.join(); // dinleyici burada kapanır, port boşalır
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn token() -> io::Result<String> {
    let mut b = [0u8; 24];
    getrandom::fill(&mut b).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

fn respond(out: &mut TcpStream, status: &str, ctype: &str, extra: &str, body: &[u8]) -> io::Result<()> {
    write!(
        out,
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n{extra}\r\n",
        body.len()
    )?;
    out.write_all(body)
}

fn json(out: &mut TcpStream, status: &str, extra: &str, body: &str) -> io::Result<()> {
    respond(out, status, "application/json; charset=utf-8", &format!("Cache-Control: no-store\r\n{extra}"), body.as_bytes())
}

fn fail(out: &mut TcpStream, status: &str, code: &str) -> io::Result<()> {
    json(out, status, "", &format!(r#"{{"error":{{"code":"{code}","message":"Yer tutucu motor: {code}"}}}}"#))
}

fn handle(s: &Shared, stream: TcpStream) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut out = stream.try_clone()?;
    // Başlıklar en çok 16 KB: sınırsız satırla bellek doldurulamasın.
    let mut head = BufReader::new(stream).take(16 * 1024);

    let mut line = String::new();
    head.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else { return fail(&mut out, "400 Bad Request", "bad_request") };
    let (method, target) = (method.to_owned(), target.to_owned());

    let (mut host, mut origin, mut cookie, mut length) = (String::new(), String::new(), String::new(), 0usize);
    loop {
        line.clear();
        if head.read_line(&mut line)? == 0 {
            return fail(&mut out, "400 Bad Request", "bad_request");
        }
        let l = line.trim_end();
        if l.is_empty() {
            break;
        }
        let Some((name, value)) = l.split_once(':') else { continue };
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "host" => host = value.to_owned(),
            "origin" => origin = value.to_owned(),
            "cookie" => cookie = value.to_owned(),
            "content-length" => length = value.parse().unwrap_or(usize::MAX),
            _ => {}
        }
    }
    if length > MAX_BODY {
        return fail(&mut out, "413 Payload Too Large", "too_large");
    }
    let mut body = vec![0u8; length];
    head.into_inner().read_exact(&mut body)?;

    // DNS rebinding koruması ve köken denetimi (docs/API.md "Origin / Host denetimi").
    let own = |h: &str| h == format!("127.0.0.1:{}", s.port) || h == format!("localhost:{}", s.port);
    if !own(&host) {
        return fail(&mut out, "403 Forbidden", "bad_host");
    }
    if method != "GET" && !origin.strip_prefix("http://").is_some_and(own) {
        return fail(&mut out, "403 Forbidden", "bad_origin");
    }

    let path = target.split(['?', '#']).next().unwrap_or("");
    let authed = cookie
        .split(';')
        .filter_map(|c| c.trim().strip_prefix("kumru_session="))
        .any(|t| lock(&s.sessions).contains(t));

    match (method.as_str(), path) {
        ("POST", "/api/login") => {
            // shortcut: gövde yalnız arayüzün gönderdiği {"key":"..."} biçiminde tanınır; JSON ayrıştırıcı yok.
            let key = std::str::from_utf8(&body).ok().and_then(|b| b.trim().strip_prefix(r#"{"key":""#)?.strip_suffix(r#""}"#));
            let valid = key.and_then(|k| lock(&s.keys).remove(k)).is_some_and(|born| born.elapsed() < KEY_TTL);
            if !valid {
                return fail(&mut out, "401 Unauthorized", "bad_credentials");
            }
            let session = token()?;
            lock(&s.sessions).insert(session.clone());
            json(&mut out, "200 OK", &format!("Set-Cookie: kumru_session={session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000\r\n"), r#"{"ok":true}"#)
        }
        ("GET", "/api/session") => json(&mut out, "200 OK", "", &format!(r#"{{"authenticated":{authed},"password_login":false,"demo":true,"version":"{}-yer-tutucu"}}"#, env!("CARGO_PKG_VERSION"))),
        (_, p) if p.starts_with("/api/") && !authed => fail(&mut out, "401 Unauthorized", "unauthorized"),
        ("GET", "/api/events") => events(s, &mut out),
        ("GET", "/api/settings") => json(&mut out, "200 OK", "", include_str!("../fixtures/settings.json")),
        ("GET", "/api/ai/status") => json(&mut out, "200 OK", "", include_str!("../fixtures/ai_status.json")),
        ("GET", "/api/folders") => json(&mut out, "200 OK", "", include_str!("../fixtures/folders.json")),
        ("GET", "/api/accounts") => json(&mut out, "200 OK", "", include_str!("../fixtures/accounts.json")),
        ("GET", "/api/searches") => json(&mut out, "200 OK", "", r#"{"searches":[]}"#),
        ("GET", "/api/templates") => json(&mut out, "200 OK", "", r#"{"templates":[]}"#),
        ("GET", "/api/threads") if target.contains("box=inbox") => {
            let body = include_str!("../fixtures/threads.json").replace("{{START}}", &s.start_no.to_string()).replace("{{PORT}}", &s.port.to_string());
            json(&mut out, "200 OK", "", &body)
        }
        ("GET", "/api/threads") => json(&mut out, "200 OK", "", r#"{"threads":[],"next_cursor":null}"#),
        (_, p) if p.starts_with("/api/") => fail(&mut out, "404 Not Found", "not_found"),
        ("GET", p) => serve_static(s, &mut out, p),
        _ => fail(&mut out, "405 Method Not Allowed", "method_not_allowed"),
    }
}

/// SSE: arayüz bağlantının açık kaldığını görsün diye yalnız `hello` ve canlılık satırı gönderir.
fn events(s: &Shared, out: &mut TcpStream) -> io::Result<()> {
    out.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\nevent: hello\ndata: {}\n\n")?;
    let mut seconds = 0u32;
    while !s.stop.load(Ordering::SeqCst) {
        thread::sleep(Duration::from_secs(1));
        seconds += 1;
        if seconds % 20 == 0 {
            out.write_all(b": canli\n\n")?; // istemci gittiyse yazma hatasıyla iş parçacığı biter
        }
    }
    Ok(())
}

fn serve_static(s: &Shared, out: &mut TcpStream, path: &str) -> io::Result<()> {
    // Klasör dışına çıkış yok: "..", ters eğik çizgi ve yüzde kodlaması reddedilir (arayüz dosya adları düz ASCII).
    if path.contains("..") || path.contains('\\') || path.contains('%') {
        return fail(out, "404 Not Found", "not_found");
    }
    let mut rel = path.trim_start_matches('/');
    if rel.is_empty() || rel.ends_with('/') || Path::new(rel).extension().is_none() {
        rel = "index.html";
    }
    let Ok(data) = std::fs::read(s.web.join(rel)) else { return fail(out, "404 Not Found", "not_found") };
    let ctype = match Path::new(rel).extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("webmanifest") => "application/manifest+json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        _ => "application/octet-stream",
    };
    respond(out, "200 OK", ctype, &format!("Content-Security-Policy: {CSP}\r\nCache-Control: no-cache\r\nX-Frame-Options: DENY\r\n"), &data)
}
