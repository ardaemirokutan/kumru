// OAuth (v0.3): Microsoft cihaz kodu, Google PKCE + loopback, anahtar yenileme, şifreli saklama, göç.
// Ağ yok: app.fetch sahtesi sağlayıcı uçlarını, FakeImapServer posta sunucusunu taklit eder. Anahtarlar uydurmadır.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import nodemailer from 'nodemailer';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../src/app.js';
import { insertAccount, listAccounts } from '../../src/accounts.js';
import { imapOptions, smtpOptions } from '../../src/imap.js';
import { ENDPOINTS } from '../../src/oauth.js';
import { openDb, MIGRATIONS, migrate } from '../../src/db.js';
import { decrypt, encrypt } from '../../src/secret.js';
import { FakeImapServer } from './fake-imap.js';
import { makeApp, serve } from './helpers.js';

const MS = ENDPOINTS.microsoft, GO = ENDPOINTS.google;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error('zaman aşımı'); await sleep(10); } }

/** handler(url, params, kaçıncı çağrı) -> [durum, gövde]. Çağrılar f.calls'ta. */
function fakeFetch(handler) {
  const f = async (url, init) => {
    const call = { url: String(url), params: Object.fromEntries(new URLSearchParams(init.body)), init };
    f.calls.push(call);
    const [status, body] = await handler(call.url, call.params, f.calls.length);
    return { ok: status < 400, status, json: async () => body };
  };
  f.calls = [];
  return f;
}
const clock = () => { const c = { t: 1_800_000_000_000 }; c.now = () => c.t; c.add = (s) => { c.t += s * 1000; }; return c; };
const probeOk = (seen = []) => async (c) => { seen.push(c); return { ok: true, imap: { ok: true }, smtp: { ok: true }, is_gmail: false }; };
const OAUTH_ACC = { name: 'O', email: 'o@example.com', provider: 'outlook', imap_host: 'outlook.office365.com', imap_port: 993, imap_security: 'tls',
  smtp_host: 'smtp-mail.outlook.com', smtp_port: 587, smtp_security: 'starttls', username: 'o@example.com', password: 'RT-ilk', auth: 'oauth' };
// Veritabanının tamamında (ayarlar + hesaplar) düz metin arar.
const dbText = (app) => JSON.stringify([app.db.prepare('SELECT * FROM settings').all(), app.db.prepare('SELECT * FROM accounts').all()]);

async function msApp(handler, extra = {}) {
  const c = clock(), fetch = fakeFetch(handler), probed = [], logs = [];
  const { app } = await makeApp({ fetch, now: c.now, testConnection: probeOk(probed), ...extra });
  app.log = (l) => logs.push(l);
  const s = await serve(app);
  await s.req('PATCH', '/api/settings', { oauth_microsoft_client_id: 'ms-istemci' });
  return { app, s, c, fetch, probed, logs };
}
const DEVICE = [200, { device_code: 'DC-gizli', user_code: 'ABCD-1234', verification_uri: 'https://login.microsoft.com/device', expires_in: 900, interval: 5, message: 'x' }];
const TOKENS = [200, { token_type: 'Bearer', expires_in: 3600, access_token: 'AT-gizli-1', refresh_token: 'RT-gizli-1' }];
const tokenCalls = (fetch) => fetch.calls.filter((x) => x.url === MS.token).length;

test('göç: v0.1 ve v0.2 veritabanı v0.3\'e yükselir; var olan hesaplar "password" kalır', () => {
  const V01 = fs.readFileSync(new URL('./fixtures/v01-schema.sql', import.meta.url), 'utf8');
  const ins = `INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, created_at)
    VALUES (1, 'Ben', 'ben@example.com', 'other', 'imap.example.com', 993, 'tls', 'smtp.example.com', 465, 'tls', 'ben@example.com', 'v1:x:y:z', 1)`;
  for (const from of [0, 2]) {
    const db = new DatabaseSync(':memory:');
    db.exec(V01);
    for (let i = 0; i < from; i++) MIGRATIONS[i](db);
    db.exec(`PRAGMA user_version = ${from}`);
    db.exec(ins);
    migrate(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
    assert.ok(MIGRATIONS.length >= 3);
    assert.deepEqual({ ...db.prepare('SELECT auth, secret_enc FROM accounts WHERE id = 1').get() }, { auth: 'password', secret_enc: 'v1:x:y:z' }, `şema ${from}'den`);
    migrate(db); // ikinci kez çalışmaz
  }
  const fresh = openDb(':memory:');
  assert.equal(fresh.prepare("SELECT COUNT(*) n FROM pragma_table_info('accounts') WHERE name = 'auth'").get().n, 1);
});

test('kimlik nesnesi: imapflow {user, accessToken}, nodemailer {type: OAuth2, user, accessToken} -> XOAUTH2; şifreli hesap değişmez', () => {
  const base = { imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls', smtp_host: 'smtp.example.com', smtp_port: 587, smtp_security: 'starttls', username: 'o@example.com' };
  assert.deepEqual(imapOptions({ ...base, accessToken: 'AT' }).auth, { user: 'o@example.com', accessToken: 'AT' });
  assert.deepEqual(imapOptions({ ...base, password: 'p' }).auth, { user: 'o@example.com', pass: 'p' });
  assert.deepEqual(smtpOptions({ ...base, accessToken: 'AT' }).auth, { type: 'OAuth2', user: 'o@example.com', accessToken: 'AT' });
  assert.deepEqual(smtpOptions({ ...base, password: 'p' }).auth, { user: 'o@example.com', pass: 'p' });
  // nodemailer bu nesneyi gerçekten XOAUTH2'ye çevirir ve verilen anahtarı (yenilemeye kalkmadan) kullanır.
  const t = nodemailer.createTransport(smtpOptions({ ...base, accessToken: 'AT' }));
  assert.equal(t.transporter.auth.method, 'XOAUTH2');
  assert.equal(t.transporter.auth.user, 'o@example.com');
  let got; t.transporter.auth.oauth2.getToken(false, (err, tok) => { got = [err, tok]; });
  assert.deepEqual(got, [null, 'AT']);
  assert.equal(Buffer.from(t.transporter.auth.oauth2.buildXOAuth2Token('AT'), 'base64').toString(), 'user=o@example.com\x01auth=Bearer AT\x01\x01');
  t.close();
});

test('ayarlar ve durum: istemci kimliği yoksa "kullanılamaz + neden + ne yapmalı"; Google sırrı şifreli, geri okunmaz', async () => {
  const { app } = await makeApp();
  const s = await serve(app);
  let st = (await s.get('/api/oauth/status')).json;
  assert.deepEqual([st.microsoft.available, st.microsoft.reason, st.google.available, st.google.reason], [false, 'no_client_id', false, 'no_client_id']);
  assert.ok(st.microsoft.message && st.microsoft.setup.tr.length && st.google.setup.en.length);
  assert.deepEqual(st.microsoft.providers, ['outlook', 'microsoft365']);
  assert.equal((await s.post('/api/oauth/microsoft/start', { email: 'a@example.com' })).json.error.code, 'oauth_unavailable');
  assert.equal((await s.req('PATCH', '/api/settings', { oauth_microsoft_client_id: 'https://kotu.example.net/' })).status, 400, 'kimlik adres olamaz');

  const set = (await s.req('PATCH', '/api/settings', { oauth_microsoft_client_id: 'ms-istemci', oauth_google_client_id: 'g-istemci.apps.example', oauth_google_client_secret: 'GOCSPX-cok-gizli' })).json;
  assert.equal(set.oauth_google_has_secret, true);
  const all = (await s.get('/api/settings')).text;
  assert.ok(!all.includes('GOCSPX-cok-gizli') && !dbText(app).includes('GOCSPX-cok-gizli'), 'sır ne API\'de ne veritabanında düz metin');
  assert.equal(app.settings.googleSecret(), 'GOCSPX-cok-gizli');
  st = (await s.get('/api/oauth/status')).json;
  assert.deepEqual([st.microsoft.available, st.google.available, st.google.flow, st.microsoft.flow], [true, true, 'redirect', 'device_code']);
  // Kimlik değişirken sır verilmezse eski sır silinir (başka istemciyle birlikte gönderilmesin).
  assert.equal((await s.req('PATCH', '/api/settings', { oauth_google_client_id: 'baska.apps.example' })).json.oauth_google_has_secret, false);
  assert.equal((await s.req('PATCH', '/api/settings', { oauth_google_client_secret: 'x' })).json.oauth_google_has_secret, true);
  assert.equal((await s.req('PATCH', '/api/settings', { oauth_google_client_secret: null })).json.oauth_google_has_secret, false);
  // Yeni sağlayıcılar ön ayarlarda; şifreyle eklenemez.
  const prov = (await s.get('/api/providers')).json.providers;
  assert.deepEqual(prov.find((p) => p.id === 'outlook').smtp, { host: 'smtp-mail.outlook.com', port: 587, security: 'starttls' });
  assert.deepEqual(prov.find((p) => p.id === 'microsoft365').smtp, { host: 'smtp.office365.com', port: 587, security: 'starttls' });
  assert.equal(prov.find((p) => p.id === 'outlook').imap.host, 'outlook.office365.com');
  assert.deepEqual([prov.find((p) => p.id === 'outlook').oauth, prov.find((p) => p.id === 'outlook').oauth_only, prov.find((p) => p.id === 'gmail').oauth], ['microsoft', true, 'google']);
  assert.equal((await s.post('/api/accounts', { provider: 'outlook', email: 'a@example.com', password: 'x' })).json.error.code, 'oauth_only');
  await s.close();
});

test('Microsoft cihaz kodu: bekliyor -> slow_down -> tamam; aralığa uyulur, hesap oluşur, anahtarlar şifreli ve hiçbir yanıtta/günlükte yok', async () => {
  const answers = [DEVICE, [400, { error: 'authorization_pending' }], [400, { error: 'slow_down' }], TOKENS];
  const { app, s, c, fetch, probed, logs } = await msApp(() => answers.shift());
  const out = [];
  const rec = async (p) => { const r = await p; out.push(r.text); return r; };

  // Oturum + Origin denetimi bu uçlarda da geçerli.
  assert.equal((await fetch_(s.base + '/api/oauth/status')).status, 401);
  assert.equal((await s.req('POST', '/api/oauth/microsoft/start', { email: 'yeni@example.com' }, { origin: 'https://kotu.example.net' })).status, 403);
  assert.equal(fetch.calls.length, 0);

  const start = (await rec(s.post('/api/oauth/microsoft/start', { provider: 'microsoft365', email: 'yeni@example.com', name: 'Yeni' }))).json;
  assert.deepEqual([start.state, start.user_code, start.verification_uri, start.expires_in, start.interval], ['pending', 'ABCD-1234', 'https://login.microsoft.com/device', 900, 5]);
  assert.equal(fetch.calls[0].url, MS.device);
  assert.deepEqual(fetch.calls[0].params, { client_id: 'ms-istemci', scope: 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access' });
  assert.equal(fetch.calls[0].init.redirect, 'error');
  const poll = async () => (await rec(s.get(`/api/oauth/flows/${start.flow_id}`))).json;

  assert.equal((await poll()).state, 'pending');
  assert.equal(tokenCalls(fetch), 0, 'aralık dolmadan sağlayıcıya gidilmez');
  c.add(5);
  assert.equal((await poll()).state, 'pending'); // authorization_pending
  assert.equal(tokenCalls(fetch), 1);
  assert.deepEqual(fetch.calls[1].params, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: 'ms-istemci', device_code: 'DC-gizli' });
  await poll(); assert.equal(tokenCalls(fetch), 1);
  c.add(5);
  const slow = await poll(); // slow_down: aralık 5 sn uzar
  assert.deepEqual([slow.state, slow.interval, tokenCalls(fetch)], ['pending', 10, 2]);
  c.add(5); await poll();
  assert.equal(tokenCalls(fetch), 2, 'slow_down sonrası uzayan aralığa uyulur');
  c.add(5);
  const [a, b] = await Promise.all([poll(), poll()]); // eşzamanlı iki yoklama tek istek
  assert.equal(tokenCalls(fetch), 3);
  assert.deepEqual([a.state, b.state, a.reauthorized], ['done', 'done', false]);
  assert.deepEqual([a.account.email, a.account.provider, a.account.auth, a.account.name, a.account.smtp.host], ['yeni@example.com', 'microsoft365', 'oauth', 'Yeni', 'smtp.office365.com']);
  await poll();
  assert.equal(tokenCalls(fetch), 3, 'biten akış yeniden yoklanmaz');

  // Sınama erişim anahtarıyla ve girilen adresle yapıldı.
  assert.deepEqual([probed[0].username, probed[0].accessToken, probed[0].imap_host, probed[0].password], ['yeni@example.com', 'AT-gizli-1', 'outlook.office365.com', undefined]);
  // Saklama: yenileme anahtarı şifreli; erişim anahtarı hiç diske yazılmaz.
  const row = app.db.prepare('SELECT * FROM accounts WHERE email = ?').get('yeni@example.com');
  assert.equal(row.auth, 'oauth');
  assert.match(row.secret_enc, /^v1:/);
  assert.equal(decrypt(app.key, row.secret_enc), 'RT-gizli-1');
  for (const secret of ['RT-gizli-1', 'AT-gizli-1', 'DC-gizli']) {
    assert.ok(!dbText(app).includes(secret), `veritabanında düz ${secret} yok`);
    assert.ok(!out.join('').includes(secret) && !(await s.get('/api/accounts')).text.includes(secret), `API yanıtında ${secret} yok`);
    assert.ok(!logs.join('').includes(secret), `günlükte ${secret} yok`);
  }
  // Anahtarlar yalnız Microsoft'un sabit uçlarına gitti.
  assert.deepEqual([...new Set(fetch.calls.map((x) => x.url))], [MS.device, MS.token]);
  assert.equal(await app.oauth.accessToken(row.id), 'AT-gizli-1', 'ilk erişim anahtarı bellekte, yeniden istenmez');
  assert.equal(fetch.calls.length, 4);
  // OAuth hesabında şifre/sunucu ayarı değiştirilemez.
  assert.equal((await s.req('PATCH', `/api/accounts/${row.id}`, { password: 'x' })).json.error.code, 'oauth_account');
  assert.equal((await s.req('PATCH', `/api/accounts/${row.id}`, { name: 'Ad' })).json.account.name, 'Ad');
  assert.equal((await s.post('/api/oauth/microsoft/start', { email: 'YENI@example.com' })).json.error.code, 'account_exists');
  await s.close();
});
const fetch_ = globalThis.fetch;

test('Microsoft cihaz kodu: süresi dolma, reddetme, iptal, başlatma hatası, yanlış hesap', async () => {
  let token = [400, { error: 'authorization_pending' }];
  let device = DEVICE;
  const probe = { ok: true };
  const testConnection = async () => (probe.ok ? { ok: true, imap: { ok: true }, smtp: { ok: true }, is_gmail: false }
    : { ok: false, imap: probe.imap, smtp: probe.smtp, is_gmail: false });
  const { app, s, c, fetch } = await msApp((url) => (url === MS.device ? device : token), { testConnection });
  const start = async () => (await s.post('/api/oauth/microsoft/start', { email: 'x@example.com' })).json;
  const poll = async (f) => (await s.get(`/api/oauth/flows/${f.flow_id}`)).json;
  const count = () => app.db.prepare('SELECT COUNT(*) n FROM accounts').get().n;
  const before = count();

  // Süre: kendi saatimizle dolar; sağlayıcıya artık gidilmez.
  let f = await start();
  c.add(901);
  let n = tokenCalls(fetch);
  assert.equal((await poll(f)).state, 'expired');
  assert.equal(tokenCalls(fetch), n);
  // Süre: sağlayıcı expired_token der.
  f = await start(); c.add(5); token = [400, { error: 'expired_token' }];
  assert.equal((await poll(f)).state, 'expired');
  // Reddetme.
  f = await start(); c.add(5); token = [400, { error: 'authorization_declined', error_description: 'AADSTS... gizli-ayrinti' }];
  const declined = await s.get(`/api/oauth/flows/${f.flow_id}`);
  assert.equal(declined.json.state, 'declined');
  assert.ok(!declined.text.includes('gizli-ayrinti'), 'sağlayıcının açıklama metni dışarı verilmez');
  // İptal: sonrasında yoklama yapılmaz.
  f = await start(); token = TOKENS;
  assert.equal((await s.req('DELETE', `/api/oauth/flows/${f.flow_id}`)).json.state, 'cancelled');
  c.add(5); n = tokenCalls(fetch);
  assert.equal((await poll(f)).state, 'cancelled');
  assert.equal(tokenCalls(fetch), n);
  assert.equal((await s.get('/api/oauth/flows/yok')).status, 404);
  // Sunucu 5xx / ağ hatası: akış düşmez, sonraki aralıkta yeniden denenir.
  f = await start(); c.add(5); token = [503, {}];
  assert.equal((await poll(f)).state, 'pending');
  // Giriş başka hesapla yapıldıysa IMAP reddeder: anlaşılır hata, hesap oluşmaz.
  c.add(5); token = TOKENS; probe.ok = false; probe.imap = { ok: false, code: 'auth_failed', message: 'm' }; probe.smtp = { ok: true };
  let r = await poll(f);
  assert.deepEqual([r.state, r.error.code], ['error', 'account_mismatch']);
  assert.match(r.error.message, /x@example\.com/);
  // IMAP tamam, SMTP AUTH kapalı.
  f = await start(); c.add(5); probe.imap = { ok: true }; probe.smtp = { ok: false, code: 'auth_failed', message: 'm' };
  r = await poll(f);
  assert.deepEqual([r.state, r.error.code], ['error', 'smtp_auth_failed']);
  // Yenileme anahtarı gelmediyse hesap kurulmaz.
  f = await start(); c.add(5); probe.ok = true; token = [200, { access_token: 'AT', expires_in: 3600 }];
  assert.equal((await poll(f)).error.code, 'no_refresh_token');
  assert.equal(count(), before, 'başarısız akışların hiçbiri hesap oluşturmadı');
  // Başlatma hatası (ör. yanlış istemci kimliği) ve https olmayan doğrulama adresi.
  device = [400, { error: 'unauthorized_client' }];
  assert.equal((await s.post('/api/oauth/microsoft/start', { email: 'y@example.com' })).status, 502);
  device = [200, { ...DEVICE[1], verification_uri: 'javascript:alert(1)' }];
  assert.equal((await s.post('/api/oauth/microsoft/start', { email: 'y@example.com' })).status, 502);
  assert.equal((await s.post('/api/oauth/microsoft/start', { email: 'gecersiz' })).status, 400);
  assert.equal((await s.post('/api/oauth/microsoft/start', { provider: 'gmail', email: 'y@example.com' })).status, 400);
  await s.close();
});

test('Google: PKCE S256 + state; yanlış ve yeniden kullanılan state reddedilir; geri çağırma çerezsiz ama yalnız loopback', async () => {
  const c = clock(), probed = [];
  let token = [200, { access_token: 'GAT-gizli', refresh_token: 'GRT-gizli', expires_in: 3599 }];
  const fetch = fakeFetch(() => token);
  const { app } = await makeApp({ fetch, now: c.now, testConnection: probeOk(probed) });
  const s = await serve(app, { allowedHosts: ['kumru.example.com'] });
  await s.req('PATCH', '/api/settings', { oauth_google_client_id: 'g-istemci', oauth_google_client_secret: 'GOCSPX-gizli' });
  const cb = (q, headers) => fetch_(`${s.base}/oauth/google/callback?${new URLSearchParams(q)}`, { headers, redirect: 'manual' });
  // Host başlığı başka bir ad olan istek (ters vekil / alan adı üzerinden açılmış arayüz).
  const viaDomain = (method, path, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path, method, headers: { host: 'kumru.example.com', cookie: s.cookie, origin: 'http://kumru.example.com', 'content-type': 'application/json' } },
      (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t) })); });
    req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
  });

  // Alan adı ya da vekil üzerinden: Google sunulmaz, nedeni yazılır; Microsoft etkilenmez.
  const far = await viaDomain('GET', '/api/oauth/status');
  assert.deepEqual([far.json.google.available, far.json.google.reason], [false, 'not_loopback']);
  assert.deepEqual((await viaDomain('POST', '/api/oauth/google/start', { email: 'g@example.com' })).json.error.reason, 'not_loopback');
  assert.equal((await s.get('/api/oauth/status', { 'x-forwarded-for': '203.0.113.9' })).json.google.reason, 'not_loopback');
  assert.equal((await s.get('/api/oauth/status')).json.google.available, true);

  const start = (await s.post('/api/oauth/google/start', { email: 'g@example.com' })).json;
  const u = new URL(start.auth_url), q = u.searchParams;
  assert.equal(u.origin + u.pathname, GO.auth);
  assert.deepEqual([q.get('client_id'), q.get('response_type'), q.get('scope'), q.get('code_challenge_method'), q.get('login_hint')], ['g-istemci', 'code', 'https://mail.google.com/ openid email https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly', 'S256', 'g@example.com']);
  assert.equal(q.get('redirect_uri'), `${s.base}/oauth/google/callback`, 'yönlendirme adresi sunucunun kendi loopback adresi');
  assert.ok(q.get('state').length >= 43 && q.get('code_challenge').length === 43);
  assert.ok(!start.auth_url.includes('GOCSPX') && !JSON.stringify(start).includes('verifier'));
  const poll = async () => (await s.get(`/api/oauth/flows/${start.flow_id}`)).json;

  // Loopback dışı: Host başka ad ya da vekil başlığı varsa geri çağırma reddedilir ve state harcanmaz.
  assert.equal((await viaDomain('GET', `/oauth/google/callback?${new URLSearchParams({ state: q.get('state'), code: 'KOD' })}`)).status, 403);
  assert.equal((await cb({ state: q.get('state'), code: 'KOD' }, { 'x-forwarded-for': '203.0.113.9' })).status, 403);
  // Yanlış state: reddedilir, token ucuna gidilmez, akış bekler.
  assert.equal((await cb({ state: 'yanlis', code: 'KOD' })).status, 400);
  assert.equal((await cb({ code: 'KOD' })).status, 400);
  assert.deepEqual([fetch.calls.length, (await poll()).state], [0, 'pending']);

  // Doğru state, çerez yok: kod anahtara çevrilir.
  const ok = await cb({ state: q.get('state'), code: 'KOD-gizli' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /text\/html/);
  const page = await ok.text();
  assert.ok(!page.includes('KOD-gizli') && !page.includes(q.get('state')) && !/<script/i.test(page), 'sayfa istekten hiçbir şey yansıtmaz');
  assert.equal(fetch.calls.length, 1);
  const tx = fetch.calls[0];
  assert.equal(tx.url, GO.token);
  assert.deepEqual([tx.params.grant_type, tx.params.code, tx.params.client_id, tx.params.client_secret, tx.params.redirect_uri], ['authorization_code', 'KOD-gizli', 'g-istemci', 'GOCSPX-gizli', q.get('redirect_uri')]);
  assert.equal(crypto.createHash('sha256').update(tx.params.code_verifier).digest('base64url'), q.get('code_challenge'), 'PKCE: doğrulayıcı sunucuda, özeti adreste');
  assert.ok(tx.params.code_verifier.length >= 43);
  const done = await poll();
  assert.deepEqual([done.state, done.account.email, done.account.provider, done.account.auth], ['done', 'g@example.com', 'gmail', 'oauth']);
  assert.deepEqual([probed[0].username, probed[0].accessToken, probed[0].imap_host], ['g@example.com', 'GAT-gizli', 'imap.gmail.com']);
  assert.ok(!dbText(app).includes('GRT-gizli') && !dbText(app).includes('GAT-gizli'));
  // Aynı state ikinci kez: reddedilir, ikinci takas yapılmaz.
  assert.equal((await cb({ state: q.get('state'), code: 'KOD-gizli' })).status, 400);
  assert.equal(fetch.calls.length, 1);

  // Kullanıcı reddederse (error=access_denied) ve süre dolarsa.
  let f = (await s.post('/api/oauth/google/start', { email: 'g2@example.com' })).json;
  let st = new URL(f.auth_url).searchParams.get('state');
  assert.equal((await cb({ state: st, error: 'access_denied' })).status, 400);
  assert.equal((await s.get(`/api/oauth/flows/${f.flow_id}`)).json.state, 'declined');
  assert.equal((await cb({ state: st, code: 'K' })).status, 400, 'hata dönüşü de state\'i harcar');
  f = (await s.post('/api/oauth/google/start', { email: 'g2@example.com' })).json;
  st = new URL(f.auth_url).searchParams.get('state');
  c.add(601);
  assert.equal((await cb({ state: st, code: 'K' })).status, 400);
  assert.equal((await s.get(`/api/oauth/flows/${f.flow_id}`)).json.state, 'expired');
  // Takas reddi: kod Google'ın açıklamasıyla birlikte dışarı sızmaz.
  f = (await s.post('/api/oauth/google/start', { email: 'g2@example.com' })).json;
  token = [400, { error: 'invalid_grant', error_description: 'gizli-ayrinti' }];
  assert.equal((await cb({ state: new URL(f.auth_url).searchParams.get('state'), code: 'K' })).status, 400);
  const bad = await s.get(`/api/oauth/flows/${f.flow_id}`);
  assert.deepEqual([bad.json.state, bad.json.error.code], ['error', 'oauth_failed']);
  assert.ok(!bad.text.includes('gizli-ayrinti'));
  assert.equal(fetch.calls.length, 2);
  assert.ok(fetch.calls.every((x) => x.url === GO.token), 'istemci sırrı ve kodlar yalnız Google\'ın sabit ucuna gider');
  await s.close();
});

test('anahtar yenileme: tek uçuş, süresi dolmadan yenileme, dönen yenileme anahtarı şifreli saklanır; ret -> reauth_required', async () => {
  const c = clock();
  let n = 0, answer = null;
  const fetch = fakeFetch(async () => { n++; await sleep(20); return answer || [200, { access_token: `AT-${n}`, refresh_token: `RT-${n}`, expires_in: 3600 }]; });
  const app = await createApp({ quiet: true, fetch, now: c.now });
  app.settings.patch({ oauth_microsoft_client_id: 'ms-istemci', oauth_google_client_id: 'g-istemci', oauth_google_client_secret: 'GOCSPX-gizli' });
  const id = insertAccount(app, OAUTH_ACC);
  const secret = () => decrypt(app.key, app.db.prepare('SELECT secret_enc FROM accounts WHERE id = ?').get(id).secret_enc);

  assert.deepEqual(await Promise.all([app.oauth.accessToken(id), app.oauth.accessToken(id), app.oauth.accessToken(id)]), ['AT-1', 'AT-1', 'AT-1']);
  assert.equal(fetch.calls.length, 1, 'eşzamanlı üç istek tek yenileme');
  assert.equal(fetch.calls[0].url, MS.token);
  assert.deepEqual(fetch.calls[0].params, { grant_type: 'refresh_token', refresh_token: 'RT-ilk', client_id: 'ms-istemci' }, 'Google sırrı Microsoft\'a gitmez');
  assert.equal(secret(), 'RT-1');
  assert.ok(!dbText(app).includes('RT-1') && !dbText(app).includes('AT-1'));
  c.add(3600 - 301);
  assert.equal(await app.oauth.accessToken(id), 'AT-1');
  assert.equal(fetch.calls.length, 1, 'geçerliyken yenilenmez');
  c.add(2); // bitmesine 5 dakikadan az kaldı
  assert.deepEqual(await Promise.all([app.oauth.accessToken(id), app.oauth.accessToken(id)]), ['AT-2', 'AT-2']);
  assert.deepEqual([fetch.calls.length, fetch.calls[1].params.refresh_token, secret()], [2, 'RT-1', 'RT-2']);
  assert.equal(await app.oauth.accessToken(id, { force: true }), 'AT-3');
  // Geçici hata: hesap "yeniden giriş"e düşmez.
  answer = [503, {}];
  await assert.rejects(app.oauth.accessToken(id, { force: true }), { code: 'ECONNECTION' });
  // Ret: yeniden giriş gerekir; sonraki çağrılar sağlayıcıya gitmez; iletide anahtar yok.
  answer = [400, { error: 'invalid_grant', error_description: 'RT-3 revoked' }];
  const calls = fetch.calls.length;
  const err = await app.oauth.accessToken(id, { force: true }).catch((e) => e);
  assert.equal(err.code, 'reauth_required');
  assert.ok(!/RT-|AT-/.test(err.message));
  await assert.rejects(app.oauth.accessToken(id), { code: 'reauth_required' });
  assert.equal(fetch.calls.length, calls + 1);

  // Google hesabı: yenileme Google ucuna, istemci sırrıyla; Google yeni yenileme anahtarı vermezse eskisi kalır.
  answer = [200, { access_token: 'GAT', expires_in: 3599 }];
  const gid = insertAccount(app, { ...OAUTH_ACC, email: 'g@example.com', username: 'g@example.com', provider: 'gmail', password: 'GRT-ilk' });
  assert.equal(await app.oauth.accessToken(gid), 'GAT');
  const g = fetch.calls.at(-1);
  assert.deepEqual([g.url, g.params], [GO.token, { grant_type: 'refresh_token', refresh_token: 'GRT-ilk', client_id: 'g-istemci', client_secret: 'GOCSPX-gizli' }]);
  assert.equal(decrypt(app.key, app.db.prepare('SELECT secret_enc FROM accounts WHERE id = ?').get(gid).secret_enc), 'GRT-ilk');
  await app.close();
});

test('IMAP arka ucu: OAuth hesabı erişim anahtarıyla bağlanır, kopunca yenilenmiş anahtarla yeniden kurulur; ret -> auth_error; yeniden giriş veriyi korur', async () => {
  const c = clock(), server = new FakeImapServer(), auths = [];
  await server.deliver({ subject: 'Duran posta' });
  let n = 0, refresh = null, device = DEVICE;
  const fetch = fakeFetch((url, p) => {
    if (url === MS.device) return device;
    if (p.grant_type !== 'refresh_token') return [200, { access_token: 'AT-yeniden', refresh_token: 'RT-yeniden', expires_in: 3600 }];
    return refresh || [200, { access_token: `AT-${++n}`, refresh_token: `RT-${n}`, expires_in: 3600 }];
  });
  const app = await createApp({ quiet: true, fetch, now: c.now, retryMs: 15, pollMs: 3600000, testConnection: probeOk(),
    imapClient: (o) => { auths.push(o.auth); return server.client(); } });
  app.settings.patch({ oauth_microsoft_client_id: 'ms-istemci' });
  const id = insertAccount(app, OAUTH_ACC);
  const s = await serve(app);
  const b = app.backend(id);
  b.stopped = false;
  const state = () => listAccounts(app).find((a) => a.id === id).status;
  const subjects = () => app.db.prepare('SELECT subject FROM messages WHERE account_id = ? ORDER BY id').all(id).map((r) => r.subject);

  await b.syncAll();
  assert.deepEqual(auths, [{ user: 'o@example.com', accessToken: 'AT-1' }], 'imapflow\'a şifre değil erişim anahtarı verilir');
  assert.deepEqual([state().state, subjects()], ['connected', ['Duran posta']]);
  assert.equal((await b.cfg()).secret_enc, undefined);

  // Sağlayıcı anahtar süresi dolunca bağlantıyı kapatır: yeniden bağlanırken anahtar yenilenmiş olur.
  c.add(3600);
  server.dropAll();
  await until(() => auths.length === 2 && state().state === 'connected');
  assert.deepEqual(auths[1], { user: 'o@example.com', accessToken: 'AT-2' });
  assert.equal(fetch.calls.length, 2);

  // Bellekteki anahtar geçerli görünürken sunucu reddederse bir kez zorla yenilenir.
  server.failAuth = true; server.dropAll();
  await until(() => state().state === 'auth_error');
  clearTimeout(b.retryTimer);
  assert.deepEqual([auths.at(-2).accessToken, auths.at(-1).accessToken, state().error.code], ['AT-2', 'AT-3', 'auth_failed']);
  assert.match(state().error.message, /Yeniden giriş/);
  server.failAuth = false;

  // Yenileme reddi (iptal / 90 gün / Google test kipinde 7 gün): auth_error + reauth_required; yerel posta yerinde.
  refresh = [400, { error: 'invalid_grant' }];
  c.add(3600);
  await assert.rejects(b.syncAll(), { code: 'reauth_required' });
  clearTimeout(b.retryTimer);
  const acc = (await s.get('/api/accounts')).json.accounts.find((a) => a.id === id);
  assert.deepEqual([acc.auth, acc.status.state, acc.status.error.code], ['oauth', 'auth_error', 'reauth_required']);
  assert.deepEqual(subjects(), ['Duran posta']);
  const calls = fetch.calls.length;
  await assert.rejects(b.send(Buffer.from('x'), {}), { code: 'reauth_required' });
  assert.equal(fetch.calls.length, calls, 'reddedilmiş anahtarla sağlayıcıya yeniden gidilmez');

  // Yeniden giriş: hesap silinmeden, aynı kimlikle; posta korunur, bağlantı yeni anahtarla kurulur.
  await server.deliver({ subject: 'Yeni posta' });
  const start = (await s.post('/api/oauth/microsoft/start', { account_id: id })).json;
  assert.equal(start.email, 'o@example.com');
  c.add(5);
  const done = (await s.get(`/api/oauth/flows/${start.flow_id}`)).json;
  assert.deepEqual([done.state, done.reauthorized, done.account.id], ['done', true, id]);
  assert.equal(decrypt(app.key, app.db.prepare('SELECT secret_enc FROM accounts WHERE id = ?').get(id).secret_enc), 'RT-yeniden');
  await until(() => state().state === 'connected' && subjects().length === 2);
  assert.deepEqual(subjects(), ['Duran posta', 'Yeni posta']);
  assert.equal(auths.at(-1).accessToken, 'AT-yeniden');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1);
  await s.close();
});

test('Google: daha önce izin verilmiş hesap: istek çevrimdışı erişim + açık onay ister, yenileme anahtarı yine gelir; geri çağırma önbelleğe alınmaz', async () => {
  // Google bu hesap için izni hatırlıyor: yenileme anahtarını yalnız açık onay (prompt=consent) istenirse yeniden verir.
  const c = clock();
  let auth = null;
  const fetch = fakeFetch(() => [200, { access_token: 'GAT', expires_in: 3599,
    ...(auth?.get('access_type') === 'offline' && auth?.get('prompt') === 'consent' ? { refresh_token: 'GRT-yeni' } : {}) }]);
  const { app } = await makeApp({ fetch, now: c.now, testConnection: probeOk() });
  const s = await serve(app);
  await s.req('PATCH', '/api/settings', { oauth_google_client_id: 'g-istemci' });
  const start = (await s.post('/api/oauth/google/start', { email: 'tekrar@example.com' })).json;
  auth = new URL(start.auth_url).searchParams;
  assert.deepEqual([auth.get('access_type'), auth.get('prompt')], ['offline', 'consent']);
  const r = await fetch_(`${s.base}/oauth/google/callback?${new URLSearchParams({ state: auth.get('state'), code: 'K' })}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store', 'kod ve state taşıyan yanıt önbelleğe alınmaz');
  const done = (await s.get(`/api/oauth/flows/${start.flow_id}`)).json;
  assert.deepEqual([done.state, done.error], ['done', null]);
  await s.close();
});

test('anahtar yenileme yarışı: eski istek, yeniden girişten SONRA invalid_grant dönerse yeni anahtar silinmez, hesap ölü sayılmaz', async () => {
  let release = null;
  const fetch = fakeFetch(async (url, params) => {
    if (params.refresh_token === 'RT-eski') { await new Promise((r) => { release = r; }); return [400, { error: 'invalid_grant' }]; }
    return [200, { access_token: 'AT-yeni', expires_in: 3600 }];
  });
  const app = await createApp({ quiet: true, fetch, now: clock().now });
  app.settings.patch({ oauth_microsoft_client_id: 'ms-istemci' });
  const id = insertAccount(app, { ...OAUTH_ACC, password: 'RT-eski' });
  const stale = app.oauth.accessToken(id);
  await until(() => release);
  // Bu sırada yeniden giriş tamamlandı (finish() gibi): yeni yenileme anahtarı yazıldı.
  app.db.prepare('UPDATE accounts SET secret_enc = ? WHERE id = ?').run(encrypt(app.key, 'RT-yeni'), id);
  release();
  assert.equal(await stale, 'AT-yeni', 'eski isteğin reddi yeni kimlik bilgisine uygulanmaz');
  assert.equal(await app.oauth.accessToken(id), 'AT-yeni');
  assert.equal(decrypt(app.key, app.db.prepare('SELECT secret_enc FROM accounts WHERE id = ?').get(id).secret_enc), 'RT-yeni');
  await app.close();
});

test('terk edilen akışlar: süresi geçen bekleyen akış sınıra sayılmaz, "expired" olur', async () => {
  const { s, c } = await msApp(() => DEVICE);
  const first = [];
  for (let i = 0; i < 20; i++) first.push((await s.post('/api/oauth/microsoft/start', { email: `t${i}@example.com` })).json);
  assert.equal((await s.post('/api/oauth/microsoft/start', { email: 'fazla@example.com' })).status, 429);
  c.add(901); // hiçbiri yoklanmadan süresi doldu
  const r = await s.post('/api/oauth/microsoft/start', { email: 'yeni@example.com' });
  assert.equal(r.status, 200);
  assert.equal((await s.get(`/api/oauth/flows/${first[0].flow_id}`)).json.state, 'expired');
  await s.close();
});
