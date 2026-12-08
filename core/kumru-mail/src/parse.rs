//! MIME ayrıştırma (mail-parser). Node `ingest()` (src/store.js) içinde mailparser'dan okunan alanların karşılığı.
//! Sınıflandırma, HTML->metin, özet (snippet), konuşma eşleme ve veritabanı yazımı çekirdeğin işidir.

use mail_parser::{AddressList, MessageParser, MessagePart};

/// Bir adres; e-posta küçük harfe çevrilir (Node `addrs`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Addr {
    pub name: String,
    pub email: String,
}

/// Bir ek ya da satır içi görsel (Node `attachments` tablosu satırı).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attachment {
    /// Dosya adı; yoksa Content-ID, o da yoksa "ek" (Node ile aynı).
    pub filename: String,
    /// `tür/alt-tür`, küçük harf.
    pub mime: String,
    /// Çözülmüş bayt sayısı. Tembel ekte BODYSTRUCTURE boyutundan tahmin (base64 ise x0.73).
    pub size: u64,
    /// Content-ID, açılı ayraçsız.
    pub cid: Option<String>,
    /// HTML gövdede `cid:` ile kullanılan satır içi görsel mi.
    pub inline: bool,
    /// İçerik; tembel (henüz indirilmemiş) ekte `None`.
    pub content: Option<Vec<u8>>,
    /// Tembel ekin IMAP parça numarası (BODY[2]); sonradan `ImapClient::fetch_part` ile indirilir.
    pub part: Option<String>,
}

/// Ayrıştırılmış posta: Node'un `messages` satırına yazdığı ayrıştırma alanları.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedMessage {
    /// Message-ID, açılı ayraçlarla (`<a@example.net>`), Node veritabanıyla aynı biçim.
    pub msgid: Option<String>,
    /// In-Reply-To'daki ilk kimlik, ayraçlarla.
    pub in_reply_to: Option<String>,
    /// References + In-Reply-To, tekrarsız, sırayla (Node `refs` / `msg_refs` tablosu).
    pub refs: Vec<String>,
    /// RFC 2047 çözülmüş konu; yoksa boş.
    pub subject: String,
    /// İlk gönderen; yoksa boş ad/adres.
    pub from: Addr,
    pub to: Vec<Addr>,
    pub cc: Vec<Addr>,
    pub reply_to: Vec<Addr>,
    /// Date başlığı (Unix ms). Yoksa ya da bozuksa `None`: çağıran "şimdi"yi kullanır (Node ile aynı).
    pub date_ms: Option<i64>,
    /// text/plain gövde(ler). HTML'den metin çıkarma çekirdekte (gizli metin süzgeci orada).
    pub text: Option<String>,
    /// text/html gövde(ler); ham (temizlenmemiş).
    pub html: Option<String>,
    pub attachments: Vec<Attachment>,
    /// Satır içi olmayan en az bir ek var mı (Node `has_attachments`).
    pub has_attachments: bool,
    /// List-Unsubscribe başlığının ham değeri (ilk satır).
    pub list_unsubscribe: Option<String>,
    /// List-Unsubscribe-Post: One-Click (RFC 8058) var mı.
    pub list_unsubscribe_post: bool,
    /// EN ÜSTTEKİ Authentication-Results (alıcı sunucunun eklediği); alttakiler gönderenin olabilir, okunmaz.
    pub auth_results: Option<String>,
    /// Başlıklar: küçük harf ad + katlanmamış ham değer; yinelenen başlıkta yalnız ilki (Node `rawHeaders`).
    pub headers: Vec<(String, String)>,
}

impl ParsedMessage {
    /// Başlık değeri (ilk geçiş), ad büyük/küçük harf duyarsız.
    pub fn header(&self, name: &str) -> Option<&str> {
        let n = name.to_ascii_lowercase();
        self.headers.iter().find(|(k, _)| *k == n).map(|(_, v)| v.as_str())
    }
}

fn bracket(id: &str) -> String {
    let id = id.trim();
    if id.starts_with('<') { id.to_string() } else { format!("<{id}>") }
}

fn addrs(list: Option<AddressList<'_>>) -> Vec<Addr> {
    let Some(list) = list else { return Vec::new() };
    list.mailboxes()
        .filter_map(|m| {
            let email = m.address()?.trim().to_lowercase();
            (!email.is_empty()).then(|| Addr { name: m.name().unwrap_or("").to_string(), email })
        })
        .collect()
}

fn unfold(raw: &[u8]) -> String {
    let s = String::from_utf8_lossy(raw);
    s.split(['\r', '\n']).map(str::trim).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ")
}

fn header_text(part: &MessagePart<'_>, name: &str) -> Option<String> {
    part.headers().iter().find(|h| h.raw_name().eq_ignore_ascii_case(name)).map(|h| unfold(h.raw_value()).trim().to_string())
}

/// Gövde parçası mı (ek değil): text/plain (ya da türsüz) veya text/html, `attachment` olarak işaretlenmemiş.
fn body_kind(p: &MessagePart<'_>) -> Option<bool> {
    let attachment = p.content_disposition().is_some_and(|d| d.ctype().eq_ignore_ascii_case("attachment"));
    if attachment {
        return None;
    }
    if p.is_content_type("text", "html") {
        Some(true)
    } else if p.content_type().is_none() || p.is_content_type("text", "plain") {
        Some(false)
    } else {
        None
    }
}

fn mime_of(p: &MessagePart<'_>) -> String {
    match p.content_type() {
        Some(ct) => match ct.subtype() {
            Some(sub) => format!("{}/{}", ct.ctype(), sub).to_ascii_lowercase(),
            None => ct.ctype().to_ascii_lowercase(),
        },
        None => "text/plain".into(),
    }
}

/// Yaprak parçaları belge sırasıyla toplar; iç içe iletiler (message/rfc822) bütün olarak tek ektir (Node mailparser gibi).
fn leaves<'m>(p: MessagePart<'m>, out: &mut Vec<MessagePart<'m>>) {
    if p.is_multipart() {
        for c in p.children() {
            leaves(c, out);
        }
    } else {
        out.push(p);
    }
}

/// Ham postayı ayrıştırır. `lazy`: posta `structure::assemble_lazy` ile kurulduysa (büyük ekler boş, X-Kumru-Part işaretli).
/// Hiç ayrıştırılamayan girdi (boş) boş yapı döner; bozuk başlıklar elden geldiğince okunur, hata fırlatılmaz.
pub fn parse_message(raw: &[u8], lazy: bool) -> ParsedMessage {
    let Some(msg) = MessageParser::default().parse(raw) else { return ParsedMessage::default() };
    let mut out = ParsedMessage {
        msgid: msg.message_id().filter(|s| !s.trim().is_empty()).map(bracket),
        subject: msg.subject().unwrap_or("").to_string(),
        from: addrs(msg.from()).into_iter().next().unwrap_or_default(),
        to: addrs(msg.to()),
        cc: addrs(msg.cc()),
        reply_to: addrs(msg.reply_to()),
        date_ms: msg.date().map(|d| d.to_timestamp() * 1000),
        ..Default::default()
    };
    out.in_reply_to = msg.in_reply_to().and_then(|l| l.first().map(bracket));
    let mut refs: Vec<String> = Vec::new();
    for r in msg.references().iter().flat_map(|l| l.iter()).chain(out.in_reply_to.as_deref()) {
        let r = bracket(r);
        if !refs.contains(&r) {
            refs.push(r);
        }
    }
    out.refs = refs;

    let root = msg.root_part();
    for h in root.headers().iter() {
        let key = h.raw_name().to_ascii_lowercase();
        if !out.headers.iter().any(|(k, _)| *k == key) {
            out.headers.push((key, unfold(h.raw_value())));
        }
    }
    out.list_unsubscribe = out.header("list-unsubscribe").map(str::to_string);
    out.list_unsubscribe_post = out.header("list-unsubscribe-post").is_some_and(|v| v.to_ascii_lowercase().contains("one-click"));
    out.auth_results = out.header("authentication-results").map(str::to_string);

    let mut parts = Vec::new();
    leaves(root, &mut parts);
    let (mut texts, mut htmls) = (Vec::new(), Vec::new());
    let mut files = Vec::new();
    for p in parts {
        match body_kind(&p) {
            Some(true) => htmls.push(p.text().map(|t| t.into_owned()).unwrap_or_default()),
            Some(false) => texts.push(p.text().map(|t| t.into_owned()).unwrap_or_default()),
            None => files.push(p),
        }
    }
    out.text = (!texts.is_empty()).then(|| texts.join("\n"));
    out.html = (!htmls.is_empty()).then(|| htmls.join("\n"));

    for p in files {
        let cid = p.content_id().map(|c| c.trim().trim_start_matches('<').trim_end_matches('>').to_string()).filter(|c| !c.is_empty());
        let part = if lazy { header_text(&p, "x-kumru-part").filter(|v| !v.is_empty()) } else { None };
        let (size, content) = match &part {
            Some(_) => {
                let enc: u64 = header_text(&p, "x-kumru-size").and_then(|v| v.parse().ok()).unwrap_or(0);
                let b64 = p.content_transfer_encoding().is_some_and(|e| e.trim().eq_ignore_ascii_case("base64"));
                (if b64 { (enc as f64 * 0.73).round() as u64 } else { enc }, None)
            }
            None => {
                let data = p.decoded().into_owned();
                (data.len() as u64, Some(data))
            }
        };
        let disposition_inline = p.content_disposition().is_some_and(|d| d.ctype().eq_ignore_ascii_case("inline"));
        let inline = disposition_inline
            && cid.as_ref().is_some_and(|c| out.html.as_ref().is_some_and(|h| h.contains(&format!("cid:{c}"))));
        out.attachments.push(Attachment {
            filename: p.attachment_name().map(str::to_string).or_else(|| cid.clone()).unwrap_or_else(|| "ek".into()),
            mime: mime_of(&p),
            size,
            cid,
            inline,
            content,
            part,
        });
    }
    out.has_attachments = out.attachments.iter().any(|a| !a.inline);
    out
}
