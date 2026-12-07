// Send queue (undo send + scheduled send), drafts, uploads, reply/forward prefill.
import crypto from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import addressparser from 'nodemailer/lib/addressparser';
import { tx } from './db.js';
import { HttpError } from './http-error.js';
import { ingest, messageRefs } from './store.js';
import { ensureRoleFolder, loadAttachment } from './mail.js';

const EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

export function parseAddressList(v) {
  const list = Array.isArray(v) ? v : v ? [v] : [];
  const out = [];
  for (const item of list) {
    if (item && typeof item === 'object') { out.push({ name: String(item.name || ''), email: String(item.email || '').trim() }); continue; }
    for (const a of addressparser(String(item))) {
      for (const x of a.group || [a]) out.push({ name: x.name || '', email: (x.address || '').trim() });
    }
  }
  for (const a of out) if (!EMAIL.test(a.email) || /[\r\n]/.test(a.name)) throw new HttpError(400, 'bad_address', `Geçersiz adres: ${a.email || a.name}`);
  return out;
}

function account(app, id) {
  const a = app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(400, 'bad_request', 'account_id geçersiz');
  return a;
}

function normalize(app, p) {
  const acc = account(app, p.account_id);
  const to = parseAddressList(p.to), cc = parseAddressList(p.cc), bcc = parseAddressList(p.bcc);
  if (!to.length && !cc.length && !bcc.length) throw new HttpError(400, 'bad_request', 'En az bir alıcı gerekli');
  if (p.subject != null && typeof p.subject !== 'string') throw new HttpError(400, 'bad_request', 'subject metin olmalı');
  if (p.text != null && typeof p.text !== 'string') throw new HttpError(400, 'bad_request', 'text metin olmalı');
  if (p.html != null && typeof p.html !== 'string') throw new HttpError(400, 'bad_request', 'html metin olmalı');
  const uploads = (p.attachments || []).map(Number);
  const fwd = (p.forward_attachment_ids || []).map(Number);
  for (const id of uploads) if (!app.db.prepare('SELECT 1 FROM uploads WHERE id = ?').get(id)) throw new HttpError(400, 'bad_request', `upload ${id} yok`);
  for (const id of fwd) if (!app.db.prepare('SELECT 1 FROM attachments WHERE id = ?').get(id)) throw new HttpError(400, 'bad_request', `ek ${id} yok`);
  const remind = p.remind_days == null ? null : Number(p.remind_days);
  if (remind !== null && !(Number.isInteger(remind) && remind >= 1 && remind <= 60)) throw new HttpError(400, 'bad_request', 'remind_days 1-60 arası tam sayı olmalı');
  let in_reply_to = null, references = [];
  if (p.reply_to_message_id) {
    const m = app.db.prepare('SELECT id, msgid FROM messages WHERE id = ?').get(Number(p.reply_to_message_id));
    if (!m) throw new HttpError(400, 'bad_request', 'reply_to_message_id geçersiz');
    if (m.msgid) { in_reply_to = m.msgid; references = [...messageRefs(app.db, m.id).filter((r) => r !== m.msgid), m.msgid]; }
  }
  return {
    account_id: acc.id, to, cc, bcc, subject: p.subject || '', text: p.text || '', html: p.html || null,
    attachments: uploads, forward_attachment_ids: fwd, reply_to_message_id: p.reply_to_message_id ? Number(p.reply_to_message_id) : null,
    in_reply_to, references, remind_days: remind,
  };
}

export function queueSend(app, p) {
  const data = normalize(app, p);
  const undoSec = app.settings.get().undo_send_seconds;
  let sendAt = p.send_at != null ? Number(p.send_at) : Date.now() + undoSec * 1000;
  if (!Number.isSafeInteger(sendAt)) throw new HttpError(400, 'bad_request', 'send_at ms cinsinden zaman olmalı');
  if (sendAt < Date.now()) sendAt = Date.now();
  const id = tx(app.db, () => {
    if (p.draft_id) app.db.prepare('DELETE FROM drafts WHERE id = ?').run(Number(p.draft_id));
    return Number(app.db.prepare("INSERT INTO outbox (account_id, data, send_at, status, created_at) VALUES (?, ?, ?, 'queued', ?)")
      .run(data.account_id, JSON.stringify(data), sendAt, Date.now()).lastInsertRowid);
  });
  app.emit('outbox', { id, status: 'queued' });
  return { id, send_at: sendAt, status: 'queued' };
}

// Arayüzün ek adlarını gösterebilmesi için yükleme bilgisi (silinmiş yüklemeler listede yer almaz).
const attachmentFiles = (db, ids) => (ids || []).map((id) => db.prepare('SELECT id, filename, size, mime FROM uploads WHERE id = ?').get(Number(id))).filter(Boolean).map((r) => ({ ...r }));

export function listOutbox(app) {
  return app.db.prepare("SELECT * FROM outbox WHERE status IN ('queued','sending','failed') ORDER BY send_at").all()
    .map((r) => { const d = JSON.parse(r.data); return { id: r.id, account_id: r.account_id, send_at: r.send_at, status: r.status, error: r.error, to: d.to, subject: d.subject, attachment_files: attachmentFiles(app.db, d.attachments) }; });
}

// Cancel = "undo send" / unschedule. The message comes back as a draft.
export function cancelOutbox(app, id) {
  const r = app.db.prepare('SELECT * FROM outbox WHERE id = ?').get(Number(id));
  if (!r) throw new HttpError(404, 'not_found', 'kuyrukta yok');
  if (r.status !== 'queued' && r.status !== 'failed') throw new HttpError(409, 'too_late', 'Posta gönderildi ya da gönderiliyor');
  const draftId = tx(app.db, () => {
    app.db.prepare('DELETE FROM outbox WHERE id = ?').run(r.id);
    return Number(app.db.prepare('INSERT INTO drafts (account_id, data, updated_at) VALUES (?, ?, ?)').run(r.account_id, r.data, Date.now()).lastInsertRowid);
  });
  app.emit('outbox', { id: r.id, status: 'cancelled' });
  return { ok: true, draft_id: draftId };
}

export async function buildRaw(app, data) {
  const acc = account(app, data.account_id);
  const domain = acc.email.split('@')[1] || 'localhost';
  const need = (table, id) => {
    const a = app.db.prepare(`SELECT filename, mime, content FROM ${table} WHERE id = ?`).get(id); // tablo adı sabit
    // Ek kaybolduysa posta eksik gitmesin: gönderimden önce dur.
    if (!a) throw Object.assign(new Error('attachment_missing'), { code: 'attachment_missing' });
    return { filename: a.filename, contentType: a.mime, content: Buffer.from(a.content) };
  };
  // İletilen ek henüz indirilmemişse (tembel ek) önce posta sunucusundan çekilir.
  for (const id of data.forward_attachment_ids) if (app.db.prepare('SELECT 1 FROM attachments WHERE id = ?').get(id)) await loadAttachment(app, id);
  const atts = [...data.attachments.map((id) => need('uploads', id)), ...data.forward_attachment_ids.map((id) => need('attachments', id))];
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const fmt = (l) => l.map((a) => ({ name: a.name, address: a.email }));
  const node = new MailComposer({
    from: { name: acc.name, address: acc.email }, to: fmt(data.to), cc: fmt(data.cc), bcc: fmt(data.bcc),
    subject: data.subject, text: data.text, html: data.html || undefined, attachments: atts,
    messageId, inReplyTo: data.in_reply_to || undefined,
    references: data.references.length ? data.references.join(' ') : undefined,
  }).compile();
  return { raw: await node.build(), envelope: node.getEnvelope(), messageId };
}

// Yükleme, onu kullanan başka bir kuyruk kaydı ya da taslak varken silinmez.
function uploadInUse(db, id) {
  const uses = (rows) => rows.some((r) => (JSON.parse(r.data).attachments || []).map(Number).includes(id));
  return uses(db.prepare('SELECT data FROM outbox').all()) || uses(db.prepare('SELECT data FROM drafts').all());
}

export async function processOutbox(app, now = Date.now()) {
  const due = app.db.prepare("SELECT * FROM outbox WHERE status = 'queued' AND send_at <= ? ORDER BY send_at").all(now);
  for (const r of due) {
    if (app.db.prepare("UPDATE outbox SET status = 'sending' WHERE id = ? AND status = 'queued'").run(r.id).changes !== 1) continue;
    const data = JSON.parse(r.data);
    try {
      const { raw, envelope, messageId } = await buildRaw(app, data);
      const backend = app.backend(r.account_id);
      // Sunucu bazı alıcıları reddedip postayı yine de kabul edebilir (kısmi teslim).
      const rejected = ((await backend.send(raw, envelope))?.rejected || []).map((x) => String(x).toLowerCase());
      const all = [...data.to, ...data.cc, ...data.bcc];
      for (const a of all) {
        if (!rejected.includes(a.email.toLowerCase())) app.db.prepare('INSERT INTO contacts (email, sent_to) VALUES (?, 1) ON CONFLICT(email) DO UPDATE SET sent_to = 1').run(a.email.toLowerCase());
      }
      // "Yanıt gelmezse hatırlat": gönderilen postanın Message-ID'siyle beklemeye alınır (mail.js fireReminders).
      if (data.remind_days) app.db.prepare('INSERT INTO reminders (account_id, msgid, subject, due_at, created_at) VALUES (?,?,?,?,?)').run(r.account_id, messageId, data.subject, now + data.remind_days * 86400e3, now);
      if (data.reply_to_message_id) app.db.prepare('UPDATE messages SET answered = 1, needs_reply = 0 WHERE id = ?').run(data.reply_to_message_id);
      // Posta gitti; Gönderilenler kopyası yazılamazsa kayıt "failed" olmamalı (yeniden deneme çift gönderir).
      try {
        const sent = await ensureRoleFolder(app, r.account_id, 'sent');
        const uid = await backend.appendSent(sent, raw);
        if (uid !== undefined) await ingest(app, { accountId: r.account_id, folderId: sent.id, uid, raw, flags: new Set(['\\Seen']) });
      } catch (e) { app.log(`Gönderilenler kopyası yazılamadı (hesap ${r.account_id}): ${e.code || e.name}`); }
      if (rejected.length) {
        // Kayıt kuyrukta kalır ama alıcıları yalnız reddedilenlerdir: "yeniden dene" kabul edenlere ikinci kez göndermez.
        const keep = (l) => l.filter((a) => rejected.includes(a.email.toLowerCase()));
        const error = `rejected: ${rejected.join(', ')}`.slice(0, 300);
        app.db.prepare("UPDATE outbox SET status = 'failed', error = ?, data = ? WHERE id = ?").run(error, JSON.stringify({ ...data, to: keep(data.to), cc: keep(data.cc), bcc: keep(data.bcc) }), r.id);
        app.emit('outbox', { id: r.id, status: 'failed', error, rejected });
      } else {
        app.db.prepare('DELETE FROM outbox WHERE id = ?').run(r.id);
        for (const id of data.attachments) if (!uploadInUse(app.db, id)) app.db.prepare('DELETE FROM uploads WHERE id = ?').run(id);
        app.emit('outbox', { id: r.id, status: 'sent' });
      }
      app.emit('mail', {});
    } catch (e) {
      app.db.prepare("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?").run(String(e.message).slice(0, 300), r.id);
      app.emit('outbox', { id: r.id, status: 'failed', error: String(e.message).slice(0, 300) });
      app.log(`gönderim başarısız (outbox ${r.id}): ${e.code || e.message}`);
    }
  }
}

export function retryOutbox(app, id) {
  const ch = app.db.prepare("UPDATE outbox SET status = 'queued', error = NULL, send_at = ? WHERE id = ? AND status = 'failed'").run(Date.now(), Number(id)).changes;
  if (!ch) throw new HttpError(404, 'not_found', 'başarısız kuyruk kaydı yok');
  return { ok: true };
}

// ---- drafts (local only) ----
export function saveDraft(app, id, body) {
  const data = JSON.stringify({ ...body, account_id: body.account_id ?? null });
  if (data.length > 2e6) throw new HttpError(413, 'too_large', 'taslak çok büyük');
  if (id) {
    if (!app.db.prepare('UPDATE drafts SET data = ?, account_id = ?, updated_at = ? WHERE id = ?').run(data, body.account_id ?? null, Date.now(), Number(id)).changes) throw new HttpError(404, 'not_found', 'taslak yok');
    return { id: Number(id) };
  }
  return { id: Number(app.db.prepare('INSERT INTO drafts (account_id, data, updated_at) VALUES (?, ?, ?)').run(body.account_id ?? null, data, Date.now()).lastInsertRowid) };
}
export function listDrafts(app) {
  return app.db.prepare('SELECT * FROM drafts ORDER BY updated_at DESC').all().map((d) => { const data = JSON.parse(d.data); return { id: d.id, updated_at: d.updated_at, ...data, attachment_files: attachmentFiles(app.db, data.attachments) }; });
}

// ---- uploads ----
export function saveUpload(app, { filename, mime, content }) {
  const name = String(filename || 'ek').replace(/[\r\n\\/]/g, '_').slice(0, 200);
  const id = Number(app.db.prepare('INSERT INTO uploads (filename, mime, size, content, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(name, String(mime || 'application/octet-stream').slice(0, 100), content.length, content, Date.now()).lastInsertRowid);
  return { id, filename: name, size: content.length, mime };
}

// ---- reply / forward prefill ----
const RE = /^(re|ynt|yanıt|aw|sv)\s*:\s*/i, FW = /^(fwd?|ilt|wg|tr)\s*:\s*/i;
export function composePrefill(app, { mode, message_id, tz }) {
  const m = app.db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(message_id));
  if (!m) throw new HttpError(404, 'not_found', 'posta yok');
  const acc = account(app, m.account_id);
  const mine = new Set(app.db.prepare('SELECT lower(email) e FROM accounts').all().map((r) => r.e));
  const replyTo = JSON.parse(m.reply_to_json);
  const fromMe = mine.has(m.from_email);
  // tz: istemcinin Date#getTimezoneOffset() değeri (dakika). Sunucu saat dilimi tahmin etmez; verilmezse saat UTC diye etiketlenir.
  const off = tz == null || tz === '' ? null : Number(tz);
  if (off !== null && !(Number.isInteger(off) && Math.abs(off) <= 900)) throw new HttpError(400, 'bad_request', 'tz dakika cinsinden tam sayı olmalı');
  const when = new Date(m.date - (off || 0) * 60000).toISOString().replace('T', ' ').slice(0, 16) + (off === null ? ' UTC' : '');
  const quote = `\n\n${when}, ${m.from_name || m.from_email} <${m.from_email}>:\n` + m.text.split('\n').map((l) => `> ${l}`).join('\n');
  if (mode === 'reply' || mode === 'reply_all') {
    let to = fromMe ? JSON.parse(m.to_json) : replyTo.length ? replyTo : [{ name: m.from_name, email: m.from_email }];
    let cc = [];
    if (mode === 'reply_all') {
      const seen = new Set([...mine, ...to.map((a) => a.email)]);
      cc = [...JSON.parse(m.to_json), ...JSON.parse(m.cc_json)].filter((a) => !seen.has(a.email) && seen.add(a.email));
    }
    return { account_id: acc.id, to, cc, bcc: [], subject: RE.test(m.subject) ? m.subject : `Re: ${m.subject}`, text: quote, reply_to_message_id: m.id, signature: acc.signature, quoted_date: m.date };
  }
  if (mode === 'forward') {
    const atts = app.db.prepare('SELECT id, filename, size FROM attachments WHERE message_id = ? AND inline = 0').all(m.id);
    const head = `\n\n---------- İletilen ileti / Forwarded message ----------\nFrom: ${m.from_name} <${m.from_email}>\nDate: ${when}\nSubject: ${m.subject}\n\n`;
    return { account_id: acc.id, to: [], cc: [], bcc: [], subject: FW.test(m.subject) ? m.subject : `Fwd: ${m.subject}`, text: head + m.text, forward_attachment_ids: atts.map((a) => a.id), forward_attachments: atts, signature: acc.signature, quoted_date: m.date };
  }
  throw new HttpError(400, 'bad_request', "mode 'reply', 'reply_all' ya da 'forward' olmalı");
}
