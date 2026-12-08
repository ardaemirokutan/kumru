// v0.2 gündelik kullanışlılık uçları: abonelikler, ekler listesi, sessize alma, engelleme, şablonlar, kayıtlı aramalar,
// hatırlatmalar, .eml indirme. Sözleşme: docs/API.md. Tüm sorgular parametrelidir; saklanan metinler arayüze düz metin gider.
import MailComposer from 'nodemailer/lib/mail-composer';
import { HttpError } from './http-error.js';
import { parseListUnsubscribe } from './unsubscribe.js';
import { applyAction, muteThreads, screenerDecide, unblockSender, MAX_IDS } from './mail.js';
import { demoEvent } from './demo.js';
import { download } from './routes.js';
import { pageSize } from './search.js';

const int = (v, name) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new HttpError(400, 'bad_request', `${name} sayı olmalı`); return n; };
const email = (v) => { const e = String(v || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+$/.test(e)) throw new HttpError(400, 'bad_request', 'email gerekli'); return e; };
const text = (v, name, max, { required = false } = {}) => {
  if (v == null || v === '') { if (required) throw new HttpError(400, 'bad_request', `${name} gerekli`); return ''; }
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, 'bad_request', `${name} en çok ${max} karakterlik metin olmalı`);
  return v;
};
const like = (s) => `%${String(s).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
const VISIBLE = "COALESCE(f.role, '') NOT IN ('trash','spam') AND COALESCE(m.screen, '') <> 'blocked'";

// ---- abonelikler ----
export function listSubscriptions(app) {
  const db = app.db;
  const rules = db.prepare('SELECT id, rule FROM rules').all().map((r) => ({ id: r.id, ...JSON.parse(r.rule) }));
  return db.prepare(`SELECT m.from_email AS email, MAX(m.from_name) AS name, COUNT(DISTINCT COALESCE(m.msgid, m.id)) AS count, MAX(m.date) AS latest_date,
      COUNT(DISTINCT CASE WHEN f.role = 'inbox' THEN m.thread_id END) AS in_inbox, COUNT(DISTINCT CASE WHEN m.seen = 0 THEN COALESCE(m.msgid, m.id) END) AS unread
    FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.list_unsubscribe IS NOT NULL AND ${VISIBLE} AND COALESCE(f.role, '') NOT IN ('sent','drafts') GROUP BY m.from_email ORDER BY latest_date DESC LIMIT 500`).all().map((s) => {
    // Çıkış hedefi de listeyle AYNI süzgeçten seçilir: spam/çöp/engelli postadaki (saldırganın yazabileceği) adres sunulmaz.
    const last = db.prepare(`SELECT m.id, m.list_unsubscribe, m.list_unsubscribe_post FROM messages m JOIN folders f ON f.id = m.folder_id
      WHERE m.from_email = ? AND m.list_unsubscribe IS NOT NULL AND ${VISIBLE} AND COALESCE(f.role, '') NOT IN ('sent','drafts') ORDER BY m.date DESC LIMIT 1`).get(s.email);
    const lu = parseListUnsubscribe(last.list_unsubscribe, last.list_unsubscribe_post ? 'List-Unsubscribe=One-Click' : '');
    const rule = rules.find((r) => r.category === 'newsletter' && String(r.match?.from || '').toLowerCase() === s.email);
    return { ...s, unsubscribe: lu ? { message_id: last.id, ...lu } : null, newsletter_rule_id: rule?.id ?? null };
  });
}

// ---- ekler ----
const KINDS = {
  image: [['image/'], ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'bmp', 'svg']],
  pdf: [['application/pdf'], ['pdf']],
  document: [['application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml', 'application/vnd.oasis.opendocument.text', 'text/plain', 'application/rtf'], ['doc', 'docx', 'odt', 'txt', 'rtf', 'md']],
  spreadsheet: [['application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml', 'application/vnd.oasis.opendocument.spreadsheet', 'text/csv'], ['xls', 'xlsx', 'ods', 'csv']],
  presentation: [['application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml'], ['ppt', 'pptx', 'odp', 'key']],
  archive: [['application/zip', 'application/x-7z', 'application/x-rar', 'application/gzip', 'application/x-tar'], ['zip', '7z', 'rar', 'gz', 'tar']],
  audio: [['audio/'], ['mp3', 'wav', 'm4a', 'ogg', 'flac']],
  video: [['video/'], ['mp4', 'mov', 'mkv', 'webm', 'avi']],
  calendar: [['text/calendar'], ['ics']],
};
export const ATTACHMENT_KINDS = [...Object.keys(KINDS), 'other'];
export function kindOf(filename, mime) {
  const ext = /\.([a-z0-9]+)$/i.exec(filename || '')?.[1]?.toLowerCase(), mt = String(mime || '').toLowerCase();
  // Uzantı önce: postalar eki sık sık application/octet-stream diye yollar.
  return Object.keys(KINDS).find((k) => KINDS[k][1].includes(ext)) || Object.keys(KINDS).find((k) => KINDS[k][0].some((p) => mt.startsWith(p))) || 'other';
}

export function listAttachments(app, { q, type, from, account_id, cursor, limit }) {
  if (type && !ATTACHMENT_KINDS.includes(type)) throw new HttpError(400, 'bad_request', `type şunlardan biri olmalı: ${ATTACHMENT_KINDS.join(', ')}`);
  const where = ['a.inline = 0', VISIBLE], params = [];
  if (q) { where.push("(lower(a.filename) LIKE ? ESCAPE '\\' OR lower(m.subject) LIKE ? ESCAPE '\\' OR lower(m.from_name) LIKE ? ESCAPE '\\' OR lower(m.from_email) LIKE ? ESCAPE '\\')"); params.push(like(q), like(q), like(q), like(q)); }
  if (from) { where.push('m.from_email = ?'); params.push(String(from).toLowerCase()); }
  if (account_id) { where.push('m.account_id = ?'); params.push(int(account_id, 'account_id')); }
  if (cursor) {
    const [d, i] = String(cursor).split(':').map(Number);
    if (Number.isFinite(d) && Number.isFinite(i)) { where.push('(m.date < ? OR (m.date = ? AND a.id < ?))'); params.push(d, d, i); }
  }
  const lim = pageSize(limit);
  // Tür süzgeci uzantı/MIME'dan hesaplanır; SQL'de değil burada süzülür, sayfa dolana dek taranır.
  const out = [];
  let last = null, more = false;
  const stmt = app.db.prepare(`SELECT a.id, a.filename, a.mime, a.size, a.content IS NULL AND a.part IS NOT NULL AS remote, m.id AS message_id, m.thread_id, m.account_id,
      m.subject, m.from_name, m.from_email, m.date
    FROM attachments a JOIN messages m ON m.id = a.message_id JOIN folders f ON f.id = m.folder_id
    WHERE ${where.join(' AND ')} ORDER BY m.date DESC, a.id DESC`);
  for (const r of stmt.iterate(...params)) {
    const kind = kindOf(r.filename, r.mime);
    if (type && kind !== type) continue;
    if (out.length === lim) { more = true; break; }
    last = r;
    out.push({ id: r.id, filename: r.filename, mime: r.mime, size: r.size, type: kind, state: r.remote ? 'remote' : 'ready', url: `/api/attachments/${r.id}`,
      message_id: r.message_id, thread_id: r.thread_id, account_id: r.account_id, subject: r.subject, from: { name: r.from_name, email: r.from_email }, date: r.date });
  }
  return { attachments: out, next_cursor: more && last ? `${last.date}:${last.id}` : null };
}

// ---- .eml ----
async function emlOf(app, id) {
  const m = app.db.prepare('SELECT m.*, f.path, f.role FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?').get(id);
  if (!m) throw new HttpError(404, 'not_found', 'posta yok');
  const name = `${(m.subject || 'posta').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'posta'}.eml`;
  const backend = app.backend(m.account_id);
  if (m.uid != null && backend.fetchSource) {
    let raw = null;
    try { raw = await backend.fetchSource(app.db.prepare('SELECT * FROM folders WHERE id = ?').get(m.folder_id), m.uid); } catch { /* aşağıda */ }
    if (!raw) throw new HttpError(502, 'eml_unavailable', 'Postanın kaynağı posta sunucusundan alınamadı');
    return { name, raw };
  }
  // Ham kaynak yerelde saklanmaz. Sunucudan alınamıyorsa (demo, henüz eşitlenmemiş gönderi) saklanan alanlardan yeniden kurulur.
  const fmt = (j) => JSON.parse(j).map((a) => ({ name: a.name, address: a.email }));
  const atts = app.db.prepare('SELECT filename, mime, content, cid FROM attachments WHERE message_id = ? AND content IS NOT NULL').all(m.id);
  const raw = await new MailComposer({ from: { name: m.from_name, address: m.from_email }, to: fmt(m.to_json), cc: fmt(m.cc_json), subject: m.subject, date: new Date(m.date),
    messageId: m.msgid || undefined, text: m.text, html: m.html || undefined, headers: { 'X-Kumru-Reconstructed': 'yes' },
    attachments: atts.map((a) => ({ filename: a.filename, contentType: a.mime, content: Buffer.from(a.content), cid: a.cid || undefined })) }).compile().build();
  return { name, raw };
}

// ---- küçük CRUD tabloları (şablon, kayıtlı arama) ----
function crud(path, table, key, fields) {
  const row = (r) => ({ ...r });
  const read = (b, partial) => {
    const out = {};
    for (const [f, max, required] of fields) if (!partial || b[f] !== undefined) out[f] = text(b[f], f, max, { required });
    return out;
  };
  return [
    ['GET', path, ({ app }) => ({ [key]: app.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map(row) })],
    ['POST', path, async ({ app, json }) => {
      const v = read(await json(), false);
      if (app.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n >= 200) throw new HttpError(400, 'bad_request', 'En çok 200 kayıt saklanabilir');
      const cols = Object.keys(v);
      const id = Number(app.db.prepare(`INSERT INTO ${table} (${cols.join(', ')}, created_at) VALUES (${cols.map(() => '?').join(', ')}, ?)`).run(...Object.values(v), Date.now()).lastInsertRowid);
      app.emit('settings', {});
      return row(app.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id));
    }],
    ['PATCH', `${path}/:id`, async ({ app, params, json }) => {
      const id = int(params.id, 'id'), v = read(await json(), true);
      if (!app.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw new HttpError(404, 'not_found', 'kayıt yok');
      for (const [f, val] of Object.entries(v)) app.db.prepare(`UPDATE ${table} SET ${f} = ? WHERE id = ?`).run(val, id); // sütun adı sabit listeden
      app.emit('settings', {});
      return row(app.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id));
    }],
    ['DELETE', `${path}/:id`, ({ app, params }) => { app.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(int(params.id, 'id')); app.emit('settings', {}); return { ok: true }; }],
  ];
}

export const extraRoutes = [
  ['GET', '/api/subscriptions', ({ app }) => ({ subscriptions: listSubscriptions(app) })],
  ['POST', '/api/subscriptions/archive', async ({ app, json }) => {
    const e = email((await json()).email);
    const ids = app.db.prepare("SELECT m.id FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.from_email = ? AND f.role = 'inbox' ORDER BY m.date DESC LIMIT ?").all(e, MAX_IDS).map((r) => r.id);
    if (!ids.length) return { ok: true, affected: 0, undo_token: null };
    return applyAction(app, { action: 'archive', message_ids: ids });
  }],
  ['GET', '/api/attachments', ({ app, query }) => listAttachments(app, Object.fromEntries(query))],
  ['GET', '/api/messages/:id/eml', async ({ app, params }) => { const { name, raw } = await emlOf(app, int(params.id, 'id')); return download(name, raw); }],
  ['POST', '/api/threads/mute', async ({ app, json }) => muteThreads(app, await json())],
  ['POST', '/api/senders/block', async ({ app, json }) => {
    const b = await json();
    if (typeof b.blocked !== 'boolean') throw new HttpError(400, 'bad_request', 'blocked true/false olmalı');
    return b.blocked ? screenerDecide(app, { email: email(b.email), decision: 'block' }) : unblockSender(app, email(b.email));
  }],
  ['GET', '/api/reminders', ({ app }) => ({ reminders: app.db.prepare('SELECT id, account_id, subject, due_at, created_at FROM reminders ORDER BY due_at').all().map((r) => ({ ...r })) })],
  ['DELETE', '/api/reminders/:id', ({ app, params }) => { app.db.prepare('DELETE FROM reminders WHERE id = ?').run(int(params.id, 'id')); return { ok: true }; }],
  ['POST', '/api/threads/remind/dismiss', async ({ app, json }) => {
    const ids = (await json()).thread_ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_IDS) throw new HttpError(400, 'bad_request', `thread_ids gerekli (en çok ${MAX_IDS})`);
    for (const t of ids) app.db.prepare('UPDATE threads SET reminded_at = NULL WHERE id = ?').run(int(t, 'thread_id'));
    app.emit('mail', { thread_ids: ids.map(Number) });
    return { ok: true };
  }],
  // Yalnız --demo kipinde: arayüz testleri ve tanıtım için olay tetiği. Demo dışında uç yokmuş gibi 404 döner.
  ['POST', '/api/demo/event', async ({ app, json }) => {
    if (!app.demo) throw new HttpError(404, 'not_found', 'Böyle bir uç nokta yok');
    return demoEvent(app, await json());
  }],
  ...crud('/api/templates', 'templates', 'templates', [['name', 100, true], ['subject', 300, false], ['text', 20000, false]]),
  ...crud('/api/searches', 'saved_searches', 'searches', [['name', 100, true], ['query', 500, true]]),
];
