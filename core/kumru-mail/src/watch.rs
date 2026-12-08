//! IDLE ile yeni posta bildirimi; kopunca üstel beklemeyle yeniden bağlanma.
//! Ayrı bir bağlantı kullanır (eylem bağlantısı IDLE'da beklemesin): hesap başına toplam 2 bağlantı, Gmail sınırı 15.

use std::time::Duration;

use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::config::AccountConfig;
use crate::error::{ErrorKind, MailError};
use crate::imap::ImapClient;

/// Gözcü olayı.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchEvent {
    /// Bağlandı ve klasör seçildi (ilk kez ya da kopmadan sonra): arada kaçan değişiklikler için klasörü eşitleyin.
    Connected,
    /// Sunucu klasörde değişiklik bildirdi (EXISTS/EXPUNGE/FETCH) ya da IDLE'sız sunucuda yoklama zamanı geldi: eşitleyin.
    Changed,
    /// Bağlantı koptu ya da kurulamadı; `retry_in` sonra yeniden denenecek.
    Disconnected { error: MailError, retry_in: Duration },
}

/// Bekleme süresi: 5 sn'den 5 dk'ya katlanarak; kimlik hatasında 15 dk (sık deneme hesabı kilitletebilir). Node `scheduleRetry`.
#[derive(Debug, Clone)]
pub(crate) struct Backoff {
    next: Duration,
}

impl Backoff {
    const START: Duration = Duration::from_secs(5);
    const MAX: Duration = Duration::from_secs(5 * 60);
    const AUTH: Duration = Duration::from_secs(15 * 60);

    pub(crate) fn new() -> Self {
        Backoff { next: Self::START }
    }
    pub(crate) fn reset(&mut self) {
        self.next = Self::START;
    }
    pub(crate) fn wait(&mut self, kind: ErrorKind) -> Duration {
        if kind == ErrorKind::Auth {
            return Self::AUTH;
        }
        let w = self.next;
        self.next = (self.next * 2).min(Self::MAX);
        w
    }
}

/// Bir klasörü (genelde Gelen Kutusu) izler. Düşürülünce görev durur.
#[derive(Debug)]
pub struct Watcher {
    rx: mpsc::Receiver<WatchEvent>,
    task: JoinHandle<()>,
}

/// IDLE desteklemeyen sunucuda yoklama aralığı.
pub const POLL_WITHOUT_IDLE: Duration = Duration::from_secs(120);

impl Watcher {
    /// İzlemeyi başlatır (tokio çalışma zamanı içinde çağrılmalı).
    pub fn start(cfg: AccountConfig, folder: String) -> Watcher {
        let (tx, rx) = mpsc::channel(16);
        let task = tokio::spawn(run(cfg, folder, tx));
        Watcher { rx, task }
    }

    /// Sıradaki olay; görev bittiyse `None`.
    pub async fn next(&mut self) -> Option<WatchEvent> {
        self.rx.recv().await
    }

    pub fn stop(self) {}
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn run(cfg: AccountConfig, folder: String, tx: mpsc::Sender<WatchEvent>) {
    let mut backoff = Backoff::new();
    loop {
        let err = match ImapClient::connect(&cfg).await {
            Ok(mut c) => {
                // Klasör ÖNCE seçilir, "Connected" sonra bildirilir: çağıranın bu olayla yaptığı eşitleme seçimden önceki her şeyi
                // kapsar, seçimden sonraki değişiklikleri sunucu IDLE'da bildirir (arada kaçan posta kalmaz).
                let e = match c.select_for_watch(&folder).await {
                    Err(e) => Some(e),
                    Ok(()) => {
                        if tx.send(WatchEvent::Connected).await.is_err() {
                            return;
                        }
                        watch(&mut c, &cfg, &folder, &tx, &mut backoff).await
                    }
                };
                c.logout().await;
                match e {
                    Some(e) => e,
                    None => return, // alıcı kapandı
                }
            }
            Err(e) => e,
        };
        let retry_in = backoff.wait(err.kind);
        if tx.send(WatchEvent::Disconnected { error: err, retry_in }).await.is_err() {
            return;
        }
        tokio::time::sleep(retry_in).await;
    }
}

/// Bağlantı ömrü boyunca izler. Dönen: hata (yeniden bağlanılır) ya da `None` (alıcı yok, dur).
/// Bekleme yalnız başarılı bir izleme turundan sonra sıfırlanır: giriş başarılı ama klasör seçimi/IDLE sürekli başarısızsa
/// yeniden bağlanma aralığı katlanarak uzar.
async fn watch(c: &mut ImapClient, cfg: &AccountConfig, folder: &str, tx: &mpsc::Sender<WatchEvent>, backoff: &mut Backoff) -> Option<MailError> {
    loop {
        let changed = if c.capabilities().idle {
            match c.idle_wait(folder, cfg.timeouts.idle).await {
                Ok(v) => v,
                Err(e) => return Some(e),
            }
        } else {
            tokio::time::sleep(POLL_WITHOUT_IDLE).await;
            if let Err(e) = c.noop().await {
                return Some(e);
            }
            true
        };
        backoff.reset();
        if changed && tx.send(WatchEvent::Changed).await.is_err() {
            return None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_doubles_to_five_minutes_and_auth_waits_long() {
        let mut b = Backoff::new();
        let waits: Vec<u64> = (0..8).map(|_| b.wait(ErrorKind::Network).as_secs()).collect();
        assert_eq!(waits, [5, 10, 20, 40, 80, 160, 300, 300]);
        assert_eq!(b.wait(ErrorKind::Auth).as_secs(), 900);
        b.reset();
        assert_eq!(b.wait(ErrorKind::Timeout).as_secs(), 5);
    }
}
