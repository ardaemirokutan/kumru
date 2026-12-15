// Mail actions: flags, move (archive/trash/spam), undo, snooze, screener, unsubscribe.
// Every remote change goes through the account backend first, then the local DB.
import crypto from 'node:crypto';
import { tx } from './db.js';
import { safeRequest } from './net-guard.js';
import { parseListUnsubscribe } from './unsubscribe.js';
import { screenFor, userRules, myEmails } from './store.js';
import { ruleMatches } from './classify.js';
import { HttpError } from './http-error.js';
import { parseIcs, replyIcs, PARTSTATS } from './ics.js';

export const ACTIONS = ['read', 'unread', 'star', 'unstar', 'archive', 'trash', 'spam', 'not_spam', 'inbox', 'move'];

export function folderByRole(db, accountId, role) {
  return db.prepare('SELECT * FROM folders WHERE account_id = ? AND role = ? ORDER BY id LIMIT 1').get(accountId, role);
}

// Sunucuda bu roldeki klasör yoksa (yalın IMAP sunucuları) standart adla oluşturulur.
const CREATE_AS = { archive: 'Archive', sent: 'Sent', trash: 'Trash', spam: 'Junk' };
export async function ensureRoleFolder(app, accountId, role) {
  const f = folderByRole(app.db, accountId, role);
  if (f) return f;
  if (!CREATE_AS[role]) throw new HttpError(409, 'folder_missing', `Bu hesapta "${role}" klasörü yok`);
  const path = await app.backend(accountId).createFolder(CREATE_AS[role]);
  app.db.prepare(`INSERT INTO folders (account_id, path, name, role) VALUES (?, ?, ?, ?)
    ON CONFLICT(account_id, path) DO UPDATE SET role = excluded.role`).run(accountId, path, CREATE_AS[role], role);
  return folderByRole(app.db, accountId, role);
}

// Tek istekte işlenebilecek kimlik sayısı (toplu işlem sınırı).
export const MAX_IDS = 1000;
export function idList(v, name) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.some((x) => !Number.isSafeInteger(Number(x)))) throw new HttpError(400, 'bad_request', `${name} tam sayı dizisi olmalı`);
  if (v.length > MAX_IDS) throw new HttpError(400, 'too_many_ids', `${name} en çok ${MAX_IDS} kimlik içerebilir`);
  return v.map(Number);
}

function resolveMessages(db, body) {
  const message_ids = idList(body.message_ids, 'message_ids'), thread_ids = idList(body.thread_ids, 'thread_ids');
  const ids = new Set(message_ids);
  for (const t of thread_ids || []) for (const r of db.prepare('SELECT id FROM messages WHERE thread_id = ?').all(Number(t))) ids.add(r.id);
  if (!ids.size) return [];
  return rowsFor(db, [...ids]);
}
function rowsFor(db, list) {
  const out = [];
  for (let i = 0; i < list.length; i += 500) { // SQLite değişken sınırının altında kalmak için dilimle
    const part = list.slice(i, i + 500);
    out.push(...db.prepare(`SELECT m.id, m.thread_id, m.msgid, m.account_id, m.folder_id, m.uid, m.seen, m.flagged, m.snoozed_until, m.category, m.category_source, f.role, f.path
      FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id IN (${part.map(() => '?').join(',')})`).all(...part));
  }
  return out;
}
const priorOf = (msgs) => msgs.map((m) => ({ id: m.id, folder_id: m.folder_id, seen: m.seen, flagged: m.flagged, snoozed_until: m.snoozed_until, category: m.category, category_source: m.category_source }));

const groupBy = (arr, key) => arr.reduce((m, x) => { const k = key(x); (m.get(k) || m.set(k, []).get(k)).push(x); return m; }, new Map());

async function setFlags(app, msgs, flags) {
  for (const [folderId, group] of groupBy(msgs, (m) => m.folder_id)) {
    const uids = group.map((m) => m.uid).filter((u) => u != null);
    const folder = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId);
    if (uids.length) await app.backend(folder.account_id).setFlags(folder, uids, flags);
    tx(app.db, () => {
      for (const m of group) {
        if (flags.seen != null) app.db.prepare('UPDATE messages SET seen = ? WHERE id = ?').run(flags.seen ? 1 : 0, m.id);
        if (flags.flagged != null) app.db.prepare('UPDATE messages SET flagged = ? WHERE id = ?').run(flags.flagged ? 1 : 0, m.id);
      }
    });
  }
}

async function moveTo(app, msgs, dest) {
  for (const [folderId, group] of groupBy(msgs.filter((m) => m.folder_id !== dest.id), (m) => m.folder_id)) {
    const folder = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId);
    const uids = group.map((m) => m.uid).filter((u) => u != null);
    const map = uids.length ? await app.backend(folder.account_id).move(folder, uids, dest) : new Map();
    tx(app.db, () => {
      for (const m of group) {
        const uid = map.get(m.uid) ?? null;
        app.db.prepare('UPDATE messages SET folder_id = ?, uid = ?, snoozed_until = NULL, woke_at = NULL WHERE id = ?').run(dest.id, uid, m.id);
        if (uid == null) app.db.prepare('INSERT OR IGNORE INTO moved_no_uid (message_id) VALUES (?)').run(m.id);
      }
    });
  }
}

function remember(app, prior) {
  const token = crypto.randomBytes(9).toString('base64url');
  app.undo.set(token, { at: Date.now(), prior });
  for (const [k, v] of app.undo) if (Date.now() - v.at > 30 * 60 * 1000 || app.undo.size > 100) app.undo.delete(k); else break;
  return token;
}

/** opts (yalnız sunucu içi; istek gövdesinden gelmez): silent = olay yayma, noUndo = geri alma jetonu üretme. */
// Posta eylemleri (taşıma, bayrak, geri alma) hesap başına tek sırada: aynı postaya eşzamanlı iki taşıma (arşiv + çöp) bayat klasör/uid ile
// çalışmasın (ikinci taşıma sunucuda boşa gider, yerelde uid'siz hayalet kalırdı); bir hesabın yavaş taşıması başkasını bekletmesin.
// Postalar sıra gelince okunur; burada yalnız hangi hesapların sırasına girileceği belirlenir (posta hesap değiştirmez).
function inOrder(app, accounts, fn) {
  const queues = app.actionQueues ||= new Map();
  const run = Promise.all(accounts.map((a) => queues.get(a))).then(fn);
  const tail = run.catch(() => {});
  for (const a of accounts) queues.set(a, tail);
  tail.then(() => { for (const a of accounts) if (queues.get(a) === tail) queues.delete(a); });
  return run;
}
function accountsOf(app, ids) {
  try { return [...new Set(rowsFor(app.db, ids).map((m) => m.account_id))]; } catch { return []; }
}

export function applyAction(app, body, opts) {
  let ids = [];
  try { ids = resolveMessages(app.db, body).map((m) => m.id); } catch { /* geçersiz istek: applyActionNow anlaşılır hata verir */ }
  return inOrder(app, accountsOf(app, ids), () => applyActionNow(app, body, opts));
}
export function undo(app, token) { return inOrder(app, accountsOf(app, (app.undo.get(token)?.prior || []).map((p) => p.id)), () => undoNow(app, token)); }

async function applyActionNow(app, body, { silent = false, noUndo = false } = {}) {
  const { action } = body;
  if (!ACTIONS.includes(action)) throw new HttpError(400, 'bad_request', 'geçersiz action');
  let msgs = resolveMessages(app.db, body);
  if (!msgs.length) throw new HttpError(400, 'bad_request', 'message_ids ya da thread_ids gerekli');
  const prior = priorOf(msgs);
  const byAccount = groupBy(msgs, (m) => m.account_id);
  if (action === 'read' || action === 'unread') await setFlags(app, msgs, { seen: action === 'read' });
  else if (action === 'star' || action === 'unstar') await setFlags(app, msgs, { flagged: action === 'star' });
  else {
    for (const [accountId, group] of byAccount) {
      let target, subset = group;
      if (action === 'archive') { target = await ensureRoleFolder(app, accountId, 'archive'); subset = group.filter((m) => m.role === 'inbox'); }
      else if (action === 'trash') { target = await ensureRoleFolder(app, accountId, 'trash'); subset = group.filter((m) => m.role !== 'trash'); }
      else if (action === 'spam') { target = await ensureRoleFolder(app, accountId, 'spam'); subset = group.filter((m) => !['sent', 'drafts', 'spam'].includes(m.role)); }
      else if (action === 'not_spam' || action === 'inbox') { target = await ensureRoleFolder(app, accountId, 'inbox'); subset = group.filter((m) => m.role !== 'sent' && m.role !== 'inbox'); }
      else if (action === 'move') {
        target = app.db.prepare('SELECT * FROM folders WHERE id = ? AND account_id = ?').get(Number(body.folder_id), accountId);
        if (!target) throw new HttpError(400, 'bad_request', 'folder_id bu hesaba ait değil');
      }
      await moveTo(app, subset, target);
    }
  }
  const tids = [...new Set(msgs.map((m) => m.thread_id))];
  // Kullanıcı konuşmayı elden çıkardıysa "yanıt gelmedi" hatırlatması da kapanır.
  if (['archive', 'trash', 'spam'].includes(action)) for (const t of tids) app.db.prepare('UPDATE threads SET reminded_at = NULL WHERE id = ?').run(t);
  if (!silent) app.emit('mail', { thread_ids: tids });
  return { ok: true, affected: new Set(msgs.map((m) => m.msgid || `#${m.id}`)).size, undo_token: noUndo ? null : remember(app, prior) };
}

/** Kategoriyi elle değiştirir (toplu); geri alınabilir. */
export function categorize(app, { thread_ids, category }) {
  const msgs = resolveMessages(app.db, { thread_ids });
  if (!msgs.length) throw new HttpError(400, 'bad_request', 'thread_ids gerekli');
  tx(app.db, () => { for (const m of msgs) app.db.prepare("UPDATE messages SET category = ?, category_source = 'user' WHERE id = ?").run(category, m.id); });
  app.emit('mail', { thread_ids: [...new Set(msgs.map((m) => m.thread_id))] });
  return { ok: true, undo_token: remember(app, priorOf(msgs)) };
}

/** Konuşmayı sessize al: gelen kutusundaki postaları arşivlenir, sonraki yanıtlar gelen kutusuna düşmeden arşivlenir. */
export async function muteThreads(app, { thread_ids, muted = true }) {
  const ids = idList(thread_ids, 'thread_ids');
  if (!ids.length) throw new HttpError(400, 'bad_request', 'thread_ids gerekli');
  if (typeof muted !== 'boolean') throw new HttpError(400, 'bad_request', 'muted true/false olmalı');
  for (const t of ids) app.db.prepare('UPDATE threads SET muted = ? WHERE id = ?').run(muted ? 1 : 0, t);
  let undo_token = null;
  if (muted && app.db.prepare(`SELECT 1 FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'inbox' AND m.thread_id IN (${ids.map(() => '?').join(',')})`).get(...ids)) {
    undo_token = (await applyAction(app, { action: 'archive', thread_ids: ids }, { silent: true })).undo_token;
  }
  app.emit('mail', { thread_ids: ids });
  return { ok: true, undo_token };
}

/** "HH:MM-HH:MM" sessiz aralığında mı (gece yarısını aşabilir). tzOffset: Date.getTimezoneOffset() kuralı (Türkiye -180). */
export function inQuietHours(spec, tzOffset, now) {
  if (!spec) return false;
  const [s, e] = spec.split('-').map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
  const t = (((Math.floor(now / 60000) - tzOffset) % 1440) + 1440) % 1440;
  return s < e ? t >= s && t < e : s > e && (t >= s || t < e);
}

/** Aynı konuşmadan bu süre içinde art arda gelen postalar tek bildirim (her yeni posta süreyi uzatır). */
export const GROUP_MS = 10 * 60 * 1000;
const notified = new WeakMap(); // app -> Map(konuşma -> son posta anı)

/** Bildirim kuralları (notify_scope, quiet_hours, konuşma toplama). Gelen kutusunda, okunmamış, onaylı göndericinin postası için çağrılır. */
function shouldNotify(app, m, now) {
  const s = app.settings.get();
  const scope = s.notify_scope;
  // Önemli gönderen (vip_senders) her kapsamda bildirilir (off hariç); 'vip' kapsamında yalnız onlar.
  const vip = s.vip_senders.includes(m.from_email);
  const ok = (scope !== 'off' && vip) || scope === 'all' || (scope === 'important' && m.category === 'important') || (scope === 'school' && ['important', 'school'].includes(m.category))
    || (scope === 'approved' && !!app.db.prepare("SELECT 1 FROM contacts WHERE email = ? AND (sent_to = 1 OR screen = 'accepted')").get(m.from_email));
  if (!ok || inQuietHours(s.quiet_hours, s.quiet_tz_offset, now)) return false;
  const seen = notified.get(app) || notified.set(app, new Map()).get(app);
  const last = seen.get(m.thread_id);
  if (seen.size > 1000) seen.clear(); // shortcut: bellek sınırı; yeniden başlatmada da unutulur (en kötü ihtimal fazladan bir bildirim)
  seen.set(m.thread_id, now);
  return last === undefined || now - last >= GROUP_MS;
}

/**
 * Gelen kutusuna yeni düşen posta: sessize alınmış konuşma arşivlenir, kullanıcı kurallarının eylemleri (arşivle/okundu/yıldız)
 * uygulanır, kalan "Önemli" okunmamış posta için bildirim olayı yayılır.
 * live: posta Kumru çalışırken yeni ulaştı. İlk eşitlemede ve "daha eskileri getir"de inen postalar live değildir: onlara eylem
 * uygulanmaz, bildirim çıkmaz (eski postalar kendiliğinden arşivlenmesin). Postanın Date başlığına bakılmaz: gönderenin saati
 * yanlış olabilir ve saniye altı duyarlık taşımaz.
 */
export async function onNewInboxMessage(app, id, { live = false, now = Date.now() } = {}) {
  const db = app.db;
  const m = db.prepare('SELECT m.*, t.muted FROM messages m JOIN threads t ON t.id = m.thread_id WHERE m.id = ?').get(id);
  if (!m) return;
  // Karşı taraf yanıt verdi: bekleyen/dolmuş hatırlatma kapanır.
  if (!myEmails(db).has(m.from_email)) db.prepare('UPDATE threads SET reminded_at = NULL WHERE id = ?').run(m.thread_id);
  if (!live) return;
  const view = { from_email: m.from_email, subject: m.subject, text: m.text, to: [...JSON.parse(m.to_json), ...JSON.parse(m.cc_json)] };
  const acts = {};
  for (const r of userRules(db)) if (r.actions && ruleMatches(r, view)) for (const [k, v] of Object.entries(r.actions)) if (v) acts[k] = true;
  if (m.muted) acts.archive = true;
  const quiet = { silent: true, noUndo: true };
  if (acts.mark_read && !m.seen) await applyAction(app, { action: 'read', message_ids: [id] }, quiet);
  if (acts.star && !m.flagged) await applyAction(app, { action: 'star', message_ids: [id] }, quiet);
  if (acts.archive) await applyAction(app, { action: 'archive', message_ids: [id] }, quiet);
  if (acts.mark_read || acts.star || acts.archive) app.emit('mail', { thread_ids: [m.thread_id] });
  if (!acts.archive && !acts.mark_read && !m.seen && !m.screen && app.settings.get().notify && shouldNotify(app, m, now)) {
    app.emit('new_mail', { message_id: id, thread_id: m.thread_id, account_id: m.account_id, from: { name: m.from_name, email: m.from_email }, subject: m.subject, snippet: m.snippet, date: m.date, category: m.category });
  }
}

/**
 * Kuralı var olan eşleşen postalara uygular (kullanıcı önizlemeyi onayladıktan sonra): kategori hepsine, eylemler gelen kutusundakilere.
 * Eşleşenlerin TÜMÜ işlenir (MAX_IDS'lik partilerle) ve işlemin tamamı (okundu + yıldız + arşiv) tek jetonla geri alınır.
 */
export async function applyRuleToExisting(app, rule, ids) {
  if (!ids.length) return null;
  const a = rule.actions || {};
  const inbox = rowsFor(app.db, ids).filter((m) => m.role === 'inbox');
  const prior = priorOf(inbox); // ilk eylemden ÖNCEKİ durum: geri alma hepsini birden eski haline getirir
  tx(app.db, () => { if (rule.category) for (const id of ids) app.db.prepare("UPDATE messages SET category = ?, category_source = 'user_rule' WHERE id = ?").run(rule.category, id); });
  const steps = [a.mark_read && 'read', a.star && 'star', a.archive && 'archive'].filter(Boolean);
  if (!steps.length || !inbox.length) return null;
  for (let i = 0; i < inbox.length; i += MAX_IDS) {
    const message_ids = inbox.slice(i, i + MAX_IDS).map((m) => m.id);
    for (const action of steps) await applyAction(app, { action, message_ids }, { silent: true, noUndo: true });
  }
  return remember(app, prior);
}

// ---- yanıt gelmezse hatırlat ----
/** Süresi dolan hatırlatmalar: yanıt gelmediyse konuşma gelen kutusunun başına döner. */
export function fireReminders(app, now = Date.now()) {
  const db = app.db, mine = myEmails(db), woke = [];
  for (const r of db.prepare('SELECT * FROM reminders WHERE due_at <= ?').all(now)) {
    const sent = db.prepare('SELECT id, thread_id FROM messages WHERE account_id = ? AND msgid = ? LIMIT 1').get(r.account_id, r.msgid);
    // Gönderilen posta henüz yerelde yoksa (Gmail kopyası eşitlenmedi) bir gün daha beklenir, sonra vazgeçilir.
    if (!sent) { if (now - r.due_at > 24 * 3600e3) db.prepare('DELETE FROM reminders WHERE id = ?').run(r.id); continue; }
    db.prepare('DELETE FROM reminders WHERE id = ?').run(r.id);
    const replied = db.prepare('SELECT from_email FROM messages WHERE thread_id = ? AND date > ?').all(sent.thread_id, r.created_at).some((x) => !mine.has(x.from_email));
    if (replied) continue;
    db.prepare('UPDATE threads SET reminded_at = ? WHERE id = ?').run(now, sent.thread_id);
    woke.push(sent.thread_id);
  }
  if (woke.length) app.emit('reminder', { thread_ids: [...new Set(woke)] });
  return woke.length;
}

// ---- tembel ek: içeriği istenince posta sunucusundan çek ----
const loading = new Map();
/** -> {filename, mime, content: Buffer}. İçerik yerelde yoksa sunucudan indirir, saklar; ilerleme "attachment" olayıyla yayılır. */
export async function loadAttachment(app, id) {
  const a = app.db.prepare('SELECT a.id, a.filename, a.mime, a.size, a.content, a.part, m.uid, m.folder_id, m.account_id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'not_found', 'ek yok');
  if (a.content != null || !a.part) return { filename: a.filename, mime: a.mime, content: Buffer.from(a.content || '') };
  if (!loading.has(a.id)) {
    loading.set(a.id, (async () => {
      const folder = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(a.folder_id);
      const backend = app.backend(a.account_id);
      if ((a.uid == null && !app.demo) || !backend.fetchPart) throw new HttpError(409, 'attachment_unavailable', 'Ek şu an indirilemiyor (posta taşınmış olabilir); eşitlemeden sonra yeniden deneyin');
      let last = 0;
      app.emit('attachment', { id: a.id, state: 'downloading', received: 0, size: a.size });
      try {
        const content = await backend.fetchPart(folder, a.uid, a.part, (n) => { if (Date.now() - last > 500) { last = Date.now(); app.emit('attachment', { id: a.id, state: 'downloading', received: n, size: a.size }); } });
        app.db.prepare('UPDATE attachments SET content = ?, size = ? WHERE id = ?').run(content, content.length, a.id);
        app.emit('attachment', { id: a.id, state: 'ready', size: content.length });
        return content;
      } catch (e) {
        app.emit('attachment', { id: a.id, state: 'failed', error: e.code || 'download_failed' });
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, 'attachment_download_failed', 'Ek posta sunucusundan indirilemedi');
      }
    })().finally(() => loading.delete(a.id)));
  }
  return { filename: a.filename, mime: a.mime, content: await loading.get(a.id) };
}

function threadIdsOf(db, ids) {
  if (!ids.length) return [];
  const out = new Set();
  for (let i = 0; i < ids.length; i += 500) for (const r of db.prepare(`SELECT thread_id FROM messages WHERE id IN (${ids.slice(i, i + 500).map(() => '?').join(',')})`).all(...ids.slice(i, i + 500))) out.add(r.thread_id);
  return [...out];
}

async function undoNow(app, token) {
  const entry = app.undo.get(token);
  if (!entry) throw new HttpError(404, 'not_found', 'Geri alınacak işlem bulunamadı ya da süresi doldu');
  app.undo.delete(token);
  const ids = entry.prior.map((p) => p.id), was = new Map(entry.prior.map((p) => [p.id, p]));
  // Taşımalar hedef klasöre göre, bayraklar değere göre topluca geri alınır (toplu işlemde posta başına ayrı IMAP komutu gitmesin).
  for (const [folderId, group] of groupBy(rowsFor(app.db, ids).filter((m) => m.folder_id !== was.get(m.id).folder_id), (m) => was.get(m.id).folder_id)) {
    const dest = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId);
    if (dest) await moveTo(app, group, dest);
  }
  for (const flag of ['seen', 'flagged']) for (const val of [0, 1]) {
    const group = rowsFor(app.db, ids).filter((m) => was.get(m.id)[flag] === val && m[flag] !== val);
    if (group.length) await setFlags(app, group, { [flag]: !!val });
  }
  tx(app.db, () => {
    for (const p of entry.prior) {
      app.db.prepare('UPDATE messages SET snoozed_until = ? WHERE id = ?').run(p.snoozed_until, p.id);
      if (p.category) app.db.prepare('UPDATE messages SET category = ?, category_source = ? WHERE id = ?').run(p.category, p.category_source, p.id);
    }
  });
  app.emit('mail', { thread_ids: threadIdsOf(app.db, entry.prior.map((p) => p.id)) });
  return { ok: true };
}

export function snooze(app, { thread_ids, until }) {
  if (!Array.isArray(thread_ids) || !thread_ids.length) throw new HttpError(400, 'bad_request', 'thread_ids gerekli');
  if (until != null && (!Number.isSafeInteger(until) || until <= Date.now())) throw new HttpError(400, 'bad_request', 'until gelecekte bir zaman (ms) olmalı');
  const msgs = resolveMessages(app.db, { thread_ids }).filter((m) => m.role === 'inbox');
  if (!msgs.length) throw new HttpError(400, 'bad_request', 'Gelen kutusunda ertelenecek posta yok');
  const prior = priorOf(msgs);
  tx(app.db, () => { for (const m of msgs) app.db.prepare('UPDATE messages SET snoozed_until = ?, woke_at = NULL WHERE id = ?').run(until ?? null, m.id); });
  app.emit('mail', { thread_ids: thread_ids.map(Number) });
  return { ok: true, undo_token: remember(app, prior) };
}

export function wakeSnoozed(app, now = Date.now()) {
  const due = app.db.prepare('SELECT id, thread_id FROM messages WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?').all(now);
  if (!due.length) return 0;
  tx(app.db, () => { for (const m of due) app.db.prepare('UPDATE messages SET snoozed_until = NULL, woke_at = ? WHERE id = ?').run(now, m.id); });
  app.emit('snooze', { thread_ids: [...new Set(due.map((m) => m.thread_id))] });
  return due.length;
}

export function screenerList(db) {
  return db.prepare(`SELECT from_email AS email, MAX(from_name) AS name, COUNT(*) AS count, MAX(date) AS latest_date,
    (SELECT subject FROM messages x WHERE x.from_email = m.from_email AND x.screen = 'pending' ORDER BY date DESC LIMIT 1) AS latest_subject
    FROM messages m WHERE screen = 'pending' GROUP BY from_email ORDER BY latest_date DESC`).all();
}

export function screenerDecide(app, { email, decision }) {
  if (!['accept', 'block', 'pending'].includes(decision)) throw new HttpError(400, 'bad_request', "decision 'accept', 'block' ya da 'pending' olmalı");
  const e = String(email || '').toLowerCase();
  if (!e.includes('@')) throw new HttpError(400, 'bad_request', 'email gerekli');
  tx(app.db, () => {
    if (decision === 'pending') {
      // Kararı geri al: gönderici yeniden değerlendirilir (screener açıksa ve yazışılmamışsa onaya düşer).
      app.db.prepare('UPDATE contacts SET screen = NULL WHERE email = ?').run(e);
      for (const m of app.db.prepare("SELECT m.id, m.date FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.from_email = ? AND f.role = 'inbox'").all(e)) {
        app.db.prepare('UPDATE messages SET screen = ? WHERE id = ?').run(screenFor(app, e, 'inbox', m.date), m.id);
      }
      return;
    }
    const screen = decision === 'accept' ? 'accepted' : 'blocked';
    const cur = app.db.prepare('SELECT screen FROM contacts WHERE email = ?').get(e)?.screen ?? null;
    app.db.prepare('INSERT INTO contacts (email, screen) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET screen = excluded.screen').run(e, screen);
    // Engellerken önceki durum saklanır (zaten engelliyse ezilmez): engel kalkınca gönderici oraya döner.
    if (screen === 'blocked' && cur !== 'blocked') app.db.prepare('UPDATE contacts SET screen_before = ? WHERE email = ?').run(cur, e);
    // Karar göndericinin bütün postalarına uygulanır; böylece kabul de ret de sonradan değiştirilebilir.
    app.db.prepare('UPDATE messages SET screen = ? WHERE from_email = ?').run(decision === 'accept' ? null : 'blocked', e);
  });
  app.emit('mail', {});
  return { ok: true };
}

/** Engeli kaldır: gönderici engellenmeden önceki durumuna döner (kabul edilmişse kabul edilmiş; değilse yeniden değerlendirilir). */
export function unblockSender(app, email) {
  const c = app.db.prepare('SELECT screen, screen_before FROM contacts WHERE email = ?').get(String(email).toLowerCase());
  if (c?.screen !== 'blocked') return { ok: true };
  return screenerDecide(app, { email, decision: c.screen_before === 'accepted' ? 'accept' : 'pending' });
}

export function setSenderImages(app, { email, show_images }) {
  const e = String(email || '').toLowerCase();
  if (!e.includes('@')) throw new HttpError(400, 'bad_request', 'email gerekli');
  app.db.prepare('INSERT INTO contacts (email, show_images) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET show_images = excluded.show_images').run(e, show_images ? 1 : 0);
  return { ok: true };
}

export async function unsubscribe(app, { message_id, method }) {
  const m = app.db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(message_id));
  if (!m) throw new HttpError(404, 'not_found', 'posta yok');
  const lu = parseListUnsubscribe(m.list_unsubscribe, m.list_unsubscribe_post ? 'List-Unsubscribe=One-Click' : '');
  if (!lu) throw new HttpError(400, 'no_unsubscribe', 'Bu postada abonelikten çıkma bilgisi yok');
  if (method === 'one_click') {
    if (!lu.one_click) throw new HttpError(400, 'no_one_click', 'Tek tık desteklenmiyor');
    if (app.demo) return { ok: true, method, status: 200, demo: true };
    try {
      const r = await safeRequest(lu.url, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' }, noRedirect: true, maxBytes: 64 * 1024 });
      return { ok: r.status < 400, method, status: r.status };
    } catch (e) { throw new HttpError(502, e.code || 'unsubscribe_failed', e.message); }
  }
  if (method === 'mailto') {
    if (!lu.mailto) throw new HttpError(400, 'no_mailto', 'mailto adresi yok');
    const { queueSend } = await import('./outbox.js');
    // Adres, konu ve gövde gönderenin denetiminde: gövde sabit, konu kısaltılır; posta olağan
    // "gönderimi geri al" süresini bekler ve yanıt, arayüzün gösterebilmesi için ne gideceğini taşır.
    const subject = String(lu.mailto.subject).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 100) || 'unsubscribe';
    const r = queueSend(app, { account_id: m.account_id, to: [lu.mailto.to], subject, text: 'unsubscribe' });
    return { ok: true, method, outbox_id: r.id, to: lu.mailto.to, subject, send_at: r.send_at };
  }
  throw new HttpError(400, 'bad_request', "method 'one_click' ya da 'mailto' olmalı (bağlantı için arayüz url'i açar)");
}

const RSVP_SUBJECT = { tr: { accepted: 'Kabul edildi', tentative: 'Belki', declined: 'Reddedildi' }, en: { accepted: 'Accepted', tentative: 'Tentative', declined: 'Declined' } };

/** Takvim davetine yanıt (yalnız kullanıcı düğmeye basınca): düzenleyene METHOD:REPLY .ics ekli posta, olağan geri alma süresiyle kuyruğa. */
export async function respondInvite(app, { message_id, response }) {
  if (typeof response !== 'string' || !Object.hasOwn(PARTSTATS, response)) throw new HttpError(400, 'bad_request', "response 'accepted', 'tentative' ya da 'declined' olmalı");
  const db = app.db;
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(message_id));
  if (!m) throw new HttpError(404, 'not_found', 'posta yok');
  const a = db.prepare("SELECT content FROM attachments WHERE message_id = ? AND content IS NOT NULL AND (lower(mime) LIKE 'text/calendar%' OR lower(filename) LIKE '%.ics') ORDER BY id LIMIT 1").get(m.id);
  const cal = a ? parseIcs(Buffer.from(a.content).toString('utf8')) : null;
  if (!cal || cal.method !== 'REQUEST' || cal.cancelled || !cal.uid || !cal.organizer?.email) throw new HttpError(400, 'no_invite', 'Bu postada yanıtlanabilir takvim daveti yok');
  const acc = db.prepare('SELECT name, email FROM accounts WHERE id = ?').get(m.account_id);
  const { queueSend, saveUpload } = await import('./outbox.js');
  const ics = Buffer.from(replyIcs(cal, { name: acc.name, email: acc.email.toLowerCase(), response, stamp: Date.now() }));
  // RFC 5545 §3.7.2: MIME method parametresi takvimin METHOD'uyla aynı olmalı (istemciler yanıtı bununla tanır).
  const up = saveUpload(app, { filename: 'invite.ics', mime: 'text/calendar; method=REPLY', content: ics });
  const label = RSVP_SUBJECT[app.settings.get().language === 'en' ? 'en' : 'tr'][response];
  const summary = cal.summary.replace(/\s+/g, ' ').trim();
  const subject = summary ? `${label}: ${summary}` : label;
  try {
    const r = queueSend(app, { account_id: m.account_id, to: [{ name: cal.organizer.name, email: cal.organizer.email }], subject, text: subject, attachments: [up.id], reply_to_message_id: m.id });
    return { ok: true, response, outbox_id: r.id, to: cal.organizer.email, subject, send_at: r.send_at };
  } catch (e) { db.prepare('DELETE FROM uploads WHERE id = ?').run(up.id); throw e; }
}
