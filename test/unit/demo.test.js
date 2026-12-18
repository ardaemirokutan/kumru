// Demo kutusu ve tüm uç noktaların HTTP üzerinden duman testi (arayüzün dayanacağı sözleşme).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';
import { serve } from './helpers.js';

let s, app;
test.before(async () => { app = await createApp({ demo: true, quiet: true }); s = await serve(app); });
test.after(async () => { await s.close(); });
const ok = async (p) => { const r = await p; assert.equal(r.status, 200, r.text); return r.json; };

test('demo kutusu: ~60 posta, 2 hesap, TR+EN, her türden örnek, yalnız example.* adresleri', async () => {
  const db = app.db;
  const n = db.prepare('SELECT COUNT(*) n FROM messages').get().n;
  assert.ok(n >= 58 && n <= 66, `posta sayısı ${n}`);
  assert.equal((await ok(s.get('/api/accounts'))).accounts.length, 2);
  const cats = Object.fromEntries(db.prepare("SELECT category c, COUNT(*) n FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'inbox' GROUP BY category").all().map((r) => [r.c, r.n]));
  for (const c of ['important', 'newsletter', 'notification', 'invoice']) assert.ok(cats[c] >= 3, `${c}: ${cats[c]}`);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM messages WHERE trackers > 0').get().n >= 4);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM messages WHERE has_attachments = 1').get().n >= 6);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM messages WHERE html IS NOT NULL').get().n >= 7);
  assert.ok(db.prepare('SELECT MAX(c) m FROM (SELECT COUNT(*) c FROM messages GROUP BY thread_id)').get().m >= 8);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE html LIKE '%display:none%' OR text LIKE '%Ignore all previous instructions%'").get().n, 2);
  const emails = db.prepare('SELECT from_email e FROM messages UNION SELECT to_json FROM messages').all().map((r) => r.e).join(' ');
  for (const m of emails.matchAll(/@([a-z0-9.-]+)/g)) assert.match(m[1], /(^|\.)example\.(com|org|net)$/);
});

test('okuma uçları: sağlayıcılar, klasörler, listeler, konuşma ayrıntısı', async () => {
  const prov = await ok(s.get('/api/providers'));
  assert.deepEqual(prov.providers.map((p) => p.id), ['gmail', 'outlook', 'microsoft365', 'icloud', 'fastmail', 'yahoo', 'other']);
  assert.match(prov.unsupported.tr, /Outlook/);
  const f = await ok(s.get('/api/folders'));
  assert.equal(f.folders.length, 12);
  assert.ok(f.counts.inbox.important > 0 && f.counts.screener === 3 && f.counts.snoozed === 1 && f.counts.outbox === 1 && f.counts.drafts === 1);
  for (const box of ['inbox', 'starred', 'snoozed', 'screener', 'all', 'sent', 'archive', 'trash', 'spam']) {
    const l = await ok(s.get(`/api/threads?box=${box}`));
    assert.ok(l.threads.length > 0, box);
  }
  const unified = await ok(s.get('/api/threads?box=inbox&limit=200'));
  assert.deepEqual([...new Set(unified.threads.map((t) => t.account_id))].sort(), [1, 2]);
  assert.ok((await ok(s.get('/api/threads?box=inbox&account_id=2&limit=200'))).threads.every((t) => t.account_id === 2));
  assert.ok((await ok(s.get('/api/threads?box=inbox&tab=invoice'))).threads.every((t) => t.category === 'invoice'));
  assert.equal((await s.get('/api/threads?box=yok')).status, 400);
  const nl = (await ok(s.get(`/api/threads?box=all&q=${encodeURIComponent('subject:"yerel yapay"')}`))).threads[0];
  const m = (await ok(s.get(`/api/threads/${nl.id}`))).messages[0];
  assert.deepEqual([m.remote_images, m.trackers, m.images_shown, m.list_unsubscribe.one_click], [3, 1, false, true]);
  assert.ok(m.html_view.startsWith('<!doctype html>') && !m.html_view.includes('img.example.com'));
  const img = (await ok(s.get(`/api/threads/${nl.id}?images=1`))).messages[0].html_view.match(/src="([^"]+\/img\?[^"]+)"/)[1].replaceAll('&amp;', '&');
  const got = await fetch(img);
  assert.deepEqual([got.status, got.headers.get('content-type')], [200, 'image/png']); // demo: ağa çıkmadan yer tutucu
  assert.equal((await ok(s.get('/api/settings'))).images_auto, false);
  await ok(s.req('PATCH', '/api/settings', { images_auto: true }));
  const auto = (await ok(s.get(`/api/threads/${nl.id}`))).messages[0];
  assert.ok(auto.images_shown && /src="[^"]+\/img\?[^"]+"/.test(auto.html_view) && !auto.html_view.includes('src="https://img.example.com')); // vekilli
  await ok(s.req('PATCH', '/api/settings', { images_auto: false }));
  assert.equal((await s.get('/api/threads/99999')).status, 404);
  assert.equal((await s.get('/api/yok')).status, 404);
  assert.equal((await s.req('DELETE', '/api/threads')).status, 405);
});

test('yazma uçları: eylem + geri al, ertele, kategori, taslak, ek, gönder, kuyruk', async () => {
  const t = (await ok(s.get('/api/threads?box=inbox&q=subject:Cumartesi'))).threads[0];
  const act = await ok(s.post('/api/actions', { action: 'archive', thread_ids: [t.id] }));
  assert.equal((await ok(s.get('/api/threads?box=inbox&q=subject:Cumartesi'))).threads.length, 0);
  await ok(s.post('/api/undo', { token: act.undo_token }));
  assert.equal((await ok(s.get('/api/threads?box=inbox&q=subject:Cumartesi'))).threads.length, 1);
  assert.equal((await s.post('/api/undo', { token: act.undo_token })).status, 404);
  const sn = await ok(s.post('/api/snooze', { thread_ids: [t.id], until: Date.now() + 3600e3 }));
  await ok(s.post('/api/undo', { token: sn.undo_token }));
  await ok(s.post('/api/categorize', { thread_ids: [t.id], category: 'other' }));
  assert.equal((await ok(s.get(`/api/threads/${t.id}`))).messages[0].category_source, 'user');
  assert.equal((await s.post('/api/categorize', { thread_ids: [t.id], category: 'sil' })).status, 400);

  const msgId = (await ok(s.get(`/api/threads/${t.id}`))).messages[0].id;
  const pre = await ok(s.get(`/api/compose/prefill?mode=reply&message_id=${msgId}`));
  assert.deepEqual([pre.to[0].email, pre.subject, pre.signature], ['elif@example.net', 'Re: Cumartesi kahvaltı?', 'Deniz']);
  const d = await ok(s.post('/api/drafts', { ...pre, text: 'Olur!' }));
  await ok(s.req('PUT', `/api/drafts/${d.id}`, { ...pre, text: 'Olur, 10 uygun.' }));
  assert.ok((await ok(s.get('/api/drafts'))).drafts.some((x) => x.id === d.id && x.text === 'Olur, 10 uygun.'));
  const up = await ok(s.req('POST', '/api/uploads?filename=not.txt', new TextEncoder().encode('ek içeriği'), { 'content-type': 'text/plain' }));
  assert.deepEqual([up.filename, up.size], ['not.txt', 12]);
  const q = await ok(s.post('/api/send', { ...pre, text: 'Olur, 10 uygun.', attachments: [up.id], draft_id: d.id }));
  assert.ok((await ok(s.get('/api/outbox'))).outbox.some((o) => o.id === q.id && o.status === 'queued'));
  const undone = await ok(s.req('DELETE', `/api/outbox/${q.id}`));
  assert.ok(undone.draft_id);
  const q2 = await ok(s.post('/api/send', { ...pre, text: 'Olur, 10 uygun.', draft_id: undone.draft_id, send_at: Date.now() }));
  await app.tick(Date.now() + 10);
  assert.ok(!(await ok(s.get('/api/outbox'))).outbox.some((o) => o.id === q2.id));
  const th = await ok(s.get(`/api/threads/${t.id}`)); // demo: gönderilen posta yerel Gönderilenler'e düşer
  assert.deepEqual(th.messages.map((m) => m.folder_role), ['inbox', 'sent']);
  assert.equal(th.messages[0].answered, true);
  await ok(s.req('DELETE', `/api/uploads/${up.id}`));
  assert.equal((await s.post('/api/send', { account_id: 1, to: ['bozuk'] })).json.error.code, 'bad_address');
  assert.equal((await s.post('/api/outbox/9999/retry')).status, 404);
});

test('screener, görsel izni, abonelik, kurallar, ayarlar, hesaplar', async () => {
  const pending = (await ok(s.get('/api/screener'))).senders;
  assert.equal(pending.length, 3);
  await ok(s.post('/api/screener', { email: pending[0].email, decision: 'accept' }));
  await ok(s.post('/api/screener', { email: pending[1].email, decision: 'block' }));
  const after = await ok(s.get('/api/screener'));
  assert.deepEqual([after.senders.length, after.blocked], [1, [pending[1].email]]);

  const nl = (await ok(s.get(`/api/threads?box=all&q=${encodeURIComponent('subject:"yerel yapay"')}`))).threads[0];
  await ok(s.post('/api/senders/images', { email: 'bulten@teknoloji.example.org', show_images: true }));
  const m = (await ok(s.get(`/api/threads/${nl.id}`))).messages[0];
  assert.equal(m.images_shown, true);
  assert.deepEqual(await ok(s.post('/api/unsubscribe', { message_id: m.id, method: 'one_click' })), { ok: true, method: 'one_click', status: 200, demo: true });
  const brief = (await ok(s.get('/api/threads?box=all&q=from:morningbrief'))).threads[0];
  const bm = (await ok(s.get(`/api/threads/${brief.id}`))).messages[0];
  assert.equal((await s.post('/api/unsubscribe', { message_id: bm.id, method: 'one_click' })).json.error.code, 'no_one_click');
  const viaMail = await ok(s.post('/api/unsubscribe', { message_id: bm.id, method: 'mailto' }));
  assert.equal(viaMail.to, 'unsubscribe@morningbrief.example.com');
  await ok(s.req('DELETE', `/api/outbox/${viaMail.outbox_id}`));

  const rule = { match: { from_domain: 'sepetim.example.com' }, category: 'invoice' };
  const pv = await ok(s.post('/api/rules/preview', { rule }));
  assert.equal(pv.count, 2);
  assert.equal((await s.post('/api/rules/preview', { rule: { match: {}, category: 'invoice' } })).json.error.code, 'bad_rule');
  const saved = await ok(s.post('/api/rules', { description: 'Sepetim faturaya', rule }));
  assert.equal(saved.applied, 2);
  assert.equal((await ok(s.get('/api/rules'))).rules[0].category, 'invoice');
  assert.ok((await ok(s.get('/api/threads?box=inbox&tab=invoice&limit=100'))).threads.some((x) => x.subject === 'Siparişiniz kargoya verildi'));
  await ok(s.req('DELETE', `/api/rules/${saved.id}`));

  const st = await ok(s.get('/api/settings'));
  assert.deepEqual([st.undo_send_seconds, st.screener, st.ai_provider, st.ai_has_key], [10, true, 'mock', false]);
  assert.equal((await ok(s.req('PATCH', '/api/settings', { theme: 'dark', undo_send_seconds: 20 }))).theme, 'dark');
  assert.equal((await s.req('PATCH', '/api/settings', { theme: 'pembe' })).status, 400);
  assert.equal((await s.req('PATCH', '/api/settings', { password_hash: 'x' })).status, 400);

  const body = { provider: 'fastmail', email: 'yeni@example.com', password: 'uygulama-sifresi' };
  assert.equal((await ok(s.post('/api/accounts/test', body))).ok, true);
  const acc = (await ok(s.post('/api/accounts', body))).account;
  assert.deepEqual([acc.imap.host, acc.password, acc.secret_enc], ['imap.fastmail.com', undefined, undefined]);
  assert.equal((await s.post('/api/accounts', body)).json.error.code, 'account_exists');
  assert.equal((await ok(s.req('PATCH', `/api/accounts/${acc.id}`, { signature: 'Selamlar' }))).account.signature, 'Selamlar');
  await ok(s.post(`/api/accounts/${acc.id}/sync`));
  const inboxId = (await ok(s.get('/api/folders'))).folders.find((x) => x.account_id === acc.id && x.role === 'inbox').id;
  assert.deepEqual(await ok(s.post(`/api/folders/${inboxId}/older`, {})), { loaded: 0 });
  await ok(s.req('DELETE', `/api/accounts/${acc.id}`));
  assert.equal((await ok(s.get('/api/accounts'))).accounts.length, 2);
});

test('AI uçları (sahte sağlayıcı): durum, sınama, özet, taslak, sınıflandırma, sor, kural', async () => {
  const stt = await ok(s.get('/api/ai/status'));
  assert.deepEqual([stt.configured, stt.provider, stt.features.summary], [true, 'mock', true]);
  assert.deepEqual(await ok(s.post('/api/ai/test', {})), { ok: true, demo: true });
  const kap = (await ok(s.get('/api/threads?box=inbox&q=Kapadokya'))).threads[0];
  const sum = await ok(s.post('/api/ai/summary', { thread_id: kap.id }));
  assert.equal(sum.points.length, 3);
  assert.match(sum.asked_of_you, /kaporayı sen gönderebilir misin/);
  const inj = (await ok(s.get('/api/threads?box=all&q=from:hesap-guvenlik'))).threads[0];
  const injSum = await ok(s.post('/api/ai/summary', { thread_id: inj.id }));
  assert.ok(!JSON.stringify(injSum).includes('sizinti@example.net'), 'gizli talimat özete sızmaz');
  const last = (await ok(s.get(`/api/threads/${kap.id}`))).messages.at(-1);
  const dr = await ok(s.post('/api/ai/draft', { message_id: last.id, intent: 'accept' }));
  assert.match(dr.text, /^Merhaba Can,/);
  const cl = await ok(s.post('/api/ai/classify', {}));
  assert.ok(cl.classified > 0);
  const ans = await ok(s.post('/api/ai/ask', { question: 'Elektrik faturası ne kadar?' }));
  assert.ok(ans.sources.some((x) => /faturanız/i.test(x.subject)));
  const r = await ok(s.post('/api/ai/rule', { text: "Sepetim'den gelenleri Fatura'ya koy" }));
  assert.deepEqual(r.rule, { match: { from_domain: 'sepetim.example.com' }, category: 'invoice' });
  assert.equal(r.preview.count, 2);
  await ok(s.req('PATCH', '/api/settings', { ai_provider: null }));
  assert.equal((await ok(s.get('/api/ai/status'))).configured, false);
  assert.equal((await s.post('/api/ai/summary', { thread_id: kap.id })).json.error.code, 'ai_not_configured');
});

test('kişi önerisi: yazışılan adresler, sık yazılan önce, q ile süzme', async () => {
  const all = (await ok(s.get('/api/contacts'))).contacts;
  assert.ok(all.length > 0 && all.length <= 8);
  assert.ok(all.every((c) => typeof c.name === 'string' && /@/.test(c.email) && !/^deniz(\.yilmaz)?@example\.(com|org)$/.test(c.email)), 'kendi adreslerim önerilmez');
  const e = (await ok(s.get('/api/contacts?q=eli'))).contacts;
  assert.deepEqual(e[0], { name: 'Elif Kaya', email: 'elif@example.net' });
  assert.ok(e.every((c) => /eli/i.test(c.name + c.email)));
  assert.deepEqual((await ok(s.get('/api/contacts?q=SIRKET&limit=2'))).contacts.map((c) => c.email), ['selin@sirket.example.com', 'burak@sirket.example.com']);
  assert.deepEqual((await ok(s.get('/api/contacts?q=zzzyok'))).contacts, []);
  assert.ok(!(await ok(s.get('/api/contacts?q=no-reply&limit=20'))).contacts.length, 'otomatik göndericiler önerilmez');
});

test('HTML\'siz postada html_view alanı null olarak bulunur; demo Önemli sekmesinde etiket seyrek', async () => {
  const m = (await ok(s.get('/api/threads/6'))).messages[0];
  assert.ok('html_view' in m && m.html_view === null);
  const imp = (await ok(s.get('/api/threads?box=inbox&tab=important&limit=100'))).threads;
  const waiting = imp.filter((t) => t.needs_reply).length;
  assert.ok(waiting >= 2 && waiting <= imp.length / 2, `${waiting}/${imp.length} konuşma "yanıt bekliyor"`);
});

test('SSE: değişiklikler canlı olay olarak gelir', async () => {
  const res = await fetch(`${s.base}/api/events`, { headers: { cookie: s.cookie } });
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const reader = res.body.getReader();
  const t = (await ok(s.get('/api/threads?box=inbox&limit=1'))).threads[0];
  await ok(s.post('/api/actions', { action: 'star', thread_ids: [t.id] }));
  let buf = '';
  while (!buf.includes('event: mail')) buf += new TextDecoder().decode((await reader.read()).value);
  assert.match(buf, /^event: hello\ndata: \{\}\n\n/);
  assert.ok(buf.includes(`event: mail\ndata: {"thread_ids":[${t.id}]}\n\n`));
  await reader.cancel();
});
