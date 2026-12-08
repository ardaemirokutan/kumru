//! Hesap bağlantı ayarları. Kimlik bilgisi çağırandan gelir; bu sandık hiçbir şeyi diske yazmaz.

use std::fmt;
use std::net::IpAddr;
use std::time::Duration;

/// Bağlantı güvenliği (Node `imap_security` / `smtp_security`: 'tls' | 'starttls' | 'none').
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Security {
    /// Doğrudan TLS (IMAP 993, SMTP 465).
    Tls,
    /// Düz bağlantı + STARTTLS (SMTP 587, IMAP 143). STARTTLS verilmezse bağlantı reddedilir.
    StartTls,
    /// Şifrelemesiz: yalnız bu makinedeki sunucular (loopback) için kabul edilir.
    None,
}

impl Security {
    /// 'tls' | 'starttls' | 'none' (veritabanındaki değerler).
    pub fn parse(s: &str) -> Option<Security> {
        match s {
            "tls" => Some(Security::Tls),
            "starttls" => Some(Security::StartTls),
            "none" => Some(Security::None),
            _ => None,
        }
    }
}

/// Tek bir sunucu (IMAP ya da SMTP).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
    pub security: Security,
}

/// Kimlik doğrulama. Erişim anahtarının yenilenmesi bu sandıkta DEĞİL: çağıran her bağlantıda taze anahtar verir.
#[derive(Clone, PartialEq, Eq)]
pub enum Auth {
    /// Kullanıcı adı + şifre (çoğu sağlayıcıda uygulama şifresi). IMAP LOGIN, SMTP AUTH PLAIN/LOGIN.
    Password(String),
    /// OAuth 2.0 erişim anahtarı: IMAP `AUTHENTICATE XOAUTH2`, SMTP `AUTH XOAUTH2`.
    XOAuth2(String),
}

// Şifre/anahtar günlüğe ya da hata metnine sızmasın.
impl fmt::Debug for Auth {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Auth::Password(_) => f.write_str("Password(***)"),
            Auth::XOAuth2(_) => f.write_str("XOAuth2(***)"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Credentials {
    pub username: String,
    pub auth: Auth,
}

/// Bir hesabın IMAP + SMTP ayarları.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountConfig {
    pub imap: ServerConfig,
    pub smtp: ServerConfig,
    pub credentials: Credentials,
    pub timeouts: Timeouts,
}

/// Zaman aşımları (Node: connectionTimeout 20 sn, greetingTimeout 15 sn).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Timeouts {
    /// TCP + TLS kurulumu ve karşılama satırı.
    pub connect: Duration,
    /// Tek bir komutun yanıtı (büyük FETCH dahil).
    pub command: Duration,
    /// IDLE bu süreden sonra yenilenir (RFC 2177: 29 dakikadan önce; Node 9 dk).
    pub idle: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Timeouts { connect: Duration::from_secs(20), command: Duration::from_secs(120), idle: Duration::from_secs(9 * 60) }
    }
}

/// Node `isLoopbackHost`: localhost, ::1, 127.0.0.0/8.
pub fn is_loopback_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    if h == "localhost" {
        return true;
    }
    match h.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => v4.octets()[0] == 127,
        Ok(IpAddr::V6(v6)) => v6.is_loopback(),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback() {
        for h in ["localhost", "LOCALHOST", "127.0.0.1", "127.9.9.9", "::1", "[::1]"] {
            assert!(is_loopback_host(h), "{h}");
        }
        for h in ["example.com", "128.0.0.1", "localhost.example.com", "10.0.0.1", "::2", ""] {
            assert!(!is_loopback_host(h), "{h}");
        }
    }

    #[test]
    fn auth_debug_hides_secret() {
        let c = Credentials { username: "ben@example.com".into(), auth: Auth::Password("gizli-sifre".into()) };
        assert!(!format!("{c:?}").contains("gizli"));
        assert!(!format!("{:?}", Auth::XOAuth2("ya29.anahtar".into())).contains("ya29"));
    }
}
