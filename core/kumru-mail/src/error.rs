//! Hata sınıfları: Node `explainError` (src/imap.js) kodlarıyla aynı; arayüz bu kodları gösterir.

use std::fmt;
use std::io;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    /// Kullanıcı adı/şifre ya da erişim anahtarı reddedildi (`auth_failed`).
    Auth,
    /// Sunucu adı çözülemedi (`host_not_found`).
    HostNotFound,
    /// Bağlanılamadı ya da bağlantı koptu (`connect_failed`).
    Network,
    /// TLS el sıkışması / sertifika / STARTTLS sorunu (`tls_error`).
    Tls,
    /// Zaman aşımı (`timeout`).
    Timeout,
    /// Eşzamanlı bağlantı sınırı (`too_many_connections`).
    TooManyConnections,
    /// Kota / bant genişliği sınırı (`over_quota`).
    OverQuota,
    /// SMTP: hiçbir alıcı kabul edilmedi (`recipients_rejected`).
    RecipientsRejected,
    /// İstenen ileti/parça/klasör sunucuda yok (`not_found`; Node'daki `attachment_gone`).
    NotFound,
    /// Geçersiz ayar ya da girdi; ağa hiç çıkılmadı (`invalid_input`).
    InvalidInput,
    /// Sunucu komutu reddetti (NO/BAD) ya da beklenmeyen yanıt (`unknown`).
    Protocol,
}

impl ErrorKind {
    /// Node ile aynı kod dizgesi.
    pub fn code(self) -> &'static str {
        match self {
            ErrorKind::Auth => "auth_failed",
            ErrorKind::HostNotFound => "host_not_found",
            ErrorKind::Network => "connect_failed",
            ErrorKind::Tls => "tls_error",
            ErrorKind::Timeout => "timeout",
            ErrorKind::TooManyConnections => "too_many_connections",
            ErrorKind::OverQuota => "over_quota",
            ErrorKind::RecipientsRejected => "recipients_rejected",
            ErrorKind::NotFound => "not_found",
            ErrorKind::InvalidInput => "invalid_input",
            ErrorKind::Protocol => "unknown",
        }
    }

    /// Kullanıcıya gösterilecek Türkçe ileti (Node metinleriyle aynı).
    pub fn message(self) -> &'static str {
        match self {
            ErrorKind::Auth => "Sunucu kullanıcı adını ya da şifreyi kabul etmedi. Normal şifre yerine uygulama şifresi gerekebilir.",
            ErrorKind::HostNotFound => "Sunucu adı bulunamadı.",
            ErrorKind::Network => "Sunucuya bağlanılamadı. Sunucu adı ve portu denetleyin.",
            ErrorKind::Tls => "Güvenli bağlantı kurulamadı. Port ve güvenlik türünü (TLS/STARTTLS) denetleyin.",
            ErrorKind::Timeout => "Sunucu zamanında yanıt vermedi.",
            ErrorKind::TooManyConnections => "Sağlayıcı bu hesap için eşzamanlı bağlantı sınırına ulaşıldığını bildirdi. Başka cihazlardaki posta programlarını kapatıp yeniden deneyin.",
            ErrorKind::OverQuota => "Sağlayıcı kota sınırının aşıldığını bildirdi (depolama ya da günlük aktarım). Bir süre sonra yeniden denenir.",
            ErrorKind::RecipientsRejected => "Sunucu alıcıların hiçbirini kabul etmedi.",
            ErrorKind::NotFound => "İstenen posta ya da parça sunucuda bulunamadı.",
            ErrorKind::InvalidInput => "Geçersiz hesap ayarı.",
            ErrorKind::Protocol => "Beklenmeyen bir hata oluştu.",
        }
    }

    /// Ağ yok sayılacak durumlar (Node: hesap durumu `offline`).
    pub fn is_offline(self) -> bool {
        matches!(self, ErrorKind::HostNotFound | ErrorKind::Network | ErrorKind::Timeout | ErrorKind::Tls)
    }
}

/// Bu sandığın tek hata tipi. `detail` sunucunun yanıtıdır (en çok 200 karakter); şifre içermez.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MailError {
    pub kind: ErrorKind,
    pub detail: String,
}

impl MailError {
    pub fn new(kind: ErrorKind, detail: impl Into<String>) -> Self {
        let d: String = detail.into();
        let d = d.split_whitespace().collect::<Vec<_>>().join(" ");
        MailError { kind, detail: d.chars().take(200).collect() }
    }
    pub fn code(&self) -> &'static str {
        self.kind.code()
    }
    pub fn message(&self) -> &'static str {
        self.kind.message()
    }

    /// Sunucu metninden sınıf (Node explainError'daki sıra); eşleşmezse `fallback`.
    pub(crate) fn from_server_text(text: &str, fallback: ErrorKind) -> Self {
        MailError::new(classify_text(text).unwrap_or(fallback), text)
    }

    pub(crate) fn timeout(what: &str) -> Self {
        MailError::new(ErrorKind::Timeout, format!("{what}: zaman aşımı"))
    }
}

impl fmt::Display for MailError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.kind.code(), self.detail)
    }
}

impl std::error::Error for MailError {}

pub type Result<T> = std::result::Result<T, MailError>;

fn contains_any(hay: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| hay.contains(n))
}

/// Sunucu yanıt metninden hata sınıfı (büyük/küçük harf duyarsız).
pub(crate) fn classify_text(text: &str) -> Option<ErrorKind> {
    let t = text.to_ascii_lowercase();
    if contains_any(&t, &["too many simultaneous connections", "too many connections", "connection limit"]) {
        return Some(ErrorKind::TooManyConnections);
    }
    if contains_any(&t, &["overquota", "quota exceeded", "over quota", "bandwidth limit"]) {
        return Some(ErrorKind::OverQuota);
    }
    if contains_any(&t, &["authenticationfailed", "invalid credentials", "authentication failed", "535"]) {
        return Some(ErrorKind::Auth);
    }
    None
}

/// G/Ç hatasından sınıf. rustls hataları `InvalidData` olarak sarılı gelir.
pub(crate) fn from_io(e: &io::Error) -> MailError {
    // Geri kalan her G/Ç hatası (reddedildi, sıfırlandı, erişilemez, EOF) bağlantı sorunudur.
    let kind = match e.kind() {
        io::ErrorKind::TimedOut => ErrorKind::Timeout,
        io::ErrorKind::InvalidData if is_tls_error(e) => ErrorKind::Tls,
        _ => ErrorKind::Network,
    };
    MailError::new(kind, e.to_string())
}

fn is_tls_error(e: &io::Error) -> bool {
    e.get_ref().is_some_and(|inner| inner.downcast_ref::<tokio_rustls::rustls::Error>().is_some())
}

pub(crate) fn from_imap(e: async_imap::error::Error, fallback: ErrorKind) -> MailError {
    use async_imap::error::Error as E;
    match e {
        E::Io(io) => from_io(&io),
        E::ConnectionLost => MailError::new(ErrorKind::Network, "bağlantı koptu"),
        E::No(t) | E::Bad(t) => MailError::from_server_text(&t, fallback),
        other => MailError::from_server_text(&other.to_string(), ErrorKind::Protocol),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_text_classes() {
        let k = |t: &str| MailError::from_server_text(t, ErrorKind::Protocol).kind;
        assert_eq!(k("[ALERT] Too many simultaneous connections. (Failure)"), ErrorKind::TooManyConnections);
        assert_eq!(k("[OVERQUOTA] Account exceeded command or bandwidth limits"), ErrorKind::OverQuota);
        assert_eq!(k("[AUTHENTICATIONFAILED] Invalid credentials (Failure)"), ErrorKind::Auth);
        assert_eq!(k("535 5.7.8 Username and Password not accepted"), ErrorKind::Auth);
        assert_eq!(k("Mailbox does not exist"), ErrorKind::Protocol);
    }

    #[test]
    fn detail_is_short_and_single_line() {
        let e = MailError::new(ErrorKind::Protocol, format!("a\r\n  b {}", "x".repeat(500)));
        assert!(e.detail.starts_with("a b "));
        assert_eq!(e.detail.chars().count(), 200);
    }

    #[test]
    fn io_classes() {
        assert_eq!(from_io(&io::Error::from(io::ErrorKind::ConnectionRefused)).kind, ErrorKind::Network);
        assert_eq!(from_io(&io::Error::from(io::ErrorKind::TimedOut)).kind, ErrorKind::Timeout);
        let tls = io::Error::new(io::ErrorKind::InvalidData, tokio_rustls::rustls::Error::DecryptError);
        assert_eq!(from_io(&tls).kind, ErrorKind::Tls);
    }
}
