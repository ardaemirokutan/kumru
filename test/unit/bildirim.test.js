// Rozet ve bildirim kuralları (yorum analizi madde 3 ve 7): rozet yalnız seçilen kapsamdaki okunmamışları sayar; bildirim kapsamı,
// sessiz saatler, sessize alınan/engellenen gönderici ve aynı konuşmanın art arda postalarının tek bildirimde toplanması.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, serve } from './helpers.js';
import { onNewInboxMessage, inQuietHours } from '../../src/mail.js';
import { badgeCount } from '../../src/store.js';

const UNSUB = { 'List-Unsubscribe': '<https://liste.example.com/cik?u=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };

test('rozet: yalnız gelen kutusundaki okunmamış Önemli; spam, çöp, arşiv, sessize alınmış, engellenmiş, ertelenmiş, okunmuş sayılmaz', async () => {
  const { app, add, msg } = await makeApp();
  const events = [];
  app.on((e) => { if (e.type === 'badge') events.push(e.data); });
  const sayilan = await add({ from: 'Elif <elif@example.net>', subject: 'Sayılır' });
  await add({ from: 'Can <can@example.net>', subject: 'Okunmuş', flags: ['\\Seen'] });
  await add({ from: 'Bülten <b@liste.example.com>', subject: 'Haftalık', headers: UNSUB });
  for (const folder of ['spam', 'trash', 'archive']) await add({ from: 'Elif <elif@example.net>', subject: `Klasör ${folder}`, folder });
  const muted = await add({ from: 'Ali <ali@example.net>', subject: 'Sessize alınmış' });
  app.db.prepare('UPDATE threads SET muted = 1 WHERE id = ?').run(msg(muted).thread_id);
  const blocked = await add({ from: 'Rahatsız <r@example.org>', subject: 'Engelli' });
  app.db.prepare("UPDATE messages SET screen = 'blocked' WHERE id = ?").run(blocked);
  const pending = await add({ from: 'Yeni <y@example.org>', subject: 'Onay bekliyor' });
  app.db.prepare("UPDATE messages SET screen = 'pending' WHERE id = ?").run(pending);
  const snoozed = await add({ from: 'Elif <elif@example.net>', subject: 'Ertelendi' });
  app.db.prepare('UPDATE messages SET snoozed_until = ? WHERE id = ?').run(Date.now() + 3600e3, snoozed);
  for (const id of [muted, blocked, pending, snoozed]) assert.equal(msg(id).category, 'important', 'dışlama kategoriden değil durumdan gelmeli');

  assert.equal(badgeCount(app.db, 'important'), 1);
  assert.equal(badgeCount(app.db, 'inbox'), 2, 'Tüm gelen: bülten de sayılır, diğer dışlamalar yine sayılmaz');
  assert.equal(badgeCount(app.db, 'off'), 0);
  const s = await serve(app);
  assert.equal((await s.get('/api/folders')).json.counts.badge, 1);
  assert.equal((await s.req('PATCH', '/api/settings', { badge_scope: 'inbox' })).status, 200);
  assert.equal((await s.get('/api/folders')).json.counts.badge, 2);
  assert.equal((await s.req('PATCH', '/api/settings', { badge_scope: 'hepsi' })).status, 400);
  await s.post('/api/actions', { action: 'read', message_ids: [sayilan] });
  assert.equal((await s.get('/api/folders')).json.counts.badge, 1);
  const n = events.map((e) => e.count);
  assert.deepEqual(n.slice(-2), [2, 1], 'kapsam değişince ve okununca badge olayı');
  assert.ok(n.every((x, i) => i === 0 || x !== n[i - 1]), 'sayı değişmediyse yinelenmez');
  await s.close();
});

test('sessiz saatler: gece yarısını aşan aralık ve saat dilimi', () => {
  const at = (hh, mm) => Date.UTC(2026, 11, 10, hh, mm); // UTC
  // Türkiye (getTimezoneOffset = -180): UTC 20:30 = 23:30 yerel.
  assert.equal(inQuietHours('23:00-07:00', -180, at(20, 30)), true);
  assert.equal(inQuietHours('23:00-07:00', -180, at(3, 59)), true); // 06:59
  assert.equal(inQuietHours('23:00-07:00', -180, at(4, 0)), false); // 07:00
  assert.equal(inQuietHours('23:00-07:00', -180, at(19, 59)), false); // 22:59
  assert.equal(inQuietHours('23:00-07:00', 0, at(20, 30)), false); // UTC'de 20:30
  assert.equal(inQuietHours('13:00-14:00', -180, at(10, 15)), true);
  assert.equal(inQuietHours('', -180, at(20, 30)), false);
});

test('bildirim kuralları: kapsam, sessiz saatler, engelli/sessize alınmış hiç, aynı konuşma tek bildirim', async () => {
  const { app, add, msg } = await makeApp();
  const got = [];
  app.on((e) => { if (e.type === 'new_mail') got.push(e.data.subject); });
  let now = Date.UTC(2026, 11, 10, 9, 0); // 12:00 Türkiye
  const gelsin = async (m) => { const id = await add(m); await onNewInboxMessage(app, id, { live: true, now }); now += 60e3; return id; };

  // Varsayılan: yalnız Önemli.
  await gelsin({ from: 'Elif <elif@example.net>', subject: 'Önemli 1' });
  await gelsin({ from: 'Bülten <b@liste.example.com>', subject: 'Bülten 1', headers: UNSUB });
  await gelsin({ from: 'Okul <duyuru@okul.example.org>', subject: 'Veli toplantısı 1' });
  assert.deepEqual(got.splice(0), ['Önemli 1']);

  // Okul: Önemli + Okul.
  app.settings.patch({ notify_scope: 'school' });
  await gelsin({ from: 'Okul <duyuru@okul.example.org>', subject: 'Veli toplantısı 2' });
  await gelsin({ from: 'Bülten <b@liste.example.com>', subject: 'Bülten 2', headers: UNSUB });
  assert.deepEqual(got.splice(0), ['Veli toplantısı 2']);

  // Yalnız onaylı göndericiler: screener'da kabul edilen ya da kullanıcının yazdığı adres; kategori ne olursa olsun.
  app.settings.patch({ notify_scope: 'approved' });
  app.db.prepare("INSERT INTO contacts (email, screen) VALUES ('b@liste.example.com', 'accepted')").run();
  app.db.prepare("INSERT INTO contacts (email, sent_to) VALUES ('can@example.net', 1)").run();
  await gelsin({ from: 'Elif <elif@example.net>', subject: 'Önemli ama onaysız' });
  await gelsin({ from: 'Bülten <b@liste.example.com>', subject: 'Bülten onaylı', headers: UNSUB });
  await gelsin({ from: 'Can <can@example.net>', subject: 'Yazıştığım kişi' });
  assert.deepEqual(got.splice(0), ['Bülten onaylı', 'Yazıştığım kişi']);

  // Hepsi / Kapalı.
  app.settings.patch({ notify_scope: 'all' });
  await gelsin({ from: 'Bülten <b2@liste.example.com>', subject: 'Bülten 3', headers: UNSUB });
  app.settings.patch({ notify_scope: 'off' });
  await gelsin({ from: 'Elif <elif@example.net>', subject: 'Kapalıyken' });
  assert.deepEqual(got.splice(0), ['Bülten 3']);
  assert.throws(() => app.settings.patch({ notify_scope: 'hepsi' }), /notify_scope/);

  // Engellenen gönderici ve sessize alınmış konuşma "Hepsi"nde bile bildirilmez.
  app.settings.patch({ notify_scope: 'all' });
  const blocked = await add({ from: 'Rahatsız <r@example.org>', subject: 'Engelli' });
  app.db.prepare("UPDATE messages SET screen = 'blocked' WHERE id = ?").run(blocked);
  await onNewInboxMessage(app, blocked, { live: true, now });
  const first = await gelsin({ from: 'Ali <ali@example.net>', subject: 'Konu M', id: '<m1@example.net>' });
  got.splice(0);
  app.db.prepare('UPDATE threads SET muted = 1 WHERE id = ?').run(msg(first).thread_id);
  await gelsin({ from: 'Ali <ali@example.net>', subject: 'Re: Konu M', inReplyTo: '<m1@example.net>', references: '<m1@example.net>' });
  assert.deepEqual(got.splice(0), []);

  // Aynı konuşmadan art arda gelenler tek bildirim; sessizlik GROUP süresini aşınca yeniden bildirilir.
  await gelsin({ from: 'Deniz <d@example.net>', subject: 'Sohbet', id: '<s1@example.net>' });
  await gelsin({ from: 'Deniz <d@example.net>', subject: 'Re: Sohbet', id: '<s2@example.net>', inReplyTo: '<s1@example.net>', references: '<s1@example.net>' });
  await gelsin({ from: 'Ece <e@example.net>', subject: 'Başka konu' });
  now += 30 * 60e3;
  await gelsin({ from: 'Deniz <d@example.net>', subject: 'Re: Sohbet', id: '<s3@example.net>', inReplyTo: '<s2@example.net>', references: '<s1@example.net> <s2@example.net>' });
  assert.deepEqual(got.splice(0), ['Sohbet', 'Başka konu', 'Re: Sohbet']);

  // Sessiz saatler (Türkiye 23:00-07:00): gece gelen bildirilmez, sabah gelen bildirilir.
  app.settings.patch({ quiet_hours: '23:00-07:00', quiet_tz_offset: -180 });
  now = Date.UTC(2026, 11, 10, 21, 0); // 00:00 yerel
  await gelsin({ from: 'Elif <elif@example.net>', subject: 'Gece' });
  now = Date.UTC(2026, 11, 11, 5, 0); // 08:00 yerel
  await gelsin({ from: 'Elif <elif@example.net>', subject: 'Sabah' });
  assert.deepEqual(got.splice(0), ['Sabah']);
  assert.throws(() => app.settings.patch({ quiet_hours: '25:00-07:00' }), /quiet_hours/);
  assert.throws(() => app.settings.patch({ quiet_tz_offset: 5000 }), /quiet_tz_offset/);
});
