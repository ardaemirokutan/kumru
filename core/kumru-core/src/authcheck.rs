// Sahtecilik uyarısı (AI'sız; Node karşılığı src/authcheck.js): saklanan Authentication-Results + görünen ad / adres çelişkisi.
// Kurallar bilerek dardır: yalnız kesin "fail" sonuçları ve adın açıkça başka bir kimlik iddia ettiği durumlar.
use crate::re;
use crate::util::{tr_lower, J};
use serde_json::json;
use unicode_normalization::UnicodeNormalization;

// Görünen adın BAŞINDA geçerse o markanın alan adlarından biri beklenir.
const BRANDS: &[(&str, &[&str])] = &[
    ("paypal", &["paypal"]), ("apple", &["apple", "icloud"]), ("google", &["google", "youtube", "gmail"]), ("microsoft", &["microsoft", "outlook", "live", "office"]),
    ("amazon", &["amazon"]), ("netflix", &["netflix"]), ("instagram", &["instagram", "facebookmail", "meta"]), ("facebook", &["facebook", "facebookmail", "meta"]), ("whatsapp", &["whatsapp", "meta"]),
    ("spotify", &["spotify"]), ("binance", &["binance"]), ("garanti", &["garanti", "garantibbva"]), ("akbank", &["akbank"]), ("iş bankası", &["isbank"]), ("isbank", &["isbank"]), ("ziraat", &["ziraat"]),
    ("yapı kredi", &["yapikredi"]), ("halkbank", &["halkbank"]), ("vakıfbank", &["vakifbank"]), ("e-devlet", &["turkiye.gov.tr"]), ("ptt", &["ptt"]), ("turkcell", &["turkcell"]), ("vodafone", &["vodafone"]),
    ("trendyol", &["trendyol"]), ("hepsiburada", &["hepsiburada"]), ("getir", &["getir"]), ("yemeksepeti", &["yemeksepeti"]), ("sahibinden", &["sahibinden"]), ("steam", &["steampowered", "valvesoftware"]),
];
fn fold(s: &str) -> String {
    tr_lower(s).replace('ı', "i").nfkd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect()
}

// shortcut: kayıtlı alan adı (eTLD+1) Public Suffix List olmadan bulunur: iki harfli ülke uzantısının altındaki yaygın ikinci düzey
// ekler için son üç, diğerlerinde son iki etiket. Yanlış sonuç görülürse SECOND'a eklenir ya da PSL'e geçilir (Node ile birlikte).
const SECOND: &[&str] = &["com", "co", "org", "net", "gov", "edu", "ac", "mil", "gen", "web", "bel", "av", "k12", "pol", "tsk", "bbs", "name", "info", "biz", "tv", "or", "ne", "go", "nom", "ltd", "plc", "sch"];
fn site(d: &str) -> String {
    let d = d.to_lowercase();
    let p: Vec<&str> = d.split('.').filter(|x| !x.is_empty()).collect();
    let n = if p.len() > 2 && p[p.len() - 1].chars().count() == 2 && SECOND.contains(&p[p.len() - 2]) { 3 } else { 2 };
    p[p.len().saturating_sub(n)..].join(".")
}
fn same_site(a: &str, b: &str) -> bool {
    site(a) == site(b)
}

pub struct Auth {
    pub spf: Option<String>,
    pub dkim: Option<String>,
    pub dmarc: Option<String>,
}

/// Authentication-Results (RFC 8601) -> {spf, dkim, dmarc}. Yalnız her ';' bölümünün başındaki "yöntem=sonuç" okunur; gönderenin
/// denetimindeki değerler (smtp.mailfrom, header.from, yorumlar, tırnaklı metin) sonuç sayılmaz.
pub fn parse_auth_results(header: Option<&str>, from_domain: Option<&str>) -> Auth {
    let mut h = re!(r#""(?:[^"\\]|\\[\s\S])*""#).replace_all(header.unwrap_or(""), "\"\"").into_owned(); // tırnaklı değerler
    loop {
        let next = re!(r"\([^()]*\)").replace_all(&h, " ").into_owned(); // (iç içe) yorumlar
        if next == h {
            break;
        }
        h = next;
    }
    let (mut spf, mut dkim, mut dmarc): (Option<String>, Vec<String>, Vec<String>) = (None, vec![], vec![]);
    for seg in h.split(';').skip(1) { // ilk bölüm authserv-id [sürüm]
        let Some(m) = re!(r"(?i)^\s*(spf|dkim|dmarc)\s*=\s*([a-z]+)([\s\S]*)$").captures(seg) else { continue };
        if !m[3].is_empty() && !m[3].starts_with(|c: char| c.is_whitespace()) {
            continue;
        }
        let (method, result) = (m[1].to_lowercase(), m[2].to_lowercase());
        match method.as_str() {
            "spf" => { spf.get_or_insert(result); }
            "dmarc" => dmarc.push(result),
            _ => {
                // DKIM "pass" yalnız imzalayan alan (header.d) From alanıyla aynı kuruluşsa sayılır.
                let d = re!(r"(?i)(?:^|\s)header\.d\s*=\s*([a-z0-9.-]+)").captures(&m[3]).map(|c| c[1].to_lowercase());
                let aligned = match (&d, from_domain.filter(|f| !f.is_empty())) { (Some(d), Some(f)) => same_site(d, f), (None, Some(_)) => false, _ => true };
                dkim.push(if result == "pass" && !aligned { "unaligned".into() } else { result });
            }
        }
    }
    let has = |v: &[String], x: &str| v.iter().any(|r| r == x);
    Auth {
        spf,
        dkim: if has(&dkim, "pass") { Some("pass".into()) } else { dkim.iter().find(|r| *r != "unaligned").or(dkim.first()).cloned() },
        dmarc: if has(&dmarc, "fail") { Some("fail".into()) } else if has(&dmarc, "pass") { Some("pass".into()) } else { dmarc.first().cloned() }, // fail, pass'e üstündür
    }
}

/// -> Null ya da {level: 'danger' | 'warning', reasons: [...], claimed?}.
/// mine: From kullanıcının kendi adresi. Gelen postada bu güvence DEĞİLDİR: kimlik doğrulama sonucu yine değerlendirilir; yalnız
/// ad/marka çelişkisi denetimi atlanır.
pub fn sender_warning(from_name: &str, from_email: &str, auth_results: Option<&str>, mine: bool) -> J {
    if from_email.is_empty() {
        return J::Null;
    }
    let mut reasons: Vec<&str> = Vec::new();
    let domain = from_email.split('@').nth(1).unwrap_or("");
    let a = parse_auth_results(auth_results, Some(domain));
    let is = |v: &Option<String>, x: &str| v.as_deref() == Some(x);
    if is(&a.dmarc, "fail") {
        reasons.push("dmarc_fail");
    } else if !is(&a.dmarc, "pass") {
        // DMARC sonucu yoksa: ancak SPF de DKIM de geçmediyse ve biri açıkça "fail" ise uyar.
        if is(&a.spf, "fail") && !is(&a.dkim, "pass") { reasons.push("spf_fail"); }
        if is(&a.dkim, "fail") && !is(&a.spf, "pass") { reasons.push("dkim_fail"); }
    }
    let name = if mine { "" } else { crate::html::js_trim(from_name) };
    // Görünen adda başka alan adından bir e-posta adresi: "destek@banka.example" <x@baska.example>
    if let Some(c) = re!(r#"(?i)[^\s<>"'()]+@([a-z0-9.-]+\.[a-z]{2,})"#).captures(name) {
        if !same_site(&c[1].to_lowercase(), domain) { reasons.push("name_address_mismatch"); }
    }
    let mut claimed = None;
    let n = fold(name);
    for &(brand, tokens) in BRANDS {
        let b = fold(brand);
        if !(n == b || [' ', ',', '.'].iter().any(|c| n.starts_with(&format!("{b}{c}")))) {
            continue;
        }
        // Marka yalnız KAYITLI alan adında aranır: "paypal.kotu-site.example" gibi alt alan adı markayı doğrulamaz.
        let s = site(domain);
        let owner = s.split('.').next().unwrap_or("");
        if !tokens.iter().any(|t| if t.contains('.') { domain == *t || domain.ends_with(&format!(".{t}")) } else { owner == *t }) {
            claimed = Some(brand);
            reasons.push("brand_mismatch");
        }
        break;
    }
    if reasons.is_empty() {
        return J::Null;
    }
    let auth = reasons.iter().any(|r| r.ends_with("_fail"));
    let ident = reasons.iter().any(|r| r.ends_with("mismatch"));
    let level = if reasons.contains(&"dmarc_fail") || (auth && ident) || reasons.contains(&"name_address_mismatch") { "danger" } else { "warning" };
    let mut o = json!({ "level": level, "reasons": reasons });
    if let Some(c) = claimed {
        o["claimed"] = json!(c);
    }
    o
}
