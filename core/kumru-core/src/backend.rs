// Gerçek hesap arka ucu: IMAP eşitleme + IDLE, SMTP gönderim. Node karşılığı: src/imap.js (ImapBackend).
// Posta protokolleri kumru-mail sandığındadır; burada veritabanı eşlemesi, hesap durumu ve zamanlama vardır.
//
// Bağlantı düzeni: hesap başına bir eylem/eşitleme bağlantısı (`client`, tokio kilidi arkasında) + bir IDLE bağlantısı (Watcher).
// Kilit kuralı: veritabanı kilidi (std) hiçbir await boyunca tutulmaz; bağlantı kilidi tutulurken veritabanı kısa süreli alınabilir,
// tersi olmaz. Kural eylemleri (afterArrival) bağlantı kilidi BIRAKILDIKTAN sonra çalışır: eylemler aynı kilidi ister.
use crate::app::App;
use crate::db::*;
use crate::store::{delete_messages, ingest, Addr, NewAttachment, NewMessage};
use crate::util::*;
use kumru_mail::{AccountConfig, Auth, Credentials, ErrorKind, Flags, ImapClient, LocalFolder, MailError, ParsedMessage, Role, Security, ServerConfig, Timeouts, WatchEvent, Watcher};
use rusqlite::params;
use serde_json::json;
use std::collections::HashMap;
use std::ops::{Deref, DerefMut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

/// Arka uç hatası: arayüzün gösterebileceği kod + ileti. Şifre/anahtar içermez.
#[derive(Debug, Clone)]
pub struct Fail {
    pub code: String,
    pub message: String,
    pub detail: String,
    /// Hata OAuth hesabının bağlantısında oluştu (kimlik hatası iletisi buna göre seçilir).
    pub oauth: bool,
}
impl Fail {
    pub fn new(code: &str, message: impl Into<String>) -> Fail {
        Fail { code: code.into(), message: message.into(), detail: String::new(), oauth: false }
    }
    /// Eylem sırasında (istek içinde) oluşan posta sunucusu hatası: Node'da yakalanmamış istisna gibi 500 döner.
    pub fn http(self) -> HttpError {
        internal(format!("posta sunucusu: {} {}", self.code, self.detail))
    }
}
impl From<MailError> for Fail {
    fn from(e: MailError) -> Fail {
        Fail { code: e.code().into(), message: e.message().into(), detail: e.detail, oauth: false }
    }
}
impl From<HttpError> for Fail {
    fn from(e: HttpError) -> Fail {
        Fail { code: e.code, message: e.message, detail: e.detail.unwrap_or_default(), oauth: false }
    }
}
/// Sınama sonucu satırı: {ok:true} ya da {ok:false, code, message, detail} (Node explainError biçimi).
pub fn result_json(r: &Result<(), MailError>) -> J {
    match r {
        Ok(()) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "code": e.code(), "message": e.message(), "detail": e.detail }),
    }
}

/// Hesap satırı (ya da doğrulanmış istek) + kimlik -> bağlantı ayarı.
pub fn account_config(a: &Obj, auth: Auth) -> Result<AccountConfig, Fail> {
    let srv = |k: &str| -> Result<ServerConfig, Fail> {
        let bad = || Fail::new("unknown", "Geçersiz hesap ayarı.");
        Ok(ServerConfig { host: gs(a, &format!("{k}_host")).into(), port: u16::try_from(gi(a, &format!("{k}_port"))).map_err(|_| bad())?, security: Security::parse(gs(a, &format!("{k}_security"))).ok_or_else(bad)? })
    };
    Ok(AccountConfig { imap: srv("imap")?, smtp: srv("smtp")?, credentials: Credentials { username: gs(a, "username").into(), auth }, timeouts: Timeouts::default() })
}

/// Ayrıştırılmış posta -> depo kaydı (Node `ingest()` içindeki alan eşlemesi).
pub fn new_message(p: ParsedMessage, account_id: i64, folder_id: i64, uid: Option<i64>, flags: Flags) -> NewMessage {
    let addr = |a: kumru_mail::Addr| Addr { name: a.name, email: a.email };
    let list = |v: Vec<kumru_mail::Addr>| v.into_iter().map(addr).collect::<Vec<_>>();
    NewMessage {
        account_id, folder_id, uid, msgid: p.msgid, in_reply_to: p.in_reply_to, references: p.refs, subject: p.subject, from: addr(p.from),
        to: list(p.to), cc: list(p.cc), reply_to: list(p.reply_to), date: p.date_ms.filter(|d| *d != 0).unwrap_or_else(now_ms),
        text: p.text.unwrap_or_default(), html: p.html.filter(|h| !h.is_empty()),
        attachments: p.attachments.into_iter().map(|a| NewAttachment { filename: a.filename, mime: if a.mime.is_empty() { "application/octet-stream".into() } else { a.mime },
            size: a.size as i64, cid: a.cid, inline: a.inline, content: a.content, part: a.part }).collect(),
        headers: p.headers.into_iter().collect(), seen: flags.seen, flagged: flags.flagged, answered: flags.answered, ..Default::default()
    }
}

/// Kilitli, kullanılabilir IMAP bağlantısı.
pub struct Client<'a>(tokio::sync::MutexGuard<'a, Option<ImapClient>>);
impl Deref for Client<'_> {
    type Target = ImapClient;
    fn deref(&self) -> &ImapClient {
        self.0.as_ref().expect("bağlantı client() içinde kuruldu")
    }
}
impl DerefMut for Client<'_> {
    fn deref_mut(&mut self) -> &mut ImapClient {
        self.0.as_mut().expect("bağlantı client() içinde kuruldu")
    }
}

/// IDLE kopukken yoklama aralığı (bağlıyken `poll_ms`, varsayılan 5 dk).
pub const IDLE_DOWN_POLL: Duration = Duration::from_secs(2 * 60);

pub struct Backend {
    pub account_id: i64,
    client: tokio::sync::Mutex<Option<ImapClient>>,
    /// Aynı anda tek tam eşitleme.
    syncing: tokio::sync::Mutex<()>,
    /// Hesap satırında gösterilen durum: connecting | syncing | connected | auth_error | offline | error
    status: Mutex<J>,
    stopped: AtomicBool,
    /// Sıradaki turda eşitlenecek klasör yolları (ör. Gmail'de gönderimden sonra Gönderilenler).
    poked: Mutex<Vec<String>>,
    wake: tokio::sync::Notify,
    task: Mutex<Option<tokio::task::JoinHandle<()>>>,
}

enum Ev {
    Watch(Option<WatchEvent>),
    Poll,
    Retry,
    Poke,
}

impl Backend {
    pub fn new(account_id: i64) -> Arc<Backend> {
        Arc::new(Backend {
            account_id, client: tokio::sync::Mutex::new(None), syncing: tokio::sync::Mutex::new(()),
            status: Mutex::new(json!({ "state": "connecting", "error": null, "last_sync": null })), stopped: AtomicBool::new(true),
            poked: Mutex::new(Vec::new()), wake: tokio::sync::Notify::new(), task: Mutex::new(None),
        })
    }

    pub fn status(&self) -> J {
        self.status.guard().clone()
    }
    fn state(&self) -> String {
        self.status()["state"].as_str().unwrap_or("").to_string()
    }

    fn set_status(&self, app: &App, state: &str, error: Option<(&str, &str)>) {
        let err = error.map(|(code, message)| json!({ "code": code, "message": message }));
        let status = {
            let mut s = self.status.guard();
            let last = if state == "connected" { json!(now_ms()) } else { s["last_sync"].clone() };
            *s = json!({ "state": state, "error": err, "last_sync": last });
            s.clone()
        };
        let legacy = match state { "syncing" => "syncing", "connected" => "idle", _ => "error" };
        let mut ev = json!({ "account_id": self.account_id, "state": legacy, "status": status });
        if let Some(e) = err {
            ev["error"] = e;
        }
        app.emit(&app.db(), "sync", ev);
    }

    fn account(&self, app: &App) -> Result<Obj, Fail> {
        row(&app.db(), "SELECT * FROM accounts WHERE id = ?", [self.account_id])?.ok_or_else(|| Fail::new("no_account", "hesap yok"))
    }
    fn is_gmail(&self, app: &App) -> bool {
        self.account(app).is_ok_and(|a| gb(&a, "is_gmail"))
    }

    /// Bağlantı ayarı + kimlik. OAuth hesabında erişim anahtarı bellekten gelir, süresi dolmak üzereyse önce yenilenir.
    pub async fn cfg(&self, app: &Arc<App>, force: bool) -> Result<AccountConfig, Fail> {
        let a = self.account(app)?;
        let auth = if gs(&a, "auth") == "oauth" {
            Auth::XOAuth2(crate::oauth::access_token(app, self.account_id, force).await.map_err(Fail::from)?)
        } else {
            Auth::Password(crate::secret::decrypt(&app.key, gs(&a, "secret_enc")).map_err(|_| Fail::new("unknown", "Kayıtlı şifre çözülemedi."))?)
        };
        let mut cfg = account_config(&a, auth)?;
        if let Some(ms) = app.opts.idle_ms {
            cfg.timeouts.idle = Duration::from_millis(ms);
        }
        Ok(cfg)
    }

    /// Eylem/eşitleme bağlantısını kilitler; kopuksa yeniden kurar.
    pub async fn client(&self, app: &Arc<App>) -> Result<Client<'_>, Fail> {
        let mut g = self.client.lock().await;
        if !g.as_ref().is_some_and(|c| c.is_usable()) {
            *g = None;
            let cfg = self.cfg(app, false).await?;
            let oauth = matches!(cfg.credentials.auth, Auth::XOAuth2(_));
            let c = match ImapClient::connect(&cfg).await {
                // OAuth: bellekteki anahtar erken geçersiz kaldıysa (iptal) bir kez zorla yenilenip yeniden denenir.
                Err(e) if oauth && e.kind == ErrorKind::Auth => ImapClient::connect(&self.cfg(app, true).await?).await,
                r => r,
            };
            *g = Some(c.map_err(|e| Fail { oauth, ..Fail::from(e) })?);
        }
        Ok(Client(g))
    }

    pub fn start(self: &Arc<Self>, app: &Arc<App>) {
        self.stopped.store(false, Ordering::SeqCst);
        if app.opts.no_backends {
            return; // testler: döngü (IDLE, yoklama) kurulmaz; eşitleme elle çağrılır
        }
        let (me, app) = (self.clone(), app.clone());
        let old = self.task.guard().replace(tokio::spawn(async move { me.run(app).await }));
        if let Some(t) = old {
            t.abort();
        }
    }

    /// Durdurur: görev (ve IDLE bağlantısı) kesilir, süren eşitleme/eylem beklenir, bağlantı kibarca kapatılır.
    pub async fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        let task = self.task.guard().take();
        if let Some(t) = task {
            t.abort();
            let _ = t.await;
        }
        let _sync = self.syncing.lock().await;
        if let Some(c) = self.client.lock().await.take() {
            c.logout().await;
        }
    }

    /// Klasörü sıradaki turda eşitlet (bağlantı kilidi beklenmez).
    pub fn poke(&self, path: &str) {
        let mut p = self.poked.guard();
        if !p.iter().any(|x| x == path) {
            p.push(path.to_string());
        }
        self.wake.notify_one();
    }

    fn inbox_path(&self, app: &App) -> String {
        row(&app.db(), "SELECT path FROM folders WHERE account_id = ? AND role = 'inbox'", [self.account_id]).ok().flatten().map(|f| gs(&f, "path").to_string()).unwrap_or_else(|| "INBOX".into())
    }

    async fn run(self: Arc<Self>, app: Arc<App>) {
        let poll = Duration::from_millis(app.opts.poll_ms.unwrap_or(5 * 60 * 1000));
        // IDLE gözcüsü kopukken (yeniden bağlanma beklemesi 5 dk'ya dek uzar) yeni posta en geç bu aralıkla yoklanır.
        let down_poll = poll.min(IDLE_DOWN_POLL);
        let mut idle_up = false;
        let mut backoff = Duration::from_secs(5);
        let mut retry_at: Option<Instant> = None;
        let mut next_poll = Instant::now() + poll;
        let (mut watcher, mut first): (Option<Watcher>, bool) = (None, true);
        // Gözcü kimlik reddi aldı: bir sonraki gözcü önbellekteki anahtarı değil, zorla yenilenmiş anahtarı kullanır.
        let mut watch_refresh = false;
        let mut todo = Some(None::<String>); // Some(None): tam eşitleme; Some(Some(yol)): tek klasör
        loop {
            if self.stopped.load(Ordering::SeqCst) {
                return;
            }
            if let Some(what) = todo.take() {
                let r = match &what {
                    None => self.sync_all(&app).await,
                    Some(path) => self.sync_path(&app, path).await,
                };
                match r {
                    Ok(()) => {
                        backoff = Duration::from_secs(5);
                        retry_at = None;
                    }
                    Err(e) => {
                        if what.is_some() {
                            app.log(&format!("eşitleme hatası (hesap {}): {}", self.account_id, e.code));
                        }
                        // Kimlik hatasında sık deneme hesabı kilitletebilir: 15 dakikada bir. Diğerlerinde 5 sn'den 5 dk'ya katlanarak.
                        let wait = if self.state() == "auth_error" { Duration::from_secs(15 * 60) } else { backoff };
                        backoff = (backoff * 2).min(Duration::from_secs(5 * 60));
                        retry_at = Some(Instant::now() + app.opts.retry_ms.map(Duration::from_millis).unwrap_or(wait));
                    }
                }
            }
            // IDLE gözcüsü yalnız eşitleme çalışırken kurulur (bağlantı kurulamıyorken ikinci bir bağlantı denenmez).
            if watcher.is_none() && retry_at.is_none() {
                if let Ok(cfg) = self.cfg(&app, watch_refresh).await {
                    watcher = Some(Watcher::start(cfg, self.inbox_path(&app)));
                    first = true;
                    watch_refresh = false;
                }
            }
            let ev = tokio::select! {
                e = async { match watcher.as_mut() { Some(w) => w.next().await, None => std::future::pending().await } } => Ev::Watch(e),
                _ = tokio::time::sleep_until(next_poll) => Ev::Poll,
                _ = async { match retry_at { Some(t) => tokio::time::sleep_until(t).await, None => std::future::pending().await } } => Ev::Retry,
                _ = self.wake.notified() => Ev::Poke,
            };
            match ev {
                // İlk bağlanışta tam eşitleme az önce yapıldı: yalnız gelen kutusu (aradaki boşlukta gelen posta kaçmasın).
                Ev::Watch(Some(WatchEvent::Connected)) => {
                    todo = Some(if first { Some(self.inbox_path(&app)) } else { None });
                    first = false;
                    idle_up = true;
                }
                Ev::Watch(Some(WatchEvent::Changed)) => {
                    tokio::time::sleep(Duration::from_millis(300)).await; // art arda bildirimler tek eşitlemede toplansın
                    todo = Some(Some(self.inbox_path(&app)));
                }
                Ev::Watch(Some(WatchEvent::Disconnected { error, .. })) => {
                    idle_up = false;
                    next_poll = next_poll.min(Instant::now() + down_poll);
                    let oauth = self.account(&app).is_ok_and(|a| gs(&a, "auth") == "oauth");
                    self.fail_status(&app, &Fail { oauth, ..Fail::from(error.clone()) });
                    // OAuth: gözcü eski erişim anahtarıyla bağlanır; kimlik hatasında taze anahtarla baştan kurulur.
                    if oauth && error.kind == ErrorKind::Auth {
                        watcher = None;
                        watch_refresh = true;
                        retry_at = Some(Instant::now() + app.opts.retry_ms.map(Duration::from_millis).unwrap_or(backoff));
                        backoff = (backoff * 2).min(Duration::from_secs(5 * 60));
                    }
                }
                Ev::Watch(None) => {
                    watcher = None;
                    idle_up = false;
                    next_poll = next_poll.min(Instant::now() + down_poll);
                }
                Ev::Poll => {
                    next_poll = Instant::now() + if idle_up { poll } else { down_poll };
                    // Yeniden deneme beklenirken (ör. kimlik hatasında 15 dk) yoklama sunucuya gitmez; toparlanınca sürer.
                    if retry_at.is_none() {
                        todo = Some(None);
                    }
                }
                Ev::Retry => {
                    retry_at = None;
                    todo = Some(None);
                }
                Ev::Poke => {
                    let paths: Vec<String> = std::mem::take(&mut *self.poked.guard());
                    for p in paths {
                        if let Err(e) = self.sync_path(&app, &p).await {
                            app.log(&format!("eşitleme hatası (hesap {}): {}", self.account_id, e.code));
                        }
                    }
                }
            }
        }
    }

    fn fail_status(&self, app: &App, e: &Fail) {
        let offline = ["host_not_found", "connect_failed", "timeout", "tls_error"].contains(&e.code.as_str());
        let message = if e.oauth && e.code == "auth_failed" { "Sunucu girişi kabul etmedi. Yeniden giriş yapın; sorun sürerse hesabınızda IMAP erişiminin açık olduğunu denetleyin." } else { e.message.as_str() };
        let state = if ["auth_failed", "reauth_required"].contains(&e.code.as_str()) { "auth_error" } else if offline { "offline" } else { "error" };
        self.set_status(app, state, Some((&e.code, message)));
    }

    /// Tam eşitleme: klasör listesi + eşitlenen her klasör. Sonuç hesap durumuna ve "sync" olayına yansır.
    pub async fn sync_all(&self, app: &Arc<App>) -> Result<(), Fail> {
        let _g = self.syncing.lock().await;
        if self.stopped.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.set_status(app, "syncing", None);
        let r: Result<(), Fail> = async {
            self.list_folders(app).await?;
            // Gelen kutusu önce (kullanıcı ilk onu görür); Gmail'de "Tüm Postalar" en son: diğer klasörlerde olan posta orada yeniden indirilmez.
            let folders = rows(&app.db(), "SELECT id FROM folders WHERE account_id = ? AND synced = 1 ORDER BY role = 'archive', role <> 'inbox', id", [self.account_id])?;
            for f in folders {
                if self.stopped.load(Ordering::SeqCst) {
                    return Ok(());
                }
                self.sync_folder(app, gi(&f, "id")).await?;
            }
            if !self.is_gmail(app) {
                let db = app.db();
                // Yalnız taşıma kanıtı olan kopya: uid'siz her satır bayat değildir (ör. APPEND uid vermeyen Gönderilenler kopyası).
                let stale: Vec<i64> = rows(&db, crate::store::STALE_COPIES, [self.account_id])?.iter().map(|r| gi(r, "id")).collect();   // kanıt satırla birlikte silinir (ON DELETE CASCADE)
                if !stale.is_empty() {
                    delete_messages(&db, &stale)?;
                    app.emit(&db, "mail", json!({}));
                }
            }
            Ok(())
        }
        .await;
        match &r {
            Ok(()) => self.set_status(app, "connected", None),
            Err(e) => {
                app.log(&format!("eşitleme hatası (hesap {}): {}", self.account_id, e.code));
                self.fail_status(app, e);
            }
        }
        r
    }

    async fn list_folders(&self, app: &Arc<App>) -> Result<(), Fail> {
        let (gmail, boxes) = {
            let mut c = self.client(app).await?;
            (c.is_gmail(), c.list_folders().await?)
        };
        let db = app.db();
        tx(&db, || {
            exec(&db, "UPDATE accounts SET is_gmail = ? WHERE id = ?", params![gmail, self.account_id])?;
            for b in &boxes {
                exec(&db, "INSERT INTO folders (account_id, path, name, role, synced) VALUES (?,?,?,?,?)
          ON CONFLICT(account_id, path) DO UPDATE SET name = excluded.name, role = excluded.role, synced = excluded.synced",
                    params![self.account_id, b.path, b.name, b.role.map(Role::as_str), b.synced])?;
            }
            for f in rows(&db, "SELECT id, path FROM folders WHERE account_id = ?", [self.account_id])? {
                if boxes.iter().any(|b| b.path == gs(&f, "path")) {
                    continue;
                }
                let ids: Vec<i64> = rows(&db, "SELECT id FROM messages WHERE folder_id = ?", [gi(&f, "id")])?.iter().map(|r| gi(r, "id")).collect();
                delete_messages(&db, &ids)?;
                exec(&db, "DELETE FROM folders WHERE id = ?", [gi(&f, "id")])?;
            }
            Ok(())
        })?;
        Ok(())
    }

    async fn sync_path(&self, app: &Arc<App>, path: &str) -> Result<(), Fail> {
        let f = row(&app.db(), "SELECT id FROM folders WHERE account_id = ? AND path = ?", params![self.account_id, path])?;
        match f {
            Some(f) => self.sync_folder(app, gi(&f, "id")).await,
            None => Ok(()),
        }
    }

    /// Bir klasörü sunucuyla eşitler (Node `syncFolder`).
    pub async fn sync_folder(&self, app: &Arc<App>, folder_id: i64) -> Result<(), Fail> {
        let gmail = self.is_gmail(app);
        let (mut changed, mut arrived, mut added) = (false, Vec::new(), 0);
        let live;
        let fetched;
        {
            let mut c = self.client(app).await?;
            let (folder, local_rows, limit) = {
                let db = app.db();
                let Some(folder) = row(&db, "SELECT * FROM folders WHERE id = ?", [folder_id])? else { return Ok(()) };
                let local_rows = rows(&db, "SELECT id, uid, seen, flagged, answered, gm_msgid FROM messages WHERE folder_id = ? AND uid IS NOT NULL", [folder_id])?;
                (folder, local_rows, gi(&crate::settings::get(app, &db)?, "sync_limit"))
            };
            let path = gs(&folder, "path").to_string();
            let first_sync = gs(&folder, "uidvalidity").is_empty();
            let local = LocalFolder {
                uidvalidity: gs(&folder, "uidvalidity").parse().ok(), highest_modseq: None,
                messages: local_rows.iter().map(|r| (gi(r, "uid") as u32, Flags { seen: gb(r, "seen"), flagged: gb(r, "flagged"), answered: gb(r, "answered"), ..Default::default() })).collect(),
            };
            let delta = c.sync_folder(&path, &local, limit.clamp(1, 5000) as u32).await?;
            let gm: HashMap<u32, String> = delta.gm_msgids.iter().map(|(u, g)| (*u, g.to_string())).collect();
            // Gmail "Tüm Postalar": her posta burada da durur. Başka klasörde yerel kopyası olan posta (X-GM-MSGID ile) burada tutulmaz.
            let all_mail = gmail && gs(&folder, "role") == "archive";
            let fresh: Vec<u32> = {
                let db = app.db();
                let elsewhere = |g: Option<&str>| -> Res<bool> {
                    match g.filter(|g| !g.is_empty()) {
                        Some(g) => exists(&db, "SELECT 1 FROM messages WHERE account_id = ? AND gm_msgid = ? AND folder_id <> ?", params![self.account_id, g, folder_id]),
                        None => Ok(false),
                    }
                };
                // UIDVALIDITY değişti: yerel uid'ler geçersiz (RFC 4549).
                let mut gone: Vec<i64> = Vec::new();
                for r in &local_rows {
                    let uid = gi(r, "uid") as u32;
                    if delta.reset || delta.removed.contains(&uid) || (all_mail && elsewhere(r["gm_msgid"].as_str())?) {
                        gone.push(gi(r, "id"));
                    }
                }
                if !gone.is_empty() {
                    delete_messages(&db, &gone)?;
                    changed = true;
                }
                exec(&db, "UPDATE folders SET uidvalidity = ? WHERE id = ?", params![delta.uidvalidity.to_string(), folder_id])?;
                tx(&db, || {
                    for r in local_rows.iter().filter(|r| !gone.contains(&gi(r, "id"))) {
                        let uid = gi(r, "uid") as u32;
                        // v0.1'de indirilmiş postaların Gmail kimliği sonradan tamamlanır (tekilleştirme onlara da işlesin).
                        if let (true, Some(g)) = (gs(r, "gm_msgid").is_empty(), gm.get(&uid)) {
                            exec(&db, "UPDATE messages SET gm_msgid = ? WHERE id = ?", params![g, gi(r, "id")])?;
                        }
                        if let Some((_, f)) = delta.changed_flags.iter().find(|(u, _)| *u == uid) {
                            exec(&db, "UPDATE messages SET seen = ?, flagged = ?, answered = ? WHERE id = ?", params![f.seen, f.flagged, f.answered, gi(r, "id")])?;
                            changed = true;
                        }
                    }
                    Ok(())
                })?;
                let mut fresh = Vec::new();
                for u in &delta.new_uids {
                    let g = gm.get(u).map(|s| s.as_str());
                    // Kendi taşıdığımız posta (uid henüz bilinmiyor): yeniden indirmeden uid'i yaz.
                    if let Some(g) = g {
                        if let Some(p) = row(&db, "SELECT id FROM messages WHERE folder_id = ? AND uid IS NULL AND gm_msgid = ?", params![folder_id, g])? {
                            exec(&db, "UPDATE messages SET uid = ? WHERE id = ?", params![u, gi(&p, "id")])?;
                            continue;
                        }
                    }
                    if all_mail && elsewhere(g)? {
                        continue;
                    }
                    fresh.push(*u);
                }
                // Aynı Gmail postası iki satırken biri taşınırken uid alamadıysa (kendine gönderilen posta çöpe): uid'siz kopya hayalettir.
                let ghosts: Vec<i64> = rows(&db, "SELECT id FROM messages g WHERE g.folder_id = ? AND g.uid IS NULL AND g.gm_msgid IS NOT NULL AND EXISTS
                    (SELECT 1 FROM messages o WHERE o.folder_id = g.folder_id AND o.gm_msgid = g.gm_msgid AND o.uid IS NOT NULL)", [folder_id])?.iter().map(|r| gi(r, "id")).collect();
                if !ghosts.is_empty() {
                    delete_messages(&db, &ghosts)?;
                    changed = true;
                }
                fresh
            };
            live = !first_sync;
            fetched = self.fetch_into(app, &mut c, &folder, &fresh, &mut arrived, &mut added).await;
        }
        // Sonraki parti hata verse de yerele yazılmış postaların varış işleri (kurallar, sessize alma, bildirim) çalışır:
        // yeniden denemede o uid'ler artık yerelde olduğu için bir daha "yeni" sayılmaz.
        self.after_arrival(app, &arrived, live).await;
        if changed || added > 0 {
            app.emit(&app.db(), "mail", json!({}));
        }
        fetched
    }

    // Yeni gelen kutusu postalarına kural eylemleri / sessize alma / bildirim. Bağlantı kilidi TUTULURKEN çağrılmaz:
    // eylemler (bayrak, taşıma) aynı kilidi ister; iç içe kilit eşitlemeyi sonsuza dek bekletir.
    async fn after_arrival(&self, app: &Arc<App>, ids: &[i64], live: bool) {
        for id in ids {
            if let Err(e) = crate::mail::on_new_inbox_message(app, *id, live).await {
                app.log(&format!("yeni posta kuralları uygulanamadı: {}", e.code));
            }
        }
    }

    /// Postaları indirip depoya yazar; yeni inen gelen kutusu postalarının kimliklerini `arrived`'a ekler.
    /// `added`: gerçekten eklenen posta sayısı. Hata dönse bile o ana dek yazılanlar `arrived`/`added`'da kalır.
    async fn fetch_into(&self, app: &Arc<App>, c: &mut Client<'_>, folder: &Obj, uids: &[u32], arrived: &mut Vec<i64>, added: &mut usize) -> Result<(), Fail> {
        let gmail = self.is_gmail(app);
        let threshold = gi(&crate::settings::get(app, &app.db())?, "attachment_lazy_bytes").max(0) as u64;
        let (folder_id, path) = (gi(folder, "id"), gs(folder, "path"));
        // Gmail "Tüm Postalar": başka klasörde (aynı Gmail kimliğiyle) yerel kopyası olan posta burada tutulmaz (sync_folder ile aynı kural;
        // "daha eskileri getir" de buradan geçer).
        let all_mail = gmail && gs(folder, "role") == "archive";
        for chunk in uids.chunks(kumru_mail::FETCH_CHUNK) {
            let fetched = c.fetch_messages(path, chunk, threshold).await?;
            let db = app.db();
            // Küme tek işlemde yazılır (posta başına commit/fsync yerine); yarıda hata olursa küme geri alınır, sayaçlara yalnız commit'lenen girer.
            let mut new_ids = Vec::new();
            tx(&db, || {
                for m in fetched {
                    let before = int(&db, "SELECT MAX(id) n FROM messages", [])?;
                    let mut msg = new_message(m.parsed, self.account_id, folder_id, Some(m.uid as i64), m.flags);
                    msg.gm_thrid = m.gm_thrid.map(|g| g.to_string());
                    msg.gm_msgid = m.gm_msgid.filter(|_| gmail).map(|g| g.to_string());
                    if let (true, Some(g)) = (all_mail, &msg.gm_msgid) {
                        if exists(&db, "SELECT 1 FROM messages WHERE account_id = ? AND gm_msgid = ? AND folder_id <> ?", params![self.account_id, g, folder_id])? {
                            continue;
                        }
                    }
                    let id = ingest(app, &db, &msg)?;
                    if id > before {
                        new_ids.push(id);
                    }
                }
                Ok(())
            })?;
            *added += new_ids.len();
            if gs(folder, "role") == "inbox" {
                arrived.extend(new_ids);
            }
        }
        Ok(())
    }

    /// Yerelde en eski postadan daha eski `count` postayı indirir; indirilen sayıyı döner.
    pub async fn load_older(&self, app: &Arc<App>, folder: &Obj, count: usize) -> Result<usize, Fail> {
        let min = int(&app.db(), "SELECT MIN(uid) n FROM messages WHERE folder_id = ? AND uid IS NOT NULL", [gi(folder, "id")])?;
        if min <= 1 {
            return Ok(0);
        }
        let (mut arrived, mut added) = (Vec::new(), 0);
        let r = async {
            let mut c = self.client(app).await?;
            // Atlanan (kopya) postalar sayılmaz: istenen sayıya ulaşana ya da sunucuda daha eski posta kalmayana dek bir alt sayfaya inilir.
            let mut below = min as u32;
            for _ in 0..10 {
                let take = c.uids_below(gs(folder, "path"), below, count - added).await?;
                let Some(&lowest) = take.first() else { break };
                self.fetch_into(app, &mut c, folder, &take, &mut arrived, &mut added).await?;
                if added >= count {
                    break;
                }
                below = lowest;
            }
            Ok::<_, Fail>(())
        }
        .await;
        self.after_arrival(app, &arrived, false).await;
        if added > 0 {
            app.emit(&app.db(), "mail", json!({}));
        }
        r.map(|_| added)
    }

    /// SMTP ile gönderir. -> reddedilen alıcılar (kısmi teslim).
    pub async fn send(&self, app: &Arc<App>, raw: &[u8], from: &str, to: Vec<String>) -> Result<Vec<String>, Fail> {
        let cfg = self.cfg(app, false).await?;
        let r = kumru_mail::smtp::send(&cfg, &kumru_mail::smtp::Envelope { from: from.into(), to }, raw).await?;
        Ok(r.rejected.into_iter().map(|x| x.address).collect())
    }

    /// Gönderilenler'e kopya yazar. Gmail kendisi kaydettiği için Err(()) yerine `None` dış katmanı: Some(uid seçeneği) = yazıldı.
    pub async fn append_sent(&self, app: &Arc<App>, sent_path: &str, raw: &[u8]) -> Result<Option<Option<i64>>, Fail> {
        if self.is_gmail(app) {
            self.poke(sent_path); // Gmail'in kendi kopyası hemen eşitlensin
            return Ok(None);
        }
        let mut c = self.client(app).await?;
        Ok(Some(c.append(sent_path, raw, &["\\Seen"]).await?.map(i64::from)))
    }
}
