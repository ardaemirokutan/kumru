// Dışa giden HTTP (görsel vekili, tek tık abonelik çıkışı) için SSRF koruması: özel/yerel/bağlantı-yerel hedefler reddedilir.
// Aşama 1'de yalnız adres denetimi vardır; isteği atan istemci (her yönlendirme adımında yeniden denetim + denetlenen adrese
// sabitleme) aşama 2'de rustls tabanlı HTTP istemcisiyle gelir. Node karşılığı: src/net-guard.js.
use crate::re;
use std::net::Ipv4Addr;

const V4_BLOCK: [(&str, u32); 15] = [
    ("0.0.0.0", 8), ("10.0.0.0", 8), ("100.64.0.0", 10), ("127.0.0.0", 8), ("169.254.0.0", 16), ("172.16.0.0", 12),
    ("192.0.0.0", 24), ("192.0.2.0", 24), ("192.88.99.0", 24), ("192.168.0.0", 16), ("198.18.0.0", 15), ("198.51.100.0", 24),
    ("203.0.113.0", 24), ("224.0.0.0", 4), ("240.0.0.0", 4),
];

fn v4(ip: &str) -> Option<u32> {
    // net.isIPv4 ile aynı katılık: dört ondalık parça, baştaki sıfır yok.
    if !re!(r"^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$").is_match(ip) {
        return None;
    }
    ip.parse::<Ipv4Addr>().ok().map(u32::from)
}

pub fn is_public_address(ip: &str) -> bool {
    if let Some(x) = v4(ip) {
        return !V4_BLOCK.iter().any(|(base, bits)| (x >> (32 - bits)) == (v4(base).unwrap_or(0) >> (32 - bits)));
    }
    if ip.contains(':') && ip.split('%').next().is_some_and(|a| a.parse::<std::net::Ipv6Addr>().is_ok()) {
        let s = ip.to_lowercase();
        if let Some(c) = re!(r"^(?:0*:)*:?ffff:([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)$").captures(&s).or_else(|| re!(r"^::([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)$").captures(&s)) {
            return is_public_address(&c[1]);
        }
        if re!(r"^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$").is_match(&s) || s == "::" || s == "::1" {
            return false; // onaltılık yazılmış eşlenmiş v4: reddet
        }
        // benzersiz yerel, bağlantı-yerel, çok noktaya yayın, NAT64 / belge / Teredo / 6to4
        return !re!(r"^(fc|fd|fe[89ab]|ff|64:ff9b|2001:db8|2001:0?:|2002:)").is_match(&s);
    }
    false
}

/// Yerel makine adı mı (localhost, ::1, 127.x.x.x)? Node karşılığı: isLoopbackHost (src/imap.js).
pub fn is_loopback_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']').to_lowercase();
    h == "localhost" || h == "::1" || (h.starts_with("127.") && h.parse::<std::net::Ipv4Addr>().is_ok())
}
