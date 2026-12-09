// Telefon eşleştirme ve Expo push bildirimi (yalnız Rust motoru; Node 501 döner). Sözleşme: docs/API.md §18.
// Akış: arayüz tek kullanımlık kod üretir (QR) -> telefon yerel ağdan POST /api/pair ile kod + Expo belirteci + (açık onayla) izlenecek
// hesapları gönderir -> hesaplar bu sunucuya olağan hesap olarak eklenir (mevcut IMAP IDLE arka ucu izler) -> yeni "Önemli" postada
// (mail.rs on_new_inbox_message) eşleşmiş cihazlara https://exp.host üzerinden bildirim gider.
// Güvenlik: kod 5 dk, tek kullanımlık, 5 hatalı denemede silinir; belirteç ve cihaz kayıtları diskte şifreli (settings.push_devices_enc);
// belirteç, hesap bilgisi ve sırlar günlüğe yazılmaz; ağda yalnız QR'daki sırla şifreli zarfta (sealed) taşınır.
use crate::app::App;
use crate::db::{exec, row};
use crate::secret::{decrypt, encrypt, hmac_sha256};
use crate::util::*;
use rusqlite::Connection;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

const EXPO_URL: &str = "https://exp.host/--/api/v2/push/send";
const CODE_MS: i64 = 5 * 60 * 1000;
const CODE_TRIES: u32 = 5;
const MAX_DEVICES: usize = 10;
const MAX_ACCOUNTS: usize = 10;
/// Cihaz başına dakikada en çok bu kadar bildirim; fazlası düşer.
const RATE_PER_MIN: usize = 5;
const STORE_KEY: &str = "push_devices_enc";

struct Code {
    code: String,
    /// QR'daki eşleştirme sırrı (32 bayt): hassas alanların şifreleme anahtarı bundan türetilir. Kodla birlikte silinir.
    key: [u8; 32],
    expires: i64,
    fails: u32,
}
/// cihaz -> (son bir dakikadaki gönderim anları, bildirimi gitmiş posta kimlikleri)
type Sent = HashMap<String, (Vec<i64>, HashSet<i64>)>;
#[derive(Default)]
pub struct Push {
    code: Mutex<Option<Code>>,
    sent: Mutex<Sent>,
}

// ---- kalıcı kayıt (şifreli JSON dizisi) ----
fn load(app: &App, db: &Connection) -> Res<Vec<Obj>> {
    match row(db, "SELECT value FROM settings WHERE key = ?", [STORE_KEY])? {
        Some(r) => Ok(serde_json::from_str(&decrypt(&app.key, gs(&r, "value")).map_err(internal)?)?),
        None => Ok(Vec::new()),
    }
}
fn save(app: &App, db: &Connection, list: &[Obj]) -> Res<()> {
    let v = encrypt(&app.key, &serde_json::to_string(list)?);
    exec(db, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [STORE_KEY, v.as_str()]).map(|_| ())
}
fn secret_hash(app: &App, secret: &str) -> String {
    hex(&hmac_sha256(&app.key, format!("push-device:{secret}").as_bytes()))
}
fn view(d: &Obj) -> J {
    json!({ "id": d["id"], "name": d["name"], "accounts": d["accounts"], "privacy": d["privacy"], "active": d["active"], "created_at": d["created_at"] })
}

// ---- oturumlu uçlar (arayüz) ----
/// POST /api/push/pair-code: yeni kod (öncekini geçersiz kılar). qr: telefonun okuyacağı metin (sunucu adresi + kod).
pub fn new_code(app: &App, origin: &str) -> Res<J> {
    const ALPHA: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 harf: karışan 0/O, 1/I yok; 8 harf = 40 bit
    let code: String = random(8).iter().map(|b| ALPHA[(*b & 31) as usize] as char).collect();
    let expires = app.now() + CODE_MS;
    let key: [u8; 32] = random(32).try_into().expect("32");
    *app.push.code.guard() = Some(Code { code: code.clone(), key, expires, fails: 0 });
    // Sır yalnız QR'da (kamerayla okunur); elle girilen 8 harfli kodla sır yoktur: hesap ve AI aktarımı kapalı kalır.
    let qr = json!({ "kumru_pair": 1, "server": origin, "code": code, "key": b64url(&key) }).to_string();
    Ok(json!({ "code": code, "expires_at": expires, "server": origin, "qr": qr }))
}
pub fn list(app: &App) -> Res<J> {
    Ok(json!({ "devices": load(app, &app.db())?.iter().map(view).collect::<Vec<_>>() }))
}
/// DELETE /api/push/devices/:id
pub async fn remove(app: &Arc<App>, id: &str) -> Res<J> {
    let d = {
        let db = app.db();
        let mut all = load(app, &db)?;
        let i = all.iter().position(|d| gs(d, "id") == id).ok_or_else(|| err(404, "not_found", "cihaz yok"))?;
        let d = all.remove(i);
        save(app, &db, &all)?;
        d
    };
    drop_created_accounts(app, &d).await;
    Ok(json!({ "ok": true }))
}

/// Eşleştirmeyle eklenen hesaplar, başka cihaz izlemiyorsa silinir (sunucuda kimlik ve posta kalmasın).
async fn drop_created_accounts(app: &Arc<App>, d: &Obj) {
    app.push.sent.guard().remove(gs(d, "id"));
    let still: HashSet<i64> = load(app, &app.db()).unwrap_or_default().iter().flat_map(|o| o["accounts"].as_array().cloned().unwrap_or_default()).filter_map(|v| v.as_i64()).collect();
    for id in d["created_accounts"].as_array().cloned().unwrap_or_default().iter().filter_map(|v| v.as_i64()).filter(|i| !still.contains(i)) {
        if let Err(e) = crate::accounts::delete_account(app, &id.to_string()).await {
            if e.status != 404 {
                app.log(&format!("eşleşme kaldırıldı, hesap silinemedi: {}", e.code));
            }
        }
    }
}

// ---- /api/pair (çerezsiz; yalnız yerel ağ: server.rs) ----
fn valid_token(t: &str) -> bool {
    t.len() <= 200 && crate::re!(r"^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$").is_match(t)
}
fn privacy_of(b: &Obj) -> Res<String> {
    match g(b, "privacy") {
        J::Null => Ok("sender_subject".into()),
        J::String(s) if s == "sender_subject" || s == "minimal" => Ok(s.clone()),
        _ => Err(bad("privacy 'sender_subject' ya da 'minimal' olmalı")),
    }
}
/// Kodu doğrular ve tüketir. Hatalı denemeler sayılır; 5.'de kod silinir (yenisi arayüzden üretilmeli).
fn take_code(app: &App, given: &str) -> Res<[u8; 32]> {
    let mut slot = app.push.code.guard();
    let now = app.now();
    let Some(c) = slot.as_mut().filter(|c| now <= c.expires) else {
        *slot = None;
        return Err(err(401, "bad_pair_code", "Eşleştirme kodu yok ya da süresi dolmuş; arayüzden yeni kod üretin"));
    };
    if ct_eq(given.to_uppercase().as_bytes(), c.code.as_bytes()) {
        let key = c.key;
        *slot = None; // kod ve sır tek kullanımlık
        return Ok(key);
    }
    c.fails += 1;
    if c.fails >= CODE_TRIES {
        *slot = None;
        return Err(err(429, "too_many_attempts", "Çok fazla hatalı kod; arayüzden yeni kod üretin"));
    }
    Err(err(401, "bad_pair_code", "Eşleştirme kodu hatalı"))
}
/// Authorization: Bearer <cihaz sırrı> -> cihaz dizini.
fn by_secret(app: &App, all: &[Obj], auth: &str) -> Res<usize> {
    let s = auth.strip_prefix("Bearer ").unwrap_or("").trim();
    let h = secret_hash(app, s);
    all.iter().position(|d| !s.is_empty() && ct_eq(gs(d, "secret_hash").as_bytes(), h.as_bytes())).ok_or_else(|| err(401, "unauthorized", "Cihaz sırrı geçersiz"))
}

pub async fn pair_endpoint(app: &Arc<App>, method: &str, auth: &str, b: &Obj) -> Res<J> {
    match method {
        "POST" => pair(app, b).await,
        "PATCH" => {
            let db = app.db();
            let mut all = load(app, &db)?;
            let i = by_secret(app, &all, auth)?;
            if b.contains_key("privacy") {
                all[i].insert("privacy".into(), json!(privacy_of(b)?));
            }
            if let Some(t) = b.get("expo_token") {
                let t = t.as_str().filter(|t| valid_token(t)).ok_or_else(|| bad("expo_token geçersiz"))?;
                all[i].insert("token".into(), json!(t));
                all[i].insert("active".into(), json!(true));
            }
            save(app, &db, &all)?;
            Ok(json!({ "ok": true, "device": view(&all[i]) }))
        }
        "DELETE" => {
            let d = {
                let db = app.db();
                let mut all = load(app, &db)?;
                let i = by_secret(app, &all, auth)?;
                let d = all.remove(i);
                save(app, &db, &all)?;
                d
            };
            drop_created_accounts(app, &d).await;
            Ok(json!({ "ok": true }))
        }
        _ => Err(err(405, "method_not_allowed", "Bu yol için yöntem desteklenmiyor")),
    }
}

async fn pair(app: &Arc<App>, b: &Obj) -> Res<J> {
    // Önce gövde doğrulanır (kod boşa harcanmasın), sonra kod tüketilir.
    let token = gs(b, "expo_token").to_string();
    if !valid_token(&token) {
        return Err(bad("expo_token geçersiz (ExponentPushToken[...])"));
    }
    let privacy = privacy_of(b)?;
    let name = cut(gs(b, "name").trim(), 60).replace(['\r', '\n'], " ");
    // Hassas alanlar yalnız şifreli zarfta (sealed) kabul edilir: düz HTTP'de yerel ağ dinleyicisi okuyamasın.
    if ["accounts", "copy_ai", "credentials_consent", "ai"].iter().any(|k| !g(b, k).is_null()) {
        return Err(err(400, "sealed_required", "Hesap bilgileri ve AI kopyası yalnız şifreli zarfla (sealed, QR'daki sır) gönderilebilir"));
    }
    let sealed = g(b, "sealed");
    if !sealed.is_null() && !sealed.is_object() {
        return Err(bad("sealed nesne olmalı"));
    }
    if load(app, &app.db())?.len() >= MAX_DEVICES {
        return Err(err(409, "too_many_devices", format!("En çok {MAX_DEVICES} cihaz eşleşebilir; önce birini kaldırın")));
    }
    let code = gs(b, "code").to_uppercase();
    let key = take_code(app, &code)?;
    let inner = if sealed.is_null() { Obj::new() } else {
        match open(&pair_key(&key, "request"), &code, sealed)? {
            J::Object(o) => o,
            _ => return Err(err(400, "bad_sealed", "Şifreli zarf çözülemedi")),
        }
    };
    let accounts = match g(&inner, "accounts") {
        J::Null => Vec::new(),
        J::Array(a) if a.len() <= MAX_ACCOUNTS && a.iter().all(|x| x.is_object()) => a.clone(),
        _ => return Err(bad(format!("accounts en çok {MAX_ACCOUNTS} hesap nesnesi içeren dizi olmalı"))),
    };
    // Kimlik aktarımı yalnız açık onayla.
    if !accounts.is_empty() && g(&inner, "credentials_consent") != &J::Bool(true) {
        return Err(err(400, "consent_required", "Hesap bilgileri yalnız credentials_consent: true ile gönderilebilir"));
    }

    let (mut watched, mut created, mut results) = (Vec::<i64>::new(), Vec::<i64>::new(), Vec::new());
    for a in &accounts {
        let body = a.as_object().cloned().unwrap_or_default();
        match crate::accounts::add_account(app, &body).await {
            Ok(v) => {
                let id = v["id"].as_i64().unwrap_or(0);
                watched.push(id);
                created.push(id);
                results.push(json!({ "ok": true, "account_id": id, "created": true }));
            }
            Err(e) if e.code == "account_exists" => {
                let email = js_str(g(&body, "email")).trim().to_string();
                let id = row(&app.db(), "SELECT id FROM accounts WHERE lower(email) = lower(?)", [email])?.map(|r| gi(&r, "id"));
                if let Some(id) = id {
                    watched.push(id);
                }
                results.push(json!({ "ok": id.is_some(), "account_id": id, "created": false }));
            }
            Err(e) => results.push(json!({ "ok": false, "error": { "code": e.code, "message": e.message } })),
        }
    }
    let secret = b64url(&random(32));
    let id = hex(&random(8));
    let ai = if g(&inner, "copy_ai") == &J::Bool(true) { ai_copy(app)? } else { J::Null };
    {
        let db = app.db();
        let mut all = load(app, &db)?;
        all.push(json!({ "id": id, "name": name, "token": token, "secret_hash": secret_hash(app, &secret), "accounts": watched, "created_accounts": created,
            "privacy": privacy, "active": true, "created_at": app.now() }).as_object().cloned().unwrap_or_default());
        save(app, &db, &all)?;
    }
    app.log(&format!("telefon eşleşti ({} hesap izleniyor)", watched.len()));
    if sealed.is_null() {
        // Elle girilen kodla düz eşleşme: hesap/AI aktarımı yok; cihaz sırrı düz döner (bkz. API.md §18.2 risk notu).
        return Ok(json!({ "device_id": id, "device_secret": secret, "summary": { "ok": 0, "failed": 0 } }));
    }
    // Hesap sonuçları (hata iletileri dahil) zarfta; düz yanıtta yalnız sayılar.
    let ok = results.iter().filter(|r| r["ok"] == true).count();
    let summary = json!({ "ok": ok, "failed": results.len() - ok });
    Ok(json!({ "device_id": id, "summary": summary, "sealed": seal(&pair_key(&key, "response"), &code, &json!({ "device_secret": secret, "accounts": results, "ai": ai })) }))
}

// ---- eşleştirme zarfı: HKDF-SHA256(sır, tuz "kumru-pair-v1", bilgi "request"|"response") -> AES-256-GCM, 12 bayt nonce, AAD = kod ----
/// RFC 5869 HKDF-SHA256, 32 bayt çıktı (tek blok): PRK = HMAC(tuz, IKM); OKM = HMAC(PRK, bilgi || 0x01).
pub fn pair_key(secret: &[u8], info: &str) -> [u8; 32] {
    let prk = hmac_sha256(b"kumru-pair-v1", secret);
    hmac_sha256(&prk, &[info.as_bytes(), &[1u8]].concat()).try_into().expect("32")
}
/// {"nonce": b64url(12 bayt), "data": b64url(şifreli metin || 16 bayt etiket)}
pub fn seal(key: &[u8; 32], aad: &str, plain: &J) -> J {
    use aes_gcm::aead::{Aead, KeyInit, Payload};
    let nonce: [u8; 12] = random(12).try_into().expect("12");
    let data = aes_gcm::Aes256Gcm::new(key.into()).encrypt((&nonce).into(), Payload { msg: plain.to_string().as_bytes(), aad: aad.as_bytes() }).expect("AES-GCM");
    json!({ "nonce": b64url(&nonce), "data": b64url(&data) })
}
pub fn open(key: &[u8; 32], aad: &str, sealed: &J) -> Res<J> {
    use aes_gcm::aead::{Aead, KeyInit, Payload};
    let bad_s = || err(400, "bad_sealed", "Şifreli zarf çözülemedi (sır ya da kod uyuşmuyor)");
    let dec = |k: &str| sealed[k].as_str().and_then(|s| base64::Engine::decode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, s).ok());
    let nonce: [u8; 12] = dec("nonce").and_then(|n| n.try_into().ok()).ok_or_else(bad_s)?;
    let data = dec("data").ok_or_else(bad_s)?;
    let plain = aes_gcm::Aes256Gcm::new(key.into()).decrypt((&nonce).into(), Payload { msg: &data, aad: aad.as_bytes() }).map_err(|_| bad_s())?;
    serde_json::from_slice(&plain).map_err(|_| bad_s())
}

/// Sunucudaki AI ayarının telefona kopyası (yalnız istekte copy_ai: true ise). Sahte/yerel olmayan bulut sağlayıcısı yoksa null.
fn ai_copy(app: &App) -> Res<J> {
    let db = app.db();
    let st = crate::settings::get(app, &db)?;
    let p = gs(&st, "ai_provider");
    if p.is_empty() || p == "mock" {
        return Ok(J::Null);
    }
    Ok(json!({ "provider": p, "model": st["ai_model"], "base_url": st["ai_base_url"], "api_key": crate::settings::ai_key(app, &db)? }))
}

// ---- gönderim ----
fn message(d: &Obj, ev: &J) -> J {
    let (title, body) = if gs(d, "privacy") == "minimal" {
        ("Kumru".to_string(), "Yeni önemli posta".to_string())
    } else {
        let from = ev["from"]["name"].as_str().filter(|s| !s.is_empty()).or(ev["from"]["email"].as_str()).unwrap_or("Kumru");
        let subj = ev["subject"].as_str().filter(|s| !s.is_empty()).unwrap_or("(konu yok)");
        (cut(from, 100).to_string(), cut(subj, 200).to_string())
    };
    json!({ "to": d["token"], "title": title, "body": body, "sound": "default", "data": { "type": "new_mail" } })
}

/// Yeni "Önemli" posta (mail.rs): hesabı izleyen etkin cihazlara bildirim. Ağ çağrısı ayrı görevde; demo ağ kullanmaz.
pub fn on_important(app: &Arc<App>, ev: J) {
    let (Ok(rt), false) = (tokio::runtime::Handle::try_current(), app.demo) else { return };
    let app = app.clone();
    rt.spawn(async move {
        if let Err(e) = send_for(&app, &ev).await {
            app.log(&format!("push gönderilemedi: {}", e.code));
        }
    });
}

pub async fn send_for(app: &Arc<App>, ev: &J) -> Res<()> {
    let (account, msg_id) = (ev["account_id"].as_i64(), ev["message_id"].as_i64().unwrap_or(-1));
    let targets: Vec<Obj> = load(app, &app.db())?.into_iter()
        .filter(|d| gb(d, "active") && d["accounts"].as_array().is_some_and(|a| account.is_some_and(|x| a.contains(&json!(x))))).collect();
    let now = app.now();
    let (mut msgs, mut ids) = (Vec::new(), Vec::new());
    {
        let mut sent = app.push.sent.guard();
        for d in &targets {
            let (times, seen) = sent.entry(gs(d, "id").to_string()).or_default();
            if seen.contains(&msg_id) {
                continue; // tekrar önleme
            }
            times.retain(|t| now - t < 60_000);
            if times.len() >= RATE_PER_MIN {
                continue; // hız sınırı: fazlası düşer
            }
            // shortcut: bellek sınırı için küme dolunca boşaltılır (yeniden başlatmada da sıfırlanır); kalıcı tekrar önleme gerekirse db'ye yaz.
            if seen.len() >= 1000 {
                seen.clear();
            }
            seen.insert(msg_id);
            times.push(now);
            msgs.push(message(d, ev));
            ids.push(gs(d, "id").to_string());
        }
    }
    if msgs.is_empty() {
        return Ok(());
    }
    let mut r = crate::http::Request::new("POST", EXPO_URL);
    r.headers = vec![("accept", "application/json".into()), ("content-type", "application/json".into())];
    r.body = J::Array(msgs).to_string().into_bytes();
    r.timeout = std::time::Duration::from_secs(15);
    // shortcut: 429/5xx yeniden denenmez (bildirim düşer); kayıp görülürse üstel geri çekilmeyle yeniden deneme eklenir.
    let res = crate::http::request(app, r).await.map_err(|e| err(502, "push_unreachable", e.code))?;
    if !(200..300).contains(&res.status) {
        return Err(err(502, "push_error", format!("HTTP {}", res.status)));
    }
    let tickets = res.json()["data"].as_array().cloned().unwrap_or_default();
    let dead: Vec<&String> = ids.iter().zip(&tickets).filter(|(_, t)| t["status"] == "error" && t["details"]["error"] == "DeviceNotRegistered").map(|(i, _)| i).collect();
    if !dead.is_empty() {
        let db = app.db();
        let mut all = load(app, &db)?;
        for d in all.iter_mut().filter(|d| dead.iter().any(|x| x.as_str() == gs(d, "id"))) {
            d.insert("active".into(), json!(false));
        }
        save(app, &db, &all)?;
        app.log(&format!("push: {} cihaz artık kayıtlı değil, pasifleştirildi", dead.len()));
    }
    Ok(())
}
