// Kural tabanlı sekmeli gelen kutusu (AI kapalıyken; açıkken başlangıç noktası).
use crate::re;
use crate::util::{cut, g, gs, tr_lower, truthy, Obj, J};
use std::collections::HashMap;

pub const CATEGORIES: [&str; 5] = ["important", "other", "newsletter", "notification", "invoice"];
pub const RULE_ACTIONS: [&str; 3] = ["archive", "mark_read", "star"];

pub struct ClassifyIn<'a> {
    pub from_email: &'a str,
    pub subject: &'a str,
    pub text: &'a str,
    /// küçük harfli başlık adı -> değer
    pub headers: &'a HashMap<String, String>,
    pub to: &'a [String],
    pub attachment_names: &'a [String],
}

/// -> (kategori, yanıt bekliyor mu)
pub fn classify(m: &ClassifyIn, is_mine: &dyn Fn(&str) -> bool, is_contact: &dyn Fn(&str) -> bool) -> (&'static str, bool) {
    let h = |k: &str| m.headers.get(k).map(|s| s.as_str()).unwrap_or("");
    let invoice = re!(r"(?i)(?-u:\b)(fatura|faturanız|invoice|receipt|makbuz|dekont|ekstre|statement|e-arşiv|ödeme alındı|payment received)(?-u:\b)");
    let noreply = re!(r"(?i)^(no-?reply|do-?not-?reply|noreply|notifications?|alerts?|bildirim|info|mailer-daemon|postmaster|security|account)[@+.-]");
    let code = re!(r"(?i)(?-u:\b)(doğrulama kodu|verification code|security code|giriş kodu|one-time|tek kullanımlık|OTP)(?-u:\b)");
    let from = m.from_email.to_lowercase();
    let body = cut(m.text, 4000);
    let bulk = !h("list-unsubscribe").is_empty() || !h("list-id").is_empty() || re!(r"(?i)^(bulk|list|junk)$").is_match(h("precedence").trim());
    let auto = re!(r"(?i)^auto-").is_match(h("auto-submitted").trim()) || noreply.is_match(&from);
    let att_names = m.attachment_names.join(" ");
    let category = if invoice.is_match(m.subject) || re!(r"(?i)fatura|invoice|receipt").is_match(&att_names) || (auto && invoice.is_match(cut(body, 800))) {
        "invoice"
    } else if bulk {
        "newsletter"
    } else if auto || code.is_match(m.subject) || code.is_match(cut(body, 500)) {
        "notification"
    } else if is_contact(&from) || m.to.iter().any(|a| is_mine(&a.to_lowercase())) {
        "important"
    } else {
        "other"
    };
    let first = re!(r"\n>|\nOn .* wrote:|\n.* yazdı:").split(body).next().unwrap_or("");
    (category, category == "important" && !is_mine(&from) && first.contains('?'))
}

pub struct RuleView<'a> {
    pub from_email: &'a str,
    pub subject: &'a str,
    pub text: &'a str,
    pub to: &'a [String],
}

// Kullanıcı / AI kuralları: {match:{from?, from_domain?, to?, subject_contains?, body_contains?}, category?, actions?:{archive?, mark_read?, star?}}
pub fn rule_matches(rule: &Obj, m: &RuleView) -> bool {
    let Some(mt) = g(rule, "match").as_object() else { return false };
    let from = m.from_email.to_lowercase();
    let s = |k: &str| Some(gs(mt, k)).filter(|v| !v.is_empty());
    let mut checks = Vec::new();
    if let Some(v) = s("from") { checks.push(from == v.to_lowercase()); }
    if let Some(v) = s("from_domain") {
        let d = v.to_lowercase();
        let d = d.strip_prefix('@').unwrap_or(&d);
        checks.push(from.ends_with(&format!("@{d}")) || from.ends_with(&format!(".{d}")));
    }
    if let Some(v) = s("subject_contains") { checks.push(tr_lower(m.subject).contains(&tr_lower(v))); }
    if let Some(v) = s("to") { let t = v.to_lowercase(); checks.push(m.to.iter().any(|a| a.to_lowercase().contains(&t))); }
    if let Some(v) = s("body_contains") { checks.push(tr_lower(m.text).contains(&tr_lower(v))); }
    !checks.is_empty() && checks.iter().all(|c| *c)
}

/// Geçerliyse None, değilse hata metni.
pub fn validate_rule(r: &J) -> Option<String> {
    let Some(r) = r.as_object() else { return Some("kural nesne olmalı".into()) };
    let empty = Obj::new();
    let acts = match g(r, "actions") {
        J::Null => &empty,
        J::Object(o) => o,
        _ => return Some("actions nesne olmalı".into()),
    };
    for (k, v) in acts {
        if !RULE_ACTIONS.contains(&k.as_str()) || !v.is_boolean() {
            return Some(format!("bilinmeyen eylem: {k}"));
        }
    }
    let has_action = RULE_ACTIONS.iter().any(|k| truthy(g(acts, k)));
    let cat = g(r, "category");
    if if cat.is_null() { !has_action } else { !cat.as_str().is_some_and(|c| CATEGORIES.contains(&c)) } {
        return Some(if has_action || !cat.is_null() { "category geçersiz" } else { "category ya da en az bir eylem gerekli" }.into());
    }
    let Some(mt) = g(r, "match").as_object() else { return Some("match gerekli".into()) };
    let keys: Vec<&String> = mt.iter().filter(|(_, v)| !v.is_null() && v.as_str() != Some("")).map(|(k, _)| k).collect();
    if keys.is_empty() {
        return Some("match en az bir koşul içermeli".into());
    }
    for k in keys {
        if !["from", "from_domain", "to", "subject_contains", "body_contains"].contains(&k.as_str()) {
            return Some(format!("bilinmeyen koşul: {k}"));
        }
        if !mt[k].as_str().is_some_and(|s| s.encode_utf16().count() <= 200) {
            return Some(format!("{k} metin olmalı"));
        }
    }
    None
}
