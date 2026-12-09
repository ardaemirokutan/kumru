// HTTP sunucusu: Host/Origin denetimi, oturum çerezi, JSON API, SSE, statik dosyalar, görsel vekili. Node karşılığı: src/server.js.
use crate::app::App;
use crate::netguard::is_loopback_host;
use crate::routes::{Reply, Req};
use crate::secret::{check_password, hmac_sha256};
use crate::util::*;
use crate::re;
use http_body_util::{combinators::BoxBody, BodyExt, Full, Limited};
use hyper::body::{Bytes, Frame, Incoming};
use hyper::header::HeaderValue;
use hyper::{Request, Response};
use serde_json::json;
use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use tokio::sync::mpsc;

const COOKIE: &str = "kumru_session";
const SESSION_MS: i64 = 30 * 24 * 3600 * 1000;
// Arayüz sayfasının CSP'si. E-posta iframe'i (srcdoc) bunu devralır; satır içi stil o yüzden açık.
pub const APP_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
use crate::oauth::GOOGLE_CALLBACK;

pub struct ServerOptions {
    pub host: String,
    pub port: u16,
    pub allowed_hosts: Vec<String>,
    pub launch_key_ms: i64,
    pub web_dir: PathBuf,
}
impl Default for ServerOptions {
    fn default() -> Self {
        ServerOptions { host: "127.0.0.1".into(), port: 7878, allowed_hosts: vec![], launch_key_ms: 5 * 60 * 1000, web_dir: PathBuf::from("web") }
    }
}

struct State {
    app: Arc<App>,
    loopback: bool,
    allowed_hosts: Vec<String>,
    /// Açılış anahtarı: tek kullanımlık ve kısa ömürlü. URL parçasında (#key=) taşınır, sunucuya yalnız POST /api/login gövdesinde gelir.
    launch_key: String,
    launch: Mutex<(bool, i64)>, // (kullanıldı, son geçerlilik anı)
    fails: Mutex<(u32, i64)>,   // (hatalı deneme sayısı, kilit bitişi)
    web_dir: PathBuf,
    addr: SocketAddr,
}

pub struct Server {
    pub launch_key: String,
    pub addr: SocketAddr,
    task: tokio::task::JoinHandle<()>,
}
impl Server {
    /// "http://adres:port"; IPv6 köşeli parantezle.
    pub fn origin(&self) -> String {
        format!("http://{}", self.addr)
    }
    pub fn close(&self) {
        self.task.abort();
    }
}

type Body = BoxBody<Bytes, Infallible>;
type Resp = Response<Body>;

struct SseBody(mpsc::Receiver<Bytes>);
impl hyper::body::Body for SseBody {
    type Data = Bytes;
    type Error = Infallible;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        self.0.poll_recv(cx).map(|o| o.map(|b| Ok(Frame::data(b))))
    }
}

fn send(status: u16, body: Vec<u8>, headers: &[(&str, &str)]) -> Resp {
    let mut r = Response::new(Full::new(Bytes::from(body)).boxed());
    *r.status_mut() = hyper::StatusCode::from_u16(status).unwrap_or(hyper::StatusCode::INTERNAL_SERVER_ERROR);
    let base = [("content-type", "application/json; charset=utf-8"), ("x-content-type-options", "nosniff"), ("referrer-policy", "no-referrer"), ("cache-control", "no-store")];
    for (k, v) in base.iter().chain(headers) {
        if let (Ok(name), Ok(val)) = (hyper::header::HeaderName::from_bytes(k.to_lowercase().as_bytes()), HeaderValue::from_str(v)) {
            r.headers_mut().insert(name, val);
        }
    }
    r
}
fn send_json(v: &J, headers: &[(&str, &str)]) -> Resp {
    send(200, v.to_string().into_bytes(), headers)
}
fn fail(e: &HttpError) -> Resp {
    let mut o = json!({ "code": e.code, "message": e.message }).as_object().cloned().unwrap_or_default();
    o.extend(e.extra.as_deref().cloned().unwrap_or_default());
    send(e.status, json!({ "error": o }).to_string().into_bytes(), &[])
}

fn mime(ext: &str) -> &'static str {
    match ext {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Host başlığından ad (küçük harf, portsuz).
fn hostname(h: &str) -> String {
    re!(r":\d+$").replace(&h.to_lowercase(), "").into_owned()
}
/// new URL(origin).host karşılığı: "ad[:port]" (küçük harf, varsayılan port atılır); geçersizse None.
fn origin_host(o: &str) -> Option<String> {
    let c = re!(r"(?i)^(https?)://([^/?#@\s]+)$").captures(o.trim_end_matches('/'))?;
    let default = if c[1].eq_ignore_ascii_case("https") { ":443" } else { ":80" };
    let h = c[2].to_lowercase();
    Some(h.strip_suffix(default).unwrap_or(&h).to_string())
}

impl State {
    // DNS rebinding: yalnız bilinen adlarla gelen istekler kabul edilir.
    fn host_allowed(&self, h: &str) -> bool {
        let name = hostname(h);
        if name.is_empty() {
            return false;
        }
        if is_loopback_host(&name) || self.allowed_hosts.iter().any(|a| a.to_lowercase() == name || a.to_lowercase() == h.to_lowercase()) {
            return true;
        }
        // Ağa açık kipte IP ile erişim (rebinding alan adı ister).
        !self.loopback && name.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>().is_ok()
    }

    // İmzalanan metin "session:<exp>:<dönem>". Dönem (ayarlarda session_epoch) çıkışta ve parola değişiminde artar: var olan
    // bütün çerezler geçersiz kalır. Çerez değerinin biçimi değişmez (<exp>.<imza>); şema Node motoruyla ortaktır.
    fn sign(&self, exp: &str) -> String {
        let epoch = crate::settings::session_epoch(&self.app.db()).unwrap_or(0);
        b64url(&hmac_sha256(&self.app.cookie_key, format!("session:{exp}:{epoch}").as_bytes()))
    }
    fn authed(&self, cookie: &str) -> bool {
        let Some(c) = re!(r"(?:^|;\s*)kumru_session=(\d+)\.([\w-]+)").captures(cookie) else { return false };
        c[1].parse::<i64>().is_ok_and(|exp| exp >= now_ms()) && ct_eq(self.sign(&c[1]).as_bytes(), c[2].as_bytes())
    }
    fn session_cookie(&self, https: bool, clear: bool) -> String {
        let secure = if https { "; Secure" } else { "" };
        if clear {
            return format!("{COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0{secure}");
        }
        let exp = (now_ms() + SESSION_MS).to_string();
        format!("{COOKIE}={exp}.{}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{secure}", self.sign(&exp), SESSION_MS / 1000)
    }
    fn use_key(&self, k: &J) -> bool {
        let mut l = self.launch.guard();
        let Some(k) = k.as_str() else { return false };
        if !self.loopback || l.0 || now_ms() > l.1 || !ct_eq(k.as_bytes(), self.launch_key.as_bytes()) {
            return false;
        }
        l.0 = true;
        true
    }

    // Google OAuth yalnız bu makineden açılmış arayüzde sunulur: istek loopback soketinden, loopback Host adıyla ve vekilsiz gelmiş
    // olmalı. Dönen değer İSTEKTEN DEĞİL sunucunun kendi dinlediği adresten kurulur.
    fn loopback_base(&self, req: &Request<Incoming>, remote: SocketAddr) -> Option<String> {
        let h = req.headers();
        let from = match remote.ip() {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(IpAddr::V6(v6)),
            ip => ip,
        };
        if !is_loopback_host(&hostname(header(req, "host"))) || !from.is_loopback() {
            return None;
        }
        if ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "cf-connecting-ip"].iter().any(|k| h.contains_key(*k)) {
            return None;
        }
        let port = self.addr.port();
        match self.addr.ip() {
            IpAddr::V6(a) if a.is_loopback() => Some(format!("http://[::1]:{port}")),
            IpAddr::V4(a) if a.is_loopback() => Some(format!("http://{a}:{port}")),
            a if a.is_unspecified() => Some(format!("http://127.0.0.1:{port}")),
            _ => None,
        }
    }

    async fn serve_static(&self, pathname: &str) -> Resp {
        let nf = || fail(&err(404, "not_found", "yok"));
        let Some(mut rel) = dec_uri(pathname) else { return nf() };
        let ext_of = |p: &str| { let base = p.rsplit('/').next().unwrap_or(""); base.rfind('.').filter(|i| *i > 0).map(|i| base[i + 1..].to_string()) };
        if rel.ends_with('/') || ext_of(&rel).is_none() {
            rel = "/index.html".into();
        }
        // Yol geçişi: yalnız olağan yol bileşenleri (.., kök, sürücü öneki yok); ters bölü, NUL ve ':' (Windows sürücüsü / ADS) reddedilir.
        // Birleştirilen yol kanonikleştirilir ve web klasörünün içinde kaldığı doğrulanır (sembolik bağla dışarı çıkış dahil).
        let rel_path = std::path::Path::new(rel.trim_start_matches('/'));
        if rel.contains(['\\', '\0', ':']) || rel_path.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
            return nf();
        }
        let Ok(root) = self.web_dir.canonicalize() else { return nf() };
        let Some(file) = root.join(rel_path).canonicalize().ok().filter(|f| f.starts_with(&root)) else { return nf() };
        match std::fs::read(&file) {
            Ok(data) => send(200, data, &[("content-type", mime(&ext_of(&rel).unwrap_or_default())), ("content-security-policy", APP_CSP), ("cache-control", "no-cache"), ("x-frame-options", "DENY")]),
            Err(_) => nf(),
        }
    }

    // Görsel vekili: çerez yerine imzalı URL ile yetkilenir (sandbox'lı iframe çerez gönderemez).
    async fn serve_image(&self, query: &[(String, String)]) -> Resp {
        let q = |k: &str| query.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).unwrap_or("");
        let url = q("u");
        if !crate::store::check_proxy_sig(&self.app, url, q("s")) {
            return fail(&err(403, "bad_signature", "Görsel bağlantısı geçersiz"));
        }
        let ok = |t: &str, body: Vec<u8>| send(200, body, &[("content-type", t), ("cache-control", "private, max-age=86400"), ("content-security-policy", "default-src 'none'; sandbox")]);
        if self.app.demo {
            return ok("image/png", crate::demo::demo_png());
        }
        let mut r = crate::http::Request::new("GET", url);
        r.headers = vec![("accept", "image/*".into())];
        r.max_bytes = 10 * 1024 * 1024;
        r.timeout = std::time::Duration::from_secs(10);
        match crate::http::safe_request(&self.app, r, Some(3)).await {
            Ok(res) => {
                let t = res.header("content-type").unwrap_or("").split(';').next().unwrap_or("").trim().to_ascii_lowercase();
                if res.status != 200 {
                    return fail(&err(502, "upstream_error", format!("Görsel sunucusu {} döndü", res.status)));
                }
                // SVG (betik taşıyabilir) ve görsel olmayan her şey reddedilir.
                if !crate::re!(r"^image/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$").is_match(&t) {
                    return fail(&err(415, "not_an_image", "Yanıt izin verilen bir görsel türü değil"));
                }
                ok(&t, res.body)
            }
            Err(e) if e.code == "blocked_address" => fail(&err(403, "blocked_address", "Özel ya da yerel ağ adresine istek atılmaz")),
            Err(_) => fail(&err(502, "upstream_error", "Görsel alınamadı")),
        }
    }
}

/// İstek yerel ağdan mı (özel/bağlantı-yerel/loopback kaynak adresi) ve vekilsiz mi? Cloudflare tüneli loopback'ten bağlandığı için
/// iletim başlığı taşıyan istek reddedilir.
fn lan_request(req: &Request<Incoming>, remote: SocketAddr) -> bool {
    if ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "cf-connecting-ip", "cf-ray"].iter().any(|k| req.headers().contains_key(*k)) {
        return false;
    }
    match remote.ip() {
        IpAddr::V4(a) => a.is_private() || a.is_loopback() || a.is_link_local(),
        IpAddr::V6(a) => match a.to_ipv4_mapped() {
            Some(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
            None => a.is_loopback() || (a.segments()[0] & 0xfe00) == 0xfc00 || (a.segments()[0] & 0xffc0) == 0xfe80,
        },
    }
}

fn header<'a>(req: &'a Request<Incoming>, k: &str) -> &'a str {
    req.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("")
}

// Google'dan dönüş sayfası: sabit metin (istekten hiçbir şey yansıtılmaz), betik yok.
fn callback_page(ok: bool) -> String {
    let (h, p, en) = if ok {
        ("Giriş tamamlandı", "Bu sekmeyi kapatıp Kumru'ya dönebilirsiniz.", "Sign-in complete. You can close this tab and return to Kumru.")
    } else {
        ("Giriş tamamlanamadı", "Bağlantı geçersiz, süresi dolmuş ya da giriş reddedilmiş. Kumru'ya dönün; ayrıntı orada yazar, gerekirse girişi yeniden başlatın.", "Sign-in could not be completed. Return to Kumru for details and start again if needed.")
    };
    format!(r#"<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kumru</title>
<body style="font: 16px system-ui, sans-serif; max-width: 32rem; margin: 15vh auto; padding: 0 1rem"><h1 style="font-size: 1.3rem">{h}</h1>
<p>{p}</p>
<p lang="en" style="color: #666">{en}</p></body></html>"#)
}

async fn handle(st: Arc<State>, remote: SocketAddr, req: Request<Incoming>) -> Resp {
    let (method, path) = (req.method().as_str().to_string(), req.uri().path().to_string());
    // Panik yakalama katmanı: işleyici ayrı görevde koşar; panik bağlantıyı düşürmez, 500 döner ve süreç ayakta kalır.
    // (Veritabanı kilidi zehirlenmeye karşı App::db içinde geri alınır.) Bedeli: istemci koparsa işleyici yine sonuna dek koşar.
    let st2 = st.clone();
    let out = match tokio::spawn(async move { handle_inner(&st2, remote, req).await }).await {
        Ok(r) => r,
        Err(e) => Err(internal(if e.is_panic() { "işleyici panikledi" } else { "işleyici iptal edildi" })),
    };
    match out {
        Ok(r) => r,
        Err(e) => {
            if let Some(d) = &e.detail {
                st.app.log(&format!("sunucu hatası {method} {path}: {}", cut(d, 200)));
            }
            fail(&e)
        }
    }
}

async fn handle_inner(st: &Arc<State>, remote: SocketAddr, req: Request<Incoming>) -> Res<Resp> {
    let host = header(&req, "host").to_string();
    if !st.host_allowed(&host) {
        return Err(err(403, "bad_host", "Bu ad ile erişime izin yok (--allowed-host ile ekleyin)"));
    }
    let (method, p) = (req.method().as_str().to_string(), req.uri().path().to_string());
    let query = parse_query(req.uri().query().unwrap_or(""));
    let https = header(&req, "x-forwarded-proto") == "https";
    let get = method == "GET";

    if p == "/img" && get {
        return Ok(st.serve_image(&query).await);
    }
    // Google OAuth geri çağırması: tarayıcı Google'dan yönlendirilerek gelir (çerez ve Origin denetimi uygulanamaz).
    // Yetki: yalnız loopback + tek kullanımlık, kısa ömürlü state + PKCE (oauth.rs).
    if p == GOOGLE_CALLBACK && get {
        if st.loopback_base(&req, remote).is_none() {
            return Err(err(403, "loopback_only", "Bu adres yalnız bu bilgisayardan açılabilir"));
        }
        // Yanıt önbelleğe alınmaz (send: cache-control no-store): tek kullanımlık state'li adres geçmişten yeniden sunulmasın.
        let ok = crate::oauth::google_callback(&st.app, &query).await;
        return Ok(send(if ok { 200 } else { 400 }, callback_page(ok).into_bytes(), &[("content-type", "text/html; charset=utf-8"), ("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'"), ("x-frame-options", "DENY")]));
    }
    if !p.starts_with("/api/") {
        if !get && method != "HEAD" {
            return Err(err(405, "method_not_allowed", "yalnız GET"));
        }
        return Ok(st.serve_static(&p).await);
    }

    // Telefon eşleştirmesi (push.rs): çerez ve Origin yerine tek kullanımlık kod ya da cihaz sırrı; yalnız yerel ağdan ve vekilsiz.
    if p == "/api/pair" {
        if !lan_request(&req, remote) {
            return Err(err(403, "lan_only", "Eşleştirme yalnız yerel ağdan yapılabilir"));
        }
        let auth = header(&req, "authorization").to_string();
        let body = Limited::new(req.into_body(), 256 * 1024).collect().await.map(|b| b.to_bytes()).map_err(|_| err(413, "too_large", "İstek gövdesi çok büyük"))?;
        let b = match serde_json::from_slice::<J>(&body) {
            _ if body.is_empty() => Obj::new(),
            Ok(J::Object(o)) => o,
            _ => return Err(err(400, "bad_json", "Gövde geçerli bir JSON nesnesi değil")),
        };
        return Ok(send_json(&crate::push::pair_endpoint(&st.app, &method, &auth, &b).await?, &[]));
    }

    // --- API: Origin denetimi (CSRF) ---
    let (o, site) = (header(&req, "origin"), header(&req, "sec-fetch-site"));
    let mutating = !get && method != "HEAD";
    let mut origin_ok = if o.is_empty() { !mutating } else { origin_host(o).is_some_and(|h| h == host.to_lowercase()) };
    if !site.is_empty() && site != "same-origin" && site != "none" {
        origin_ok = false;
    }
    if !origin_ok {
        return Err(err(403, "bad_origin", "İstek başka bir kaynaktan geliyor ya da Origin başlığı eksik"));
    }

    let authed = st.authed(header(&req, "cookie"));
    let content_type = header(&req, "content-type").to_string();
    let loopback_base = st.loopback_base(&req, remote);
    // Gövde: yükleme 25 MB, diğer her şey 5 MB.
    let limit = if p == "/api/uploads" { 25 } else { 5 } * 1024 * 1024;
    let read = |req: Request<Incoming>| async move { Limited::new(req.into_body(), limit).collect().await.map(|b| b.to_bytes()).map_err(|_| err(413, "too_large", "İstek gövdesi çok büyük")) };
    let json_of = |b: &[u8]| -> Res<Obj> {
        match serde_json::from_slice::<J>(b) {
            _ if b.is_empty() => Ok(Obj::new()),
            Ok(J::Object(o)) => Ok(o),
            _ => Err(err(400, "bad_json", "Gövde geçerli bir JSON nesnesi değil")),
        }
    };

    // --- oturum uçları (çerez istemez) ---
    if p == "/api/session" && get {
        let pw = crate::settings::password_hash(&st.app.db())?.is_some();
        return Ok(send_json(&json!({ "authenticated": authed, "password_login": pw, "demo": st.app.demo, "version": *VERSION }), &[]));
    }
    if p == "/api/login" && method == "POST" {
        let too_many = || err(429, "too_many_attempts", "Çok fazla hatalı deneme. Bir dakika sonra yeniden deneyin.");
        if now_ms() < st.fails.guard().1 {
            return Err(too_many());
        }
        let b = json_of(&read(req).await?)?;
        // Deneme, (yavaş) parola doğrulamasından ÖNCE kilit altında sayılır: eşzamanlı istekler sınırı aşamaz.
        {
            let mut f = st.fails.guard();
            if now_ms() < f.1 {
                return Err(too_many());
            }
            f.0 += 1;
            if f.0 >= 5 {
                *f = (0, now_ms() + 60000);
            }
        }
        let hash = crate::settings::password_hash(&st.app.db())?;
        let good = st.use_key(g(&b, "key")) || g(&b, "password").as_str().is_some_and(|pw| check_password(pw, hash.as_deref()));
        if !good {
            return Err(err(401, "bad_credentials", "Parola ya da anahtar hatalı"));
        }
        *st.fails.guard() = (0, 0);
        return Ok(send_json(&json!({ "ok": true }), &[("set-cookie", &st.session_cookie(https, false))]));
    }
    if p == "/api/logout" && method == "POST" {
        // Tek kullanıcılı uygulama: çıkış bütün cihazlardan çıkıştır. Yalnız geçerli oturum dönemi artırabilir.
        if authed {
            crate::settings::bump_session_epoch(&st.app.db())?;
        }
        return Ok(send_json(&json!({ "ok": true }), &[("set-cookie", &st.session_cookie(https, true))]));
    }
    if !authed {
        return Err(err(401, "unauthorized", "Oturum yok ya da süresi dolmuş"));
    }

    if p == "/api/events" && get {
        let (tx, rx) = mpsc::channel::<Bytes>(64);
        let mut bus = st.app.subscribe();
        let _ = tx.try_send(Bytes::from_static(b"event: hello\ndata: {}\n\n"));
        tokio::spawn(async move {
            let mut beat = tokio::time::interval(std::time::Duration::from_secs(25));
            beat.tick().await;
            loop {
                let chunk = tokio::select! {
                    _ = tx.closed() => break, // istemci bağlantıyı kapattı
                    _ = beat.tick() => Bytes::from_static(b": ping\n\n"),
                    ev = bus.recv() => match ev {
                        Ok(e) => Bytes::from(format!("event: {}\ndata: {}\n\n", e.0, e.1)),
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(_) => break,
                    },
                };
                if tx.send(chunk).await.is_err() {
                    break;
                }
            }
        });
        let mut r = Response::new(BodyExt::boxed(SseBody(rx)));
        for (k, v) in [("content-type", "text/event-stream; charset=utf-8"), ("cache-control", "no-store"), ("x-accel-buffering", "no"), ("x-content-type-options", "nosniff")] {
            r.headers_mut().insert(k, HeaderValue::from_static(v));
        }
        return Ok(r);
    }

    let proto = if https { "https" } else { "http" };
    let body = read(req).await?;
    let rq = Req { method: &method, path: &p, query, body: &body, content_type: &content_type, origin: format!("{proto}://{host}"), loopback_base };
    Ok(match crate::routes::handle(&st.app, &rq).await? {
        Reply::Json(v) => send_json(&v, &[]),
        Reply::Raw { body, headers } => send(200, body, &headers.iter().map(|(k, v)| (*k, v.as_str())).collect::<Vec<_>>()),
    })
}

/// Sunucuyu başlatır (tokio çalışma zamanı içinde). port 0: boş bir port seçilir; gerçek adres dönen değerdedir.
pub async fn serve(app: Arc<App>, o: ServerOptions) -> std::io::Result<Server> {
    let listener = tokio::net::TcpListener::bind((o.host.trim_start_matches('[').trim_end_matches(']'), o.port)).await?;
    let addr = listener.local_addr()?;
    let launch_key = b64url(&random(24));
    let st = Arc::new(State {
        app, loopback: is_loopback_host(&o.host), allowed_hosts: o.allowed_hosts, launch_key: launch_key.clone(),
        launch: Mutex::new((false, now_ms() + o.launch_key_ms)), fails: Mutex::new((0, 0)), web_dir: o.web_dir, addr,
    });
    let task = tokio::spawn(async move {
        loop {
            let Ok((stream, remote)) = listener.accept().await else { continue };
            let _ = stream.set_nodelay(true); // SSE olayları küçük yazımlardır; bekletilmeden gitsin
            let st = st.clone();
            tokio::spawn(async move {
                let svc = hyper::service::service_fn(move |req| { let st = st.clone(); async move { Ok::<_, Infallible>(handle(st, remote, req).await) } });
                let _ = hyper::server::conn::http1::Builder::new().serve_connection(hyper_util::rt::TokioIo::new(stream), svc).await;
            });
        }
    });
    Ok(Server { launch_key, addr, task })
}
