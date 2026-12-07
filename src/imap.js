// Gerçek hesap arka ucu: imapflow ile eşitleme + IDLE, nodemailer ile gönderim.
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import net from 'node:net';
import { decrypt } from './secret.js';
import { ingest, deleteMessages } from './store.js';
import { tx } from './db.js';

const ROLE_BY_FLAG = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'spam', '\\Archive': 'archive', '\\All': 'archive' };
const ROLE_BY_NAME = [
  [/^(sent|sent items|sent messages|sent mail|gönderilmiş öğeler|gönderilenler)$/i, 'sent'],
  [/^(drafts?|taslaklar)$/i, 'drafts'],
  [/^(trash|deleted items|deleted messages|bin|çöp kutusu)$/i, 'trash'],
  [/^(junk|spam|junk e-?mail|bulk mail)$/i, 'spam'],
  [/^(archive|archives|arşiv)$/i, 'archive'],
];

/** En küçük değer; Math.min(...dizi) büyük klasörde argüman sınırını aşar. */
export function minOf(values) {
  let min = null;
  for (const v of values) if (min === null || v < min) min = v;
  return min;
}

export function isLoopbackHost(host) {
  const h = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || (net.isIPv4(h) && h.startsWith('127.'));
}

function imapOptions(c) {
  return {
    host: c.imap_host, port: c.imap_port, secure: c.imap_security === 'tls',
    doSTARTTLS: c.imap_security === 'starttls' ? true : c.imap_security === 'none' ? false : undefined,
    auth: { user: c.username, pass: c.password }, logger: false, autoIdleDelay: 3000,
    connectionTimeout: 20000, greetingTimeout: 15000,
  };
}
function smtpTransport(c) {
  return nodemailer.createTransport({
    host: c.smtp_host, port: c.smtp_port, secure: c.smtp_security === 'tls',
    requireTLS: c.smtp_security === 'starttls', ignoreTLS: c.smtp_security === 'none',
    auth: { user: c.username, pass: c.password }, connectionTimeout: 20000, greetingTimeout: 15000,
  });
}

// Bağlantı hatasını arayüzün gösterebileceği koda çevirir. Mesajda şifre yer almaz.
export function explainError(e) {
  const code = String(e?.code || '');
  const text = String(e?.responseText || e?.response || e?.message || '').replace(/\s+/g, ' ').slice(0, 200);
  if (e?.authenticationFailed || code === 'EAUTH' || /AUTHENTICATIONFAILED|Invalid credentials|535/i.test(text)) {
    return { code: 'auth_failed', message: 'Sunucu kullanıcı adını ya da şifreyi kabul etmedi. Normal şifre yerine uygulama şifresi gerekebilir.', detail: text };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EDNS') return { code: 'host_not_found', message: 'Sunucu adı bulunamadı.', detail: text };
  if (/TLS|SSL|CERT/i.test(code) || /certificate|wrong version number|STARTTLS/i.test(text)) return { code: 'tls_error', message: 'Güvenli bağlantı kurulamadı. Port ve güvenlik türünü (TLS/STARTTLS) denetleyin.', detail: text };
  if (code === 'ETIMEDOUT' || /timeout/i.test(code) || /timed? ?out/i.test(text)) return { code: 'timeout', message: 'Sunucu zamanında yanıt vermedi.', detail: text };
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ESOCKET' || code === 'ECONNECTION' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'NoConnection') return { code: 'connect_failed', message: 'Sunucuya bağlanılamadı. Sunucu adı ve portu denetleyin.', detail: text };
  return { code: 'unknown', message: 'Beklenmeyen bir hata oluştu.', detail: text };
}

/** c: {imap_host, imap_port, imap_security, smtp_*, username, password} -> {ok, imap, smtp, is_gmail} */
export async function testConnection(c) {
  const out = { ok: false, imap: { ok: false }, smtp: { ok: false }, is_gmail: false };
  const client = new ImapFlow(imapOptions(c));
  client.on('error', () => {});
  try {
    await client.connect();
    out.imap = { ok: true };
    out.is_gmail = client.capabilities.has('X-GM-EXT-1');
    await client.logout().catch(() => {});
  } catch (e) { out.imap = { ok: false, ...explainError(e) }; client.close(); }
  const t = smtpTransport(c);
  try { await t.verify(); out.smtp = { ok: true }; } catch (e) { out.smtp = { ok: false, ...explainError(e) }; } finally { t.close(); }
  out.ok = out.imap.ok && out.smtp.ok;
  return out;
}

export class ImapBackend {
  constructor(app, accountId) {
    this.app = app; this.accountId = accountId; this.client = null; this.stopped = true;
    this.connecting = null; this.pollTimer = null; this.pokeTimer = null; this.retryTimer = null; this.retryMs = 5000; this.syncing = null;
  }

  cfg() {
    const a = this.app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(this.accountId);
    if (!a) throw Object.assign(new Error('hesap yok'), { code: 'no_account' });
    return { ...a, password: decrypt(this.app.key, a.secret_enc) };
  }

  start() {
    this.stopped = false;
    this.pollTimer = setInterval(() => this.syncAll().catch(() => {}), this.app.opts.pollMs || 5 * 60 * 1000);
    this.syncAll().catch(() => {});
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.pollTimer); clearTimeout(this.pokeTimer); clearTimeout(this.retryTimer);
    await this.syncing?.catch(() => {});
    const c = this.client; this.client = null;
    if (c) await c.logout().catch(() => c.close());
  }

  async ensure() {
    if (this.client?.usable) return this.client;
    if (!this.connecting) {
      this.connecting = (async () => {
        const c = new ImapFlow(imapOptions(this.cfg()));
        c.on('error', () => {});
        c.on('close', () => { if (this.client === c) { this.client = null; this.scheduleRetry(); } });
        // IDLE bildirimleri: yeni posta, silinme, bayrak değişimi -> o klasörü yeniden eşitle.
        for (const ev of ['exists', 'expunge', 'flags']) c.on(ev, (d) => this.poke(d?.path));
        await c.connect();
        this.client = c; this.retryMs = 5000;
        return c;
      })().finally(() => { this.connecting = null; });
    }
    return this.connecting;
  }

  scheduleRetry() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.syncAll().catch(() => {}), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, 60000);
  }

  poke(path) {
    if (this.stopped || this.inSync) return;
    clearTimeout(this.pokeTimer);
    this.pokeTimer = setTimeout(() => {
      const f = this.app.db.prepare('SELECT * FROM folders WHERE account_id = ? AND path = ?').get(this.accountId, path || 'INBOX');
      if (f) this.syncFolder(f).catch((e) => this.app.log(`eşitleme hatası (hesap ${this.accountId}): ${explainError(e).code}`));
    }, 300);
  }

  inboxPath() {
    return this.app.db.prepare("SELECT path FROM folders WHERE account_id = ? AND role = 'inbox'").get(this.accountId)?.path || 'INBOX';
  }

  // Klasörü kilitleyip işi yapar; sonra IDLE gelen kutusunda sürsün diye oraya döner.
  async withBox(path, fn) {
    const c = await this.ensure();
    const lock = await c.getMailboxLock(path);
    try { return await fn(c); } finally {
      lock.release();
      const inbox = this.inboxPath();
      if (path !== inbox && c.usable) c.getMailboxLock(inbox).then((l) => l.release(), () => {});
    }
  }

  async listFolders() {
    const c = await this.ensure();
    const db = this.app.db;
    const gmail = c.capabilities.has('X-GM-EXT-1');
    const boxes = (await c.list()).filter((b) => !b.flags?.has('\\Noselect'));
    const taken = new Set();
    const withRole = boxes.map((b) => ({ b, role: b.path.toUpperCase() === 'INBOX' ? 'inbox' : ROLE_BY_FLAG[b.specialUse] || null }));
    for (const x of withRole) { if (x.role && taken.has(x.role)) x.role = null; else if (x.role) taken.add(x.role); }
    for (const x of withRole) {
      if (x.role || x.b.specialUse) continue;
      const r = ROLE_BY_NAME.find(([re]) => re.test(x.b.name))?.[1];
      if (r && !taken.has(r)) { x.role = r; taken.add(r); }
    }
    tx(db, () => {
      db.prepare('UPDATE accounts SET is_gmail = ? WHERE id = ?').run(gmail ? 1 : 0, this.accountId);
      for (const { b, role } of withRole) {
        // Gmail'de etiketler All Mail'in kopyasıdır: yalnız rolü olan klasörler eşitlenir.
        const synced = gmail && !role ? 0 : 1;
        db.prepare(`INSERT INTO folders (account_id, path, name, role, synced) VALUES (?,?,?,?,?)
          ON CONFLICT(account_id, path) DO UPDATE SET name = excluded.name, role = excluded.role, synced = excluded.synced`).run(this.accountId, b.path, b.name, role, synced);
      }
      const paths = new Set(boxes.map((b) => b.path));
      for (const f of db.prepare('SELECT id, path FROM folders WHERE account_id = ?').all(this.accountId)) {
        if (paths.has(f.path)) continue;
        deleteMessages(db, db.prepare('SELECT id FROM messages WHERE folder_id = ?').all(f.id).map((r) => r.id));
        db.prepare('DELETE FROM folders WHERE id = ?').run(f.id);
      }
    });
  }

  syncAll() {
    if (this.stopped) return Promise.resolve();
    if (!this.syncing) this.syncing = this._syncAll().finally(() => { this.syncing = null; });
    return this.syncing;
  }

  async _syncAll() {
    const { app } = this;
    app.emit('sync', { account_id: this.accountId, state: 'syncing' });
    this.inSync = true;
    try {
      await this.listFolders();
      const folders = app.db.prepare("SELECT * FROM folders WHERE account_id = ? AND synced = 1 ORDER BY role = 'inbox'").all(this.accountId);
      for (const f of folders) { if (this.stopped) return; await this.syncFolder(f); } // gelen kutusu en son: seçili kalır, IDLE orada
      app.emit('sync', { account_id: this.accountId, state: 'idle' });
    } catch (e) {
      const err = explainError(e);
      app.log(`eşitleme hatası (hesap ${this.accountId}): ${err.code}`);
      app.emit('sync', { account_id: this.accountId, state: 'error', error: { code: err.code, message: err.message } });
      if (!this.client?.usable) this.scheduleRetry();
      throw e;
    } finally { this.inSync = false; }
  }

  async syncFolder(folder) {
    const { app } = this;
    const db = app.db;
    const gmail = !!db.prepare('SELECT is_gmail FROM accounts WHERE id = ?').get(this.accountId)?.is_gmail;
    let changed = false;
    await this.withBox(folder.path, async (c) => {
      const uv = String(c.mailbox.uidValidity);
      const localRows = () => db.prepare('SELECT id, uid, seen, flagged, answered FROM messages WHERE folder_id = ? AND uid IS NOT NULL').all(folder.id);
      if (folder.uidvalidity && folder.uidvalidity !== uv) { deleteMessages(db, localRows().map((r) => r.id)); changed = true; }
      db.prepare('UPDATE folders SET uidvalidity = ? WHERE id = ?').run(uv, folder.id);
      const local = new Map(localRows().map((r) => [r.uid, r]));
      const remote = new Map();
      if (c.mailbox.exists) {
        const limit = app.settings.get().sync_limit;
        const minUid = minOf(local.keys());
        const range = minUid ? `${minUid}:*` : `${Math.max(1, c.mailbox.exists - limit + 1)}:*`;
        for await (const m of c.fetch(range, { uid: true, flags: true }, { uid: !!minUid })) remote.set(m.uid, m.flags);
      }
      const gone = [...local.values()].filter((r) => !remote.has(r.uid));
      if (gone.length) { deleteMessages(db, gone.map((r) => r.id)); changed = true; }
      tx(db, () => {
        for (const [uid, flags] of remote) {
          const r = local.get(uid);
          if (!r) continue;
          const s = flags.has('\\Seen') ? 1 : 0, f = flags.has('\\Flagged') ? 1 : 0, a = flags.has('\\Answered') ? 1 : 0;
          if (s !== r.seen || f !== r.flagged || a !== r.answered) { db.prepare('UPDATE messages SET seen = ?, flagged = ?, answered = ? WHERE id = ?').run(s, f, a, r.id); changed = true; }
        }
      });
      const fresh = [...remote.keys()].filter((u) => !local.has(u)).sort((a, b) => a - b);
      if (await this.fetchInto(c, folder, fresh, gmail)) changed = true;
    });
    if (changed) app.emit('mail', {});
  }

  // shortcut: posta tümüyle (ekleriyle) indirilip veritabanına yazılır; çok büyük kutularda gövdeyi istenince çekmeye geçilmeli.
  async fetchInto(c, folder, uids, gmail) {
    for (let i = 0; i < uids.length; i += 20) {
      const msgs = await c.fetchAll(uids.slice(i, i + 20).join(','), { uid: true, flags: true, source: true, ...(gmail ? { threadId: true } : {}) }, { uid: true });
      for (const m of msgs) {
        if (!m.source) continue;
        await ingest(this.app, { accountId: this.accountId, folderId: folder.id, uid: m.uid, raw: m.source, flags: m.flags || new Set(), gmThrid: m.threadId || null });
      }
    }
    return uids.length > 0;
  }

  /** Yerelde en eski postadan daha eski `count` postayı indirir; indirilen sayıyı döner. */
  async loadOlder(folder, count) {
    const db = this.app.db;
    const min = db.prepare('SELECT MIN(uid) u FROM messages WHERE folder_id = ? AND uid IS NOT NULL').get(folder.id).u;
    if (!min || min <= 1) return 0;
    const gmail = !!db.prepare('SELECT is_gmail FROM accounts WHERE id = ?').get(this.accountId)?.is_gmail;
    const n = await this.withBox(folder.path, async (c) => {
      const older = [];
      for await (const m of c.fetch(`1:${min - 1}`, { uid: true }, { uid: true })) older.push(m.uid);
      const take = older.sort((a, b) => a - b).slice(-count);
      await this.fetchInto(c, folder, take, gmail);
      return take.length;
    });
    if (n) this.app.emit('mail', {});
    return n;
  }

  async setFlags(folder, uids, { seen, flagged }) {
    await this.withBox(folder.path, async (c) => {
      const set = uids.join(',');
      for (const [flag, on] of [['\\Seen', seen], ['\\Flagged', flagged]]) {
        if (on == null) continue;
        await (on ? c.messageFlagsAdd(set, [flag], { uid: true }) : c.messageFlagsRemove(set, [flag], { uid: true }));
      }
    });
  }

  /** -> Map(eski uid -> yeni uid); sunucu UIDPLUS vermezse boş (yeni uid sonraki eşitlemede Message-ID ile eşlenir). */
  async move(folder, uids, dest) {
    return this.withBox(folder.path, async (c) => (await c.messageMove(uids.join(','), dest.path, { uid: true }))?.uidMap || new Map());
  }

  async createFolder(name) {
    const c = await this.ensure();
    return (await c.mailboxCreate(name)).path;
  }

  async send(raw, envelope) {
    const t = smtpTransport(this.cfg());
    try { const info = await t.sendMail({ envelope, raw }); return { rejected: (info.rejected || []).map(String) }; } finally { t.close(); }
  }

  /** Gönderilenler'e kopya yazar. Gmail kendisi kaydettiği için undefined döner. */
  async appendSent(sent, raw) {
    if (this.cfg().is_gmail) return undefined;
    const c = await this.ensure();
    return (await c.append(sent.path, raw, ['\\Seen']))?.uid ?? null;
  }
}
