//! Taklit IMAP/SMTP sunucusuyla senaryolar (ağsız: yalnız 127.0.0.1). Gmail davranışları burada YALNIZ TAKLİTLE sınanır.

mod common;

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use common::{config, imap, lit, smtp, CLOSE};
use kumru_mail::smtp::{send, Envelope};
use kumru_mail::{Auth, ErrorKind, Flags, ImapClient, LocalFolder, Role, Security, ServerConfig, WatchEvent, Watcher};

const GMAIL_CAPS: &str = "X-GM-EXT-1 IDLE MOVE UIDPLUS CONDSTORE SPECIAL-USE AUTH=XOAUTH2";
const BS: &str = r#"(("text" "plain" ("charset" "utf-8") NIL NIL "7bit" 6 1)("application" "octet-stream" ("name" "buyuk.bin") NIL NIL "base64" 50000 NIL ("attachment" ("filename" "buyuk.bin")) NIL) "mixed" ("boundary" "S") NIL NIL)"#;

fn ok(tag: &str, rest: &str) -> String {
    format!("{tag} OK {rest}")
}

fn gmail_handler(tag: &str, cmd: &str) -> Vec<String> {
    let c = cmd.to_ascii_uppercase();
    if c.starts_with("AUTHENTICATE XOAUTH2") {
        return vec![ok(tag, "ben@example.com authenticated (Success)")];
    }
    if c == "CAPABILITY" {
        return vec![format!("* CAPABILITY IMAP4rev1 {GMAIL_CAPS}"), ok(tag, "tamam")];
    }
    if c.starts_with("LIST") {
        return vec![
            r#"* LIST (\HasNoChildren) "/" "INBOX""#.into(),
            r#"* LIST (\HasChildren \Noselect) "/" "[Gmail]""#.into(),
            r#"* LIST (\All \HasNoChildren) "/" "[Gmail]/T&APw-m Postalar""#.into(),
            r#"* LIST (\HasNoChildren \Sent) "/" "[Gmail]/G&APY-nderilmi&AV8- Postalar""#.into(),
            r#"* LIST (\HasNoChildren \Trash) "/" "[Gmail]/&AMcA9g-p Kutusu""#.into(),
            r#"* LIST (\HasNoChildren \Junk) "/" "[Gmail]/Spam""#.into(),
            r#"* LIST (\Drafts \HasNoChildren) "/" "[Gmail]/Taslaklar""#.into(),
            r#"* LIST (\Flagged \HasNoChildren) "/" "[Gmail]/Y&ATE-ld&ATE-zl&ATE-""#.into(),
            r#"* LIST (\HasNoChildren \Important) "/" "[Gmail]/&ANY-nemli""#.into(),
            r#"* LIST (\HasNoChildren) "/" "&ATABXw-""#.into(),
            ok(tag, "LIST tamam"),
        ];
    }
    if c.starts_with("SELECT") {
        let modseq = if c.contains("CONDSTORE") { 105 } else { 0 };
        return vec![
            "* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)".into(),
            "* 3 EXISTS".into(),
            "* 0 RECENT".into(),
            "* OK [UIDVALIDITY 7] UIDs valid".into(),
            "* OK [UIDNEXT 5] next".into(),
            format!("* OK [HIGHESTMODSEQ {modseq}] modseq"),
            ok(tag, "[READ-WRITE] secildi"),
        ];
    }
    // İlk eşitleme: son 3 posta, Gmail kimlikleriyle.
    if c.starts_with("FETCH 1:* (UID FLAGS X-GM-MSGID)") {
        return vec![
            "* 1 FETCH (UID 1 FLAGS (\\Seen) X-GM-MSGID 18446744073709551000)".into(),
            "* 2 FETCH (UID 2 FLAGS () X-GM-MSGID 1700000000000000002)".into(),
            "* 3 FETCH (UID 3 FLAGS (\\Flagged) X-GM-MSGID 1700000000000000003)".into(),
            ok(tag, "FETCH tamam"),
        ];
    }
    // CONDSTORE yolu: 2 silinmiş, 4 yeni, 3'ün bayrağı değişmiş.
    if c.starts_with("UID SEARCH UID 1:*") {
        return vec!["* SEARCH 1 3 4".into(), ok(tag, "SEARCH tamam")];
    }
    if c.starts_with("UID FETCH 1:* (UID FLAGS) (CHANGEDSINCE 100)") {
        return vec!["* 2 FETCH (UID 3 MODSEQ (104) FLAGS (\\Seen \\Flagged))".into(), ok(tag, "FETCH tamam")];
    }
    if c.starts_with("UID FETCH 4 (UID X-GM-MSGID)") {
        return vec!["* 3 FETCH (UID 4 X-GM-MSGID 1700000000000000004)".into(), ok(tag, "FETCH tamam")];
    }
    if c.starts_with("UID FETCH 4 (UID FLAGS RFC822.SIZE BODYSTRUCTURE X-GM-MSGID X-GM-THRID)") {
        return vec![format!("* 3 FETCH (UID 4 FLAGS () RFC822.SIZE 50400 X-GM-MSGID 1700000000000000004 X-GM-THRID 1690000000000000001 BODYSTRUCTURE {BS})"), ok(tag, "FETCH tamam")];
    }
    if c.starts_with("UID FETCH 4 (UID BODY.PEEK[HEADER] BODY.PEEK[1])") {
        let hdr = "From: Ali <ali@example.net>\r\nSubject: =?UTF-8?Q?B=C3=BCy=C3=BCk_ek?=\r\nMessage-ID: <buyuk@example.net>\r\nContent-Type: multipart/mixed; boundary=\"S\"\r\n\r\n";
        return vec![format!("* 3 FETCH (UID 4 BODY[HEADER] {} BODY[1] {})", lit(hdr), lit("merhab")), ok(tag, "FETCH tamam")];
    }
    if c.starts_with("UID FETCH 4 (UID BODYSTRUCTURE)") {
        return vec![format!("* 3 FETCH (UID 4 BODYSTRUCTURE {BS})"), ok(tag, "FETCH tamam")];
    }
    if c.starts_with("UID FETCH 4 (UID BODY.PEEK[2]<0.1048576>)") {
        return vec![format!("* 3 FETCH (UID 4 BODY[2]<0> {})", lit("YsO8ecO8ayBlayBpw6dlcmnEn2k=\r\n")), ok(tag, "FETCH tamam")];
    }
    if c.starts_with("UID MOVE 3 \"[GMAIL]/&AMCA9G-P KUTUSU\"") {
        return vec!["* OK [COPYUID 9 3 77] tasindi".into(), "* 2 EXPUNGE".into(), ok(tag, "MOVE tamam")];
    }
    if c.starts_with("UID COPY 5:6 \"INBOX\"") {
        return vec![ok(tag, "[COPYUID 7 5:6 20:21] kopyalandi")];
    }
    if c.starts_with("UID STORE") || c.starts_with("NOOP") {
        return vec![ok(tag, "tamam")];
    }
    if c.starts_with("APPEND") {
        return vec![ok(tag, "[APPENDUID 7 12] eklendi")];
    }
    if c == "IDLE" {
        return vec!["* 4 EXISTS".into()];
    }
    vec![format!("{tag} BAD bilinmeyen komut: {cmd}")]
}

#[tokio::test]
async fn gmail_xoauth2_folders_sync_condstore_lazy_move_append() {
    let srv = imap(GMAIL_CAPS, gmail_handler).await;
    let cfg = config(srv.port, 1, Auth::XOAuth2("ya29.sahte-anahtar".into()));
    let mut c = ImapClient::connect(&cfg).await.unwrap();
    assert!(c.is_gmail() && c.capabilities().condstore && c.capabilities().move_cmd && c.capabilities().uidplus);
    assert_eq!(srv.commands()[0], "AUTHENTICATE XOAUTH2 user=ben@example.com\x01auth=Bearer ya29.sahte-anahtar\x01\x01");

    // Klasörler: değiştirilmiş UTF-7 çözülür, roller SPECIAL-USE'dan, etiketler eşitlenmez, \Noselect yok.
    let fs = c.list_folders().await.unwrap();
    let f = |p: &str| fs.iter().find(|f| f.path == p).unwrap_or_else(|| panic!("{p} yok: {:?}", fs.iter().map(|f| &f.path).collect::<Vec<_>>()));
    assert_eq!(f("[Gmail]/Tüm Postalar").role, Some(Role::Archive));
    assert_eq!(f("[Gmail]/Gönderilmiş Postalar").role, Some(Role::Sent));
    assert_eq!(f("[Gmail]/Çöp Kutusu").role, Some(Role::Trash));
    assert_eq!(f("[Gmail]/Taslaklar").role, Some(Role::Drafts));
    assert_eq!((f("[Gmail]/Yıldızlı").role, f("[Gmail]/Yıldızlı").synced), (None, false));
    assert_eq!((f("[Gmail]/Önemli").role, f("İş").synced), (None, false));
    assert!(!fs.iter().any(|f| f.path == "[Gmail]"));

    // İlk eşitleme.
    let d = c.sync_folder("INBOX", &LocalFolder::default(), 500).await.unwrap();
    assert_eq!((d.uidvalidity, d.reset, d.exists, d.highest_modseq), (7, false, 3, Some(105)));
    assert_eq!(d.new_uids, [1, 2, 3]);
    assert_eq!(d.gm_msgids[0], (1, 18_446_744_073_709_551_000), "64 bit X-GM-MSGID kayıpsız");

    // CONDSTORE ile artımlı eşitleme.
    let seen = Flags { seen: true, ..Default::default() };
    let local = LocalFolder { uidvalidity: Some(7), highest_modseq: Some(100), messages: vec![(1, seen), (2, Flags::default()), (3, Flags { flagged: true, ..Default::default() })] };
    let d = c.sync_folder("INBOX", &local, 500).await.unwrap();
    assert_eq!(d.removed, [2]);
    assert_eq!(d.changed_flags, [(3, Flags { seen: true, flagged: true, ..Default::default() })]);
    assert_eq!(d.new_uids, [4]);
    assert_eq!(d.gm_msgids, [(4, 1_700_000_000_000_000_004)]);

    // UIDVALIDITY değişti: yerel önbellek geçersiz.
    let stale = LocalFolder { uidvalidity: Some(6), ..local.clone() };
    let d = c.sync_folder("INBOX", &stale, 500).await.unwrap();
    assert!(d.reset && d.removed.is_empty());
    assert_eq!(d.new_uids, [1, 2, 3]);

    // Tembel indirme: büyük ek atlanır, gövde ve başlık parça parça; X-GM-THRID gelir.
    let m = c.fetch_messages("INBOX", &[4], 1000).await.unwrap().remove(0);
    assert!(m.lazy);
    assert_eq!((m.gm_msgid, m.gm_thrid, m.size), (Some(1_700_000_000_000_000_004), Some(1_690_000_000_000_000_001), 50400));
    assert_eq!(m.parsed.subject, "Büyük ek");
    assert_eq!(m.parsed.text.as_deref(), Some("merhab"));
    let a = &m.parsed.attachments[0];
    assert_eq!((a.filename.as_str(), a.part.as_deref(), a.content.is_none(), a.size), ("buyuk.bin", Some("2"), true, 36500));
    // İstenince indirilir, çözülür, ilerleme bildirilir.
    let mut seen_bytes = 0;
    let data = c.fetch_part("INBOX", 4, "2", |n| seen_bytes = n).await.unwrap();
    assert_eq!(String::from_utf8(data).unwrap(), "büyük ek içeriği");
    assert!(seen_bytes > 0);

    // Çöp'e taşı (MOVE + COPYUID), Gelen Kutusu'na geri al (COPY), bayrak, APPEND.
    assert_eq!(c.move_messages("INBOX", &[3], "[Gmail]/Çöp Kutusu").await.unwrap(), HashMap::from([(3, 77)]));
    assert_eq!(c.copy_messages("[Gmail]/Tüm Postalar", &[5, 6], "INBOX").await.unwrap(), HashMap::from([(5, 20), (6, 21)]));
    c.set_flags("INBOX", &[1, 2], Some(true), Some(false)).await.unwrap();
    assert_eq!(c.append("[Gmail]/Taslaklar", b"Subject: taslak\r\n\r\nx", &["\\Seen", "\\Draft"]).await.unwrap(), Some(12));

    let cmds = srv.commands();
    for x in cmds.iter().filter(|x| x.contains("FETCH")) {
        assert!(!x.to_ascii_uppercase().replace("BODY.PEEK[", "").contains("BODY["), "her gövde isteği PEEK olmalı: {x}");
    }
    assert!(cmds.contains(&"UID STORE 1:2 +FLAGS.SILENT (\\Seen)".to_string()), "{cmds:?}");
    assert!(cmds.contains(&"UID STORE 1:2 -FLAGS.SILENT (\\Flagged)".to_string()));
    assert!(cmds.iter().any(|x| x.starts_with("SELECT \"[Gmail]/T&APw-m Postalar\" (CONDSTORE)")), "yol sunucuya mUTF-7 gider");
    assert!(cmds.iter().any(|x| x == "APPEND \"[Gmail]/Taslaklar\" (\\Seen \\Draft) {20}Subject: taslak\r\n\r\nx"), "{cmds:?}");
    c.logout().await;
}

#[tokio::test]
async fn plain_imap_without_move_or_uidplus_falls_back_to_copy_store_expunge() {
    let srv = imap("IDLE", |tag, cmd| {
        let c = cmd.to_ascii_uppercase();
        if c.starts_with("LOGIN") {
            vec![ok(tag, "giris")]
        } else if c == "CAPABILITY" {
            vec!["* CAPABILITY IMAP4rev1 IDLE".into(), ok(tag, "tamam")]
        } else if c.starts_with("SELECT") {
            vec!["* 2 EXISTS".into(), "* OK [UIDVALIDITY 3] v".into(), ok(tag, "[READ-WRITE] secildi")]
        } else if c.starts_with("UID COPY") {
            vec![ok(tag, "kopyalandi")]
        } else {
            vec![ok(tag, "tamam")]
        }
    })
    .await;
    let mut c = ImapClient::connect(&config(srv.port, 1, Auth::Password("sifre".into()))).await.unwrap();
    assert!(!c.is_gmail());
    assert!(c.move_messages("INBOX", &[1, 2], "Archive").await.unwrap().is_empty(), "UIDPLUS yok: yeni uid bilinmez");
    let cmds = srv.commands();
    let tail: Vec<_> = cmds.iter().skip_while(|x| !x.starts_with("UID COPY")).cloned().collect();
    assert_eq!(tail, ["UID COPY 1:2 \"Archive\"", "UID STORE 1:2 +FLAGS.SILENT (\\Deleted)", "EXPUNGE"]);
    assert_eq!(cmds[0], "LOGIN \"ben@example.com\" \"sifre\"");
}

#[tokio::test]
async fn error_classes() {
    // Kimlik hatası ve Gmail'in bağlantı sınırı iletisi.
    let srv = imap("", |tag, cmd| {
        if cmd.contains("cok") {
            vec![format!("{tag} NO [ALERT] Too many simultaneous connections. (Failure)")]
        } else {
            vec![format!("{tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)")]
        }
    })
    .await;
    let e = ImapClient::connect(&config(srv.port, 1, Auth::Password("yanlis".into()))).await.unwrap_err();
    assert_eq!((e.kind, e.code()), (ErrorKind::Auth, "auth_failed"));
    assert!(!e.detail.contains("yanlis"), "şifre hata metnine girmez");
    let mut cfg = config(srv.port, 1, Auth::Password("x".into()));
    cfg.credentials.username = "cok".into();
    assert_eq!(ImapClient::connect(&cfg).await.unwrap_err().kind, ErrorKind::TooManyConnections);

    // Kapalı port, bilinmeyen ad, karşılama vermeyen sunucu (zaman aşımı), düz metin sunucuya TLS.
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    assert_eq!(ImapClient::connect(&config(closed, 1, Auth::Password("x".into()))).await.unwrap_err().kind, ErrorKind::Network);
    let mut cfg = config(1, 1, Auth::Password("x".into()));
    cfg.imap = ServerConfig { host: "yok.invalid".into(), port: 993, security: Security::Tls };
    assert_eq!(ImapClient::connect(&cfg).await.unwrap_err().kind, ErrorKind::HostNotFound);
    let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut cfg = config(silent.local_addr().unwrap().port(), 1, Auth::Password("x".into()));
    cfg.timeouts.connect = Duration::from_millis(300);
    assert_eq!(ImapClient::connect(&cfg).await.unwrap_err().kind, ErrorKind::Timeout);
    let mut cfg = config(srv.port, 1, Auth::Password("x".into()));
    cfg.imap.host = "localhost".into();
    cfg.imap.security = Security::Tls;
    assert_eq!(ImapClient::connect(&cfg).await.unwrap_err().kind, ErrorKind::Tls);
    // Şifrelemesiz bağlantı yalnız loopback: ağa hiç çıkılmaz.
    let mut cfg = config(143, 1, Auth::Password("x".into()));
    cfg.imap.host = "imap.example.com".into();
    assert_eq!(ImapClient::connect(&cfg).await.unwrap_err().kind, ErrorKind::InvalidInput);
    drop(silent);
}

async fn next(w: &mut Watcher) -> WatchEvent {
    tokio::time::timeout(Duration::from_secs(15), w.next()).await.expect("olay gelmedi").expect("gözcü durdu")
}

#[tokio::test]
async fn watcher_reports_new_mail_and_reconnects_after_drop() {
    let idles = Arc::new(AtomicUsize::new(0));
    let n = idles.clone();
    let srv = imap("IDLE", move |tag, cmd| {
        let c = cmd.to_ascii_uppercase();
        if c == "IDLE" {
            // 1. IDLE: yeni posta; 2. IDLE: bağlantı kopar; sonrakiler: sessiz.
            return match n.fetch_add(1, Ordering::SeqCst) {
                0 => vec!["* 4 EXISTS".into()],
                1 => vec![CLOSE.into()],
                _ => vec![],
            };
        }
        if c == "CAPABILITY" {
            return vec!["* CAPABILITY IMAP4rev1 IDLE".into(), ok(tag, "tamam")];
        }
        if c.starts_with("SELECT") {
            return vec!["* 3 EXISTS".into(), "* OK [UIDVALIDITY 7] v".into(), ok(tag, "[READ-WRITE] secildi")];
        }
        vec![ok(tag, "tamam")]
    })
    .await;
    let mut w = Watcher::start(config(srv.port, 1, Auth::Password("x".into())), "INBOX".into());
    assert_eq!(next(&mut w).await, WatchEvent::Connected);
    assert_eq!(next(&mut w).await, WatchEvent::Changed);
    match next(&mut w).await {
        WatchEvent::Disconnected { error, retry_in } => assert_eq!((error.kind, retry_in), (ErrorKind::Network, Duration::from_secs(5))),
        e => panic!("beklenmeyen: {e:?}"),
    }
    assert_eq!(next(&mut w).await, WatchEvent::Connected, "5 sn sonra yeniden bağlanır");
    assert!(srv.commands().iter().any(|c| c == "DONE"), "IDLE DONE ile bitirildi");
}

#[tokio::test]
async fn smtp_partial_rejection_all_rejected_and_xoauth2() {
    let s = smtp().await;
    let cfg = config(1, s.port, Auth::Password("sifre".into()));
    let env = Envelope { from: "ben@example.com".into(), to: vec!["ali@example.net".into(), "yok@example.net".into(), "veli@example.net".into()] };
    let raw = "From: ben@example.com\r\nSubject: Merhaba\r\n\r\nGövde\r\n.nokta ile başlayan satır\r\n";
    let r = send(&cfg, &env, raw.as_bytes()).await.unwrap();
    assert_eq!(r.accepted, ["ali@example.net", "veli@example.net"]);
    assert_eq!((r.rejected.len(), r.rejected[0].address.as_str(), r.rejected[0].code), (1, "yok@example.net", 550));
    let log = s.commands();
    assert!(log.iter().any(|l| l == "AUTH PLAIN \0ben@example.com\0sifre"), "{log:?}");
    let data = log.iter().find(|l| l.starts_with("DATA:")).unwrap();
    assert!(data.contains("\r\n..nokta"), "nokta doldurma (dot-stuffing)");

    let none = Envelope { from: "ben@example.com".into(), to: vec!["yok1@example.net".into(), "yok2@example.net".into()] };
    let before = s.commands().iter().filter(|l| l.starts_with("DATA:")).count();
    let e = send(&cfg, &none, raw.as_bytes()).await.unwrap_err();
    assert_eq!(e.kind, ErrorKind::RecipientsRejected);
    assert!(e.detail.contains("yok1@example.net (550)"));
    assert_eq!(s.commands().iter().filter(|l| l.starts_with("DATA:")).count(), before, "hiç alıcı yoksa DATA gönderilmez");

    let ox = config(1, s.port, Auth::XOAuth2("ya29.smtp".into()));
    send(&ox, &env, raw.as_bytes()).await.unwrap();
    assert!(s.commands().iter().any(|l| l == "AUTH XOAUTH2 user=ben@example.com\x01auth=Bearer ya29.smtp\x01\x01"), "{:?}", s.commands());

    let bad = config(1, s.port, Auth::Password("yanlis".into()));
    assert_eq!(send(&bad, &env, raw.as_bytes()).await.unwrap_err().kind, ErrorKind::Auth);
    assert_eq!(kumru_mail::smtp::verify(&bad).await.unwrap_err().kind, ErrorKind::Auth);
    assert!(kumru_mail::smtp::verify(&cfg).await.is_ok());
}
