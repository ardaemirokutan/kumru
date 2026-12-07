// Test yardımcıları: bellekte uygulama, sahte hesap, ham posta üretici, yerel HTTP istemcisi.
import MailComposer from 'nodemailer/lib/mail-composer';
import { createApp } from '../../src/app.js';
import { createServer } from '../../src/server.js';
import { insertAccount } from '../../src/accounts.js';
import { ingest } from '../../src/store.js';

export function fakeBackend() {
  const calls = [];
  const rec = (name, ret) => async (...a) => { calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
  return { calls, failSend: null, start() {}, async stop() {}, syncAll: rec('syncAll'), loadOlder: rec('loadOlder', 0),
    setFlags: rec('setFlags'), move: rec('move', () => new Map()), createFolder: rec('createFolder', (n) => n),
    async send(raw, envelope) { if (this.failSend) throw new Error(this.failSend); calls.push(['send', raw, envelope]); }, appendSent: rec('appendSent', null) };
}

/** Bellekte uygulama + bir hesap (ben@example.com) ve standart klasörler. */
export async function makeApp(opts = {}) {
  const backend = fakeBackend();
  const app = await createApp({ quiet: true, backend, ...opts });
  const accountId = insertAccount(app, { name: 'Ben', email: 'ben@example.com', provider: 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@example.com', password: 'gizli-sifre' });
  const folders = {};
  for (const role of ['inbox', 'sent', 'drafts', 'archive', 'spam', 'trash']) {
    folders[role] = Number(app.db.prepare('INSERT INTO folders (account_id, path, name, role) VALUES (?,?,?,?)').run(accountId, role === 'inbox' ? 'INBOX' : role, role, role).lastInsertRowid);
  }
  let uid = 0;
  const add = async (m = {}) => {
    const raw = await new MailComposer({
      from: m.from || 'Ali Veli <ali@example.net>', to: m.to || 'ben@example.com', cc: m.cc, subject: m.subject ?? 'Konu', text: m.text ?? 'Merhaba', html: m.html,
      messageId: m.id, inReplyTo: m.inReplyTo, references: m.references, date: m.date || new Date(Date.now() - 60000), headers: m.headers, attachments: m.attachments,
    }).compile().build();
    return ingest(app, { accountId, folderId: folders[m.folder || 'inbox'], uid: m.uid === undefined ? ++uid : m.uid, raw, flags: new Set(m.flags || []), gmThrid: m.gmThrid || null });
  };
  const msg = (id) => app.db.prepare('SELECT m.*, f.role FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?').get(id);
  return { app, backend, accountId, folders, add, msg };
}

/** Sunucuyu boş bir portta açar; oturum çerezli istek yardımcıları döner. */
export async function serve(app, opts = {}) {
  const srv = createServer(app, { port: 0, ...opts });
  const port = await srv.listen();
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ key: srv.launchKey }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const req = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, redirect: 'manual', headers: { cookie, origin: base, ...(body !== undefined && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body) });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* JSON olmayan yanıt */ }
    return { status: res.status, headers: res.headers, text, json };
  };
  return { base, port, cookie, login, srv, req, get: (p, h) => req('GET', p, undefined, h), post: (p, b, h) => req('POST', p, b ?? {}, h), close: async () => { await srv.close(); await app.close(); } };
}
