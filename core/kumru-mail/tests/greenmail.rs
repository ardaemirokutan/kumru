//! GreenMail bütünleşme testi (Node `npm run test:imap` senaryolarının karşılığı). Ağır: `./greenmail-test.sh` ile çalışır,
//! o betik GreenMail kabını rastgele portlarla açar ve KUMRU_GM_IMAP / KUMRU_GM_SMTP verir.
#![cfg(feature = "greenmail")]

use std::time::Duration;

use base64::Engine;
use kumru_mail::smtp::{send, Envelope};
use kumru_mail::{test_connection, AccountConfig, Auth, Credentials, ErrorKind, Flags, ImapClient, LocalFolder, Role, Security, ServerConfig, Timeouts, WatchEvent, Watcher};

fn port(var: &str) -> u16 {
    std::env::var(var).unwrap_or_else(|_| panic!("{var} yok: ./greenmail-test.sh ile çalıştırın")).parse().unwrap()
}

fn cfg(user: &str, pass: &str) -> AccountConfig {
    AccountConfig {
        imap: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_IMAP"), security: Security::None },
        smtp: ServerConfig { host: "127.0.0.1".into(), port: port("KUMRU_GM_SMTP"), security: Security::None },
        credentials: Credentials { username: user.into(), auth: Auth::Password(pass.into()) },
        timeouts: Timeouts { connect: Duration::from_secs(10), command: Duration::from_secs(30), idle: Duration::from_secs(60) },
    }
}
fn ben() -> AccountConfig {
    cfg("ben", "sifre123")
}
fn ali() -> AccountConfig {
    cfg("ali", "sifre456")
}

fn mail(subject: &str, text: &str, attachment: Option<(&str, &[u8])>) -> Vec<u8> {
    let subj = format!("=?UTF-8?B?{}?=", base64::engine::general_purpose::STANDARD.encode(subject));
    let head = format!("From: Ali Veli <ali@example.com>\r\nTo: ben@example.com\r\nSubject: {subj}\r\nMessage-ID: <{}@example.com>\r\nMIME-Version: 1.0\r\n", subject.len() * 7919 + text.len());
    let body_b64 = base64::engine::general_purpose::STANDARD.encode(text);
    match attachment {
        None => format!("{head}Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{body_b64}\r\n").into_bytes(),
        Some((name, data)) => {
            let enc = base64::engine::general_purpose::STANDARD.encode(data);
            let lines: Vec<&str> = enc.as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap()).collect();
            format!(
                "{head}Content-Type: multipart/mixed; boundary=\"SINIR\"\r\n\r\n--SINIR\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{body_b64}\r\n--SINIR\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename*=UTF-8''{}\r\n\r\n{}\r\n--SINIR--\r\n",
                // RFC 2231: ad yedi bitlik gider (GreenMail 8BITMIME ilan etmiyor; smtp::send sekiz bitlik içeriği reddeder).
                name.bytes().map(|b| if b.is_ascii_alphanumeric() || b == b'.' { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>(),
                lines.join("\r\n")
            )
            .into_bytes()
        }
    }
}

async fn deliver(subject: &str, text: &str, att: Option<(&str, &[u8])>) {
    let env = Envelope { from: "ali@example.com".into(), to: vec!["ben@example.com".into()] };
    let r = send(&ali(), &env, &mail(subject, text, att)).await.unwrap();
    assert_eq!(r.accepted, ["ben@example.com"]);
}

/// Klasördeki konu -> (uid, bayraklar), sunucudan taze.
async fn server_box(path: &str) -> Vec<(String, u32, Flags)> {
    let mut c = ImapClient::connect(&ben()).await.unwrap();
    let d = c.sync_folder(path, &LocalFolder::default(), 1000).await.unwrap();
    let ms = c.fetch_messages(path, &d.new_uids, 0).await.unwrap();
    c.logout().await;
    ms.into_iter().map(|m| (m.parsed.subject, m.uid, m.flags)).collect()
}

async fn until<F: std::future::Future<Output = bool>>(what: &str, mut f: impl FnMut() -> F) {
    for _ in 0..150 {
        if f().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    panic!("zaman aşımı: {what}");
}

async fn ev(w: &mut Watcher) -> WatchEvent {
    tokio::time::timeout(Duration::from_secs(40), w.next()).await.expect("olay gelmedi").expect("gözcü durdu")
}

// Senaryolar tek testte sırayla: aynı GreenMail kutusunu paylaşıyorlar.
#[tokio::test(flavor = "multi_thread")]
async fn greenmail_end_to_end() {
    // 1) Bağlantı sınama: yanlış şifre anlaşılır nedenle reddedilir; kapalı port bağlantı hatası.
    let bad = test_connection(&cfg("ben", "yanlis")).await;
    assert_eq!((bad.imap.as_ref().unwrap_err().kind, bad.smtp.as_ref().unwrap_err().kind), (ErrorKind::Auth, ErrorKind::Auth));
    let mut dead = ben();
    dead.imap.port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    assert_eq!(test_connection(&dead).await.imap.unwrap_err().kind, ErrorKind::Network);
    let good = test_connection(&ben()).await;
    assert!(good.ok() && !good.is_gmail, "{good:?}");

    // 2) SMTP ile teslim + ilk eşitleme + ayrıştırma.
    deliver("Birinci", "ilk posta", None).await;
    deliver("İkinci (ekli)", "ekli posta", Some(("not.txt", "ek içeriği".as_bytes()))).await;
    deliver("Re: Birinci", "yanıt", None).await;
    let mut c = ImapClient::connect(&ben()).await.unwrap();
    let folders = c.list_folders().await.unwrap();
    assert_eq!(folders.iter().find(|f| f.path == "INBOX").unwrap().role, Some(Role::Inbox));
    let mut d = LocalFolder::default();
    until("üç posta", || async {
        let mut c = ImapClient::connect(&ben()).await.unwrap();
        c.sync_folder("INBOX", &LocalFolder::default(), 100).await.unwrap().new_uids.len() == 3
    })
    .await;
    let delta = c.sync_folder("INBOX", &d, 100).await.unwrap();
    let msgs = c.fetch_messages("INBOX", &delta.new_uids, 0).await.unwrap();
    let mut subjects: Vec<_> = msgs.iter().map(|m| m.parsed.subject.clone()).collect();
    subjects.sort();
    assert_eq!(subjects, ["Birinci", "Re: Birinci", "İkinci (ekli)"]);
    assert!(msgs.iter().all(|m| !m.flags.seen), "indirme okundu işaretlemez (PEEK)");
    let ekli = msgs.iter().find(|m| m.parsed.subject == "İkinci (ekli)").unwrap();
    assert_eq!(ekli.parsed.attachments[0].content.as_deref(), Some("ek içeriği".as_bytes()));
    assert_eq!(ekli.parsed.from.email, "ali@example.com");
    d.uidvalidity = Some(delta.uidvalidity);
    d.messages = msgs.iter().map(|m| (m.uid, m.flags)).collect();
    let uid_of = |s: &str| msgs.iter().find(|m| m.parsed.subject == s).unwrap().uid;

    // 3) Bayraklar iki yönlü: Kumru -> sunucu, başka istemci -> eşitleme farkı.
    c.set_flags("INBOX", &[uid_of("Birinci")], Some(true), Some(true)).await.unwrap();
    let srv = server_box("INBOX").await;
    let f = srv.iter().find(|x| x.0 == "Birinci").unwrap().2;
    assert!(f.seen && f.flagged);
    let mut other = ImapClient::connect(&ben()).await.unwrap();
    other.set_flags("INBOX", &[uid_of("İkinci (ekli)")], Some(true), None).await.unwrap();
    other.logout().await;
    let delta = c.sync_folder("INBOX", &d, 100).await.unwrap();
    let mut changed: Vec<u32> = delta.changed_flags.iter().map(|(u, _)| *u).collect();
    changed.sort_unstable();
    let mut want = vec![uid_of("Birinci"), uid_of("İkinci (ekli)")];
    want.sort_unstable();
    assert_eq!(changed, want, "{delta:?}");
    assert!(delta.new_uids.is_empty() && delta.removed.is_empty());
    for (u, fl) in &delta.changed_flags {
        d.messages.iter_mut().find(|(x, _)| x == u).unwrap().1 = *fl;
    }

    // 4) IDLE: yeni posta eşitleme istenmeden bildirilir.
    let mut w = Watcher::start(ben(), "INBOX".into());
    assert_eq!(ev(&mut w).await, WatchEvent::Connected);
    tokio::time::sleep(Duration::from_secs(1)).await; // IDLE'a girsin
    let t0 = std::time::Instant::now();
    deliver("Canlı gelen", "IDLE ile gelmeli", None).await;
    assert_eq!(ev(&mut w).await, WatchEvent::Changed);
    println!("  yeni posta {} ms içinde bildirildi", t0.elapsed().as_millis());
    drop(w);
    let delta = c.sync_folder("INBOX", &d, 100).await.unwrap();
    assert_eq!(delta.new_uids.len(), 1);
    let live = c.fetch_messages("INBOX", &delta.new_uids, 0).await.unwrap().remove(0);
    assert_eq!(live.parsed.subject, "Canlı gelen");
    d.messages.push((live.uid, live.flags));

    // 5) Arşivle, geri al, Çöp'e taşı: sunucuda da uygulanır.
    for name in ["Archive", "Trash", "Sent"] {
        assert_eq!(c.create_folder(name).await.unwrap(), name);
    }
    let roles: Vec<_> = c.list_folders().await.unwrap().into_iter().filter_map(|f| f.role.map(|r| (f.path, r))).collect();
    assert!(roles.contains(&("Archive".into(), Role::Archive)) && roles.contains(&("Trash".into(), Role::Trash)), "{roles:?}");
    let ekli_uid = uid_of("İkinci (ekli)");
    let map = c.move_messages("INBOX", &[ekli_uid], "Archive").await.unwrap();
    assert!(!server_box("INBOX").await.iter().any(|x| x.0 == "İkinci (ekli)"));
    let arch = server_box("Archive").await;
    assert_eq!(arch.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["İkinci (ekli)"]);
    if let Some(new_uid) = map.get(&ekli_uid) {
        assert_eq!(*new_uid, arch[0].1, "COPYUID ile yeni uid doğru");
    }
    c.move_messages("Archive", &[arch[0].1], "INBOX").await.unwrap();
    assert!(server_box("Archive").await.is_empty());
    let back = server_box("INBOX").await.into_iter().find(|x| x.0 == "İkinci (ekli)").expect("geri alındı");
    c.move_messages("INBOX", &[back.1], "Trash").await.unwrap();
    assert_eq!(server_box("Trash").await.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["İkinci (ekli)"]);
    let delta = c.sync_folder("INBOX", &d, 100).await.unwrap();
    assert!(delta.removed.contains(&ekli_uid), "eşitleme taşınan postayı silinmiş görür: {delta:?}");

    // 6) Tembel ek: büyük ek parça parça; istenince indirilir; posta okundu olmaz.
    let big: Vec<u8> = "kumru büyük ek ".repeat(2700).into_bytes();
    deliver("Büyük ekli", "gövde burada, ek sonra", Some(("yıllık rapor.bin", &big))).await;
    let uid = loop {
        let delta = c.sync_folder("INBOX", &d, 100).await.unwrap();
        if let Some(u) = delta.new_uids.first() {
            break *u;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    };
    let m = c.fetch_messages("INBOX", &[uid], 2000).await.unwrap().remove(0);
    assert!(m.lazy, "büyük ek ilk indirmede atlandı");
    assert_eq!(m.parsed.text.as_deref(), Some("gövde burada, ek sonra"));
    let a = &m.parsed.attachments[0];
    assert_eq!((a.filename.as_str(), a.content.is_none()), ("yıllık rapor.bin", true));
    assert!((a.size as i64 - big.len() as i64).abs() < 2000, "tahmini boyut: {}", a.size);
    let mut progress = 0;
    let got = c.fetch_part("INBOX", uid, a.part.as_deref().unwrap(), |n| progress = n).await.unwrap();
    assert!(got == big, "indirilen ek özgün içerikle aynı ({} / {} bayt)", got.len(), big.len());
    assert!(progress > 0);
    let flags = server_box("INBOX").await.into_iter().find(|x| x.0 == "Büyük ekli").unwrap().2;
    assert!(!flags.seen, "ek indirmek \\Seen koymaz");
    let src = String::from_utf8_lossy(&c.fetch_source("INBOX", uid).await.unwrap().unwrap()).to_string();
    assert!(src.contains("Subject: =?UTF-8?B?"), ".eml ham kaynağı sunucudan");

    // 7) APPEND: Gönderilenler'e kopya (Gmail dışı sağlayıcı), \Seen ile.
    let sent_uid = c.append("Sent", &mail("Gönderdiğim", "kopya", None), &["\\Seen"]).await.unwrap();
    let sent = server_box("Sent").await;
    assert_eq!(sent.len(), 1);
    assert!(sent[0].2.seen && sent[0].0 == "Gönderdiğim");
    if let Some(u) = sent_uid {
        assert_eq!(u, sent[0].1, "APPENDUID doğru");
    }

    // 8) Eski postalar: verilen uid'den küçük en yeni N.
    let older = c.uids_below("INBOX", uid, 2).await.unwrap();
    assert_eq!(older.len(), 2);
    assert!(older.iter().all(|u| *u < uid));

    // 9) Kalıcı silme (Çöp içinde).
    let trash = server_box("Trash").await;
    c.delete_permanently("Trash", &[trash[0].1]).await.unwrap();
    assert!(server_box("Trash").await.is_empty());
    println!("  yetenekler: {:?}", c.capabilities());
    c.logout().await;
}
