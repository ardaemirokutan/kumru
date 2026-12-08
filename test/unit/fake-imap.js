// Sahte IMAP sunucusu + imapflow istemcisi taklidi (yalnız ImapBackend'in kullandığı yüzey).
// gmail: true iken Gmail'in davranışını taklit eder: etiket = klasör, her posta "Tüm Postalar"da da görünür,
// X-GM-MSGID / X-GM-THRID, SPECIAL-USE bayraklı yerelleştirilmiş klasör adları, SMTP gönderiminin kendiliğinden Gönderilenler'e düşmesi.
// Bu bir TAKLİTTİR: Gmail'in gerçek davranışı belgelerden (arastirma/D-gmail-imap.md) çıkarılmıştır, gerçek hesapla doğrulanmamıştır.
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import MailComposer from 'nodemailer/lib/mail-composer';

const ALL = '*all';
const GMAIL_BOXES = [
  { path: 'INBOX', name: 'INBOX', label: '\\Inbox' },
  { path: '[Gmail]', name: '[Gmail]', noselect: true },
  { path: '[Gmail]/Tüm Postalar', name: 'Tüm Postalar', specialUse: '\\All', label: ALL },
  { path: '[Gmail]/Gönderilmiş Postalar', name: 'Gönderilmiş Postalar', specialUse: '\\Sent', label: '\\Sent' },
  { path: '[Gmail]/Taslaklar', name: 'Taslaklar', specialUse: '\\Drafts', label: '\\Draft' },
  { path: '[Gmail]/Çöp Kutusu', name: 'Çöp Kutusu', specialUse: '\\Trash', label: '\\Trash' },
  { path: '[Gmail]/Spam', name: 'Spam', specialUse: '\\Junk', label: '\\Junk' },
  { path: '[Gmail]/Yıldızlı', name: 'Yıldızlı', specialUse: '\\Flagged', label: '\\Starred' },
  { path: '[Gmail]/Önemli', name: 'Önemli', specialUse: '\\Important', label: '\\Important' },
  { path: 'İş', name: 'İş', label: 'İş' },
];

export const compose = (m) => new MailComposer({ from: 'Ali Veli <ali@example.net>', to: 'ben@example.com', subject: 'Konu', text: 'Merhaba', date: new Date(Date.now() - 60000), ...m }).compile().build();

export class FakeImapServer {
  constructor({ gmail = true, boxes } = {}) {
    this.gmail = gmail;
    this.boxes = (boxes || GMAIL_BOXES).map((b) => ({ ...b }));
    this.msgs = []; this.seq = 1700000000000000000n; this.next = new Map(); this.log = [];
    this.failAuth = false; this.failConnect = false; this.open = 0; this.maxOpen = 0; this.clients = [];
  }
  box(path) { const b = this.boxes.find((x) => x.path === path); if (!b || b.noselect) throw Object.assign(new Error(`Mailbox doesn't exist: ${path}`), { responseStatus: 'NO' }); return b; }
  has(msg, box) { return box.label === ALL ? !msg.labels.has('\\Trash') && !msg.labels.has('\\Junk') : msg.labels.has(box.label); }
  // Posta bir klasöre girince o klasörde yeni UID alır, çıkınca UID'i düşer.
  reindex(msg) {
    for (const b of this.boxes) {
      if (b.noselect) continue;
      if (this.has(msg, b)) { if (!msg.uids.has(b.path)) { const n = this.next.get(b.path) || 1; this.next.set(b.path, n + 1); msg.uids.set(b.path, n); } } else msg.uids.delete(b.path);
    }
  }
  list(path) { const b = this.box(path); return this.msgs.filter((m) => this.has(m, b)).sort((x, y) => x.uids.get(path) - y.uids.get(path)); }
  /** Sunucuya posta koyar. labels: Gmail etiketleri ya da (yalın kipte) tek klasör yolu. */
  async deliver(m = {}, { labels = this.gmail ? ['\\Inbox'] : ['INBOX'], flags = [], threadId, bodyStructure, parts, headers } = {}) {
    const raw = Buffer.isBuffer(m) ? m : await compose(m);
    const id = this.seq++;
    const msg = { emailId: String(id), threadId: String(threadId || id), raw, flags: new Set(flags), labels: new Set(labels), uids: new Map(), bodyStructure, parts, headers };
    this.msgs.push(msg); this.reindex(msg);
    for (const c of this.clients) if (c.usable && this.has(msg, { label: c.selectedLabel })) c.emit('exists', { path: c.mailbox?.path });
    return msg;
  }
  bySubject(s) { return this.msgs.find((m) => m.raw.toString().includes(`Subject: ${s}`)); }
  labelsOf(s) { return [...this.bySubject(s).labels].sort(); }
  count(what) { return this.log.filter((l) => l[0] === what).length; }
  client() { const c = new FakeClient(this); this.clients.push(c); return c; }
  dropAll() { for (const c of this.clients) if (c.usable) c.close(); }
}

function pick(list, range, path, byUid) {
  const out = new Set();
  const max = byUid ? Math.max(0, ...list.map((m) => m.uids.get(path))) : list.length;
  for (const part of String(range).split(',')) {
    let [a, b] = part.split(':'); b = b === undefined ? a : b;
    let lo = a === '*' ? max : Number(a), hi = b === '*' ? max : Number(b);
    if (lo > hi) [lo, hi] = [hi, lo]; // "5:*" son posta 3 ise 3:5 demektir (RFC 3501)
    list.forEach((m, i) => { const n = byUid ? m.uids.get(path) : i + 1; if (n >= lo && n <= hi) out.add(m); });
  }
  return [...out];
}

class FakeClient extends EventEmitter {
  constructor(server) {
    super(); this.s = server; this.usable = false; this.mailbox = null; this.selectedLabel = null;
    this.capabilities = new Set(server.gmail ? ['IMAP4rev1', 'X-GM-EXT-1', 'MOVE', 'UIDPLUS', 'SPECIAL-USE', 'IDLE'] : ['IMAP4rev1', 'MOVE', 'UIDPLUS', 'SPECIAL-USE', 'IDLE']);
  }
  async connect() {
    if (this.s.failConnect) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    if (this.s.failAuth) throw Object.assign(new Error('Invalid credentials (Failure)'), { authenticationFailed: true, responseText: '[AUTHENTICATIONFAILED] Invalid credentials (Failure)' });
    this.usable = true; this.s.open++; this.s.maxOpen = Math.max(this.s.maxOpen, this.s.open); this.s.log.push(['connect']);
  }
  close() { if (!this.usable) return; this.usable = false; this.s.open--; this.emit('close'); }
  async logout() { this.close(); }
  async list() {
    return this.s.boxes.map((b) => ({ path: b.path, name: b.name, flags: new Set(b.noselect ? ['\\Noselect'] : []), specialUse: b.specialUse, specialUseSource: b.specialUse ? b.source || 'extension' : undefined }));
  }
  async getMailboxLock(path) {
    if (!this.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' });
    const b = this.s.box(path);
    // imapflow gibi: kilit sıralıdır; önceki kilit bırakılmadan ikincisi verilmez (iç içe istek sonsuza dek bekler).
    const prev = this.lockTail || Promise.resolve();
    let release;
    this.lockTail = new Promise((r) => { release = r; });
    await prev;
    this.selectedLabel = b.label;
    this.mailbox = { path, uidValidity: 7n, exists: this.s.list(path).length };
    return { release };
  }
  row(m, query) {
    const path = this.mailbox.path, uid = m.uids.get(path);
    const r = { uid, flags: new Set(m.flags), size: m.raw.length };
    if (this.s.gmail) { r.emailId = m.emailId; if (query.threadId) r.threadId = m.threadId; }
    if (query.bodyStructure) r.bodyStructure = m.bodyStructure || { type: 'text/plain', size: m.raw.length };
    if (query.source) { r.source = m.raw; this.s.log.push(['source', path, uid, m.emailId]); }
    if (query.headers) r.headers = m.headers;
    if (query.bodyParts) { r.bodyParts = new Map(); for (const k of query.bodyParts) { this.s.log.push(['part', path, uid, k]); r.bodyParts.set(k.toLowerCase(), m.parts.get(k.toLowerCase())); } }
    return r;
  }
  async fetchAll(range, query, opts = {}) { return pick(this.s.list(this.mailbox.path), range, this.mailbox.path, !!opts.uid).map((m) => this.row(m, query)); }
  async* fetch(range, query, opts = {}) { yield* await this.fetchAll(range, query, opts); }
  async fetchOne(range, query, opts = {}) { return (await this.fetchAll(range, query, opts))[0] || false; }
  async flag(range, flags, on) {
    for (const m of pick(this.s.list(this.mailbox.path), range, this.mailbox.path, true)) for (const f of flags) on ? m.flags.add(f) : m.flags.delete(f);
    this.s.log.push([on ? 'flags+' : 'flags-', this.mailbox.path, range, flags.join(' ')]);
    return true;
  }
  messageFlagsAdd(range, flags) { return this.flag(range, flags, true); }
  messageFlagsRemove(range, flags) { return this.flag(range, flags, false); }
  transfer(range, destPath, move) {
    const src = this.s.box(this.mailbox.path), dest = this.s.box(destPath), uidMap = new Map();
    this.s.log.push([move ? 'move' : 'copy', src.path, destPath, range]);
    for (const m of pick(this.s.list(src.path), range, src.path, true)) {
      const old = m.uids.get(src.path);
      if (!this.s.gmail) { m.labels = new Set([dest.path]); m.uids.delete(src.path); } // yalın IMAP: posta tek klasördedir (taklitte COPY de taşır)
      else if (dest.label === '\\Trash' || dest.label === '\\Junk') m.labels = new Set([dest.label]);
      else {
        // Taklidin varsayımı: "Tüm Postalar"dan MOVE güvenli değildir (kaynakta silme = hesabın expunge ayarına bağlı); istemci COPY kullanmalı.
        if (move && src.label === ALL) throw Object.assign(new Error('taklit: Tüm Postalar klasöründen MOVE kullanılmamalı'), { responseStatus: 'NO' });
        if (m.labels.has('\\Trash') || m.labels.has('\\Junk')) m.labels = new Set(); // çöpten/spamden geri alma
        if (dest.label !== ALL) m.labels.add(dest.label);
        if (move && src.label !== ALL) m.labels.delete(src.label);
      }
      this.s.reindex(m);
      uidMap.set(old, m.uids.get(destPath));
    }
    return { path: src.path, destination: destPath, uidMap };
  }
  async messageMove(range, dest) { return this.transfer(range, dest, true); }
  async messageCopy(range, dest) { return this.transfer(range, dest, false); }
  async mailboxCreate(path) { this.s.boxes.push({ path, name: path, label: path }); return { path, created: true }; }
  async append(path, raw, flags = []) {
    this.s.log.push(['append', path]);
    const b = this.s.box(path);
    const m = await this.s.deliver(Buffer.from(raw), { labels: [b.label], flags });
    return { uid: m.uids.get(path) };
  }
  async download(uid, part) {
    const m = pick(this.s.list(this.mailbox.path), uid, this.mailbox.path, true)[0];
    this.s.log.push(['download', this.mailbox.path, Number(uid), part]);
    const buf = m?.decoded?.get(part);
    return buf ? { meta: {}, content: Readable.from([buf.subarray(0, Math.ceil(buf.length / 2)), buf.subarray(Math.ceil(buf.length / 2))]) } : {};
  }
}
