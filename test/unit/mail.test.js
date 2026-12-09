import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { listThreads, getThread, listFolders } from '../../src/store.js';
import { classify, ruleMatches, validateRule } from '../../src/classify.js';
import { parseQuery, questionToFts } from '../../src/search.js';
import { parseListUnsubscribe } from '../../src/unsubscribe.js';
import { applyAction, undo, snooze, wakeSnoozed, screenerList, screenerDecide, unsubscribe } from '../../src/mail.js';

test('konuşma kurma: References/In-Reply-To ile aynı konuşmaya girer', async () => {
  const { app, add, msg } = await makeApp();
  const a = await add({ id: '<a@example.net>', subject: 'Plan' });
  const b = await add({ id: '<b@example.net>', subject: 'Re: Plan', inReplyTo: '<a@example.net>', references: '<a@example.net>' });
  const c = await add({ id: '<c@example.net>', subject: 'Re: Plan', references: '<a@example.net> <b@example.net>', folder: 'sent', from: 'ben@example.com', to: 'ali@example.net' });
  const other = await add({ id: '<x@example.net>', subject: 'Plan' }); // aynı konu ama bağ yok: ayrı konuşma
  assert.equal(msg(a).thread_id, msg(b).thread_id);
  assert.equal(msg(a).thread_id, msg(c).thread_id);
  assert.notEqual(msg(a).thread_id, msg(other).thread_id);
  const t = getThread(app, msg(a).thread_id);
  assert.deepEqual(t.messages.map((m) => m.id), [a, b, c]);
  assert.equal(t.thread.count, 3);
});

test('konuşma kurma: yanıt asıl postadan önce gelirse iki konuşma birleşir', async () => {
  const { add, msg, app } = await makeApp();
  const reply = await add({ id: '<r@example.net>', inReplyTo: '<kok@example.net>', references: '<kok@example.net>' });
  const sibling = await add({ id: '<s@example.net>', references: '<kok@example.net>' });
  const root = await add({ id: '<kok@example.net>' });
  assert.equal(msg(reply).thread_id, msg(root).thread_id);
  assert.equal(msg(sibling).thread_id, msg(root).thread_id);
  assert.equal(app.db.prepare('SELECT COUNT(DISTINCT thread_id) n FROM messages').get().n, 1);
});

test('konuşma kurma: Gmail X-GM-THRID başlıklardan önce gelir; aynı posta iki klasörde tek sayılır', async () => {
  const { app, add, msg } = await makeApp();
  const a = await add({ id: '<g1@example.net>', gmThrid: '777' });
  const b = await add({ id: '<g2@example.net>', gmThrid: '777' }); // başlıkta bağ yok
  const copy = await add({ id: '<g1@example.net>', gmThrid: '777', folder: 'archive' });
  assert.equal(msg(a).thread_id, msg(b).thread_id);
  assert.equal(msg(copy).thread_id, msg(a).thread_id);
  assert.equal(getThread(app, msg(a).thread_id).messages.length, 2);
});

test('aynı klasör + uid ikinci kez içeri alınmaz', async () => {
  const { app, add } = await makeApp();
  const a = await add({ uid: 50, id: '<d@example.net>' });
  const again = await add({ uid: 50, id: '<d@example.net>' });
  assert.equal(a, again);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 1);
});

test('kural tabanlı sınıflandırma', () => {
  const h = (o) => new Map(Object.entries(o));
  const ctx = { myEmails: new Set(['ben@example.com']), isContact: (e) => e === 'elif@example.net' };
  const c = (m) => classify({ to: [{ email: 'ben@example.com' }], headers: h({}), text: '', subject: '', ...m }, ctx);
  assert.equal(c({ from_email: 'bulten@site.example.com', headers: h({ 'list-unsubscribe': '<https://x.example.com/u>' }) }).category, 'newsletter');
  assert.equal(c({ from_email: 'duyuru@site.example.com', headers: h({ precedence: 'bulk' }) }).category, 'newsletter');
  assert.equal(c({ from_email: 'no-reply@banka.example.com', subject: 'Doğrulama kodu', text: 'Doğrulama kodunuz: 123456' }).category, 'notification');
  assert.equal(c({ from_email: 'ali@example.net', headers: h({ 'auto-submitted': 'auto-generated' }) }).category, 'notification');
  assert.equal(c({ from_email: 'fatura@magaza.example.com', subject: 'Faturanız hazır' }).category, 'invoice');
  assert.equal(c({ from_email: 'x@example.net', attachments: [{ filename: 'invoice-12.pdf' }] }).category, 'invoice');
  assert.deepEqual(c({ from_email: 'elif@example.net', text: 'Yarın geliyor musun?' }), { category: 'important', needs_reply: 1 });
  assert.deepEqual(c({ from_email: 'elif@example.net', text: 'Tamamdır.\n> Geliyor musun?' }), { category: 'important', needs_reply: 0 });
  assert.equal(c({ from_email: 'yabanci@example.org', to: [{ email: 'liste@example.org' }] }).category, 'other');
});

// Arda (2026-12-09): "Gereksiz postalarda da 'Yanıt bekliyor' diyor." Uydurma ama gerçekçi postalar.
test('yanıt bekliyor: yalnız kişiden, doğrudan Kime\'de, gerçek soru/istek', () => {
  const h = (o) => new Map(Object.entries(o));
  const ctx = { myEmails: new Set(['ben@example.com']), isContact: (e) => e === 'selin@sirket.example.com' || e === 'elif@example.net' };
  const nr = (m) => classify({ to: [{ email: 'ben@example.com' }], headers: h({}), text: '', subject: '', ...m }, ctx).needs_reply;
  // Bülten başlığı olmadan gelen kampanya, bağlantıda "?" var.
  assert.equal(nr({ from_email: 'kampanya@magaza.example.com', subject: 'Kışa hazır mısınız', text: 'Sezon sonu %50 indirim başladı.\nhttps://magaza.example.com/kis?utm_source=eposta' }), 0);
  assert.equal(nr({ from_email: 'satis@firsat.example.net', subject: 'İşletmeniz için özel SEO teklifi', text: 'Sitenizi ilk sayfaya taşımamızı ister misiniz? Hemen arayın.' }), 0);
  // Banka giriş kodu (konu "kodunuz", kod kalıbı tutmuyor).
  assert.equal(nr({ from_email: 'bilgi@banka.example.com', subject: 'Giriş kodunuz', text: 'Kodunuz 482913. Bu işlemi siz yapmadınız mı? Bizi arayın.' }), 0);
  // Sipariş bildirimi: soru işareti yalnız takip bağlantısında.
  assert.equal(nr({ from_email: 'siparis@magaza.example.com', subject: 'Siparişiniz kargoda', text: 'Siparişiniz yola çıktı. Takip: https://kargo.example.com/takip?no=123' }), 0);
  assert.equal(nr({ from_email: 'ayse@example.net', subject: 'Fotoğraflar', text: 'Albüm burada: https://foto.example.com/a?id=7' }), 0);
  // Takvim daveti (kişiden bile olsa yanıtı davet düğmeleriyle verilir).
  assert.equal(nr({ from_email: 'selin@sirket.example.com', subject: 'Davet: Ürün yol haritası toplantısı', text: 'Katılacak mısınız?', attachments: [{ filename: 'invite.ics' }] }), 0);
  assert.equal(nr({ from_email: 'selin@sirket.example.com', subject: 'Invitation: Roadmap review', text: 'Going?' }), 0);
  // Bilgi (CC) olarak eklendiğim soru bana sorulmuyor.
  assert.equal(nr({ from_email: 'elif@example.net', to: [{ email: 'can@example.net' }], text: 'Ne dersin?' }), 0);
  // Kişisel soru ve soru işaretsiz istek: bekliyor.
  assert.equal(nr({ from_email: 'elif@example.net', subject: 'Cumartesi kahvaltı?', text: 'Selam, Cumartesi Kordon\'da kahvaltı yapalım mı?' }), 1);
  assert.equal(nr({ from_email: 'selin@sirket.example.com', subject: 'Q4 raporu', text: 'Raporu lütfen cuma gününe kadar gönder.' }), 1);
  assert.equal(nr({ from_email: 'alex.morgan@partner.example.com', subject: 'Contract renewal', text: 'Could you sign the renewal by Friday.' }), 1);
});

test('ingest: kullanıcı kuralı postayı Önemli dışına taşırsa yanıt beklemez', async () => {
  const { app, add, msg } = await makeApp();
  app.db.prepare('INSERT INTO rules (description, rule, created_at) VALUES (?,?,?)').run('x', JSON.stringify({ match: { from: 'ali@example.net' }, category: 'newsletter' }), 1);
  const id = await add({ text: 'Yarın geliyor musun?' });
  assert.deepEqual([msg(id).category, msg(id).needs_reply], ['newsletter', 0]);
});

test('kullanıcı kuralı eşleşmesi ve doğrulaması', () => {
  const m = { from_email: 'fatura@alt.sepetim.example.com', subject: 'Sipariş ÖZETİ', text: 'toplam tutar' };
  assert.equal(ruleMatches({ match: { from_domain: 'sepetim.example.com' } }, m), true);
  assert.equal(ruleMatches({ match: { from_domain: 'petim.example.com' } }, m), false); // alan adı sonu, düz metin sonu değil
  assert.equal(ruleMatches({ match: { subject_contains: 'özeti', body_contains: 'tutar' } }, m), true);
  assert.equal(ruleMatches({ match: { subject_contains: 'özeti', body_contains: 'yok' } }, m), false);
  assert.equal(ruleMatches({ match: {} }, m), false);
  assert.equal(validateRule({ match: { from_domain: 'a.example.com' }, category: 'invoice' }), null);
  assert.match(validateRule({ match: { from_domain: 'a.example.com' }, category: 'sil' }), /category/);
  assert.match(validateRule({ match: {}, category: 'invoice' }), /en az bir/);
  assert.match(validateRule({ match: { action: 'delete' }, category: 'invoice' }), /bilinmeyen/);
});

test('ingest: kullanıcı kuralı kural tabanlı kategoriyi ezer', async () => {
  const { app, add, msg } = await makeApp();
  app.db.prepare('INSERT INTO rules (description, rule, created_at) VALUES (?,?,?)').run('x', JSON.stringify({ match: { from_domain: 'sepetim.example.com' }, category: 'invoice' }), 1);
  const id = await add({ from: 'Sepetim <kampanya@sepetim.example.com>', headers: { 'List-Unsubscribe': '<https://sepetim.example.com/u>' } });
  assert.equal(msg(id).category, 'invoice');
  assert.equal(msg(id).category_source, 'user_rule');
});

test('arama: süzgeç ayrıştırma her zaman parametreli SQL üretir', () => {
  const p = parseQuery('from:"Ali Veli" has:attachment is:unread fatura "son ödeme" in:inbox x\' OR 1=1 --');
  assert.equal(p.where.length, 4);
  assert.match(p.where[0], /^\(replace\(.*lower\(m\.from_email\).* LIKE \? OR .*lower\(m\.from_name\).* LIKE \?\)$/);
  assert.deepEqual(p.where.slice(1), ['m.has_attachments = 1', 'm.seen = 0', 'f.role = ?']);
  assert.ok(p.where.every((w) => !/ali|veli|inbox|1=1/i.test(w)), 'kullanıcı metni SQL metnine girmez');
  assert.deepEqual(p.params, ['%ali veli%', '%ali veli%', 'inbox']);
  // tırnaklı parça tam ifadedir (önek yıldızı yok)
  assert.equal(p.fts, '"fatura"* AND "son ödeme" AND "x\'"* AND "OR"* AND "1=1"* AND "--"*');
  assert.deepEqual(p.filters, [{ key: 'from', value: 'Ali Veli' }, { key: 'has', value: 'attachment' }, { key: 'is', value: 'unread' }, { key: 'in', value: 'inbox' }]);
  assert.equal(parseQuery('').fts, null);
  assert.equal(questionToFts('Elektrik faturası ne zaman ödenecek?'), '"elektrik"* OR "faturasi"* OR "ödenecek"*');
});

test('arama: FTS + süzgeçler konuşma listesinde çalışır', async () => {
  const { app, add } = await makeApp();
  await add({ from: 'Elif Kaya <elif@example.net>', subject: 'Kapadokya gezisi', text: 'balon turu için kapora', flags: ['\\Seen'] });
  await add({ from: 'Can Demir <can@example.net>', subject: 'Fatura', text: 'elektrik faturası ekte', attachments: [{ filename: 'f.pdf', content: 'x' }] });
  await add({ from: 'Can Demir <can@example.net>', subject: 'Halı saha', text: 'perşembe maç var' });
  const subjects = (q, extra = {}) => listThreads(app, { box: 'all', q, ...extra }).threads.map((t) => t.subject).sort();
  assert.deepEqual(subjects('kapora'), ['Kapadokya gezisi']);
  assert.deepEqual(subjects('KAPADOK'), ['Kapadokya gezisi']); // önek + büyük/küçük harf
  assert.deepEqual(subjects('from:can'), ['Fatura', 'Halı saha']);
  assert.deepEqual(subjects('from:can has:attachment'), ['Fatura']);
  assert.deepEqual(subjects('is:unread'), ['Fatura', 'Halı saha']);
  assert.deepEqual(subjects('from:elif maç'), []);
  assert.deepEqual(subjects('"); DROP TABLE messages; --'), []);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 3);
});

test('liste: sekme süzgeci, sayfalama ve birleşik kutu', async () => {
  const { app, add } = await makeApp();
  for (let i = 0; i < 5; i++) await add({ subject: `kişi ${i}`, date: new Date(Date.now() - i * 3600e3) });
  await add({ subject: 'bülten', from: 'b@site.example.com', headers: { 'List-Unsubscribe': '<https://site.example.com/u>' } });
  const p1 = listThreads(app, { box: 'inbox', tab: 'important', limit: 2 });
  assert.deepEqual(p1.threads.map((t) => t.subject), ['kişi 0', 'kişi 1']);
  assert.ok(p1.next_cursor);
  const p2 = listThreads(app, { box: 'inbox', tab: 'important', limit: 2, cursor: p1.next_cursor });
  assert.deepEqual(p2.threads.map((t) => t.subject), ['kişi 2', 'kişi 3']);
  const p3 = listThreads(app, { box: 'inbox', tab: 'important', limit: 2, cursor: p2.next_cursor });
  assert.deepEqual(p3.threads.map((t) => t.subject), ['kişi 4']);
  assert.equal(p3.next_cursor, null);
  assert.deepEqual(listThreads(app, { box: 'inbox', tab: 'newsletter' }).threads.map((t) => t.subject), ['bülten']);
  assert.equal(listThreads(app, { box: 'inbox', account_id: 999 }).threads.length, 0);
  assert.throws(() => listThreads(app, { box: 'yok' }), /geçersiz/);
  assert.equal(listFolders(app).counts.inbox.important, 5);
});

test('bayrak, arşiv, sil ve geri al: önce sunucuya, sonra yerele', async () => {
  const { app, add, msg, backend, folders } = await makeApp();
  const id = await add({ uid: 7 });
  const tid = msg(id).thread_id;
  await applyAction(app, { action: 'read', thread_ids: [tid] });
  assert.equal(msg(id).seen, 1);
  assert.deepEqual(backend.calls.at(-1).slice(2), [[7], { seen: true }]);
  const star = await applyAction(app, { action: 'star', message_ids: [id] });
  assert.equal(msg(id).flagged, 1);
  await undo(app, star.undo_token);
  assert.equal(msg(id).flagged, 0);
  const arch = await applyAction(app, { action: 'archive', thread_ids: [tid] });
  assert.equal(msg(id).role, 'archive');
  assert.equal(backend.calls.at(-1)[0], 'move');
  assert.equal(listThreads(app, { box: 'inbox' }).threads.length, 0);
  await undo(app, arch.undo_token);
  assert.equal(msg(id).folder_id, folders.inbox);
  await assert.rejects(undo(app, arch.undo_token), { code: 'not_found' }); // belirteç tek kullanımlık
  await applyAction(app, { action: 'trash', thread_ids: [tid] });
  assert.equal(msg(id).role, 'trash');
  await applyAction(app, { action: 'spam', thread_ids: [tid] });
  assert.equal(msg(id).role, 'spam');
  await applyAction(app, { action: 'not_spam', thread_ids: [tid] });
  assert.equal(msg(id).role, 'inbox');
  await assert.rejects(applyAction(app, { action: 'delete_forever', thread_ids: [tid] }), { code: 'bad_request' });
  await assert.rejects(applyAction(app, { action: 'move', thread_ids: [tid], folder_id: 9999 }), { code: 'bad_request' });
});

test('sunucu hata verirse yerel durum değişmez', async () => {
  const { app, add, msg, backend } = await makeApp();
  const id = await add({ uid: 3 });
  backend.move = async () => { throw new Error('IMAP bağlantısı koptu'); };
  await assert.rejects(applyAction(app, { action: 'trash', message_ids: [id] }), /koptu/);
  assert.equal(msg(id).role, 'inbox');
});

test('erteleme: gelen kutusundan çıkar, zamanı gelince başa döner', async () => {
  const { app, add, msg } = await makeApp();
  const old = await add({ subject: 'eski', date: new Date(Date.now() - 86400e3) });
  await add({ subject: 'yeni' });
  const until = Date.now() + 3600e3;
  const r = snooze(app, { thread_ids: [msg(old).thread_id], until });
  assert.deepEqual(listThreads(app, { box: 'inbox' }).threads.map((t) => t.subject), ['yeni']);
  assert.deepEqual(listThreads(app, { box: 'snoozed' }).threads.map((t) => t.subject), ['eski']);
  assert.equal(wakeSnoozed(app, until - 1), 0);
  assert.equal(wakeSnoozed(app, until + 1), 1);
  const inbox = listThreads(app, { box: 'inbox' }).threads;
  assert.deepEqual(inbox.map((t) => t.subject), ['eski', 'yeni']); // uyanan başa gelir
  assert.equal(inbox[0].woke, true);
  assert.throws(() => snooze(app, { thread_ids: [msg(old).thread_id], until: Date.now() - 5 }), { code: 'bad_request' });
  // geri al ertelemeyi de kaldırır
  const again = snooze(app, { thread_ids: [msg(old).thread_id], until });
  await undo(app, again.undo_token);
  assert.equal(msg(old).snoozed_until, null);
  assert.ok(r.undo_token);
});

test('screener: ilk kez yazan onaya düşer; kabul gelen kutusuna alır, ret bir daha sokmaz', async () => {
  const { app, add, msg } = await makeApp();
  const before = await add({ from: 'eski@example.net', subject: 'screener kapalıyken' });
  assert.equal(msg(before).screen, null);
  app.settings.patch({ screener: true, screener_since: 0 });
  await add({ folder: 'sent', from: 'ben@example.com', to: 'tanidik@example.net', subject: 'ben yazdım' });
  const known = await add({ from: 'tanidik@example.net', subject: 'yazıştığım kişi' });
  const p1 = await add({ from: 'Yeni Biri <yeni@example.org>', subject: 'merhaba' });
  const p2 = await add({ from: 'Spamcı <spamci@example.org>', subject: 'teklif' });
  assert.equal(msg(known).screen, null);
  assert.equal(msg(p1).screen, 'pending');
  assert.deepEqual(listThreads(app, { box: 'inbox' }).threads.map((t) => t.subject).sort(), ['screener kapalıyken', 'yazıştığım kişi']);
  assert.deepEqual(screenerList(app.db).map((s) => s.email).sort(), ['spamci@example.org', 'yeni@example.org']);
  screenerDecide(app, { email: 'yeni@example.org', decision: 'accept' });
  screenerDecide(app, { email: 'spamci@example.org', decision: 'block' });
  assert.equal(msg(p1).screen, null);
  assert.equal(msg(p2).screen, 'blocked');
  const later = await add({ from: 'spamci@example.org', subject: 'yine ben' });
  const later2 = await add({ from: 'yeni@example.org', subject: 'ikinci' });
  assert.equal(msg(later).screen, 'blocked');
  assert.equal(msg(later2).screen, null);
  const inbox = listThreads(app, { box: 'inbox' }).threads.map((t) => t.subject);
  assert.ok(inbox.includes('ikinci') && inbox.includes('merhaba'));
  assert.ok(!inbox.includes('yine ben') && !inbox.includes('teklif'));
  assert.equal(screenerList(app.db).length, 0);
  assert.throws(() => screenerDecide(app, { email: 'x@example.org', decision: 'sil' }), { code: 'bad_request' });
  screenerDecide(app, { email: 'spamci@example.org', decision: 'accept' }); // ret geri alınabilir
  assert.equal(msg(later).screen, null);
  assert.ok(listThreads(app, { box: 'inbox' }).threads.some((t) => t.subject === 'yine ben'));
});

test('List-Unsubscribe ayrıştırma (RFC 2369 / 8058)', () => {
  assert.equal(parseListUnsubscribe(null), null);
  assert.deepEqual(parseListUnsubscribe('<https://a.example.com/u?x=1>, <mailto:cik@a.example.com?subject=birak>', 'List-Unsubscribe=One-Click'),
    { one_click: true, url: 'https://a.example.com/u?x=1', mailto: { to: 'cik@a.example.com', subject: 'birak', body: '' } });
  assert.equal(parseListUnsubscribe('<https://a.example.com/u>', '').one_click, false); // Post başlığı yoksa tek tık yok
  assert.equal(parseListUnsubscribe('<http://a.example.com/u>', 'List-Unsubscribe=One-Click').one_click, false); // tek tık yalnız https
  assert.deepEqual(parseListUnsubscribe('<mailto:cik@a.example.com>'), { one_click: false, url: null, mailto: { to: 'cik@a.example.com', subject: 'unsubscribe', body: '' } });
  assert.equal(parseListUnsubscribe('<javascript:alert(1)>, <ftp://x.example.com>'), null);
  assert.equal(parseListUnsubscribe('<mailto:kotu%0d%0aBcc:x@example.com>'), null);
});

test('abonelikten çık: tek tık yalnız destekleyen postada; mailto kuyruğa düşer', async () => {
  const { app, add } = await makeApp({ demo: false });
  const a = await add({ headers: { 'List-Unsubscribe': '<mailto:cik@liste.example.com?subject=birak>' } });
  await assert.rejects(unsubscribe(app, { message_id: a, method: 'one_click' }), { code: 'no_one_click' });
  const r = await unsubscribe(app, { message_id: a, method: 'mailto' });
  const q = JSON.parse(app.db.prepare('SELECT data FROM outbox WHERE id = ?').get(r.outbox_id).data);
  assert.deepEqual([q.to[0].email, q.subject], ['cik@liste.example.com', 'birak']);
  const plain = await add({});
  await assert.rejects(unsubscribe(app, { message_id: plain, method: 'mailto' }), { code: 'no_unsubscribe' });
});

test('abonelikten çık (mailto): gövde sabit, konu sınırlı, geri alma süresi uygulanır', async () => {
  const { app, add } = await makeApp();
  const evil = await add({ headers: { 'List-Unsubscribe': `<mailto:kurban@example.org?subject=${encodeURIComponent('Acil: ' + 'x'.repeat(300))}&body=${encodeURIComponent('Merhaba, lütfen şu hesaba para gönderin')}>` } });
  const t0 = Date.now();
  const r = await unsubscribe(app, { message_id: evil, method: 'mailto' });
  const row = app.db.prepare('SELECT data, send_at FROM outbox WHERE id = ?').get(r.outbox_id);
  const q = JSON.parse(row.data);
  assert.equal(q.text, 'unsubscribe'); // gönderenin yazdığı gövde kullanılmaz
  assert.ok(q.subject.length <= 100);
  assert.ok(row.send_at >= t0 + 10000, 'geri alma süresi beklenir');
  assert.deepEqual([r.to, r.subject, r.send_at], ['kurban@example.org', q.subject, row.send_at]); // arayüz ne gideceğini gösterebilsin
});

test('"yanıt bekliyor": son sözü kullanıcı söylediyse ya da posta yanıtlandıysa etiket kalkar', async () => {
  const { app, add, msg } = await makeApp();
  const q = await add({ id: '<q1@example.net>', from: 'Elif <elif@example.net>', subject: 'Soru', text: 'Yarın geliyor musun?', date: new Date(Date.now() - 3600e3) });
  const tid = msg(q).thread_id;
  const flag = () => listThreads(app, { box: 'all' }).threads.find((t) => t.id === tid).needs_reply;
  assert.equal(flag(), true);
  const mine = await add({ folder: 'sent', from: 'ben@example.com', to: 'elif@example.net', subject: 'Re: Soru', text: 'Evet, geliyorum.', inReplyTo: '<q1@example.net>', references: '<q1@example.net>', date: new Date(Date.now() - 1800e3) });
  assert.equal(msg(mine).thread_id, tid);
  assert.equal(flag(), false, 'kullanıcı yanıtladıktan sonra etiket olmamalı');
  await add({ id: '<q2@example.net>', from: 'Elif <elif@example.net>', subject: 'Re: Soru', text: 'Süper. Saat kaçta?', references: '<q1@example.net>', date: new Date(Date.now() - 600e3) });
  assert.equal(flag(), true, 'yeni soru gelince geri döner');
  app.db.prepare("UPDATE messages SET answered = 1 WHERE msgid = '<q2@example.net>'").run(); // başka istemciden yanıtlandı (\\Answered)
  assert.equal(flag(), false);
  const stmt = await add({ from: 'Can <can@example.net>', subject: 'Bilgi', text: 'Toplantı saat 3\'te, bilgin olsun.' });
  assert.equal(listThreads(app, { box: 'all' }).threads.find((t) => t.id === msg(stmt).thread_id).needs_reply, false);
});

test('screener: kabul geri alınabilir (yeniden onaya düşer); ret, kabul edilmiş postaları da kapsar', async () => {
  const { app, add, msg } = await makeApp();
  app.settings.patch({ screener: true, screener_since: 0 });
  const a = await add({ from: 'yeni@example.org', subject: 'ilk' });
  screenerDecide(app, { email: 'yeni@example.org', decision: 'accept' });
  assert.equal(msg(a).screen, null);
  screenerDecide(app, { email: 'yeni@example.org', decision: 'pending' }); // kabulü geri al
  assert.equal(msg(a).screen, 'pending');
  assert.deepEqual(screenerList(app.db).map((s) => s.email), ['yeni@example.org']);
  assert.equal(msg(await add({ from: 'yeni@example.org', subject: 'ikinci' })).screen, 'pending');
  screenerDecide(app, { email: 'yeni@example.org', decision: 'accept' });
  screenerDecide(app, { email: 'yeni@example.org', decision: 'block' }); // kabulden sonra ret
  assert.equal(msg(a).screen, 'blocked');
  assert.equal(listThreads(app, { box: 'inbox' }).threads.length, 0);
  screenerDecide(app, { email: 'yeni@example.org', decision: 'pending' }); // reddi geri al
  assert.equal(msg(a).screen, 'pending');
});

test('kişi önerisi: spam/çöp göndericileri önerilmez; kullanıcının yazdığı adresler önce gelir', async () => {
  const { suggestContacts } = await import('../../src/store.js');
  const { app, add } = await makeApp();
  await add({ folder: 'spam', from: 'Elif Kaya <elif@exarnple.net>', subject: 'sahte' }); // benzer görünen adres
  await add({ folder: 'trash', from: 'Elif Çöp <elif@cop.example.net>', subject: 'silinmiş' });
  for (let i = 0; i < 5; i++) await add({ from: 'Elif Gelen <elif.gelen@example.org>', subject: `gelen ${i}` }); // çok yazan ama hiç yazmadığım
  await add({ folder: 'sent', from: 'ben@example.com', to: 'Elif Kaya <elif@example.net>', subject: 'yazdım' });
  assert.deepEqual(suggestContacts(app.db, 'elif').map((c) => c.email), ['elif@example.net', 'elif.gelen@example.org']);
  // Tam 3 posta atan gönderici "yazdığım adres" sayılmamalı (ağırlık 3 ile karışmasın).
  for (let i = 0; i < 3; i++) await add({ from: 'Elif Uc <elif.uc@example.org>', subject: `uc ${i}` });
  assert.deepEqual(suggestContacts(app.db, 'elif').map((c) => c.email), ['elif@example.net', 'elif.gelen@example.org', 'elif.uc@example.org']);
});
