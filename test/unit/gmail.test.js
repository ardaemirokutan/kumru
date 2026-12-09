// A bölümü: gerçek sağlayıcı uyumu. Gerçek Gmail'e erişim yok; davranış sahte IMAP katmanıyla (fake-imap.js) sınanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';
import { insertAccount, listAccounts } from '../../src/accounts.js';
import { listThreads, listFolders, getThread } from '../../src/store.js';
import { applyAction, undo } from '../../src/mail.js';
import { queueSend, processOutbox } from '../../src/outbox.js';
import { lazyParts, lazyFetchKeys, assembleLazy } from '../../src/imap.js';
import { FakeImapServer, compose } from './fake-imap.js';
import { serve } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error('zaman aşımı'); await sleep(10); } }

async function setup(server, opts = {}) {
  const app = await createApp({ quiet: true, imapClient: () => server.client(), retryMs: 15, ...opts });
  const id = insertAccount(app, { name: 'Ben', email: 'ben@example.com', provider: server.gmail ? 'gmail' : 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@example.com', password: 'gizli' });
  const b = app.backend(id);
  b.stopped = false; // start() periyodik zamanlayıcı kurar; testte eşitleme elle çağrılır
  // SMTP taklidi: Gmail gönderilen postayı kendisi Gönderilenler'e (ve Tüm Postalar'a) koyar.
  b.send = async (raw) => { if (server.gmail) await server.deliver(Buffer.from(raw), { labels: ['\\Sent'], flags: ['\\Seen'] }); return { rejected: [] }; };
  const rows = (where = '1=1') => app.db.prepare(`SELECT m.id, m.subject, m.uid, m.thread_id, f.role, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE ${where} ORDER BY m.id`).all();
  const tid = (subject) => app.db.prepare('SELECT thread_id t FROM messages WHERE subject = ?').get(subject).t;
  return { app, id, b, rows, tid, sync: () => b.syncAll() };
}

test('Gmail: özel klasörler SPECIAL-USE bayrağıyla bulunur (yerelleştirilmiş adlar), etiket klasörleri eşitlenmez', async () => {
  const server = new FakeImapServer();
  const { app, sync } = await setup(server);
  await sync();
  const f = Object.fromEntries(app.db.prepare('SELECT path, role, synced FROM folders').all().map((r) => [r.path, r]));
  assert.equal(f['[Gmail]/Tüm Postalar'].role, 'archive');
  assert.equal(f['[Gmail]/Gönderilmiş Postalar'].role, 'sent');
  assert.equal(f['[Gmail]/Çöp Kutusu'].role, 'trash');
  assert.equal(f['[Gmail]/Spam'].role, 'spam');
  assert.equal(f['[Gmail]/Taslaklar'].role, 'drafts');
  assert.equal(f.INBOX.role, 'inbox');
  for (const p of ['[Gmail]/Yıldızlı', '[Gmail]/Önemli', 'İş']) assert.deepEqual([f[p].role, f[p].synced], [null, 0], p);
  assert.equal(f['[Gmail]'], undefined, '\\Noselect klasör alınmaz');
  assert.equal(app.db.prepare('SELECT is_gmail g FROM accounts').get().g, 1);
  await app.close();
});

test('SPECIAL-USE: bayrak ada göre tahminden önce gelir; \\Archive varken \\All arşiv sayılmaz', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [
    { path: 'INBOX', name: 'INBOX', label: 'INBOX' },
    { path: 'Sent', name: 'Sent', label: 'Sent' }, // adı "Sent" ama bayrağı yok
    { path: 'Giden', name: 'Giden', specialUse: '\\Sent', label: 'Giden' }, // gerçek Gönderilenler: bayraklı
    { path: 'Deleted Messages', name: 'Deleted Messages', specialUse: '\\Trash', source: 'name', label: 'Deleted Messages' }, // imapflow'un ad tahmini
    { path: 'Hepsi', name: 'Hepsi', specialUse: '\\All', label: 'Hepsi' },
    { path: 'Dosya', name: 'Dosya', specialUse: '\\Archive', label: 'Dosya' },
    { path: 'Taslaklar', name: 'Taslaklar', label: 'Taslaklar' }, // bayrak yok: Türkçe ad yedeği
  ] });
  const { app, sync } = await setup(server);
  await sync();
  const role = (p) => app.db.prepare('SELECT role FROM folders WHERE path = ?').get(p).role;
  assert.equal(role('Giden'), 'sent');
  assert.equal(role('Sent'), null);
  assert.equal(role('Deleted Messages'), 'trash');
  assert.equal(role('Dosya'), 'archive');
  assert.equal(role('Hepsi'), null);
  assert.equal(role('Taslaklar'), 'drafts');
  await app.close();
});

test('Gmail: aynı posta birden çok klasörde olsa da bir kez indirilir; liste, arama ve sayaçlarda tek görünür', async () => {
  const server = new FakeImapServer();
  await server.deliver({ subject: 'Gelen', text: 'kahvaltı planı' });
  await server.deliver({ subject: 'Etiketli', text: 'iş raporu' }, { labels: ['\\Inbox', 'İş', '\\Important'] });
  await server.deliver({ subject: 'Arşivdeki', text: 'eski yazışma' }, { labels: [], flags: ['\\Seen'] });
  await server.deliver({ subject: 'Gönderdiğim', from: 'ben@example.com', to: 'ali@example.net' }, { labels: ['\\Sent'], flags: ['\\Seen'] });
  await server.deliver({ subject: 'Çöpteki' }, { labels: ['\\Trash'] });
  const { app, sync, rows } = await setup(server);
  await sync();
  await sync(); // ikinci eşitleme hiçbir şeyi yeniden indirmez
  assert.equal(rows().length, 5, 'her posta tek satır');
  assert.equal(server.count('source'), 5, 'her posta sunucudan bir kez indirildi');
  assert.deepEqual(rows().map((r) => [r.subject, r.role]).sort(), [['Arşivdeki', 'archive'], ['Etiketli', 'inbox'], ['Gelen', 'inbox'], ['Gönderdiğim', 'sent'], ['Çöpteki', 'trash']].sort());
  assert.deepEqual(listThreads(app, { box: 'all' }).threads.map((t) => t.subject).sort(), ['Arşivdeki', 'Etiketli', 'Gelen', 'Gönderdiğim']);
  assert.deepEqual(listThreads(app, { box: 'all', q: 'rapor' }).threads.map((t) => [t.subject, t.count]), [['Etiketli', 1]]);
  assert.deepEqual(listThreads(app, { box: 'archive' }).threads.map((t) => t.subject), ['Arşivdeki']);
  const { folders, counts } = listFolders(app);
  const f = (role) => folders.find((x) => x.role === role);
  assert.deepEqual([f('inbox').total, f('inbox').unread, f('archive').total, f('sent').total], [2, 2, 1, 1]);
  assert.equal(Object.values(counts.inbox).reduce((a, b) => a + b, 0), 2);
  await app.close();
});

test('Gmail: arşivle = Gelen Kutusu etiketini kaldır; geri al = etiketi geri ekle (COPY); sil = Çöp; spam = Spam', async () => {
  const server = new FakeImapServer();
  for (const s of ['Bir', 'Iki', 'Uc']) await server.deliver({ subject: s });
  const { app, sync, rows, tid } = await setup(server);
  await sync();
  const r = await applyAction(app, { action: 'archive', thread_ids: [tid('Bir')] });
  assert.deepEqual(server.labelsOf('Bir'), [], 'sunucuda yalnız Tüm Postalar\'da kalır');
  assert.equal(rows("m.subject = 'Bir'")[0].role, 'archive');
  await sync();
  assert.equal(rows("m.subject = 'Bir'").length, 1, 'arşivden sonra çift kayıt oluşmaz');
  assert.equal(rows("m.subject = 'Bir'")[0].uid, server.bySubject('Bir').uids.get('[Gmail]/Tüm Postalar'));
  assert.equal(server.count('source'), 3, 'arşivlenen posta yeniden indirilmedi');

  await undo(app, r.undo_token);
  assert.deepEqual(server.labelsOf('Bir'), ['\\Inbox']);
  assert.ok(server.log.some((l) => l[0] === 'copy' && l[1] === '[Gmail]/Tüm Postalar' && l[2] === 'INBOX'), 'Tüm Postalar\'dan çıkış COPY ile');
  await sync();
  assert.deepEqual(rows("m.subject = 'Bir'").map((x) => x.role), ['inbox']);

  await applyAction(app, { action: 'trash', thread_ids: [tid('Iki')] });
  assert.deepEqual(server.labelsOf('Iki'), ['\\Trash']);
  await applyAction(app, { action: 'spam', thread_ids: [tid('Uc')] });
  assert.deepEqual(server.labelsOf('Uc'), ['\\Junk']);
  await sync();
  assert.deepEqual(rows().map((x) => [x.subject, x.role]).sort(), [['Bir', 'inbox'], ['Iki', 'trash'], ['Uc', 'spam']].sort());
  assert.equal(server.count('source'), 3);
  // Arşivdeki postayı silmek: Tüm Postalar'dan Çöp'e MOVE.
  await applyAction(app, { action: 'archive', thread_ids: [tid('Bir')] });
  await applyAction(app, { action: 'trash', thread_ids: [tid('Bir')] });
  assert.deepEqual(server.labelsOf('Bir'), ['\\Trash']);
  await app.close();
});

test('Gmail: başka istemcide arşivlenen / gelen kutusuna geri alınan posta doğru klasöre geçer, çiftlenmez', async () => {
  const server = new FakeImapServer();
  const m = await server.deliver({ subject: 'Gezgin' });
  const { app, sync, rows } = await setup(server);
  await sync();
  m.labels.delete('\\Inbox'); server.reindex(m); // telefonda arşivlendi
  await sync();
  assert.deepEqual(rows().map((r) => r.role), ['archive']);
  assert.equal(listThreads(app, { box: 'inbox' }).threads.length, 0);
  m.labels.add('\\Inbox'); server.reindex(m); // web'de gelen kutusuna taşındı
  await sync();
  await sync();
  assert.deepEqual(rows().map((r) => r.role), ['inbox']);
  await app.close();
});

test('Gmail: gönderilen posta Gönderilenler\'e ikinci kez eklenmez (APPEND yok); konuşma X-GM-THRID ile kurulur', async () => {
  const server = new FakeImapServer();
  await server.deliver({ subject: 'Soru', messageId: '<soru@example.net>' }, { threadId: 4242n });
  await server.deliver({ subject: 'Başka konu başlığı', text: 'aynı konuşma, References yok' }, { threadId: 4242n });
  const { app, id, sync, rows } = await setup(server);
  await sync();
  assert.equal(new Set(rows().map((r) => r.thread_id)).size, 1, 'References olmasa da X-GM-THRID aynı konuşmada toplar');
  app.settings.patch({ undo_send_seconds: 0 });
  queueSend(app, { account_id: id, to: ['ali@example.net'], subject: 'Yanıtım', text: 'tamam' });
  await processOutbox(app, Date.now() + 1000);
  assert.equal(server.count('append'), 0, 'Gmail kendi kopyasını koyar; istemci APPEND yapmaz');
  await sync();
  assert.equal(rows("m.subject = 'Yanıtım'").length, 1);
  assert.equal(rows("m.subject = 'Yanıtım'")[0].role, 'sent');
  assert.equal(server.list('[Gmail]/Gönderilmiş Postalar').length, 1);
  await app.close();
});

test('yalın IMAP: gönderilen posta Gönderilenler\'e APPEND edilir (Gmail istisnası başka sağlayıcıyı bozmaz)', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }, { path: 'Sent', name: 'Sent', specialUse: '\\Sent', label: 'Sent' }] });
  const { app, id, sync, rows } = await setup(server);
  await sync();
  app.settings.patch({ undo_send_seconds: 0 });
  queueSend(app, { account_id: id, to: ['ali@example.net'], subject: 'Yalın', text: 'x' });
  await processOutbox(app, Date.now() + 1000);
  assert.equal(server.count('append'), 1);
  await sync();
  assert.equal(rows("m.subject = 'Yalın'").length, 1);
  await app.close();
});

test('hesap durumu: kimlik hatası, bağlantı yok, eşitleniyor, bağlı; kopunca tek bağlantıyla yeniden bağlanır', async () => {
  const server = new FakeImapServer();
  await server.deliver({ subject: 'İlk' });
  const { app, b, sync, rows } = await setup(server);
  const events = [];
  app.on((e) => { if (e.type === 'sync') events.push(e.data.status.state); });
  const state = () => listAccounts(app)[0].status;
  server.failAuth = true;
  await assert.rejects(sync());
  assert.equal(state().state, 'auth_error');
  assert.equal(state().error.code, 'auth_failed');
  clearTimeout(b.retryTimer);
  server.failAuth = false; server.failConnect = true;
  await assert.rejects(sync());
  assert.equal(state().state, 'offline');
  server.failConnect = false;
  await until(() => state().state === 'connected'); // kendiliğinden yeniden dener
  assert.ok(state().last_sync > 0);
  assert.equal(rows().length, 1);
  assert.deepEqual([...new Set(events)], ['syncing', 'auth_error', 'offline', 'connected']);
  // Bağlantı koparsa yeni istemciyle yeniden bağlanır ve kaçırılan postayı alır.
  const before = server.count('connect');
  server.dropAll();
  await server.deliver({ subject: 'Kopukken gelen' });
  await until(() => rows().length === 2);
  assert.equal(server.count('connect'), before + 1);
  assert.equal(server.maxOpen, 1, 'hesap başına tek IMAP bağlantısı');
  await app.close();
});

test('yeni postaya kural eylemi / sessize alma eşitlemeyi kilitlemez (eylem klasör kilidi bırakıldıktan sonra çalışır)', async () => {
  const server = new FakeImapServer();
  await server.deliver({ subject: 'Tartisma', messageId: '<t@example.net>' }, { threadId: 77n });
  const { app, sync, rows, tid } = await setup(server);
  await sync();
  const guard = (p) => Promise.race([p, sleep(2000).then(() => { throw new Error('eşitleme kilitlendi'); })]);
  app.db.prepare('INSERT INTO rules (description, rule, created_at, position) VALUES (?,?,?,1)').run('depo', JSON.stringify({ match: { from_domain: 'depo.example.com' }, actions: { archive: true, mark_read: true, star: true } }), Date.now() - 5000);
  app.db.prepare('UPDATE threads SET muted = 1 WHERE id = ?').run(tid('Tartisma'));
  await server.deliver({ subject: 'Bildirim', from: 'Depo <b@depo.example.com>', date: new Date() });
  await server.deliver({ subject: 'Re: Tartisma', inReplyTo: '<t@example.net>', date: new Date() }, { threadId: 77n });
  await guard(sync());
  assert.deepEqual(rows("m.subject IN ('Bildirim', 'Re: Tartisma')").map((r) => r.role), ['archive', 'archive']);
  assert.deepEqual(server.labelsOf('Bildirim'), []);
  assert.deepEqual([...server.bySubject('Bildirim').flags].sort(), ['\\Flagged', '\\Seen']);
  await guard(sync());
  assert.equal(rows().length, 3);
  await app.close();
});

// --- tembel ek ---
const PDF = Buffer.alloc(6000, 'kumru-demo-pdf ');
const big = () => {
  const headers = Buffer.from('From: Ali Veli <ali@example.net>\r\nTo: ben@example.com\r\nSubject: =?UTF-8?B?QsO8ecO8ayBla2xp?=\r\nMessage-ID: <buyuk@example.net>\r\nDate: Mon, 07 Dec 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="SINIR"\r\n\r\n');
  const p1m = 'Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\n', p1 = 'Rapor ekte, bakar misin?';
  const p2m = 'Content-Type: application/pdf; name="rapor.pdf"\r\nContent-Disposition: attachment; filename*=UTF-8\'\'y%C4%B1ll%C4%B1k%20rapor.pdf\r\nContent-Transfer-Encoding: base64\r\nX-Kumru-Part: 99\r\n\r\n';
  const p2 = PDF.toString('base64').replace(/(.{76})/g, '$1\r\n');
  const p3m = 'Content-Type: text/plain; name="not.txt"\r\nContent-Disposition: attachment; filename="not.txt"\r\n\r\n', p3 = 'kisa not';
  const raw = Buffer.concat([headers, Buffer.from(`--SINIR\r\n${p1m}${p1}\r\n--SINIR\r\n${p2m}${p2}\r\n--SINIR\r\n${p3m}${p3}\r\n--SINIR--\r\n`)]);
  const bodyStructure = { type: 'multipart/mixed', parameters: { boundary: 'SINIR' }, childNodes: [
    { part: '1', type: 'text/plain', parameters: { charset: 'utf-8' }, encoding: '7bit', size: p1.length },
    { part: '2', type: 'application/pdf', parameters: { name: 'rapor.pdf' }, disposition: 'attachment', dispositionParameters: { filename: 'yıllık rapor.pdf' }, encoding: 'base64', size: p2.length },
    { part: '3', type: 'text/plain', disposition: 'attachment', dispositionParameters: { filename: 'not.txt' }, size: p3.length }] };
  const parts = new Map([['1', Buffer.from(p1)], ['2', Buffer.from(p2)], ['3', Buffer.from(p3)]]);
  return { raw, bodyStructure, parts, headers };
};

test('tembel ek: yapı çözümü ve yeniden kurma (birim)', () => {
  const { bodyStructure, parts, headers } = big();
  assert.deepEqual(lazyParts(bodyStructure, 1000).map((n) => n.part), ['2']);
  assert.deepEqual(lazyParts(bodyStructure, 0), [], '0 = tembel indirme kapalı');
  assert.deepEqual(lazyParts({ type: 'application/pdf', size: 9e6 }, 1000), [], 'tek parçalı posta bölünmez');
  assert.deepEqual(lazyFetchKeys(bodyStructure, new Set(['2'])), ['1', '3']);
  const out = assembleLazy(headers, bodyStructure, parts, new Set(['2'])).toString();
  assert.ok(!out.includes(PDF.toString('base64').slice(0, 40)), 'büyük ekin içeriği yok');
  assert.ok(out.includes('X-Kumru-Part: 2') && !out.includes('X-Kumru-Part: 99'), 'parça başlıkları BODYSTRUCTURE\'dan kurulur; göndericinin sahte işareti postaya girmez');
  assert.ok(out.includes("filename*=UTF-8''y%C4%B1ll%C4%B1k%20rapor.pdf"), 'ASCII olmayan dosya adı RFC 2231 ile yazılır');
  // İç içe yapı: multipart/mixed > multipart/alternative > (text, html)
  const nested = { type: 'multipart/mixed', parameters: { boundary: 'DIS' }, childNodes: [
    { part: '1', type: 'multipart/alternative', parameters: { boundary: 'IC' }, childNodes: [{ part: '1.1', type: 'text/plain', size: 3 }, { part: '1.2', type: 'text/html', size: 10 }] },
    { part: '2', type: 'video/mp4', disposition: 'attachment', dispositionParameters: { filename: 'a"b.mp4' }, size: 9e6 }] };
  assert.deepEqual(lazyFetchKeys(nested, new Set(['2'])), ['1.1', '1.2']);
  const n = assembleLazy(Buffer.from('Subject: x\r\nContent-Type: multipart/mixed; boundary="DIS"\r\n\r\n'), nested, new Map([['1.1', Buffer.from('abc')], ['1.2', Buffer.from('<b>abc</b>')]]), new Set(['2'])).toString();
  assert.match(n, /--DIS\r\nContent-Type: multipart\/alternative; boundary="IC"\r\n\r\n--IC\r\nContent-Type: text\/plain\r\n\r\nabc\r\n--IC\r\nContent-Type: text\/html\r\n\r\n<b>abc<\/b>\r\n--IC--\r\n\r\n--DIS\r\nContent-Type: video\/mp4\r\nContent-Disposition: attachment; filename\*=UTF-8''a%22b\.mp4\r\nX-Kumru-Part: 2/);
  assert.throws(() => assembleLazy(headers, bodyStructure, new Map(), new Set(['2'])), /eksik parça/);
});

test('tembel ek: büyük ek ilk eşitlemede indirilmez; istenince çekilir, ilerleme olayı yayılır, ikinci kez indirilmez', async () => {
  const server = new FakeImapServer();
  const { raw, bodyStructure, parts, headers } = big();
  const m = await server.deliver(raw, { bodyStructure, parts, headers });
  m.decoded = new Map([['2', PDF]]);
  await server.deliver({ subject: 'Küçük ekli', attachments: [{ filename: 'a.txt', content: 'abc' }] });
  const { app, sync, tid } = await setup(server);
  app.settings.patch({ attachment_lazy_bytes: 1000 });
  await sync();
  assert.equal(server.count('source'), 1, 'yalnız küçük posta tümüyle indirildi');
  assert.ok(!server.log.some((l) => l[0] === 'part' && l[3] === '2'), 'büyük ekin gövdesi istenmedi');
  const msg = getThread(app, tid('Büyük ekli')).messages[0];
  assert.equal(msg.text.trim(), 'Rapor ekte, bakar misin?');
  assert.deepEqual(msg.attachments.map((a) => [a.filename, a.state]), [['yıllık rapor.pdf', 'remote'], ['not.txt', 'ready']]);
  assert.ok(Math.abs(msg.attachments[0].size - PDF.length) < 200, 'boyut BODYSTRUCTURE\'dan tahmin edilir');
  assert.equal(listThreads(app, { box: 'inbox', q: 'has:attachment' }).threads.length, 2);
  assert.equal(getThread(app, tid('Küçük ekli')).messages[0].attachments[0].state, 'ready');

  const s = await serve(app);
  const events = [];
  app.on((e) => { if (e.type === 'attachment') events.push(e.data.state); });
  const [r1, r2] = await Promise.all([s.get(msg.attachments[0].url), s.get(msg.attachments[0].url)]); // eşzamanlı iki istek tek indirme
  assert.equal(r1.status, 200);
  assert.equal(r1.text, PDF.toString());
  assert.equal(r2.text, PDF.toString());
  assert.match(r1.headers.get('content-disposition'), /^attachment;/);
  assert.equal(r1.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(server.count('download'), 1);
  assert.deepEqual([events[0], events[events.length - 1]], ['downloading', 'ready']);
  assert.equal(getThread(app, tid('Büyük ekli')).messages[0].attachments[0].state, 'ready');
  assert.equal((await s.get(msg.attachments[0].url)).status, 200);
  assert.equal(server.count('download'), 1);
  assert.ok(!m.flags.has('\\Seen'), 'ek indirmek postayı okundu yapmaz');
  // Sunucudan silinmiş ek: anlaşılır hata + "failed" olayı.
  const gone = app.db.prepare("SELECT id FROM attachments WHERE filename = 'not.txt'").get().id;
  app.db.prepare("UPDATE attachments SET content = NULL, part = '7' WHERE id = ?").run(gone);
  const bad = await s.get(`/api/attachments/${gone}`);
  assert.equal(bad.status, 502);
  assert.equal(bad.json.error.code, 'attachment_download_failed');
  assert.equal(events[events.length - 1], 'failed');
  await s.close();
});

// Kendine gönderilen posta: aynı gm_msgid'li iki yerel satır (Gelen Kutusu + Gönderilenler).
async function selfMail() {
  const server = new FakeImapServer();
  await server.deliver({ subject: 'Kendime', from: 'ben@example.com', to: 'ben@example.com' }, { labels: ['\\Inbox', '\\Sent'], flags: ['\\Seen'] });
  const ctx = await setup(server);
  await ctx.sync();
  return { server, ...ctx };
}

test('Gmail: kendine gönderilen postayı çöpe atınca yerel Çöp\'te uid\'siz hayalet kalmaz', async () => {
  const { app, sync, rows, tid } = await selfMail();
  assert.deepEqual(rows().map((r) => r.role).sort(), ['inbox', 'sent'], 'iki yerel satır');
  await applyAction(app, { action: 'trash', thread_ids: [tid('Kendime')] });
  await sync();
  assert.deepEqual(rows().map((r) => [r.role, r.uid != null]), [['trash', true]], 'Çöp\'te tek satır, uid\'li');
  await app.close();
});

test('Gmail: kendine gönderilen konuşmada folder_roles ve gelen kutusu listesi iki satırı da yansıtır', async () => {
  const { app } = await selfMail();
  const [t] = listThreads(app, { box: 'inbox' }).threads;
  assert.deepEqual([...t.folder_roles].sort(), ['inbox', 'sent']);
  assert.equal(getThread(app, t.id).messages[0].folder_role, 'inbox');
  await app.close();
});

test('eylem yanıtında affected postaları sayar (aynı postanın etiket kopyaları tek)', async () => {
  const { app, tid } = await selfMail();
  const r = await applyAction(app, { action: 'read', thread_ids: [tid('Kendime')] });
  assert.equal(r.affected, 1);
  await app.close();
});

test('Eşitleme partisi tek işlemdir: ortada yazım hatası partiyi geri alır, sonraki eşitleme kaldığı yerden tamamlar', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }] });
  const { app, sync } = await setup(server);
  for (const n of [1, 2, 3, 4, 5]) await server.deliver({ subject: `Posta ${n}`, text: `metin ${n}` });
  app.db.exec("CREATE TEMP TRIGGER boz BEFORE INSERT ON messages WHEN NEW.subject = 'Posta 3' BEGIN SELECT RAISE(ABORT, 'test'); END;");
  const counts = () => [app.db.prepare('SELECT COUNT(*) n FROM messages').get().n, app.db.prepare('SELECT COUNT(*) n FROM messages_fts').get().n];
  await assert.rejects(sync());
  assert.deepEqual(counts(), [0, 0], 'Posta 1 ve 2 de geri alındı (yarım parti yok)');
  app.db.exec('DROP TRIGGER temp.boz');
  await sync();
  assert.deepEqual(counts(), [5, 5]);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM messages_fts WHERE messages_fts MATCH 'metin'").get().n, 5);
  await app.close();
});

test('daha eskileri getir: \\Deleted işaretli (EXPUNGE edilmemiş) posta indirilmez (syncFolder ile aynı kural)', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }] });
  const { app, b, sync } = await setup(server);
  await server.deliver({ subject: 'Silinmiş eski' }, { flags: ['\\Deleted'] });
  await server.deliver({ subject: 'Eski' });
  await server.deliver({ subject: 'Yeni' });
  await sync();
  // Yalnız en yeni yerelde kalsın: eskiler "daha eskileri getir" ile gelir.
  for (const r of app.db.prepare("SELECT id FROM messages WHERE subject <> 'Yeni'").all()) app.db.prepare('DELETE FROM messages WHERE id = ?').run(r.id);
  const inbox = app.db.prepare("SELECT * FROM folders WHERE path = 'INBOX'").get();
  assert.equal(await b.loadOlder(inbox, 10), 1);
  assert.deepEqual(app.db.prepare('SELECT subject FROM messages ORDER BY uid').all().map((r) => r.subject), ['Eski', 'Yeni']);
  await app.close();
});
