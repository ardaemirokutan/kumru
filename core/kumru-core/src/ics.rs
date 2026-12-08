// .ics (iCalendar) ekinden ilk etkinliğin özeti. Yalnız gösterim için: yanıt gönderilmez, tekrar kuralları açılmaz.
use crate::util::{cut, J};
use crate::{fre, re};
use serde_json::json;

fn unesc(s: &str) -> String {
    let a = re!(r"(?i)\\n").replace_all(s, "\n");
    re!(r"\\([,;\\])").replace_all(&a, "$1").trim().to_string()
}

fn when(value: &str, params: &str) -> J {
    let Some(m) = re!(r"^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$").captures(value.trim()) else { return J::Null };
    let date = format!("{}-{}-{}", &m[1], &m[2], &m[3]);
    let Some(h) = m.get(4) else { return json!({ "date": date, "all_day": true }) };
    let z = m.get(7).is_some();
    // UTC ise kesin an; değilse "yerel saat" (TZID verilmişse adıyla): saat dilimi veritabanı olmadan çevrilmez.
    let mut o = json!({ "date": date, "time": format!("{}:{}", h.as_str(), &m[5]), "all_day": false, "utc": z,
        "tzid": re!(r"(?i)TZID=([^;:]+)").captures(params).map(|c| c[1].to_string()) });
    if z {
        let n = |i: usize| m.get(i).and_then(|x| x.as_str().parse::<u32>().ok()).unwrap_or(0);
        // Date.UTC taşan alanları kaydırır (ay 13, saat 25 ...); chrono reddeder. Geçersiz tarihte epoch verilmez.
        let epoch = chrono::NaiveDate::from_ymd_opt(n(1) as i32, n(2), n(3)).and_then(|d| d.and_hms_opt(n(4), n(5), n(6))).map(|t| t.and_utc().timestamp_millis());
        o["epoch"] = json!(epoch);
    }
    o
}

/// -> {summary, location, start, end, organizer, attendees, method, cancelled} ya da Null
pub fn parse_ics(text: &str) -> J {
    let text = re!(r"\r?\n[ \t]").replace_all(cut(text, 200000), "");
    let mut stack: Vec<String> = Vec::new();
    let (mut method, mut status): (Option<String>, Option<String>) = (None, None);
    let (mut summary, mut location, mut start, mut end, mut organizer) = (None, None, J::Null, J::Null, J::Null);
    let (mut attendees, mut done) = (0, false);
    for line in re!(r"\r?\n").split(&text) {
        let Some(m) = re!(r"^([A-Za-z-]+)((?:;[^:]*)?):(.*)$").captures(line) else { continue };
        let (key, params, val) = (m[1].to_ascii_uppercase(), &m[2], &m[3]);
        if key == "BEGIN" {
            if done {
                break;
            }
            stack.push(val.trim().to_uppercase());
            continue;
        }
        if key == "END" {
            if stack.pop().as_deref() == Some("VEVENT") && !stack.iter().any(|s| s == "VEVENT") {
                done = true;
            }
            continue;
        }
        // Özellikler yalnız doğrudan VEVENT içindeyken okunur (iç içe VALARM / VTIMEZONE etkinliğe karışmasın).
        let top = stack.last().map(|s| s.as_str());
        if key == "METHOD" && top == Some("VCALENDAR") {
            method = Some(val.trim().to_uppercase());
        }
        if top != Some("VEVENT") {
            continue;
        }
        match key.as_str() {
            "SUMMARY" => summary = Some(cut(&unesc(val), 300).to_string()),
            "LOCATION" => location = Some(cut(&unesc(val), 300).to_string()),
            "DTSTART" => start = when(val, params),
            "DTEND" => end = when(val, params),
            "STATUS" => status = Some(val.trim().to_uppercase()),
            "ORGANIZER" => {
                let cn = fre!(r#"(?i)CN=("?)([^";:]*)\1"#).captures(params).ok().flatten().and_then(|c| c.get(2).map(|x| x.as_str().to_string())).unwrap_or_default();
                let email = re!(r"(?i)^mailto:").replace(val, "").trim().to_lowercase();
                organizer = json!({ "name": unesc(&cn), "email": cut(&email, 200) });
            }
            "ATTENDEE" => attendees += 1,
            _ => {}
        }
    }
    if !done || start.is_null() {
        return J::Null;
    }
    json!({ "summary": summary.unwrap_or_default(), "location": location.filter(|l| !l.is_empty()), "start": start, "end": end, "organizer": organizer, "attendees": attendees,
        "method": method, "cancelled": method.as_deref() == Some("CANCEL") || status.as_deref() == Some("CANCELLED") })
}
