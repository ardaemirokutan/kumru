//! Telefon eşleştirme (/api/pair), Expo push gönderimi ve aylık AI harcama sınırı. Ağ yok: `AppOptions.fetch` taklidi Expo ve
//! Anthropic uçlarını oynar. Veri uydurma (example.com).
use kumru_core::app::{App, AppOptions};
use kumru_core::http::{Fetch, NetError, Request, Response};
use kumru_core::server::{serve, Server, ServerOptions};
use kumru_core::util::*;
use serde_json::json;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

type Calls = Arc<Mutex<Vec<(String, J)>>>;
type Reply = Arc<dyn Fn(&str, &J) -> (u16, J) + Send + Sync>;

fn fetch(calls: Calls, reply: Reply) -> Fetch {
    Arc::new(move |r: Request| {
        let body: J = serde_json::from_slice(&r.body).unwrap_or(J::Null);
        calls.lock().unwrap().push((r.url.clone(), body.clone()));
        let (status, out) = reply(&r.url, &body);
        Box::pin(async move { Ok::<_, NetError>(Response { status, headers: vec![], body: out.to_string().into_bytes() }) })
    })
}
/// Expo taklidi: her ileti için "ok" bileti; belirteci "Olu" içerenlere DeviceNotRegistered.
fn expo() -> Reply {
    Arc::new(|_, b: &J| {
        let t: Vec<J> = b.as_array().cloned().unwrap_or_default().iter().map(|m| if m["to"].as_str().unwrap_or("").contains("Olu") {
            json!({ "status": "error", "message": "kayıtlı değil", "details": { "error": "DeviceNotRegistered" } })
        } else {
            json!({ "status": "ok", "id": "x" })
        }).collect();
        (200, json!({ "data": t }))
    })
}

struct Ctx {
    app: Arc<App>,
    srv: Server,
    calls: Calls,
    clock: Arc<AtomicI64>,
    cookie: String,
}
async fn start(reply: Reply) -> Ctx {
    let calls: Calls = Default::default();
    let clock = Arc::new(AtomicI64::new(now_ms()));
    let c = clock.clone();
    let app = App::create(AppOptions { demo: true, quiet: true, fetch: Some(fetch(calls.clone(), reply)), now: Some(Arc::new(move || c.load(Ordering::SeqCst))), ..Default::default() }).expect("uygulama");
    let srv = serve(app.clone(), ServerOptions { port: 0, ..Default::default() }).await.expect("sunucu");
    let cookie = cookie(&srv).await; // açılış anahtarı tek kullanımlık: bir kez giriş
    Ctx { app, srv, calls, clock, cookie }
}

async fn http(srv: &Server, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, J, String) {
    let mut s = tokio::net::TcpStream::connect(srv.addr).await.expect("bağlan");
    let mut req = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: {}\r\nContent-Length: {}\r\n", srv.addr, body.len());
    for (k, v) in headers {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    s.write_all(format!("{req}\r\n{body}").as_bytes()).await.expect("yaz");
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).await.expect("oku");
    let cut = raw.windows(4).position(|w| w == b"\r\n\r\n").expect("başlık sonu");
    let head = String::from_utf8_lossy(&raw[..cut]).into_owned();
    let text = String::from_utf8_lossy(&raw[cut + 4..]).into_owned();
    (head.split(' ').nth(1).and_then(|c| c.parse().ok()).expect("durum"), serde_json::from_str(&text).unwrap_or(J::Null), text)
}
async fn cookie(srv: &Server) -> String {
    let o = srv.origin();
    let mut s = tokio::net::TcpStream::connect(srv.addr).await.unwrap();
    let body = format!("{{\"key\":\"{}\"}}", srv.launch_key);
    s.write_all(format!("POST /api/login HTTP/1.1\r\nConnection: close\r\nHost: {}\r\nOrigin: {o}\r\nContent-Length: {}\r\n\r\n{body}", srv.addr, body.len()).as_bytes()).await.unwrap();
    let mut raw = String::new();
    s.read_to_string(&mut raw).await.unwrap();
    raw.lines().find_map(|l| l.to_lowercase().starts_with("set-cookie: ").then(|| l[12..].split(';').next().unwrap().to_string())).expect("çerez")
}
async fn api(c: &Ctx, method: &str, path: &str, body: &str) -> (u16, J, String) {
    let (ck, o) = (c.cookie.clone(), c.srv.origin());
    http(&c.srv, method, path, &[("Cookie", &ck), ("Origin", &o), ("Content-Type", "application/json")], body).await
}
fn unb64(s: &str) -> Vec<u8> {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(s).unwrap()
}
/// (kod, QR'daki sır, QR'daki sunucu kimliği = Ed25519 açık anahtarı)
async fn code_qr(c: &Ctx) -> (String, Vec<u8>, Vec<u8>) {
    let (st, v, _) = api(c, "POST", "/api/push/pair-code", "").await;
    assert_eq!(st, 200, "{v}");
    let qr: J = serde_json::from_str(v["qr"].as_str().unwrap()).unwrap();
    let (key, id) = (unb64(qr["key"].as_str().unwrap()), unb64(qr["id"].as_str().unwrap()));
    assert_eq!((key.len(), id.len()), (32, 32));
    assert_eq!(v["fingerprint"].as_str().unwrap(), kumru_core::push::fingerprint(&id));
    (v["code"].as_str().unwrap().to_string(), key, id)
}
async fn code_key(c: &Ctx) -> (String, Vec<u8>) {
    let (code, key, _) = code_qr(c).await;
    (code, key)
}
/// Sunucu imzası (Ed25519) doğru mu: "kumru-pair-v1\n" + parçalar.
fn sig_ok(id: &[u8], parts: &[&str], sig: &J) -> bool {
    let msg = ["kumru-pair-v1"].iter().chain(parts).copied().collect::<Vec<_>>().join("\n");
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, id).verify(msg.as_bytes(), &unb64(sig.as_str().unwrap_or(""))).is_ok()
}
/// Telefonun yapacağı imzalı istek başlığı (API.md §18.2).
fn signed(secret: &str, dev: &str, method: &str, ts: i64, nonce: &str, body: &str) -> String {
    let digest: [u8; 32] = <sha2::Sha256 as sha2::Digest>::digest(body.as_bytes()).into();
    let msg = format!("{method}\n/api/pair\n{ts}\n{nonce}\n{}", hex(&digest));
    format!("Kumru-HMAC {dev}.{ts}.{nonce}.{}", b64url(&kumru_core::secret::hmac_sha256(secret.as_bytes(), msg.as_bytes())))
}
/// Telefonun yapacağı: hassas alanları QR sırrından türetilen anahtarla şifreler.
fn sealed(code: &str, key: &[u8], inner: J) -> J {
    kumru_core::push::seal(&kumru_core::push::pair_key(key, "request"), &code.to_uppercase(), &inner)
}
fn unseal(code: &str, key: &[u8], v: &J) -> J {
    kumru_core::push::open(&kumru_core::push::pair_key(key, "response"), code, &v["sealed"]).expect("yanıt zarfı")
}
async fn code(c: &Ctx) -> String {
    let (st, v, _) = api(c, "POST", "/api/push/pair-code", "").await;
    assert_eq!(st, 200, "{v}");
    let qr: J = serde_json::from_str(v["qr"].as_str().unwrap()).unwrap();
    assert_eq!(qr["code"], v["code"]);
    assert_eq!(qr["server"], c.srv.origin());
    v["code"].as_str().unwrap().to_string()
}
async fn pair(c: &Ctx, body: J) -> (u16, J, String) {
    http(&c.srv, "POST", "/api/pair", &[("Content-Type", "application/json")], &body.to_string()).await
}
const TOKEN: &str = "ExponentPushToken[abcDEF123_-]";
fn account() -> J {
    json!({ "provider": "other", "email": "yeni@example.com", "password": "uydurma-sifre-123", "imap": { "host": "imap.example.com", "port": 993, "security": "tls" }, "smtp": { "host": "smtp.example.com", "port": 465, "security": "tls" } })
}

#[tokio::test]
async fn eslestirme_kod_kurallari() {
    let c = start(expo()).await;
    // Kod yokken.
    assert_eq!(pair(&c, json!({ "code": "AAAAAAAA", "expo_token": TOKEN })).await.1["error"]["code"], "bad_pair_code");
    // Kaba kuvvet: 5. hatalı denemede kod silinir; doğru kod da artık geçmez.
    let good = code(&c).await;
    for i in 1..=5 {
        let (st, v, _) = pair(&c, json!({ "code": "ZZZZZZZZ", "expo_token": TOKEN })).await;
        assert_eq!(st, if i < 5 { 401 } else { 429 }, "{v}");
    }
    assert_eq!(pair(&c, json!({ "code": good, "expo_token": TOKEN })).await.0, 401);
    // Süre dolumu (5 dk).
    let good = code(&c).await;
    c.clock.fetch_add(5 * 60 * 1000 + 1, Ordering::SeqCst);
    assert_eq!(pair(&c, json!({ "code": good, "expo_token": TOKEN })).await.1["error"]["code"], "bad_pair_code");
    // Geçersiz gövde kodu harcamaz. Hassas alan düz metinde reddedilir (zarf şart).
    let (good, key) = code_key(&c).await;
    assert_eq!(pair(&c, json!({ "code": good, "expo_token": "kotu" })).await.0, 400);
    for extra in [json!({ "accounts": [account()], "credentials_consent": true }), json!({ "copy_ai": true })] {
        let mut b = json!({ "code": good, "expo_token": TOKEN });
        b.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        assert_eq!(pair(&c, b).await.1["error"]["code"], "sealed_required");
    }
    // Yerel ağ dışı (vekil/tünel başlığı) reddedilir.
    let (st, v, _) = http(&c.srv, "POST", "/api/pair", &[("CF-Connecting-IP", "203.0.113.9")], &json!({ "code": good, "expo_token": TOKEN }).to_string()).await;
    assert_eq!((st, v["error"]["code"].as_str()), (403, Some("lan_only")));
    // Zarfın içinde de açık onay şart (kod tüketilir).
    let z = sealed(&good, &key, json!({ "accounts": [account()] }));
    assert_eq!(pair(&c, json!({ "code": good, "expo_token": TOKEN, "sealed": z })).await.1["error"]["code"], "consent_required");
    // Yanlış sırla şifrelenmiş zarf çözülemez.
    let (good, _) = code_key(&c).await;
    let z = sealed(&good, &[7u8; 32], json!({ "credentials_consent": true, "accounts": [account()] }));
    assert_eq!(pair(&c, json!({ "code": good, "expo_token": TOKEN, "sealed": z })).await.1["error"]["code"], "bad_sealed");
    // Başarılı eşleşme; istek ve yanıtta düz metin şifre/adres/cihaz sırrı yok; tek kullanımlık.
    let (good, key, sid) = code_qr(&c).await;
    let inner = json!({ "credentials_consent": true, "accounts": [account(), { "provider": "other", "email": "deniz@example.com", "password": "x", "imap": account()["imap"], "smtp": account()["smtp"] }] });
    let req = json!({ "code": good.to_lowercase(), "expo_token": TOKEN, "name": "iPhone", "sealed": sealed(&good, &key, inner) });
    assert!(!req.to_string().contains("uydurma-sifre") && !req.to_string().contains("yeni@example.com"));
    let (st, v, text) = pair(&c, req).await;
    assert_eq!(st, 200, "{v}");
    assert!(!text.contains("uydurma-sifre") && !text.contains("yeni@example.com") && !text.contains(TOKEN) && !text.contains("device_secret"), "yanıtta kimlik/belirteç/sır yok: {text}");
    assert!(!text.contains("@") && v.get("accounts").is_none(), "düz yanıtta e-posta/hesap sonucu yok: {text}");
    assert_eq!(v["summary"], json!({ "ok": 2, "failed": 0 }));
    // Sunucu kimliği: QR'daki açık anahtar, yanıt bu anahtarla koda ve cihaza bağlı imzalı.
    let dev = v["device_id"].as_str().unwrap().to_string();
    assert_eq!(unb64(v["server_id"].as_str().unwrap()), sid);
    assert!(sig_ok(&sid, &["pair", &good, &dev], &v["sig"]));
    assert!(!sig_ok(&sid, &["pair", &good, "baska"], &v["sig"]));
    let inner = unseal(&good, &key, &v);
    assert_eq!(inner["accounts"][0]["created"], true);
    assert_eq!((inner["accounts"][1]["created"].clone(), inner["accounts"][1]["account_id"].clone()), (json!(false), json!(1))); // var olan hesap bağlanır
    assert_eq!(inner["ai"], J::Null);
    assert!(kumru_core::push::open(&kumru_core::push::pair_key(&[7u8; 32], "response"), &good, &v["sealed"]).is_err(), "yanlış sırla yanıt çözülemez");
    assert_eq!(pair(&c, json!({ "code": good, "expo_token": TOKEN })).await.0, 401);
    // Liste belirteç ve sır içermez.
    let (_, l, text) = api(&c, "GET", "/api/push/devices", "").await;
    assert_eq!(l["devices"].as_array().unwrap().len(), 1);
    assert!(!text.contains("ExponentPushToken") && !text.contains("secret"));
    // İmzalı istekler: imzasız/Bearer/yanlış imza/değiştirilmiş gövde/pencere dışı/tekrar reddedilir.
    let secret = inner["device_secret"].as_str().unwrap();
    let body = r#"{"privacy":"minimal"}"#;
    let now = c.clock.load(Ordering::SeqCst);
    let patch = |auth: String, body: &'static str| { let srv = &c.srv; async move { http(srv, "PATCH", "/api/pair", &[("Authorization", &auth)], body).await } };
    let code_of = |r: (u16, J, String)| (r.0, r.1["error"]["code"].as_str().unwrap_or("").to_string());
    assert_eq!(code_of(http(&c.srv, "PATCH", "/api/pair", &[], body).await), (401, "unauthorized".into()));
    assert_eq!(patch(format!("Bearer {secret}"), body).await.0, 401);
    assert_eq!(patch(signed("yanlis-sir", &dev, "PATCH", now, "nonce-0000000001", body), body).await.0, 401);
    assert_eq!(patch(signed(secret, &dev, "DELETE", now, "nonce-0000000002", body), body).await.0, 401, "yöntem imzada");
    assert_eq!(patch(signed(secret, &dev, "PATCH", now, "nonce-0000000003", body), r#"{"privacy":"sender_subject"}"#).await.0, 401, "gövde imzada");
    for ts in [now - 5 * 60 * 1000 - 1, now + 5 * 60 * 1000 + 1] {
        assert_eq!(code_of(patch(signed(secret, &dev, "PATCH", ts, "nonce-0000000004", body), body).await), (401, "stale_request".into()));
    }
    let auth = signed(secret, &dev, "PATCH", now - 4 * 60 * 1000, "nonce-0000000005", body);
    let (st, p, _) = patch(auth.clone(), body).await;
    assert_eq!((st, p["device"]["privacy"].as_str()), (200, Some("minimal")));
    assert!(sig_ok(&sid, &["resp", "PATCH", "nonce-0000000005"], &p["sig"]), "yanıt sunucu kimliğiyle imzalı");
    assert_eq!(code_of(patch(auth, body).await), (401, "replayed_request".into()));
    // Belirteç düz gövdede reddedilir; cihaz sırrından türetilen anahtarla (AAD = nonce) zarfta kabul edilir.
    let plain = r#"{"expo_token":"ExponentPushToken[yeni1]"}"#;
    assert_eq!(code_of(patch(signed(secret, &dev, "PATCH", now, "nonce-0000000006", plain), plain).await), (400, "sealed_required".into()));
    let dk = kumru_core::push::pair_key(secret.as_bytes(), "device");
    let z: &'static str = Box::leak(json!({ "sealed": kumru_core::push::seal(&dk, "nonce-0000000007", &json!({ "expo_token": "ExponentPushToken[yeni1]" })) }).to_string().into_boxed_str());
    assert_eq!(patch(signed(secret, &dev, "PATCH", now, "nonce-0000000008", z), z).await.1["error"]["code"], "bad_sealed", "AAD nonce'a bağlı");
    assert_eq!(patch(signed(secret, &dev, "PATCH", now, "nonce-0000000007", z), z).await.0, 200);
    let raw = kumru_core::secret::decrypt(&c.app.key, &c.app.db().query_row("SELECT value FROM settings WHERE key = 'push_devices_enc'", [], |r| r.get::<_, String>(0)).unwrap()).unwrap();
    assert!(raw.contains("ExponentPushToken[yeni1]"));
    // Kaldırınca eşleştirmeyle eklenen hesap silinir, var olan kalır.
    let new_id = inner["accounts"][0]["account_id"].as_i64().unwrap();
    let (st, d, _) = http(&c.srv, "DELETE", "/api/pair", &[("Authorization", &signed(secret, &dev, "DELETE", now, "nonce-0000000009", ""))], "").await;
    assert_eq!(st, 200);
    assert!(sig_ok(&sid, &["resp", "DELETE", "nonce-0000000009"], &d["sig"]));
    let db = c.app.db();
    assert!(!kumru_core::db::exists(&db, "SELECT 1 FROM accounts WHERE id = ?", [new_id]).unwrap());
    assert!(kumru_core::db::exists(&db, "SELECT 1 FROM accounts WHERE id = 1", []).unwrap());
    // Kayıt diskte şifreli: düz metin belirteç yok.
    let raw: String = db.query_row("SELECT value FROM settings WHERE key = 'push_devices_enc'", [], |r| r.get(0)).unwrap();
    assert!(raw.starts_with("v1:") && !raw.contains("Exponent"));
    assert!(c.calls.lock().unwrap().is_empty(), "eşleştirme dış ağa çıkmaz");
}

#[tokio::test]
async fn ai_kopyasi_yalniz_istenince() {
    let c = start(expo()).await;
    kumru_core::settings::patch(&c.app, &c.app.db(), json!({ "ai_provider": "anthropic", "ai_api_key": "sk-uydurma" }).as_object().unwrap()).unwrap();
    let (k, key) = code_key(&c).await;
    let (_, v, text) = pair(&c, json!({ "code": k, "expo_token": TOKEN, "sealed": sealed(&k, &key, json!({ "copy_ai": true })) })).await;
    assert!(!text.contains("sk-uydurma"), "yanıt düz metinde anahtar içermez");
    let inner = unseal(&k, &key, &v);
    assert_eq!(inner["ai"]["provider"], "anthropic");
    assert_eq!(inner["ai"]["api_key"], "sk-uydurma");
    // Elle girilen kodla (sırsız) düz eşleşme: yalnız cihaz kaydı, AI/hesap yok.
    let k = code(&c).await;
    let (st, v, text) = pair(&c, json!({ "code": k, "expo_token": TOKEN })).await;
    assert_eq!(st, 200);
    assert!(v["device_secret"].is_string() && v.get("ai").is_none() && !text.contains("sk-uydurma"));
}

#[tokio::test]
async fn push_gonderimi() {
    let c = start(expo()).await;
    let mut devs = Vec::new();
    for (tok, privacy) in [(TOKEN, "sender_subject"), ("ExponentPushToken[Olu1]", "minimal")] {
        let (k, key) = code_key(&c).await;
        let inner = json!({ "credentials_consent": true, "accounts": [{ "provider": "other", "email": "deniz@example.com", "password": "x", "imap": account()["imap"], "smtp": account()["smtp"] }] });
        let (_, v, _) = pair(&c, json!({ "code": k, "expo_token": tok, "privacy": privacy, "sealed": sealed(&k, &key, inner) })).await;
        devs.push(v);
    }
    let ev = |id: i64, account: i64| json!({ "message_id": id, "account_id": account, "from": { "name": "Elif Kaya", "email": "elif@example.net" }, "subject": "Yarın?" });
    // Hesabı izlenmeyen posta: istek yok.
    kumru_core::push::send_for(&c.app, &ev(1, 99)).await.unwrap();
    assert!(c.calls.lock().unwrap().is_empty());
    kumru_core::push::send_for(&c.app, &ev(1, 1)).await.unwrap();
    {
        let calls = c.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "https://exp.host/--/api/v2/push/send");
        let m = calls[0].1.as_array().unwrap();
        assert_eq!((m[0]["title"].as_str(), m[0]["body"].as_str()), (Some("Elif Kaya"), Some("Yarın?")));
        assert_eq!((m[1]["title"].as_str(), m[1]["body"].as_str()), (Some("Kumru"), Some("Yeni önemli posta"))); // gizlilik: gönderen/konu yok
        assert!(!m[1].to_string().contains("Elif"));
    }
    // DeviceNotRegistered: ikinci cihaz pasif.
    let (_, l, _) = api(&c, "GET", "/api/push/devices", "").await;
    let active: Vec<bool> = l["devices"].as_array().unwrap().iter().map(|d| d["active"].as_bool().unwrap()).collect();
    assert_eq!(active, vec![true, false]);
    // Tekrar önleme: aynı posta ikinci kez gitmez.
    kumru_core::push::send_for(&c.app, &ev(1, 1)).await.unwrap();
    assert_eq!(c.calls.lock().unwrap().len(), 1);
    // Hız sınırı: dakikada 5 (ilk posta dahil); bir dakika sonra yeniden açılır.
    for id in 2..=8 {
        kumru_core::push::send_for(&c.app, &ev(id, 1)).await.unwrap();
    }
    assert_eq!(c.calls.lock().unwrap().len(), 5);
    c.clock.fetch_add(61_000, Ordering::SeqCst);
    kumru_core::push::send_for(&c.app, &ev(9, 1)).await.unwrap();
    assert_eq!(c.calls.lock().unwrap().len(), 6);
    // Uç uç kaldırma (arayüzden).
    let id = devs[0]["device_id"].as_str().unwrap();
    assert_eq!(api(&c, "DELETE", &format!("/api/push/devices/{id}"), "").await.0, 200);
    assert_eq!(api(&c, "DELETE", &format!("/api/push/devices/{id}"), "").await.0, 404);
}

#[test]
fn harcama_hesabi() {
    use kumru_core::budget::cost;
    let (usd, est) = cost(Some("claude-haiku-5-5"), Some((100_000, 1_000_000)), (0, 0));
    assert!((usd - 0.51).abs() < 1e-9 && !est);
    assert!((cost(Some("claude-haiku-5-5"), Some((200_000, 0)), (0, 0)).0 - 0.10).abs() < 1e-9); // 100K üstü istem: 0.50 $/M
    let (usd, est) = cost(Some("bilinmeyen-model"), Some((1000, 1000)), (0, 0));
    assert!((usd - 0.06).abs() < 1e-9 && est); // en yüksek fiyatla tahmini
    let (usd, est) = cost(Some("claude-haiku-5-5"), None, (3000, 300));
    assert!(est && usd > 0.0);
}

#[tokio::test]
async fn ai_harcama_siniri() {
    // Anthropic taklidi: her çağrı 100K girdi + 1M çıktı token bildirir (Haiku 5.5: 0,51 $; iki çağrı 1 $ sınırını aşar).
    let reply: Reply = Arc::new(|_, _| (200, json!({ "content": [{ "type": "text", "text": "{\"points\":[\"a\"],\"asked_of_you\":\"\"}" }], "stop_reason": "end_turn", "usage": { "input_tokens": 100_000, "output_tokens": 1_000_000 } })));
    let calls: Calls = Default::default();
    let app = App::create(AppOptions { quiet: true, no_backends: true, fetch: Some(fetch(calls.clone(), reply)), ..Default::default() }).unwrap();
    {
        let db = app.db();
        kumru_core::demo::seed(&app, &db, now_ms()).unwrap();
        kumru_core::settings::patch(&app, &db, json!({ "ai_provider": "anthropic", "ai_api_key": "sk-uydurma" }).as_object().unwrap()).unwrap();
        kumru_core::budget::set_limit(&app, &db, json!({ "limit_usd": 1.0 }).as_object().unwrap()).unwrap();
    }
    let mut events = app.subscribe();
    let tid: i64 = app.db().query_row("SELECT id FROM threads LIMIT 1", [], |r| r.get(0)).unwrap();
    let body = json!({ "thread_id": tid });
    for _ in 0..2 {
        kumru_core::ai::summarize(&app, body.as_object().unwrap()).await.expect("özet");
    }
    let e = kumru_core::ai::summarize(&app, body.as_object().unwrap()).await.unwrap_err();
    assert_eq!((e.status, e.code.as_str()), (409, "ai_budget_exceeded"));
    assert_eq!(calls.lock().unwrap().len(), 2, "sınırdan sonra sağlayıcıya istek gitmez");
    let s = kumru_core::budget::status(&app, &app.db()).unwrap();
    assert_eq!((s["exceeded"].as_bool(), s["estimated"].as_bool()), (Some(true), Some(false)));
    let mut saw = false;
    while let Ok(ev) = events.try_recv() {
        saw |= ev.0 == "ai_budget";
    }
    assert!(saw, "ai_budget olayı yayıldı");
}

#[test]
fn yerel_adres_kurali() {
    use kumru_core::push::local_origin;
    for ok in ["http://192.168.1.20:8094", "http://10.0.0.5", "https://172.16.3.4:1", "http://169.254.1.1", "http://127.0.0.1:7878", "http://[fd12::1]:80", "http://[fe80::1]", "http://[::1]:9", "http://kumru.local:8094"] {
        assert!(local_origin(ok), "{ok}");
    }
    for bad in ["http://kumru.example.com", "https://203.0.113.9:8094", "http://172.32.0.1", "http://[2001:db8::1]", "http://.local", "http://local", "ftp://192.168.1.2", "http://8.8.8.8"] {
        assert!(!local_origin(bad), "{bad}");
    }
}

#[tokio::test]
async fn yabanci_adresle_qr_uretilmez() {
    let app = App::create(AppOptions { demo: true, quiet: true, ..Default::default() }).expect("uygulama");
    let srv = serve(app, ServerOptions { port: 0, allowed_hosts: vec!["kumru.example.com".into()], ..Default::default() }).await.expect("sunucu");
    let ck = cookie(&srv).await;
    let mut s = tokio::net::TcpStream::connect(srv.addr).await.unwrap();
    s.write_all(format!("POST /api/push/pair-code HTTP/1.1\r\nConnection: close\r\nHost: kumru.example.com\r\nOrigin: http://kumru.example.com\r\nCookie: {ck}\r\nContent-Length: 0\r\n\r\n").as_bytes()).await.unwrap();
    let mut raw = String::new();
    s.read_to_string(&mut raw).await.unwrap();
    assert!(raw.starts_with("HTTP/1.1 403") && raw.contains("lan_only") && !raw.contains("kumru_pair"), "{raw}");
}

#[tokio::test]
async fn ortak_hesap_son_cihaz_kalkinca_silinir() {
    let c = start(expo()).await;
    let mut devs = Vec::new();
    for _ in 0..2 {
        let (k, key) = code_key(&c).await;
        let inner = json!({ "credentials_consent": true, "accounts": [account()] });
        let (st, v, _) = pair(&c, json!({ "code": k, "expo_token": TOKEN, "sealed": sealed(&k, &key, inner) })).await;
        assert_eq!(st, 200, "{v}");
        devs.push((v["device_id"].as_str().unwrap().to_string(), unseal(&k, &key, &v)["accounts"][0]["account_id"].as_i64().unwrap()));
    }
    assert_eq!(devs[0].1, devs[1].1, "iki telefon aynı hesabı izler");
    let exists = || kumru_core::db::exists(&c.app.db(), "SELECT 1 FROM accounts WHERE id = ?", [devs[0].1]).unwrap();
    // Hesabı yaratan ilk cihaz kalkınca ikincisi hâlâ izlediği için hesap kalır...
    assert_eq!(api(&c, "DELETE", &format!("/api/push/devices/{}", devs[0].0), "").await.0, 200);
    assert!(exists());
    // ...ikincisi (son cihaz) kalkınca hesap sunucudan silinir.
    assert_eq!(api(&c, "DELETE", &format!("/api/push/devices/{}", devs[1].0), "").await.0, 200);
    assert!(!exists(), "son cihaz kalkınca eşleştirmenin yarattığı hesap silinmeli");
}
