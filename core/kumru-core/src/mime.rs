// Giden posta kurucusu (RFC 5322 + MIME). Node'da nodemailer MailComposer'ın yaptığı iş.
// Çıktı HER ZAMAN yedi bitliktir: başlıklar RFC 2047, gövde quoted-printable, ekler base64. Böylece SMTPUTF8/8BITMIME
// ilan etmeyen sunucularda da gider (kumru-mail smtp::send sekiz bitlik içeriği o sunuculara göndermez).
use crate::store::Addr;
use crate::util::*;

/// Katlama genişliği: "Subject: " ön ekiyle birlikte satır 78 karakteri aşmasın (RFC 5322 2.1.1; kesin sınır 998).
const FOLD: usize = 66;

fn printable(s: &str) -> bool {
    s.bytes().all(|b| (0x20..0x7f).contains(&b))
}
/// RFC 2047 B kodlu sözcükler: her biri 75 karakteri aşmaz, aralarında katlanır.
fn encoded(s: &str) -> String {
    let (mut out, mut cur) = (Vec::new(), String::new());
    for ch in s.chars() {
        if cur.len() + ch.len_utf8() > 36 {
            out.push(format!("=?UTF-8?B?{}?=", b64(cur.as_bytes())));
            cur.clear();
        }
        cur.push(ch);
    }
    out.push(format!("=?UTF-8?B?{}?=", b64(cur.as_bytes())));
    out.join("\r\n ")
}

/// Yapılandırılmamış başlık değeri (konu). Kısa ASCII olduğu gibi; uzun ASCII boşluklardan katlanır (açılınca aynı metin);
/// boşlukla bölünemeyecek kadar uzun sözcük ya da ASCII dışı karakter varsa kodlu sözcükler.
pub fn encode_words(s: &str) -> String {
    let s = s.replace(['\r', '\n'], " ");
    if !printable(&s) || s.split(' ').any(|w| w.len() > FOLD) {
        return encoded(&s);
    }
    let mut lines = vec![String::new()];
    for (i, w) in s.split(' ').enumerate() {
        let cur = lines.last_mut().expect("en az bir satır");
        if i > 0 && !cur.is_empty() && cur.len() + 1 + w.len() > FOLD {
            lines.push(w.to_string()); // katlama boşluğu ("\r\n ") sözcükler arasındaki boşluğun yerini tutar
        } else {
            if i > 0 {
                cur.push(' ');
            }
            cur.push_str(w);
        }
    }
    lines.join("\r\n ")
}

fn address(a: &Addr) -> String {
    let email = a.email.replace(['\r', '\n', '<', '>', ' '], "");
    let name = a.name.replace(['\r', '\n'], " ");
    if name.trim().is_empty() {
        email
    } else if printable(&name) && name.len() <= FOLD {
        // RFC 5322 quoted-pair: tırnak ve ters eğik çizgi kaçırılır (nodemailer ile aynı biçim).
        format!("\"{}\" <{email}>", name.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        let words = encoded(&name);
        if words.contains('\n') { format!("{words}\r\n <{email}>") } else { format!("{words} <{email}>") }
    }
}
/// Adres listesi başlığı; her adres ayrı satıra katlanır.
pub fn address_list(list: &[Addr]) -> String {
    list.iter().map(address).collect::<Vec<_>>().join(",\r\n ")
}

/// Quoted-printable (RFC 2045): satırlar en çok 76 karakter, satır sonları CRLF.
pub fn quoted_printable(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + text.len() / 8);
    for line in text.replace("\r\n", "\n").split('\n') {
        let bytes = line.as_bytes();
        let mut col = 0;
        for (i, &b) in bytes.iter().enumerate() {
            let last = i + 1 == bytes.len();
            // Satır sonundaki boşluk/sekme yolda kırpılabilir: kodlanır. Satır başındaki "From " ve "." da güvenlik için.
            let plain = (b == b' ' || b == b'\t' || (33..=126).contains(&b)) && b != b'=' && !((b == b' ' || b == b'\t') && last) && !(i == 0 && (b == b'.' || b == b'F'));
            let piece = if plain { (b as char).to_string() } else { format!("={b:02X}") };
            if col + piece.len() > 75 {
                out.push_str("=\r\n");
                col = 0;
            }
            col += piece.len();
            out.push_str(&piece);
        }
        out.push_str("\r\n");
    }
    out.truncate(out.len() - 2); // son parçanın ardına eklenen satır sonu metinde yoktu
    out
}

fn b64_lines(data: &[u8]) -> String {
    b64(data).as_bytes().chunks(76).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("\r\n")
}
fn text_part(subtype: &str, text: &str) -> String {
    format!("Content-Type: text/{subtype}; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n{}\r\n", quoted_printable(text))
}
fn multipart(kind: &str, parts: &[String]) -> String {
    let b = format!("kumru-{}", hex(&random(12)));
    format!("Content-Type: multipart/{kind}; boundary=\"{b}\"\r\n\r\n{}--{b}--\r\n", parts.iter().map(|p| format!("--{b}\r\n{p}")).collect::<String>())
}

pub struct File {
    pub filename: String,
    pub mime: String,
    pub content: Vec<u8>,
}

pub struct Outgoing<'a> {
    pub from: Addr,
    pub to: &'a [Addr],
    pub cc: &'a [Addr],
    pub subject: &'a str,
    pub text: &'a str,
    pub html: Option<&'a str>,
    pub message_id: &'a str,
    pub in_reply_to: Option<&'a str>,
    pub references: &'a [String],
    pub date_ms: i64,
    pub files: Vec<File>,
}

/// Ham postayı kurar. Bcc başlığa yazılmaz (yalnız zarfta gider).
pub fn build(m: &Outgoing) -> Vec<u8> {
    let id = |s: &str| s.replace(['\r', '\n', ' '], "");
    let mut head = format!("From: {}\r\n", address_list(std::slice::from_ref(&m.from)));
    for (k, list) in [("To", m.to), ("Cc", m.cc)] {
        if !list.is_empty() {
            head.push_str(&format!("{k}: {}\r\n", address_list(list)));
        }
    }
    head.push_str(&format!("Subject: {}\r\nMessage-ID: {}\r\n", encode_words(m.subject), id(m.message_id)));
    if let Some(r) = m.in_reply_to.filter(|r| r.is_ascii() && !r.is_empty()) {
        head.push_str(&format!("In-Reply-To: {}\r\n", id(r)));
    }
    let refs: Vec<String> = m.references.iter().filter(|r| r.is_ascii() && !r.is_empty()).map(|r| id(r)).collect();
    if !refs.is_empty() {
        head.push_str(&format!("References: {}\r\n", refs.join("\r\n ")));
    }
    let date = chrono::DateTime::from_timestamp_millis(m.date_ms).map(|d| d.format("%a, %d %b %Y %H:%M:%S +0000").to_string()).unwrap_or_default();
    head.push_str(&format!("Date: {date}\r\nMIME-Version: 1.0\r\n"));
    let mut body = text_part("plain", m.text);
    if let Some(html) = m.html.filter(|h| !h.is_empty()) {
        body = multipart("alternative", &[body, text_part("html", html)]);
    }
    if !m.files.is_empty() {
        let mut parts = vec![body];
        for f in &m.files {
            // Tür ve isteğe bağlı basit parametreler (ör. "text/calendar; method=REPLY"); başka her şey octet-stream.
            let ok = crate::re!(r"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+(; ?[A-Za-z0-9_-]+=[A-Za-z0-9_.-]+)*$").is_match(&f.mime);
            let mime = if ok { f.mime.as_str() } else { "application/octet-stream" };
            // ASCII ad düz, değilse yalnız RFC 2231 biçimi (ikisi birlikte verilince bazı ayrıştırıcılar ASCII yedeği seçiyor).
            let safe = f.filename.replace(['\r', '\n'], " ");
            let name = if safe.bytes().all(|b| (0x20..0x7f).contains(&b) && b != b'"' && b != b'\\') { format!("filename=\"{safe}\"") } else { format!("filename*=UTF-8''{}", enc_uri(&safe)) };
            parts.push(format!("Content-Type: {mime}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment;\r\n {name}\r\n\r\n{}\r\n", b64_lines(&f.content)));
        }
        body = multipart("mixed", &parts);
    }
    format!("{head}{body}").into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_message_is_seven_bit_and_parses_back() {
        let long = "Çok uzun bir konu başlığı: şemsiye, ığdır, öğrenci, ünlü ".repeat(4);
        let raw = build(&Outgoing {
            from: Addr { name: "Deniz Yılmaz".into(), email: "deniz@example.com".into() },
            to: &[Addr { name: "Ali \"Veli\"".into(), email: "ali@example.net".into() }, Addr { name: String::new(), email: "x@example.org".into() }],
            cc: &[Addr { name: "Şule Öz".into(), email: "sule@example.net".into() }],
            subject: long.trim(), text: "Kumru'dan yanıt\n.nokta\nFrom ile başlayan satır   \n= işareti ve çok uzun satır: ".to_string().as_str(), html: Some("<p>gövde <b>ığ</b></p>"),
            message_id: "<a@example.com>", in_reply_to: Some("<b@example.net>"), references: &["<c@example.net>".to_string(), "<b@example.net>".to_string()],
            date_ms: 1_700_000_000_000, files: vec![File { filename: "yıllık rapor.bin".into(), mime: "application/octet-stream".into(), content: vec![0, 159, 255, 10, 13] }],
        });
        assert!(raw.is_ascii(), "çıktı yedi bitlik olmalı");
        let text = String::from_utf8(raw.clone()).unwrap();
        assert!(text.split("\r\n").all(|l| l.len() <= 78), "satırlar 78 karakteri aşmaz");
        assert!(text.contains("Kumru'dan yan=C4=B1t"));
        let p = kumru_mail::parse_message(&raw, false);
        assert_eq!(p.subject, long.trim());
        assert_eq!((p.from.name.as_str(), p.from.email.as_str()), ("Deniz Yılmaz", "deniz@example.com"));
        assert_eq!(p.to.iter().map(|a| (a.name.as_str(), a.email.as_str())).collect::<Vec<_>>(), [("Ali \"Veli\"", "ali@example.net"), ("", "x@example.org")]);
        assert_eq!(p.cc[0].name, "Şule Öz");
        assert_eq!(p.text.as_deref().map(str::trim_end), Some("Kumru'dan yanıt\r\n.nokta\r\nFrom ile başlayan satır   \r\n= işareti ve çok uzun satır:").map(|s| s.trim_end()));
        assert_eq!(p.html.as_deref().map(str::trim_end), Some("<p>gövde <b>ığ</b></p>"));
        assert_eq!((p.msgid.as_deref(), p.in_reply_to.as_deref()), (Some("<a@example.com>"), Some("<b@example.net>")));
        assert_eq!(p.refs, ["<c@example.net>", "<b@example.net>"]);
        assert_eq!(p.date_ms, Some(1_700_000_000_000));
        let a = &p.attachments[0];
        assert_eq!((a.filename.as_str(), a.content.as_deref()), ("yıllık rapor.bin", Some(&[0u8, 159, 255, 10, 13][..])));
    }

    #[test]
    fn mime_parameters_kept_only_when_simple() {
        let one = |mime: &str| {
            let raw = build(&Outgoing {
                from: Addr { name: String::new(), email: "a@example.com".into() }, to: &[Addr { name: String::new(), email: "b@example.net".into() }], cc: &[],
                subject: "s", text: "t", html: None, message_id: "<m@example.com>", in_reply_to: None, references: &[], date_ms: 1_700_000_000_000,
                files: vec![File { filename: "invite.ics".into(), mime: mime.into(), content: b"BEGIN:VCALENDAR".to_vec() }],
            });
            String::from_utf8(raw).unwrap()
        };
        // RSVP: method parametresi takvimin METHOD'uyla aynı olmalı (RFC 5545 §3.7.2).
        assert!(one("text/calendar; method=REPLY").contains("\r\nContent-Type: text/calendar; method=REPLY\r\n"));
        for bad in ["text/calendar; method=REPLY\r\nX-Evil: 1", "text/calendar; a=\"b\"", "text calendar", "text/calendar;method"] {
            assert!(one(bad).contains("\r\nContent-Type: application/octet-stream\r\n"), "{bad}");
        }
    }

    #[test]
    fn quoted_printable_soft_breaks() {
        let q = quoted_printable(&"ş".repeat(100));
        assert!(q.split("\r\n").all(|l| l.len() <= 76));
        assert_eq!(quoted_printable("a=b"), "a=3Db");
        assert_eq!(quoted_printable("son boşluk "), "son bo=C5=9Fluk=20");
    }

    fn sample(subject: &str, from_name: &str) -> Vec<u8> {
        build(&Outgoing {
            from: Addr { name: from_name.into(), email: "a@example.com".into() }, to: &[Addr { name: String::new(), email: "b@example.net".into() }], cc: &[],
            subject, text: "x", html: None, message_id: "<m@example.com>", in_reply_to: None, references: &[], date_ms: 1_700_000_000_000, files: vec![],
        })
    }

    // RFC 5322 2.1.1: satır en çok 998 bayt. Uzun ASCII konu (boşluklu ya da boşluksuz) katlanmalı ve aynen geri okunmalı.
    #[test]
    fn long_ascii_subject_is_folded_and_round_trips() {
        for subject in ["A".repeat(1100), "kelime ".repeat(200).trim().to_string(), format!("{} {}", "x".repeat(120), "son")] {
            let raw = sample(&subject, "Ali");
            let text = String::from_utf8(raw.clone()).unwrap();
            assert!(text.split("\r\n").all(|l| l.len() <= 78), "uzun satır: {:?}", text.split("\r\n").map(str::len).max());
            assert_eq!(kumru_mail::parse_message(&raw, false).subject, subject);
        }
        assert!(String::from_utf8(sample("Merhaba dunya", "Ali")).unwrap().contains("Subject: Merhaba dunya\r\n"), "kısa ASCII olduğu gibi");
    }

    // Görünen addaki tırnak ve ters eğik çizgi silinmemeli: RFC 5322 quoted-pair ile kaçırılır (nodemailer da böyle üretir).
    #[test]
    fn display_name_quotes_and_backslash_round_trip() {
        let long = "Uzun Ad ".repeat(20).trim().to_string();
        for name in [r#"Ali "Kral" Veli\x"#, long.as_str()] {
            let raw = sample("k", name);
            let text = String::from_utf8(raw.clone()).unwrap();
            assert!(text.split("\r\n").all(|l| l.len() <= 78));
            assert_eq!(kumru_mail::parse_message(&raw, false).from.name, name);
        }
        assert!(String::from_utf8(sample("k", r#"Ali "Kral" Veli\x"#)).unwrap().contains(r#"From: "Ali \"Kral\" Veli\\x" <a@example.com>"#));
    }
}
