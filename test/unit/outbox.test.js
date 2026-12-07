import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { makeApp } from './helpers.js';
import { queueSend, processOutbox, cancelOutbox, retryOutbox, listOutbox, listDrafts, saveDraft, saveUpload, composePrefill, parseAddressList } from '../../src/outbox.js';
import { listThreads } from '../../src/store.js';

test('gönderim kuyruğu: geri alma süresi dolmadan gönderilmez, dolunca SMTP + Gönderilenler', async () => {
  const { app, backend, add, msg } = await makeApp();
  const orig = await add({ id: '<soru@example.net>', subject: 'Soru', text: 'Geliyor musun?' });
  const t0 = Date.now();
  const q = queueSend(app, { account_id: 1, to: ['Ali Veli <ali@example.net>'], cc: [{ name: '', email: 'cc@example.org' }], subject: 'Re: Soru', text: 'Evet, geliyorum.', reply_to_message_id: orig });
  assert.equal(q.status, 'queued');
  assert.ok(q.send_at >= t0 + 10000 && q.send_at <= t0 + 11000); // varsayılan 10 sn
  await processOutbox(app, q.send_at - 1);
  assert.equal(backend.calls.filter((c) => c[0] === 'send').length, 0);
  await processOutbox(app, q.send_at);
  const sent = backend.calls.find((c) => c[0] === 'send');
  assert.deepEqual(sent[2], { from: 'ben@example.com', to: ['ali@example.net', 'cc@example.org'] });
  const parsed = await simpleParser(sent[1]);
  assert.equal(parsed.subject, 'Re: Soru');
  assert.equal(parsed.inReplyTo, '<soru@example.net>');
  assert.equal(parsed.text.trim(), 'Evet, geliyorum.');
  assert.equal(listOutbox(app).length, 0);
  // yerel Gönderilenler kopyası aynı konuşmaya bağlanır, asıl posta "yanıtlandı" olur
  const thread = listThreads(app, { box: 'sent' }).threads;
  assert.equal(thread.length, 1);
  assert.equal(thread[0].id, msg(orig).thread_id);
  assert.equal(msg(orig).answered, 1);
  await processOutbox(app, q.send_at + 5000);
  assert.equal(backend.calls.filter((c) => c[0] === 'send').length, 1); // ikinci kez gönderilmez
});

test('gönderimi geri al: kuyruktan çıkar, taslağa döner, hiç gönderilmez', async () => {
  const { app, backend } = await makeApp();
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Yanlışlıkla', text: 'x' });
  const c = cancelOutbox(app, q.id);
  await processOutbox(app, q.send_at + 1);
  assert.equal(backend.calls.filter((x) => x[0] === 'send').length, 0);
  const d = listDrafts(app);
  assert.equal(d.length, 1);
  assert.equal(d[0].id, c.draft_id);
  assert.equal(d[0].subject, 'Yanlışlıkla');
  assert.throws(() => cancelOutbox(app, q.id), { code: 'not_found' });
});

test('zamanlanmış gönderim ve geri alma süresi ayarı', async () => {
  const { app, backend } = await makeApp();
  const at = Date.now() + 3 * 3600e3;
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Sonra', text: 'x', send_at: at });
  assert.equal(q.send_at, at);
  await processOutbox(app, at - 60000);
  assert.equal(backend.calls.length, 0);
  assert.deepEqual(listOutbox(app).map((o) => [o.subject, o.status, o.send_at]), [['Sonra', 'queued', at]]);
  app.settings.patch({ undo_send_seconds: 0 });
  const now = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Hemen', text: 'x' });
  await processOutbox(app, Date.now() + 5);
  assert.equal(backend.calls.filter((x) => x[0] === 'send').length, 1);
  assert.ok(now.send_at <= Date.now() + 5);
});

test('SMTP hatası: kayıt "failed" olur, yeniden dene ile gider; taslak silinir', async () => {
  const { app, backend } = await makeApp();
  const d = saveDraft(app, null, { account_id: 1, subject: 'taslak' });
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Dene', text: 'x', send_at: Date.now(), draft_id: d.id });
  assert.equal(listDrafts(app).length, 0);
  backend.failSend = 'SMTP 550 reddedildi';
  await processOutbox(app, Date.now() + 1);
  assert.deepEqual(listOutbox(app).map((o) => [o.status, o.error]), [['failed', 'SMTP 550 reddedildi']]);
  backend.failSend = null;
  retryOutbox(app, q.id);
  await processOutbox(app, Date.now() + 1);
  assert.equal(listOutbox(app).length, 0);
  assert.equal(backend.calls.filter((x) => x[0] === 'send').length, 1);
});

test('adres doğrulama: başlık enjeksiyonu ve bozuk adres reddedilir', async () => {
  const { app } = await makeApp();
  assert.deepEqual(parseAddressList(['Ali <ali@example.net>, veli@example.org']), [{ name: 'Ali', email: 'ali@example.net' }, { name: '', email: 'veli@example.org' }]);
  assert.throws(() => parseAddressList(['adres-degil']), { code: 'bad_address' });
  assert.throws(() => parseAddressList([{ name: 'x\r\nBcc: kotu@example.org', email: 'a@example.net' }]), { code: 'bad_address' });
  assert.throws(() => queueSend(app, { account_id: 1, to: [], subject: 'x' }), /alıcı/);
  assert.throws(() => queueSend(app, { account_id: 99, to: ['a@example.net'] }), { code: 'bad_request' });
});

test('ek gönderme: yüklenen ve iletilen ekler postaya girer', async () => {
  const { app, backend, add } = await makeApp();
  const src = await add({ subject: 'Belge', attachments: [{ filename: 'rapor.pdf', content: Buffer.from('PDF-ICERIK'), contentType: 'application/pdf' }] });
  const up = saveUpload(app, { filename: '../../etc/not.txt', mime: 'text/plain', content: Buffer.from('merhaba') });
  assert.equal(up.filename, '.._.._etc_not.txt'); // yol ayırıcıları temizlenir
  const pre = composePrefill(app, { mode: 'forward', message_id: src });
  assert.equal(pre.subject, 'Fwd: Belge');
  assert.equal(pre.forward_attachments[0].filename, 'rapor.pdf');
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: pre.subject, text: pre.text, attachments: [up.id], forward_attachment_ids: pre.forward_attachment_ids, send_at: Date.now() });
  await processOutbox(app, q.send_at + 1);
  const parsed = await simpleParser(backend.calls.find((c) => c[0] === 'send')[1]);
  assert.deepEqual(parsed.attachments.map((a) => [a.filename, a.content.toString()]).sort(), [['.._.._etc_not.txt', 'merhaba'], ['rapor.pdf', 'PDF-ICERIK']]);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM uploads').get().n, 0); // gönderilince yükleme silinir
  assert.throws(() => queueSend(app, { account_id: 1, to: ['a@example.net'], attachments: [12345] }), /upload/);
});

test('yanıt ön doldurma: yanıtla / tümünü yanıtla', async () => {
  const { app, add } = await makeApp();
  const id = await add({ from: 'Elif <elif@example.net>', to: 'ben@example.com, can@example.net', cc: 'zeynep@example.net', subject: 'Plan', text: 'satır1\nsatır2' });
  const r = composePrefill(app, { mode: 'reply', message_id: id });
  assert.deepEqual(r.to.map((a) => a.email), ['elif@example.net']);
  assert.deepEqual(r.cc, []);
  assert.equal(r.subject, 'Re: Plan');
  assert.match(r.text, /> satır1\n> satır2/);
  const all = composePrefill(app, { mode: 'reply_all', message_id: id });
  assert.deepEqual(all.cc.map((a) => a.email), ['can@example.net', 'zeynep@example.net']); // kendi adresim çıkar
  const again = await add({ from: 'elif@example.net', subject: 'RE: Plan' });
  assert.equal(composePrefill(app, { mode: 'reply', message_id: again }).subject, 'RE: Plan');
  assert.throws(() => composePrefill(app, { mode: 'sil', message_id: id }), { code: 'bad_request' });
});

test('Gönderilenler kopyası yazılamazsa posta yeniden gönderilmez', async () => {
  const { app, backend } = await makeApp();
  backend.appendSent = async () => { throw new Error('APPEND reddedildi'); };
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Bir kez', text: 'x', send_at: Date.now() });
  await processOutbox(app, q.send_at + 1);
  await processOutbox(app, q.send_at + 2);
  assert.equal(backend.calls.filter((c) => c[0] === 'send').length, 1);
  assert.equal(listOutbox(app).length, 0);
});

test('aynı yüklemeyi kullanan iki kuyruk postası: ek ikisinde de gider, başvuru bitince silinir', async () => {
  const { app, backend } = await makeApp();
  const up = saveUpload(app, { filename: 'ortak.txt', mime: 'text/plain', content: Buffer.from('ortak ek') });
  const a = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'A', text: 'x', attachments: [up.id], send_at: Date.now() });
  const b = queueSend(app, { account_id: 1, to: ['veli@example.net'], subject: 'B', text: 'x', attachments: [up.id], send_at: Date.now() + 60000 });
  await processOutbox(app, a.send_at + 1);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM uploads').get().n, 1, 'B hâlâ kullanıyor');
  await processOutbox(app, b.send_at + 1);
  const sends = backend.calls.filter((c) => c[0] === 'send');
  assert.equal(sends.length, 2);
  for (const s of sends) assert.deepEqual((await simpleParser(s[1])).attachments.map((x) => x.content.toString()), ['ortak ek']);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM uploads').get().n, 0);
});

test('eki kaybolmuş posta eksik ekle gönderilmez; yükleme kimliği yeniden kullanılmaz', async () => {
  const { app, backend } = await makeApp();
  const up = saveUpload(app, { filename: 'a.txt', mime: 'text/plain', content: Buffer.from('a') });
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Ekli', text: 'x', attachments: [up.id], send_at: Date.now() });
  app.db.prepare('DELETE FROM uploads WHERE id = ?').run(up.id);
  const other = saveUpload(app, { filename: 'baska.txt', mime: 'text/plain', content: Buffer.from('BAŞKA DOSYA') });
  assert.notEqual(other.id, up.id, 'silinen kimlik başka dosyaya verilmez');
  await processOutbox(app, q.send_at + 1);
  assert.equal(backend.calls.filter((c) => c[0] === 'send').length, 0);
  assert.deepEqual(listOutbox(app).map((o) => [o.status, o.error]), [['failed', 'attachment_missing']]);
});

test('kısmi teslim: reddedilen alıcılar bildirilir, yeniden deneme yalnız onlara gider', async () => {
  const { app, backend } = await makeApp();
  const events = [];
  app.on((e) => { if (e.type === 'outbox') events.push(e.data); });
  backend.send = async (raw, envelope) => { backend.calls.push(['send', raw, envelope]); return { rejected: envelope.to.filter((t) => t.startsWith('yok@')) }; };
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net', 'yok@example.net'], cc: ['veli@example.net'], subject: 'Kısmi', text: 'x', send_at: Date.now() });
  await processOutbox(app, q.send_at + 1);
  const row = listOutbox(app)[0];
  assert.deepEqual([row.status, row.error, row.to.map((t) => t.email)], ['failed', 'rejected: yok@example.net', ['yok@example.net']]);
  assert.deepEqual(events.at(-1), { id: q.id, status: 'failed', error: 'rejected: yok@example.net', rejected: ['yok@example.net'] });
  assert.equal(listThreads(app, { box: 'sent' }).threads.length, 1); // kabul edilenlere gitti: Gönderilenler'de
  backend.send = async (raw, envelope) => { backend.calls.push(['send', raw, envelope]); return { rejected: [] }; };
  retryOutbox(app, q.id);
  await processOutbox(app, Date.now() + 1);
  assert.deepEqual(backend.calls.filter((c) => c[0] === 'send').map((c) => c[2].to), [['ali@example.net', 'yok@example.net', 'veli@example.net'], ['yok@example.net']]);
  assert.equal(listOutbox(app).length, 0);
});

test('taslak ve kuyruk yanıtları ek bilgisini (ad, boyut, tür) taşır', async () => {
  const { app } = await makeApp();
  const up = saveUpload(app, { filename: 'rapor.pdf', mime: 'application/pdf', content: Buffer.from('12345') });
  const info = [{ id: up.id, filename: 'rapor.pdf', size: 5, mime: 'application/pdf' }];
  const d = saveDraft(app, null, { account_id: 1, subject: 'Taslak', attachments: [up.id, 999] });
  assert.deepEqual(listDrafts(app).find((x) => x.id === d.id).attachment_files, info); // silinmiş ek (999) listede yok
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Ekli', text: 'x', attachments: [up.id] });
  assert.deepEqual(listOutbox(app)[0].attachment_files, info);
  const c = cancelOutbox(app, q.id);
  const back = listDrafts(app).find((x) => x.id === c.draft_id);
  assert.deepEqual([back.attachments, back.attachment_files], [[up.id], info]);
});

test('yanıt alıntısındaki saat istemcinin saat dilimiyle yazılır', async () => {
  const { app, add } = await makeApp();
  const id = await add({ from: 'Elif <elif@example.net>', subject: 'Saat', text: 'x', date: new Date('2026-12-07T18:13:00Z') });
  assert.match(composePrefill(app, { mode: 'reply', message_id: id, tz: '-180' }).text, /^\n\n2026-12-07 21:13, Elif <elif@example\.net>:/); // UTC+3
  assert.match(composePrefill(app, { mode: 'reply', message_id: id }).text, /^\n\n2026-12-07 18:13 UTC, Elif/); // dilim verilmezse UTC olduğu yazılır
  assert.match(composePrefill(app, { mode: 'forward', message_id: id, tz: '300' }).text, /Date: 2026-12-07 13:13\n/);
  assert.equal(composePrefill(app, { mode: 'reply', message_id: id }).quoted_date, Date.parse('2026-12-07T18:13:00Z'));
  assert.throws(() => composePrefill(app, { mode: 'reply', message_id: id, tz: 'Europe/Istanbul' }), { code: 'bad_request' });
});
