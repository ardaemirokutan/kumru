// Dışa giden HTTP istemcisi (OAuth uçları, AI sağlayıcıları, görsel vekili, tek tık abonelik çıkışı). Node karşılığı: fetch +
// src/net-guard.js `safeRequest`. hyper (http1) + kumru-mail'in rustls yapılandırması; sertifika her zaman doğrulanır.
// Yönlendirme İZLENMEZ: yanıt olduğu gibi döner; izleyecek olan (görsel vekili) her adımı baştan denetletir.
use crate::app::App;
use crate::netguard::is_public_address;
use crate::re;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct Request {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
    pub max_bytes: usize,
    pub timeout: Duration,
    /// Yalnız genel (özel/yerel/bağlantı-yerel olmayan) adreslere bağlan: SSRF koruması. Çözülen HER adres denetlenir ve
    /// bağlantı denetlenen adrese kurulur (DNS yeniden bağlama ile atlatılamaz).
    pub public_only: bool,
}
impl Request {
    pub fn new(method: &'static str, url: impl Into<String>) -> Request {
        Request { method, url: url.into(), headers: Vec::new(), body: Vec::new(), max_bytes: 5 * 1024 * 1024, timeout: Duration::from_secs(20), public_only: false }
    }
}
#[derive(Clone, Debug, Default)]
pub struct Response {
    pub status: u16,
    /// Küçük harfli başlık adı -> değer.
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}
impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    pub fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap_or(serde_json::Value::Null)
    }
}
/// Ağ hatası. code: blocked_address | bad_url | timeout | too_large | connect_failed | tls_error
#[derive(Clone, Debug)]
pub struct NetError {
    pub code: &'static str,
    pub message: String,
}
fn net(code: &'static str, message: impl Into<String>) -> NetError {
    NetError { code, message: message.into() }
}
pub type Fetch = Arc<dyn Fn(Request) -> Pin<Box<dyn Future<Output = Result<Response, NetError>> + Send>> + Send + Sync>;

pub struct Url {
    pub https: bool,
    pub host: String,
    pub port: u16,
    pub path: String,
}
/// Yalnız http/https; kullanıcı bilgisi (user:pass@) içeren adres reddedilir.
pub fn parse_url(url: &str) -> Result<Url, NetError> {
    let c = re!(r"(?i)^(https?)://(\[[0-9a-f:.]+\]|[^/:?#@\s\\]+)(?::([0-9]{1,5}))?([/?#].*)?$").captures(url.trim()).ok_or_else(|| net("blocked_address", "yalnız http/https adresleri (kimlik bilgisi içermeyen)"))?;
    let https = c[1].eq_ignore_ascii_case("https");
    let port = match c.get(3) { Some(p) => p.as_str().parse::<u16>().map_err(|_| net("bad_url", "geçersiz port"))?, None => if https { 443 } else { 80 } };
    let rest = c.get(4).map(|m| m.as_str()).unwrap_or("/");
    let rest = rest.split('#').next().unwrap_or("");
    let path = if rest.starts_with('/') { rest.to_string() } else { format!("/{rest}") };
    if path.bytes().any(|b| b <= 0x20 || b >= 0x7f) {
        return Err(net("bad_url", "adres kodlanmamış karakter içeriyor"));
    }
    Ok(Url { https, host: c[2].to_lowercase(), port, path })
}

/// Göreli ya da mutlak `Location` değerini taban adrese göre çözer (yalnız görsel vekilinin yönlendirme izlemesi için).
pub fn resolve_location(base: &str, location: &str) -> Option<String> {
    if re!(r"(?i)^https?://").is_match(location) {
        return Some(location.to_string());
    }
    let u = parse_url(base).ok()?;
    let origin = format!("{}://{}{}", if u.https { "https" } else { "http" }, u.host, if u.port == if u.https { 443 } else { 80 } { String::new() } else { format!(":{}", u.port) });
    if let Some(rest) = location.strip_prefix("//") {
        return Some(format!("{}://{rest}", if u.https { "https" } else { "http" }));
    }
    if location.starts_with('/') {
        return Some(format!("{origin}{location}"));
    }
    let dir = u.path.split('?').next().unwrap_or("/").rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    Some(format!("{origin}{dir}/{location}"))
}

async fn direct(r: Request) -> Result<Response, NetError> {
    let u = parse_url(&r.url)?;
    let bare = u.host.trim_start_matches('[').trim_end_matches(']').to_string();
    let addrs: Vec<std::net::SocketAddr> = match bare.parse::<std::net::IpAddr>() {
        Ok(ip) => vec![(ip, u.port).into()],
        Err(_) => tokio::net::lookup_host((bare.as_str(), u.port)).await.map_err(|_| net("connect_failed", "sunucu adı çözülemedi"))?.collect(),
    };
    if addrs.is_empty() || (r.public_only && addrs.iter().any(|a| !is_public_address(&a.ip().to_string()))) {
        return Err(net("blocked_address", format!("{} özel/yerel bir adrese çıkıyor", u.host)));
    }
    let tcp = tokio::net::TcpStream::connect(addrs[0]).await.map_err(|_| net("connect_failed", "sunucuya bağlanılamadı"))?;
    let _ = tcp.set_nodelay(true);
    let io: Box<dyn kumru_mail::Stream> = if u.https { kumru_mail::tls_connect(&bare, tcp).await.map_err(|_| net("tls_error", "güvenli bağlantı kurulamadı"))? } else { Box::new(tcp) };
    let (mut sender, conn) = hyper::client::conn::http1::handshake(hyper_util::rt::TokioIo::new(io)).await.map_err(|_| net("connect_failed", "HTTP bağlantısı kurulamadı"))?;
    let task = tokio::spawn(conn);
    let default_port = if u.https { 443 } else { 80 };
    let host = if u.port == default_port { u.host.clone() } else { format!("{}:{}", u.host, u.port) };
    let mut req = hyper::Request::builder().method(r.method).uri(&u.path).header("host", host).header("user-agent", "Mozilla/5.0").header("accept", "*/*").header("connection", "close");
    for (k, v) in &r.headers {
        req = req.header(*k, v);
    }
    let req = req.body(Full::new(Bytes::from(r.body))).map_err(|_| net("bad_url", "istek kurulamadı"))?;
    let out = async {
        let res = sender.send_request(req).await.map_err(|_| net("connect_failed", "istek gönderilemedi"))?;
        let status = res.status().as_u16();
        let headers = res.headers().iter().map(|(k, v)| (k.as_str().to_lowercase(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
        let body = Limited::new(res.into_body(), r.max_bytes).collect().await.map_err(|_| net("too_large", "yanıt çok büyük ya da yarıda kesildi"))?.to_bytes().to_vec();
        Ok(Response { status, headers, body })
    }
    .await;
    task.abort();
    out
}

/// İsteği atar (testte `AppOptions.fetch` taklidi yanıtlar). Yönlendirme izlenmez.
pub async fn request(app: &App, r: Request) -> Result<Response, NetError> {
    let timeout = r.timeout;
    let fut: Pin<Box<dyn Future<Output = Result<Response, NetError>> + Send>> = match &app.opts.fetch {
        Some(f) => f(r),
        None => Box::pin(direct(r)),
    };
    tokio::time::timeout(timeout, fut).await.unwrap_or_else(|_| Err(net("timeout", "zaman aşımı")))
}

/// application/x-www-form-urlencoded gövde.
pub fn form(params: &[(&str, &str)]) -> Vec<u8> {
    params.iter().map(|(k, v)| format!("{}={}", crate::util::enc_uri(k), crate::util::enc_uri(v))).collect::<Vec<_>>().join("&").into_bytes()
}
