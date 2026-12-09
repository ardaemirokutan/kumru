// HTML e-posta yardımcıları (Node karşılığı: src/html.js; kurallar ve sıra aynı). Asıl yalıtım sandbox'lı iframe + CSP'dir;
// bu yeniden yazım yalnız uzak yüklemeleri varsayılan kapalı tutar ve sayar.
use crate::util::enc_uri;
use crate::{fre, re};
use regex::Captures;
use std::borrow::Cow;

const REMOTE: &str = r"(?i)^\s*(?:https?:)?//";
const ATTR: &str = r#"(?i)(\s)(src|srcset|background|poster|data|lowsrc|dynsrc)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#;
const CSS_URL: &str = r#"(?i)url\(\s*(['"]?)([^'")]*)\1\s*\)"#;

pub fn decode_entities(s: &str) -> String {
    let cp = |n: Option<u32>| n.and_then(char::from_u32).unwrap_or('\u{fffd}').to_string();
    let s = re!(r"(?i)&#x([0-9a-f]+);?").replace_all(s, |c: &Captures| cp(u32::from_str_radix(&c[1], 16).ok()));
    let s = re!(r"&#([0-9]+);?").replace_all(&s, |c: &Captures| cp(c[1].parse().ok()));
    s.replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replace("&amp;", "&")
}
fn esc_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;")
}
fn unquote(v: &str) -> &str {
    if v.len() >= 2 && (v.starts_with('"') || v.starts_with('\'')) { &v[1..v.len() - 1] } else { v }
}
/// fancy-regex ile replace_all (geri başvurulu kalıplar için); kalıp hatasında metin olduğu gibi kalmaz, boşaltılır (güvenli taraf).
fn fancy_replace(re: &fancy_regex::Regex, s: &str, mut f: impl FnMut(&fancy_regex::Captures<str>) -> String) -> String {
    let (mut out, mut last) = (String::with_capacity(s.len()), 0);
    for c in re.captures_iter(s) {
        let Ok(c) = c else { return String::new() };
        let m = c.get(0).expect("0");
        out.push_str(&s[last..m.start()]);
        out.push_str(&f(&c));
        last = m.end();
    }
    out.push_str(&s[last..]);
    out
}

fn attr_value(tag: &str, name: &str) -> Option<String> {
    let re = match name {
        "src" => re!(r#"(?i)\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#),
        "width" => re!(r#"(?i)\swidth\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#),
        "height" => re!(r#"(?i)\sheight\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#),
        _ => re!(r#"(?i)\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#),
    };
    re.captures(tag).map(|c| decode_entities(unquote(&c[1])))
}

/// -> (uzak görsel sayısı, izleyici sayısı)
pub fn analyze_html(html: Option<&str>) -> (i64, i64) {
    let Some(html) = html.filter(|h| !h.is_empty()) else { return (0, 0) };
    let (mut remote, mut trackers) = (0, 0);
    let num = |v: Option<String>| v.map(|s| crate::util::str_num(&s)).unwrap_or(f64::NAN);
    for tag in re!(r"(?i)<img(?-u:\b)[^>]*>").find_iter(html).map(|m| m.as_str()) {
        let src = attr_value(tag, "src").unwrap_or_default();
        if !re!(REMOTE).is_match(&src) {
            continue;
        }
        remote += 1;
        let (w, h) = (num(attr_value(tag, "width")), num(attr_value(tag, "height")));
        let style: String = attr_value(tag, "style").unwrap_or_default().chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
        let tiny = |x: f64| x != 0.0 && !x.is_nan() && x <= 2.0;
        if (tiny(w) && tiny(h)) || re!(r"display:none|width:[01]px|height:[01]px|visibility:hidden").is_match(&style) || re!(r"(?i)(track|pixel|beacon|open\.|/o/|/open|wf/open|/e/o)").is_match(&src) {
            trackers += 1;
        }
    }
    for c in fre!(CSS_URL).captures_iter(html).flatten() {
        if re!(REMOTE).is_match(&decode_entities(c.get(2).map_or("", |m| m.as_str()))) {
            remote += 1;
        }
    }
    for c in re!(r#"(?i)\sbackground\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#).captures_iter(html) {
        if re!(REMOTE).is_match(&re!(r#"^['"]|['"]$"#).replace_all(&c[1], "")) {
            remote += 1;
        }
    }
    (remote, trackers)
}

pub struct RenderOpts<'a> {
    /// cid -> data: URL (yoksa None)
    pub cid: &'a dyn Fn(&str) -> Option<String>,
    /// uzak URL -> yerel vekil URL'si; None: uzak görseller kapalı
    pub proxy: Option<&'a dyn Fn(&str) -> String>,
    /// vekil açıkken CSP img-src'ye eklenecek kaynak
    pub img_src: &'a str,
}

/// <iframe sandbox srcdoc> için kendi başına HTML belgesi döner.
pub fn render_html(html: &str, o: &RenderOpts) -> String {
    let fix_url = |raw: &str| -> String {
        let url = decode_entities(raw);
        let url = url.trim();
        if re!(r"(?i)^cid:").is_match(url) {
            return (o.cid)(&re!(r"^<|>$").replace_all(&url[4..], "")).unwrap_or_default();
        }
        if re!(r"(?i)^data:image/(png|gif|jpe?g|webp);").is_match(url) {
            return url.to_string();
        }
        if re!(REMOTE).is_match(url) {
            return match o.proxy { Some(p) => p(&if url.starts_with("//") { format!("https:{url}") } else { url.to_string() }), None => String::new() };
        }
        String::new() // javascript:, file:, göreli yollar: asla yüklenmez
    };
    // Tehlikeli etiketler: önce tırnağa duyarlı (öznitelikte '>'), sonra ilk '>'a kadar (dengesiz tırnak);
    // silme yeni etiket birleştirebileceği için ("<me<meta>ta") çıktı değişmeyene dek tekrarlanır. Node src/html.js ile aynı.
    let mut cur = html.to_string();
    loop {
        let next = re!(r"(?i)<script(?-u:\b)[\s\S]*?</script\s*>").replace_all(&cur, "").into_owned();
        let next = re!(r#"(?i)<(script|iframe|frame|frameset|object|embed|applet|base|link|svg|math|meta)(?-u:\b)(?:"[^"]*"|'[^']*'|[^'">])*>"#).replace_all(&next, "").into_owned();
        let next = re!(r"(?i)<(script|iframe|frame|frameset|object|embed|applet|base|link|svg|math|meta)(?-u:\b)[^>]*>").replace_all(&next, "").into_owned();
        if next == cur { break; }
        cur = next;
    }
    let s: Cow<str> = Cow::Owned(cur);
    let s = re!(r"(?i)</(iframe|frame|frameset|object|embed|applet|svg|math)\s*>").replace_all(&s, "");
    let s = re!(r#"(?i)(\s)on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#).replace_all(&s, "$1");
    let s = re!(ATTR).replace_all(&s, |c: &Captures| {
        let (sp, name, raw) = (&c[1], &c[2], unquote(&c[3]));
        if name.eq_ignore_ascii_case("srcset") {
            let parts: Vec<String> = raw.split(',').filter_map(|p| {
                let mut it = re!(r"\s+").split(p.trim());
                let u = fix_url(it.next().unwrap_or(""));
                let d = it.next().unwrap_or("");
                (!u.is_empty()).then(|| if d.is_empty() { u } else { format!("{u} {d}") })
            }).collect();
            return if parts.is_empty() { sp.to_string() } else { format!("{sp}srcset=\"{}\"", esc_attr(&parts.join(", "))) };
        }
        let v = fix_url(raw);
        if v.is_empty() { format!("{sp}data-kumru-blocked=\"{name}\"") } else { format!("{sp}{name}=\"{}\"", esc_attr(&v)) }
    });
    let s = fancy_replace(fre!(CSS_URL), &s, |c| {
        let v = fix_url(c.get(2).map_or("", |m| m.as_str()));
        if v.is_empty() { "none".into() } else { format!("url(\"{}\")", v.replace('"', "%22")) }
    });
    let s = re!(r"(?i)@import[^;]*;?").replace_all(&s, "");
    let s = re!(r#"(?i)(\s)href\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')"#).replace_all(&s, "$1");
    let csp = format!("default-src 'none'; img-src data: {}; style-src 'unsafe-inline'; font-src data:; form-action 'none'", o.img_src);
    let csp = re!(r"\s+;").replace_all(&csp, ";");
    format!("<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{}\"><meta name=\"referrer\" content=\"no-referrer\"><meta name=\"color-scheme\" content=\"light\"><base target=\"_blank\">{s}", esc_attr(&csp))
}

/// Sınama/araç kullanımı: vekil URL'sini Node testlerindeki biçimde kurar.
pub fn test_proxy(u: &str) -> String {
    format!("http://127.0.0.1:7878/img?u={}", enc_uri(u))
}

// Düz metin (arama, özet ve AI girdisi için). Gizlenmiş öğelerin (display:none, sıfır punto, beyaz yazı, hidden) içeriği atılır;
// e-postaya gizlice yazılmış "model talimatları" böylece modele gitmez.
// shortcut: stil sayfasındaki sınıflarla ya da arka planla aynı renkle gizleme yakalanmaz; gerçek HTML ayrıştırıcıya geçilirse eklenir.
const VOID: [&str; 13] = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"];
const HIDDEN_STYLE: &str = r"display:none|visibility:hidden|font-size:0(?![.\d]*[1-9])|max-height:0(?![.\d])|opacity:0(?![.\d]*[1-9])|(?:^|;)color:(#fff\b|#ffffff|white|transparent|rgba?\(255,255,255)|(?:^|;)(?:width|height):0(?![.\d])|(?:left|top|text-indent):-\d{3,}";

fn hidden_attrs(attrs: &str) -> bool {
    let bare = re!(r#""[^"]*"|'[^']*'"#).replace_all(attrs, "\"\"");
    if fre!(r"(?i)(?:^|\s)hidden(?=\s|=|$)").is_match(bare.as_ref()).unwrap_or(false) {
        return true;
    }
    let Some(st) = re!(r#"(?i)\sstyle\s*=\s*("[^"]*"|'[^']*')"#).captures(attrs) else { return false };
    let style: String = decode_entities(unquote(&st[1])).chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    fre!(HIDDEN_STYLE).is_match(&style).unwrap_or(true)
}

pub fn html_to_text(html: &str) -> String {
    if html.is_empty() {
        return String::new();
    }
    let s = re!(r"<!--[\s\S]*?-->").replace_all(html, " ");
    let s = fancy_replace(fre!(r"(?i)<(script|style|head|title|template|noscript)\b[\s\S]*?</\1\s*>"), &s, |_| " ".into());
    let block = re!(r"^(p|div|tr|li|h[1-6]|table|blockquote|section|article|ul|ol)$");
    let mut stack: Vec<(String, bool)> = Vec::new(); // açık öğeler: (ad, gizli mi)
    let (mut out, mut last, mut hide) = (String::new(), 0, 0i32);
    for m in re!(r#"(?i)<(/?)([a-z][a-z0-9]*)(?-u:\b)((?:"[^"]*"|'[^']*'|[^'">])*)>"#).captures_iter(&s) {
        let all = m.get(0).expect("0");
        if hide == 0 {
            out.push_str(&s[last..all.start()]);
        }
        last = all.end();
        let tag = m[2].to_ascii_lowercase();
        if !m[1].is_empty() {
            if let Some(i) = stack.iter().rposition(|e| e.0 == tag) {
                for e in stack.drain(i..) {
                    if e.1 {
                        hide -= 1;
                    }
                }
            }
            if hide == 0 && block.is_match(&tag) {
                out.push('\n');
            }
        } else {
            if tag == "br" && hide == 0 {
                out.push('\n');
            }
            if VOID.contains(&tag.as_str()) || re!(r"/\s*$").is_match(&m[3]) {
                continue;
            }
            let hidden = hidden_attrs(&format!(" {}", &m[3]));
            stack.push((tag, hidden));
            if hidden {
                hide += 1;
            }
        }
    }
    if hide == 0 {
        out.push_str(&s[last..]);
    }
    let t = decode_entities(&re!(r"<[^>]*>").replace_all(&out, " "));
    let t = re!(r"[ \t\x{a0}]+").replace_all(&t, " ");
    let t = re!(r" ?\n ?").replace_all(&t, "\n");
    js_trim(&re!(r"\n{2,}").replace_all(&t, "\n\n")).to_string()
}

/// String#trim (JS boşluk kümesi: Unicode boşlukları + BOM).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
