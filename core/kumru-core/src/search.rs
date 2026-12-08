// "from:ali has:attachment is:unread fatura" -> SQL parçaları (her zaman parametreli). Sütun takma adları: m = messages, f = folders.
use crate::re;
use crate::util::{str_num, tr_lower};
use rusqlite::types::Value as Sql;

const ROLES: [&str; 6] = ["inbox", "sent", "drafts", "trash", "spam", "archive"];

fn fts_term(word: &str) -> Option<String> {
    let w = word.replace('"', "");
    let w = w.trim();
    (!w.is_empty()).then(|| format!("\"{w}\"*"))
}

/// Date.parse(s + 'T00:00:00'): sunucunun yerel saatinde gün başlangıcı (Node ile aynı).
fn day(s: &str) -> Option<i64> {
    use chrono::TimeZone;
    let d = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()?;
    if !re!(r"^\d{4}-\d{2}-\d{2}$").is_match(s) {
        return None;
    }
    chrono::Local.from_local_datetime(&d.and_hms_opt(0, 0, 0)?).earliest().map(|t| t.timestamp_millis())
}

/// Sayfa boyu: tam sayı, 1..max (kesirli değer aşağı yuvarlanır, 1'in altı 1 olur; sayı değilse varsayılan).
pub fn page_size(v: Option<&str>, def: i64, max: i64) -> i64 {
    let n = v.map(str_num).unwrap_or(f64::NAN);
    if n.is_finite() && n != 0.0 {
        (n.trunc() as i64).clamp(1, max)
    } else {
        def
    }
}

pub struct Parsed {
    pub fts: Option<String>,
    pub where_: Vec<String>,
    pub params: Vec<Sql>,
}

pub fn parse_query(q: &str) -> Parsed {
    let (mut where_, mut params, mut terms) = (Vec::new(), Vec::new(), Vec::new());
    let like = |v: &str| Sql::Text(format!("%{v}%"));
    for tok in re!(r#"[A-Za-z0-9_]+:"[^"]*"|"[^"]*"|\S+"#).find_iter(q).map(|m| m.as_str()) {
        let Some(m) = re!(r"(?is)^(from|to|subject|has|is|in|after|before|category):(.+)$").captures(tok) else {
            terms.extend(fts_term(tok));
            continue;
        };
        let key = m[1].to_ascii_lowercase();
        let val = re!(r#"^"|"$"#).replace_all(&m[2], "").into_owned();
        let v = val.to_lowercase();
        match key.as_str() {
            "from" => { where_.push("(lower(m.from_email) LIKE ? OR lower(m.from_name) LIKE ?)".to_string()); params.extend([like(&v), like(&v)]); }
            "to" => { where_.push("(lower(m.to_json) LIKE ? OR lower(m.cc_json) LIKE ?)".into()); params.extend([like(&v), like(&v)]); }
            "subject" => { where_.push("lower(m.subject) LIKE ?".into()); params.push(like(&v)); }
            "has" if v == "attachment" || v == "ek" => where_.push("m.has_attachments = 1".into()),
            "is" if ["unread", "okunmamış", "okunmamis"].contains(&v.as_str()) => where_.push("m.seen = 0".into()),
            "is" if ["read", "okunmuş", "okunmus"].contains(&v.as_str()) => where_.push("m.seen = 1".into()),
            "is" if ["starred", "yıldızlı", "yildizli"].contains(&v.as_str()) => where_.push("m.flagged = 1".into()),
            "in" if ROLES.contains(&v.as_str()) => { where_.push("f.role = ?".into()); params.push(Sql::Text(v)); }
            "category" => { where_.push("m.category = ?".into()); params.push(Sql::Text(v)); }
            "after" if day(&val).is_some() => { where_.push("m.date >= ?".into()); params.push(Sql::Integer(day(&val).unwrap_or(0))); }
            "before" if day(&val).is_some() => { where_.push("m.date < ?".into()); params.push(Sql::Integer(day(&val).unwrap_or(0))); }
            _ => terms.extend(fts_term(tok)),
        }
    }
    Parsed { fts: (!terms.is_empty()).then(|| terms.join(" AND ")), where_, params }
}

// "Gelen kutuna sor": anlamlı sözcüklerin OR'u; kısmi eşleşmeler de sıralanır.
const STOP: &str = "ve veya ile bir bu şu ne mi mı mu mü için gibi kadar daha en çok the a an and or of to in on for is are was what when who which how did does do from my me i ne zaman kim hangi nasıl";
pub fn question_to_fts(question: &str) -> Option<String> {
    let lower = tr_lower(question);
    let mut words: Vec<&str> = Vec::new();
    for w in re!(r"[\p{L}\p{N}]{3,}").find_iter(&lower).map(|m| m.as_str()) {
        if !STOP.split(' ').any(|s| s == w) && !words.contains(&w) {
            words.push(w);
        }
    }
    let out = words.iter().take(12).map(|w| format!("\"{w}\"*")).collect::<Vec<_>>().join(" OR ");
    (!out.is_empty()).then_some(out)
}
