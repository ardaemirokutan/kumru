//! SMTP gönderimi (lettre'nin düşük düzey bağlantısı). Alıcılar tek tek RCPT TO ile denenir: kabul ve ret ayrı döner
//! (lettre'nin üst düzey `send`'i reddedilen alıcıyı bildirmiyor; nodemailer `info.rejected` karşılığı burada kuruluyor).

use lettre::address::Address;
use lettre::transport::smtp::authentication::{Credentials as SmtpCreds, Mechanism};
use lettre::transport::smtp::client::{AsyncSmtpConnection, TlsParameters};
use lettre::transport::smtp::commands::{Data, Mail, Rcpt};
use lettre::transport::smtp::extension::{ClientId, Extension, MailBodyParameter, MailParameter};

use crate::config::{AccountConfig, Auth, Security};
use crate::error::{classify_text, ErrorKind, MailError, Result};
use crate::net::{check_server, within};

/// Zarf: MAIL FROM ve RCPT TO adresleri (başlıklar değil). Ham posta çağırandan gelir.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    pub from: String,
    pub to: Vec<String>,
}

/// Reddedilen alıcı ve sunucunun gerekçesi.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejection {
    pub address: String,
    /// SMTP yanıt kodu (550, 452 ...); bilinmiyorsa 0.
    pub code: u16,
    pub message: String,
}

/// Gönderim sonucu. En az bir alıcı kabul edildiyse posta gönderilmiştir.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SendReport {
    pub accepted: Vec<String>,
    pub rejected: Vec<Rejection>,
}

fn smtp_err(e: &lettre::transport::smtp::Error, fallback: ErrorKind) -> MailError {
    let text = e.to_string();
    let kind = if e.is_timeout() {
        ErrorKind::Timeout
    } else if e.is_tls() {
        ErrorKind::Tls
    } else if let Some(k) = classify_text(&text) {
        k
    } else if e.status().is_some_and(|c| c.to_string() == "535" || c.to_string() == "534") {
        ErrorKind::Auth
    } else if text.contains("failed to lookup address") || text.contains("Name or service not known") || text.contains("nodename nor servname") {
        ErrorKind::HostNotFound
    } else if e.is_response() || e.is_client() {
        fallback
    } else {
        ErrorKind::Network
    };
    MailError::new(kind, text)
}

fn code_of(e: &lettre::transport::smtp::Error) -> u16 {
    e.status().and_then(|c| c.to_string().parse().ok()).unwrap_or(0)
}

async fn connect(cfg: &AccountConfig) -> Result<AsyncSmtpConnection> {
    let s = &cfg.smtp;
    check_server(s)?;
    let hello = ClientId::Domain("localhost".into());
    let tls = || TlsParameters::new(s.host.clone()).map_err(|e| MailError::new(ErrorKind::Tls, e.to_string()));
    let implicit = if s.security == Security::Tls { Some(tls()?) } else { None };
    let mut conn = AsyncSmtpConnection::connect_tokio1((s.host.as_str(), s.port), Some(cfg.timeouts.connect), &hello, implicit, None)
        .await
        .map_err(|e| smtp_err(&e, ErrorKind::Network))?;
    if s.security == Security::StartTls {
        if !conn.can_starttls() {
            return Err(MailError::new(ErrorKind::Tls, "sunucu STARTTLS sunmuyor"));
        }
        conn.starttls(tls()?, &hello).await.map_err(|e| MailError::new(ErrorKind::Tls, e.to_string()))?;
    }
    let (mech, secret) = match &cfg.credentials.auth {
        Auth::Password(p) => (vec![Mechanism::Plain, Mechanism::Login], p.clone()),
        Auth::XOAuth2(t) => (vec![Mechanism::Xoauth2], t.clone()),
    };
    conn.auth(&mech, &SmtpCreds::new(cfg.credentials.username.clone(), secret)).await.map_err(|e| smtp_err(&e, ErrorKind::Auth))?;
    Ok(conn)
}

/// Bağlanıp kimlik doğrular, posta göndermez (Node `transport.verify()`).
pub async fn verify(cfg: &AccountConfig) -> std::result::Result<(), MailError> {
    within(cfg.timeouts.connect * 2, "SMTP sınama", async {
        let mut c = connect(cfg).await?;
        let _ = c.quit().await;
        Ok(())
    })
    .await
}

fn parse_addr(a: &str) -> Result<Address> {
    a.trim().parse::<Address>().map_err(|e| MailError::new(ErrorKind::InvalidInput, format!("geçersiz adres: {e}")))
}

/// Ham postayı gönderir. Kısmi ret: kabul edilenlere gider, reddedilenler raporda. Hiçbiri kabul edilmezse
/// `RecipientsRejected` hatası (Node/nodemailer da bu durumda hata fırlatır) ve DATA gönderilmez.
pub async fn send(cfg: &AccountConfig, envelope: &Envelope, raw: &[u8]) -> Result<SendReport> {
    let from = parse_addr(&envelope.from)?;
    let to: Vec<Address> = envelope.to.iter().map(|a| parse_addr(a)).collect::<Result<_>>()?;
    if to.is_empty() {
        return Err(MailError::new(ErrorKind::InvalidInput, "alıcı yok"));
    }
    let t = cfg.timeouts.command.max(cfg.timeouts.connect * 2);
    within(t, "SMTP gönderimi", async {
        let mut c = connect(cfg).await?;
        let info = c.server_info().clone();
        let mut opts = Vec::new();
        // Kodlanmamış UTF-8 başlık da (zarf ASCII olsa bile) SMTPUTF8 ister; RFC 2047 ile kodlanmış başlık ASCII'dir.
        let head_end = raw.windows(4).position(|w| w == b"\r\n\r\n").map_or(raw.len(), |i| i + 4);
        let (head, body) = raw.split_at(head_end);
        if !envelope.from.is_ascii() || envelope.to.iter().any(|a| !a.is_ascii()) || !head.is_ascii() {
            if !info.supports_feature(Extension::SmtpUtfEight) {
                return Err(MailError::new(ErrorKind::InvalidInput, "ASCII olmayan adres ya da başlık: sunucu SMTPUTF8 desteklemiyor"));
            }
            opts.push(MailParameter::SmtpUtfEight);
        }
        if !body.is_ascii() || !head.is_ascii() {
            // Sekiz bitlik içerik yalnız 8BITMIME ilan eden sunucuya gider; çağıran gövdeyi quoted-printable/base64 kurmalı.
            if !info.supports_feature(Extension::EightBitMime) {
                return Err(MailError::new(ErrorKind::InvalidInput, "sekiz bitlik gövde: sunucu 8BITMIME desteklemiyor"));
            }
            opts.push(MailParameter::Body(MailBodyParameter::EightBitMime));
        }
        c.command(Mail::new(Some(from), opts)).await.map_err(|e| smtp_err(&e, ErrorKind::Protocol))?;
        let mut report = SendReport::default();
        for a in to {
            match c.command(Rcpt::new(a.clone(), vec![])).await {
                Ok(_) => report.accepted.push(a.to_string()),
                Err(e) if e.is_permanent() || e.is_transient() => {
                    report.rejected.push(Rejection { address: a.to_string(), code: code_of(&e), message: e.to_string() })
                }
                Err(e) => return Err(smtp_err(&e, ErrorKind::Protocol)),
            }
        }
        if report.accepted.is_empty() {
            c.abort().await;
            let list = report.rejected.iter().map(|r| format!("{} ({})", r.address, r.code)).collect::<Vec<_>>().join(", ");
            return Err(MailError::new(ErrorKind::RecipientsRejected, format!("reddedilen: {list}")));
        }
        c.command(Data).await.map_err(|e| smtp_err(&e, ErrorKind::Protocol))?;
        c.message(raw).await.map_err(|e| smtp_err(&e, ErrorKind::Protocol))?;
        // Posta kabul edildi: sonuç artık başarıdır. Bağlantıyı kapatma en iyi çabadır ve gönderimin süre sınırına girmez
        // (QUIT'te takılan sunucu yüzünden "başarısız" dönüp yeniden denenirse posta iki kez giderdi).
        tokio::spawn(async move {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), c.quit()).await;
        });
        Ok(report)
    })
    .await
}
