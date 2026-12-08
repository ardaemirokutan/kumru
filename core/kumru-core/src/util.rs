// Ortak yardımcılar: hata türü, JSON/JS uyumlu dönüşümler, zaman, rastgele bayt, URL kodlama.
use base64::Engine;
use serde_json::Value;
use std::sync::LazyLock;

pub type J = Value;
pub type Obj = serde_json::Map<String, Value>;

/// Sözleşmedeki hata biçimi: {"error": {"code", "message", ...extra}}.
#[derive(Debug, Clone)]
pub struct HttpError {
    pub status: u16,
    pub code: String,
    pub message: String,
    /// Kutulu: hata türü küçük kalsın (her Result bunu taşır).
    pub extra: Option<Box<Obj>>,
    /// Yalnız günlüğe giden kısa ayrıntı (500'lerde); yanıta yazılmaz.
    pub detail: Option<String>,
}
pub type Res<T> = Result<T, HttpError>;

pub fn err(status: u16, code: &str, message: impl Into<String>) -> HttpError {
    HttpError { status, code: code.into(), message: message.into(), extra: None, detail: None }
}
pub fn bad(message: impl Into<String>) -> HttpError {
    err(400, "bad_request", message)
}
/// Zehirlenmeyi toparlayan kilit. Panik katmanı süreci ayakta tuttuğu için, panik anında tutulan kilit sonraki her isteği
/// düşürmemeli. Güvenli: bu kilitlerin korduğu değerler (arka uç/geri alma/indirme haritaları, kuyruk listeleri, ayar önbelleği, durum,
/// giriş sayaçları) her kilit içinde tek adımda yazılır; panik yarım bir değişiklik bırakamaz. Veritabanı bağlantısı ayrı (App::db).
pub trait Lock<T> {
    fn guard(&self) -> std::sync::MutexGuard<'_, T>;
}
impl<T> Lock<T> for std::sync::Mutex<T> {
    fn guard(&self) -> std::sync::MutexGuard<'_, T> {
        self.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}
pub fn internal(detail: impl Into<String>) -> HttpError {
    HttpError { status: 500, code: "internal".into(), message: "Beklenmeyen sunucu hatası".into(), extra: None, detail: Some(detail.into()) }
}
impl From<rusqlite::Error> for HttpError {
    fn from(e: rusqlite::Error) -> Self {
        internal(format!("sqlite: {e}"))
    }
}
impl From<serde_json::Error> for HttpError {
    fn from(e: serde_json::Error) -> Self {
        internal(format!("json: {e}"))
    }
}

/// Tembel derlenen düzenli ifade (regex sandığı: doğrusal zamanlı, geri izleme yok).
#[macro_export]
macro_rules! re {
    ($s:expr) => {{
        static R: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new($s).expect("regex"));
        &*R
    }};
}
/// İleri/geri bakış ya da geri başvuru gereken kalıplar için (fancy-regex).
#[macro_export]
macro_rules! fre {
    ($s:expr) => {{
        static R: std::sync::LazyLock<fancy_regex::Regex> = std::sync::LazyLock::new(|| fancy_regex::Regex::new($s).expect("regex"));
        &*R
    }};
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
pub fn random(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).expect("işletim sistemi rastgele bayt vermedi");
    b
}
pub fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}
pub fn b64url(data: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(data)
}
pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD.decode(s.trim()).ok()
}
pub fn hex(data: &[u8]) -> String {
    data.iter().map(|b| format!("{b:02x}")).collect()
}
/// Sabit zamanlı karşılaştırma (uzunluk farkı hemen döner; Node'daki timingSafeEqual kullanımıyla aynı).
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    use subtle::ConstantTimeEq;
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

/// Date#toISOString()
pub fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()).unwrap_or_default()
}

// ---- JS anlamlı dönüşümler (istek gövdesi dinamik JSON; Node davranışıyla aynı kabul/ret) ----
/// Number(v)
pub fn js_num(v: &J) -> f64 {
    match v {
        J::Null => 0.0,
        J::Bool(b) => *b as u8 as f64,
        J::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        J::String(s) => str_num(s),
        J::Array(a) if a.is_empty() => 0.0,
        J::Array(a) if a.len() == 1 => js_num(&a[0]),
        _ => f64::NAN,
    }
}
/// Number("…")
pub fn str_num(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        return i64::from_str_radix(h, 16).map(|n| n as f64).unwrap_or(f64::NAN);
    }
    match t {
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        _ if t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')) => t.parse().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}
pub fn safe_int_f(n: f64) -> Option<i64> {
    (n.is_finite() && n.fract() == 0.0 && n.abs() <= 9007199254740991.0).then_some(n as i64)
}
/// Number.isSafeInteger(Number(v)) ise değeri.
pub fn safe_int(v: &J) -> Option<i64> {
    safe_int_f(js_num(v))
}
pub fn truthy(v: &J) -> bool {
    match v {
        J::Null => false,
        J::Bool(b) => *b,
        J::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        J::String(s) => !s.is_empty(),
        _ => true,
    }
}
/// String(v || '')
pub fn js_str(v: &J) -> String {
    match v {
        J::String(s) => s.clone(),
        J::Number(n) => {
            if truthy(v) {
                n.to_string()
            } else {
                String::new()
            }
        }
        J::Bool(true) => "true".into(),
        J::Array(a) => a.iter().map(js_str).collect::<Vec<_>>().join(","),
        J::Object(_) => "[object Object]".into(),
        _ => String::new(),
    }
}
/// Nesneden alan (yoksa Null).
pub fn g<'a>(o: &'a Obj, k: &str) -> &'a J {
    static NULL: J = J::Null;
    o.get(k).unwrap_or(&NULL)
}
pub fn gs<'a>(o: &'a Obj, k: &str) -> &'a str {
    o.get(k).and_then(|v| v.as_str()).unwrap_or("")
}
pub fn gi(o: &Obj, k: &str) -> i64 {
    o.get(k).and_then(|v| v.as_i64()).unwrap_or(0)
}
pub fn gio(o: &Obj, k: &str) -> Option<i64> {
    o.get(k).and_then(|v| v.as_i64())
}
pub fn gb(o: &Obj, k: &str) -> bool {
    truthy(g(o, k))
}
pub fn parse_arr(s: &str) -> Vec<J> {
    serde_json::from_str::<J>(s).ok().and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

/// İlk n karakter (JS slice(0, n); UTF-16 yerine karakter sayılır).
pub fn cut(s: &str, n: usize) -> &str {
    match s.char_indices().nth(n) {
        Some((i, _)) => &s[..i],
        None => s,
    }
}
/// toLocaleLowerCase('tr')
pub fn tr_lower(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            'I' => out.push('ı'),
            'İ' => out.push('i'),
            _ => out.extend(c.to_lowercase()),
        }
    }
    out
}
pub fn tr_upper_char(c: char) -> String {
    match c {
        'i' => "İ".into(),
        'ı' => "I".into(),
        _ => c.to_uppercase().collect(),
    }
}

// ---- URL ----
/// encodeURIComponent
pub fn enc_uri(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
/// decodeURIComponent; bozuk kaçışta None (JS URIError).
pub fn dec_uri(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}
/// URLSearchParams ayrıştırması (+ boşluktur; bozuk kaçış olduğu gibi kalır). Yinelenen anahtarda sıra korunur.
pub fn parse_query(q: &str) -> Vec<(String, String)> {
    let d = |s: &str| {
        let t = s.replace('+', " ");
        dec_uri(&t).unwrap_or(t)
    };
    q.split('&').filter(|p| !p.is_empty()).map(|p| match p.split_once('=') {
        Some((k, v)) => (d(k), d(v)),
        None => (d(p), String::new()),
    }).collect()
}

pub static VERSION: LazyLock<String> = LazyLock::new(|| {
    // Tek doğruluk kaynağı deponun package.json dosyası (Node sunucusu da oradan okur).
    serde_json::from_str::<J>(include_str!("../../../package.json")).ok().and_then(|v| v["version"].as_str().map(String::from)).unwrap_or_default()
});
