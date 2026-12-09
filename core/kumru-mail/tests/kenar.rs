//! MIME ayrıştırma kenar durumları: bozuk/aşırı büyük girdi çökertmez, eski karakter kümeleri doğru çözülür,
//! sıfır baytlık ek ve yalnız-HTML posta doğru yorumlanır. Fixture yok: postalar bayt dizisi olarak kurulur (uydurma adresler).

use std::time::{Duration, Instant};

use kumru_mail::parse_message;

fn mail(headers: &str, body: &[u8]) -> Vec<u8> {
    let mut v = format!("From: Ali <ali@example.net>\r\nTo: ben@example.com\r\nMessage-ID: <k@example.net>\r\nMIME-Version: 1.0\r\n{headers}\r\n").into_bytes();
    v.extend_from_slice(body);
    v
}

// --- 8 bit karakter kümeleri ---------------------------------------------------------------------------------

/// windows-1254 / iso-8859-9: ş=FE ğ=F0 ı=FD İ=DD Ş=DE Ğ=D0 ü=FC ö=F6 ç=E7
const TR_BYTES: &[u8] = &[0xFE, 0xF0, 0xFD, 0xDD, 0xDE, 0xD0, 0xFC, 0xF6, 0xE7];
const TR_TEXT: &str = "şğıİŞĞüöç";

#[test]
fn eight_bit_bodies_in_windows_1254_and_iso_8859_9() {
    for cs in ["windows-1254", "iso-8859-9", "ISO-8859-9", "latin5", "cp1254"] {
        let m = parse_message(&mail(&format!("Content-Type: text/plain; charset={cs}\r\nContent-Transfer-Encoding: 8bit\r\n"), TR_BYTES), false);
        assert_eq!(m.text.as_deref().map(str::trim_end), Some(TR_TEXT), "charset={cs}");
    }
}

#[test]
fn quoted_printable_and_base64_in_legacy_charsets() {
    let qp = "=FE=F0=FD=DD=DE=D0=FC=F6=E7";
    let m = parse_message(&mail("Content-Type: text/plain; charset=windows-1254\r\nContent-Transfer-Encoding: quoted-printable\r\n", qp.as_bytes()), false);
    assert_eq!(m.text.as_deref().map(str::trim_end), Some(TR_TEXT), "quoted-printable");
    let b64 = {
        const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::new();
        for c in TR_BYTES.chunks(3) {
            let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
            for i in 0..4 { s.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }); }
        }
        s
    };
    let m = parse_message(&mail("Content-Type: text/html; charset=iso-8859-9\r\nContent-Transfer-Encoding: base64\r\n", b64.as_bytes()), false);
    assert_eq!(m.html.as_deref().map(str::trim_end), Some(TR_TEXT), "base64 html");
}

#[test]
fn legacy_charset_in_headers_and_filenames() {
    let m = parse_message(&mail("Subject: =?iso-8859-9?B?/v39?=\r\nContent-Type: text/plain\r\n", b"x"), false);
    assert_eq!(m.subject, "şıı", "iso-8859-9 B encoded-word");
    let raw = mail("Content-Type: multipart/mixed; boundary=\"B\"\r\n", b"--B\r\nContent-Type: text/plain\r\n\r\ngovde\r\n--B\r\nContent-Type: application/pdf; name=\"=?windows-1254?Q?=FE=FDk.pdf?=\"\r\nContent-Disposition: attachment; filename=\"=?windows-1254?Q?=FE=FDk.pdf?=\"\r\nContent-Transfer-Encoding: base64\r\n\r\nSGVsbG8=\r\n--B--\r\n");
    let m = parse_message(&raw, false);
    assert_eq!(m.attachments.len(), 1);
    assert_eq!(m.attachments[0].filename, "şık.pdf");
}

#[test]
fn unknown_charset_does_not_panic_or_lose_the_mail() {
    let m = parse_message(&mail("Subject: Konu\r\nContent-Type: text/plain; charset=x-yok-boyle-bir-kume\r\n", b"duz ascii metin"), false);
    assert!(m.text.as_deref().unwrap_or("").contains("duz ascii metin"), "{:?}", m.text);
    assert_eq!(m.subject, "Konu");
}

// --- ek ve gövde türleri -------------------------------------------------------------------------------------

#[test]
fn zero_byte_attachment_is_listed_with_empty_content() {
    let raw = mail("Content-Type: multipart/mixed; boundary=\"B\"\r\n", b"--B\r\nContent-Type: text/plain\r\n\r\ngovde\r\n--B\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"bos.bin\"\r\nContent-Transfer-Encoding: base64\r\n\r\n\r\n--B--\r\n");
    let m = parse_message(&raw, false);
    assert!(m.has_attachments, "boş ek de ek sayılır");
    let a = m.attachments.iter().find(|a| a.filename == "bos.bin").expect("sıfır baytlık ek listede");
    assert_eq!(a.size, 0);
    assert_eq!(a.content.as_deref().map(<[u8]>::len), Some(0));
    assert_eq!(m.text.as_deref().map(str::trim_end), Some("govde"));
}

#[test]
fn zero_byte_attachment_without_any_body_line() {
    // Başlıklardan hemen sonra sınır: gövde satırı bile yok.
    let raw = mail("Content-Type: multipart/mixed; boundary=\"B\"\r\n", b"--B\r\nContent-Type: text/plain\r\n\r\nx\r\n--B\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename=\"a.zip\"\r\n\r\n--B--\r\n");
    let m = parse_message(&raw, false);
    assert!(m.attachments.iter().any(|a| a.filename == "a.zip" && a.size == 0), "{:?}", m.attachments);
}

#[test]
fn html_only_mail_has_html_and_no_fake_text() {
    let m = parse_message(&mail("Content-Type: text/html; charset=utf-8\r\n", "<html><body><p>Merhaba <b>dünya</b></p></body></html>".as_bytes()), false);
    assert!(m.html.as_deref().unwrap().contains("<b>dünya</b>"));
    // Düz metin yoksa ya boş ya da HTML'den türetilmiş olmalı; asla ham etiket taşımamalı.
    if let Some(t) = m.text.as_deref() { assert!(!t.contains("<p>"), "metin ham HTML taşımamalı: {t}"); }
    assert!(!m.has_attachments);
}

#[test]
fn html_only_inside_multipart_related_with_inline_image() {
    let raw = mail("Content-Type: multipart/related; boundary=\"R\"\r\n", b"--R\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<img src=\"cid:logo\">\r\n--R\r\nContent-Type: image/png\r\nContent-ID: <logo>\r\nContent-Disposition: inline\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--R--\r\n");
    let m = parse_message(&raw, false);
    assert!(m.html.as_deref().unwrap().contains("cid:logo"));
    let a = m.attachments.iter().find(|a| a.cid.as_deref() == Some("logo")).expect("satır içi görsel");
    assert!(a.inline);
    assert!(!m.has_attachments, "yalnız satır içi görsel 'ekli' sayılmaz");
}

// --- bozuk ve aşırı büyük girdi ------------------------------------------------------------------------------

fn bounded(name: &str, raw: &[u8], max: Duration) -> kumru_mail::ParsedMessage {
    let t = Instant::now();
    let m = parse_message(raw, false);
    assert!(t.elapsed() < max, "{name}: ayrıştırma {:?} sürdü (sınır {max:?})", t.elapsed());
    m
}

#[test]
fn very_long_subject_and_header_values_parse() {
    let subj = "Çok uzun konu ".repeat(2_000); // ~28 KB
    let m = bounded("uzun konu", &mail(&format!("Subject: {}\r\nContent-Type: text/plain\r\n", subj.trim_end()), b"x"), Duration::from_secs(2));
    assert!(m.subject.starts_with("Çok uzun konu"), "{}", &m.subject.chars().take(40).collect::<String>());
    assert!(m.subject.chars().count() > 1000);
}

#[test]
fn thousands_of_recipients_and_references() {
    let to: Vec<String> = (0..5_000).map(|i| format!("kisi{i}@example.net")).collect();
    let refs: Vec<String> = (0..3_000).map(|i| format!("<r{i}@example.net>")).collect();
    let raw = format!("From: a@example.net\r\nTo: {}\r\nReferences: {}\r\nSubject: toplu\r\nContent-Type: text/plain\r\n\r\nx", to.join(",\r\n "), refs.join("\r\n "));
    let m = bounded("alıcı/refs", raw.as_bytes(), Duration::from_secs(3));
    assert_eq!(m.to.len(), 5_000);
    assert_eq!(m.refs.len(), 3_000);
}

#[test]
fn deeply_nested_multipart_does_not_overflow_the_stack() {
    let depth = 400;
    let mut s = String::from("From: a@example.net\r\nSubject: derin\r\nMIME-Version: 1.0\r\n");
    for i in 0..depth { s.push_str(&format!("Content-Type: multipart/mixed; boundary=\"b{i}\"\r\n\r\n--b{i}\r\n")); }
    s.push_str("Content-Type: text/plain\r\n\r\nen derin metin\r\n");
    for i in (0..depth).rev() { s.push_str(&format!("--b{i}--\r\n")); }
    // Ayrı iş parçacığı küçük yığınla: yığın taşması süreci düşürürdü, burada başarısız test olur.
    let h = std::thread::Builder::new().stack_size(512 * 1024).spawn(move || parse_message(s.as_bytes(), false)).unwrap();
    let m = h.join().expect("derin iç içe MIME yığını taşırmamalı");
    assert_eq!(m.subject, "derin");
}

#[test]
fn single_huge_line_without_newline_is_fast() {
    let body = vec![b'a'; 8 * 1024 * 1024];
    let m = bounded("8 MB tek satır", &mail("Content-Type: text/plain\r\n", &body), Duration::from_secs(5));
    assert!(m.text.as_deref().map_or(0, str::len) > 1_000_000);
}

#[test]
fn many_parts_and_unterminated_boundary() {
    let mut body = Vec::new();
    for i in 0..3_000 { body.extend_from_slice(format!("--B\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename=\"f{i}.txt\"\r\n\r\nx{i}\r\n").as_bytes()); }
    let m = bounded("3000 parça, kapanmayan sınır", &mail("Content-Type: multipart/mixed; boundary=\"B\"\r\n", &body), Duration::from_secs(5));
    assert!(m.attachments.len() >= 2_900, "{}", m.attachments.len());
}

#[test]
fn garbage_input_never_panics() {
    let mut seed = 0x2545F4914F6CDD1Du64;
    let mut next = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; seed };
    for round in 0..300 {
        let n = (next() % 4096) as usize;
        let mut v: Vec<u8> = (0..n).map(|_| next() as u8).collect();
        if round % 3 == 0 { v.splice(0..0, b"Content-Type: multipart/mixed; boundary=\"X\"\r\nSubject: =?utf-8?Q?=\r\n\r\n--X\r\n".iter().copied()); }
        let _ = parse_message(&v, round % 2 == 0);
    }
    // Hedefli bozuklar
    for raw in [&b"Subject: =?utf-8?B?!!!?=\r\n\r\n"[..], b"From: <\r\n\r\n", b"Content-Type: multipart/mixed\r\n\r\n--\r\n", b"\x00\x00\x00", b"Date: 99/99/99\r\nFrom: \"\r\n\r\nx", b"Content-Transfer-Encoding: base64\r\n\r\n====", b"Content-Type: text/plain; charset=\r\n\r\nx"] {
        let _ = parse_message(raw, false);
    }
}

#[test]
fn truncated_base64_attachment_keeps_what_decoded() {
    let raw = mail("Content-Type: multipart/mixed; boundary=\"B\"\r\n", b"--B\r\nContent-Type: text/plain\r\n\r\ngovde\r\n--B\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"k.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nSGVsbG8gZG\r\n--B--\r\n");
    let m = parse_message(&raw, false);
    assert_eq!(m.text.as_deref().map(str::trim_end), Some("govde"));
    assert!(m.attachments.iter().any(|a| a.filename == "k.pdf"), "yarım base64 ek yine de listelenir");
}
