// Posta işlemleri: bayraklar, taşıma (arşiv/çöp/spam), geri alma, erteleme, screener, abonelikten çıkma. Node karşılığı: src/mail.js.
// Demo'da her şey yereldir. Demo dışında sunucudaki postaya (uid'i olan) dokunan işlem önce hesabın IMAP arka ucuna uygulanır.
use crate::app::{App, Prior};
use crate::backend::Fail;
use crate::classify::{rule_matches, RuleView};
use crate::db::*;
use crate::store::{my_emails, recipients, screen_for, user_rules};
use crate::unsubscribe::parse_list_unsubscribe;
use crate::util::*;
use crate::{re, settings};
use rusqlite::types::Value as Sql;
use rusqlite::{params, params_from_iter, Connection};
use kumru_mail::{transfer_for, Role, Transfer};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

pub const ACTIONS: [&str; 10] = ["read", "unread", "star", "unstar", "archive", "trash", "spam", "not_spam", "inbox", "move"];
/// Tek istekte işlenebilecek kimlik sayısı (toplu işlem sınırı).
pub const MAX_IDS: usize = 1000;

pub fn folder_by_role(db: &Connection, account_id: i64, role: &str) -> Res<Option<Obj>> {
    row(db, "SELECT * FROM folders WHERE account_id = ? AND role = ? ORDER BY id LIMIT 1", params![account_id, role])
}

// Sunucuda bu roldeki klasör yoksa (yalın IMAP sunucuları) standart adla oluşturulur.
pub async fn ensure_role_folder(app: &Arc<App>, account_id: i64, role: &str) -> Res<Obj> {
    if let Some(f) = folder_by_role(&app.db(), account_id, role)? {
        return Ok(f);
    }
    let name = match role { "archive" => "Archive", "sent" => "Sent", "trash" => "Trash", "spam" => "Junk", _ => return Err(err(409, "folder_missing", format!("Bu hesapta \"{role}\" klasörü yok"))) };
    let path = match app.backend(account_id) {
        Some(b) => b.client(app).await.map_err(Fail::http)?.create_folder(name).await.map_err(|e| Fail::from(e).http())?,
        None => name.to_string(),
    };
    let db = app.db();
    exec(&db, "INSERT INTO folders (account_id, path, name, role) VALUES (?, ?, ?, ?)
    ON CONFLICT(account_id, path) DO UPDATE SET role = excluded.role", params![account_id, path, name, role])?;
    folder_by_role(&db, account_id, role)?.ok_or_else(|| internal("klasör oluşturulamadı"))
}

pub fn id_list(v: &J, name: &str) -> Res<Vec<i64>> {
    if v.is_null() {
        return Ok(vec![]);
    }
    let ids: Option<Vec<i64>> = v.as_array().and_then(|a| a.iter().map(safe_int).collect());
    let ids = ids.ok_or_else(|| bad(format!("{name} tam sayı dizisi olmalı")))?;
    if ids.len() > MAX_IDS {
        return Err(err(400, "too_many_ids", format!("{name} en çok {MAX_IDS} kimlik içerebilir")));
    }
    Ok(ids)
}

fn rows_for(db: &Connection, list: &[i64]) -> Res<Vec<Obj>> {
    let mut out = Vec::new();
    for part in list.chunks(500) { // SQLite değişken sınırının altında kalmak için dilimle
        out.extend(rows(db, &format!("SELECT m.id, m.thread_id, m.msgid, m.account_id, m.folder_id, m.uid, m.seen, m.flagged, m.snoozed_until, m.category, m.category_source, f.role, f.path
      FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id IN ({})", ph(part.len())), params_from_iter(part.iter()))?);
    }
    Ok(out)
}
fn resolve_messages(db: &Connection, message_ids: &J, thread_ids: &J) -> Res<Vec<Obj>> {
    let mut ids = id_list(message_ids, "message_ids")?;
    for t in id_list(thread_ids, "thread_ids")? {
        for r in rows(db, "SELECT id FROM messages WHERE thread_id = ?", [t])? {
            ids.push(gi(&r, "id"));
        }
    }
    let mut seen = std::collections::HashSet::new();
    ids.retain(|i| seen.insert(*i));
    if ids.is_empty() { Ok(vec![]) } else { rows_for(db, &ids) }
}
fn prior_of(msgs: &[Obj]) -> Vec<Prior> {
    msgs.iter().map(|m| Prior { id: gi(m, "id"), folder_id: gi(m, "folder_id"), seen: gi(m, "seen"), flagged: gi(m, "flagged"), snoozed_until: gio(m, "snoozed_until"),
        category: gs(m, "category").into(), category_source: gs(m, "category_source").into() }).collect()
}
fn thread_ids(msgs: &[Obj]) -> Vec<i64> {
    let mut t: Vec<i64> = Vec::new();
    for m in msgs {
        if !t.contains(&gi(m, "thread_id")) {
            t.push(gi(m, "thread_id"));
        }
    }
    t
}
/// Postaları klasörlerine göre öbekler (sıra korunur). -> (klasör kimliği, o klasördeki postalar)
fn by_folder<'a>(msgs: &[&'a Obj]) -> Vec<(i64, Vec<&'a Obj>)> {
    let mut out: Vec<(i64, Vec<&Obj>)> = Vec::new();
    for m in msgs {
        let f = gi(m, "folder_id");
        match out.iter_mut().find(|g| g.0 == f) {
            Some(g) => g.1.push(m),
            None => out.push((f, vec![m])),
        }
    }
    out
}
fn uids_of(group: &[&Obj]) -> Vec<u32> {
    group.iter().filter_map(|m| gio(m, "uid")).map(|u| u as u32).collect()
}

// Her uzak değişiklik önce hesabın arka ucundan (IMAP) geçer, sonra yerel veritabanına yazılır. Bağlantı kilidi yerel yazım
// bitene dek tutulur: araya giren eşitleme yarım durumu görmez. Demo'da arka uç yoktur (yalnız yerel).
async fn set_flags(app: &Arc<App>, msgs: &[&Obj], seen: Option<bool>, flagged: Option<bool>) -> Res<()> {
    for (folder_id, group) in by_folder(msgs) {
        let uids = uids_of(&group);
        let folder = row(&app.db(), "SELECT * FROM folders WHERE id = ?", [folder_id])?.unwrap_or_default();
        let backend = app.backend(gi(&folder, "account_id")).filter(|_| !uids.is_empty());
        let mut _held = None;
        if let Some(b) = &backend {
            let mut c = b.client(app).await.map_err(Fail::http)?;
            c.set_flags(gs(&folder, "path"), &uids, seen, flagged).await.map_err(|e| Fail::from(e).http())?;
            _held = Some(c);
        }
        let db = app.db();
        tx(&db, || {
            for m in &group {
                if let Some(v) = seen { exec(&db, "UPDATE messages SET seen = ? WHERE id = ?", params![v, gi(m, "id")])?; }
                if let Some(v) = flagged { exec(&db, "UPDATE messages SET flagged = ? WHERE id = ?", params![v, gi(m, "id")])?; }
            }
            Ok(())
        })?;
    }
    Ok(())
}

async fn move_to(app: &Arc<App>, msgs: &[&Obj], dest: &Obj) -> Res<()> {
    let dest_id = gi(dest, "id");
    let moving: Vec<&Obj> = msgs.iter().filter(|m| gi(m, "folder_id") != dest_id).copied().collect();
    for (folder_id, group) in by_folder(&moving) {
        let uids = uids_of(&group);
        let (folder, gmail) = {
            let db = app.db();
            let folder = row(&db, "SELECT * FROM folders WHERE id = ?", [folder_id])?.unwrap_or_default();
            let gmail = int(&db, "SELECT is_gmail n FROM accounts WHERE id = ?", [gi(&folder, "account_id")])? != 0;
            (folder, gmail)
        };
        let backend = app.backend(gi(&folder, "account_id")).filter(|_| !uids.is_empty());
        // eski uid -> yeni uid; sunucu UIDPLUS vermezse boş (yeni uid sonraki eşitlemede Message-ID ile eşlenir).
        let mut map: HashMap<u32, u32> = HashMap::new();
        let mut _held = None;
        if let Some(b) = &backend {
            let mut c = b.client(app).await.map_err(Fail::http)?;
            // Gmail "Tüm Postalar"dan başka hedefe taşımak etiket eklemektir: COPY (kumru-mail transfer_for).
            let how = transfer_for(gmail, Role::parse(gs(&folder, "role")), Role::parse(gs(dest, "role")));
            let r = if how == Transfer::Copy { c.copy_messages(gs(&folder, "path"), &uids, gs(dest, "path")).await } else { c.move_messages(gs(&folder, "path"), &uids, gs(dest, "path")).await };
            map = r.map_err(|e| Fail::from(e).http())?;
            _held = Some(c);
        }
        let db = app.db();
        tx(&db, || {
            for m in &group {
                let uid = gio(m, "uid").and_then(|u| map.get(&(u as u32)).copied());
                exec(&db, "UPDATE messages SET folder_id = ?, uid = ?, snoozed_until = NULL, woke_at = NULL WHERE id = ?", params![dest_id, uid, gi(m, "id")])?;
                if uid.is_none() {
                    exec(&db, "INSERT OR IGNORE INTO moved_no_uid (message_id) VALUES (?)", [gi(m, "id")])?;
                }
            }
            Ok(())
        })?;
    }
    Ok(())
}

fn remember(app: &App, prior: Vec<Prior>) -> String {
    let token = b64url(&random(9));
    let mut u = app.undo.guard();
    u.push((token.clone(), now_ms(), prior));
    while u.first().is_some_and(|e| now_ms() - e.1 > 30 * 60 * 1000) || u.len() > 100 {
        u.remove(0);
    }
    token
}

pub struct ActOpts {
    /// olay yayma
    pub silent: bool,
    /// geri alma jetonu üretme
    pub no_undo: bool,
}
pub const LOUD: ActOpts = ActOpts { silent: false, no_undo: false };
const QUIET: ActOpts = ActOpts { silent: true, no_undo: true };

pub async fn apply_action(app: &Arc<App>, body: &Obj, o: &ActOpts) -> Res<J> {
    let action = gs(body, "action");
    if !ACTIONS.contains(&action) {
        return Err(bad("geçersiz action"));
    }
    // Eylemler hesap başına sıraya girer: aynı postaya eşzamanlı iki taşıma (arşiv + çöp) bayat klasör/uid ile çalışmasın
    // (ikinci taşıma sunucuda boşa gider, yerelde uid'siz hayalet kalırdı); bir hesabın yavaş taşıması başkasını bekletmesin.
    // Postalar kilit alındıktan sonra yeniden okunur (posta hesap değiştirmez).
    let accounts = resolve_messages(&app.db(), g(body, "message_ids"), g(body, "thread_ids")).map(|m| m.iter().map(|r| gi(r, "account_id")).collect()).unwrap_or_default();
    let _sira = app.lock_accounts(accounts).await;
    let msgs = resolve_messages(&app.db(), g(body, "message_ids"), g(body, "thread_ids"))?;
    if msgs.is_empty() {
        return Err(bad("message_ids ya da thread_ids gerekli"));
    }
    let prior = prior_of(&msgs);
    let all: Vec<&Obj> = msgs.iter().collect();
    match action {
        "read" | "unread" => set_flags(app, &all, Some(action == "read"), None).await?,
        "star" | "unstar" => set_flags(app, &all, None, Some(action == "star")).await?,
        _ => {
            let mut accounts: Vec<i64> = Vec::new();
            for m in &msgs {
                if !accounts.contains(&gi(m, "account_id")) {
                    accounts.push(gi(m, "account_id"));
                }
            }
            for acc in accounts {
                let group: Vec<&Obj> = msgs.iter().filter(|m| gi(m, "account_id") == acc).collect();
                let role = |m: &&Obj| gs(m, "role").to_string();
                let (target, subset): (Obj, Vec<&Obj>) = match action {
                    "archive" => (ensure_role_folder(app, acc, "archive").await?, group.iter().filter(|m| role(m) == "inbox").copied().collect()),
                    "trash" => (ensure_role_folder(app, acc, "trash").await?, group.iter().filter(|m| role(m) != "trash").copied().collect()),
                    "spam" => (ensure_role_folder(app, acc, "spam").await?, group.iter().filter(|m| !["sent", "drafts", "spam"].contains(&role(m).as_str())).copied().collect()),
                    "not_spam" | "inbox" => (ensure_role_folder(app, acc, "inbox").await?, group.iter().filter(|m| role(m) != "sent" && role(m) != "inbox").copied().collect()),
                    _ => {
                        let fid = safe_int(g(body, "folder_id"));
                        let t = match fid { Some(f) => row(&app.db(), "SELECT * FROM folders WHERE id = ? AND account_id = ?", [f, acc])?, None => None };
                        (t.ok_or_else(|| bad("folder_id bu hesaba ait değil"))?, group.clone())
                    }
                };
                move_to(app, &subset, &target).await?;
            }
        }
    }
    let tids = thread_ids(&msgs);
    let db = app.db();
    // Kullanıcı konuşmayı elden çıkardıysa "yanıt gelmedi" hatırlatması da kapanır.
    if ["archive", "trash", "spam"].contains(&action) {
        for t in &tids {
            exec(&db, "UPDATE threads SET reminded_at = NULL WHERE id = ?", [t])?;
        }
    }
    if !o.silent {
        app.emit(&db, "mail", json!({ "thread_ids": tids }));
    }
    // Gmail'de aynı postanın etiket kopyaları (kendine gönderilen: Gelen + Gönderilenler) tek posta sayılır.
    let affected = msgs.iter().map(|m| match gs(m, "msgid") { "" => format!("#{}", gi(m, "id")), g => g.to_string() }).collect::<std::collections::HashSet<_>>().len();
    Ok(json!({ "ok": true, "affected": affected, "undo_token": if o.no_undo { J::Null } else { json!(remember(app, prior)) } }))
}

/// Kategoriyi elle değiştirir (toplu); geri alınabilir.
pub fn categorize(app: &App, db: &Connection, thread_ids_: &J, category: &str) -> Res<J> {
    let msgs = resolve_messages(db, &J::Null, thread_ids_)?;
    if msgs.is_empty() {
        return Err(bad("thread_ids gerekli"));
    }
    tx(db, || {
        for m in &msgs {
            exec(db, "UPDATE messages SET category = ?, category_source = 'user' WHERE id = ?", params![category, gi(m, "id")])?;
        }
        Ok(())
    })?;
    app.emit(db, "mail", json!({ "thread_ids": thread_ids(&msgs) }));
    Ok(json!({ "ok": true, "undo_token": remember(app, prior_of(&msgs)) }))
}

/// Konuşmayı sessize al: gelen kutusundaki postaları arşivlenir, sonraki yanıtlar gelen kutusuna düşmeden arşivlenir.
pub async fn mute_threads(app: &Arc<App>, body: &Obj) -> Res<J> {
    let ids = id_list(g(body, "thread_ids"), "thread_ids")?;
    if ids.is_empty() {
        return Err(bad("thread_ids gerekli"));
    }
    let muted = match body.get("muted") { None => true, Some(J::Bool(b)) => *b, Some(_) => return Err(bad("muted true/false olmalı")) };
    let in_inbox = {
        let db = app.db();
        for t in &ids {
            exec(&db, "UPDATE threads SET muted = ? WHERE id = ?", params![muted, t])?;
        }
        exists(&db, &format!("SELECT 1 FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'inbox' AND m.thread_id IN ({})", ph(ids.len())), params_from_iter(ids.iter()))?
    };
    let mut undo = J::Null;
    if muted && in_inbox {
        let mut b = Obj::new();
        b.insert("action".into(), json!("archive"));
        b.insert("thread_ids".into(), json!(ids));
        undo = apply_action(app, &b, &ActOpts { silent: true, no_undo: false }).await?["undo_token"].clone();
    }
    app.emit(&app.db(), "mail", json!({ "thread_ids": ids }));
    Ok(json!({ "ok": true, "undo_token": undo }))
}

fn act(action: &str, id: i64) -> Obj {
    json!({ "action": action, "message_ids": [id] }).as_object().cloned().unwrap_or_default()
}

/// "SS:DD-SS:DD" sessiz aralığında mı (gece yarısını aşabilir). tz_offset: JS getTimezoneOffset kuralı (Türkiye -180).
pub fn in_quiet_hours(spec: &str, tz_offset: i64, now: i64) -> bool {
    let min = |x: &str| x.get(..2).and_then(|h| h.parse::<i64>().ok()).zip(x.get(3..5).and_then(|m| m.parse::<i64>().ok())).map(|(h, m)| h * 60 + m);
    let Some((s, e)) = spec.split_once('-').and_then(|(a, b)| min(a).zip(min(b))) else { return false };
    let t = (now.div_euclid(60_000) - tz_offset).rem_euclid(1440);
    if s < e { t >= s && t < e } else { s > e && (t >= s || t < e) }
}

/// Aynı konuşmadan bu süre içinde art arda gelen postalar tek bildirim (her yeni posta süreyi uzatır).
pub const GROUP_MS: i64 = 10 * 60 * 1000;

/// Bildirim kuralları (notify_scope, quiet_hours, konuşma toplama); tarayıcı (new_mail) ve telefon (push) için ortak.
/// Gelen kutusunda kalan, okunmamış, onay bekleyen/engelli olmayan posta için çağrılır.
fn should_notify(app: &App, db: &Connection, m: &Obj) -> Res<bool> {
    let s = settings::get(app, db)?;
    let cat = gs(m, "category");
    // Önemli gönderen (vip_senders) her kapsamda bildirilir (off hariç); 'vip' kapsamında yalnız onlar.
    let vip = crate::store::is_vip(app, db, gs(m, "from_email"))?;
    let ok = (vip && gs(&s, "notify_scope") != "off") || match gs(&s, "notify_scope") {
        "all" => true,
        "school" => cat == "important" || cat == "school",
        "approved" => exists(db, "SELECT 1 FROM contacts WHERE email = ? AND (sent_to = 1 OR screen = 'accepted')", [gs(m, "from_email")])?,
        "off" | "vip" => false,
        _ => cat == "important",
    };
    let now = app.now();
    if !ok || in_quiet_hours(gs(&s, "quiet_hours"), s["quiet_tz_offset"].as_i64().unwrap_or(-180), now) {
        return Ok(false);
    }
    let mut seen = app.push.threads.guard();
    if seen.len() > 1000 {
        seen.clear(); // shortcut: bellek sınırı; yeniden başlatmada da unutulur (en kötü ihtimal fazladan bir bildirim)
    }
    let last = seen.insert(gi(m, "thread_id"), now);
    Ok(last.is_none_or(|t| now - t >= GROUP_MS))
}

/// Gelen kutusuna yeni düşen posta: sessize alınmış konuşma arşivlenir, kullanıcı kurallarının eylemleri (arşivle/okundu/yıldız)
/// uygulanır, kalan "Önemli" okunmamış posta için bildirim olayı yayılır.
/// live: posta Kumru çalışırken yeni ulaştı. İlk eşitlemede ve "daha eskileri getir"de inen postalara eylem uygulanmaz, bildirim çıkmaz.
/// Eşitlemenin bağlantı kilidi tutulurken ÇAĞRILMAZ (eylemler aynı kilidi ister).
pub async fn on_new_inbox_message(app: &Arc<App>, id: i64, live: bool) -> Res<()> {
    let (m, read, star, archive) = {
        let db = app.db();
        let Some(m) = row(&db, "SELECT m.*, t.muted FROM messages m JOIN threads t ON t.id = m.thread_id WHERE m.id = ?", [id])? else { return Ok(()) };
        // Karşı taraf yanıt verdi: bekleyen/dolmuş hatırlatma kapanır.
        if !my_emails(&db)?.contains(gs(&m, "from_email")) {
            exec(&db, "UPDATE threads SET reminded_at = NULL WHERE id = ?", [gi(&m, "thread_id")])?;
        }
        if !live {
            return Ok(());
        }
        let to = recipients(&m);
        let view = RuleView { from_email: gs(&m, "from_email"), subject: gs(&m, "subject"), text: gs(&m, "text"), to: &to };
        let (mut read, mut star, mut archive) = (false, false, false);
        for r in user_rules(&db)? {
            if let Some(a) = g(&r, "actions").as_object().filter(|_| rule_matches(&r, &view)) {
                read |= gb(a, "mark_read");
                star |= gb(a, "star");
                archive |= gb(a, "archive");
            }
        }
        archive |= gb(&m, "muted");
        (m, read, star, archive)
    };
    if read && !gb(&m, "seen") { apply_action(app, &act("read", id), &QUIET).await?; }
    if star && !gb(&m, "flagged") { apply_action(app, &act("star", id), &QUIET).await?; }
    if archive { apply_action(app, &act("archive", id), &QUIET).await?; }
    let db = app.db();
    if read || star || archive {
        app.emit(&db, "mail", json!({ "thread_ids": [m["thread_id"]] }));
    }
    if !archive && !read && !gb(&m, "seen") && !gb(&m, "screen") && should_notify(app, &db, &m)? {
        let ev = json!({ "message_id": id, "thread_id": m["thread_id"], "account_id": m["account_id"], "from": { "name": m["from_name"], "email": m["from_email"] },
            "subject": m["subject"], "snippet": m["snippet"], "date": m["date"], "category": m["category"] });
        crate::push::on_important(app, ev.clone()); // telefon bildirimi "notify" ayarından bağımsız (o, tarayıcı/masaüstü bildirimi)
        if gb(&settings::get(app, &db)?, "notify") {
            app.emit(&db, "new_mail", ev);
        }
    }
    Ok(())
}

/// Kuralı var olan eşleşen postalara uygular (kullanıcı önizlemeyi onayladıktan sonra): kategori hepsine, eylemler gelen kutusundakilere.
/// İşlemin tamamı (okundu + yıldız + arşiv) tek jetonla geri alınır.
pub async fn apply_rule_to_existing(app: &Arc<App>, rule: &Obj, ids: &[i64]) -> Res<Option<String>> {
    if ids.is_empty() {
        return Ok(None);
    }
    let empty = Obj::new();
    let a = g(rule, "actions").as_object().unwrap_or(&empty);
    let inbox: Vec<Obj> = {
        let db = app.db();
        let inbox: Vec<Obj> = rows_for(&db, ids)?.into_iter().filter(|m| gs(m, "role") == "inbox").collect();
        if let Some(cat) = rule.get("category").and_then(|c| c.as_str()).filter(|c| !c.is_empty()) {
            tx(&db, || {
                for id in ids {
                    exec(&db, "UPDATE messages SET category = ?, category_source = 'user_rule' WHERE id = ?", params![cat, id])?;
                }
                Ok(())
            })?;
        }
        inbox
    };
    let prior = prior_of(&inbox); // ilk eylemden ÖNCEKİ durum: geri alma hepsini birden eski haline getirir
    let steps: Vec<&str> = [("mark_read", "read"), ("star", "star"), ("archive", "archive")].iter().filter(|(k, _)| gb(a, k)).map(|(_, s)| *s).collect();
    if steps.is_empty() || inbox.is_empty() {
        return Ok(None);
    }
    for part in inbox.chunks(MAX_IDS) {
        let mids: Vec<i64> = part.iter().map(|m| gi(m, "id")).collect();
        for action in &steps {
            let b = json!({ "action": action, "message_ids": mids }).as_object().cloned().unwrap_or_default();
            apply_action(app, &b, &QUIET).await?;
        }
    }
    Ok(Some(remember(app, prior)))
}

// ---- yanıt gelmezse hatırlat ----
/// Süresi dolan hatırlatmalar: yanıt gelmediyse konuşma gelen kutusunun başına döner.
pub fn fire_reminders(app: &App, db: &Connection, now: i64) -> Res<usize> {
    let due = rows(db, "SELECT * FROM reminders WHERE due_at <= ?", [now])?;
    if due.is_empty() {
        return Ok(0);
    }
    let mine = my_emails(db)?;
    let mut woke: Vec<i64> = Vec::new();
    for r in due {
        let sent = row(db, "SELECT id, thread_id FROM messages WHERE account_id = ? AND msgid = ? LIMIT 1", params![gi(&r, "account_id"), gs(&r, "msgid")])?;
        // Gönderilen posta henüz yerelde yoksa (Gmail kopyası eşitlenmedi) bir gün daha beklenir, sonra vazgeçilir.
        let Some(sent) = sent else {
            if now - gi(&r, "due_at") > 24 * 3600 * 1000 {
                exec(db, "DELETE FROM reminders WHERE id = ?", [gi(&r, "id")])?;
            }
            continue;
        };
        exec(db, "DELETE FROM reminders WHERE id = ?", [gi(&r, "id")])?;
        let t = gi(&sent, "thread_id");
        if rows(db, "SELECT from_email FROM messages WHERE thread_id = ? AND date > ?", [t, gi(&r, "created_at")])?.iter().any(|x| !mine.contains(gs(x, "from_email"))) {
            continue;
        }
        exec(db, "UPDATE threads SET reminded_at = ? WHERE id = ?", [now, t])?;
        woke.push(t);
    }
    let n = woke.len();
    if n > 0 {
        woke.dedup();
        app.emit(db, "reminder", json!({ "thread_ids": woke }));
    }
    Ok(n)
}

pub async fn undo(app: &Arc<App>, token: &str) -> Res<J> {
    let accounts = {
        let ids: Vec<i64> = app.undo.guard().iter().find(|e| e.0 == token).map(|e| e.2.iter().map(|p| p.id).collect()).unwrap_or_default();
        rows_for(&app.db(), &ids)?.iter().map(|r| gi(r, "account_id")).collect()
    };
    let _sira = app.lock_accounts(accounts).await; // apply_action ile aynı sıra
    let prior = {
        let mut u = app.undo.guard();
        let i = u.iter().position(|e| e.0 == token).ok_or_else(|| err(404, "not_found", "Geri alınacak işlem bulunamadı ya da süresi doldu"))?;
        u.remove(i).2
    };
    let ids: Vec<i64> = prior.iter().map(|p| p.id).collect();
    let was = |id: i64| prior.iter().find(|p| p.id == id);
    // Taşımalar hedef klasöre göre, bayraklar değere göre topluca geri alınır (toplu işlemde posta başına ayrı IMAP komutu gitmesin).
    let cur = rows_for(&app.db(), &ids)?;
    let mut dests: Vec<i64> = Vec::new();
    for m in &cur {
        if let Some(p) = was(gi(m, "id")).filter(|p| p.folder_id != gi(m, "folder_id")) {
            if !dests.contains(&p.folder_id) {
                dests.push(p.folder_id);
            }
        }
    }
    for d in dests {
        let dest = row(&app.db(), "SELECT * FROM folders WHERE id = ?", [d])?;
        if let Some(dest) = dest {
            let group: Vec<&Obj> = cur.iter().filter(|m| was(gi(m, "id")).is_some_and(|p| p.folder_id == d && gi(m, "folder_id") != d)).collect();
            move_to(app, &group, &dest).await?;
        }
    }
    for flag in ["seen", "flagged"] {
        for val in [0, 1] {
            let cur = rows_for(&app.db(), &ids)?;
            let group: Vec<&Obj> = cur.iter().filter(|m| was(gi(m, "id")).is_some_and(|p| (if flag == "seen" { p.seen } else { p.flagged }) == val) && gi(m, flag) != val).collect();
            if !group.is_empty() {
                set_flags(app, &group, (flag == "seen").then_some(val == 1), (flag == "flagged").then_some(val == 1)).await?;
            }
        }
    }
    let db = app.db();
    tx(&db, || {
        for p in &prior {
            exec(&db, "UPDATE messages SET snoozed_until = ? WHERE id = ?", params![p.snoozed_until, p.id])?;
            if !p.category.is_empty() {
                exec(&db, "UPDATE messages SET category = ?, category_source = ? WHERE id = ?", params![p.category, p.category_source, p.id])?;
            }
        }
        Ok(())
    })?;
    let mut tids: Vec<i64> = Vec::new();
    for part in ids.chunks(500) {
        for r in rows(&db, &format!("SELECT thread_id FROM messages WHERE id IN ({})", ph(part.len())), params_from_iter(part.iter()))? {
            if !tids.contains(&gi(&r, "thread_id")) {
                tids.push(gi(&r, "thread_id"));
            }
        }
    }
    app.emit(&db, "mail", json!({ "thread_ids": tids }));
    Ok(json!({ "ok": true }))
}

pub fn snooze(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let tids = g(body, "thread_ids");
    if !tids.as_array().is_some_and(|a| !a.is_empty()) {
        return Err(bad("thread_ids gerekli"));
    }
    let until = match g(body, "until") {
        J::Null => None,
        v => Some(v.as_f64().and_then(safe_int_f).filter(|u| v.is_number() && *u > now_ms()).ok_or_else(|| bad("until gelecekte bir zaman (ms) olmalı"))?),
    };
    let msgs: Vec<Obj> = resolve_messages(db, &J::Null, tids)?.into_iter().filter(|m| gs(m, "role") == "inbox").collect();
    if msgs.is_empty() {
        return Err(bad("Gelen kutusunda ertelenecek posta yok"));
    }
    let prior = prior_of(&msgs);
    tx(db, || {
        for m in &msgs {
            exec(db, "UPDATE messages SET snoozed_until = ?, woke_at = NULL WHERE id = ?", params![until, gi(m, "id")])?;
        }
        Ok(())
    })?;
    app.emit(db, "mail", json!({ "thread_ids": id_list(tids, "thread_ids")? }));
    Ok(json!({ "ok": true, "undo_token": remember(app, prior) }))
}

pub fn wake_snoozed(app: &App, db: &Connection, now: i64) -> Res<usize> {
    let due = rows(db, "SELECT id, thread_id FROM messages WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?", [now])?;
    if due.is_empty() {
        return Ok(0);
    }
    tx(db, || {
        for m in &due {
            exec(db, "UPDATE messages SET snoozed_until = NULL, woke_at = ? WHERE id = ?", [now, gi(m, "id")])?;
        }
        Ok(())
    })?;
    app.emit(db, "snooze", json!({ "thread_ids": thread_ids(&due) }));
    Ok(due.len())
}

pub fn screener_list(db: &Connection) -> Res<Vec<Obj>> {
    rows(db, "SELECT from_email AS email, MAX(from_name) AS name, COUNT(*) AS count, MAX(date) AS latest_date,
    (SELECT subject FROM messages x WHERE x.from_email = m.from_email AND x.screen = 'pending' ORDER BY date DESC LIMIT 1) AS latest_subject
    FROM messages m WHERE screen = 'pending' GROUP BY from_email ORDER BY latest_date DESC", [])
}

pub fn screener_decide(app: &App, db: &Connection, email: &str, decision: &str) -> Res<J> {
    if !["accept", "block", "pending"].contains(&decision) {
        return Err(bad("decision 'accept', 'block' ya da 'pending' olmalı"));
    }
    let e = email.to_lowercase();
    if !e.contains('@') {
        return Err(bad("email gerekli"));
    }
    tx(db, || {
        if decision == "pending" {
            // Kararı geri al: gönderici yeniden değerlendirilir (screener açıksa ve yazışılmamışsa onaya düşer).
            exec(db, "UPDATE contacts SET screen = NULL WHERE email = ?", [&e])?;
            for m in rows(db, "SELECT m.id, m.date FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.from_email = ? AND f.role = 'inbox'", [&e])? {
                exec(db, "UPDATE messages SET screen = ? WHERE id = ?", params![screen_for(app, db, &e, Some("inbox"), gi(&m, "date"))?, gi(&m, "id")])?;
            }
            return Ok(());
        }
        let screen = if decision == "accept" { "accepted" } else { "blocked" };
        let cur = row(db, "SELECT screen FROM contacts WHERE email = ?", [&e])?.and_then(|c| c["screen"].as_str().map(String::from));
        exec(db, "INSERT INTO contacts (email, screen) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET screen = excluded.screen", params![e, screen])?;
        // Engellerken önceki durum saklanır (zaten engelliyse ezilmez): engel kalkınca gönderici oraya döner.
        if screen == "blocked" && cur.as_deref() != Some("blocked") {
            exec(db, "UPDATE contacts SET screen_before = ? WHERE email = ?", params![cur, e])?;
        }
        // Karar göndericinin bütün postalarına uygulanır; böylece kabul de ret de sonradan değiştirilebilir.
        exec(db, "UPDATE messages SET screen = ? WHERE from_email = ?", params![(decision != "accept").then_some("blocked"), e])?;
        Ok(())
    })?;
    app.emit(db, "mail", json!({}));
    Ok(json!({ "ok": true }))
}

/// Engeli kaldır: gönderici engellenmeden önceki durumuna döner.
pub fn unblock_sender(app: &App, db: &Connection, email: &str) -> Res<J> {
    let c = row(db, "SELECT screen, screen_before FROM contacts WHERE email = ?", [email.to_lowercase()])?.unwrap_or_default();
    if gs(&c, "screen") != "blocked" {
        return Ok(json!({ "ok": true }));
    }
    screener_decide(app, db, email, if gs(&c, "screen_before") == "accepted" { "accept" } else { "pending" })
}

pub fn set_sender_images(db: &Connection, body: &Obj) -> Res<J> {
    let e = js_str(g(body, "email")).to_lowercase();
    if !e.contains('@') {
        return Err(bad("email gerekli"));
    }
    exec(db, "INSERT INTO contacts (email, show_images) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET show_images = excluded.show_images", params![e, gb(body, "show_images")])?;
    Ok(json!({ "ok": true }))
}

/// Yalnız kullanıcı eylemiyle (POST /api/unsubscribe) çağrılır; kendiliğinden hiçbir yere istek atılmaz.
pub async fn unsubscribe(app: &App, body: &Obj) -> Res<J> {
    let m = row(&app.db(), "SELECT * FROM messages WHERE id = ?", [Sql::from(safe_int(g(body, "message_id")))])?.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    let lu = parse_list_unsubscribe(m["list_unsubscribe"].as_str(), if gb(&m, "list_unsubscribe_post") { "List-Unsubscribe=One-Click" } else { "" })
        .ok_or_else(|| err(400, "no_unsubscribe", "Bu postada abonelikten çıkma bilgisi yok"))?;
    match gs(body, "method") {
        "one_click" => {
            if !gb(lu.as_object().unwrap_or(&Obj::new()), "one_click") {
                return Err(err(400, "no_one_click", "Tek tık desteklenmiyor"));
            }
            if app.demo {
                return Ok(json!({ "ok": true, "method": "one_click", "status": 200, "demo": true }));
            }
            // RFC 8058: sabit gövdeli POST, yönlendirme izlenmez, yalnız genel adres.
            let mut r = crate::http::Request::new("POST", lu["url"].as_str().unwrap_or(""));
            r.headers = vec![("content-type", "application/x-www-form-urlencoded".into())];
            r.body = b"List-Unsubscribe=One-Click".to_vec();
            r.max_bytes = 64 * 1024;
            r.timeout = std::time::Duration::from_secs(10);
            let res = crate::http::safe_request(app, r, None).await.map_err(|e| err(502, e.code, e.message))?;
            Ok(json!({ "ok": res.status < 400, "method": "one_click", "status": res.status }))
        }
        "mailto" => {
            let mt = lu["mailto"].as_object().ok_or_else(|| err(400, "no_mailto", "mailto adresi yok"))?;
            // Adres, konu ve gövde gönderenin denetiminde: gövde sabit, konu kısaltılır; posta olağan "gönderimi geri al"
            // süresini bekler ve yanıt, arayüzün gösterebilmesi için ne gideceğini taşır.
            let subject = re!(r"[\x00-\x1f\x7f]+").replace_all(gs(mt, "subject"), " ");
            let subject = Some(cut(subject.trim(), 100)).filter(|s| !s.is_empty()).unwrap_or("unsubscribe").to_string();
            let p = json!({ "account_id": m["account_id"], "to": [mt["to"]], "subject": subject, "text": "unsubscribe" });
            let r = crate::outbox::queue_send(app, &app.db(), p.as_object().unwrap_or(&Obj::new()))?;
            Ok(json!({ "ok": true, "method": "mailto", "outbox_id": r["id"], "to": mt["to"], "subject": subject, "send_at": r["send_at"] }))
        }
        _ => Err(bad("method 'one_click' ya da 'mailto' olmalı (bağlantı için arayüz url'i açar)")),
    }
}

/// Takvim davetine yanıt (yalnız kullanıcı düğmeye basınca): düzenleyene METHOD:REPLY .ics ekli posta, olağan geri alma süresiyle
/// kuyruğa (src/mail.js respondInvite).
pub fn respond_invite(app: &App, db: &Connection, body: &Obj) -> Res<J> {
    let response = gs(body, "response");
    if crate::ics::partstat(response).is_none() {
        return Err(bad("response 'accepted', 'tentative' ya da 'declined' olmalı"));
    }
    let m = row(db, "SELECT * FROM messages WHERE id = ?", [Sql::from(safe_int(g(body, "message_id")))])?.ok_or_else(|| err(404, "not_found", "posta yok"))?;
    let a = blob(db, "SELECT content FROM attachments WHERE message_id = ? AND content IS NOT NULL AND (lower(mime) LIKE 'text/calendar%' OR lower(filename) LIKE '%.ics') ORDER BY id LIMIT 1", [gi(&m, "id")])?;
    let cal = a.map(|c| crate::ics::parse_ics(&String::from_utf8_lossy(&c))).unwrap_or(J::Null);
    let org = cal["organizer"]["email"].as_str().unwrap_or("").to_string();
    if cal["method"].as_str() != Some("REQUEST") || cal["cancelled"] == J::Bool(true) || cal["uid"].is_null() || org.is_empty() {
        return Err(err(400, "no_invite", "Bu postada yanıtlanabilir takvim daveti yok"));
    }
    let acc = row(db, "SELECT name, email FROM accounts WHERE id = ?", [gi(&m, "account_id")])?.unwrap_or_default();
    let ics = crate::ics::reply_ics(&cal, gs(&acc, "name"), &gs(&acc, "email").to_lowercase(), response, now_ms());
    // RFC 5545 §3.7.2: MIME method parametresi takvimin METHOD'uyla aynı olmalı (istemciler yanıtı bununla tanır).
    let up = crate::outbox::save_upload(db, Some("invite.ics"), "text/calendar; method=REPLY", ics.as_bytes())?;
    let label = match (gs(&settings::get(app, db)?, "language") == "en", response) {
        (true, "accepted") => "Accepted", (true, "tentative") => "Tentative", (true, _) => "Declined",
        (false, "accepted") => "Kabul edildi", (false, "tentative") => "Belki", (false, _) => "Reddedildi",
    };
    let summary = re!(r"\s+").replace_all(cal["summary"].as_str().unwrap_or(""), " ").trim().to_string();
    let subject = if summary.is_empty() { label.to_string() } else { format!("{label}: {summary}") };
    let p = json!({ "account_id": m["account_id"], "to": [{ "name": cal["organizer"]["name"], "email": org }], "subject": subject, "text": subject,
        "attachments": [up["id"]], "reply_to_message_id": m["id"] });
    match crate::outbox::queue_send(app, db, p.as_object().unwrap_or(&Obj::new())) {
        Ok(r) => Ok(json!({ "ok": true, "response": response, "outbox_id": r["id"], "to": org, "subject": subject, "send_at": r["send_at"] })),
        Err(e) => {
            exec(db, "DELETE FROM uploads WHERE id = ?", [gi(up.as_object().unwrap_or(&Obj::new()), "id")])?;
            Err(e)
        }
    }
}
