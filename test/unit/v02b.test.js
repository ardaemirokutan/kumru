// Arayüz turundan gelen sunucu eksikleri: hesap şifresi güncelleme, engel kaldırmada önceki durum, demo tetikleri.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, serve } from './helpers.js';
import { createApp } from '../../src/app.js';
import { decrypt } from '../../src/secret.js';
import { MIGRATIONS } from '../../src/db.js';

test('hesap: şifre ve sunucu ayarı güncellenir; önce sınanır, başarısızsa eski bilgi kalır; şifre geri okunmaz', async () => {
  const seen = [];
  let ok = true;
  const testConnection = async (c) => { seen.push(c); return ok ? { ok: true, imap: { ok: true }, smtp: { ok: true }, is_gmail: false } : { ok: false, imap: { ok: false, code: 'auth_failed', message: 'Sunucu şifreyi kabul etmedi.' }, smtp: { ok: true }, is_gmail: false }; };
  const { app, accountId } = await makeApp({ testConnection });
  const s = await serve(app);
  const secret = () => decrypt(app.key, app.db.prepare('SELECT secret_enc e FROM accounts WHERE id = ?').get(accountId).e);
  ok = false;
  const bad = await s.req('PATCH', `/api/accounts/${accountId}`, { password: 'yanlis-sifre' });
  assert.deepEqual([bad.status, bad.json.error.code, bad.json.error.imap.code], [422, 'connection_failed', 'auth_failed']);
  assert.equal(secret(), 'gizli-sifre', 'başarısız sınamada eski şifre korunur');
  ok = true;
  const good = await s.req('PATCH', `/api/accounts/${accountId}`, { password: 'yeni-sifre', name: 'Yeni Ad' });
  assert.equal(good.status, 200, good.text);
  assert.equal(secret(), 'yeni-sifre');
  assert.equal(good.json.account.name, 'Yeni Ad');
  assert.ok(!good.text.includes('yeni-sifre') && !('password' in good.json.account), 'şifre yanıtta yok');
  assert.ok(!(await s.get('/api/accounts')).text.includes('yeni-sifre'));
  assert.deepEqual([seen[1].password, seen[1].username, seen[1].imap_host], ['yeni-sifre', 'ben@example.com', 'imap.example.com'], 'sınama yeni şifre + var olan ayarlarla');
  // Sunucu ayarı (yalnız "other" sağlayıcıda) ve kullanıcı adı
  // Kayıtlı şifre yalnız kaydedildiği sunucu + kullanıcı adına gider: bunlardan biri değişiyorsa şifre aynı istekte zorunludur.
  const before = seen.length;
  for (const b of [{ imap: { host: 'kotu.example.net', port: 993, security: 'tls' } }, { smtp: { host: 'kotu.example.net', port: 465, security: 'tls' } },
    { imap: { host: 'imap.example.com', port: 143, security: 'tls' } }, { imap: { host: 'imap.example.com', port: 993, security: 'starttls' } }, { username: 'baskasi' }]) {
    const r = await s.req('PATCH', `/api/accounts/${accountId}`, b);
    assert.deepEqual([r.status, r.json.error.code], [400, 'password_required'], JSON.stringify(b));
  }
  assert.equal(seen.length, before, 'şifresiz sunucu değişikliğinde hiçbir bağlantı denenmez');
  assert.equal(app.db.prepare('SELECT imap_host h FROM accounts WHERE id = ?').get(accountId).h, 'imap.example.com');
  // Değeri değiştirmeyen (aynı) ayar şifre istemez
  assert.equal((await s.req('PATCH', `/api/accounts/${accountId}`, { username: 'ben@example.com', imap: { host: 'imap.example.com', port: 993, security: 'tls' } })).status, 200);
  assert.equal(seen.length, before, 'değişiklik yoksa sınama da yok');
  const moved = await s.req('PATCH', `/api/accounts/${accountId}`, { username: 'ben', imap: { host: 'posta.example.com', port: 143, security: 'starttls' }, password: 'yeni-sifre' });
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual([moved.json.account.username, moved.json.account.imap, moved.json.account.smtp.host], ['ben', { host: 'posta.example.com', port: 143, security: 'starttls' }, 'smtp.example.com']);
  assert.deepEqual([seen.at(-1).password, seen.at(-1).imap_host], ['yeni-sifre', 'posta.example.com']);
  for (const b of [{ password: '' }, { password: 5 }, { imap: { host: 'x', port: 1, security: 'none' } }, { email: 'baska@example.com' }, { imap: 'x' }]) {
    assert.equal((await s.req('PATCH', `/api/accounts/${accountId}`, b)).status, 400, JSON.stringify(b));
  }
  const n = seen.length;
  assert.equal((await s.req('PATCH', `/api/accounts/${accountId}`, { signature: 'imza' })).status, 200);
  assert.equal(seen.length, n, 'yalnız ad/imza değişince bağlantı sınanmaz');
  await s.close();
});

test('engeli kaldırmak göndericiyi engellemeden önceki durumuna döndürür', async () => {
  const { app, add, msg } = await makeApp();
  app.settings.patch({ screener: true, screener_since: 0 });
  const known = await add({ from: 'Tanıdık <tanidik@example.net>', subject: 'Selam' });
  const stranger = await add({ from: 'Yabancı <yabanci@example.org>', subject: 'Teklif' });
  const s = await serve(app);
  await s.post('/api/screener', { email: 'tanidik@example.net', decision: 'accept' });
  const contact = (e) => app.db.prepare('SELECT screen FROM contacts WHERE email = ?').get(e)?.screen ?? null;
  for (const e of ['tanidik@example.net', 'yabanci@example.org']) await s.post('/api/senders/block', { email: e, blocked: true });
  await s.post('/api/senders/block', { email: 'tanidik@example.net', blocked: true }); // iki kez engellemek önceki durumu ezmez
  assert.deepEqual([msg(known).screen, msg(stranger).screen], ['blocked', 'blocked']);
  for (const e of ['tanidik@example.net', 'yabanci@example.org']) assert.equal((await s.post('/api/senders/block', { email: e, blocked: false })).status, 200);
  assert.deepEqual([contact('tanidik@example.net'), msg(known).screen], ['accepted', null], 'kabul edilmiş gönderici kabul edilmiş kalır');
  assert.deepEqual([contact('yabanci@example.org'), msg(stranger).screen], [null, 'pending'], 'tanınmayan gönderici onay bekleyene döner');
  assert.equal(app.db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  await s.close();
});

test('demo: uzak (remote) ek sahte gecikmeyle indirilir; demo tetikleri new_mail ve reminder üretir', async () => {
  const app = await createApp({ demo: true, quiet: true, demoDelayMs: 5 });
  const s = await serve(app);
  const remote = (await s.get('/api/attachments?limit=200')).json.attachments.filter((a) => a.state === 'remote');
  assert.equal(remote.length, 1);
  const events = [];
  app.on((e) => { if (['attachment', 'new_mail', 'reminder', 'mail'].includes(e.type)) events.push(e); });
  const got = await s.get(remote[0].url);
  assert.equal(got.status, 200);
  assert.equal(got.text.length, remote[0].size);
  const states = events.filter((e) => e.type === 'attachment').map((e) => e.data.state);
  assert.ok(states[0] === 'downloading' && states.at(-1) === 'ready' && states.length >= 3, states.join(','));
  assert.equal((await s.get(`/api/attachments?q=${encodeURIComponent(remote[0].filename)}`)).json.attachments[0].state, 'ready');

  const before = (await s.get('/api/folders')).json.counts.unread;
  const nm = await s.post('/api/demo/event', { type: 'new_mail' });
  assert.equal(nm.status, 200, nm.text);
  const ev = events.find((e) => e.type === 'new_mail').data;
  assert.deepEqual([ev.thread_id, ev.category, typeof ev.subject, ev.from.email.endsWith('@example.net')], [nm.json.thread_id, 'important', 'string', true]);
  assert.equal((await s.get('/api/folders')).json.counts.unread, before + 1);
  assert.equal((await s.get(`/api/threads/${ev.thread_id}`)).status, 200);
  const rm = await s.post('/api/demo/event', { type: 'reminder' });
  assert.equal(rm.status, 200, rm.text);
  assert.deepEqual(events.find((e) => e.type === 'reminder').data, { thread_ids: [rm.json.thread_id] });
  const top = (await s.get('/api/threads?box=inbox&limit=1')).json.threads[0];
  assert.deepEqual([top.id, top.reminded], [rm.json.thread_id, true]);
  assert.equal((await s.post('/api/demo/event', { type: 'sil' })).status, 400);
  assert.equal((await s.get('/api/session')).json.version, '0.2.0');
  await s.close();
});

test('demo tetiği demo dışında yoktur (404) ve oturum ister', async () => {
  const { app } = await makeApp();
  const s = await serve(app);
  const r = await s.post('/api/demo/event', { type: 'new_mail' });
  assert.deepEqual([r.status, r.json.error.code], [404, 'not_found']);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 0);
  assert.equal((await fetch(`${s.base}/api/demo/event`, { method: 'POST', headers: { origin: s.base, 'content-type': 'application/json' }, body: '{"type":"new_mail"}' })).status, 401);
  await s.close();
});
