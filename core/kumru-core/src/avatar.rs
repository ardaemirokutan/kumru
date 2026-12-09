// Gönderen profil resimleri (GET /api/avatar). Node karşılığı: src/avatar.js (aynı kurallar, aynı önbellek biçimi).
//  1. Google kişileri: bağlı Google OAuth hesabının People API'sinden (connections + otherContacts) e-posta -> fotoğraf.
//  2. Şirket logosu: gönderenin alan adının BIMI kaydı (DNS TXT default._bimi.<alan>, l= SVG), yoksa alanın kendi simgesi.
// Kişisel posta alanlarına ve toplu gönderim servislerine logo isteği atılmaz. Her dış istek: yalnız https, özel/yerel adres yok
// (safe_request), en çok 3 yönlendirme (her adım yeniden denetlenir), boyut ve süre sınırı.
// Önbellek: veri klasöründe avatars/<sha256(anahtar)>, biçim "KAV1 <tür|-> <ms>\n<bayt>".
use crate::app::App;
use crate::http::{request, resolve_location, safe_request, Request};
use crate::re;
use crate::util::*;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const PEOPLE_CONNECTIONS: &str = "https://people.googleapis.com/v1/people/me/connections?personFields=emailAddresses,photos&pageSize=1000";
pub const PEOPLE_OTHER: &str = "https://people.googleapis.com/v1/otherContacts?readMask=emailAddresses,photos&pageSize=1000";
const HIT_MS: i64 = 7 * 24 * 3600 * 1000;
const MISS_MS: i64 = 24 * 3600 * 1000;
const CONTACTS_MS: i64 = 24 * 3600 * 1000;
const MAX_PAGES: usize = 10;
const IMG_MAX: usize = 256 * 1024;
const SVG_MAX: usize = 32 * 1024;
pub const PERSONAL: &[&str] = &[
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com", "me.com", "mac.com",
    "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "gmx.de", "web.de", "yandex.com", "yandex.ru", "mail.ru", "zoho.com", "tutanota.com", "fastmail.com",
    "hey.com", "qq.com", "163.com", "mynet.com", "windowslive.com", "rocketmail.com",
    // toplu gönderim / izleme servisleri (logo gönderenin değil servisin) ve belge alanları
    "sendgrid.net", "mailchimpapp.com", "mcsv.net", "amazonses.com", "mailgun.org", "sparkpostmail.com", "mandrillapp.com", "sendinblue.com", "brevo.com",
    "example.com", "example.net", "example.org",
];

/// DNS TXT çözücü (testte `AppOptions.resolve_txt` taklidi). Her kayıt parçaları birleştirilmiş tek metin; yoksa None.
pub type TxtResolver = Arc<dyn Fn(String) -> Pin<Box<dyn Future<Output = Option<Vec<String>>> + Send>> + Send + Sync>;
pub type Image = (String, Vec<u8>);

#[derive(Default)]
pub struct Avatars {
    mem: Mutex<HashMap<String, Vec<u8>>>,
    /// (yükleme anı, e-posta -> fotoğraf adresi)
    contacts: Mutex<Option<(i64, HashMap<String, String>)>>,
    contacts_gate: tokio::sync::Mutex<()>,
    gates: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

/// Logo çekilebilir alan mı: geçerli ad, IP değil, kişisel posta / toplu gönderim alanı değil.
pub fn logo_domain(email: &str) -> Option<String> {
    let d = email.rsplit('@').next().unwrap_or("").to_lowercase();
    let valid = d.len() <= 253 && re!(r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$").is_match(&d);
    (valid && !PERSONAL.contains(&d.as_str()) && !re!(r"^(hotmail|outlook|live|yahoo|gmx|yandex)\.[a-z.]{2,6}$").is_match(&d)).then_some(d)
}

/// Görselin türü baytlarından (Content-Type'a güvenilmez). SVG ayrı yoldan gelir.
pub fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 8 && b[0] == 0x89 && &b[1..4] == b"PNG" {
        Some("image/png")
    } else if b.len() >= 3 && b[..3] == [0xff, 0xd8, 0xff] {
        Some("image/jpeg")
    } else if b.len() >= 6 && (&b[..6] == b"GIF87a" || &b[..6] == b"GIF89a") {
        Some("image/gif")
    } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.len() >= 4 && b[..4] == [0, 0, 1, 0] {
        Some("image/x-icon")
    } else {
        None
    }
}

const SVG_TAGS: &[&str] = &["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "title", "desc", "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "text", "tspan"];
/// BIMI SVG'si için güvenli alt küme: yalnız şekil öğeleri; betik, olay özniteliği, dış bağlantı (href, dış url()), stil içe aktarma, DOCTYPE/ENTITY yok.
pub fn safe_svg(text: &str) -> bool {
    // Node ile aynı sınır: UTF-16 birim sayısı
    if text.encode_utf16().count() > SVG_MAX || !re!(r"(?i)<svg[\s>]").is_match(text) {
        return false;
    }
    let no_comments = re!(r"<!--[\s\S]*?-->").replace_all(text, "");
    let body = re!(r"^\s*<\?xml[^?]*\?>").replace(&no_comments, "");
    if re!(r"<[!?]").is_match(&body) {
        return false; // DOCTYPE, ENTITY, CDATA, işlem talimatı
    }
    for c in re!(r"</?\s*([A-Za-z][\w:.-]*)").captures_iter(&body) {
        let t = c[1].to_lowercase();
        if !SVG_TAGS.contains(&t.strip_prefix("svg:").unwrap_or(&t)) {
            return false;
        }
    }
    if re!(r"(?i)\son[a-z]+\s*=|href\s*=|@import|javascript:|data:").is_match(&body) {
        return false;
    }
    re!(r#"(?i)url\s*\(\s*['"]?\s*(.)"#).captures_iter(&body).all(|c| &c[1] == "#")
}

/// BIMI kaydından logo adresi ("v=BIMI1; l=https://..."). Yalnız https.
pub fn bimi_location(records: &[String]) -> Option<String> {
    for rec in records {
        let s = rec.trim();
        if !re!(r"(?i)^v=BIMI1(;|$)").is_match(s) {
            continue;
        }
        let l = re!(r"(?i)(?:^|;)\s*l=([^;]*)").captures(s).map(|c| c[1].trim().to_string())?;
        return re!(r"(?i)^https://\S+$").is_match(&l).then_some(l);
    }
    None
}

// ---- DNS TXT (sistem çözücüsüne tek UDP sorgusu; yeni bağımlılık yok) ----
fn dns_query(name: &str, id: u16) -> Option<Vec<u8>> {
    let mut q = id.to_be_bytes().to_vec();
    q.extend([1, 0, 0, 1, 0, 0, 0, 0, 0, 0]); // RD; 1 soru
    for label in name.split('.') {
        if label.is_empty() || label.len() > 63 {
            return None;
        }
        q.push(label.len() as u8);
        q.extend(label.as_bytes());
    }
    q.extend([0, 0, 16, 0, 1]); // TXT, IN
    Some(q)
}
fn skip_name(b: &[u8], mut i: usize) -> Option<usize> {
    loop {
        let n = *b.get(i)? as usize;
        if n == 0 {
            return Some(i + 1);
        }
        if n & 0xc0 == 0xc0 {
            return Some(i + 2);
        }
        i += 1 + n;
    }
}
/// DNS yanıtından TXT kayıtları (parçalar birleştirilmiş). Kimlik uyuşmazsa ya da hata kodu varsa None.
pub fn parse_txt(b: &[u8], id: u16) -> Option<Vec<String>> {
    if b.len() < 12 || u16::from_be_bytes([b[0], b[1]]) != id || b[2] & 0x80 == 0 || b[3] & 0x0f != 0 {
        return None;
    }
    let (qd, an) = (u16::from_be_bytes([b[4], b[5]]), u16::from_be_bytes([b[6], b[7]]));
    let mut i = 12;
    for _ in 0..qd {
        i = skip_name(b, i)? + 4;
    }
    let mut out = Vec::new();
    for _ in 0..an {
        i = skip_name(b, i)?;
        let h = b.get(i..i + 10)?;
        let (typ, len) = (u16::from_be_bytes([h[0], h[1]]), u16::from_be_bytes([h[8], h[9]]) as usize);
        let rd = b.get(i + 10..i + 10 + len)?;
        i += 10 + len;
        if typ != 16 {
            continue;
        }
        let (mut j, mut s) = (0, Vec::new());
        while j < rd.len() {
            let n = rd[j] as usize;
            s.extend(rd.get(j + 1..j + 1 + n)?);
            j += 1 + n;
        }
        out.push(String::from_utf8_lossy(&s).into_owned());
    }
    Some(out)
}
// shortcut: yalnız /etc/resolv.conf'taki ilk sunucuya UDP (TCP'ye düşme yok); dosya yoksa (Windows, iOS) BIMI atlanır ve simgeye
// düşülür. Bu platformlarda BIMI istenirse sistem çözücüsü API'si (ya da bir DNS sandığı) gerekir.
async fn system_txt(name: String) -> Option<Vec<String>> {
    let conf = std::fs::read_to_string("/etc/resolv.conf").ok()?;
    let ns: std::net::IpAddr = conf.lines().find_map(|l| l.trim().strip_prefix("nameserver")).and_then(|a| a.trim().split('%').next()?.parse().ok())?;
    let id = u16::from_be_bytes([random(2)[0], random(2)[1]]);
    let q = dns_query(&name, id)?;
    let sock = tokio::net::UdpSocket::bind(if ns.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" }).await.ok()?;
    sock.connect((ns, 53)).await.ok()?;
    sock.send(&q).await.ok()?;
    let mut buf = vec![0u8; 4096];
    let n = tokio::time::timeout(Duration::from_secs(3), sock.recv(&mut buf)).await.ok()?.ok()?;
    parse_txt(&buf[..n], id)
}

/// Yalnız https; yönlendirmeler burada izlenir ve her adım yeniden denetlenir (şema burada, adres safe_request'te).
async fn get_https(app: &App, url: &str, max_bytes: usize) -> Option<Vec<u8>> {
    let mut u = url.to_string();
    for _ in 0..=3 {
        if !re!(r"(?i)^https://").is_match(&u) {
            return None;
        }
        let mut r = Request::new("GET", u.clone());
        r.max_bytes = max_bytes;
        r.timeout = Duration::from_secs(8);
        r.headers = vec![("accept", "image/*".into())];
        let res = safe_request(app, r, None).await.ok()?;
        if let Some(loc) = res.header("location").filter(|_| (300..400).contains(&res.status)) {
            u = resolve_location(&u, loc)?;
            continue;
        }
        return (res.status == 200).then_some(res.body);
    }
    None
}

impl Avatars {
    fn files(app: &App) -> Vec<std::path::PathBuf> {
        let Some(dir) = app.opts.data_dir.as_ref().filter(|_| !app.demo) else { return vec![] };
        std::fs::read_dir(dir.join("avatars")).map(|r| r.flatten().map(|e| e.path()).collect()).unwrap_or_default()
    }
    /// Önbellek boyutu (bayt): veri klasöründe avatars/, yoksa bellek.
    pub fn cache_bytes(&self, app: &App) -> i64 {
        if app.opts.data_dir.is_some() && !app.demo {
            Self::files(app).iter().filter_map(|f| std::fs::metadata(f).ok()).map(|m| m.len() as i64).sum()
        } else {
            self.mem.guard().values().map(|v| v.len() as i64).sum()
        }
    }
    /// Önbelleği boşaltır (yeniden indirilebilir). -> silinen bayt
    pub fn clear_cache(&self, app: &App) -> i64 {
        let n = self.cache_bytes(app);
        for f in Self::files(app) {
            let _ = std::fs::remove_file(f);
        }
        self.mem.guard().clear();
        *self.contacts.guard() = None;
        n
    }
    fn file(app: &App, key: &str) -> Option<std::path::PathBuf> {
        let dir = app.opts.data_dir.as_ref().filter(|_| !app.demo)?;
        Some(dir.join("avatars").join(hex(&Sha256::digest(key.as_bytes()))))
    }
    fn read_cache(&self, app: &App, key: &str) -> Option<Option<Image>> {
        let raw = match Self::file(app, key) { Some(f) => std::fs::read(f).ok()?, None => self.mem.guard().get(key)?.clone() };
        let nl = raw.iter().position(|&c| c == b'\n')?;
        let head = String::from_utf8_lossy(&raw[..nl]).into_owned();
        let c = re!(r"^KAV1 (\S+) ([0-9]+)$").captures(&head)?;
        let typ = (&c[1] != "-").then(|| c[1].to_string());
        let at: i64 = c[2].parse().ok()?;
        if app.now() - at > if typ.is_some() { HIT_MS } else { MISS_MS } {
            return None;
        }
        Some(typ.map(|t| (t, raw[nl + 1..].to_vec())))
    }
    fn write_cache(&self, app: &App, key: &str, img: Option<&Image>) {
        let mut raw = format!("KAV1 {} {}\n", img.map(|i| i.0.as_str()).unwrap_or("-"), app.now()).into_bytes();
        if let Some(i) = img {
            raw.extend(&i.1);
        }
        let Some(f) = Self::file(app, key) else {
            self.mem.guard().insert(key.to_string(), raw);
            return;
        };
        let w = (|| -> std::io::Result<()> {
            let dir = f.parent().unwrap_or(&f);
            std::fs::create_dir_all(dir)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
            }
            std::fs::write(&f, &raw)
        })();
        if let Err(e) = w {
            app.log(&format!("avatar önbelleği yazılamadı: {:?}", e.kind()));
        }
    }
    /// Tek uçuş + önbellek: yoksa fn ile bulur; olumsuz sonuç da (daha kısa süre) saklanır.
    async fn cached<F: Future<Output = Option<Image>>>(&self, app: &App, key: &str, find: impl FnOnce() -> F) -> Option<Image> {
        if let Some(hit) = self.read_cache(app, key) {
            return hit;
        }
        let gate = self.gates.guard().entry(key.to_string()).or_default().clone();
        let _one = gate.lock().await;
        if let Some(hit) = self.read_cache(app, key) {
            return hit;
        }
        let img = find().await;
        self.write_cache(app, key, img.as_ref());
        self.gates.guard().remove(key);
        img
    }
}

/// Tüm Google hesaplarının kişileri -> e-posta -> fotoğraf adresi. Hata veren kaynak atlanır.
async fn load_contacts(app: &Arc<App>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for id in crate::oauth::google_accounts(app) {
        for (src, base) in [("connections", PEOPLE_CONNECTIONS), ("other", PEOPLE_OTHER)] {
            let r: Result<(), String> = async {
                let token = crate::oauth::access_token(app, id, false).await.map_err(|e| e.code.to_string())?;
                let mut page_token = String::new();
                for _ in 0..MAX_PAGES {
                    let url = if page_token.is_empty() { base.to_string() } else { format!("{base}&pageToken={}", enc_uri(&page_token)) };
                    let mut rq = Request::new("GET", url);
                    rq.headers = vec![("authorization", format!("Bearer {token}")), ("accept", "application/json".into())];
                    let res = request(app, rq).await.map_err(|e| e.code.to_string())?;
                    if res.status >= 300 {
                        return Err(format!("people_{}", res.status));
                    }
                    let d = res.json();
                    for p in d["connections"].as_array().into_iter().chain(d["otherContacts"].as_array()).flatten() {
                        let photo = p["photos"].as_array().and_then(|a| a.iter().find(|x| x["default"] != J::Bool(true) && x["url"].is_string())).and_then(|x| x["url"].as_str());
                        if let Some(url) = photo {
                            for e in p["emailAddresses"].as_array().into_iter().flatten() {
                                if let Some(v) = e["value"].as_str() {
                                    map.insert(v.to_lowercase(), url.to_string());
                                }
                            }
                        }
                    }
                    page_token = d["nextPageToken"].as_str().unwrap_or("").to_string();
                    if page_token.is_empty() {
                        break;
                    }
                }
                Ok(())
            }
            .await;
            if let Err(code) = r {
                app.log(&format!("google kişileri alınamadı (hesap {id}, {src}): {code}"));
            }
        }
    }
    map
}

async fn contact_photo(app: &Arc<App>, email: &str) -> Option<Image> {
    let a = &app.avatars;
    let stale = |a: &Avatars| a.contacts.guard().as_ref().is_none_or(|(at, _)| app.now() - at > CONTACTS_MS);
    if stale(a) {
        let _one = a.contacts_gate.lock().await;
        if stale(a) {
            let map = load_contacts(app).await;
            *a.contacts.guard() = Some((app.now(), map));
        }
    }
    let url = a.contacts.guard().as_ref().and_then(|(_, m)| m.get(email).cloned())?;
    // Fotoğraf yalnız Google'ın görsel sunucusundan alınır.
    if !re!(r"^https://[a-z0-9-]+\.googleusercontent\.com/").is_match(&url) {
        return None;
    }
    let body = get_https(app, &url, IMG_MAX).await?;
    Some((sniff(&body)?.to_string(), body))
}

async fn logo(app: &App, domain: &str) -> Option<Image> {
    let name = format!("default._bimi.{domain}");
    let records = match &app.opts.resolve_txt { Some(f) => f(name).await, None => system_txt(name).await };
    if let Some(l) = records.as_deref().and_then(bimi_location) {
        if let Some(svg) = get_https(app, &l, SVG_MAX).await {
            if std::str::from_utf8(&svg).is_ok_and(safe_svg) {
                return Some(("image/svg+xml".into(), svg));
            }
        }
    }
    for p in ["/apple-touch-icon.png", "/favicon.ico"] {
        if let Some(body) = get_https(app, &format!("https://{domain}{p}"), IMG_MAX).await {
            if let Some(t) = sniff(&body) {
                return Some((t.into(), body));
            }
        }
    }
    None
}

/// -> görsel ya da None (arayüz baş harfe düşer).
pub async fn get(app: &Arc<App>, email_raw: &str) -> Res<Option<Image>> {
    let email = email_raw.trim().to_lowercase();
    if email.encode_utf16().count() > 254 || !re!(crate::accounts::EMAIL).is_match(&email) {
        return Err(bad("email geçersiz"));
    }
    if app.demo {
        return Ok(None); // demo ağ kullanmaz
    }
    let s = crate::settings::get(app, &app.db())?;
    if truthy(&s["avatar_contacts"]) && !crate::oauth::google_accounts(app).is_empty() {
        if let Some(img) = app.avatars.cached(app, &format!("c:{email}"), || contact_photo(app, &email)).await {
            return Ok(Some(img));
        }
    }
    let Some(d) = logo_domain(&email).filter(|_| truthy(&s["avatar_logos"])) else { return Ok(None) };
    Ok(app.avatars.cached(app, &format!("d:{d}"), || logo(app, &d)).await)
}
