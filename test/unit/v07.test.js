// v0.7 motor: önemli göndericiler (VIP), kişi kartı, takvim davetinin katılımcıları ve davete yanıt (RSVP), sorguyla toplu eylem.
// Kaynak: ~/projeler/kumru-tasarim/yorumlar-2026-12-10.md madde 7 (bildirimi yalnız seçilen gönderenlere) ve esitlik.md (davet, toplu seçim).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, serve } from './helpers.js';
import { listThreads, threadIdsFor } from '../../src/store.js';
import { onNewInboxMessage } from '../../src/mail.js';
import { parseIcs, replyIcs } from '../../src/ics.js';
import { processOutbox } from '../../src/outbox.js';

const UNSUB = { 'List-Unsubscribe': '<https://liste.example.com/cik?u=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
const subjects = (app, q, extra = {}) => listThreads(app, { box: 'all', q, ...extra }).threads.map((t) => t.subject);

test('VIP: ayar doğrulama, Önemli sınıfı (eski postalar da), vip işareti, is:vip, screener atlanır, bildirim kapsamı', async () => {
  const { app, add, msg } = await makeApp();
  const eski = await add({ from: 'Bülten <bulten@liste.example.com>', subject: 'Eski bülten', headers: UNSUB });
  assert.equal(msg(eski).category, 'newsletter');
  assert.throws(() => app.settings.patch({ vip_senders: ['adres-degil'] }), /vip_senders/);
  assert.throws(() => app.settings.patch({ vip_senders: 'a@b.example' }), /vip_senders/);
  assert.throws(() => app.settings.patch({ vip_senders: Array.from({ length: 501 }, (_, i) => `k${i}@example.com`) }), /vip_senders/);
  assert.deepEqual(app.settings.patch({ vip_senders: [' Bulten@Liste.example.com ', 'bulten@liste.example.com'] }).vip_senders, ['bulten@liste.example.com']);
  assert.equal(msg(eski).category, 'important', 'listeye eklenince eski postası da Önemli');

  const yeni = await add({ from: 'Bülten <bulten@liste.example.com>', subject: 'Yeni bülten', headers: UNSUB });
  assert.equal(msg(yeni).category, 'important');
  await add({ from: 'Can <can@example.net>', subject: 'Sıradan' });
  const t = listThreads(app, { box: 'all' }).threads;
  assert.deepEqual(t.map((x) => [x.subject, x.vip]).sort(), [['Eski bülten', true], ['Sıradan', false], ['Yeni bülten', true]]);
  assert.deepEqual(subjects(app, 'is:vip').sort(), ['Eski bülten', 'Yeni bülten']);
  assert.deepEqual(subjects(app, 'is:önemli bulten yeni'), ['Yeni bülten']);

  // Onay bekleyen ve engellenen göndericiler VIP'e eklenince: bekleyen serbest kalır, engelli engelli kalır.
  app.settings.patch({ screener: true, screener_since: 0 });
  const bekleyen = await add({ from: 'Bekleyen <bekleyen@example.org>', subject: 'Onay bekliyor' });
  const engelli = await add({ from: 'Engelli <engelli@example.org>', subject: 'Engelli' });
  app.db.prepare("UPDATE messages SET screen = 'blocked' WHERE id = ?").run(engelli);
  assert.equal(msg(bekleyen).screen, 'pending');
  app.settings.patch({ vip_senders: ['bulten@liste.example.com', 'bekleyen@example.org', 'engelli@example.org'] });
  assert.deepEqual([msg(bekleyen).screen, msg(engelli).screen], [null, 'blocked']);
  // Sonradan eklenen okul alan adı VIP'in postalarını Okul'a taşımaz.
  const okulVip = await add({ from: 'Öğretmen <ogretmen@okul.example.com>', subject: 'Okul VIP' });
  const okulDiger = await add({ from: 'Müdür <mudur@okul.example.com>', subject: 'Okul diğer' });
  app.settings.patch({ vip_senders: ['bulten@liste.example.com', 'ogretmen@okul.example.com'] });
  app.settings.patch({ school_domains: ['okul.example.com'] });
  assert.deepEqual([msg(okulVip).category, msg(okulDiger).category], ['important', 'school']);
  app.settings.patch({ screener: false, school_domains: [] });

  // Screener açıkken ilk kez yazan VIP onay beklemez.
  app.settings.patch({ screener: true, screener_since: 0, vip_senders: ['bulten@liste.example.com', 'yeni@example.org'] });
  assert.equal(msg(await add({ from: 'Yeni <yeni@example.org>', subject: 'Merhaba' })).screen, null);
  assert.equal(msg(await add({ from: 'Yabancı <yabanci@example.org>', subject: 'Selam' })).screen, 'pending');
  app.settings.patch({ screener: false });

  // Bildirim: 'vip' kapsamında yalnız VIP; diğer kapsamlarda VIP kullanıcı kuralı kategoriyi değiştirse de bildirilir; 'off' hiç.
  const got = [];
  app.on((e) => { if (e.type === 'new_mail') got.push(e.data.subject); });
  let now = Date.UTC(2026, 11, 10, 9, 0);
  const gelsin = async (m) => { const id = await add(m); await onNewInboxMessage(app, id, { live: true, now }); now += 60e3; return id; };
  app.settings.patch({ notify_scope: 'vip' });
  await gelsin({ from: 'Elif <elif@example.net>', subject: 'Önemli ama VIP değil' });
  await gelsin({ from: 'Bülten <bulten@liste.example.com>', subject: 'VIP 1', headers: UNSUB });
  assert.deepEqual(got.splice(0), ['VIP 1']);
  app.db.prepare('INSERT INTO rules (description, rule, created_at, position) VALUES (?,?,?,1)').run('bülten', JSON.stringify({ match: { from: 'bulten@liste.example.com' }, category: 'newsletter' }), Date.now());
  app.settings.patch({ notify_scope: 'approved' });
  const kural = await gelsin({ from: 'Bülten <bulten@liste.example.com>', subject: 'VIP 2 (kural)', headers: UNSUB, id: '<v2@liste.example.com>' });
  assert.equal(msg(kural).category, 'newsletter', 'kullanıcı kuralı VIP sınıfından üstün');
  assert.deepEqual(got.splice(0), ['VIP 2 (kural)']);
  app.settings.patch({ notify_scope: 'off' });
  await gelsin({ from: 'Bülten <bulten@liste.example.com>', subject: 'VIP kapalı', headers: UNSUB, id: '<v3@liste.example.com>' });
  assert.deepEqual(got, []);
  await app.close();
});

test('kişi kartı: alınan/gönderilen sayıları ve tarihleri, VIP ve engel durumu, bilinmeyen 404', async () => {
  const { app, add } = await makeApp();
  const day = 86400e3, now = Date.now();
  await add({ from: 'Elif Kaya <Elif@example.net>', subject: 'Bir', date: new Date(now - 5 * day) });
  await add({ from: 'Elif Kaya <elif@example.net>', subject: 'İki', date: new Date(now - 2 * day) });
  await add({ from: 'Elif <elif@example.net>', subject: 'Çöpte', folder: 'trash', date: new Date(now - day) });
  await add({ from: 'Ben <ben@example.com>', to: 'Can <can@example.net>, Elif <ELIF@example.net>', subject: 'Gönderdim', folder: 'sent', date: new Date(now - 3 * day) });
  await add({ from: 'Ben <ben@example.com>', to: 'elifx@example.net', subject: 'Başkası', folder: 'sent' });
  app.settings.patch({ vip_senders: ['elif@example.net'] });
  const s = await serve(app);
  const r = await s.get('/api/contacts/ELIF%40example.net');
  assert.equal(r.status, 200);
  const c = r.json.contact;
  assert.deepEqual({ ...c, first_date: undefined, last_received: undefined, last_sent: undefined },
    { email: 'elif@example.net', name: 'Elif', vip: true, sender_status: null, images: false, received: 2, sent: 1, first_date: undefined, last_received: undefined, last_sent: undefined });
  assert.ok(Math.abs(c.first_date - (now - 5 * day)) < 2000 && Math.abs(c.last_received - (now - 2 * day)) < 2000 && Math.abs(c.last_sent - (now - 3 * day)) < 2000);
  // sender_status yalnız screener/engel kararıdır (posta göndermek onu "accepted" yapmaz; postadaki alanla aynı).
  assert.equal((await s.get('/api/contacts/kimse%40example.org')).status, 404);
  await s.post('/api/senders/block', { email: 'can@example.net', blocked: true });
  const can = (await s.get('/api/contacts/can%40example.net')).json.contact;
  assert.deepEqual([can.received, can.sent, can.sender_status, can.vip, can.name], [0, 1, 'blocked', false, '']);
  await s.close();
});

const INVITE = ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:abc-123@takvim.example.com', 'SEQUENCE:2', 'DTSTART:20261220T100000Z', 'SUMMARY:Veli\\, toplantısı',
  'ORGANIZER;CN="Selin Aydın":mailto:Selin@Okul.example.com', 'ATTENDEE;CN=Ben;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ben@example.com',
  'ATTENDEE;PARTSTAT=accepted;CN="Can, Y":MAILTO:can@example.net', 'ATTENDEE:mailto:d@example.net', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

test('.ics: katılımcı listesi (ad, adres, yanıt durumu; en çok 50), UID, SEQUENCE', () => {
  const c = parseIcs(INVITE);
  assert.deepEqual(c.attendee_list, [{ name: 'Ben', email: 'ben@example.com', status: 'needs-action' }, { name: 'Can, Y', email: 'can@example.net', status: 'accepted' },
    { name: '', email: 'd@example.net', status: 'needs-action' }]);
  assert.deepEqual([c.attendees, c.uid, c.sequence], [3, 'abc-123@takvim.example.com', 2]);
  const many = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART:20261220', ...Array.from({ length: 60 }, (_, i) => `ATTENDEE:mailto:k${i}@example.com`), 'SEQUENCE:x', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
  const m = parseIcs(many);
  assert.deepEqual([m.attendees, m.attendee_list.length, m.sequence, m.uid], [60, 50, 0, null]);
  const r = replyIcs({ ...c, uid: 'u'.repeat(100) }, { name: 'Ben', email: 'ben@example.com', response: 'declined', stamp: Date.UTC(2026, 11, 15, 8, 30, 5) });
  assert.match(r, /\r\nMETHOD:REPLY\r\n/);
  assert.match(r, /\r\nDTSTAMP:20261215T083005Z\r\n/);
  assert.match(r, /\r\nATTENDEE;PARTSTAT=DECLINED;CN="Ben":mailto:ben@example.com\r\n/);
  assert.match(r, /\r\nSUMMARY:Veli\\, toplantısı\r\n/);
  assert.ok(r.split('\r\n').every((l) => l.length <= 75 || /[^\x00-\x7f]/.test(l)), 'uzun ASCII satır katlanır');
  // Yinelenen etkinliğin tek örneği: RECURRENCE-ID (TZID/VALUE ile) korunur ve yanıta yazılır; yoksa yanıtta da yok.
  assert.equal(c.recurrence_id, null);
  assert.ok(!r.includes('RECURRENCE-ID'));
  const occ = parseIcs(INVITE.replace('SEQUENCE:2', 'SEQUENCE:2\r\nRECURRENCE-ID;TZID=Europe/Istanbul:20261227T100000'));
  assert.deepEqual(occ.recurrence_id, { value: '20261227T100000', tzid: 'Europe/Istanbul', value_type: null });
  assert.match(replyIcs(occ, { name: 'Ben', email: 'ben@example.com', response: 'accepted', stamp: 0 }), /\r\nSEQUENCE:2\r\nRECURRENCE-ID;TZID=Europe\/Istanbul:20261227T100000\r\n/);
  const day = parseIcs(INVITE.replace('SEQUENCE:2', 'RECURRENCE-ID;VALUE=DATE:20261227'));
  assert.deepEqual(day.recurrence_id, { value: '20261227', tzid: null, value_type: 'DATE' });
  assert.match(replyIcs(day, { name: '', email: 'ben@example.com', response: 'declined', stamp: 0 }), /\r\nRECURRENCE-ID;VALUE=DATE:20261227\r\n/);
  assert.equal(parseIcs(INVITE.replace('SEQUENCE:2', 'RECURRENCE-ID:yarın\r\nX:1')).recurrence_id, null, 'geçersiz değer yok sayılır');
  assert.ok(r.replace(/\r\n /g, '').includes(`\r\nUID:${'u'.repeat(100)}\r\n`), 'katlanan UID birleştirilince aynı');
});

test('davete yanıt: düzenleyene METHOD:REPLY ekli posta kuyruğa girer, geri alınabilir; hatalı istekler', async () => {
  const { app, add, backend } = await makeApp();
  const id = await add({ from: 'Selin <selin@okul.example.com>', subject: 'Davet: Veli toplantısı', attachments: [{ filename: 'invite.ics', content: INVITE, contentType: 'text/calendar; method=REQUEST' }] });
  const plain = await add({ subject: 'Davetsiz' });
  const cancelled = await add({ subject: 'İptal', attachments: [{ filename: 'x.ics', content: INVITE.replace('METHOD:REQUEST', 'METHOD:CANCEL'), contentType: 'text/calendar' }] });
  const nouid = await add({ subject: 'UID yok', attachments: [{ filename: 'x.ics', content: INVITE.replace(/UID:.*\r\n/, ''), contentType: 'text/calendar' }] });
  const s = await serve(app);
  const det = (await s.get(`/api/threads/${app.db.prepare('SELECT thread_id t FROM messages WHERE id = ?').get(id).t}`)).json.messages[0].calendar;
  assert.equal(det.attendee_list.length, 3);

  for (const response of ['evet', 'constructor', 'toString', 1, ['accepted'], null]) assert.equal((await s.post('/api/calendar/respond', { message_id: id, response })).status, 400, String(response));
  assert.equal((await s.post('/api/calendar/respond', { message_id: 99999, response: 'accepted' })).status, 404);
  for (const m of [plain, cancelled, nouid]) assert.equal((await s.post('/api/calendar/respond', { message_id: m, response: 'accepted' })).json.error.code, 'no_invite');

  const r = await s.post('/api/calendar/respond', { message_id: id, response: 'tentative' });
  assert.equal(r.status, 200);
  assert.deepEqual({ ...r.json, outbox_id: 0, send_at: 0 }, { ok: true, response: 'tentative', outbox_id: 0, to: 'selin@okul.example.com', subject: 'Belki: Veli, toplantısı', send_at: 0 });
  const ob = (await s.get('/api/outbox')).json.outbox;
  assert.deepEqual(ob.map((o) => [o.subject, o.to[0].email, o.attachment_files[0].filename, o.attachment_files[0].mime]), [['Belki: Veli, toplantısı', 'selin@okul.example.com', 'invite.ics', 'text/calendar; method=REPLY']]);
  // Geri al: taslağa döner (eki ile).
  const undo = await s.req('DELETE', `/api/outbox/${r.json.outbox_id}`);
  assert.equal(undo.json.ok, true);
  assert.equal((await s.get('/api/drafts')).json.drafts[0].attachment_files[0].filename, 'invite.ics');

  app.settings.patch({ language: 'en' });
  const r2 = await s.post('/api/calendar/respond', { message_id: id, response: 'accepted' });
  assert.equal(r2.json.subject, 'Accepted: Veli, toplantısı');
  await processOutbox(app, Date.now() + 3600e3);
  const sent = backend.calls.filter((c) => c[0] === 'send');
  assert.equal(sent.length, 1);
  const raw = sent[0][1].toString();
  assert.match(raw, /Content-Type: text\/calendar; method=REPLY; name=invite\.ics/i, 'MIME method parametresi METHOD ile aynı (RFC 5545 §3.7.2)');
  assert.deepEqual(sent[0][2].to, ['selin@okul.example.com']);
  const ics = Buffer.from(raw.split(/filename="?invite\.ics"?\r\n(?:.*\r\n)*?\r\n/)[1].split('\r\n--')[0].replace(/\s+/g, ''), 'base64').toString();
  assert.match(ics, /METHOD:REPLY/);
  assert.match(ics, /UID:abc-123@takvim.example.com\r\nSEQUENCE:2\r\n/);
  assert.match(ics, /ORGANIZER:mailto:selin@okul.example.com\r\nATTENDEE;PARTSTAT=ACCEPTED;CN="Ben":mailto:ben@example.com\r\n/);
  assert.equal(app.db.prepare('SELECT answered FROM messages WHERE id = ?').get(id).answered, 1);
  await s.close();
});

test('sorguyla toplu eylem: listenin tamamı (box/tab/q), more, geri alma; hatalı istekler', async () => {
  const { app, add, msg, folders } = await makeApp();
  const b = [];
  for (let i = 0; i < 3; i++) b.push(await add({ from: `Bülten <b${i}@liste.example.com>`, subject: `Bülten ${i}`, headers: UNSUB }));
  const elif = await add({ from: 'Elif <elif@example.net>', subject: 'Önemli' });
  // Devam imleci: listeden düşürmeyen eylemde (okundu) de kalanlara ilerler, tekrar seçmez.
  const q = { box: 'inbox', tab: 'newsletter' };
  const p1 = threadIdsFor(app, q, 2);
  assert.equal(p1.ids.length, 2);
  assert.ok(p1.next_cursor);
  const p2 = threadIdsFor(app, q, 2, p1.next_cursor);
  assert.deepEqual([p2.ids.length, p2.next_cursor], [1, null]);
  assert.equal(new Set([...p1.ids, ...p2.ids]).size, 3);
  assert.equal(threadIdsFor(app, q, 3).next_cursor, null);
  assert.throws(() => threadIdsFor(app, q, 2, 5), /cursor/);
  const s = await serve(app);
  const r = await s.post('/api/actions', { action: 'read', query: { box: 'inbox', tab: 'newsletter' } });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.affected, r.json.more, r.json.next_cursor, typeof r.json.undo_token], [3, false, null, 'string']);
  assert.equal((await s.post('/api/actions', { action: 'read', query: { box: 'inbox', tab: 'newsletter' }, cursor: p1.next_cursor })).json.affected, 1, 'imleç uçtan da geçer');
  assert.deepEqual(b.map((id) => msg(id).seen), [1, 1, 1]);
  assert.equal(msg(elif).seen, 0);
  await s.post('/api/undo', { token: r.json.undo_token });
  assert.deepEqual(b.map((id) => msg(id).seen), [0, 0, 0]);
  const a = await s.post('/api/actions', { action: 'archive', query: { box: 'all', q: 'from:elif' } });
  assert.deepEqual([a.json.affected, msg(elif).role], [1, 'archive']);
  // Taşıma: query.folder_id kaynak, üstteki folder_id hedef.
  const mv = await s.post('/api/actions', { action: 'move', query: { box: 'inbox', tab: 'newsletter' }, folder_id: folders.spam });
  assert.equal(mv.json.affected, 3);
  assert.deepEqual(b.map((id) => msg(id).role), ['spam', 'spam', 'spam']);
  assert.deepEqual((await s.post('/api/actions', { action: 'read', query: { box: 'inbox', q: 'yokböylebirşey' } })).json, { ok: true, affected: 0, undo_token: null, more: false, next_cursor: null });
  assert.equal((await s.post('/api/actions', { action: 'read', query: { box: 'inbox' }, thread_ids: [1] })).status, 400);
  assert.equal((await s.post('/api/actions', { action: 'sil', query: { box: 'inbox' } })).status, 400);
  assert.equal((await s.post('/api/actions', { action: 'read', query: 'inbox' })).status, 400);
  assert.equal((await s.post('/api/actions', { action: 'read', query: { box: 'yok' } })).status, 400);
  await s.close();
});
