//! IMAP klasör adları için değiştirilmiş UTF-7 (RFC 3501 5.1.3): "[Gmail]/T&APw-m Postalar" <-> "[Gmail]/Tüm Postalar".
//! Genel arayüzde yollar her zaman UTF-8'dir (Node/imapflow ile aynı); kodlama yalnız sunucuyla konuşurken yapılır.

const ALPHA: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";

fn b64_encode(data: &[u8]) -> String {
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        let chars = chunk.len() + 1; // dolgusuz
        for i in 0..chars {
            out.push(ALPHA[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut bits = 0u32;
    let mut nbits = 0;
    let mut out = Vec::new();
    for c in s.bytes() {
        let v = ALPHA.iter().position(|&a| a == c)? as u32;
        bits = (bits << 6) | v;
        nbits += 6;
        if nbits >= 8 {
            nbits -= 8;
            out.push((bits >> nbits) as u8);
        }
    }
    Some(out)
}

/// UTF-8 -> değiştirilmiş UTF-7.
pub fn encode(s: &str) -> String {
    let mut out = String::new();
    let mut pending: Vec<u16> = Vec::new();
    let flush = |pending: &mut Vec<u16>, out: &mut String| {
        if !pending.is_empty() {
            let bytes: Vec<u8> = pending.iter().flat_map(|u| u.to_be_bytes()).collect();
            out.push('&');
            out.push_str(&b64_encode(&bytes));
            out.push('-');
            pending.clear();
        }
    };
    for ch in s.chars() {
        if (' '..='~').contains(&ch) {
            flush(&mut pending, &mut out);
            if ch == '&' {
                out.push_str("&-");
            } else {
                out.push(ch);
            }
        } else {
            let mut buf = [0u16; 2];
            pending.extend_from_slice(ch.encode_utf16(&mut buf));
        }
    }
    flush(&mut pending, &mut out);
    out
}

/// Değiştirilmiş UTF-7 -> UTF-8. Bozuk dizide girdi olduğu gibi döner (sunucu UTF-8 göndermiş olabilir).
pub fn decode(s: &str) -> String {
    try_decode(s).unwrap_or_else(|| s.to_string())
}

fn try_decode(s: &str) -> Option<String> {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        let end = after.find('-')?;
        let enc = &after[..end];
        if enc.is_empty() {
            out.push('&');
        } else {
            let bytes = b64_decode(enc)?;
            let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| u16::from_be_bytes(*c)).collect();
            out.push_str(&String::from_utf16(&units).ok()?);
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        for (utf8, wire) in [
            ("[Gmail]/Tüm Postalar", "[Gmail]/T&APw-m Postalar"),
            ("[Gmail]/Çöp Kutusu", "[Gmail]/&AMcA9g-p Kutusu"),
            ("İş & Okul", "&ATABXw- &- Okul"),
            ("INBOX", "INBOX"),
            ("日本語", "&ZeVnLIqe-"),
        ] {
            assert_eq!(encode(utf8), wire, "{utf8}");
            assert_eq!(decode(wire), utf8, "{wire}");
        }
        assert_eq!(decode("bozuk&ABC"), "bozuk&ABC");
    }
}
