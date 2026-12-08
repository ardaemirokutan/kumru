//! TCP + rustls (ring, webpki-roots). Sistem OpenSSL'i kullanılmaz.

use std::fmt::Debug;
use std::future::Future;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::{ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;

use crate::config::{is_loopback_host, Security, ServerConfig};
use crate::error::{from_io, ErrorKind, MailError, Result};

/// async-imap'e verilen akış: düz TCP ya da TLS.
pub(crate) trait Io: AsyncRead + AsyncWrite + Unpin + Send + Debug {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send + Debug> Io for T {}
pub(crate) type Conn = Box<dyn Io>;

/// Süre sınırlı bekleme; aşılırsa `timeout` sınıfında hata.
pub(crate) async fn within<T>(d: Duration, what: &str, f: impl Future<Output = Result<T>>) -> Result<T> {
    tokio::time::timeout(d, f).await.unwrap_or_else(|_| Err(MailError::timeout(what)))
}

/// `none` yalnız loopback için (Node accounts.js `insecure_not_allowed` ile aynı kural).
pub(crate) fn check_server(s: &ServerConfig) -> Result<()> {
    if s.host.trim().is_empty() || s.port == 0 {
        return Err(MailError::new(ErrorKind::InvalidInput, "sunucu adı ya da port boş"));
    }
    if s.security == Security::None && !is_loopback_host(&s.host) {
        return Err(MailError::new(ErrorKind::InvalidInput, "şifrelemesiz bağlantıya yalnız bu makinedeki sunucular için izin verilir"));
    }
    Ok(())
}

pub(crate) async fn tcp(host: &str, port: u16) -> Result<TcpStream> {
    let addrs: Vec<_> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| MailError::new(ErrorKind::HostNotFound, e.to_string()))?
        .collect();
    if addrs.is_empty() {
        return Err(MailError::new(ErrorKind::HostNotFound, host.to_string()));
    }
    let mut last = None;
    for a in addrs {
        match TcpStream::connect(a).await {
            Ok(s) => {
                let _ = s.set_nodelay(true);
                return Ok(s);
            }
            Err(e) => last = Some(from_io(&e)),
        }
    }
    Err(last.unwrap_or_else(|| MailError::new(ErrorKind::Network, host.to_string())))
}

fn tls_config() -> Arc<ClientConfig> {
    static CFG: OnceLock<Arc<ClientConfig>> = OnceLock::new();
    CFG.get_or_init(|| {
        let roots = RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        // rustls 0.23.48 ring sağlayıcısını kuantum sonrası takas yok diye "deprecated" işaretledi; yerine geçen aws-lc-rs
        // C/CMake ister (iOS derlemesi riskli). lettre de ring kullanıyor; iki tarafta aynı kalsın. README: iOS riskleri.
        #[allow(deprecated)]
        let provider = Arc::new(tokio_rustls::rustls::crypto::ring::default_provider());
        let cfg = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .expect("ring TLS 1.2/1.3 destekler")
            .with_root_certificates(roots)
            .with_no_client_auth();
        Arc::new(cfg)
    })
    .clone()
}

pub(crate) async fn tls<S: AsyncRead + AsyncWrite + Unpin + Send + Debug + 'static>(host: &str, s: S) -> Result<Conn> {
    let name = ServerName::try_from(host.to_string()).map_err(|e| MailError::new(ErrorKind::InvalidInput, e.to_string()))?;
    // El sıkışmadaki her hata TLS sınıfındadır (sertifika, sürüm, düz metin konuşan port, yarıda kapanma).
    let stream = TlsConnector::from(tls_config()).connect(name, s).await.map_err(|e| {
        MailError::new(if e.kind() == std::io::ErrorKind::TimedOut { ErrorKind::Timeout } else { ErrorKind::Tls }, e.to_string())
    })?;
    Ok(Box::new(stream))
}

/// Genel amaçlı TLS akışı (çekirdeğin HTTP istemcisi için): aynı kök sertifikalar ve aynı sağlayıcı. Sertifika her zaman doğrulanır.
pub trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}

/// Kurulmuş TCP bağlantısının üstünde TLS el sıkışması yapar; `host` sertifikada doğrulanan addır.
pub async fn tls_connect(host: &str, s: TcpStream) -> Result<Box<dyn Stream>> {
    let name = ServerName::try_from(host.to_string()).map_err(|e| MailError::new(ErrorKind::InvalidInput, e.to_string()))?;
    let stream = TlsConnector::from(tls_config()).connect(name, s).await.map_err(|e| MailError::new(ErrorKind::Tls, e.to_string()))?;
    Ok(Box::new(stream))
}
