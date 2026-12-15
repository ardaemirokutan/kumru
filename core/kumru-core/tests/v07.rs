//! v0.7 motor (Node `test/unit/v07.test.js` karşılığı): önemli göndericiler (VIP), kişi kartı, takvim davetinin katılımcıları ve
//! davete yanıt (RSVP), sorguyla toplu eylem. Ağ yok: uçlar `routes::handle` ile doğrudan çağrılır.
use kumru_core::app::{App, AppOptions};
use kumru_core::db::{blob, exec, int, row};
use kumru_core::routes::{handle, Reply, Req};
use kumru_core::store::{Addr, NewAttachment, NewMessage};
use kumru_core::util::*;
use kumru_core::{ics, mail, settings, store};
use serde_json::json;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

fn setup() -> Arc<App> {
    let app = App::create(AppOptions { quiet: true, no_backends: true, ..Default::default() }).expect("uygulama");
    {
        let db = app.db();
        let a = json!({ "name": "Ben", "email": "ben@example.com", "provider": "other", "imap_host": "imap.example.com", "imap_port": 993, "imap_security": "tls",
            "smtp_host": "smtp.example.com", "smtp_port": 465, "smtp_security": "tls", "username": "ben@example.com", "password": "gizli" });
        kumru_core::accounts::insert_account(&app, &db, a.as_object().unwrap(), false).unwrap();
        for (id, role) in [(1, "inbox"), (2, "sent"), (3, "trash"), (4, "archive")] {
            exec(&db, "INSERT INTO folders (id, account_id, path, name, role) VALUES (?, 1, ?, ?, ?)", rusqlite::params![id, role, role, role]).unwrap();
        }
    }
    app
}
static UID: AtomicI64 = AtomicI64::new(1);
struct M<'a> {
    folder: i64,
    from: (&'a str, &'a str),
    to: Vec<&'a str>,
    subject: &'a str,
    ago: i64,
    newsletter: bool,
    ics: Option<String>,
}
impl Default for M<'_> {
    fn default() -> Self {
        M { folder: 1, from: ("Ali", "ali@example.net"), to: vec!["ben@example.com"], subject: "Konu", ago: 60_000, newsletter: false, ics: None }
    }
}
fn add(app: &App, m: M) -> i64 {
    let n = UID.fetch_add(1, Ordering::SeqCst);
    let mut headers = HashMap::new();
    if m.newsletter {
        headers.insert("list-unsubscribe".to_string(), "<https://liste.example.com/cik?u=1>".to_string());
        headers.insert("list-id".to_string(), "<liste.example.com>".to_string());
    }
    let nm = NewMessage {
        account_id: 1, folder_id: m.folder, uid: Some(n), msgid: Some(format!("<v07-{n}@example.net>")), subject: m.subject.into(),
        from: Addr { name: m.from.0.into(), email: m.from.1.into() }, to: m.to.iter().map(|e| Addr { name: String::new(), email: e.to_string() }).collect(),
        date: now_ms() - m.ago, text: "Merhaba".into(), headers,
        attachments: m.ics.map(|c| vec![NewAttachment { filename: "invite.ics".into(), mime: "text/calendar".into(), size: c.len() as i64, content: Some(c.into_bytes()), ..Default::default() }]).unwrap_or_default(),
        ..Default::default()
    };
    store::ingest(app, &app.db(), &nm).unwrap()
}
fn cat(app: &App, id: i64) -> String {
    row(&app.db(), "SELECT category FROM messages WHERE id = ?", [id]).unwrap().unwrap()["category"].as_str().unwrap().to_string()
}
fn patch(app: &App, v: J) -> Result<J, HttpError> {
    settings::patch(app, &app.db(), v.as_object().unwrap())
}
fn list(app: &App, pairs: &[(&str, &str)]) -> Vec<J> {
    let m: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    store::list_threads(app, &app.db(), &m).unwrap()["threads"].as_array().unwrap().clone()
}
fn subjects(app: &App, q: &str) -> Vec<String> {
    let mut v: Vec<String> = list(app, &[("box", "all"), ("q", q)]).iter().map(|t| t["subject"].as_str().unwrap().to_string()).collect();
    v.sort();
    v
}
async fn call(app: &Arc<App>, method: &str, path: &str, body: J) -> (u16, J) {
    let b = if body.is_null() { vec![] } else { body.to_string().into_bytes() };
    let rq = Req { method, path, query: vec![], body: &b, content_type: "application/json", origin: "http://127.0.0.1:7878".into(), loopback_base: None };
    match handle(app, &rq).await {
        Ok(Reply::Json(j)) => (200, j),
        Ok(Reply::Raw { .. }) => (200, J::Null),
        Err(e) => (e.status, json!({ "error": e.code, "message": e.message, "detail": e.detail })),
    }
}

const INVITE: &str = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:abc-123@takvim.example.com\r\nSEQUENCE:2\r\nDTSTART:20261220T100000Z\r\nSUMMARY:Veli\\, toplantısı\r\n\
ORGANIZER;CN=\"Selin Aydın\":mailto:Selin@Okul.example.com\r\nATTENDEE;CN=Ben;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ben@example.com\r\n\
ATTENDEE;PARTSTAT=accepted;CN=\"Can, Y\":MAILTO:can@example.net\r\nATTENDEE:mailto:d@example.net\r\nEND:VEVENT\r\nEND:VCALENDAR";

#[tokio::test]
async fn vip_ayar_sinif_isaret_arama_screener_bildirim() {
    let app = setup();
    let eski = add(&app, M { from: ("Bülten", "bulten@liste.example.com"), subject: "Eski bülten", newsletter: true, ..Default::default() });
    assert_eq!(cat(&app, eski), "newsletter");
    assert!(patch(&app, json!({ "vip_senders": ["adres-degil"] })).is_err());
    assert!(patch(&app, json!({ "vip_senders": "a@b.example" })).is_err());
    assert!(patch(&app, json!({ "vip_senders": (0..501).map(|i| format!("k{i}@example.com")).collect::<Vec<_>>() })).is_err());
    let s = patch(&app, json!({ "vip_senders": [" Bulten@Liste.example.com ", "bulten@liste.example.com"] })).unwrap();
    assert_eq!(s["vip_senders"], json!(["bulten@liste.example.com"]));
    assert_eq!(cat(&app, eski), "important", "listeye eklenince eski postası da Önemli");
    let yeni = add(&app, M { from: ("Bülten", "bulten@liste.example.com"), subject: "Yeni bülten", newsletter: true, ..Default::default() });
    assert_eq!(cat(&app, yeni), "important");
    add(&app, M { from: ("Can", "can@example.net"), subject: "Sıradan", ..Default::default() });
    let mut v: Vec<(String, bool)> = list(&app, &[("box", "all")]).iter().map(|t| (t["subject"].as_str().unwrap().to_string(), t["vip"].as_bool().unwrap())).collect();
    v.sort();
    assert_eq!(v, [("Eski bülten".to_string(), true), ("Sıradan".to_string(), false), ("Yeni bülten".to_string(), true)]);
    assert_eq!(subjects(&app, "is:vip"), ["Eski bülten", "Yeni bülten"]);
    assert_eq!(subjects(&app, "is:önemli bulten yeni"), ["Yeni bülten"]);

    let screen = |id: i64| row(&app.db(), "SELECT screen FROM messages WHERE id = ?", [id]).unwrap().unwrap()["screen"].clone();
    // Onay bekleyen ve engellenen göndericiler VIP'e eklenince: bekleyen serbest kalır, engelli engelli kalır.
    patch(&app, json!({ "screener": true, "screener_since": 0 })).unwrap();
    let bekleyen = add(&app, M { from: ("Bekleyen", "bekleyen@example.org"), subject: "Onay bekliyor", ..Default::default() });
    let engelli = add(&app, M { from: ("Engelli", "engelli@example.org"), subject: "Engelli", ..Default::default() });
    exec(&app.db(), "UPDATE messages SET screen = 'blocked' WHERE id = ?", [engelli]).unwrap();
    assert_eq!(screen(bekleyen), json!("pending"));
    patch(&app, json!({ "vip_senders": ["bulten@liste.example.com", "bekleyen@example.org", "engelli@example.org"] })).unwrap();
    assert_eq!((screen(bekleyen), screen(engelli)), (J::Null, json!("blocked")));
    // Sonradan eklenen okul alan adı VIP'in postalarını Okul'a taşımaz.
    let okul_vip = add(&app, M { from: ("Öğretmen", "ogretmen@okul.example.com"), subject: "Okul VIP", ..Default::default() });
    let okul_diger = add(&app, M { from: ("Müdür", "mudur@okul.example.com"), subject: "Okul diğer", ..Default::default() });
    patch(&app, json!({ "vip_senders": ["bulten@liste.example.com", "ogretmen@okul.example.com"] })).unwrap();
    patch(&app, json!({ "school_domains": ["okul.example.com"] })).unwrap();
    assert_eq!((cat(&app, okul_vip), cat(&app, okul_diger)), ("important".to_string(), "school".to_string()));
    patch(&app, json!({ "screener": false, "school_domains": [] })).unwrap();

    // Screener açıkken ilk kez yazan VIP onay beklemez.
    patch(&app, json!({ "screener": true, "screener_since": 0, "vip_senders": ["bulten@liste.example.com", "yeni@example.org"] })).unwrap();
    let a = add(&app, M { from: ("Yeni", "yeni@example.org"), subject: "Merhaba", ..Default::default() });
    let b = add(&app, M { from: ("Yabancı", "yabanci@example.org"), subject: "Selam", ..Default::default() });
    assert_eq!((screen(a), screen(b)), (J::Null, json!("pending")));
    patch(&app, json!({ "screener": false })).unwrap();

    // Bildirim: 'vip' kapsamında yalnız VIP; diğer kapsamlarda kullanıcı kuralı kategoriyi değiştirse de bildirilir; 'off' hiç.
    let mut rx = app.subscribe();
    let got = |rx: &mut tokio::sync::broadcast::Receiver<Arc<(String, String)>>| {
        let mut out = Vec::new();
        while let Ok(e) = rx.try_recv() {
            if e.0 == "new_mail" {
                out.push(serde_json::from_str::<J>(&e.1).unwrap()["subject"].as_str().unwrap().to_string());
            }
        }
        out
    };
    patch(&app, json!({ "notify_scope": "vip" })).unwrap();
    for (from, subject) in [(("Elif", "elif@example.net"), "Önemli ama VIP değil"), (("Bülten", "bulten@liste.example.com"), "VIP 1")] {
        let id = add(&app, M { from, subject, newsletter: from.1.starts_with("bulten"), ..Default::default() });
        mail::on_new_inbox_message(&app, id, true).await.unwrap();
    }
    assert_eq!(got(&mut rx), ["VIP 1"]);
    exec(&app.db(), "INSERT INTO rules (description, rule, created_at, position) VALUES ('bülten', ?, 0, 1)", [json!({ "match": { "from": "bulten@liste.example.com" }, "category": "newsletter" }).to_string()]).unwrap();
    patch(&app, json!({ "notify_scope": "approved" })).unwrap();
    let k = add(&app, M { from: ("Bülten", "bulten@liste.example.com"), subject: "VIP 2 (kural)", newsletter: true, ..Default::default() });
    assert_eq!(cat(&app, k), "newsletter", "kullanıcı kuralı VIP sınıfından üstün");
    mail::on_new_inbox_message(&app, k, true).await.unwrap();
    assert_eq!(got(&mut rx), ["VIP 2 (kural)"]);
    patch(&app, json!({ "notify_scope": "off" })).unwrap();
    let o = add(&app, M { from: ("Bülten", "bulten@liste.example.com"), subject: "VIP kapalı", newsletter: true, ..Default::default() });
    mail::on_new_inbox_message(&app, o, true).await.unwrap();
    assert!(got(&mut rx).is_empty());
}

#[tokio::test]
async fn kisi_karti() {
    let app = setup();
    const DAY: i64 = 86_400_000;
    add(&app, M { from: ("Elif Kaya", "elif@example.net"), subject: "Bir", ago: 5 * DAY, ..Default::default() });
    add(&app, M { from: ("Elif", "elif@example.net"), subject: "İki", ago: 2 * DAY, ..Default::default() });
    add(&app, M { folder: 3, from: ("Elif", "elif@example.net"), subject: "Çöpte", ago: DAY, ..Default::default() });
    add(&app, M { folder: 2, from: ("Ben", "ben@example.com"), to: vec!["can@example.net", "elif@example.net"], subject: "Gönderdim", ago: 3 * DAY, ..Default::default() });
    add(&app, M { folder: 2, from: ("Ben", "ben@example.com"), to: vec!["elifx@example.net"], subject: "Başkası", ..Default::default() });
    patch(&app, json!({ "vip_senders": ["elif@example.net"] })).unwrap();
    let (st, r) = call(&app, "GET", "/api/contacts/ELIF%40example.net", J::Null).await;
    assert_eq!(st, 200);
    let c = &r["contact"];
    assert_eq!((c["email"].clone(), c["name"].clone(), c["vip"].clone(), c["sender_status"].clone(), c["images"].clone(), c["received"].clone(), c["sent"].clone()),
        (json!("elif@example.net"), json!("Elif"), json!(true), J::Null, json!(false), json!(2), json!(1)));
    let near = |v: &J, ago: i64| (v.as_i64().unwrap() - (now_ms() - ago)).abs() < 5000;
    assert!(near(&c["first_date"], 5 * DAY) && near(&c["last_received"], 2 * DAY) && near(&c["last_sent"], 3 * DAY));
    assert_eq!(call(&app, "GET", "/api/contacts/kimse%40example.org", J::Null).await.0, 404);
    assert_eq!(call(&app, "POST", "/api/senders/block", json!({ "email": "can@example.net", "blocked": true })).await.0, 200);
    let can = call(&app, "GET", "/api/contacts/can%40example.net", J::Null).await.1["contact"].clone();
    assert_eq!((can["received"].clone(), can["sent"].clone(), can["sender_status"].clone(), can["vip"].clone(), can["name"].clone()), (json!(0), json!(1), json!("blocked"), json!(false), json!("")));
}

#[test]
fn ics_katilimcilar_uid_sequence_ve_yanit_metni() {
    let c = ics::parse_ics(INVITE);
    assert_eq!(c["attendee_list"], json!([{ "name": "Ben", "email": "ben@example.com", "status": "needs-action" }, { "name": "Can, Y", "email": "can@example.net", "status": "accepted" },
        { "name": "", "email": "d@example.net", "status": "needs-action" }]));
    assert_eq!((c["attendees"].clone(), c["uid"].clone(), c["sequence"].clone()), (json!(3), json!("abc-123@takvim.example.com"), json!(2)));
    let mut many = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261220\n".to_string();
    for i in 0..60 {
        many.push_str(&format!("ATTENDEE:mailto:k{i}@example.com\n"));
    }
    many.push_str("SEQUENCE:x\nEND:VEVENT\nEND:VCALENDAR");
    let m = ics::parse_ics(&many);
    assert_eq!((m["attendees"].clone(), m["attendee_list"].as_array().unwrap().len(), m["sequence"].clone(), m["uid"].clone()), (json!(60), 50, json!(0), J::Null));
    let mut long = c.clone();
    long["uid"] = json!("u".repeat(100));
    let stamp = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap().and_hms_opt(8, 30, 5).unwrap().and_utc().timestamp_millis();
    let r = ics::reply_ics(&long, "Ben", "ben@example.com", "declined", stamp);
    for want in ["\r\nMETHOD:REPLY\r\n", "\r\nDTSTAMP:20261215T083005Z\r\n", "\r\nATTENDEE;PARTSTAT=DECLINED;CN=\"Ben\":mailto:ben@example.com\r\n", "\r\nSUMMARY:Veli\\, toplantısı\r\n"] {
        assert!(r.contains(want), "{want}");
    }
    assert!(r.split("\r\n").all(|l| l.len() <= 75 || !l.is_ascii()), "uzun ASCII satır katlanır");
    // Yinelenen etkinliğin tek örneği: RECURRENCE-ID (TZID/VALUE ile) korunur ve yanıta yazılır; yoksa yanıtta da yok.
    assert_eq!(c["recurrence_id"], J::Null);
    assert!(!r.contains("RECURRENCE-ID"));
    let occ = ics::parse_ics(&INVITE.replace("SEQUENCE:2", "SEQUENCE:2\r\nRECURRENCE-ID;TZID=Europe/Istanbul:20261227T100000"));
    assert_eq!(occ["recurrence_id"], json!({ "value": "20261227T100000", "tzid": "Europe/Istanbul", "value_type": null }));
    assert!(ics::reply_ics(&occ, "Ben", "ben@example.com", "accepted", 0).contains("\r\nSEQUENCE:2\r\nRECURRENCE-ID;TZID=Europe/Istanbul:20261227T100000\r\n"));
    let day = ics::parse_ics(&INVITE.replace("SEQUENCE:2", "RECURRENCE-ID;VALUE=DATE:20261227"));
    assert_eq!(day["recurrence_id"], json!({ "value": "20261227", "tzid": null, "value_type": "DATE" }));
    assert!(ics::reply_ics(&day, "", "ben@example.com", "declined", 0).contains("\r\nRECURRENCE-ID;VALUE=DATE:20261227\r\n"));
    assert_eq!(ics::parse_ics(&INVITE.replace("SEQUENCE:2", "RECURRENCE-ID:yarın\r\nX:1"))["recurrence_id"], J::Null);
    assert!(r.replace("\r\n ", "").contains(&format!("\r\nUID:{}\r\n", "u".repeat(100))));
}

#[tokio::test]
async fn davete_yanit_kuyruk_geri_alma_ve_hatalar() {
    let app = setup();
    let id = add(&app, M { from: ("Selin", "selin@okul.example.com"), subject: "Davet: Veli toplantısı", ics: Some(INVITE.into()), ..Default::default() });
    let plain = add(&app, M { subject: "Davetsiz", ..Default::default() });
    let cancelled = add(&app, M { subject: "İptal", ics: Some(INVITE.replace("METHOD:REQUEST", "METHOD:CANCEL")), ..Default::default() });
    let nouid = add(&app, M { subject: "UID yok", ics: Some(INVITE.replace("UID:abc-123@takvim.example.com\r\n", "")), ..Default::default() });
    let tid = int(&app.db(), "SELECT thread_id n FROM messages WHERE id = ?", [id]).unwrap();
    let det = call(&app, "GET", &format!("/api/threads/{tid}"), J::Null).await.1;
    assert_eq!(det["messages"][0]["calendar"]["attendee_list"].as_array().unwrap().len(), 3);

    for response in [json!("evet"), json!("constructor"), json!(1), json!(["accepted"]), J::Null] {
        assert_eq!(call(&app, "POST", "/api/calendar/respond", json!({ "message_id": id, "response": response })).await.0, 400, "{response}");
    }
    assert_eq!(call(&app, "POST", "/api/calendar/respond", json!({ "message_id": 99999, "response": "accepted" })).await.0, 404);
    for m in [plain, cancelled, nouid] {
        assert_eq!(call(&app, "POST", "/api/calendar/respond", json!({ "message_id": m, "response": "accepted" })).await.1["error"], "no_invite");
    }
    let (st, r) = call(&app, "POST", "/api/calendar/respond", json!({ "message_id": id, "response": "tentative" })).await;
    assert_eq!(st, 200);
    assert_eq!((r["ok"].clone(), r["response"].clone(), r["to"].clone(), r["subject"].clone()), (json!(true), json!("tentative"), json!("selin@okul.example.com"), json!("Belki: Veli, toplantısı")));
    let ob = call(&app, "GET", "/api/outbox", J::Null).await.1["outbox"].clone();
    assert_eq!((ob[0]["subject"].clone(), ob[0]["to"][0]["email"].clone(), ob[0]["attachment_files"][0]["filename"].clone(), ob[0]["attachment_files"][0]["mime"].clone()),
        (json!("Belki: Veli, toplantısı"), json!("selin@okul.example.com"), json!("invite.ics"), json!("text/calendar; method=REPLY")));
    let up = ob[0]["attachment_files"][0]["id"].as_i64().unwrap();
    let ics = String::from_utf8(blob(&app.db(), "SELECT content FROM uploads WHERE id = ?", [up]).unwrap().unwrap()).unwrap();
    assert!(ics.contains("METHOD:REPLY") && ics.contains("UID:abc-123@takvim.example.com\r\nSEQUENCE:2\r\n"));
    assert!(ics.contains("ORGANIZER:mailto:selin@okul.example.com\r\nATTENDEE;PARTSTAT=TENTATIVE;CN=\"Ben\":mailto:ben@example.com\r\n"));
    let (_, undo) = call(&app, "DELETE", &format!("/api/outbox/{}", r["outbox_id"]), J::Null).await;
    assert_eq!(undo["ok"], json!(true));
    assert_eq!(call(&app, "GET", "/api/drafts", J::Null).await.1["drafts"][0]["attachment_files"][0]["filename"], "invite.ics");
    patch(&app, json!({ "language": "en" })).unwrap();
    assert_eq!(call(&app, "POST", "/api/calendar/respond", json!({ "message_id": id, "response": "accepted" })).await.1["subject"], "Accepted: Veli, toplantısı");
}

#[tokio::test]
async fn sorguyla_toplu_eylem() {
    let app = setup();
    let mut b = Vec::new();
    for i in 0..3 {
        b.push(add(&app, M { from: ("Bülten", &format!("b{i}@liste.example.com")), subject: "Bülten", newsletter: true, ..Default::default() }));
    }
    let elif = add(&app, M { from: ("Elif", "elif@example.net"), subject: "Önemli", ..Default::default() });
    assert_eq!(cat(&app, b[0]), "newsletter");
    // Arka uç yok (no_backends): uid'siz postalara eylem yalnız yerelde uygulanır.
    exec(&app.db(), "UPDATE messages SET uid = NULL", []).unwrap();
    // Devam imleci: listeden düşürmeyen eylemde (okundu) de kalanlara ilerler, tekrar seçmez.
    let q = json!({ "box": "inbox", "tab": "newsletter" });
    let (i1, c1) = store::thread_ids_for(&app, &app.db(), &q, 2, &J::Null).unwrap();
    assert_eq!(i1.len(), 2);
    let (i2, c2) = store::thread_ids_for(&app, &app.db(), &q, 2, &json!(c1.clone().unwrap())).unwrap();
    assert_eq!((i2.len(), c2), (1, None));
    assert_eq!(i1.iter().chain(&i2).collect::<std::collections::HashSet<_>>().len(), 3);
    assert_eq!(store::thread_ids_for(&app, &app.db(), &q, 3, &J::Null).unwrap().1, None);
    assert!(store::thread_ids_for(&app, &app.db(), &q, 2, &json!(5)).is_err());
    let seen = |id: i64| int(&app.db(), "SELECT seen n FROM messages WHERE id = ?", [id]).unwrap();
    let (st, r) = call(&app, "POST", "/api/actions", json!({ "action": "read", "query": { "box": "inbox", "tab": "newsletter" } })).await;
    assert_eq!(r["ok"], json!(true), "{r}");
    assert_eq!(st, 200);
    assert_eq!((r["affected"].clone(), r["more"].clone(), r["next_cursor"].clone(), r["undo_token"].is_string()), (json!(3), json!(false), J::Null, true));
    assert_eq!(call(&app, "POST", "/api/actions", json!({ "action": "read", "query": q, "cursor": c1 })).await.1["affected"], json!(1), "imleç uçtan da geçer");
    assert_eq!((b.iter().map(|i| seen(*i)).collect::<Vec<_>>(), seen(elif)), (vec![1, 1, 1], 0));
    call(&app, "POST", "/api/undo", json!({ "token": r["undo_token"] })).await;
    assert_eq!(b.iter().map(|i| seen(*i)).collect::<Vec<_>>(), vec![0, 0, 0]);
    let a = call(&app, "POST", "/api/actions", json!({ "action": "archive", "query": { "box": "all", "q": "from:elif" } })).await.1;
    assert_eq!(a["affected"], json!(1));
    assert_eq!(int(&app.db(), "SELECT folder_id n FROM messages WHERE id = ?", [elif]).unwrap(), 4);
    // Taşıma: query.folder_id kaynak, üstteki folder_id hedef.
    let mv = call(&app, "POST", "/api/actions", json!({ "action": "move", "query": { "box": "inbox", "tab": "newsletter" }, "folder_id": 3 })).await.1;
    assert_eq!(mv["affected"], json!(3), "{mv}");
    assert_eq!(b.iter().map(|i| int(&app.db(), "SELECT folder_id n FROM messages WHERE id = ?", [*i]).unwrap()).collect::<Vec<_>>(), vec![3, 3, 3]);
    assert_eq!(call(&app, "POST", "/api/actions", json!({ "action": "read", "query": { "box": "inbox", "q": "yokböylebirşey" } })).await.1,
        json!({ "ok": true, "affected": 0, "undo_token": null, "more": false, "next_cursor": null }));
    for body in [json!({ "action": "read", "query": { "box": "inbox" }, "thread_ids": [1] }), json!({ "action": "sil", "query": { "box": "inbox" } }),
        json!({ "action": "read", "query": "inbox" }), json!({ "action": "read", "query": { "box": "yok" } })] {
        assert_eq!(call(&app, "POST", "/api/actions", body.clone()).await.0, 400, "{body}");
    }
}
