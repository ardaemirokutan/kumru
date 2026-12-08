//! Taklit IMAP ve SMTP sunucuları (yalnız 127.0.0.1, şifrelemesiz). Gerçek Gmail'e erişim yok: Gmail davranışları
//! (X-GM-*, CONDSTORE, COPYUID, XOAUTH2, yerelleştirilmiş klasörler) senaryo yanıtlarıyla sınanır.
#![allow(dead_code)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use kumru_mail::{AccountConfig, Auth, Credentials, Security, ServerConfig, Timeouts};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

pub type Log = Arc<Mutex<Vec<String>>>;
type Handler = Arc<dyn Fn(&str, &str) -> Vec<String> + Send + Sync>;

/// Yanıt: satırlar (CRLF eklenir). `CLOSE` bağlantıyı keser.
pub const CLOSE: &str = "__CLOSE__";

pub struct Fake {
    pub port: u16,
    pub log: Log,
}

impl Fake {
    pub fn commands(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }
}

/// `handler(etiket, komut) -> satırlar`. IDLE için dönen satırlar "+ idling"den sonra gönderilir, sonra DONE beklenir.
pub async fn imap(caps: &'static str, handler: impl Fn(&str, &str) -> Vec<String> + Send + Sync + 'static) -> Fake {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let log: Log = Arc::default();
    let h: Handler = Arc::new(handler);
    let lg = log.clone();
    tokio::spawn(async move {
        loop {
            let Ok((s, _)) = l.accept().await else { return };
            tokio::spawn(imap_conn(s, caps, h.clone(), lg.clone()));
        }
    });
    Fake { port, log }
}

async fn imap_conn(s: TcpStream, caps: &'static str, h: Handler, log: Log) {
    let (r, mut w) = s.into_split();
    let mut r = BufReader::new(r);
    w.write_all(format!("* OK [CAPABILITY IMAP4rev1 {caps}] taklit hazir\r\n").as_bytes()).await.unwrap();
    loop {
        let mut line = String::new();
        if r.read_line(&mut line).await.unwrap_or(0) == 0 {
            return;
        }
        let line = line.trim_end().to_string();
        let (tag, mut cmd) = line.split_once(' ').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or((line.clone(), String::new()));
        // APPEND literal
        if let Some(n) = cmd.strip_suffix('}').and_then(|c| c.rsplit_once('{')).and_then(|(_, n)| n.parse::<usize>().ok()) {
            w.write_all(b"+ hazir\r\n").await.unwrap();
            let mut buf = vec![0; n];
            r.read_exact(&mut buf).await.unwrap();
            let mut rest = String::new();
            r.read_line(&mut rest).await.unwrap();
            cmd = format!("{cmd}{}", String::from_utf8_lossy(&buf));
        }
        if cmd.eq_ignore_ascii_case("AUTHENTICATE XOAUTH2") {
            w.write_all(b"+ \r\n").await.unwrap();
            let mut resp = String::new();
            r.read_line(&mut resp).await.unwrap();
            let decoded = base64::engine::general_purpose::STANDARD.decode(resp.trim()).unwrap_or_default();
            cmd = format!("AUTHENTICATE XOAUTH2 {}", String::from_utf8_lossy(&decoded));
        }
        log.lock().unwrap().push(cmd.clone());
        if cmd.eq_ignore_ascii_case("LOGOUT") {
            let _ = w.write_all(format!("* BYE gule gule\r\n{tag} OK LOGOUT\r\n").as_bytes()).await;
            return;
        }
        if cmd.eq_ignore_ascii_case("IDLE") {
            let out = h(&tag, &cmd);
            if out.iter().any(|l| l == CLOSE) {
                return;
            }
            w.write_all(b"+ idling\r\n").await.unwrap();
            for l in out {
                w.write_all(format!("{l}\r\n").as_bytes()).await.unwrap();
            }
            let mut done = String::new();
            if r.read_line(&mut done).await.unwrap_or(0) == 0 {
                return;
            }
            log.lock().unwrap().push(done.trim_end().to_string());
            w.write_all(format!("{tag} OK IDLE bitti\r\n").as_bytes()).await.unwrap();
            continue;
        }
        let out = h(&tag, &cmd);
        if out.iter().any(|l| l == CLOSE) {
            return;
        }
        for l in out {
            w.write_all(format!("{l}\r\n").as_bytes()).await.unwrap();
        }
    }
}

/// IMAP literal: `{n}\r\n<veri>`.
pub fn lit(data: &str) -> String {
    format!("{{{}}}\r\n{data}", data.len())
}

/// Taklit SMTP: adresinde "yok" geçen alıcıyı 550 ile reddeder. Kayıt: komutlar + "DATA:<gövde>".
pub async fn smtp() -> Fake {
    smtp_with("250-taklit.example.com\r\n250-AUTH PLAIN LOGIN XOAUTH2\r\n250 8BITMIME", false).await
}

/// `ehlo`: EHLO yanıtı (ilan edilen uzantılar). `hang_quit`: QUIT'e hiç yanıt verilmez (bağlantı açık kalır).
pub async fn smtp_with(ehlo: &'static str, hang_quit: bool) -> Fake {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let log: Log = Arc::default();
    let lg = log.clone();
    tokio::spawn(async move {
        loop {
            let Ok((s, _)) = l.accept().await else { return };
            let log = lg.clone();
            tokio::spawn(async move {
                let (r, mut w) = s.into_split();
                let mut r = BufReader::new(r);
                w.write_all(b"220 taklit.example.com ESMTP\r\n").await.unwrap();
                loop {
                    let mut line = String::new();
                    if r.read_line(&mut line).await.unwrap_or(0) == 0 {
                        return;
                    }
                    let cmd = line.trim_end().to_string();
                    let up = cmd.to_ascii_uppercase();
                    let mut logged = cmd.clone();
                    if let Some(b64) = cmd.strip_prefix("AUTH XOAUTH2 ").or_else(|| cmd.strip_prefix("AUTH PLAIN ")) {
                        let d = base64::engine::general_purpose::STANDARD.decode(b64).unwrap_or_default();
                        logged = format!("{} {}", &cmd[..cmd.len() - b64.len() - 1], String::from_utf8_lossy(&d));
                    }
                    log.lock().unwrap().push(logged.clone());
                    let reply: &str = if up.starts_with("EHLO") {
                        ehlo
                    } else if up.starts_with("AUTH") {
                        if logged.contains("yanlis") { "535 5.7.8 Authentication failed" } else { "235 2.7.0 tamam" }
                    } else if up.starts_with("MAIL FROM") {
                        "250 2.1.0 tamam"
                    } else if up.starts_with("RCPT TO") {
                        if up.contains("YOK") { "550 5.1.1 Boyle bir kullanici yok" } else { "250 2.1.5 tamam" }
                    } else if up == "DATA" {
                        w.write_all(b"354 gonder\r\n").await.unwrap();
                        let mut body = String::new();
                        loop {
                            let mut l = String::new();
                            r.read_line(&mut l).await.unwrap();
                            if l == ".\r\n" {
                                break;
                            }
                            body.push_str(&l);
                        }
                        log.lock().unwrap().push(format!("DATA:{body}"));
                        "250 2.0.0 kuyrukta"
                    } else if up == "QUIT" && hang_quit {
                        tokio::time::sleep(Duration::from_secs(3600)).await;
                        return;
                    } else if up == "QUIT" {
                        let _ = w.write_all(b"221 2.0.0 hosca kal\r\n").await;
                        return;
                    } else if up == "RSET" {
                        "250 tamam"
                    } else {
                        "502 bilinmiyor"
                    };
                    w.write_all(format!("{reply}\r\n").as_bytes()).await.unwrap();
                }
            });
        }
    });
    Fake { port, log }
}

pub fn config(imap_port: u16, smtp_port: u16, auth: Auth) -> AccountConfig {
    AccountConfig {
        imap: ServerConfig { host: "127.0.0.1".into(), port: imap_port, security: Security::None },
        smtp: ServerConfig { host: "127.0.0.1".into(), port: smtp_port, security: Security::None },
        credentials: Credentials { username: "ben@example.com".into(), auth },
        timeouts: Timeouts { connect: Duration::from_secs(5), command: Duration::from_secs(10), idle: Duration::from_secs(60) },
    }
}
