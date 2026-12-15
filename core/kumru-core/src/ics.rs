// .ics (iCalendar) ekinden ilk etkinliğin özeti ve davete yanıt (METHOD:REPLY) metni. Tekrar kuralları açılmaz (src/ics.js).
use crate::util::{cut, str_num, J};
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

fn cn(params: &str) -> String {
    let c = fre!(r#"(?i)CN=("?)([^";:]*)\1"#).captures(params).ok().flatten().and_then(|c| c.get(2).map(|x| x.as_str().to_string())).unwrap_or_default();
    unesc(&c)
}
fn mailto(val: &str) -> String {
    cut(&re!(r"(?i)^mailto:").replace(val, "").trim().to_lowercase(), 200).to_string()
}
pub const MAX_ATTENDEES: usize = 50;

// Yinelenen etkinliğin tek örneği: yanıt yalnız o örneğe gider (RFC 5546). Değer ve TZID/VALUE parametreleri aynen korunur (src/ics.js).
fn recurrence(val: &str, params: &str) -> J {
    let value = val.trim();
    if !re!(r"^\d{8}(T\d{6}Z?)?$").is_match(value) {
        return J::Null;
    }
    let tzid = re!(r"(?i)TZID=([^;:\r\n]+)").captures(params).map(|c| cut(&c[1], 100).to_string());
    let typ = fre!(r"(?i)VALUE=(DATE|DATE-TIME)(?=;|$)").captures(params).ok().flatten().map(|c| c[1].to_uppercase());
    json!({ "value": value, "tzid": tzid, "value_type": typ })
}

/// -> {summary, location, start, end, organizer, attendees, attendee_list, uid, sequence, method, cancelled} ya da Null
pub fn parse_ics(text: &str) -> J {
    let text = re!(r"\r?\n[ \t]").replace_all(cut(text, 200000), "");
    let mut stack: Vec<String> = Vec::new();
    let (mut method, mut status): (Option<String>, Option<String>) = (None, None);
    let (mut summary, mut location, mut start, mut end, mut organizer) = (None, None, J::Null, J::Null, J::Null);
    let (mut attendees, mut done) = (0, false);
    let (mut list, mut uid, mut sequence, mut rid): (Vec<J>, Option<String>, i64, J) = (Vec::new(), None, 0, J::Null);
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
            "ORGANIZER" => organizer = json!({ "name": cn(params), "email": mailto(val) }),
            "RECURRENCE-ID" => rid = recurrence(val, params),
            "UID" => uid = Some(cut(val.trim(), 500).to_string()).filter(|u| !u.is_empty()),
            "SEQUENCE" => {
                let n = str_num(val.trim()).trunc();
                sequence = if n.is_nan() { 0 } else { n.clamp(0.0, 1e6) as i64 };
            }
            "ATTENDEE" => {
                attendees += 1;
                if list.len() < MAX_ATTENDEES {
                    let st = re!(r"(?i)PARTSTAT=([A-Za-z-]+)").captures(params).map(|c| c[1].to_lowercase()).unwrap_or_else(|| "needs-action".into());
                    list.push(json!({ "name": cn(params), "email": mailto(val), "status": st }));
                }
            }
            _ => {}
        }
    }
    if !done || start.is_null() {
        return J::Null;
    }
    json!({ "summary": summary.unwrap_or_default(), "location": location.filter(|l| !l.is_empty()), "start": start, "end": end, "organizer": organizer, "attendees": attendees,
        "attendee_list": list, "uid": uid, "sequence": sequence, "recurrence_id": rid, "method": method, "cancelled": method.as_deref() == Some("CANCEL") || status.as_deref() == Some("CANCELLED") })
}

fn ics_text(s: &str) -> String {
    s.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace("\r\n", "\\n").replace('\n', "\\n")
}
// RFC 5545 satır katlama (75 bayt). shortcut: ASCII olmayan satır (ör. Türkçe ad) katlanmaz; okuyucular uzun satırı çoğunlukla kabul eder.
fn fold(l: &str) -> String {
    if l.len() <= 75 || !l.is_ascii() {
        return l.to_string();
    }
    l.as_bytes().chunks(74).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("\r\n ")
}
pub fn partstat(response: &str) -> Option<&'static str> {
    Some(match response { "accepted" => "ACCEPTED", "tentative" => "TENTATIVE", "declined" => "DECLINED", _ => return None })
}

/// Davete yanıt (iTIP METHOD:REPLY, RFC 5546): yalnız UID, SEQUENCE, ORGANIZER ve yanıtlayan ATTENDEE. stamp: epoch ms.
pub fn reply_ics(cal: &J, name: &str, email: &str, response: &str, stamp: i64) -> String {
    let t = chrono::DateTime::from_timestamp_millis(stamp).unwrap_or_default().format("%Y%m%dT%H%M%SZ").to_string();
    let clean = |x: &str| x.replace(['\r', '\n', '"'], "");
    let mut lines = vec!["BEGIN:VCALENDAR".to_string(), "VERSION:2.0".into(), "PRODID:-//Kumru//Kumru//TR".into(), "METHOD:REPLY".into(), "BEGIN:VEVENT".into(),
        format!("UID:{}", clean(cal["uid"].as_str().unwrap_or(""))), format!("SEQUENCE:{}", cal["sequence"].as_i64().unwrap_or(0))];
    let r = &cal["recurrence_id"];
    if let Some(v) = r["value"].as_str() {
        let tz = r["tzid"].as_str().map(|z| format!(";TZID={}", clean(z))).unwrap_or_default();
        let vt = r["value_type"].as_str().map(|x| format!(";VALUE={x}")).unwrap_or_default();
        lines.push(format!("RECURRENCE-ID{tz}{vt}:{v}"));
    }
    lines.extend([format!("DTSTAMP:{t}"),
        format!("ORGANIZER:mailto:{}", clean(cal["organizer"]["email"].as_str().unwrap_or(""))),
        format!("ATTENDEE;PARTSTAT={}{}:mailto:{}", partstat(response).unwrap_or("NEEDS-ACTION"), if name.is_empty() { String::new() } else { format!(";CN=\"{}\"", clean(name)) }, clean(email))]);
    if let Some(sm) = cal["summary"].as_str().filter(|s| !s.is_empty()) {
        lines.push(format!("SUMMARY:{}", ics_text(sm)));
    }
    lines.extend(["END:VEVENT".into(), "END:VCALENDAR".into(), String::new()]);
    lines.iter().map(|l| fold(l)).collect::<Vec<_>>().join("\r\n")
}
