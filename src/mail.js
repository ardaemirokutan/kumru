// Mail actions: flags, move (archive/trash/spam), undo, snooze, screener, unsubscribe.
// Every remote change goes through the account backend first, then the local DB.
import crypto from 'node:crypto';
import { tx } from './db.js';
import { safeRequest } from './net-guard.js';
import { parseListUnsubscribe } from './unsubscribe.js';
import { screenFor } from './store.js';
import { HttpError } from './http-error.js';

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

function resolveMessages(db, { message_ids, thread_ids }) {
  const ids = new Set((message_ids || []).map(Number));
  for (const t of thread_ids || []) for (const r of db.prepare('SELECT id FROM messages WHERE thread_id = ?').all(Number(t))) ids.add(r.id);
  if (!ids.size) return [];
  const list = [...ids];
  return db.prepare(`SELECT m.id, m.account_id, m.folder_id, m.uid, m.seen, m.flagged, m.snoozed_until, f.role, f.path
    FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id IN (${list.map(() => '?').join(',')})`).all(...list);
}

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
        app.db.prepare('UPDATE messages SET folder_id = ?, uid = ?, snoozed_until = NULL, woke_at = NULL WHERE id = ?').run(dest.id, map.get(m.uid) ?? null, m.id);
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

export async function applyAction(app, body) {
  const { action } = body;
  if (!ACTIONS.includes(action)) throw new HttpError(400, 'bad_request', 'geçersiz action');
  let msgs = resolveMessages(app.db, body);
  if (!msgs.length) throw new HttpError(400, 'bad_request', 'message_ids ya da thread_ids gerekli');
  const prior = msgs.map((m) => ({ id: m.id, folder_id: m.folder_id, seen: m.seen, flagged: m.flagged, snoozed_until: m.snoozed_until }));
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
  app.emit('mail', { thread_ids: threadIdsOf(app.db, msgs.map((m) => m.id)) });
  return { ok: true, affected: msgs.length, undo_token: remember(app, prior) };
}

function threadIdsOf(db, ids) {
  if (!ids.length) return [];
  return [...new Set(db.prepare(`SELECT thread_id FROM messages WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.thread_id))];
}

export async function undo(app, token) {
  const entry = app.undo.get(token);
  if (!entry) throw new HttpError(404, 'not_found', 'Geri alınacak işlem bulunamadı ya da süresi doldu');
  app.undo.delete(token);
  const cur = resolveMessages(app.db, { message_ids: entry.prior.map((p) => p.id) });
  const byId = new Map(cur.map((m) => [m.id, m]));
  for (const p of entry.prior) {
    const m = byId.get(p.id);
    if (!m) continue;
    if (m.folder_id !== p.folder_id) {
      const dest = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(p.folder_id);
      if (dest) await moveTo(app, [m], dest);
    }
    const now = resolveMessages(app.db, { message_ids: [p.id] })[0];
    if (now && (now.seen !== p.seen || now.flagged !== p.flagged)) await setFlags(app, [now], { seen: !!p.seen, flagged: !!p.flagged });
    app.db.prepare('UPDATE messages SET snoozed_until = ? WHERE id = ?').run(p.snoozed_until, p.id);
  }
  app.emit('mail', { thread_ids: threadIdsOf(app.db, entry.prior.map((p) => p.id)) });
  return { ok: true };
}

export function snooze(app, { thread_ids, until }) {
  if (!Array.isArray(thread_ids) || !thread_ids.length) throw new HttpError(400, 'bad_request', 'thread_ids gerekli');
  if (until != null && (!Number.isSafeInteger(until) || until <= Date.now())) throw new HttpError(400, 'bad_request', 'until gelecekte bir zaman (ms) olmalı');
  const msgs = resolveMessages(app.db, { thread_ids }).filter((m) => m.role === 'inbox');
  if (!msgs.length) throw new HttpError(400, 'bad_request', 'Gelen kutusunda ertelenecek posta yok');
  const prior = msgs.map((m) => ({ id: m.id, folder_id: m.folder_id, seen: m.seen, flagged: m.flagged, snoozed_until: m.snoozed_until }));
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
    app.db.prepare('INSERT INTO contacts (email, screen) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET screen = excluded.screen').run(e, screen);
    // Karar göndericinin bütün postalarına uygulanır; böylece kabul de ret de sonradan değiştirilebilir.
    app.db.prepare('UPDATE messages SET screen = ? WHERE from_email = ?').run(decision === 'accept' ? null : 'blocked', e);
  });
  app.emit('mail', {});
  return { ok: true };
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
