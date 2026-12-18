// "from:ali has:attachment is:unread fatura" -> SQL parçaları (her zaman parametreli). Sütun takma adları: m = messages, f = folders.
use crate::re;
use crate::util::{str_num, tr_lower};
use rusqlite::types::Value as Sql;

const ROLES: [&str; 6] = ["inbox", "sent", "drafts", "trash", "spam", "archive"];

/// Türkçe ı/İ eşdeğerliği: FTS5 (unicode61) ı'yı i'ye katlamaz; dizine ve sorguya aynı katlama uygulanır (search.js foldTr).
pub fn fold_tr(s: &str) -> String {
    s.replace(['ı', 'İ'], "i")
}
/// SQL tarafı katlama (search.js FTS_FOLD); göç 4 ve FTS eklemesi kullanır.
pub fn fts_fold(x: &str) -> String {
    format!("replace(replace({x}, 'ı', 'i'), 'İ', 'i')")
}
/// SQLite lower() yalnız ASCII küçültür: Türkçe büyük harfler ayrıca (search.js trLowerSql).
fn tr_lower_sql(x: &str) -> String {
    format!("replace(replace(replace(replace(replace(replace(replace(lower({x}), 'İ', 'i'), 'ı', 'i'), 'Ç', 'ç'), 'Ğ', 'ğ'), 'Ö', 'ö'), 'Ş', 'ş'), 'Ü', 'ü')")
}
fn tr_lower_val(s: &str) -> String {
    fold_tr(s).to_lowercase()
}

// Tırnaklı parça tam ifadedir (önek yok); düz sözcük önek olarak aranır.
fn fts_term(word: &str) -> Option<String> {
    let quoted = word.len() > 1 && word.starts_with('"') && word.ends_with('"');
    let w = fold_tr(&word.replace('"', ""));
    let w = w.trim();
    (!w.is_empty()).then(|| if quoted { format!("\"{w}\"") } else { format!("\"{w}\"*") })
}

/// Date.parse(s + 'T00:00:00'): sunucunun yerel saatinde gün başlangıcı (Node ile aynı); "bugün/dün/hafta" n takvim günü önceki
/// yerel gece yarısı (yaz saati geçişinde gün 23/25 saattir: ms çıkarılmaz).
fn day(s: &str, now: i64) -> Option<i64> {
    use chrono::TimeZone;
    let back = match tr_lower(s).as_str() {
        "bugün" | "bugun" | "today" => Some(0),
        "dün" | "dun" | "yesterday" => Some(1),
        "hafta" | "week" => Some(7),
        _ => None,
    };
    if let Some(n) = back {
        let local = chrono::Local.timestamp_millis_opt(now).single()?;
        let date = local.date_naive().checked_sub_days(chrono::Days::new(n))?;
        return chrono::Local.from_local_datetime(&date.and_hms_opt(0, 0, 0)?).earliest().map(|t| t.timestamp_millis());
    }
    if !re!(r"^\d{4}-\d{2}-\d{2}$").is_match(s) {
        return None;
    }
    let d = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()?;
    chrono::Local.from_local_datetime(&d.and_hms_opt(0, 0, 0)?).earliest().map(|t| t.timestamp_millis())
}

/// Önemli göndericiler (ayar vip_senders) SQL alt sorgusu olarak: parametresiz, search.js VIP_SQL ile aynı metin.
pub const VIP_SQL: &str = "(SELECT value FROM json_each(COALESCE((SELECT value FROM settings WHERE key = 'vip_senders'), '[]')))";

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
    /// Uygulanan süzgeçler (anahtar, değer) ve metin parçaları: GET /api/search yanıtı.
    pub filters: Vec<(String, String)>,
    pub terms: Vec<String>,
}

pub fn parse_query(q: &str, now: i64) -> Parsed {
    let (mut where_, mut params, mut terms, mut filters, mut words) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let like = |v: &str| Sql::Text(format!("%{v}%"));
    let mut word = |tok: &str, terms: &mut Vec<String>| {
        if let Some(t) = fts_term(tok) {
            terms.push(t);
            words.push(tok.replace('"', ""));
        }
    };
    for tok in re!(r#"[A-Za-z0-9_]+:"[^"]*"|"[^"]*"|\S+"#).find_iter(q).map(|m| m.as_str()) {
        let Some(m) = re!(r"(?is)^(from|to|subject|has|is|in|after|before|category):(.+)$").captures(tok) else {
            word(tok, &mut terms);
            continue;
        };
        let key = m[1].to_ascii_lowercase();
        let val = re!(r#"^"|"$"#).replace_all(&m[2], "").into_owned();
        let (v, lv) = (tr_lower_val(&val), val.to_lowercase());
        let t = if key == "after" || key == "before" { day(&val, now) } else { None };
        match key.as_str() {
            "from" => { where_.push(format!("({} LIKE ? OR {} LIKE ?)", tr_lower_sql("m.from_email"), tr_lower_sql("m.from_name"))); params.extend([like(&v), like(&v)]); }
            "to" => { where_.push(format!("({} LIKE ? OR {} LIKE ?)", tr_lower_sql("m.to_json"), tr_lower_sql("m.cc_json"))); params.extend([like(&v), like(&v)]); }
            "subject" => { where_.push(format!("{} LIKE ?", tr_lower_sql("m.subject"))); params.push(like(&v)); }
            "has" if lv == "attachment" || lv == "ek" => where_.push("m.has_attachments = 1".into()),
            "is" if ["unread", "okunmamış", "okunmamis"].contains(&lv.as_str()) => where_.push("m.seen = 0".into()),
            "is" if ["read", "okunmuş", "okunmus"].contains(&lv.as_str()) => where_.push("m.seen = 1".into()),
            "is" if ["starred", "yıldızlı", "yildizli"].contains(&lv.as_str()) => where_.push("m.flagged = 1".into()),
            "is" if ["vip", "önemli", "onemli"].contains(&lv.as_str()) => where_.push(format!("m.from_email IN {VIP_SQL}")),
            "in" if ROLES.contains(&lv.as_str()) => { where_.push("f.role = ?".into()); params.push(Sql::Text(lv)); }
            // Rol değilse klasör adı ya da yolu (ör. in:"Okul/Duyurular").
            "in" => { where_.push(format!("({} = ? OR {} = ?)", tr_lower_sql("f.name"), tr_lower_sql("f.path"))); params.extend([Sql::Text(v.clone()), Sql::Text(v)]); }
            "category" => { where_.push("m.category = ?".into()); params.push(Sql::Text(lv)); }
            "after" if t.is_some() => { where_.push("m.date >= ?".into()); params.push(Sql::Integer(t.unwrap_or(0))); }
            "before" if t.is_some() => { where_.push("m.date < ?".into()); params.push(Sql::Integer(t.unwrap_or(0))); }
            _ => { word(tok, &mut terms); continue; }
        }
        filters.push((key, val));
    }
    Parsed { fts: (!terms.is_empty()).then(|| terms.join(" AND ")), where_, params, filters, terms: words }
}

// "Gelen kutuna sor": anlamlı sözcüklerin OR'u; kısmi eşleşmeler de sıralanır.
const STOP: &str = "ve veya ile bir bu şu ne mi mı mu mü için gibi kadar daha en çok the a an and or of to in on for is are was what when who which how did does do from my me i ne zaman kim hangi nasıl";
pub fn question_to_fts(question: &str) -> Option<String> {
    let lower = fold_tr(&tr_lower(question));
    let mut words: Vec<&str> = Vec::new();
    for w in re!(r"[\p{L}\p{N}]{3,}").find_iter(&lower).map(|m| m.as_str()) {
        if !STOP.split(' ').any(|s| s == w) && !words.contains(&w) {
            words.push(w);
        }
    }
    let out = words.iter().take(12).map(|w| format!("\"{w}\"*")).collect::<Vec<_>>().join(" OR ");
    (!out.is_empty()).then_some(out)
}
