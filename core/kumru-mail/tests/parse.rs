//! MIME ayrıştırma: Node `ingest()`'in mailparser'dan okuduğu alanlar. Fixture'lar uydurma (example.* adresleri).

use std::collections::{HashMap, HashSet};

use kumru_mail::{assemble_lazy, parse_message, Addr, BodyPart};

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

fn addr(name: &str, email: &str) -> Addr {
    Addr { name: name.into(), email: email.into() }
}

#[test]
fn alternative_turkish_headers_and_threading() {
    let m = parse_message(&fixture("alternative_tr.eml"), false);
    assert_eq!(m.subject, "Toplantı özeti: Çarşamba ğüşıöç", "RFC 2047 B");
    assert_eq!(m.from, addr("Çağlar Yılmaz", "caglar@example.com"), "RFC 2047 Q ad, adres küçük harf");
    assert_eq!(
        m.to,
        vec![addr("", "ali@example.net"), addr("Veli K.", "veli@example.net"), addr("", "ben@example.com")],
        "grup üyeleri düzleştirilir"
    );
    assert_eq!(m.cc, vec![addr("Özge", "ozge@example.org")]);
    assert_eq!(m.reply_to, vec![addr("", "liste@example.org")]);
    assert_eq!(m.msgid.as_deref(), Some("<kok-2@example.com>"), "Node biçimi: açılı ayraçlı");
    assert_eq!(m.in_reply_to.as_deref(), Some("<kok-1@example.com>"));
    assert_eq!(m.refs, ["<kok-0@example.com>", "<kok-1@example.com>"], "References + In-Reply-To, tekrarsız");
    assert_eq!(m.date_ms, Some(1_796_627_700_000), "2026-12-07T07:15:00Z");
    assert_eq!(m.text.as_deref(), Some("Merhaba, yarın saat 10'da görüşelim mü?"));
    assert!(m.html.as_deref().unwrap().contains("<b>görüşelim</b>"));
    assert!(m.attachments.is_empty() && !m.has_attachments);
}

#[test]
fn attachments_inline_images_nested_messages() {
    let m = parse_message(&fixture("attachments.eml"), false);
    assert_eq!(m.subject, "Ekli fatura ve görsel");
    assert!(m.text.is_none(), "text/plain yok: HTML'den metin çekirdekte çıkarılır");
    let by = |f: &str| m.attachments.iter().find(|a| a.filename == f).unwrap_or_else(|| panic!("{f} yok: {:?}", m.attachments.iter().map(|a| &a.filename).collect::<Vec<_>>()));
    let logo = by("logo.png");
    assert_eq!((logo.mime.as_str(), logo.cid.as_deref(), logo.inline), ("image/png", Some("logo@magaza.example.com"), true));
    assert!(logo.content.as_ref().unwrap().starts_with(b"\x89PNG"));
    let pdf = by("yıllık rapor.pdf");
    assert_eq!((pdf.mime.as_str(), pdf.inline, pdf.part.as_deref()), ("application/pdf", false, None));
    assert_eq!(pdf.size, (b"%PDF-1.4 sahte rapor ".len() * 20) as u64, "çözülmüş boyut");
    assert_eq!(by("davet.ics").mime, "text/calendar", "text/calendar gövde değil, ektir (Node .ics özeti)");
    let nested = m.attachments.iter().find(|a| a.mime == "message/rfc822").expect("iç içe ileti tek ek");
    assert!(String::from_utf8_lossy(nested.content.as_ref().unwrap()).contains("Message-ID: <ic@example.net>"));
    assert_eq!(m.attachments.len(), 4);
    assert!(m.has_attachments);
}

#[test]
fn broken_headers_do_not_fail() {
    let m = parse_message(&fixture("broken.eml"), false);
    assert_eq!(m.msgid, None);
    assert_eq!(m.date_ms, None, "bozuk tarih: çağıran şimdiyi kullanır");
    assert_eq!(m.from, addr("", "ali@example.net"));
    assert_eq!(m.to, vec![addr("", "ben@example.com")]);
    assert!(m.subject.contains("düzgün"), "{}", m.subject);
    assert!(m.text.as_deref().unwrap_or("").contains("Kapanmayan çok parçalı gövde"), "{:?}", m.text);
    assert!(parse_message(b"", false).subject.is_empty());
}

#[test]
fn list_unsubscribe_and_top_authentication_results() {
    let m = parse_message(&fixture("newsletter.eml"), false);
    assert_eq!(m.list_unsubscribe.as_deref(), Some("<https://banka.example.com/u?id=1>, <mailto:cik@banka.example.com?subject=unsubscribe>"));
    assert!(m.list_unsubscribe_post);
    let ar = m.auth_results.as_deref().unwrap();
    assert!(ar.contains("dmarc=fail"), "yalnız EN ÜSTTEKİ başlık (alıcı sunucunun): {ar}");
    assert_eq!(m.header("Precedence"), Some("bulk"));
    assert_eq!(m.headers.iter().filter(|(k, _)| k == "authentication-results").count(), 1);
}

#[test]
fn legacy_turkish_charsets() {
    let m = parse_message(&fixture("iso8859_9.eml"), false);
    assert_eq!(m.subject, "Ödeme hatırlatma", "windows-1254 encoded-word");
    assert_eq!(m.text.as_deref().map(str::trim_end), Some("Şubat ayı ödemesi: ğüşıöç İĞÜŞÖÇ"), "ISO-8859-9 gövde");
}

#[test]
fn lazy_assembled_message_keeps_part_numbers() {
    // Sunucudan gelmiş gibi: BODYSTRUCTURE + yalnız küçük parçalar. Büyük ek (2) atlanır.
    let bs = BodyPart {
        mime: "multipart/mixed".into(),
        params: vec![("boundary".into(), "S".into())],
        children: vec![
            BodyPart { part: "1".into(), mime: "text/plain".into(), params: vec![("charset".into(), "utf-8".into())], size: 6, ..Default::default() },
            BodyPart {
                part: "2".into(),
                mime: "application/octet-stream".into(),
                encoding: Some("base64".into()),
                disposition: Some("attachment".into()),
                disposition_params: vec![("filename".into(), "büyük.bin".into())],
                size: 40_000,
                ..Default::default()
            },
            BodyPart { part: "3".into(), mime: "text/plain".into(), disposition: Some("attachment".into()), disposition_params: vec![("filename".into(), "kısa.txt".into())], size: 4, ..Default::default() },
        ],
        ..Default::default()
    };
    let skip: HashSet<String> = ["2".to_string()].into();
    let parts: HashMap<String, Vec<u8>> = [("1".to_string(), "gövde".as_bytes().to_vec()), ("3".to_string(), b"kisa".to_vec())].into();
    let raw = assemble_lazy(b"From: a@example.net\r\nSubject: Buyuk\r\nContent-Type: multipart/mixed; boundary=\"S\"\r\n", &bs, &parts, &skip).unwrap();
    let m = parse_message(&raw, true);
    assert_eq!(m.text.as_deref(), Some("gövde"));
    let big = m.attachments.iter().find(|a| a.filename == "büyük.bin").unwrap();
    assert_eq!((big.part.as_deref(), big.content.is_none(), big.size), (Some("2"), true, 29_200), "base64 x0.73");
    let small = m.attachments.iter().find(|a| a.filename == "kısa.txt").unwrap();
    assert_eq!((small.part.as_deref(), small.content.as_deref()), (None, Some(&b"kisa"[..])));
    // Gönderenin postaya koyduğu sahte işaret tembel olmayan ayrıştırmada okunmaz.
    let forged = parse_message(b"Content-Type: multipart/mixed; boundary=X\r\n\r\n--X\r\nContent-Type: application/pdf\r\nX-Kumru-Part: 9\r\n\r\nabc\r\n--X--\r\n", false);
    assert_eq!(forged.attachments[0].part, None);
}
