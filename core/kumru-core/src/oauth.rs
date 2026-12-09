// OAuth 2.0 ile hesap girişi: Microsoft cihaz kodu akışı, Google yetkilendirme kodu + PKCE (loopback), erişim anahtarı yenileme.
// Node karşılığı: src/oauth.js. Sözleşme: docs/API.md "OAuth (v0.3)".
// Uç adresleri SABİTTİR: kullanıcı girdisinden, ayarlardan ya da sunucu yanıtından adres kurulmaz. Her anahtar (cihaz kodu,
// yetkilendirme kodu, yenileme anahtarı, istemci sırrı) yalnız kendi sağlayıcısının buradaki ucuna gider; yönlendirme izlenmez.
// Erişim anahtarı YALNIZ bellekte durur; yenileme anahtarı hesap satırında şifreli (secret_enc).
use crate::accounts;
use crate::app::App;
use crate::db::*;
use crate::demo::SEED;
use crate::http::{form, Request};
use crate::secret::{decrypt, encrypt};
use crate::util::*;
use crate::{re, settings};
use rusqlite::params;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

pub const MS_DEVICE: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/devicecode";
pub const MS_TOKEN: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
pub const MS_SCOPE: &str = "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access";
pub const GOOGLE_AUTH: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GOOGLE_TOKEN: &str = "https://oauth2.googleapis.com/token";
// contacts.*: gönderen profil resimleri (avatar.rs, People API); openid email: mobil akışta adres id_token'dan okunur.
pub const GOOGLE_SCOPE: &str = "https://mail.google.com/ openid email https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly";
pub const GOOGLE_CALLBACK: &str = "/oauth/google/callback";

/// Google hesabının yetkilendirildiği istemci kimliği (settings tablosu; yenileme aynı istemciyle yapılır). Node: oauth.js CLIENT_KEY.
pub fn client_key(account_id: i64) -> String {
    format!("oauth_client:{account_id}")
}

/// Hazır Google istemcisi (depoda YOK): ortam KUMRU_GOOGLE_CLIENT_ID / KUMRU_GOOGLE_CLIENT_SECRET, yoksa veri klasöründe oauth.json
/// {"google": {"client_id", "client_secret"}}. Ayarlar'a girilen kimlik her zaman önce gelir. Node: loadGoogleDefault.
pub fn load_google_default(data_dir: Option<&std::path::Path>, env: impl Fn(&str) -> Option<String>) -> Option<(String, Option<String>)> {
    let (mut id, mut secret) = (env("KUMRU_GOOGLE_CLIENT_ID").unwrap_or_default(), env("KUMRU_GOOGLE_CLIENT_SECRET").unwrap_or_default());
    if id.is_empty() {
        if let Some(g) = data_dir.and_then(|d| std::fs::read(d.join("oauth.json")).ok()).and_then(|b| serde_json::from_slice::<J>(&b).ok()).map(|v| v["google"].clone()) {
            id = js_str(&g["client_id"]);
            secret = js_str(&g["client_secret"]);
        }
    }
    re!(r"^[\w.-]{1,200}$").is_match(&id).then(|| (id, Some(secret).filter(|s| !s.is_empty())))
}

const SKEW_MS: i64 = 5 * 60 * 1000; // erişim anahtarı bitmeden bu kadar önce yenilenir
const GOOGLE_FLOW_MS: i64 = 10 * 60 * 1000;
const MAX_FLOWS: usize = 20;

#[derive(Clone, Default)]
struct Target {
    account_id: Option<i64>,
    provider: String,
    email: String,
    name: String,
}
#[derive(Clone)]
struct Flow {
    id: String,
    kind: &'static str,
    state: &'static str, // pending | done | expired | declined | cancelled | error
    error: Option<(String, String)>,
    account_id: Option<i64>,
    target: Target,
    client_id: String,
    device_code: Option<String>,
    verifier: Option<String>,
    oauth_state: Option<String>,
    redirect_uri: String,
    interval: i64,
    next_poll: i64,
    exp: i64,
    /// Süren yoklama / hesap sınaması: ikinci istek atılmaz.
    busy: bool,
}
#[derive(Default)]
struct State {
    /// hesap -> (erişim anahtarı, bitiş anı)
    tokens: HashMap<i64, (String, i64)>,
    /// Yenilemesi reddedilen hesaplar: yeniden giriş yapılana dek sağlayıcıya istek atılmaz.
    dead: HashSet<i64>,
    flows: Vec<Flow>,
    /// Hesap başına yenileme sayacı (tek uçuş: bekleyen çağrı, önündeki yenileme bittiyse onun sonucunu kullanır).
    generation: HashMap<i64, u64>,
}
#[derive(Default)]
pub struct OAuth {
    st: Mutex<State>,
    refreshing: Mutex<HashMap<i64, Arc<tokio::sync::Mutex<()>>>>,
}

fn rand() -> String {
    b64url(&random(32))
}
/// Sağlayıcının hata kodu; açıklama metni dışarı verilmez.
fn err_code(v: &J) -> &str {
    v.as_str().filter(|s| re!(r"^[a-z_]{1,40}$").is_match(s)).unwrap_or("unknown")
}
fn reauth(message: &str) -> HttpError {
    err(401, "reauth_required", message)
}
const REAUTH: &str = "Giriş süresi dolmuş ya da izin geri alınmış. Hesaba yeniden giriş yapın.";
/// Geçici ağ hatası (Node: ECONNECTION): durum "connect_failed" sınıfına düşer, sonra yeniden denenir.
fn net_error() -> HttpError {
    err(502, "connect_failed", "Giriş sunucusuna ulaşılamadı")
}
fn provider(id: &str) -> Option<&'static J> {
    SEED["providers"].as_array()?.iter().find(|p| p["id"] == id)
}
fn kind_of(provider_id: &str) -> Option<&'static str> {
    match provider(provider_id)?["oauth"].as_str()? { "google" => Some("google"), "microsoft" => Some("microsoft"), _ => None }
}

struct Posted {
    ok: bool,
    status: u16,
    data: J,
}
/// Sabit uca form gönderir. Yanıt gövdesi günlüğe ya da hata iletisine yazılmaz.
async fn post(app: &App, url: &'static str, params: &[(&str, &str)]) -> Res<Posted> {
    let mut r = Request::new("POST", url);
    r.headers = vec![("content-type", "application/x-www-form-urlencoded".into()), ("accept", "application/json".into())];
    r.body = form(params);
    r.max_bytes = 256 * 1024;
    let res = crate::http::request(app, r).await.map_err(|_| net_error())?;
    // Yönlendirme izlenmez: 3xx hata sayılır (anahtar başka bir adrese taşınmaz).
    if (300..400).contains(&res.status) {
        return Err(net_error());
    }
    let data = Some(res.json()).filter(|d| d.is_object()).unwrap_or_else(|| json!({}));
    Ok(Posted { ok: res.status < 400 && data["error"].is_null(), status: res.status, data })
}

/// (client_id, client_secret?)
fn client(app: &App, kind: &str) -> Option<(String, Option<String>)> {
    let db = app.db();
    let s = settings::get(app, &db).ok()?;
    let id = gs(&s, if kind == "google" { "oauth_google_client_id" } else { "oauth_microsoft_client_id" }).to_string();
    if id.is_empty() {
        return if kind == "google" { app.google_default.clone() } else { None };
    }
    let secret = if kind == "google" { settings::google_secret(app, &db).ok().flatten().filter(|s| !s.is_empty()) } else { None };
    Some((id, secret))
}

/// Belirli bir Google istemci kimliğinin sırrı: yalnız o kimliğe ait bilinen sırsa (iOS istemcisinin sırrı yoktur).
fn google_secret_for(app: &App, id: &str) -> Option<String> {
    let db = app.db();
    let s = settings::get(app, &db).ok()?;
    if gs(&s, "oauth_google_client_id") == id {
        return settings::google_secret(app, &db).ok().flatten().filter(|s| !s.is_empty());
    }
    app.google_default.as_ref().filter(|d| d.0 == id).and_then(|d| d.1.clone())
}
fn stored_client(app: &App, account_id: i64) -> Option<String> {
    let r = row(&app.db(), "SELECT value FROM settings WHERE key = ?", [client_key(account_id)]).ok().flatten()?;
    serde_json::from_str::<J>(gs(&r, "value")).ok()?.as_str().map(String::from)
}
/// Bağlı Google OAuth hesapları (profil resimleri için People API; avatar.rs).
pub fn google_accounts(app: &App) -> Vec<i64> {
    rows(&app.db(), "SELECT id, provider FROM accounts WHERE auth = 'oauth'", []).unwrap_or_default().iter().filter(|a| kind_of(gs(a, "provider")) == Some("google")).map(|a| gi(a, "id")).collect()
}

/// loopback: istek bu makineden geldi mi (Google yalnız o zaman sunulur).
pub fn availability(app: &App, kind: &str, loopback: bool) -> J {
    let reason = if app.demo { Some("demo") } else if client(app, kind).is_none() { Some("no_client_id") } else if kind == "google" && !loopback { Some("not_loopback") } else { None };
    let message = reason.map(|r| match r {
        "demo" => "Demo kipinde hesap eklenmez.",
        "no_client_id" => "İstemci kimliği girilmemiş. Ayarlar > OAuth bölümüne kendi istemci kimliğinizi kaydedin.",
        _ => "Google ile giriş yalnız Kumru bu bilgisayarda (127.0.0.1 / localhost) açıkken yapılabilir. Ağdan ya da alan adıyla açılmış Kumru'da uygulama şifresi kullanın.",
    });
    json!({ "available": reason.is_none(), "reason": reason, "message": message, "flow": if kind == "google" { "redirect" } else { "device_code" },
        "providers": if kind == "google" { json!(["gmail"]) } else { json!(["outlook", "microsoft365"]) }, "setup": SEED["oauth_setup"][kind] })
}
fn require_available(app: &App, kind: &str, loopback: bool) -> Res<()> {
    let a = availability(app, kind, loopback);
    if truthy(&a["available"]) {
        return Ok(());
    }
    let mut e = err(409, "oauth_unavailable", a["message"].as_str().unwrap_or(""));
    e.extra = json!({ "reason": a["reason"] }).as_object().cloned().map(Box::new);
    Err(e)
}

impl OAuth {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// Hesap silinince bellekteki anahtarları unutur.
    pub fn forget(&self, account_id: i64) {
        let mut s = self.lock();
        s.tokens.remove(&account_id);
        s.dead.remove(&account_id);
    }
    fn remember(&self, app: &App, account_id: i64, tok: &J) -> String {
        let t = tok["access_token"].as_str().unwrap_or("").to_string();
        let secs = Some(js_num(&tok["expires_in"])).filter(|n| n.is_finite() && *n > 0.0).unwrap_or(3600.0);
        let mut s = self.lock();
        s.tokens.insert(account_id, (t.clone(), app.now() + (secs * 1000.0) as i64));
        *s.generation.entry(account_id).or_insert(0) += 1;
        t
    }
    fn flow<T>(&self, id: &str, f: impl FnOnce(&mut Flow) -> T) -> Option<T> {
        self.lock().flows.iter_mut().find(|x| x.id == id).map(f)
    }
}

fn end(f: &mut Flow, state: &'static str, error: Option<(&str, String)>) {
    f.state = state;
    f.error = error.map(|(c, m)| (c.to_string(), m));
    // artık gerekmeyen sırlar bellekten de atılır; state tek kullanımlıktır
    f.device_code = None;
    f.verifier = None;
    f.oauth_state = None;
}

async fn refresh(app: &Arc<App>, account_id: i64) -> Res<String> {
    loop {
        let a = row(&app.db(), "SELECT id, provider, secret_enc FROM accounts WHERE id = ? AND auth = 'oauth'", [account_id])?.ok_or_else(|| err(404, "no_account", "hesap yok"))?;
        let kind = kind_of(gs(&a, "provider"));
        let stored = kind.filter(|k| *k == "google").and_then(|_| stored_client(app, account_id)).map(|id| {
            let secret = google_secret_for(app, &id);
            (id, secret)
        });
        let (Some(kind), Some((client_id, secret))) = (kind, stored.or_else(|| kind.and_then(|k| client(app, k)))) else {
            return Err(reauth("Bu hesabın OAuth istemci kimliği ayarlardan silinmiş. Kimliği yeniden girin ya da hesaba yeniden giriş yapın."));
        };
        let rt = decrypt(&app.key, gs(&a, "secret_enc")).map_err(|_| reauth(REAUTH))?;
        let mut p = vec![("grant_type", "refresh_token"), ("refresh_token", rt.as_str()), ("client_id", client_id.as_str())];
        if let Some(s) = &secret {
            p.push(("client_secret", s));
        }
        let r = post(app, if kind == "google" { GOOGLE_TOKEN } else { MS_TOKEN }, &p).await?;
        // Bu sırada yeniden giriş yapıldıysa (secret_enc değişti) eski yanıt ne saklanır ne uygulanır: ret de başarı da yeni anahtarı ezmez.
        let now_enc = row(&app.db(), "SELECT secret_enc FROM accounts WHERE id = ?", [account_id])?.map(|x| gs(&x, "secret_enc").to_string());
        if now_enc.as_deref() != Some(gs(&a, "secret_enc")) {
            if let Some(t) = app.oauth.lock().tokens.get(&account_id).map(|t| t.0.clone()) {
                return Ok(t);
            }
            continue; // önbellekte yoksa yeni anahtarla doğrudan yenilenir
        }
        if !r.ok || !r.data["access_token"].is_string() {
            if r.status >= 500 || r.status == 429 || r.data["error"] == "temporarily_unavailable" {
                return Err(net_error()); // geçici: sonra yeniden denenir
            }
            // invalid_grant vb.: anahtar iptal edilmiş, süresi dolmuş ya da istemci değişmiş.
            {
                let mut s = app.oauth.lock();
                s.dead.insert(account_id);
                s.tokens.remove(&account_id);
            }
            app.log(&format!("oauth yenileme reddedildi (hesap {account_id}): {}", err_code(&r.data["error"])));
            return Err(reauth(REAUTH));
        }
        // Microsoft her yenilemede yeni bir yenileme anahtarı verir; eskisinin yerine o saklanır.
        if let Some(new_rt) = r.data["refresh_token"].as_str().filter(|s| !s.is_empty()) {
            exec(&app.db(), "UPDATE accounts SET secret_enc = ? WHERE id = ?", params![encrypt(&app.key, new_rt), account_id])?;
        }
        return Ok(app.oauth.remember(app, account_id, &r.data));
    }
}

/// Geçerli erişim anahtarı; bitmek üzereyse (ya da force) yeniler. Aynı hesap için eşzamanlı çağrılar tek yenileme isteğini paylaşır.
pub async fn access_token(app: &Arc<App>, account_id: i64, force: bool) -> Res<String> {
    let cached = |force: bool| -> Option<Res<String>> {
        let s = app.oauth.lock();
        if let Some((t, exp)) = s.tokens.get(&account_id).filter(|_| !force) {
            if exp - SKEW_MS > app.now() {
                return Some(Ok(t.clone()));
            }
        }
        s.dead.contains(&account_id).then(|| Err(reauth(REAUTH)))
    };
    if let Some(r) = cached(force) {
        return r;
    }
    let gen = app.oauth.lock().generation.get(&account_id).copied().unwrap_or(0);
    let gate = app.oauth.refreshing.guard().entry(account_id).or_default().clone();
    let _one = gate.lock().await;
    // Beklerken başka bir çağrı yeniledi (ya da reddedildi): onun sonucu paylaşılır.
    let moved = app.oauth.lock().generation.get(&account_id).copied().unwrap_or(0) != gen;
    if let Some(r) = cached(force && !moved) {
        return r;
    }
    refresh(app, account_id).await
}

/// Yeni hesap: {provider?, email, name?}; yeniden giriş: {account_id} (hesap silinmez, yerel veri kalır).
fn target(app: &App, kind: &str, body: &Obj) -> Res<Target> {
    let db = app.db();
    if !g(body, "account_id").is_null() {
        let a = match safe_int(g(body, "account_id")) { Some(i) => row(&db, "SELECT * FROM accounts WHERE id = ?", [i])?, None => None }.ok_or_else(|| err(404, "not_found", "hesap yok"))?;
        if kind_of(gs(&a, "provider")) != Some(kind) {
            return Err(bad("Bu hesabın sağlayıcısı bu giriş türünü desteklemiyor"));
        }
        return Ok(Target { account_id: Some(gi(&a, "id")), provider: gs(&a, "provider").into(), email: gs(&a, "username").into(), name: String::new() });
    }
    let pid = match g(body, "provider") { J::Null => if kind == "google" { "gmail" } else { "outlook" }, v => v.as_str().unwrap_or("") };
    if kind_of(pid) != Some(kind) {
        return Err(bad("provider bu giriş türüne uymuyor"));
    }
    let email = js_str(g(body, "email")).trim().to_string();
    if !re!(accounts::EMAIL).is_match(&email) {
        return Err(bad("E-posta adresi geçersiz"));
    }
    if exists(&db, "SELECT 1 FROM accounts WHERE lower(email) = lower(?)", [&email])? {
        return Err(err(409, "account_exists", "Bu adres zaten ekli"));
    }
    let name = Some(js_str(g(body, "name"))).filter(|n| !n.is_empty()).unwrap_or_else(|| email.split('@').next().unwrap_or("").to_string());
    Ok(Target { account_id: None, provider: pid.into(), email, name: cut(&name.replace(['\r', '\n'], " "), 100).to_string() })
}

fn new_flow(app: &App, mut flow: Flow) -> Res<Flow> {
    let now = app.now();
    let mut s = app.oauth.lock();
    for f in s.flows.iter_mut() {
        if f.state == "pending" && now >= f.exp {
            end(f, "expired", None); // terk edilmiş (yoklanmamış) akış sınıra sayılmaz
        }
    }
    s.flows.retain(|f| now <= f.exp + GOOGLE_FLOW_MS);
    if s.flows.iter().filter(|f| f.state == "pending").count() >= MAX_FLOWS {
        return Err(err(429, "too_many_flows", "Çok fazla bekleyen giriş var; birkaç dakika sonra yeniden deneyin"));
    }
    flow.id = rand();
    s.flows.push(flow.clone());
    Ok(flow)
}
fn blank(kind: &'static str, target: Target, client_id: String, exp: i64) -> Flow {
    Flow { id: String::new(), kind, state: "pending", error: None, account_id: None, target, client_id, device_code: None, verifier: None, oauth_state: None, redirect_uri: String::new(), interval: 0, next_poll: 0, exp, busy: false }
}

/// Anahtarlar alındı: IMAP/SMTP'yi erişim anahtarıyla sına, sonra hesabı oluştur ya da yeniden yetkilendir.
async fn finish(app: &Arc<App>, flow_id: &str, tok: &J) -> Res<()> {
    let fail = |code: &str, message: String| {
        app.oauth.flow(flow_id, |f| end(f, "error", Some((code, message))));
        Ok(())
    };
    let Some(rt) = tok["refresh_token"].as_str().filter(|s| !s.is_empty()) else {
        return fail("no_refresh_token", "Sağlayıcı kalıcı giriş anahtarı vermedi. İstemci kaydının türünü ve kapsamlarını denetleyin (Google: \"Masaüstü uygulaması\"; Microsoft: offline_access).".into());
    };
    let Some((t, kind, client_id)) = app.oauth.flow(flow_id, |f| (f.target.clone(), f.kind, f.client_id.clone())) else { return Ok(()) };
    let base: Option<Obj> = match t.account_id {
        Some(id) => row(&app.db(), "SELECT * FROM accounts WHERE id = ?", [id])?,
        None => provider(&t.provider).map(|p| json!({ "imap_host": p["imap"]["host"], "imap_port": p["imap"]["port"], "imap_security": p["imap"]["security"],
            "smtp_host": p["smtp"]["host"], "smtp_port": p["smtp"]["port"], "smtp_security": p["smtp"]["security"] }).as_object().cloned().unwrap_or_default()),
    };
    let Some(base) = base else { return fail("not_found", "Hesap bu sırada silinmiş".into()) };
    let mut c = Obj::new();
    for k in ["imap_host", "imap_port", "imap_security", "smtp_host", "smtp_port", "smtp_security"] {
        c.insert(k.into(), base[k].clone());
    }
    c.insert("username".into(), json!(t.email));
    // Girilen adres IMAP kullanıcı adıdır; tarayıcıda başka bir hesapla giriş yapıldıysa posta sunucusu anahtarı reddeder.
    let (r, ok, is_gmail) = accounts::probe(app, &c, kumru_mail::Auth::XOAuth2(tok["access_token"].as_str().unwrap_or("").to_string())).await?;
    if app.oauth.flow(flow_id, |f| f.state != "pending").unwrap_or(true) {
        return Ok(()); // sınama sürerken iptal edildi
    }
    if !ok {
        let bad = if truthy(&r["imap"]["ok"]) { &r["smtp"] } else { &r["imap"] };
        if bad["code"] != "auth_failed" {
            return fail(bad["code"].as_str().unwrap_or("unknown"), bad["message"].as_str().unwrap_or("").to_string());
        }
        if truthy(&r["imap"]["ok"]) {
            return fail("smtp_auth_failed", "IMAP girişi başarılı ama SMTP girişi reddedildi. Hesabınızda ya da kurumunuzda SMTP ile gönderim (SMTP AUTH) kapalı olabilir.".into());
        }
        return fail("account_mismatch", format!("Posta sunucusu bu girişi {} için kabul etmedi. Tarayıcıda başka bir hesapla giriş yapılmış ya da hesapta IMAP erişimi kapalı olabilir.", t.email));
    }
    let id = {
        let db = app.db();
        match t.account_id {
            Some(id) => {
                exec(&db, "UPDATE accounts SET auth = 'oauth', secret_enc = ?, is_gmail = ? WHERE id = ?", params![encrypt(&app.key, rt), is_gmail, id])?;
                id
            }
            None => {
                if exists(&db, "SELECT 1 FROM accounts WHERE lower(email) = lower(?)", [&t.email])? {
                    drop(db);
                    return fail("account_exists", "Bu adres zaten ekli".into());
                }
                c.extend(json!({ "provider": t.provider, "email": t.email, "name": t.name, "password": rt, "auth": "oauth" }).as_object().cloned().unwrap_or_default());
                accounts::insert_account(app, &db, &c, is_gmail)?
            }
        }
    };
    if kind == "google" {
        exec(&app.db(), "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![client_key(id), json!(client_id).to_string()])?;
    }
    app.oauth.lock().dead.remove(&id);
    app.oauth.remember(app, id, tok);
    app.oauth.flow(flow_id, |f| {
        f.account_id = Some(id);
        end(f, "done", None);
    });
    accounts::restart_backend(app, id).await; // yeni hesapta ilk eşitleme, yeniden girişte taze anahtarla yeniden bağlanma
    app.emit(&app.db(), "accounts", json!({}));
    Ok(())
}

pub async fn microsoft_start(app: &Arc<App>, body: &Obj) -> Res<J> {
    require_available(app, "microsoft", true)?;
    let t = target(app, "microsoft", body)?;
    let (client_id, _) = client(app, "microsoft").ok_or_else(|| internal("istemci kimliği yok"))?;
    let r = post(app, MS_DEVICE, &[("client_id", &client_id), ("scope", MS_SCOPE)]).await.map_err(|_| err(502, "oauth_failed", "Microsoft giriş sunucusuna ulaşılamadı."))?;
    let d = &r.data;
    if !r.ok || !d["device_code"].is_string() || !d["user_code"].is_string() || !d["verification_uri"].as_str().is_some_and(|u| u.starts_with("https://")) {
        return Err(err(502, "oauth_failed", format!("Microsoft girişi başlatılamadı ({}). İstemci kimliğini ve uygulama kaydında \"genel istemci akışları\"nın açık olduğunu denetleyin.", err_code(&d["error"]))));
    }
    let num = |v: &J, def: i64, lo: i64, hi: i64| Some(js_num(v)).filter(|n| n.is_finite() && *n != 0.0).map(|n| n as i64).unwrap_or(def).clamp(lo, hi);
    let (interval, expires) = (num(&d["interval"], 5, 1, 60), num(&d["expires_in"], 900, 60, 1800));
    let now = app.now();
    let email = t.email.clone();
    let mut f = blank("microsoft", t, client_id, now + expires * 1000);
    f.device_code = d["device_code"].as_str().map(String::from);
    f.interval = interval;
    f.next_poll = now + interval * 1000;
    let f = new_flow(app, f)?;
    Ok(json!({ "flow_id": f.id, "state": "pending", "user_code": d["user_code"], "verification_uri": d["verification_uri"], "expires_in": expires, "interval": interval, "email": email }))
}

// Cihaz kodu yoklaması arayüzün durum sorgusuyla ilerler (arka plan zamanlayıcısı yok); sağlayıcıya en çok "interval" saniyede bir gidilir.
async fn advance(app: &Arc<App>, id: &str) {
    let now = app.now();
    let go = app.oauth.flow(id, |f| {
        if f.busy || f.state != "pending" {
            return None;
        }
        if now >= f.exp {
            end(f, "expired", None);
            return None;
        }
        if f.kind != "microsoft" || now < f.next_poll {
            return None;
        }
        f.busy = true;
        Some((f.client_id.clone(), f.device_code.clone().unwrap_or_default()))
    });
    let Some(Some((client_id, device_code))) = go else { return };
    let r: Res<()> = async {
        let r = post(app, MS_TOKEN, &[("grant_type", "urn:ietf:params:oauth:grant-type:device_code"), ("client_id", &client_id), ("device_code", &device_code)]).await?;
        if app.oauth.flow(id, |f| f.state != "pending").unwrap_or(true) {
            return Ok(()); // yoklama sürerken iptal edildi
        }
        if r.ok && r.data["access_token"].is_string() {
            return finish(app, id, &r.data).await;
        }
        let e = r.data["error"].as_str().unwrap_or("").to_string();
        let now = app.now();
        app.oauth.flow(id, |f| {
            if e == "slow_down" {
                f.interval = (f.interval + 5).clamp(1, 120); // RFC 8628 §3.5
            }
            if e == "authorization_pending" || e == "slow_down" || r.status >= 500 {
                f.next_poll = now + f.interval * 1000;
            } else if e == "authorization_declined" || e == "access_denied" {
                end(f, "declined", None);
            } else if e == "expired_token" {
                end(f, "expired", None);
            } else {
                end(f, "error", Some(("oauth_failed", format!("Microsoft girişi tamamlanamadı ({}).", err_code(&r.data["error"])))));
            }
        });
        Ok(())
    }
    .await;
    let now = app.now();
    app.oauth.flow(id, |f| {
        f.busy = false;
        if let Err(e) = &r {
            if e.code == "connect_failed" {
                f.next_poll = now + f.interval * 1000; // ağ hatası: sonraki aralıkta yeniden
            } else if f.state == "pending" {
                end(f, "error", Some(("internal", "Giriş tamamlanırken beklenmeyen bir hata oluştu.".into())));
            }
        }
    });
    if let Err(e) = &r {
        if e.code != "connect_failed" {
            app.log(&format!("oauth akış hatası: {}", e.code));
        }
    }
}

fn flow_view(app: &App, id: &str) -> Res<J> {
    let f = app.oauth.flow(id, |f| f.clone()).ok_or_else(|| err(404, "not_found", "Böyle bir giriş akışı yok ya da süresi çoktan doldu"))?;
    let mut o = json!({ "flow_id": f.id, "kind": f.kind, "state": f.state, "expires_in": ((f.exp - app.now()) as f64 / 1000.0).ceil().max(0.0) as i64 }).as_object().cloned().unwrap_or_default();
    if f.kind == "microsoft" {
        o.insert("interval".into(), json!(f.interval));
    }
    o.insert("error".into(), f.error.map(|(c, m)| json!({ "code": c, "message": m })).unwrap_or(J::Null));
    if let (true, Some(aid)) = (f.state == "done", f.account_id) {
        if let Some(a) = row(&app.db(), "SELECT * FROM accounts WHERE id = ?", [aid])? {
            o.insert("account".into(), accounts::view(app, &a));
            o.insert("reauthorized".into(), json!(f.target.account_id.is_some()));
        }
    }
    Ok(J::Object(o))
}
pub async fn flow_status(app: &Arc<App>, id: &str) -> Res<J> {
    flow_view(app, id)?;
    advance(app, id).await;
    flow_view(app, id)
}
pub fn cancel(app: &App, id: &str) -> Res<J> {
    app.oauth.flow(id, |f| {
        if f.state == "pending" {
            end(f, "cancelled", None);
        }
    });
    flow_view(app, id)
}

/// loopback_base: sunucunun KENDİ dinlediği loopback adresi (istekten alınmaz).
pub fn google_start(app: &App, body: &Obj, loopback_base: Option<&str>) -> Res<J> {
    require_available(app, "google", loopback_base.is_some())?;
    let t = target(app, "google", body)?;
    let (client_id, _) = client(app, "google").ok_or_else(|| internal("istemci kimliği yok"))?;
    let (verifier, oauth_state) = (rand(), rand());
    let email = t.email.clone();
    let mut f = blank("google", t, client_id.clone(), app.now() + GOOGLE_FLOW_MS);
    f.verifier = Some(verifier.clone());
    f.oauth_state = Some(oauth_state.clone());
    f.redirect_uri = format!("{}{GOOGLE_CALLBACK}", loopback_base.unwrap_or(""));
    let f = new_flow(app, f)?;
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    // Daha önce izin verilmiş hesapta Google yenileme anahtarını yalnız açık onayla yeniden verir (access_type, prompt).
    let q = form(&[("client_id", &client_id), ("redirect_uri", &f.redirect_uri), ("response_type", "code"), ("scope", GOOGLE_SCOPE), ("state", &oauth_state),
        ("code_challenge", &challenge), ("code_challenge_method", "S256"), ("login_hint", &email), ("access_type", "offline"), ("prompt", "consent")]);
    Ok(json!({ "flow_id": f.id, "state": "pending", "auth_url": format!("{GOOGLE_AUTH}?{}", String::from_utf8_lossy(&q)), "expires_in": GOOGLE_FLOW_MS / 1000, "email": email }))
}

/// Google'ın tarayıcıyı geri gönderdiği uç. Çerezsiz çalışır: güvenlik tek kullanımlık state + PKCE + loopback (server.rs).
/// -> akış başarıyla bitti mi
pub async fn google_callback(app: &Arc<App>, query: &[(String, String)]) -> bool {
    let q = |k: &str| query.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).unwrap_or("");
    let state = q("state");
    let now = app.now();
    // state tek kullanımlık: hata olsa da ikinci kez kabul edilmez.
    let found = {
        let mut s = app.oauth.lock();
        s.flows.iter_mut().find(|f| !state.is_empty() && f.oauth_state.as_deref() == Some(state)).map(|f| {
            f.oauth_state = None;
            if f.state != "pending" {
                return None;
            }
            if now >= f.exp {
                end(f, "expired", None);
                return None;
            }
            let code = q("code");
            if !q("error").is_empty() || code.is_empty() {
                if q("error") == "access_denied" {
                    end(f, "declined", None);
                } else {
                    end(f, "error", Some(("oauth_failed", format!("Google girişi tamamlanamadı ({}).", err_code(&json!(q("error")))))));
                }
                return None;
            }
            f.busy = true;
            Some((f.id.clone(), f.client_id.clone(), f.verifier.clone().unwrap_or_default(), f.redirect_uri.clone(), code.to_string()))
        })
    };
    let Some(Some((id, client_id, verifier, redirect_uri, code))) = found else { return false };
    let r: Res<()> = async {
        let secret = google_secret_for(app, &client_id);
        let mut p = vec![("grant_type", "authorization_code"), ("code", code.as_str()), ("code_verifier", verifier.as_str()), ("client_id", client_id.as_str()), ("redirect_uri", redirect_uri.as_str())];
        if let Some(s) = &secret {
            p.push(("client_secret", s));
        }
        let r = post(app, GOOGLE_TOKEN, &p).await?;
        if app.oauth.flow(&id, |f| f.state != "pending").unwrap_or(true) {
            return Ok(());
        }
        if !r.ok || !r.data["access_token"].is_string() {
            app.oauth.flow(&id, |f| end(f, "error", Some(("oauth_failed", format!("Google girişi tamamlanamadı ({}). İstemci kimliğini ve sırrını denetleyin.", err_code(&r.data["error"]))))));
            return Ok(());
        }
        finish(app, &id, &r.data).await
    }
    .await;
    if let Err(e) = &r {
        if e.code != "connect_failed" {
            app.log(&format!("oauth akış hatası: {}", e.code));
        }
    }
    app.oauth.flow(&id, |f| {
        f.busy = false;
        if let (Err(e), "pending") = (&r, f.state) {
            let net = e.code == "connect_failed";
            end(f, "error", Some((if net { "connect_failed" } else { "internal" }, if net { "Google giriş sunucusuna ulaşılamadı.".into() } else { "Giriş tamamlanırken beklenmeyen bir hata oluştu.".into() })));
        }
        f.state == "done"
    })
    .unwrap_or(false)
}

/// Mobil akış: uygulama Google'ın yetkilendirme kodunu sistem tarayıcısında PKCE ile kendisi aldı (yönlendirme tersine çevrilmiş
/// istemci kimliği şeması). Motor kodu sabit anahtar ucunda değiştirir, adresi id_token'dan okur, hesabı sınar ve ekler (ya da
/// {account_id} ile yeniden yetkilendirir). Yanıt akış görünümüdür (done | error). Node: googleExchange.
pub async fn google_exchange(app: &Arc<App>, body: &Obj) -> Res<J> {
    if app.demo {
        let mut e = err(409, "oauth_unavailable", "Demo kipinde hesap eklenmez.");
        e.extra = json!({ "reason": "demo" }).as_object().cloned().map(Box::new);
        return Err(e);
    }
    let client_id = js_str(g(body, "client_id"));
    let prefix = re!(r"^([0-9]{1,30}-[a-z0-9]{1,64})\.apps\.googleusercontent\.com$").captures(&client_id).map(|c| c[1].to_string()).ok_or_else(|| bad("client_id bir Google istemci kimliği olmalı"))?;
    let redirect = js_str(g(body, "redirect_uri"));
    if !redirect.starts_with(&format!("com.googleusercontent.apps.{prefix}:/")) || !re!(r"^[\w.-]+:/[\w/-]{0,100}$").is_match(&redirect) {
        return Err(bad("redirect_uri istemci kimliğinin tersine çevrilmiş şeması olmalı"));
    }
    let (code, verifier) = (js_str(g(body, "code")), js_str(g(body, "code_verifier")));
    if code.is_empty() || code.chars().count() > 2048 || !re!(r"^[A-Za-z0-9._~-]{43,128}$").is_match(&verifier) {
        return Err(bad("code ve code_verifier (43-128 karakter) gerekli"));
    }
    let secret = google_secret_for(app, &client_id);
    let mut p = vec![("grant_type", "authorization_code"), ("code", code.as_str()), ("code_verifier", verifier.as_str()), ("redirect_uri", redirect.as_str()), ("client_id", client_id.as_str())];
    if let Some(s) = &secret {
        p.push(("client_secret", s));
    }
    let r = post(app, GOOGLE_TOKEN, &p).await.map_err(|_| err(502, "oauth_failed", "Google giriş sunucusuna ulaşılamadı."))?;
    if !r.ok || !r.data["access_token"].is_string() {
        return Err(err(502, "oauth_failed", format!("Google girişi tamamlanamadı ({}).", err_code(&r.data["error"]))));
    }
    // id_token doğrudan Google'ın anahtar ucundan TLS ile geldi: imza denetimi gerekmez (OpenID Connect Core 3.1.3.7), aud yine sınanır.
    use base64::Engine;
    let claims: J = r.data["id_token"].as_str().and_then(|t| t.split('.').nth(1)).and_then(|p| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(p.trim_end_matches('=')).ok())
        .and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(J::Null);
    let email = claims["email"].as_str().unwrap_or("").to_string();
    if claims["aud"].as_str() != Some(client_id.as_str()) || email.is_empty() || claims["email_verified"] == json!(false) {
        return Err(err(502, "oauth_failed", "Google e-posta adresini vermedi (\"openid email\" kapsamlarını isteyin)."));
    }
    let mut tb = Obj::new();
    if g(body, "account_id").is_null() {
        tb.insert("email".into(), json!(email));
        tb.insert("name".into(), json!(claims["name"].as_str().unwrap_or("")));
    } else {
        tb.insert("account_id".into(), g(body, "account_id").clone());
    }
    let t = target(app, "google", &tb)?;
    if t.email.to_lowercase() != email.to_lowercase() {
        return Err(err(409, "account_mismatch", format!("Google'da {email} ile giriş yapıldı; bu hesap {}.", t.email)));
    }
    let f = new_flow(app, blank("google", t, client_id, app.now() + GOOGLE_FLOW_MS))?;
    if let Err(e) = finish(app, &f.id, &r.data).await {
        app.log(&format!("oauth akış hatası: {}", e.code));
        app.oauth.flow(&f.id, |f| {
            if f.state == "pending" {
                end(f, "error", Some(("internal", "Giriş tamamlanırken beklenmeyen bir hata oluştu.".into())));
            }
        });
    }
    flow_view(app, &f.id)
}
