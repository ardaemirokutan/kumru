//! İnceleme bulgularının (2026-12-08, Codex) senaryoları; taklit sunucu, yalnız 127.0.0.1. Her biri önce kırmızı görüldü.

mod common;

use std::time::Duration;

use common::{config, imap, smtp_with};
use kumru_mail::smtp::{send, Envelope};
use kumru_mail::{Auth, ErrorKind, Flags, ImapClient, LocalFolder, WatchEvent, Watcher};

fn ok(tag: &str, rest: &str) -> String {
    format!("{tag} OK {rest}")
}

/// UIDPLUS'sız sunucu; `deleted`: UID SEARCH DELETED yanıtındaki uid'ler (başka istemcinin işaretledikleri).
async fn plain(deleted: &'static str) -> common::Fake {
    imap("IDLE", move |tag, cmd| {
        let c = cmd.to_ascii_uppercase();
        if c == "CAPABILITY" {
            vec!["* CAPABILITY IMAP4rev1 IDLE".into(), ok(tag, "tamam")]
        } else if c.starts_with("SELECT") {
            vec!["* 5 EXISTS".into(), "* OK [UIDVALIDITY 3] v".into(), ok(tag, "[READ-WRITE] secildi")]
        } else if c.starts_with("UID SEARCH DELETED") {
            vec![format!("* SEARCH{deleted}"), ok(tag, "SEARCH tamam")]
        } else {
            vec![ok(tag, "tamam")]
        }
    })
    .await
}

// P1: UIDPLUS yokken düz EXPUNGE başka istemcinin \Deleted işaretlediği postaları da kalıcı siler.
#[tokio::test]
async fn plain_expunge_never_destroys_other_deleted_mail() {
    let srv = plain(" 9").await;
    let mut c = ImapClient::connect(&config(srv.port, 1, Auth::Password("x".into()))).await.unwrap();
    let e = c.delete_permanently("INBOX", &[1]).await.unwrap_err();
    assert_eq!(e.kind, ErrorKind::Protocol);
    let e = c.move_messages("INBOX", &[1, 2], "Archive").await.unwrap_err();
    assert_eq!(e.kind, ErrorKind::Protocol);
    let cmds = srv.commands();
    assert!(!cmds.iter().any(|x| x.starts_with("UID STORE") || x == "EXPUNGE" || x.starts_with("UID COPY")), "kutu değiştirilmeden durmalı: {cmds:?}");

    // Yalnız kendi silmek istediklerimiz işaretliyse (önceki yarım kalmış deneme) ilerlenir.
    let srv = plain(" 2").await;
    let mut c = ImapClient::connect(&config(srv.port, 1, Auth::Password("x".into()))).await.unwrap();
    c.move_messages("INBOX", &[1, 2], "Archive").await.unwrap();
    let cmds = srv.commands();
    let tail: Vec<_> = cmds.iter().skip_while(|x| !x.starts_with("UID SEARCH")).cloned().collect();
    assert_eq!(tail, ["UID SEARCH DELETED", "UID COPY 1:2 \"Archive\"", "UID STORE 1:2 +FLAGS.SILENT (\\Deleted)", "EXPUNGE"]);
}

// P2: CONDSTORE dalında "min:*" araması min'den küçük (eski) postayı yeni diye bildirmemeli.
#[tokio::test]
async fn condstore_search_ignores_uids_below_tracked_minimum() {
    let srv = imap("IDLE CONDSTORE", |tag, cmd| {
        let c = cmd.to_ascii_uppercase();
        if c == "CAPABILITY" {
            vec!["* CAPABILITY IMAP4rev1 IDLE CONDSTORE".into(), ok(tag, "tamam")]
        } else if c.starts_with("SELECT") {
            vec!["* 1 EXISTS".into(), "* OK [UIDVALIDITY 3] v".into(), "* OK [HIGHESTMODSEQ 105] m".into(), ok(tag, "[READ-WRITE] secildi")]
        } else if c.starts_with("UID SEARCH UID 10:*") {
            // İzlenen (10) silinmiş; sunucu "*" için kalan en yüksek uid'i (4) döner.
            vec!["* SEARCH 4".into(), ok(tag, "SEARCH tamam")]
        } else if c.starts_with("UID FETCH 10:*") {
            vec!["* 1 FETCH (UID 4 MODSEQ (104) FLAGS (\\Seen))".into(), ok(tag, "FETCH tamam")]
        } else {
            vec![ok(tag, "tamam")]
        }
    })
    .await;
    let mut c = ImapClient::connect(&config(srv.port, 1, Auth::Password("x".into()))).await.unwrap();
    let local = LocalFolder { uidvalidity: Some(3), highest_modseq: Some(100), messages: vec![(10, Flags::default())] };
    let d = c.sync_folder("INBOX", &local, 500).await.unwrap();
    assert_eq!(d.removed, [10]);
    assert!(d.new_uids.is_empty(), "eski posta yeni sayıldı: {:?}", d.new_uids);
}

// P2: giriş başarılı ama klasör seçilemiyorsa bekleme katlanmalı (sonsuza dek 5 sn'de bir bağlanmasın).
#[tokio::test]
async fn watcher_backs_off_when_select_keeps_failing() {
    let srv = imap("IDLE", |tag, cmd| {
        let c = cmd.to_ascii_uppercase();
        if c == "CAPABILITY" {
            vec!["* CAPABILITY IMAP4rev1 IDLE".into(), ok(tag, "tamam")]
        } else if c.starts_with("SELECT") {
            vec![format!("{tag} NO klasor yok")]
        } else {
            vec![ok(tag, "tamam")]
        }
    })
    .await;
    let mut w = Watcher::start(config(srv.port, 1, Auth::Password("x".into())), "INBOX".into());
    let mut waits = Vec::new();
    while waits.len() < 2 {
        if let WatchEvent::Disconnected { retry_in, .. } = tokio::time::timeout(Duration::from_secs(15), w.next()).await.expect("olay gelmedi").expect("gözcü durdu") {
            waits.push(retry_in.as_secs());
        }
    }
    assert_eq!(waits, [5, 10]);
}

fn env() -> Envelope {
    Envelope { from: "ben@example.com".into(), to: vec!["ali@example.net".into()] }
}
const EHLO_8BIT: &str = "250-taklit.example.com\r\n250-AUTH PLAIN LOGIN XOAUTH2\r\n250 8BITMIME";
const EHLO_7BIT: &str = "250-taklit.example.com\r\n250 AUTH PLAIN LOGIN XOAUTH2";
const EHLO_UTF8: &str = "250-taklit.example.com\r\n250-AUTH PLAIN LOGIN XOAUTH2\r\n250-SMTPUTF8\r\n250 8BITMIME";

// P1: posta kabul edildikten sonra QUIT'te takılan sunucu gönderimi "başarısız" göstermemeli (yeniden deneme çift gönderir).
#[tokio::test]
async fn smtp_success_does_not_depend_on_quit() {
    let s = smtp_with(EHLO_8BIT, true).await;
    let mut cfg = config(1, s.port, Auth::Password("sifre".into()));
    cfg.timeouts.connect = Duration::from_millis(500);
    cfg.timeouts.command = Duration::from_millis(1000);
    let r = send(&cfg, &env(), b"Subject: a\r\n\r\ngovde\r\n").await.expect("posta kabul edildi: başarı dönmeli");
    assert_eq!(r.accepted, ["ali@example.net"]);
    assert_eq!(s.commands().iter().filter(|l| l.starts_with("DATA:")).count(), 1);
}

// P2: kodlanmamış UTF-8 başlık SMTPUTF8 ister (zarf ASCII olsa da).
#[tokio::test]
async fn smtp_raw_utf8_headers_need_smtputf8() {
    let s = smtp_with(EHLO_8BIT, false).await;
    let cfg = config(1, s.port, Auth::Password("sifre".into()));
    let raw = "Subject: Gövde\r\n\r\nx\r\n";
    let e = send(&cfg, &env(), raw.as_bytes()).await.unwrap_err();
    assert_eq!(e.kind, ErrorKind::InvalidInput);
    assert!(!s.commands().iter().any(|l| l.to_ascii_uppercase().starts_with("MAIL FROM")), "MAIL FROM'dan önce durmalı");
    // RFC 2047 ile kodlanmış başlık ASCII'dir: SMTPUTF8 gerekmez.
    send(&cfg, &env(), b"Subject: =?UTF-8?B?R8O2dmRl?=\r\n\r\nx\r\n").await.unwrap();
    assert!(!s.commands().iter().any(|l| l.contains("SMTPUTF8")));
    // Sunucu destekliyorsa UTF-8 başlık SMTPUTF8 ile gider.
    let s = smtp_with(EHLO_UTF8, false).await;
    send(&config(1, s.port, Auth::Password("sifre".into())), &env(), raw.as_bytes()).await.unwrap();
    assert!(s.commands().iter().any(|l| l.starts_with("MAIL FROM") && l.contains("SMTPUTF8")), "{:?}", s.commands());
}

// P2: 8BITMIME ilan etmeyen sunucuya sekiz bitlik gövde gönderilmez.
#[tokio::test]
async fn smtp_8bit_body_rejected_without_8bitmime() {
    let s = smtp_with(EHLO_7BIT, false).await;
    let cfg = config(1, s.port, Auth::Password("sifre".into()));
    let e = send(&cfg, &env(), "Subject: a\r\n\r\nGövde\r\n".as_bytes()).await.unwrap_err();
    assert_eq!(e.kind, ErrorKind::InvalidInput);
    assert!(!s.commands().iter().any(|l| l.to_ascii_uppercase().starts_with("MAIL FROM")));
    send(&cfg, &env(), b"Subject: a\r\n\r\nG=C3=B6vde\r\n").await.unwrap();
}
