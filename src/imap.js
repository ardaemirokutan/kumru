// Gerçek hesap arka ucu: imapflow ile eşitleme + IDLE, nodemailer ile gönderim.
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import net from 'node:net';
import { decrypt } from './secret.js';
import { prepareIngest, deleteMessages, STALE_COPIES } from './store.js';
import { tx } from './db.js';
import { onNewInboxMessage } from './mail.js';

// Tek FETCH komutundaki posta sayısı (her parti 2 gidiş-dönüş; büyük ekler tembel). Rust: kumru_mail::FETCH_CHUNK.
const FETCH_CHUNK = 100;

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

// OAuth hesabında c.accessToken dolu gelir: imapflow XOAUTH2/OAUTHBEARER, nodemailer XOAUTH2 kullanır.
// nodemailer'a refreshToken/clientId VERİLMEZ: yenilemeyi kendi başına (başka uçlara) yapmasın, yalnız oauth.js yapsın.
export function imapOptions(c) {
  return {
    host: c.imap_host, port: c.imap_port, secure: c.imap_security === 'tls',
    doSTARTTLS: c.imap_security === 'starttls' ? true : c.imap_security === 'none' ? false : undefined,
    auth: c.accessToken ? { user: c.username, accessToken: c.accessToken } : { user: c.username, pass: c.password }, logger: false, autoIdleDelay: 3000,
    // RFC 2177: IDLE 29 dakikadan önce yenilenmeli; sessizce kopan bağlantı böylece fark edilir.
    connectionTimeout: 20000, greetingTimeout: 15000, maxIdleTime: 9 * 60 * 1000,
  };
}
export function smtpOptions(c) {
  return {
    host: c.smtp_host, port: c.smtp_port, secure: c.smtp_security === 'tls',
    requireTLS: c.smtp_security === 'starttls', ignoreTLS: c.smtp_security === 'none',
    auth: c.accessToken ? { type: 'OAuth2', user: c.username, accessToken: c.accessToken } : { user: c.username, pass: c.password },
    connectionTimeout: 20000, greetingTimeout: 15000,
  };
}
const smtpTransport = (c) => nodemailer.createTransport(smtpOptions(c));

// Bağlantı hatasını arayüzün gösterebileceği koda çevirir. Mesajda şifre yer almaz.
export function explainError(e) {
  const code = String(e?.code || '');
  if (code === 'reauth_required') return { code, message: e.message, detail: '' }; // oauth.js: yenileme anahtarı reddedildi
  const text = String(e?.responseText || e?.response || e?.message || '').replace(/\s+/g, ' ').slice(0, 200);
  if (/too many simultaneous connections|too many connections|connection limit/i.test(text)) return { code: 'too_many_connections', message: 'Sağlayıcı bu hesap için eşzamanlı bağlantı sınırına ulaşıldığını bildirdi. Başka cihazlardaki posta programlarını kapatıp yeniden deneyin.', detail: text };
  if (e?.serverResponseCode === 'OVERQUOTA' || /OVERQUOTA|quota exceeded|over quota|bandwidth limit/i.test(text)) return { code: 'over_quota', message: 'Sağlayıcı kota sınırının aşıldığını bildirdi (depolama ya da günlük aktarım). Bir süre sonra yeniden denenir.', detail: text };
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

// ---- tembel ek indirme: BODYSTRUCTURE'a bakıp büyük ekleri atlayarak postayı yeniden kurma ----
const isMulti = (n) => !!n?.childNodes?.length && /^multipart\//i.test(n.type || '');

/** -> atlanacak (sonradan indirilecek) yaprak düğümler; kök çok parçalı değilse ya da atlanacak ek yoksa boş. */
export function lazyParts(bs, threshold) {
  const out = [];
  if (!isMulti(bs) || !(threshold > 0)) return out;
  (function walk(n) {
    if (isMulti(n)) { n.childNodes.forEach(walk); return; }
    const bodyText = /^text\/(plain|html)$/i.test(n.type || '') && n.disposition !== 'attachment';
    if (n.part && !bodyText && (n.size || 0) > threshold) out.push(n);
  })(bs);
  return out;
}

/** Atlananlar dışındaki yaprak parçaların BODY[...] anahtarları. */
export function lazyFetchKeys(bs, skip) {
  const keys = [];
  (function walk(n) {
    if (isMulti(n)) n.childNodes.forEach(walk);
    else if (n.part && !skip.has(n.part)) keys.push(n.part);
  })(bs);
  return keys;
}

// Parça başlıkları sunucudan (BODY[n.MIME]) istenmez, BODYSTRUCTURE'dan kurulur: bazı sunucular iç içe parçalarda yanlış
// MIME başlığı döndürüyor (GreenMail 2.1.9'da görüldü). Böylece gönderenin parça başlıkları da postaya hiç girmez.
const param = (k, v) => (/^[\x20-\x7e]*$/.test(v) && !/["\\\r\n]/.test(v) ? `${k}="${v}"` : `${k}*=UTF-8''${encodeURIComponent(v)}`);
const params = (o) => Object.entries(o || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => `; ${param(k, v)}`).join('');
function mimeHeader(n) {
  const clean = (v) => String(v).replace(/[\r\n]+/g, ' ');
  const lines = [`Content-Type: ${clean(n.type || 'application/octet-stream')}${clean(params(n.parameters))}`];
  if (n.encoding) lines.push(`Content-Transfer-Encoding: ${clean(n.encoding)}`);
  if (n.id) lines.push(`Content-ID: ${clean(n.id)}`);
  if (n.disposition) lines.push(`Content-Disposition: ${clean(n.disposition)}${clean(params(n.dispositionParameters))}`);
  return lines.join('\r\n') + '\r\n';
}

/** Başlık + parçalardan RFC 822 kaynağı kurar; atlanan ekler boş gövdeli, X-Kumru-Part işaretli parça olarak kalır. */
export function assembleLazy(headers, bs, parts, skip) {
  const get = (k) => { const v = parts.get(k.toLowerCase()); if (v == null) throw new Error(`eksik parça: ${k}`); return v; };
  const body = (n) => {
    if (!isMulti(n)) return [get(n.part)];
    const b = n.parameters?.boundary;
    if (!b) throw new Error('sınır (boundary) yok');
    const out = [];
    for (const ch of n.childNodes) {
      out.push(Buffer.from(`--${b}\r\n${mimeHeader(ch)}`));
      if (skip.has(ch.part)) out.push(Buffer.from(`X-Kumru-Part: ${ch.part}\r\nX-Kumru-Size: ${ch.size || 0}\r\n\r\n\r\n`));
      else out.push(Buffer.from('\r\n'), ...body(ch), Buffer.from('\r\n'));
    }
    out.push(Buffer.from(`--${b}--\r\n`));
    return out;
  };
  return Buffer.concat([Buffer.from(headers.toString('latin1').replace(/[\r\n]+$/, '') + '\r\n\r\n', 'latin1'), ...body(bs)]);
}

const lowerKeys = (map) => new Map([...(map || [])].map(([k, v]) => [String(k).toLowerCase(), v]));

export class ImapBackend {
  constructor(app, accountId) {
    this.app = app; this.accountId = accountId; this.client = null; this.stopped = true;
    this.connecting = null; this.pollTimer = null; this.pokeTimer = null; this.retryTimer = null; this.retryMs = 5000; this.syncing = null;
    // Hesap satırında gösterilen durum: connecting | syncing | connected | auth_error | offline | error
    this.status = { state: 'connecting', error: null, last_sync: null };
  }

  setStatus(state, error = null) {
    this.status = { state, error, last_sync: state === 'connected' ? Date.now() : this.status.last_sync };
    const legacy = state === 'syncing' ? 'syncing' : state === 'connected' ? 'idle' : 'error';
    this.app.emit('sync', { account_id: this.accountId, state: legacy, status: this.status, ...(error ? { error } : {}) });
  }

  isGmail() { return !!this.app.db.prepare('SELECT is_gmail FROM accounts WHERE id = ?').get(this.accountId)?.is_gmail; }

  /** Bağlantı ayarı + kimlik. OAuth hesabında erişim anahtarı bellekten gelir, süresi dolmak üzereyse önce yenilenir. */
  async cfg({ force = false } = {}) {
    const a = this.app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(this.accountId);
    if (!a) throw Object.assign(new Error('hesap yok'), { code: 'no_account' });
    if (a.auth === 'oauth') return { ...a, secret_enc: undefined, accessToken: await this.app.oauth.accessToken(a.id, { force }) };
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
        // Hesap başına TEK IMAP bağlantısı (eşitleme, IDLE, eylemler, ek indirme aynı bağlantıda sıraya girer):
        // sağlayıcıların eşzamanlı bağlantı sınırının (Gmail 15, Yahoo/iCloud daha düşük) çok altında kalınır.
        const open = async (force) => {
          const cfg = await this.cfg({ force });
          const c = this.app.opts.imapClient ? this.app.opts.imapClient(imapOptions(cfg), this.accountId) : new ImapFlow(imapOptions(cfg));
          c.on('error', () => {});
          c.on('close', () => { if (this.client === c) { this.client = null; this.scheduleRetry(); } });
          // IDLE bildirimleri: yeni posta, silinme, bayrak değişimi -> o klasörü yeniden eşitle.
          for (const ev of ['exists', 'expunge', 'flags']) c.on(ev, (d) => this.poke(d?.path));
          try { await c.connect(); } catch (e) { e.oauth = !!cfg.accessToken; throw e; }
          return c;
        };
        // OAuth: sunucu bağlantıyı anahtar süresi dolunca kapatır; yeniden bağlanırken cfg() taze anahtar verir. Bellekteki
        // anahtar erken geçersiz kaldıysa (iptal) bir kez zorla yenilenip yeniden denenir; o da olmazsa auth_error.
        const c = await open(false).catch((e) => { if (e.oauth && e.authenticationFailed) return open(true); throw e; });
        this.client = c; this.retryMs = 5000;
        return c;
      })().finally(() => { this.connecting = null; });
    }
    return this.connecting;
  }

  scheduleRetry() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    // Kimlik hatasında sık deneme hesabı kilitletebilir: 15 dakikada bir. Diğerlerinde 5 sn'den 5 dk'ya katlanarak.
    const wait = this.status.state === 'auth_error' ? 15 * 60 * 1000 : this.retryMs;
    this.retryTimer = setTimeout(() => this.syncAll().catch(() => {}), this.app.opts.retryMs ?? wait);
    this.retryTimer.unref?.();
    this.retryMs = Math.min(this.retryMs * 2, 5 * 60 * 1000);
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
    // Önce sunucunun SPECIAL-USE bayrağı (imapflow: specialUseSource 'extension'/'user'); ada göre tahmin yalnız boş kalan roller için.
    const byFlag = (b) => (b.specialUseSource === 'name' ? null : ROLE_BY_FLAG[b.specialUse] || null);
    const withRole = boxes.map((b) => ({ b, role: b.path.toUpperCase() === 'INBOX' ? 'inbox' : byFlag(b) }));
    // Hem \Archive hem \All varsa (Gmail dışı) gerçek arşiv klasörü önce gelir.
    withRole.sort((a, b) => (b.b.specialUse === '\\Archive') - (a.b.specialUse === '\\Archive'));
    for (const x of withRole) { if (x.role && taken.has(x.role)) x.role = null; else if (x.role) taken.add(x.role); }
    for (const x of withRole) {
      if (x.role || x.b.specialUseSource !== 'name') continue;
      const r = ROLE_BY_FLAG[x.b.specialUse];
      if (r && !taken.has(r)) { x.role = r; taken.add(r); }
    }
    for (const x of withRole) {
      if (x.role || (x.b.specialUse && x.b.specialUseSource !== 'name')) continue;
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
    this.setStatus('syncing');
    this.inSync = true;
    try {
      await this.listFolders();
      // Gelen kutusu önce (kullanıcı ilk onu görür); Gmail'de "Tüm Postalar" en son: diğer klasörlerde olan posta orada yeniden indirilmez.
      const folders = app.db.prepare("SELECT * FROM folders WHERE account_id = ? AND synced = 1 ORDER BY role = 'archive', role <> 'inbox', id").all(this.accountId);
      for (const f of folders) { if (this.stopped) return; await this.syncFolder(f); } // withBox her işten sonra gelen kutusuna döner: IDLE orada
      if (!this.isGmail()) {
        // Yalnız taşıma kanıtı olan kopya: uid'siz her satır bayat değildir (ör. APPEND uid vermeyen Gönderilenler kopyası).
        const stale = app.db.prepare(STALE_COPIES).all(this.accountId).map((r) => r.id);   // kanıt satırla birlikte silinir (ON DELETE CASCADE)
        if (stale.length) { deleteMessages(app.db, stale); app.emit('mail', {}); }
      }
      this.setStatus('connected');
    } catch (e) {
      const err = explainError(e);
      app.log(`eşitleme hatası (hesap ${this.accountId}): ${err.code}`);
      const offline = ['host_not_found', 'connect_failed', 'timeout', 'tls_error'].includes(err.code);
      if (e.oauth && err.code === 'auth_failed') err.message = 'Sunucu girişi kabul etmedi. Yeniden giriş yapın; sorun sürerse hesabınızda IMAP erişiminin açık olduğunu denetleyin.';
      this.setStatus(['auth_failed', 'reauth_required'].includes(err.code) ? 'auth_error' : offline ? 'offline' : 'error', { code: err.code, message: err.message });
      if (!this.client?.usable || err.code === 'over_quota' || err.code === 'too_many_connections') this.scheduleRetry();
      throw e;
    } finally { this.inSync = false; }
  }

  async syncFolder(folder) {
    const { app } = this;
    const db = app.db;
    const gmail = this.isGmail();
    // Gmail "Tüm Postalar": her posta burada da durur. Başka klasörde yerel kopyası olan posta (X-GM-MSGID ile) burada tutulmaz.
    const allMail = gmail && folder.role === 'archive';
    const elsewhere = (gm) => !!gm && !!db.prepare('SELECT 1 FROM messages WHERE account_id = ? AND gm_msgid = ? AND folder_id <> ?').get(this.accountId, gm, folder.id);
    let changed = false, live = false;
    const arrived = []; // gelen kutusuna yeni inen postalar; kural eylemleri kilit bırakıldıktan sonra çalışır
    await this.withBox(folder.path, async (c) => {
      const uv = String(c.mailbox.uidValidity);
      const localRows = () => db.prepare('SELECT id, uid, seen, flagged, answered, gm_msgid FROM messages WHERE folder_id = ? AND uid IS NOT NULL').all(folder.id);
      const firstSync = !folder.uidvalidity;
      if (folder.uidvalidity && folder.uidvalidity !== uv) { deleteMessages(db, localRows().map((r) => r.id)); changed = true; }
      db.prepare('UPDATE folders SET uidvalidity = ? WHERE id = ?').run(uv, folder.id);
      const local = new Map(localRows().map((r) => [r.uid, r]));
      const remote = new Map(), gmIds = new Map();
      if (c.mailbox.exists) {
        const limit = app.settings.get().sync_limit;
        const minUid = minOf(local.keys());
        const range = minUid ? `${minUid}:*` : `${Math.max(1, c.mailbox.exists - limit + 1)}:*`;
        for await (const m of c.fetch(range, { uid: true, flags: true }, { uid: !!minUid })) {
          // \Deleted işaretli (başka istemcide silinmiş, henüz EXPUNGE edilmemiş) posta silinmiş sayılır: indirilmez, yerelde kalmaz.
          if (m.flags?.has('\\Deleted')) continue;
          remote.set(m.uid, m.flags || new Set()); if (gmail && m.emailId) gmIds.set(m.uid, String(m.emailId));
        }
      }
      // Sunucuda silinenler + (Tüm Postalar'da) artık başka klasörde de yerel kopyası olanlar.
      const gone = [...local.values()].filter((r) => !remote.has(r.uid) || (allMail && elsewhere(r.gm_msgid)));
      for (const r of gone) local.delete(r.uid);
      if (gone.length) { deleteMessages(db, gone.map((r) => r.id)); changed = true; }
      tx(db, () => {
        for (const [uid, flags] of remote) {
          const r = local.get(uid);
          if (!r) continue;
          // v0.1'de indirilmiş postaların Gmail kimliği sonradan tamamlanır (tekilleştirme onlara da işlesin).
          if (!r.gm_msgid && gmIds.has(uid)) db.prepare('UPDATE messages SET gm_msgid = ? WHERE id = ?').run(gmIds.get(uid), r.id);
          const s = flags.has('\\Seen') ? 1 : 0, f = flags.has('\\Flagged') ? 1 : 0, a = flags.has('\\Answered') ? 1 : 0;
          if (s !== r.seen || f !== r.flagged || a !== r.answered) { db.prepare('UPDATE messages SET seen = ?, flagged = ?, answered = ? WHERE id = ?').run(s, f, a, r.id); changed = true; }
        }
      });
      const fresh = [];
      for (const u of [...remote.keys()].filter((x) => !local.has(x)).sort((a, b) => a - b)) {
        const gm = gmIds.get(u);
        // Kendi taşıdığımız posta (uid henüz bilinmiyor): yeniden indirmeden uid'i yaz.
        const pending = gm && db.prepare('SELECT id FROM messages WHERE folder_id = ? AND uid IS NULL AND gm_msgid = ?').get(folder.id, gm);
        if (pending) { db.prepare('UPDATE messages SET uid = ? WHERE id = ?').run(u, pending.id); continue; }
        if (allMail && elsewhere(gm)) continue;
        fresh.push(u);
      }
      // Aynı Gmail postası iki satırken biri taşınırken uid alamadıysa (kendine gönderilen posta çöpe): uid'siz kopya hayalettir.
      const ghosts = db.prepare('SELECT id FROM messages g WHERE g.folder_id = ? AND g.uid IS NULL AND g.gm_msgid IS NOT NULL AND EXISTS (SELECT 1 FROM messages o WHERE o.folder_id = g.folder_id AND o.gm_msgid = g.gm_msgid AND o.uid IS NOT NULL)').all(folder.id);
      if (ghosts.length) { deleteMessages(db, ghosts.map((r) => r.id)); changed = true; }
      live = !firstSync;
      if (await this.fetchInto(c, folder, fresh, gmail, arrived)) changed = true;
    });
    await this.afterArrival(arrived, live);
    if (changed) app.emit('mail', {});
  }

  // Önce BODYSTRUCTURE + boyut; küçük postalar tümüyle, büyük ekli postalar ekleri atlanarak indirilir (ek istenince çekilir).
  // Yeni gelen kutusu postalarına kural eylemleri / sessize alma / bildirim. Klasör kilidi TUTULURKEN çağrılmaz:
  // eylemler (bayrak, taşıma) aynı bağlantıda yeni kilit ister; iç içe kilit eşitlemeyi sonsuza dek bekletir.
  async afterArrival(ids, live) {
    for (const id of ids) await onNewInboxMessage(this.app, id, { live }).catch((e) => this.app.log(`yeni posta kuralları uygulanamadı: ${e.code || e.message}`));
  }

  async fetchInto(c, folder, uids, gmail, arrived = []) {
    const { app } = this;
    const threshold = app.settings.get().attachment_lazy_bytes;
    for (let i = 0; i < uids.length; i += FETCH_CHUNK) {
      const metas = await c.fetchAll(uids.slice(i, i + FETCH_CHUNK).join(','), { uid: true, flags: true, size: true, bodyStructure: true, ...(gmail ? { threadId: true } : {}) }, { uid: true });
      const full = [], lazy = [];
      for (const m of metas) {
        const skip = (m.size || 0) > threshold ? lazyParts(m.bodyStructure, threshold) : [];
        (skip.length ? lazy : full).push({ m, skip: new Set(skip.map((n) => n.part)) });
      }
      const sources = new Map();
      if (full.length) for (const m of await c.fetchAll(full.map((x) => x.m.uid).join(','), { uid: true, source: true }, { uid: true })) sources.set(m.uid, m.source);
      for (const x of lazy) {
        try {
          const r = await c.fetchOne(String(x.m.uid), { uid: true, headers: true, bodyParts: lazyFetchKeys(x.m.bodyStructure, x.skip) }, { uid: true });
          sources.set(x.m.uid, assembleLazy(r.headers, x.m.bodyStructure, lowerKeys(r.bodyParts), x.skip));
          x.lazy = true;
        } catch (e) {
          if (!c.usable) throw e;
          // Sunucu parça parça vermediyse (bozuk yapı, eksik yanıt) postanın tamamı indirilir.
          sources.set(x.m.uid, (await c.fetchOne(String(x.m.uid), { uid: true, source: true }, { uid: true }))?.source);
        }
      }
      const writes = [];
      for (const { m, lazy: isLazy } of [...full, ...lazy].sort((a, b) => a.m.uid - b.m.uid)) {
        const raw = sources.get(m.uid);
        if (!raw) continue;
        writes.push(await prepareIngest(app, { accountId: this.accountId, folderId: folder.id, uid: m.uid, raw, flags: m.flags || new Set(), gmThrid: m.threadId ? String(m.threadId) : null,
          gmMsgid: gmail && m.emailId ? String(m.emailId) : null, lazy: !!isLazy }));
      }
      // Parti tek işlemde yazılır (posta başına commit yerine); yarıda hata olursa parti geri alınır, varışa yalnız commit'lenen girer.
      const added = tx(app.db, () => writes.map((write) => {
        const before = app.db.prepare('SELECT MAX(id) n FROM messages').get().n || 0;
        const id = write();
        return id > before ? id : null;
      })).filter(Boolean);
      if (folder.role === 'inbox') arrived.push(...added);
    }
    return uids.length > 0;
  }

  /** Tembel ekin içeriğini çözülmüş olarak indirir. onProgress(alınan bayt). */
  async fetchPart(folder, uid, part, onProgress) {
    return this.withBox(folder.path, async (c) => {
      const d = await c.download(String(uid), part, { uid: true });
      if (!d?.content) throw Object.assign(new Error('parça sunucuda bulunamadı'), { code: 'attachment_gone' });
      const chunks = []; let n = 0;
      for await (const ch of d.content) { chunks.push(ch); n += ch.length; onProgress?.(n); }
      return Buffer.concat(chunks);
    });
  }

  /** Postanın ham kaynağı (.eml indirme). */
  async fetchSource(folder, uid) {
    return this.withBox(folder.path, async (c) => (await c.fetchOne(String(uid), { uid: true, source: true }, { uid: true }))?.source || null);
  }

  /** Yerelde en eski postadan daha eski `count` postayı indirir; indirilen sayıyı döner. */
  async loadOlder(folder, count) {
    const db = this.app.db;
    const min = db.prepare('SELECT MIN(uid) u FROM messages WHERE folder_id = ? AND uid IS NOT NULL').get(folder.id).u;
    if (!min || min <= 1) return 0;
    const gmail = this.isGmail();
    const arrived = [];
    const n = await this.withBox(folder.path, async (c) => {
      const older = [];
      // \Deleted işaretli posta silinmiş sayılır (syncFolder ile aynı kural).
      for await (const m of c.fetch(`1:${min - 1}`, { uid: true, flags: true }, { uid: true })) if (!m.flags?.has('\\Deleted')) older.push(m.uid);
      const take = older.sort((a, b) => a - b).slice(-count);
      await this.fetchInto(c, folder, take, gmail, arrived);
      return take.length;
    });
    await this.afterArrival(arrived, false);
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
    // Gmail "Tüm Postalar"dan çıkarmak yalnız Çöp/Spam'e taşımakla olur; başka hedefe (Gelen Kutusu, etiket) taşımak
    // aslında etiket eklemektir: COPY. (MOVE'un kaynakta yaptığı silme, hesabın "expunge" ayarına göre postayı çöpe atabilir.)
    const copy = this.isGmail() && folder.role === 'archive' && !['trash', 'spam'].includes(dest.role);
    return this.withBox(folder.path, async (c) => (await (copy ? c.messageCopy(uids.join(','), dest.path, { uid: true }) : c.messageMove(uids.join(','), dest.path, { uid: true })))?.uidMap || new Map());
  }

  async createFolder(name) {
    const c = await this.ensure();
    return (await c.mailboxCreate(name)).path;
  }

  async send(raw, envelope) {
    const t = smtpTransport(await this.cfg());
    try { const info = await t.sendMail({ envelope, raw }); return { rejected: (info.rejected || []).map(String) }; } finally { t.close(); }
  }

  /** Gönderilenler'e kopya yazar. Gmail kendisi kaydettiği için undefined döner. */
  async appendSent(sent, raw) {
    if (this.isGmail()) { this.poke(sent.path); return undefined; } // Gmail'in kendi kopyası hemen eşitlensin
    const c = await this.ensure();
    return (await c.append(sent.path, raw, ['\\Seen']))?.uid ?? null;
  }
}
