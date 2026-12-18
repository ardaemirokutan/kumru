//! OAuth akışları (Node `test/unit/oauth.test.js` senaryolarının bu motora karşı karşılığı). Ağ yok: `AppOptions.fetch` taklidi
//! sağlayıcı uçlarını, `AppOptions.probe` taklidi posta sunucusu sınamasını yanıtlar; arka uçlar başlatılmaz. Anahtarlar uydurmadır.
use kumru_core::app::{App, AppOptions};
use kumru_core::db::{exec, row};
use kumru_core::http::{Fetch, NetError, Request, Response};
use kumru_core::oauth::{access_token, GOOGLE_TOKEN, MS_DEVICE, MS_TOKEN};
use kumru_core::secret::{decrypt, encrypt};
use kumru_core::server::{serve, Server, ServerOptions};
use kumru_core::util::*;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

type Params = BTreeMap<String, String>;
type Calls = Arc<Mutex<Vec<(String, Params)>>>;
type Handler = Arc<dyn Fn(&str, &Params) -> (u16, J) + Send + Sync>;

fn parse_form(body: &[u8]) -> Params {
    String::from_utf8_lossy(body)
        .split('&')
        .filter(|s| !s.is_empty())
        .map(|kv| {
            let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
            (dec_uri(&k.replace('+', " ")).unwrap_or_default(), dec_uri(&v.replace('+', " ")).unwrap_or_default())
        })
        .collect()
}
/// Sağlayıcı taklidi: her çağrı kaydedilir; yanıt `delay_ms` sonra döner (eşzamanlılık sınamaları için).
fn fake(handler: Handler, delay_ms: u64) -> (Fetch, Calls) {
    let calls: Calls = Default::default();
    let c = calls.clone();
    let f: Fetch = Arc::new(move |r: Request| {
        let p = parse_form(&r.body);
        c.lock().unwrap().push((r.url.clone(), p.clone()));
        let (status, body) = handler(&r.url, &p);
        Box::pin(async move {
            if delay_ms > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
            }
            Ok::<_, NetError>(Response { status, headers: vec![], body: serde_json::to_vec(&body).unwrap() })
        })
    });
    (f, calls)
}
fn clock() -> Arc<AtomicI64> {
    Arc::new(AtomicI64::new(1_800_000_000_000))
}
fn add(c: &AtomicI64, secs: i64) {
    c.fetch_add(secs * 1000, Ordering::SeqCst);
}
/// Sınama taklidi: gördüğü (kullanıcı adı, imap sunucusu, erişim anahtarı) kaydedilir; yanıt `result`tan.
type Probed = Arc<Mutex<Vec<(String, String, String)>>>;
fn app_with(fetch: Fetch, c: &Arc<AtomicI64>, result: Arc<Mutex<J>>) -> (Arc<App>, Probed) {
    let probed: Probed = Default::default();
    let (p2, c2) = (probed.clone(), c.clone());
    let app = App::create(AppOptions {
        quiet: true,
        no_backends: true,
        fetch: Some(fetch),
        now: Some(Arc::new(move || c2.load(Ordering::SeqCst))),
        probe: Some(Arc::new(move |cfg: &Obj, auth: &kumru_mail::Auth| {
            let tok = match auth {
                kumru_mail::Auth::XOAuth2(t) => t.clone(),
                kumru_mail::Auth::Password(_) => "SIFRE".into(),
            };
            p2.lock().unwrap().push((gs(cfg, "username").into(), gs(cfg, "imap_host").into(), tok));
            result.lock().unwrap().clone()
        })),
        ..Default::default()
    })
    .expect("uygulama");
    (app, probed)
}
fn ok_probe() -> Arc<Mutex<J>> {
    Arc::new(Mutex::new(json!({ "ok": true, "imap": { "ok": true }, "smtp": { "ok": true }, "is_gmail": false })))
}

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
}
struct S {
    srv: Server,
    cookie: String,
}
async fn raw(srv: &Server, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Out {
    let mut s = tokio::net::TcpStream::connect(srv.addr).await.expect("bağlan");
    let mut req = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n", body.len());
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        req.push_str(&format!("Host: {}\r\n", srv.addr));
    }
    for (k, v) in headers {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    s.write_all(format!("{req}\r\n{body}").as_bytes()).await.expect("yaz");
    let mut r = Vec::new();
    s.read_to_end(&mut r).await.expect("oku");
    let cut = r.windows(4).position(|w| w == b"\r\n\r\n").expect("başlık sonu");
    let raw_head = String::from_utf8_lossy(&r[..cut]).into_owned();
    let head = raw_head.to_lowercase();
    let status = head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("durum");
    Out { status, head, raw_head, body: r[cut + 4..].to_vec() }
}
impl S {
    async fn new(app: &Arc<App>, allowed: Vec<String>) -> S {
        let dir = std::env::temp_dir().join(format!("kumru-oauth-web-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("index.html"), "x").unwrap();
        let srv = serve(app.clone(), ServerOptions { port: 0, web_dir: dir, allowed_hosts: allowed, ..Default::default() }).await.expect("sunucu");
        let o = srv.origin();
        let r = raw(&srv, "POST", "/api/login", &[("Origin", &o), ("Content-Type", "application/json")], &format!("{{\"key\":\"{}\"}}", srv.launch_key)).await;
        let cookie = r.raw_head.lines().find_map(|l| l.strip_prefix("set-cookie: ")).and_then(|c| c.split(';').next()).unwrap_or("").to_string();
        assert!(!cookie.is_empty(), "giriş: {}", r.text());
        S { srv, cookie }
    }
    async fn req(&self, method: &str, path: &str, body: J) -> Out {
        let o = self.srv.origin();
        let b = if body.is_null() { String::new() } else { body.to_string() };
        raw(&self.srv, method, path, &[("Origin", &o), ("Cookie", &self.cookie), ("Content-Type", "application/json")], &b).await
    }
    async fn get(&self, path: &str) -> Out {
        self.req("GET", path, J::Null).await
    }
    async fn post(&self, path: &str, body: J) -> Out {
        self.req("POST", path, body).await
    }
}

fn db_text(app: &App) -> String {
    let db = app.db();
    let mut out = String::new();
    for t in ["settings", "accounts"] {
        let mut st = db.prepare(&format!("SELECT * FROM {t}")).unwrap();
        let n = st.column_count();
        let mut rows = st.query([]).unwrap();
        while let Some(r) = rows.next().unwrap() {
            for i in 0..n {
                if let Ok(v) = r.get::<_, String>(i) {
                    out.push_str(&v);
                    out.push('|');
                }
            }
        }
    }
    out
}
fn secret_of(app: &App, id: i64) -> String {
    let r = row(&app.db(), "SELECT secret_enc FROM accounts WHERE id = ?", [id]).unwrap().unwrap();
    decrypt(&app.key, gs(&r, "secret_enc")).unwrap()
}
fn token_calls(calls: &Calls) -> usize {
    calls.lock().unwrap().iter().filter(|(u, _)| u == MS_TOKEN).count()
}
fn device() -> (u16, J) {
    (200, json!({ "device_code": "DC-gizli", "user_code": "ABCD-1234", "verification_uri": "https://login.microsoft.com/device", "expires_in": 900, "interval": 5, "message": "x" }))
}
fn tokens() -> (u16, J) {
    (200, json!({ "token_type": "Bearer", "expires_in": 3600, "access_token": "AT-gizli-1", "refresh_token": "RT-gizli-1" }))
}
/// OAuth hesabını doğrudan ekler (Node insertAccount(OAUTH_ACC)).
fn insert_oauth(app: &App, email: &str, provider: &str, rt: &str) -> i64 {
    let c = json!({ "name": "O", "email": email, "provider": provider, "imap_host": "127.0.0.1", "imap_port": 9, "imap_security": "tls",
        "smtp_host": "127.0.0.1", "smtp_port": 9, "smtp_security": "starttls", "username": email, "password": rt, "auth": "oauth" });
    kumru_core::accounts::insert_account(app, &app.db(), c.as_object().unwrap(), false).unwrap()
}

#[tokio::test]
async fn ayarlar_ve_durum() {
    let c = clock();
    let (f, _) = fake(Arc::new(|_, _| (500, json!({}))), 0);
    let (app, _) = app_with(f, &c, ok_probe());
    let s = &S::new(&app, vec![]).await;
    let st = s.get("/api/oauth/status").await.json();
    assert_eq!([&st["microsoft"]["available"], &st["microsoft"]["reason"], &st["google"]["reason"]], [&json!(false), &json!("no_client_id"), &json!("no_client_id")]);
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "a@example.com" })).await.json()["error"]["code"], "oauth_unavailable");
    let set = s.req("PATCH", "/api/settings", json!({ "oauth_microsoft_client_id": "ms-istemci", "oauth_google_client_id": "g-istemci.apps.example", "oauth_google_client_secret": "GOCSPX-cok-gizli" })).await.json();
    assert_eq!(set["oauth_google_has_secret"], true);
    assert!(!s.get("/api/settings").await.text().contains("GOCSPX-cok-gizli") && !db_text(&app).contains("GOCSPX-cok-gizli"));
    let st = s.get("/api/oauth/status").await.json();
    assert_eq!([&st["microsoft"]["available"], &st["google"]["available"], &st["google"]["flow"], &st["microsoft"]["flow"]], [&json!(true), &json!(true), &json!("redirect"), &json!("device_code")]);
    assert_eq!(s.post("/api/accounts", json!({ "provider": "outlook", "email": "a@example.com", "password": "x" })).await.json()["error"]["code"], "oauth_only");
}

#[tokio::test]
async fn microsoft_cihaz_kodu_basari() {
    let answers = Arc::new(Mutex::new(vec![device(), (400, json!({ "error": "authorization_pending" })), (400, json!({ "error": "slow_down" })), tokens()]));
    let a2 = answers.clone();
    let (f, calls) = fake(Arc::new(move |_, _| a2.lock().unwrap().remove(0)), 30);
    let c = clock();
    let (app, probed) = app_with(f, &c, ok_probe());
    let s = &S::new(&app, vec![]).await;
    s.req("PATCH", "/api/settings", json!({ "oauth_microsoft_client_id": "ms-istemci" })).await;
    let mut out = String::new();

    // Origin denetimi bu uçlarda da geçerli.
    let bad = raw(&s.srv, "POST", "/api/oauth/microsoft/start", &[("Origin", "https://kotu.example.net"), ("Cookie", &s.cookie), ("Content-Type", "application/json")], r#"{"email":"yeni@example.com"}"#).await;
    assert_eq!(bad.status, 403);
    assert_eq!(calls.lock().unwrap().len(), 0);

    let r = s.post("/api/oauth/microsoft/start", json!({ "provider": "microsoft365", "email": "yeni@example.com", "name": "Yeni" })).await;
    out += &r.text();
    let start = r.json();
    assert_eq!([&start["state"], &start["user_code"], &start["expires_in"], &start["interval"]], [&json!("pending"), &json!("ABCD-1234"), &json!(900), &json!(5)]);
    {
        let k = calls.lock().unwrap();
        assert_eq!(k[0].0, MS_DEVICE);
        assert_eq!(k[0].1, Params::from([("client_id".into(), "ms-istemci".into()), ("scope".into(), "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access".into())]));
    }
    let path = format!("/api/oauth/flows/{}", start["flow_id"].as_str().unwrap());
    let poll = || async { s.get(&path).await };

    assert_eq!(poll().await.json()["state"], "pending");
    assert_eq!(token_calls(&calls), 0, "aralık dolmadan sağlayıcıya gidilmez");
    add(&c, 5);
    assert_eq!(poll().await.json()["state"], "pending");
    assert_eq!(token_calls(&calls), 1);
    assert_eq!(calls.lock().unwrap()[1].1["device_code"], "DC-gizli");
    poll().await;
    assert_eq!(token_calls(&calls), 1);
    add(&c, 5);
    let slow = poll().await.json();
    assert_eq!((slow["state"].clone(), slow["interval"].clone(), token_calls(&calls)), (json!("pending"), json!(10), 2));
    add(&c, 5);
    poll().await;
    assert_eq!(token_calls(&calls), 2, "slow_down sonrası uzayan aralığa uyulur");
    add(&c, 5);
    let (a, b) = tokio::join!(poll(), poll()); // eşzamanlı iki yoklama tek istek
    out += &a.text();
    let (a, b) = (a.json(), b.json());
    assert_eq!(token_calls(&calls), 3);
    // ikinci yoklama birincinin süren sınamasını görür: bekliyor ya da bitti
    assert_eq!(a["state"], "done", "{a}");
    assert!(b["state"] == "done" || b["state"] == "pending");
    assert_eq!(a["reauthorized"], false);
    assert_eq!([&a["account"]["email"], &a["account"]["provider"], &a["account"]["auth"], &a["account"]["name"], &a["account"]["smtp"]["host"]], [&json!("yeni@example.com"), &json!("microsoft365"), &json!("oauth"), &json!("Yeni"), &json!("smtp.office365.com")]);
    poll().await;
    assert_eq!(token_calls(&calls), 3, "biten akış yeniden yoklanmaz");

    // Sınama erişim anahtarıyla ve girilen adresle yapıldı.
    assert_eq!(probed.lock().unwrap()[0], ("yeni@example.com".into(), "outlook.office365.com".into(), "AT-gizli-1".into()));
    let id = gi(&row(&app.db(), "SELECT * FROM accounts WHERE email = ?", ["yeni@example.com"]).unwrap().unwrap(), "id");
    assert!(gs(&row(&app.db(), "SELECT secret_enc FROM accounts WHERE id = ?", [id]).unwrap().unwrap(), "secret_enc").starts_with("v1:"));
    assert_eq!(secret_of(&app, id), "RT-gizli-1");
    let accounts = s.get("/api/accounts").await.text();
    for secret in ["RT-gizli-1", "AT-gizli-1", "DC-gizli"] {
        assert!(!db_text(&app).contains(secret), "veritabanında düz {secret} yok");
        assert!(!out.contains(secret) && !accounts.contains(secret), "API yanıtında {secret} yok");
    }
    let urls: std::collections::BTreeSet<String> = calls.lock().unwrap().iter().map(|x| x.0.clone()).collect();
    assert_eq!(urls.into_iter().collect::<Vec<_>>(), vec![MS_DEVICE.to_string(), MS_TOKEN.to_string()]);
    assert_eq!(access_token(&app, id, false).await.unwrap(), "AT-gizli-1", "ilk erişim anahtarı bellekte");
    assert_eq!(calls.lock().unwrap().len(), 4);
    assert_eq!(s.req("PATCH", &format!("/api/accounts/{id}"), json!({ "password": "x" })).await.json()["error"]["code"], "oauth_account");
    assert_eq!(s.req("PATCH", &format!("/api/accounts/{id}"), json!({ "name": "Ad" })).await.json()["account"]["name"], "Ad");
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "YENI@example.com" })).await.json()["error"]["code"], "account_exists");
}

#[tokio::test]
async fn microsoft_cihaz_kodu_hatalar() {
    let token = Arc::new(Mutex::new((400u16, json!({ "error": "authorization_pending" }))));
    let dev = Arc::new(Mutex::new(device()));
    let (t2, d2) = (token.clone(), dev.clone());
    let (f, calls) = fake(Arc::new(move |u, _| if u == MS_DEVICE { d2.lock().unwrap().clone() } else { t2.lock().unwrap().clone() }), 0);
    let c = clock();
    let probe = ok_probe();
    let (app, _) = app_with(f, &c, probe.clone());
    let s = &S::new(&app, vec![]).await;
    s.req("PATCH", "/api/settings", json!({ "oauth_microsoft_client_id": "ms-istemci" })).await;
    let start = || async { s.post("/api/oauth/microsoft/start", json!({ "email": "x@example.com" })).await.json()["flow_id"].as_str().unwrap().to_string() };
    let poll = |id: String| async move { s.get(&format!("/api/oauth/flows/{id}")).await };
    let set = |v: (u16, J)| *token.lock().unwrap() = v;
    let count = || kumru_core::db::int(&app.db(), "SELECT COUNT(*) FROM accounts", []).unwrap();
    let before = count();

    let f = start().await;
    add(&c, 901);
    let n = token_calls(&calls);
    assert_eq!(poll(f).await.json()["state"], "expired");
    assert_eq!(token_calls(&calls), n);
    let f = start().await;
    add(&c, 5);
    set((400, json!({ "error": "expired_token" })));
    assert_eq!(poll(f).await.json()["state"], "expired");
    let f = start().await;
    add(&c, 5);
    set((400, json!({ "error": "authorization_declined", "error_description": "AADSTS gizli-ayrinti" })));
    let d = poll(f).await;
    assert_eq!(d.json()["state"], "declined");
    assert!(!d.text().contains("gizli-ayrinti"), "sağlayıcının açıklama metni dışarı verilmez");
    // İptal: sonrasında yoklama yapılmaz.
    let f = start().await;
    set(tokens());
    assert_eq!(s.req("DELETE", &format!("/api/oauth/flows/{f}"), J::Null).await.json()["state"], "cancelled");
    add(&c, 5);
    let n = token_calls(&calls);
    assert_eq!(poll(f).await.json()["state"], "cancelled");
    assert_eq!(token_calls(&calls), n);
    assert_eq!(s.get("/api/oauth/flows/yok").await.status, 404);
    // 5xx: akış düşmez.
    let f = start().await;
    add(&c, 5);
    set((503, json!({})));
    assert_eq!(poll(f.clone()).await.json()["state"], "pending");
    // Başka hesapla giriş: IMAP reddeder.
    add(&c, 5);
    set(tokens());
    *probe.lock().unwrap() = json!({ "ok": false, "imap": { "ok": false, "code": "auth_failed", "message": "m" }, "smtp": { "ok": true }, "is_gmail": false });
    let r = poll(f).await.json();
    assert_eq!([&r["state"], &r["error"]["code"]], [&json!("error"), &json!("account_mismatch")]);
    assert!(r["error"]["message"].as_str().unwrap().contains("x@example.com"));
    // IMAP tamam, SMTP AUTH kapalı.
    let f = start().await;
    add(&c, 5);
    *probe.lock().unwrap() = json!({ "ok": false, "imap": { "ok": true }, "smtp": { "ok": false, "code": "auth_failed", "message": "m" }, "is_gmail": false });
    assert_eq!(poll(f).await.json()["error"]["code"], "smtp_auth_failed");
    // Yenileme anahtarı yoksa hesap kurulmaz.
    let f = start().await;
    add(&c, 5);
    *probe.lock().unwrap() = ok_probe().lock().unwrap().clone();
    set((200, json!({ "access_token": "AT", "expires_in": 3600 })));
    assert_eq!(poll(f).await.json()["error"]["code"], "no_refresh_token");
    assert_eq!(count(), before, "başarısız akışların hiçbiri hesap oluşturmadı");
    // Başlatma hataları.
    *dev.lock().unwrap() = (400, json!({ "error": "unauthorized_client" }));
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "y@example.com" })).await.status, 502);
    let mut d = device();
    d.1["verification_uri"] = json!("javascript:alert(1)");
    *dev.lock().unwrap() = d;
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "y@example.com" })).await.status, 502);
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "gecersiz" })).await.status, 400);
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "provider": "gmail", "email": "y@example.com" })).await.status, 400);
}

#[tokio::test]
async fn google_pkce_state_ve_loopback() {
    let token = Arc::new(Mutex::new((200u16, json!({ "access_token": "GAT-gizli", "refresh_token": "GRT-gizli", "expires_in": 3599 }))));
    let t2 = token.clone();
    let (f, calls) = fake(Arc::new(move |_, _| t2.lock().unwrap().clone()), 0);
    let c = clock();
    let (app, probed) = app_with(f, &c, ok_probe());
    let s = &S::new(&app, vec!["kumru.example.com".into()]).await;
    s.req("PATCH", "/api/settings", json!({ "oauth_google_client_id": "g-istemci", "oauth_google_client_secret": "GOCSPX-gizli" })).await;
    let cb = |q: String, hdr: Vec<(&'static str, &'static str)>| {
        let srv = &s.srv;
        async move { raw(srv, "GET", &format!("/oauth/google/callback?{q}"), &hdr, "").await }
    };
    let via_domain = |m: &'static str, p: String, body: &'static str| {
        let (srv, cookie) = (&s.srv, s.cookie.clone());
        async move { raw(srv, m, &p, &[("Host", "kumru.example.com"), ("Cookie", &cookie), ("Origin", "http://kumru.example.com"), ("Content-Type", "application/json")], body).await }
    };

    let far = via_domain("GET", "/api/oauth/status".into(), "").await.json();
    assert_eq!([&far["google"]["available"], &far["google"]["reason"]], [&json!(false), &json!("not_loopback")]);
    assert_eq!(via_domain("POST", "/api/oauth/google/start".into(), r#"{"email":"g@example.com"}"#).await.json()["error"]["reason"], "not_loopback");
    let o = s.srv.origin();
    let fwd = raw(&s.srv, "GET", "/api/oauth/status", &[("Origin", &o), ("Cookie", &s.cookie), ("X-Forwarded-For", "203.0.113.9")], "").await;
    assert_eq!(fwd.json()["google"]["reason"], "not_loopback");
    assert_eq!(s.get("/api/oauth/status").await.json()["google"]["available"], true);

    let start = s.post("/api/oauth/google/start", json!({ "email": "g@example.com" })).await.json();
    let url = start["auth_url"].as_str().unwrap().to_string();
    let (base, qs) = url.split_once('?').unwrap();
    assert_eq!(base, kumru_core::oauth::GOOGLE_AUTH);
    let q = parse_form(qs.as_bytes());
    assert_eq!([&q["client_id"], &q["response_type"], &q["scope"], &q["code_challenge_method"], &q["login_hint"], &q["access_type"], &q["prompt"]], ["g-istemci", "code", kumru_core::oauth::GOOGLE_SCOPE, "S256", "g@example.com", "offline", "consent"]);
    assert_eq!(q["redirect_uri"], format!("{}/oauth/google/callback", s.srv.origin()), "yönlendirme adresi sunucunun kendi loopback adresi");
    assert!(q["state"].len() >= 43 && q["code_challenge"].len() == 43);
    assert!(!url.contains("GOCSPX") && !start.to_string().contains("verifier"));
    let flow = format!("/api/oauth/flows/{}", start["flow_id"].as_str().unwrap());
    let st = q["state"].clone();
    let qs = |state: &str, code: &str| format!("state={}&code={}", enc_uri(state), enc_uri(code));

    // Loopback dışı: reddedilir ve state harcanmaz.
    assert_eq!(via_domain("GET", format!("/oauth/google/callback?{}", qs(&st, "KOD")), "").await.status, 403);
    assert_eq!(cb(qs(&st, "KOD"), vec![("X-Forwarded-For", "203.0.113.9")]).await.status, 403);
    assert_eq!(cb(qs("yanlis", "KOD"), vec![]).await.status, 400);
    assert_eq!(cb("code=KOD".into(), vec![]).await.status, 400);
    assert_eq!(calls.lock().unwrap().len(), 0);
    assert_eq!(s.get(&flow).await.json()["state"], "pending");

    let ok = cb(qs(&st, "KOD-gizli"), vec![]).await;
    assert_eq!(ok.status, 200);
    assert!(ok.head.contains("content-type: text/html"));
    assert!(ok.head.contains("cache-control: no-store"), "kod ve state taşıyan yanıt önbelleğe alınmaz");
    let page = ok.text();
    assert!(!page.contains("KOD-gizli") && !page.contains(&st) && !page.to_lowercase().contains("<script"));
    {
        let k = calls.lock().unwrap();
        assert_eq!(k.len(), 1);
        let (u, p) = &k[0];
        assert_eq!(u, GOOGLE_TOKEN);
        assert_eq!([&p["grant_type"], &p["code"], &p["client_id"], &p["client_secret"], &p["redirect_uri"]], ["authorization_code", "KOD-gizli", "g-istemci", "GOCSPX-gizli", &q["redirect_uri"]]);
        assert_eq!(b64url(&Sha256::digest(p["code_verifier"].as_bytes())), q["code_challenge"], "PKCE: doğrulayıcı sunucuda, özeti adreste");
    }
    let done = s.get(&flow).await.json();
    assert_eq!([&done["state"], &done["account"]["email"], &done["account"]["provider"], &done["account"]["auth"], &done["error"]], [&json!("done"), &json!("g@example.com"), &json!("gmail"), &json!("oauth"), &J::Null]);
    assert_eq!(probed.lock().unwrap()[0], ("g@example.com".into(), "imap.gmail.com".into(), "GAT-gizli".into()));
    assert!(!db_text(&app).contains("GRT-gizli") && !db_text(&app).contains("GAT-gizli"));
    assert_eq!(cb(qs(&st, "KOD-gizli"), vec![]).await.status, 400, "aynı state ikinci kez");
    assert_eq!(calls.lock().unwrap().len(), 1);

    // Ret, süre dolması, takas reddi.
    let g2 = || async {
        let j = s.post("/api/oauth/google/start", json!({ "email": "g2@example.com" })).await.json();
        let st = parse_form(j["auth_url"].as_str().unwrap().split_once('?').unwrap().1.as_bytes())["state"].clone();
        (format!("/api/oauth/flows/{}", j["flow_id"].as_str().unwrap()), st)
    };
    let (fl, st) = g2().await;
    assert_eq!(cb(format!("state={}&error=access_denied", enc_uri(&st)), vec![]).await.status, 400);
    assert_eq!(s.get(&fl).await.json()["state"], "declined");
    assert_eq!(cb(qs(&st, "K"), vec![]).await.status, 400, "hata dönüşü de state'i harcar");
    let (fl, st) = g2().await;
    add(&c, 601);
    assert_eq!(cb(qs(&st, "K"), vec![]).await.status, 400);
    assert_eq!(s.get(&fl).await.json()["state"], "expired");
    let (fl, st) = g2().await;
    *token.lock().unwrap() = (400, json!({ "error": "invalid_grant", "error_description": "gizli-ayrinti" }));
    assert_eq!(cb(qs(&st, "K"), vec![]).await.status, 400);
    let bad = s.get(&fl).await;
    assert_eq!([&bad.json()["state"], &bad.json()["error"]["code"]], [&json!("error"), &json!("oauth_failed")]);
    assert!(!bad.text().contains("gizli-ayrinti"));
    let k = calls.lock().unwrap();
    assert_eq!(k.len(), 2);
    assert!(k.iter().all(|x| x.0 == GOOGLE_TOKEN), "istemci sırrı ve kodlar yalnız Google'ın sabit ucuna gider");
}

#[tokio::test]
async fn google_onceden_izinli_hesap_yenileme_anahtari_alir() {
    // Google izni hatırlıyor: yenileme anahtarını yalnız access_type=offline + prompt=consent ile yeniden verir.
    let c = clock();
    let auth: Arc<Mutex<Params>> = Default::default();
    let a2 = auth.clone();
    let (f, _) = fake(
        Arc::new(move |_, _| {
            let a = a2.lock().unwrap();
            let mut t = json!({ "access_token": "GAT", "expires_in": 3599 });
            if a.get("access_type").map(String::as_str) == Some("offline") && a.get("prompt").map(String::as_str) == Some("consent") {
                t["refresh_token"] = json!("GRT-yeni");
            }
            (200, t)
        }),
        0,
    );
    let (app, _) = app_with(f, &c, ok_probe());
    let s = &S::new(&app, vec![]).await;
    s.req("PATCH", "/api/settings", json!({ "oauth_google_client_id": "g-istemci" })).await;
    let start = s.post("/api/oauth/google/start", json!({ "email": "tekrar@example.com" })).await.json();
    *auth.lock().unwrap() = parse_form(start["auth_url"].as_str().unwrap().split_once('?').unwrap().1.as_bytes());
    let st = auth.lock().unwrap()["state"].clone();
    let r = raw(&s.srv, "GET", &format!("/oauth/google/callback?state={}&code=K", enc_uri(&st)), &[], "").await;
    assert_eq!(r.status, 200);
    let done = s.get(&format!("/api/oauth/flows/{}", start["flow_id"].as_str().unwrap())).await.json();
    assert_eq!([&done["state"], &done["error"]], [&json!("done"), &J::Null]);
}

#[tokio::test]
async fn anahtar_yenileme_tek_ucus_ve_ret() {
    let c = clock();
    let n = Arc::new(AtomicI64::new(0));
    let answer: Arc<Mutex<Option<(u16, J)>>> = Default::default();
    let (n2, a2) = (n.clone(), answer.clone());
    let (f, calls) = fake(
        Arc::new(move |_, _| {
            let i = n2.fetch_add(1, Ordering::SeqCst) + 1;
            a2.lock().unwrap().clone().unwrap_or((200, json!({ "access_token": format!("AT-{i}"), "refresh_token": format!("RT-{i}"), "expires_in": 3600 })))
        }),
        20,
    );
    let (app, _) = app_with(f, &c, ok_probe());
    kumru_core::settings::patch(&app, &app.db(), json!({ "oauth_microsoft_client_id": "ms-istemci", "oauth_google_client_id": "g-istemci", "oauth_google_client_secret": "GOCSPX-gizli" }).as_object().unwrap()).unwrap();
    let id = insert_oauth(&app, "o@example.com", "outlook", "RT-ilk");
    let at = |force: bool| access_token(&app, id, force);

    let (a, b, d) = tokio::join!(at(false), at(false), at(false));
    assert_eq!([a.unwrap(), b.unwrap(), d.unwrap()], ["AT-1", "AT-1", "AT-1"]);
    assert_eq!(calls.lock().unwrap().len(), 1, "eşzamanlı üç istek tek yenileme");
    {
        let k = calls.lock().unwrap();
        assert_eq!(k[0].0, MS_TOKEN);
        assert_eq!(k[0].1, Params::from([("grant_type".into(), "refresh_token".into()), ("refresh_token".into(), "RT-ilk".into()), ("client_id".into(), "ms-istemci".into())]), "Google sırrı Microsoft'a gitmez");
    }
    assert_eq!(secret_of(&app, id), "RT-1");
    assert!(!db_text(&app).contains("RT-1") && !db_text(&app).contains("AT-1"));
    add(&c, 3600 - 301);
    assert_eq!(at(false).await.unwrap(), "AT-1");
    assert_eq!(calls.lock().unwrap().len(), 1, "geçerliyken yenilenmez");
    add(&c, 2); // bitmesine 5 dakikadan az kaldı
    let (a, b) = tokio::join!(at(false), at(false));
    assert_eq!([a.unwrap(), b.unwrap()], ["AT-2", "AT-2"]);
    let k = calls.lock().unwrap().clone();
    assert_eq!((k.len(), k[1].1["refresh_token"].clone(), secret_of(&app, id)), (2, "RT-1".into(), "RT-2".into()));
    assert_eq!(at(true).await.unwrap(), "AT-3");
    // Geçici hata: hesap "yeniden giriş"e düşmez.
    *answer.lock().unwrap() = Some((503, json!({})));
    assert_eq!(at(true).await.unwrap_err().code, "connect_failed");
    // Ret: yeniden giriş gerekir; sonraki çağrılar sağlayıcıya gitmez; iletide anahtar yok.
    *answer.lock().unwrap() = Some((400, json!({ "error": "invalid_grant", "error_description": "RT-3 revoked" })));
    let before = calls.lock().unwrap().len();
    let e = at(true).await.unwrap_err();
    assert_eq!(e.code, "reauth_required");
    assert!(!e.message.contains("RT-") && !e.message.contains("AT-"));
    assert_eq!(at(false).await.unwrap_err().code, "reauth_required");
    assert_eq!(calls.lock().unwrap().len(), before + 1);

    // Google hesabı: yenileme Google ucuna, istemci sırrıyla; yeni yenileme anahtarı gelmezse eskisi kalır.
    *answer.lock().unwrap() = Some((200, json!({ "access_token": "GAT", "expires_in": 3599 })));
    let gid = insert_oauth(&app, "g@example.com", "gmail", "GRT-ilk");
    assert_eq!(access_token(&app, gid, false).await.unwrap(), "GAT");
    let (u, p) = calls.lock().unwrap().last().unwrap().clone();
    assert_eq!(u, GOOGLE_TOKEN);
    assert_eq!(p, Params::from([("grant_type".into(), "refresh_token".into()), ("refresh_token".into(), "GRT-ilk".into()), ("client_id".into(), "g-istemci".into()), ("client_secret".into(), "GOCSPX-gizli".into())]));
    assert_eq!(secret_of(&app, gid), "GRT-ilk");
}

#[tokio::test]
async fn bayat_yenileme_reddi_yeni_girisi_oldurmez() {
    let release = Arc::new(tokio::sync::Notify::new());
    let arrived = Arc::new(tokio::sync::Notify::new());
    let (r2, ar2) = (release.clone(), arrived.clone());
    let f: Fetch = Arc::new(move |r: Request| {
        let p = parse_form(&r.body);
        let (r2, ar2) = (r2.clone(), ar2.clone());
        Box::pin(async move {
            if p["refresh_token"] == "RT-eski" {
                ar2.notify_one();
                r2.notified().await;
                return Ok(Response { status: 400, headers: vec![], body: br#"{"error":"invalid_grant"}"#.to_vec() });
            }
            Ok(Response { status: 200, headers: vec![], body: br#"{"access_token":"AT-yeni","expires_in":3600}"#.to_vec() })
        })
    });
    let c = clock();
    let (app, _) = app_with(f, &c, ok_probe());
    kumru_core::settings::patch(&app, &app.db(), json!({ "oauth_microsoft_client_id": "ms-istemci" }).as_object().unwrap()).unwrap();
    let id = insert_oauth(&app, "o@example.com", "outlook", "RT-eski");
    let a2 = app.clone();
    let stale = tokio::spawn(async move { access_token(&a2, id, false).await });
    arrived.notified().await;
    // Bu sırada yeniden giriş tamamlandı: yeni yenileme anahtarı yazıldı.
    exec(&app.db(), "UPDATE accounts SET secret_enc = ? WHERE id = ?", rusqlite::params![encrypt(&app.key, "RT-yeni"), id]).unwrap();
    release.notify_one();
    assert_eq!(stale.await.unwrap().unwrap(), "AT-yeni", "eski isteğin reddi yeni kimlik bilgisine uygulanmaz");
    assert_eq!(access_token(&app, id, false).await.unwrap(), "AT-yeni");
    assert_eq!(secret_of(&app, id), "RT-yeni");
}

#[tokio::test]
async fn terk_edilen_akislar_sinira_sayilmaz() {
    let (f, _) = fake(Arc::new(|_, _| device()), 0);
    let c = clock();
    let (app, _) = app_with(f, &c, ok_probe());
    let s = &S::new(&app, vec![]).await;
    s.req("PATCH", "/api/settings", json!({ "oauth_microsoft_client_id": "ms-istemci" })).await;
    let mut first = Vec::new();
    for i in 0..20 {
        first.push(s.post("/api/oauth/microsoft/start", json!({ "email": format!("t{i}@example.com") })).await.json());
    }
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "fazla@example.com" })).await.status, 429);
    add(&c, 901);
    assert_eq!(s.post("/api/oauth/microsoft/start", json!({ "email": "yeni@example.com" })).await.status, 200);
    assert_eq!(s.get(&format!("/api/oauth/flows/{}", first[0]["flow_id"].as_str().unwrap())).await.json()["state"], "expired");
}

#[tokio::test]
async fn yeniden_giris_hesabi_korur() {
    // Node "IMAP arka ucu" senaryosunun HTTP katmanı: yeniden giriş aynı hesabı yeniden yetkilendirir, ölü işaretini kaldırır.
    let (f, _) = fake(Arc::new(|u, p| if u == MS_DEVICE { device() } else if p["grant_type"] == "refresh_token" { (400, json!({ "error": "invalid_grant" })) } else { (200, json!({ "access_token": "AT-yeniden", "refresh_token": "RT-yeniden", "expires_in": 3600 })) }), 0);
    let c = clock();
    let (app, _) = app_with(f, &c, ok_probe());
    let s = &S::new(&app, vec![]).await;
    s.req("PATCH", "/api/settings", json!({ "oauth_microsoft_client_id": "ms-istemci" })).await;
    let id = insert_oauth(&app, "o@example.com", "outlook", "RT-ilk");
    assert_eq!(access_token(&app, id, false).await.unwrap_err().code, "reauth_required");
    let start = s.post("/api/oauth/microsoft/start", json!({ "account_id": id })).await.json();
    assert_eq!(start["email"], "o@example.com");
    add(&c, 5);
    let done = s.get(&format!("/api/oauth/flows/{}", start["flow_id"].as_str().unwrap())).await.json();
    assert_eq!([&done["state"], &done["reauthorized"], &done["account"]["id"]], [&json!("done"), &json!(true), &json!(id)]);
    assert_eq!(secret_of(&app, id), "RT-yeniden");
    assert_eq!(access_token(&app, id, false).await.unwrap(), "AT-yeniden");
    assert_eq!(kumru_core::db::int(&app.db(), "SELECT COUNT(*) FROM accounts", []).unwrap(), 1);
}

// ---- Google tek tuş giriş (hazır istemci, mobil kod değişimi) ve profil resimleri (Node test/unit/google-avatar.test.js) ----
const IOS: &str = "123456-abcdef.apps.googleusercontent.com";
const IOS_REDIRECT: &str = "com.googleusercontent.apps.123456-abcdef:/oauth2redirect";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000000000000000";
const SVG: &str = r##"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Logo</title><rect width="10" height="10" fill="url(#g)"/></svg>"##;

fn jwt(claims: J) -> String {
    use base64::Engine;
    format!("e30.{}.imza", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string()))
}
type Seen = Arc<Mutex<Vec<(String, Params, bool, String)>>>;
/// Ham yanıtlı taklit: (url, form) -> (durum, başlıklar, gövde). Kayıt: (url, form, SSRF süzgeci var mı, authorization).
fn fake_raw(h: impl Fn(&str, &Params) -> (u16, Vec<(String, String)>, Vec<u8>) + Send + Sync + 'static) -> (Fetch, Seen) {
    let seen: Seen = Default::default();
    let s2 = seen.clone();
    let f: Fetch = Arc::new(move |r: Request| {
        let p = parse_form(&r.body);
        let auth = r.headers.iter().find(|(k, _)| *k == "authorization").map(|(_, v)| v.clone()).unwrap_or_default();
        s2.lock().unwrap().push((r.url.clone(), p.clone(), r.allow.is_some(), auth));
        let (status, headers, body) = h(&r.url, &p);
        Box::pin(async move { Ok::<_, NetError>(Response { status, headers, body }) })
    });
    (f, seen)
}
fn jbody(v: J) -> Vec<u8> {
    serde_json::to_vec(&v).unwrap()
}
fn gapp(fetch: Fetch, opts: AppOptions) -> Arc<App> {
    App::create(AppOptions {
        quiet: true,
        no_backends: true,
        fetch: Some(fetch),
        probe: Some(Arc::new(|_: &Obj, _: &kumru_mail::Auth| json!({ "ok": true, "imap": { "ok": true }, "smtp": { "ok": true }, "is_gmail": true }))),
        ..opts
    })
    .expect("uygulama")
}

#[tokio::test]
async fn google_hazir_istemci_ve_mobil_kod_degisimi() {
    let d = std::env::temp_dir().join(format!("kumru-oauthjson-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("oauth.json"), r#"{"google":{"client_id":"dosya.apps.googleusercontent.com"}}"#).unwrap();
    assert_eq!(kumru_core::oauth::load_google_default(Some(&d), |_| None), Some(("dosya.apps.googleusercontent.com".into(), None)));
    assert_eq!(kumru_core::oauth::load_google_default(None, |k| (k == "KUMRU_GOOGLE_CLIENT_ID").then(|| "bad id".into())), None);
    assert_eq!(kumru_core::oauth::load_google_default(None, |_| None), None);

    let claims = Arc::new(Mutex::new(json!({ "aud": IOS, "email": "ben.google@example.com", "email_verified": true, "name": "Ben" })));
    let c2 = claims.clone();
    let (f, seen) = fake_raw(move |u, _| {
        if u == GOOGLE_TOKEN {
            (200, vec![], jbody(json!({ "access_token": "AT-1", "refresh_token": "RT-1", "expires_in": 3600, "id_token": jwt(c2.lock().unwrap().clone()) })))
        } else {
            (404, vec![], vec![])
        }
    });
    let app = gapp(f, AppOptions { google_default: Some(("masa.apps.googleusercontent.com".into(), Some("MASA-SIR".into()))), ..Default::default() });
    let s = &S::new(&app, vec![]).await;
    assert_eq!(s.get("/api/oauth/status").await.json()["google"]["available"], true, "hazır istemciyle Google sunulur");
    let start = s.post("/api/oauth/google/start", json!({ "email": "yeni@example.com" })).await.json();
    assert!(start["auth_url"].as_str().unwrap().contains("client_id=masa.apps"));
    assert!(!s.get("/api/settings").await.text().contains("MASA-SIR"));

    let body = json!({ "code": "KOD-1", "code_verifier": "v".repeat(43), "redirect_uri": IOS_REDIRECT, "client_id": IOS });
    let with = |k: &str, v: J| {
        let mut b = body.clone();
        b[k] = v;
        b
    };
    for bad in [with("redirect_uri", json!("com.googleusercontent.apps.999-zzz:/oauth2redirect")), with("redirect_uri", json!("https://kotu.example/cb")), with("client_id", json!("kotu")), with("code_verifier", json!("kisa"))] {
        assert_eq!(s.post("/api/oauth/google/exchange", bad).await.status, 400);
    }
    assert!(seen.lock().unwrap().is_empty(), "geçersiz istekte Google'a gidilmez");

    let r = s.post("/api/oauth/google/exchange", body.clone()).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let j = r.json();
    assert_eq!([&j["state"], &j["account"]["email"], &j["account"]["auth"]], [&json!("done"), &json!("ben.google@example.com"), &json!("oauth")]);
    assert!(!r.text().contains("RT-1") && !r.text().contains("AT-1") && !r.text().contains("KOD-1"));
    let call = seen.lock().unwrap()[0].1.clone();
    let want: Params = [("grant_type", "authorization_code"), ("code", "KOD-1"), ("code_verifier", &"v".repeat(43)), ("redirect_uri", IOS_REDIRECT), ("client_id", IOS)].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    assert_eq!(call, want, "iOS istemcisine sır eklenmez");
    let id = j["account"]["id"].as_i64().unwrap();
    access_token(&app, id, true).await.unwrap();
    let rf = seen.lock().unwrap().iter().rev().find(|c| c.1.get("grant_type").map(String::as_str) == Some("refresh_token")).unwrap().1.clone();
    assert_eq!((rf["client_id"].as_str(), rf.get("client_secret")), (IOS, None), "yenileme hesabın istemcisiyle");

    assert_eq!(s.post("/api/oauth/google/exchange", body.clone()).await.status, 409, "aynı adres ikinci kez eklenmez");
    let re = s.post("/api/oauth/google/exchange", with("account_id", json!(id))).await.json();
    assert_eq!([&re["state"], &re["reauthorized"]], [&json!("done"), &json!(true)]);
    *claims.lock().unwrap() = json!({ "aud": IOS, "email": "baska@example.com", "email_verified": true });
    let mm = s.post("/api/oauth/google/exchange", with("account_id", json!(id))).await;
    assert_eq!((mm.status, mm.json()["error"]["code"].clone()), (409, json!("account_mismatch")));
    *claims.lock().unwrap() = json!({ "aud": "baska.apps.googleusercontent.com", "email": "x@example.com" });
    assert_eq!(s.post("/api/oauth/google/exchange", body.clone()).await.json()["error"]["code"], "oauth_failed", "aud uyuşmazlığı");

    s.req("DELETE", &format!("/api/accounts/{id}"), J::Null).await;
    assert_eq!(kumru_core::db::int(&app.db(), "SELECT COUNT(*) FROM settings WHERE key LIKE 'oauth_client:%'", []).unwrap(), 0);

    let demo = App::create(AppOptions { demo: true, quiet: true, ..Default::default() }).unwrap();
    let ds = &S::new(&demo, vec![]).await;
    assert_eq!(ds.post("/api/oauth/google/exchange", body).await.json()["error"]["reason"], "demo");
}

#[test]
fn avatar_saf_islevler() {
    use kumru_core::avatar::{bimi_location, logo_domain, parse_txt, safe_svg, sniff};
    assert!(safe_svg(SVG));
    let long = format!("<svg>{}</svg>", "a".repeat(33000));
    for bad in ["<svg><script>alert(1)</script></svg>", "<svg onload=\"x()\"></svg>", "<svg><image href=\"https://iz.example/p.png\"/></svg>", "<svg><rect fill=\"url(https://iz.example/a)\"/></svg>",
        "<!DOCTYPE svg [<!ENTITY a \"b\">]><svg></svg>", "<svg><foreignObject/></svg>", "<svg><style>@import \"https://x.example/a.css\";</style></svg>", "<svg><use xlink:href=\"#a\"/></svg>", &long, "<html></html>"] {
        assert!(!safe_svg(bad), "{}", &bad[..bad.len().min(40)]);
    }
    assert_eq!(bimi_location(&["v=BIMI1; l=https://bimi.example/logo.svg; a=".into()]).as_deref(), Some("https://bimi.example/logo.svg"));
    assert_eq!(bimi_location(&["v=BIMI1; l=http://bimi.example/logo.svg".into()]), None);
    assert_eq!(logo_domain("a@sirket.example").as_deref(), Some("sirket.example"));
    for e in ["a@gmail.com", "a@hotmail.com.tr", "a@yahoo.co.uk", "a@127.0.0.1", "a@[::1]", "a@localhost", "a@example.com"] {
        assert_eq!(logo_domain(e), None, "{e}");
    }
    assert_eq!((sniff(PNG), sniff(SVG.as_bytes()), sniff(&[0, 0, 1, 0, 1])), (Some("image/png"), None, Some("image/x-icon")));
    // DNS TXT yanıtı: başlık (kimlik 7, yanıt), 1 soru, 1 yanıt (sıkıştırılmış ad), iki parçalı TXT.
    let mut m = vec![0, 7, 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0, 1, b'a', 0, 0, 16, 0, 1, 0xc0, 12, 0, 16, 0, 1, 0, 0, 0, 60, 0, 6, 2, b'v', b'=', 2, b'B', b'1'];
    assert_eq!(parse_txt(&m, 7), Some(vec!["v=B1".to_string()]));
    assert_eq!(parse_txt(&m, 8), None, "kimlik uyuşmazlığı");
    m[3] = 0x83; // NXDOMAIN
    assert_eq!(parse_txt(&m, 7), None);
}

#[tokio::test]
async fn avatar_google_kisileri_ve_sirket_logosu() {
    let photo = "https://lh3.googleusercontent.com/a/kisi1";
    let (conn, other) = (kumru_core::avatar::PEOPLE_CONNECTIONS, kumru_core::avatar::PEOPLE_OTHER);
    let (f, seen) = fake_raw(move |u, _| {
        let page = |v: J| (200, vec![], jbody(v));
        let img = |b: &[u8]| (200, vec![], b.to_vec());
        let to = |l: &str| (302, vec![("location".to_string(), l.to_string())], vec![]);
        match u {
            _ if u == GOOGLE_TOKEN => page(json!({ "access_token": "AT-P", "expires_in": 3600 })),
            _ if u == conn => page(json!({ "connections": [{ "emailAddresses": [{ "value": "Kisi@Firma.example" }], "photos": [{ "url": photo }] },
                { "emailAddresses": [{ "value": "varsayilan@firma.example" }], "photos": [{ "url": "https://lh3.googleusercontent.com/d", "default": true }] }], "nextPageToken": "S2" })),
            _ if u == format!("{conn}&pageToken=S2") => page(json!({ "connections": [{ "emailAddresses": [{ "value": "iki@firma.example" }], "photos": [{ "url": photo }] }] })),
            _ if u == other => page(json!({ "otherContacts": [{ "emailAddresses": [{ "value": "diger@firma.example" }], "photos": [{ "url": "https://kotu.example/p.png" }] }] })),
            _ if u == photo => img(PNG),
            "https://bimi.example/logo.svg" => img(SVG.as_bytes()),
            "https://kotusvg.example/l.svg" => img(b"<svg onload=\"x()\"></svg>"),
            "https://kotusvg.example/apple-touch-icon.png" => img(PNG),
            "https://yonlen.example/apple-touch-icon.png" => to("http://yonlen.example/i.png"),
            "https://yonlen.example/favicon.ico" => to("https://www.yonlen.example/favicon.ico"),
            "https://www.yonlen.example/favicon.ico" => img(&[0, 0, 1, 0, 9, 9]),
            _ => (404, vec![], vec![]),
        }
    });
    let dns: Arc<Mutex<Vec<String>>> = Default::default();
    let d2 = dns.clone();
    let resolve: kumru_core::avatar::TxtResolver = Arc::new(move |n: String| {
        d2.lock().unwrap().push(n.clone());
        let v = match n.as_str() {
            "default._bimi.bimi.example" => Some(vec!["v=BIMI1; l=https://bimi.example/logo.svg".to_string()]),
            "default._bimi.kotusvg.example" => Some(vec!["v=BIMI1; l=https://kotusvg.example/l.svg".to_string()]),
            "default._bimi.httpli.example" => Some(vec!["v=BIMI1; l=http://httpli.example/l.svg".to_string()]),
            _ => None,
        };
        Box::pin(async move { v })
    });
    let data = std::env::temp_dir().join(format!("kumru-avatar-{}-{}", std::process::id(), random_hex()));
    let app = gapp(f, AppOptions { data_dir: Some(data.clone()), resolve_txt: Some(resolve), ..Default::default() });
    let gid = kumru_core::accounts::insert_account(&app, &app.db(), json!({ "name": "G", "email": "ben@gmail.example", "provider": "gmail", "imap_host": "imap.gmail.com", "imap_port": 993, "imap_security": "tls",
        "smtp_host": "smtp.gmail.com", "smtp_port": 465, "smtp_security": "tls", "username": "ben@gmail.example", "password": "RT-G", "auth": "oauth" }).as_object().unwrap(), false).unwrap();
    exec(&app.db(), "INSERT INTO settings (key, value) VALUES (?, ?)", [kumru_core::oauth::client_key(gid), json!(IOS).to_string()]).unwrap();
    let s = &S::new(&app, vec![]).await;
    let fetched = |seen: &Seen| seen.lock().unwrap().iter().filter(|c| !c.0.starts_with("https://people.") && c.0 != GOOGLE_TOKEN).map(|c| c.0.clone()).collect::<Vec<_>>();

    // Google kişileri
    let r = s.get("/api/avatar?email=kisi@firma.example").await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert!(r.head.contains("content-type: image/png") && r.head.contains("sandbox"));
    assert!(seen.lock().unwrap().iter().any(|c| c.0 == conn && c.3 == "Bearer AT-P"));
    assert!(seen.lock().unwrap().iter().filter(|c| c.0.starts_with("https://") && !c.0.starts_with("https://people.") && c.0 != GOOGLE_TOKEN).all(|c| c.2), "görsel istekleri SSRF süzgeciyle");
    assert_eq!(s.get("/api/avatar?email=iki@firma.example").await.status, 200, "ikinci sayfa");
    let n = seen.lock().unwrap().len();
    assert_eq!(s.get("/api/avatar?email=kisi@firma.example").await.status, 200);
    assert_eq!(seen.lock().unwrap().len(), n, "önbellekten; kişi listesi yeniden çekilmez");
    assert_eq!(s.get("/api/avatar?email=varsayilan@firma.example").await.status, 404);
    assert_eq!(s.get("/api/avatar?email=diger@firma.example").await.status, 404);
    assert!(!fetched(&seen).contains(&"https://kotu.example/p.png".to_string()));

    // Şirket logosu: BIMI, diskte önbellek
    let b = s.get("/api/avatar?email=haber@bimi.example").await;
    assert_eq!((b.status, b.text()), (200, SVG.to_string()));
    assert!(b.head.contains("content-type: image/svg+xml") && b.head.contains("default-src 'none'"));
    let files: Vec<_> = std::fs::read_dir(data.join("avatars")).unwrap().map(|e| e.unwrap().path()).collect();
    assert!(files.iter().all(|p| re_head(&std::fs::read(p).unwrap())));
    let n = fetched(&seen).len();
    assert_eq!(s.get("/api/avatar?email=baska@bimi.example").await.status, 200);
    assert_eq!(fetched(&seen).len(), n);
    assert!(s.get("/api/avatar?email=a@kotusvg.example").await.head.contains("content-type: image/png"), "güvensiz SVG atlanır");
    assert_eq!(s.get("/api/avatar?email=a@httpli.example").await.status, 404);
    assert!(fetched(&seen).iter().all(|u| !u.starts_with("http://")), "http'ye gidilmez");
    assert!(s.get("/api/avatar?email=a@yonlen.example").await.head.contains("content-type: image/x-icon"), "https yönlendirmesi izlenir");
    let (dn, fnn) = (dns.lock().unwrap().len(), fetched(&seen).len());
    assert_eq!(s.get("/api/avatar?email=biri@gmail.com").await.status, 404);
    assert_eq!((dns.lock().unwrap().len(), fetched(&seen).len()), (dn, fnn), "kişisel posta alanına istek yok");

    // Kapatılınca hiçbir yere gidilmez
    s.req("PATCH", "/api/settings", json!({ "avatar_contacts": false, "avatar_logos": false })).await;
    let (dn, sn) = (dns.lock().unwrap().len(), seen.lock().unwrap().len());
    assert_eq!(s.get("/api/avatar?email=yeni@firma.example").await.status, 404);
    assert_eq!((dns.lock().unwrap().len(), seen.lock().unwrap().len()), (dn, sn));
    assert_eq!(s.get("/api/avatar?email=kotu").await.status, 400);
    let set = s.get("/api/settings").await.json();
    assert_eq!([&set["avatar_contacts"], &set["avatar_logos"], &set["avatar_logos_notice"]], [&json!(false), &json!(false), &json!(false)]);
}
fn re_head(raw: &[u8]) -> bool {
    let nl = raw.iter().position(|&c| c == b'\n').unwrap();
    let h = String::from_utf8_lossy(&raw[..nl]);
    let p: Vec<&str> = h.split(' ').collect();
    p.len() == 3 && p[0] == "KAV1" && p[2].parse::<i64>().is_ok()
}
fn random_hex() -> String {
    format!("{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())
}

#[tokio::test]
async fn avatar_demo_ag_yok() {
    let (f, seen) = fake_raw(|_, _| (200, vec![], PNG.to_vec()));
    let app = gapp(f, AppOptions { demo: true, ..Default::default() });
    let s = &S::new(&app, vec![]).await;
    assert_eq!(s.get("/api/avatar?email=a@sirket.example").await.status, 404);
    assert!(seen.lock().unwrap().is_empty());
}
