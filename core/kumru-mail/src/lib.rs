//! Kumru posta katmanı: IMAP istemcisi, SMTP gönderimi, MIME ayrıştırma.
//!
//! Node motorundaki `src/imap.js` (ImapBackend) ve `src/store.js` `ingest()` ayrıştırma kısmının Rust karşılığı.
//! Veritabanı, sınıflandırma, kurallar ve HTTP bu sandıkta YOK: çekirdek (`kumru-core`) bu türleri alıp yazar.
//!
//! - [`ImapClient`]: bağlan, klasör listesi + roller, eşitleme farkı, indirme + ayrıştırma, tembel ek, bayrak, taşı/kopyala/sil, APPEND.
//! - [`Watcher`]: IDLE ile değişiklik bildirimi, kopunca üstel beklemeyle yeniden bağlanma.
//! - [`smtp::send`]: ham posta gönderimi, alıcı bazında kabul/ret.
//! - [`parse_message`]: ham posta -> [`ParsedMessage`].
//!
//! Tüm genel `async fn`'lerin gelecekleri `Send`'dir; engelleyen çağrı yoktur. Genel tiplerde üçüncü taraf tip yoktur.
#![forbid(unsafe_code)]

mod config;
mod error;
mod imap;
mod mutf7;
mod net;
mod parse;
mod roles;
pub mod smtp;
mod structure;
mod watch;

pub use config::{is_loopback_host, AccountConfig, Auth, Credentials, Security, ServerConfig, Timeouts};
pub use error::{ErrorKind, MailError, Result};
pub use imap::{test_connection, FETCH_CHUNK, transfer_for, xoauth2_string, Capabilities, FetchedMessage, Flags, FolderDelta, ImapClient, LocalFolder, TestResult, Transfer};
pub use net::{tls_connect, Stream};
pub use parse::{parse_message, Addr, Attachment, ParsedMessage};
pub use roles::{Folder, Role};
pub use structure::{assemble_lazy, lazy_fetch_keys, lazy_parts, BodyPart};
pub use watch::{WatchEvent, Watcher, POLL_WITHOUT_IDLE};
