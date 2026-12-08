// RFC 2369 List-Unsubscribe + RFC 8058 tek tık.
use crate::re;
use crate::util::{dec_uri, parse_query, J};
use serde_json::json;

pub fn parse_list_unsubscribe(header: Option<&str>, post_header: &str) -> Option<J> {
    let header = header.filter(|h| !h.is_empty())?;
    let uris: Vec<&str> = re!(r"<([^>]+)>").captures_iter(header).map(|c| c.get(1).map_or("", |m| m.as_str()).trim()).collect();
    let starts = |u: &str, p: &str| u.len() >= p.len() && u.is_char_boundary(p.len()) && u[..p.len()].eq_ignore_ascii_case(p);
    let https = uris.iter().find(|u| starts(u, "https://")).copied();
    let http = https.or_else(|| uris.iter().find(|u| starts(u, "http://")).copied());
    let mut mailto = None;
    if let Some(u) = uris.iter().find(|u| starts(u, "mailto:")) {
        let rest = &u[7..];
        let rest = rest.split('#').next().unwrap_or("");
        let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
        let q = parse_query(query);
        let get = |k: &str| q.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone()).filter(|v| !v.is_empty());
        if let Some(to) = dec_uri(path) {
            if re!(r"^[^@\s]+@[^@\s]+$").is_match(&to) {
                mailto = Some(json!({ "to": to, "subject": get("subject").unwrap_or_else(|| "unsubscribe".into()), "body": get("body").unwrap_or_default() }));
            }
        }
    }
    let one_click = https.is_some() && re!(r"(?i)List-Unsubscribe\s*=\s*One-Click").is_match(post_header);
    if http.is_none() && mailto.is_none() {
        return None;
    }
    Some(json!({ "one_click": one_click, "url": http, "mailto": mailto }))
}
