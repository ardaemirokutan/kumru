// Uygulama bağlamı: veritabanı, anahtarlar, olay yayını, zamanlayıcı. Node karşılığı: src/app.js.
// Demo kipinde arka uç yoktur (her şey yerel); demo dışında hesap başına bir `Backend` (IMAP/SMTP) vardır.
use crate::backend::Backend;
use crate::util::*;
use rusqlite::Connection;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use tokio::sync::broadcast;

pub type Probe = Arc<dyn Fn(&Obj, &kumru_mail::Auth) -> J + Send + Sync>;

#[derive(Default, Clone)]
pub struct AppOptions {
    /// None: her şey bellekte (demo/test).
    pub data_dir: Option<PathBuf>,
    pub demo: bool,
    pub quiet: bool,
    /// Demo'da uzak ek indirme taklidinin adım gecikmesi (varsayılan 250 ms).
    pub demo_delay_ms: Option<u64>,
    /// Periyodik tam eşitleme aralığı (varsayılan 5 dk); testler büyütür ki yeni postayı IDLE getirsin.
    pub poll_ms: Option<u64>,
    /// Başarısız eşitlemeden sonra bekleme (varsayılan: 5 sn'den 5 dk'ya katlanarak; kimlik hatasında 15 dk). Testler için.
    pub retry_ms: Option<u64>,
    /// IDLE yenileme aralığı (varsayılan 9 dk). GreenMail bayrak değişikliğini yalnız IDLE yenilenirken bildirir: test kısaltır.
    pub idle_ms: Option<u64>,
    /// Dışa giden HTTP'nin yerine geçen taklit (testler: ağa çıkmadan OAuth/AI/görsel yanıtı verir). Node'daki `opts.fetch`.
    pub fetch: Option<crate::http::Fetch>,
    /// Saat taklidi (OAuth süre sınamaları).
    pub now: Option<Arc<dyn Fn() -> i64 + Send + Sync>>,
    /// Bağlantı sınaması taklidi (testler): (ayarlar, kimlik) -> {ok, imap, smtp, is_gmail}. Node'daki `opts.testConnection`.
    pub probe: Option<Probe>,
    /// Arka uç döngüsü (IDLE, yoklama) kurulmaz; eşitleme yalnız elle çağrılır (testler: taklit sınamayla eklenen hesap gerçek posta
    /// sunucusuna kendiliğinden bağlanmaya kalkmasın). Node'daki `opts.backend`.
    pub no_backends: bool,
    /// Hazır Google istemcisi (testler). None: ortam / veri klasöründeki oauth.json'dan okunur (oauth::load_google_default).
    pub google_default: Option<(String, Option<String>)>,
    /// DNS TXT taklidi (BIMI sınamaları). None: sistem çözücüsü.
    pub resolve_txt: Option<crate::avatar::TxtResolver>,
}

/// Geri alma kaydı: işlemden önceki posta durumu.
#[derive(Clone)]
pub struct Prior {
    pub id: i64,
    pub folder_id: i64,
    pub seen: i64,
    pub flagged: i64,
    pub snoozed_until: Option<i64>,
    pub category: String,
    pub category_source: String,
}

pub struct App {
    pub demo: bool,
    pub opts: AppOptions,
    pub key: [u8; 32],
    pub proxy_key: Vec<u8>,
    pub cookie_key: Vec<u8>,
    db: Mutex<Connection>,
    pub settings_cache: Mutex<Option<Obj>>,
    /// OpenRouter model listesi: (alındığı an ms, liste); 1 saat geçerli.
    pub models_cache: Mutex<Option<(i64, J)>>,
    /// jeton -> (an, önceki durum); ekleme sırasıyla.
    pub undo: Mutex<Vec<(String, i64, Vec<Prior>)>>,
    /// Süren uzak ek indirmeleri (aynı ek için tek indirme): ek kimliği -> sonucu bekleyenler.
    pub loading: Mutex<HashMap<i64, broadcast::Sender<Result<(), HttpError>>>>,
    bus: broadcast::Sender<Arc<(String, String)>>,
    last_unread: Mutex<Option<i64>>,
    last_badge: Mutex<Option<i64>>,
    classify_gen: AtomicU64,
    classify_running: AtomicBool,
    /// Posta eylemleri (taşıma, bayrak, geri alma) hesap başına tek sırada: bkz. mail::apply_action, App::lock_accounts.
    action_locks: Mutex<HashMap<i64, Arc<tokio::sync::Mutex<()>>>>,
    /// Son ek budaması (attachment_keep_days), ms.
    pruned_at: std::sync::atomic::AtomicI64,
    pub demo_seq: AtomicU64,
    closed: AtomicBool,
    me: Weak<App>,
    /// Hesap arka uçları (demo'da boş kalır).
    pub backends: Mutex<HashMap<i64, Arc<Backend>>>,
    /// Gönderim kuyruğu tek seferde bir kez işlenir; kapanış süren gönderimi bu kilitle bekler.
    pub sending: tokio::sync::Mutex<()>,
    pub oauth: crate::oauth::OAuth,
    /// Hazır Google istemcisi (client_id, client_secret?): Ayarlar'da kimlik yoksa kullanılır. Depoda yoktur.
    pub google_default: Option<(String, Option<String>)>,
    pub avatars: crate::avatar::Avatars,
    /// Telefon eşleştirme kodu, push hız sınırı ve tekrar önleme (push.rs).
    pub push: crate::push::Push,
}

impl App {
    pub fn create(opts: AppOptions) -> Result<Arc<App>, String> {
        let dir = if opts.demo { None } else { opts.data_dir.clone() };
        if let Some(d) = &dir {
            std::fs::create_dir_all(d).map_err(|e| format!("{}: {e}", d.display()))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(d, std::fs::Permissions::from_mode(0o700));
            }
        }
        let key = crate::secret::load_key(dir.as_deref())?;
        let db = crate::db::open_db(dir.as_ref().map(|d| d.join("kumru.db")).as_deref())?;
        let sub = |label: &str| crate::secret::hmac_sha256(&key, label.as_bytes());
        let google_default = opts.google_default.clone().or_else(|| crate::oauth::load_google_default(dir.as_deref(), |k| std::env::var(k).ok()));
        let app = Arc::new_cyclic(|me| App {
            demo: opts.demo, key, proxy_key: sub("img-proxy"), cookie_key: sub("cookie"), db: Mutex::new(db), settings_cache: Mutex::new(None), models_cache: Mutex::new(None),
            undo: Mutex::new(Vec::new()), loading: Mutex::new(HashMap::new()), bus: broadcast::channel(256).0, last_unread: Mutex::new(None), last_badge: Mutex::new(None),
            classify_gen: AtomicU64::new(0), classify_running: AtomicBool::new(false), action_locks: Default::default(), pruned_at: std::sync::atomic::AtomicI64::new(0), demo_seq: AtomicU64::new(0), closed: AtomicBool::new(false), opts, me: me.clone(),
            backends: Mutex::new(HashMap::new()), sending: tokio::sync::Mutex::new(()), oauth: Default::default(), push: Default::default(),
            google_default, avatars: Default::default(),
        });
        if app.demo {
            let db = app.db();
            crate::demo::seed(&app, &db, now_ms()).map_err(|e| format!("demo kutusu kurulamadı: {}", e.detail.unwrap_or(e.message)))?;
        }
        Ok(app)
    }

    /// Veritabanı kilidi. Tek kullanıcılı yerel uygulama: istekler sırayla işlenir; kilit await boyunca TUTULMAZ.
    /// Panikte zehirlenirse toparlanır; panik bir işlemin ortasında olduysa o işlem geri alınır (yoksa sonraki `tx` çağrıları
    /// açık kalan işleme katılır ve hiç işlenmez: veri kaybı).
    pub fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| {
            let g = e.into_inner();
            if !g.is_autocommit() {
                let _ = g.execute_batch("ROLLBACK");
            }
            self.db.clear_poison();
            g
        })
    }

    /// Günlük: yalnız kısa durum satırı; şifre, anahtar, posta gövdesi yazılmaz.
    pub fn log(&self, line: &str) {
        if !self.opts.quiet {
            eprintln!("[kumru] {line}");
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Arc<(String, String)>> {
        self.bus.subscribe()
    }

    /// SSE olayı yayar. Posta durumunu değiştiren olaylardan sonra okunmamış sayısı değiştiyse "unread" olayı da çıkar.
    pub fn emit(&self, db: &Connection, kind: &str, data: J) {
        let _ = self.bus.send(Arc::new((kind.to_string(), data.to_string())));
        if ["mail", "snooze", "reminder", "accounts", "settings"].contains(&kind) {
            if let Ok(n) = crate::store::unread_count(db) {
                let mut last = self.last_unread.guard();
                if *last != Some(n) {
                    *last = Some(n);
                    let _ = self.bus.send(Arc::new(("unread".into(), serde_json::json!({ "count": n }).to_string())));
                }
            }
            // Rozet (badge_scope'a göre) ayrı olayla; kapsam ayarı değişince de yeniden hesaplanır.
            if let Ok(n) = crate::store::badge(self, db) {
                let mut last = self.last_badge.guard();
                if *last != Some(n) {
                    *last = Some(n);
                    let _ = self.bus.send(Arc::new(("badge".into(), serde_json::json!({ "count": n }).to_string())));
                }
            }
        }
        if kind == "mail" {
            self.schedule_classify(db);
        }
    }

    // Yeni gelen postaları (son 3 gün) kendiliğinden sınıflandırır; yalnız ai_features.classify açıksa. Son "mail" olayından 2 sn sonra.
    fn schedule_classify(&self, db: &Connection) {
        let Ok(s) = crate::settings::get(self, db) else { return };
        if g(&s, "ai_provider").is_null() || !gb(&s, "ai_enabled") || !gb(s["ai_features"].as_object().unwrap_or(&Obj::new()), "classify") || self.classify_running.load(Ordering::SeqCst) {
            return;
        }
        let gen = self.classify_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let (Some(app), Ok(rt)) = (self.me.upgrade(), tokio::runtime::Handle::try_current()) else { return };
        rt.spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if app.classify_gen.load(Ordering::SeqCst) != gen || app.closed.load(Ordering::SeqCst) {
                return;
            }
            app.classify_running.store(true, Ordering::SeqCst);
            let r = crate::ai::classify_messages(&app, &serde_json::json!({ "since": now_ms() - 3 * 24 * 3600 * 1000 })).await;
            app.classify_running.store(false, Ordering::SeqCst);
            if let Err(e) = r {
                app.log(&format!("otomatik sınıflandırma başarısız: {}", e.code));
            }
        });
    }

    /// Hesabın arka ucu; demo'da None (her şey yerel). İlk istekte kurulur (başlatılmaz).
    /// Verilen hesapların eylem sırası kilitleri (artan sırayla alınır: iki çok hesaplı eylem birbirini kilitlemez).
    pub async fn lock_accounts(&self, mut accounts: Vec<i64>) -> Vec<tokio::sync::OwnedMutexGuard<()>> {
        accounts.sort_unstable();
        accounts.dedup();
        let locks: Vec<_> = accounts.iter().map(|a| self.action_locks.guard().entry(*a).or_default().clone()).collect();
        let mut held = Vec::new();
        for l in locks {
            held.push(l.lock_owned().await);
        }
        held
    }
    pub fn backend(&self, account_id: i64) -> Option<Arc<Backend>> {
        if self.demo {
            return None;
        }
        Some(self.backends.guard().entry(account_id).or_insert_with(|| Backend::new(account_id)).clone())
    }
    pub fn now(&self) -> i64 {
        self.opts.now.as_ref().map(|f| f()).unwrap_or_else(now_ms)
    }
    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    /// Zamanlayıcı adımı: ertelenenleri uyandır, hatırlatmaları ateşle, gönderim kuyruğunu işle.
    pub async fn tick(self: &Arc<Self>, now: i64) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        let r = {
            let db = self.db();
            crate::mail::wake_snoozed(self, &db, now).and_then(|_| crate::mail::fire_reminders(self, &db, now)).and_then(|_| {
                // Eklerin yerel saklama süresi (attachment_keep_days): saatte bir, yalnız yeniden indirilebilir ekler.
                let keep = gi(&crate::settings::get(self, &db)?, "attachment_keep_days");
                if keep > 0 && now - self.pruned_at.load(Ordering::SeqCst) >= 3_600_000 {
                    self.pruned_at.store(now, Ordering::SeqCst);
                    crate::storage::drop_attachments(&db, keep, now)?;
                }
                Ok(())
            })
        };
        let r = match r {
            Ok(_) => crate::outbox::process_outbox(self, now).await,
            Err(e) => Err(e),
        };
        if let Err(e) = r {
            self.log(&format!("zamanlayıcı hatası: {}", e.detail.unwrap_or(e.code)));
        }
    }

    /// Saniyelik zamanlayıcıyı ve hesap arka uçlarını başlatır (tokio çalışma zamanı içinde çağrılır).
    pub fn start(self: &Arc<Self>) {
        let ids: Vec<i64> = {
            // Süreç gönderim sırasında kapandıysa posta gitmiş olabilir: çift gönderim yerine kullanıcıya bırak.
            let db = self.db();
            let _ = crate::db::exec(&db, "UPDATE outbox SET status = 'failed', error = 'interrupted' WHERE status = 'sending'", []);
            crate::db::rows(&db, "SELECT id FROM accounts", []).unwrap_or_default().iter().map(|a| gi(a, "id")).collect()
        };
        for id in ids {
            if let Some(b) = self.backend(id) {
                b.start(self);
            }
        }
        let app = self.clone();
        tokio::spawn(async move {
            let mut t = tokio::time::interval(std::time::Duration::from_secs(1));
            t.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            while !app.closed.load(Ordering::SeqCst) {
                t.tick().await;
                app.tick(now_ms()).await;
            }
        });
    }

    /// Kapanış: zamanlayıcı durur; süren adım veritabanı kilidini bırakınca döner. (Eşzamansız işleri beklemez: `shutdown`.)
    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let db = self.db();
        let _ = db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)");
    }

    /// Düzgün kapanış: süren SMTP gönderimi bitmeden dönmez (yoksa posta yeniden başlatmada ikinci kez gider),
    /// hesap bağlantıları kapatılır.
    pub async fn shutdown(&self) {
        self.closed.store(true, Ordering::SeqCst);
        drop(self.sending.lock().await);
        let all: Vec<Arc<Backend>> = self.backends.guard().drain().map(|(_, b)| b).collect();
        for b in all {
            b.stop().await;
        }
        self.close();
    }
}
