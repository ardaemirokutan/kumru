//! BODYSTRUCTURE ağacı ve tembel ek indirme: Node `lazyParts`, `lazyFetchKeys`, `assembleLazy` (src/imap.js) karşılığı.
//! Büyük ekler ilk eşitlemede indirilmez; posta, atlanan ekler boş gövdeli ve `X-Kumru-Part` işaretli olarak yeniden kurulur.

use std::collections::{HashMap, HashSet};

/// BODYSTRUCTURE düğümü (sunucu hesaplar). Çok parçalı düğümün `children`'ı vardır; message/rfc822 yaprak sayılır.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BodyPart {
    /// IMAP parça numarası ("1", "1.2"); kök çok parçalı düğümde boş.
    pub part: String,
    /// `tür/alt-tür`, küçük harf.
    pub mime: String,
    /// Content-Type parametreleri (boundary, charset, name ...).
    pub params: Vec<(String, String)>,
    /// Content-Transfer-Encoding (base64, quoted-printable, 7bit ...), küçük harf.
    pub encoding: Option<String>,
    /// Content-ID (sunucunun verdiği biçimde).
    pub id: Option<String>,
    /// Content-Disposition türü (attachment / inline), küçük harf.
    pub disposition: Option<String>,
    pub disposition_params: Vec<(String, String)>,
    /// Kodlanmış boyut (bayt).
    pub size: u64,
    pub children: Vec<BodyPart>,
}

impl BodyPart {
    pub fn is_multipart(&self) -> bool {
        self.mime.starts_with("multipart/") && !self.children.is_empty()
    }

    fn param(&self, k: &str) -> Option<&str> {
        self.params.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, v)| v.as_str())
    }

    /// Parça numarasıyla düğüm.
    pub fn find(&self, part: &str) -> Option<&BodyPart> {
        if self.part == part {
            return Some(self);
        }
        self.children.iter().find_map(|c| c.find(part))
    }

    /// Ek listesi (BODYSTRUCTURE'dan, gövde indirmeden): gövde metni olmayan yapraklar.
    pub fn attachment_parts(&self) -> Vec<&BodyPart> {
        let mut out = Vec::new();
        self.walk_leaves(&mut |n| {
            if !n.is_body_text() {
                out.push(n);
            }
        });
        out
    }

    fn is_body_text(&self) -> bool {
        (self.mime == "text/plain" || self.mime == "text/html") && self.disposition.as_deref() != Some("attachment")
    }

    fn walk_leaves<'a>(&'a self, f: &mut dyn FnMut(&'a BodyPart)) {
        if self.is_multipart() {
            for c in &self.children {
                c.walk_leaves(f);
            }
        } else {
            f(self);
        }
    }
}

/// Atlanacak (sonradan indirilecek) yapraklar. Kök çok parçalı değilse ya da eşik 0 ise boş (tembel indirme kapalı).
pub fn lazy_parts(bs: &BodyPart, threshold: u64) -> Vec<String> {
    let mut out = Vec::new();
    if !bs.is_multipart() || threshold == 0 {
        return out;
    }
    bs.walk_leaves(&mut |n| {
        if !n.part.is_empty() && !n.is_body_text() && n.size > threshold {
            out.push(n.part.clone());
        }
    });
    out
}

/// Atlananlar dışındaki yaprakların BODY[...] anahtarları.
pub fn lazy_fetch_keys(bs: &BodyPart, skip: &HashSet<String>) -> Vec<String> {
    let mut keys = Vec::new();
    bs.walk_leaves(&mut |n| {
        if !n.part.is_empty() && !skip.contains(&n.part) {
            keys.push(n.part.clone());
        }
    });
    keys
}

fn param_text(k: &str, v: &str) -> String {
    let plain = v.bytes().all(|b| (0x20..=0x7e).contains(&b)) && !v.contains(['"', '\\']);
    if plain {
        return format!("{k}=\"{v}\"");
    }
    // RFC 2231; Node encodeURIComponent ile aynı kaçınmasız karakter kümesi.
    let mut enc = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            enc.push(b as char);
        } else {
            enc.push_str(&format!("%{b:02X}"));
        }
    }
    format!("{k}*=UTF-8''{enc}")
}

fn clean(v: &str) -> String {
    v.split(['\r', '\n']).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ")
}

fn params_text(ps: &[(String, String)]) -> String {
    ps.iter().map(|(k, v)| format!("; {}", param_text(k, v))).collect()
}

// Parça başlıkları sunucudan (BODY[n.MIME]) istenmez, BODYSTRUCTURE'dan kurulur: bazı sunucular iç içe parçalarda yanlış
// MIME başlığı döndürüyor (GreenMail 2.1.9'da görüldü, Node notu). Göndericinin sahte X-Kumru-Part başlığı da böylece girmez.
fn mime_header(n: &BodyPart) -> String {
    let mime = if n.mime.is_empty() { "application/octet-stream" } else { &n.mime };
    let mut lines = vec![format!("Content-Type: {}{}", clean(mime), clean(&params_text(&n.params)))];
    if let Some(e) = &n.encoding {
        lines.push(format!("Content-Transfer-Encoding: {}", clean(e)));
    }
    if let Some(id) = &n.id {
        lines.push(format!("Content-ID: {}", clean(id)));
    }
    if let Some(d) = &n.disposition {
        lines.push(format!("Content-Disposition: {}{}", clean(d), clean(&params_text(&n.disposition_params))));
    }
    lines.join("\r\n") + "\r\n"
}

/// Başlık + parçalardan RFC 822 kaynağı kurar; atlanan ekler boş gövdeli, `X-Kumru-Part`/`X-Kumru-Size` işaretli kalır.
/// `parts`: parça numarası -> sunucudan gelen (kodlanmış) gövde.
pub fn assemble_lazy(headers: &[u8], bs: &BodyPart, parts: &HashMap<String, Vec<u8>>, skip: &HashSet<String>) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut h = headers.to_vec();
    while matches!(h.last(), Some(b'\r' | b'\n')) {
        h.pop();
    }
    out.extend_from_slice(&h);
    out.extend_from_slice(b"\r\n\r\n");
    body(bs, parts, skip, &mut out)?;
    Ok(out)
}

fn body(n: &BodyPart, parts: &HashMap<String, Vec<u8>>, skip: &HashSet<String>, out: &mut Vec<u8>) -> Result<(), String> {
    if !n.is_multipart() {
        let v = parts.get(&n.part).ok_or_else(|| format!("eksik parça: {}", n.part))?;
        out.extend_from_slice(v);
        return Ok(());
    }
    let b = n.param("boundary").ok_or("sınır (boundary) yok")?.to_string();
    for ch in &n.children {
        out.extend_from_slice(format!("--{b}\r\n{}", mime_header(ch)).as_bytes());
        if skip.contains(&ch.part) {
            out.extend_from_slice(format!("X-Kumru-Part: {}\r\nX-Kumru-Size: {}\r\n\r\n\r\n", ch.part, ch.size).as_bytes());
        } else {
            out.extend_from_slice(b"\r\n");
            body(ch, parts, skip, out)?;
            out.extend_from_slice(b"\r\n");
        }
    }
    out.extend_from_slice(format!("--{b}--\r\n").as_bytes());
    Ok(())
}

/// imap-proto BODYSTRUCTURE'ını kendi tipimize çevirir (üçüncü taraf tip dışarı sızmaz).
pub(crate) fn from_imap(bs: &async_imap::imap_proto::BodyStructure<'_>) -> BodyPart {
    convert(bs, String::new(), true)
}

fn kv(p: &Option<Vec<(std::borrow::Cow<'_, str>, std::borrow::Cow<'_, str>)>>) -> Vec<(String, String)> {
    p.iter().flatten().map(|(k, v)| (k.to_ascii_lowercase(), v.to_string())).collect()
}

fn convert(bs: &async_imap::imap_proto::BodyStructure<'_>, part: String, root: bool) -> BodyPart {
    use async_imap::imap_proto::{BodyStructure as B, ContentEncoding as E};
    let enc = |e: &E<'_>| {
        Some(match e {
            E::SevenBit => "7bit".to_string(),
            E::EightBit => "8bit".to_string(),
            E::Binary => "binary".to_string(),
            E::Base64 => "base64".to_string(),
            E::QuotedPrintable => "quoted-printable".to_string(),
            E::Other(o) => o.to_ascii_lowercase(),
        })
    };
    let (common, other, children) = match bs {
        B::Basic { common, other, .. } | B::Text { common, other, .. } | B::Message { common, other, .. } => (common, Some(other), None),
        B::Multipart { common, bodies, .. } => (common, None, Some(bodies)),
    };
    let mut n = BodyPart {
        mime: format!("{}/{}", common.ty.ty, common.ty.subtype).to_ascii_lowercase(),
        params: kv(&common.ty.params),
        disposition: common.disposition.as_ref().map(|d| d.ty.to_ascii_lowercase()),
        disposition_params: common.disposition.as_ref().map(|d| kv(&d.params)).unwrap_or_default(),
        ..Default::default()
    };
    if let Some(o) = other {
        n.encoding = enc(&o.transfer_encoding);
        n.id = o.id.as_ref().map(|s| s.to_string());
        n.size = u64::from(o.octets);
        // Tek parçalı postada gövde BODY[1]'dir (RFC 3501 6.4.5).
        n.part = if root { "1".into() } else { part };
    } else {
        n.part = part.clone();
        for (i, c) in children.into_iter().flatten().enumerate() {
            let p = if part.is_empty() { format!("{}", i + 1) } else { format!("{part}.{}", i + 1) };
            n.children.push(convert(c, p, false));
        }
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    fn leaf(part: &str, mime: &str, size: u64) -> BodyPart {
        BodyPart { part: part.into(), mime: mime.into(), size, ..Default::default() }
    }

    fn big() -> BodyPart {
        let mut pdf = leaf("2", "application/pdf", 90_000);
        pdf.encoding = Some("base64".into());
        pdf.disposition = Some("attachment".into());
        pdf.disposition_params = vec![("filename".into(), "yıllık rapor.pdf".into())];
        BodyPart {
            mime: "multipart/mixed".into(),
            params: vec![("boundary".into(), "SINIR".into())],
            children: vec![leaf("1", "text/plain", 20), pdf, leaf("3", "image/png", 10)],
            ..Default::default()
        }
    }

    #[test]
    fn lazy_selection_and_keys() {
        let bs = big();
        assert_eq!(lazy_parts(&bs, 1000), vec!["2".to_string()]);
        assert!(lazy_parts(&bs, 0).is_empty(), "0 = kapalı");
        assert!(lazy_parts(&leaf("1", "application/pdf", 9_000_000), 1000).is_empty(), "tek parçalı posta bölünmez");
        let skip: HashSet<String> = ["2".to_string()].into();
        assert_eq!(lazy_fetch_keys(&bs, &skip), vec!["1".to_string(), "3".to_string()]);
        assert_eq!(bs.attachment_parts().iter().map(|p| p.part.as_str()).collect::<Vec<_>>(), ["2", "3"]);
    }

    #[test]
    fn assemble_marks_skipped_and_encodes_names() {
        let bs = big();
        let skip: HashSet<String> = ["2".to_string()].into();
        let parts: HashMap<String, Vec<u8>> = [("1".to_string(), b"merhaba".to_vec()), ("3".to_string(), b"PNG".to_vec())].into();
        let out = String::from_utf8(assemble_lazy(b"Subject: x\r\nContent-Type: multipart/mixed; boundary=\"SINIR\"\r\n", &bs, &parts, &skip).unwrap()).unwrap();
        assert!(out.contains("X-Kumru-Part: 2\r\nX-Kumru-Size: 90000"));
        assert!(out.contains("filename*=UTF-8''y%C4%B1ll%C4%B1k%20rapor.pdf"), "{out}");
        assert!(out.ends_with("--SINIR--\r\n"));
        assert!(assemble_lazy(b"Subject: x", &bs, &HashMap::new(), &skip).unwrap_err().contains("eksik parça"));
    }

    #[test]
    fn nested_multipart() {
        let alt = BodyPart {
            part: "1".into(),
            mime: "multipart/alternative".into(),
            params: vec![("boundary".into(), "IC".into())],
            children: vec![leaf("1.1", "text/plain", 3), leaf("1.2", "text/html", 10)],
            ..Default::default()
        };
        let mut video = leaf("2", "video/mp4", 9_000_000);
        video.disposition = Some("attachment".into());
        video.disposition_params = vec![("filename".into(), "a\"b.mp4".into())];
        let bs = BodyPart { mime: "multipart/mixed".into(), params: vec![("boundary".into(), "DIS".into())], children: vec![alt, video], ..Default::default() };
        let skip: HashSet<String> = ["2".to_string()].into();
        assert_eq!(lazy_fetch_keys(&bs, &skip), ["1.1", "1.2"]);
        let parts: HashMap<String, Vec<u8>> = [("1.1".to_string(), b"abc".to_vec()), ("1.2".to_string(), b"<b>abc</b>".to_vec())].into();
        let out = String::from_utf8(assemble_lazy(b"Subject: x\r\nContent-Type: multipart/mixed; boundary=\"DIS\"\r\n\r\n", &bs, &parts, &skip).unwrap()).unwrap();
        let want = "--DIS\r\nContent-Type: multipart/alternative; boundary=\"IC\"\r\n\r\n--IC\r\nContent-Type: text/plain\r\n\r\nabc\r\n--IC\r\nContent-Type: text/html\r\n\r\n<b>abc</b>\r\n--IC--\r\n\r\n--DIS\r\nContent-Type: video/mp4\r\nContent-Disposition: attachment; filename*=UTF-8''a%22b.mp4\r\nX-Kumru-Part: 2";
        assert!(out.contains(want), "{out}");
    }
}
