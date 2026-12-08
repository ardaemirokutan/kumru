// Gerçek IMAP/SMTP yolu: Docker'da GreenMail kaldırılır, Kumru HTTP API'si üzerinden sınanır. Ağır test: npm run test:imap
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { createApp } from '../../src/app.js';
import { serve } from '../unit/helpers.js';

const IMAGE = 'greenmail/standalone:2.1.9';
const NAME = `kumru-greenmail-${process.pid}`;
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`zaman aşımı: ${what}`); await sleep(200); }
}

let smtpPort, imapPort, app, s, dir;
const imapAs = async (user, pass) => { const c = new ImapFlow({ host: '127.0.0.1', port: imapPort, secure: false, doSTARTTLS: false, auth: { user, pass }, logger: false }); await c.connect(); return c; };
const deliver = (subject, text, extra = {}) => nodemailer.createTransport({ host: '127.0.0.1', port: smtpPort, secure: false, ignoreTLS: true, auth: { user: 'ali', pass: 'sifre456' } })
  .sendMail({ from: 'Ali Veli <ali@example.com>', to: 'ben@example.com', subject, text, ...extra });
const local = (subject) => app.db.prepare('SELECT m.*, f.role, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.subject = ?').get(subject);
async function serverBox(box) {
  const c = await imapAs('ben', 'sifre123');
  try {
    const lock = await c.getMailboxLock(box);
    try { return c.mailbox.exists ? (await c.fetchAll('1:*', { envelope: true, flags: true, uid: true })).map((m) => ({ subject: m.envelope.subject, flags: [...m.flags].sort(), uid: m.uid })) : []; } finally { lock.release(); }
  } finally { await c.logout(); }
}
const account = () => ({ provider: 'other', name: 'Ben', email: 'ben@example.com', username: 'ben', password: 'sifre123',
  imap: { host: '127.0.0.1', port: imapPort, security: 'none' }, smtp: { host: '127.0.0.1', port: smtpPort, security: 'none' } });

test.before(async () => {
  smtpPort = await freePort(); imapPort = await freePort();
  execFileSync('docker', ['run', '-d', '--rm', '--name', NAME, '-p', `127.0.0.1:${smtpPort}:3025`, '-p', `127.0.0.1:${imapPort}:3143`,
    '-e', 'GREENMAIL_OPTS=-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=ben:sifre123@example.com,ali:sifre456@example.com',
    IMAGE], { stdio: ['ignore', 'ignore', 'inherit'] });
  await until('GreenMail IMAP açılışı', async () => { try { const c = await imapAs('ben', 'sifre123'); await c.logout(); return true; } catch { return false; } }, 90000);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-imap-'));
  app = await createApp({ dataDir: dir, quiet: true, pollMs: 3600e3 }); // periyodik eşitleme kapalı gibi: yeni postayı IDLE getirmeli
  app.settings.patch({ undo_send_seconds: 0 });
  s = await serve(app);
  app.start();
});
test.after(async () => {
  await s?.close();
  try { execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' }); } catch { /* zaten yok */ }
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('bağlantı sınama: yanlış şifre anlaşılır nedenle reddedilir', async () => {
  const bad = (await s.post('/api/accounts/test', { ...account(), password: 'yanlis' })).json;
  assert.equal(bad.ok, false);
  assert.equal(bad.imap.code, 'auth_failed');
  const dead = (await s.post('/api/accounts/test', { ...account(), imap: { host: '127.0.0.1', port: await freePort(), security: 'none' } })).json;
  assert.deepEqual([dead.imap.ok, dead.imap.code, dead.smtp.ok], [false, 'connect_failed', true]);
  const add = await s.post('/api/accounts', { ...account(), password: 'yanlis' });
  assert.deepEqual([add.status, add.json.error.code, add.json.error.imap.code], [422, 'connection_failed', 'auth_failed']);
  assert.equal((await s.post('/api/accounts/test', account())).json.ok, true);
});

test('hesap ekleme ve ilk eşitleme', async () => {
  await deliver('Birinci', 'ilk posta');
  await deliver('İkinci (ekli)', 'ekli posta', { attachments: [{ filename: 'not.txt', content: 'ek içeriği' }] });
  await deliver('Re: Birinci', 'yanıt');
  const r = await s.post('/api/accounts', account());
  assert.equal(r.status, 200, r.text);
  await until('ilk eşitleme', () => app.db.prepare('SELECT COUNT(*) n FROM messages').get().n === 3);
  const list = (await s.get('/api/threads?box=inbox')).json.threads;
  assert.deepEqual(list.map((t) => t.subject).sort(), ['Birinci', 'Re: Birinci', 'İkinci (ekli)']);
  assert.ok(list.every((t) => t.unread));
  const m = local('İkinci (ekli)');
  assert.ok(m.uid > 0 && m.has_attachments === 1);
  const att = (await s.get(`/api/threads/${m.thread_id}`)).json.messages[0].attachments[0];
  assert.equal((await s.get(att.url)).text, 'ek içeriği');
  assert.ok(!fs.readFileSync(path.join(dir, 'kumru.db')).includes('sifre123'), 'şifre diskte düz durmaz');
});

test('bayraklar iki yönlü: Kumru -> sunucu ve sunucu -> Kumru', async () => {
  const m = local('Birinci');
  assert.equal((await s.post('/api/actions', { action: 'read', message_ids: [m.id] })).status, 200);
  assert.equal((await s.post('/api/actions', { action: 'star', message_ids: [m.id] })).status, 200);
  assert.deepEqual((await serverBox('INBOX')).find((x) => x.subject === 'Birinci').flags, ['\\Flagged', '\\Seen']);
  // başka bir istemci sunucuda okundu işaretler: IDLE bildirimiyle yerele yansımalı
  const other = local('İkinci (ekli)');
  const c = await imapAs('ben', 'sifre123');
  const lock = await c.getMailboxLock('INBOX');
  await c.messageFlagsAdd(String(other.uid), ['\\Seen'], { uid: true });
  lock.release(); await c.logout();
  await until('sunucudaki bayrağın yerele gelmesi', () => local('İkinci (ekli)').seen === 1, 40000);
});

test('IDLE: yeni posta eşitleme istenmeden görünür', async () => {
  await sleep(4000); // bağlantının IDLE'a girmesi için
  await deliver('Canlı gelen', 'IDLE ile gelmeli');
  const t0 = Date.now();
  await until('yeni postanın IDLE ile gelmesi', () => local('Canlı gelen'), 40000);
  console.log(`  yeni posta ${Date.now() - t0} ms içinde göründü`);
  assert.equal(local('Canlı gelen').role, 'inbox');
});

test('SMTP ile gönderim: alıcıya ulaşır, Gönderilenler\'e kopya düşer', async () => {
  const orig = local('Birinci');
  const q = await s.post('/api/send', { account_id: orig.account_id, to: ['ali@example.com'], subject: 'Re: Birinci', text: 'Kumru\'dan yanıt', reply_to_message_id: orig.id });
  assert.equal(q.status, 200, q.text);
  await app.tick(Date.now() + 1000);
  assert.deepEqual((await s.get('/api/outbox')).json.outbox, []);
  const c = await imapAs('ali', 'sifre456');
  const lock = await c.getMailboxLock('INBOX');
  const got = await c.fetchAll('1:*', { envelope: true, source: true });
  lock.release(); await c.logout();
  assert.deepEqual(got.map((x) => [x.envelope.subject, x.envelope.from[0].address]), [['Re: Birinci', 'ben@example.com']]);
  assert.match(got[0].source.toString(), /Kumru'dan yan=C4=B1t/); // gövde quoted-printable
  const sent = await serverBox('Sent');
  assert.deepEqual(sent.map((x) => [x.subject, x.flags]), [['Re: Birinci', ['\\Seen']]]);
  const mine = app.db.prepare("SELECT m.thread_id, m.uid FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'sent'").get();
  assert.equal(mine.thread_id, orig.thread_id);
});

test('arşivle, sil ve geri al sunucuda da uygulanır', async () => {
  const m = local('İkinci (ekli)');
  const arch = (await s.post('/api/actions', { action: 'archive', message_ids: [m.id] })).json;
  assert.ok(arch.undo_token, JSON.stringify(arch));
  assert.ok(!(await serverBox('INBOX')).some((x) => x.subject === 'İkinci (ekli)'));
  assert.deepEqual((await serverBox('Archive')).map((x) => x.subject), ['İkinci (ekli)']);
  assert.equal(local('İkinci (ekli)').role, 'archive');
  assert.equal((await s.post('/api/undo', { token: arch.undo_token })).status, 200);
  assert.ok((await serverBox('INBOX')).some((x) => x.subject === 'İkinci (ekli)'));
  assert.deepEqual(await serverBox('Archive'), []);
  const del = await s.post('/api/actions', { action: 'trash', message_ids: [local('İkinci (ekli)').id] });
  assert.equal(del.status, 200, del.text);
  assert.deepEqual((await serverBox('Trash')).map((x) => x.subject), ['İkinci (ekli)']);
  assert.ok(!(await serverBox('INBOX')).some((x) => x.subject === 'İkinci (ekli)'));
  // tam eşitleme sonrası yerel durum sunucuyla aynı kalır (çift kayıt yok)
  await app.backend(m.account_id).syncAll();
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM messages WHERE subject = 'İkinci (ekli)'").get().n, 1);
  assert.equal(local('İkinci (ekli)').role, 'trash');
  assert.ok(local('İkinci (ekli)').uid > 0);
});

test('tembel ek: büyük ek gerçek IMAP sunucusunda parça parça alınır, istenince indirilir, posta okundu olmaz', async () => {
  app.settings.patch({ attachment_lazy_bytes: 2000 });
  const big = Buffer.alloc(40000, 'kumru büyük ek ');
  await deliver('Büyük ekli', 'gövde burada, ek sonra', { html: '<p>gövde <b>burada</b></p>', attachments: [{ filename: 'küçük.txt', content: 'kısa' }, { filename: 'yıllık rapor.bin', content: big, contentType: 'application/octet-stream' }] });
  await until('büyük ekli postanın gelmesi', () => local('Büyük ekli'), 40000);
  const m = local('Büyük ekli');
  assert.match(m.text, /gövde burada/);
  assert.ok(m.html.includes('<b>burada</b>'));
  const row = (name) => app.db.prepare('SELECT id, part, size, content IS NULL AS remote FROM attachments WHERE message_id = ? AND filename = ?').get(m.id, name);
  assert.equal(row('küçük.txt').remote, 0);
  assert.equal(row('yıllık rapor.bin').remote, 1, 'büyük ek ilk eşitlemede indirilmedi');
  assert.ok(Math.abs(row('yıllık rapor.bin').size - big.length) < 2000, `tahmini boyut: ${row('yıllık rapor.bin').size}`);
  const view = (await s.get(`/api/threads/${m.thread_id}`)).json.messages[0];
  assert.deepEqual(view.attachments.map((a) => [a.filename, a.state]).sort(), [['küçük.txt', 'ready'], ['yıllık rapor.bin', 'remote']]);
  const got = await fetch(s.base + view.attachments.find((a) => a.state === 'remote').url, { headers: { cookie: s.cookie } });
  assert.equal(got.status, 200);
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(big), 'indirilen ek özgün içerikle aynı');
  assert.equal(row('yıllık rapor.bin').remote, 0);
  assert.deepEqual((await serverBox('INBOX')).find((x) => x.subject === 'Büyük ekli').flags, [], 'indirme \\Seen koymadı');
  // .eml: ham kaynak sunucudan gelir
  const eml = await s.get(`/api/messages/${m.id}/eml`);
  assert.equal(eml.status, 200);
  assert.match(eml.text, /Subject: =\?UTF-8\?|Subject: B/);
  assert.match(eml.headers.get('content-disposition'), /^attachment;/);
  app.settings.patch({ attachment_lazy_bytes: 1048576 });
});

test('kural eylemi yeni postada eşitlemeyi kilitlemez: posta arşivlenir + okunur, sonraki eşitleme tamamlanır', async () => {
  const rule = await s.post('/api/rules', { description: 'depo', rule: { match: { subject_contains: 'Kuralla' }, actions: { archive: true, mark_read: true } }, apply_existing: false });
  assert.equal(rule.status, 200, rule.text);
  await deliver('Kuralla gelen', 'bu posta kendiliğinden arşivlenmeli');
  await until('kuralın yeni postaya uygulanması', () => { const m = local('Kuralla gelen'); return m && m.role === 'archive' && m.seen === 1; }, 40000);
  assert.deepEqual((await serverBox('Archive')).filter((x) => x.subject === 'Kuralla gelen').map((x) => x.flags), [['\\Seen']]);
  assert.ok(!(await serverBox('INBOX')).some((x) => x.subject === 'Kuralla gelen'));
  const id = app.db.prepare('SELECT id FROM accounts').get().id;
  await Promise.race([app.backend(id).syncAll(), sleep(15000).then(() => { throw new Error('eşitleme kilitlendi'); })]);
  await deliver('Kuraldan sonra', 'bağlantı hâlâ çalışıyor');
  await until('sonraki postanın gelmesi', () => local('Kuraldan sonra'), 40000);
  assert.equal((await s.req('DELETE', `/api/rules/${rule.json.id}`)).status, 200);
});

test('hesap durumu API\'de görünür', async () => {
  const a = (await s.get('/api/accounts')).json.accounts[0];
  assert.equal(a.status.state, 'connected');
  assert.ok(a.status.last_sync > 0);
});

test('hesap silme ve kapatma', async () => {
  const id = app.db.prepare('SELECT id FROM accounts').get().id;
  assert.equal((await s.req('DELETE', `/api/accounts/${id}`)).status, 200);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 0);
  assert.equal(app.backends.size, 0);
});
