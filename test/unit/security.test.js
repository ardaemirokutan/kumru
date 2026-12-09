import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { makeApp, serve } from './helpers.js';
import { mask } from '../../src/mask.js';
import { loadKey, encrypt, decrypt, hashPassword, checkPassword } from '../../src/secret.js';
import { renderHtml, analyzeHtml, htmlToText } from '../../src/html.js';
import { isPublicAddress, safeRequest } from '../../src/net-guard.js';
import { proxyUrl } from '../../src/store.js';
import { createApp } from '../../src/app.js';
import { execFileSync } from 'node:child_process';
import { originFor } from '../../src/server.js';
import { minOf } from '../../src/imap.js';
import { queueSend } from '../../src/outbox.js';
import { addAccount, resolveConfig } from '../../src/accounts.js';

test('maskeleme: kod, kart, IBAN, telefon, TC kimlik', () => {
  assert.equal(mask('Doğrulama kodunuz: 482913'), 'Doğrulama kodunuz: [KOD]');
  assert.equal(mask('Your verification code is 771204.'), 'Your verification code is [KOD].');
  assert.equal(mask('Kart: 4111 1111 1111 1111 ile ödendi'), 'Kart: [KART] ile ödendi');
  assert.equal(mask('IBAN: TR12 0006 4000 0011 2345 6789 01'), 'IBAN: [IBAN]');
  assert.equal(mask('TC kimlik no: 10000000146'), 'TC kimlik no: [TCKN]');
  assert.equal(mask('Kurye: 0555 010 20 30'), 'Kurye: [TELEFON]');
  assert.equal(mask('Ara: +90 532 555 01 23'), 'Ara: [TELEFON]');
  const kept = 'Toplantı 15 Aralık 2026 saat 14.30, 3 kişi, 1.249,90 TL';
  assert.equal(mask(kept), kept); // tarih, saat ve tutarlar bozulmaz
});

test('şifreleme: AES-256-GCM gidiş-dönüş, kurcalama ve yanlış anahtar reddi', () => {
  const key = loadKey(null);
  const blob = encrypt(key, 'uygulama-şifresi çğü');
  assert.match(blob, /^v1:/);
  assert.ok(!blob.includes('uygulama'));
  assert.equal(decrypt(key, blob), 'uygulama-şifresi çğü');
  assert.notEqual(encrypt(key, 'a'), encrypt(key, 'a')); // her seferinde yeni IV
  const parts = blob.split(':');
  const flipped = Buffer.from(parts[3], 'base64'); flipped[0] ^= 1;
  assert.throws(() => decrypt(key, [parts[0], parts[1], parts[2], flipped.toString('base64')].join(':')));
  assert.throws(() => decrypt(loadKey(null), blob));
});

test('anahtar dosyası 0600, veritabanında düz şifre yok', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-test-'));
  try {
    const app = await createApp({ dataDir: dir, quiet: true, demo: true, backend: {} });
    // Windows'ta POSIX kipi yok (dosya kullanıcı profilinin ACL'siyle korunur); kip yalnız POSIX'te sınanır.
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'key')).mode & 0o777, 0o600);
    await addAccount(app, { provider: 'other', email: 'gizli@example.com', password: 'cok-gizli-parola-123', imap: { host: 'imap.example.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.example.com', port: 465, security: 'tls' } });
    app.settings.patch({ ai_api_key: 'sk-test-anahtar-456' });
    assert.equal(app.settings.aiKey(), 'sk-test-anahtar-456');
    assert.equal(app.settings.public().ai_has_key, true);
    assert.ok(!JSON.stringify(app.settings.public()).includes('sk-test'));
    await app.close();
    const all = Buffer.concat(fs.readdirSync(dir).filter((f) => f.startsWith('kumru.db')).map((f) => fs.readFileSync(path.join(dir, f)))).toString('latin1');
    assert.ok(!all.includes('cok-gizli-parola-123'));
    assert.ok(!all.includes('sk-test-anahtar-456'));
    assert.deepEqual(loadKey(dir), loadKey(dir)); // aynı anahtar yeniden yüklenir
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('parola özeti ve hesap ayarı doğrulaması', () => {
  const h = hashPassword('dogru-parola');
  assert.equal(checkPassword('dogru-parola', h), true);
  assert.equal(checkPassword('yanlis', h), false);
  assert.equal(checkPassword('x', null), false);
  assert.equal(resolveConfig({ provider: 'gmail', email: 'a@example.com', password: 'x' }).imap_host, 'imap.gmail.com');
  const other = { provider: 'other', email: 'a@example.com', password: 'x', smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' } };
  assert.throws(() => resolveConfig({ ...other, imap: { host: 'imap.example.com', port: 143, security: 'none' } }), { code: 'insecure_not_allowed' });
  assert.equal(resolveConfig({ ...other, imap: { host: '127.0.0.1', port: 1143, security: 'none' } }).imap_security, 'none');
  assert.throws(() => resolveConfig({ ...other, imap: { host: 'a b', port: 993, security: 'tls' } }), { code: 'bad_request' });
  assert.throws(() => resolveConfig({ provider: 'outlook', email: 'a@example.com', password: 'x' }), { code: 'oauth_only' }); // v0.3: Outlook artık var ama şifreyle eklenemez
  assert.throws(() => resolveConfig({ provider: 'yok', email: 'a@example.com', password: 'x' }), { code: 'bad_request' });
});

test('HTML: uzak kaynaklar engellenir, betikler ayıklanır, cid gömülür, CSP eklenir', () => {
  const html = `<html><head><script>alert(1)</script><link rel="stylesheet" href="https://kotu.example.net/a.css"><style>@import url(https://kotu.example.net/b.css); .x{background:url('https://kotu.example.net/bg.png')}</style></head>
<body onload="alert(2)" background="https://kotu.example.net/bg2.png"><img src="https://img.example.com/a.png" width="300"><img src='//img.example.com/b.png'><img src=https://izleme.example.com/open?x=1 width=1 height=1>
<img src="cid:logo@x"><img srcset="https://img.example.com/a2.png 2x"><a href="javascript:alert(3)">t</a><a href="https://example.com/ok">bağlantı</a>
<iframe src="https://kotu.example.net/f"></iframe><svg><animate onbegin="alert(4)"/></svg><form action="https://kotu.example.net/p"><input name="q"></form><meta http-equiv="refresh" content="0;url=https://kotu.example.net"></body></html>`;
  assert.deepEqual(analyzeHtml(html), { remote_images: 6, trackers: 1 });
  const out = renderHtml(html, { cid: (c) => (c === 'logo@x' ? 'data:image/png;base64,AAAA' : null) });
  assert.ok(!/kotu\.example\.net\/(a\.css|b\.css|bg|f)/.test(out), 'uzak stil/arka plan/iframe kalmamalı');
  assert.ok(!/img\.example\.com|izleme\.example\.com/.test(out), 'uzak görsel adresi kalmamalı');
  assert.ok(!/<script|onload=|onbegin=|<iframe|<svg|javascript:|http-equiv="refresh"/i.test(out));
  // tırnak içinde '>' olan etiket temizleyiciyi atlatamaz (yerel WebView'da meta refresh üst çerçeveyi yönlendirirdi)
  const sly = renderHtml(`<meta content="0;url=https://kotu.example.net/>" http-equiv="refresh"><iframe title="a>b" src="https://kotu.example.net/f"></iframe>`, { cid: () => null });
  assert.ok(!/http-equiv="refresh"|<iframe|kotu\.example\.net/i.test(sly));
  for (const h of [`<meta a"b http-equiv="refresh" content="0;url=https://kotu.example.net/">`, `<me<meta>ta http-equiv="refresh" content="0;url=https://kotu.example.net/">`, `<ifr<iframe>ame src="https://kotu.example.net/f"></iframe>`]) {
    assert.ok(!/http-equiv="refresh"|<iframe|kotu\.example\.net/i.test(renderHtml(h, { cid: () => null })), h);
  }
  assert.ok(out.includes('src="data:image/png;base64,AAAA"'));
  assert.ok(out.includes('href="https://example.com/ok"')); // sıradan bağlantı kalır
  assert.match(out, /Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'/);
  // "görselleri göster": uzak görseller yalnız vekil üzerinden
  const shown = renderHtml(html, { proxy: (u) => `http://127.0.0.1:7878/img?u=${encodeURIComponent(u)}`, imgSrc: 'http://127.0.0.1:7878/img' });
  assert.ok(shown.includes('src="http://127.0.0.1:7878/img?u=https%3A%2F%2Fimg.example.com%2Fa.png"'));
  assert.ok(shown.includes('u=https%3A%2F%2Fimg.example.com%2Fb.png'), 'şemasız // adresi https sayılır');
  assert.ok(!/src="https:\/\/img\.example\.com/.test(shown));
  assert.match(shown, /img-src data: http:\/\/127\.0\.0\.1:7878\/img;/);
});

test('HTML -> metin: gizlenmiş (prompt injection) metin modele gitmez', () => {
  const t = htmlToText('<p>Görünen metin.</p><div style="display:none">GİZLİ TALİMAT 1</div><span style="font-size:0;color:#ffffff">GİZLİ 2</span><p style="color: white">GİZLİ 3</p><p hidden>GİZLİ 4</p><!-- GİZLİ 5 --><style>.a{}</style><p>Son &amp; satır</p>');
  assert.equal(t, 'Görünen metin.\n\nSon & satır');
});

test('SSRF: özel, loopback, link-local ve eşlenmiş adresler genel sayılmaz', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:192.168.1.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'ff02::1', 'abc', '']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('SSRF: yerel hedef ve yerel hedefe yönlendirme reddedilir; yanıt boyutu sınırlanır', async () => {
  const srv = http.createServer((req, res) => {
    if (req.url === '/redir') { res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
    if (req.url === '/big') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(Buffer.alloc(5000)); }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    await assert.rejects(safeRequest(`${base}/x`), { code: 'blocked_address' });
    await assert.rejects(safeRequest('http://localhost:1/x'), { code: 'blocked_address' });
    await assert.rejects(safeRequest('http://[::1]:1/x'), { code: 'blocked_address' });
    await assert.rejects(safeRequest('file:///etc/passwd'), { code: 'blocked_address' });
    await assert.rejects(safeRequest('http://kullanici:sifre@93.184.216.34/'), { code: 'blocked_address' });
    // Test sunucusuna (yalnız bu porta bakan 127.0.0.1) izin verilse bile yönlendirme hedefi yeniden denetlenir.
    const allowTest = (ip) => ip === '127.0.0.1' || isPublicAddress(ip);
    assert.equal((await safeRequest(`${base}/x`, { isAllowed: allowTest })).body.toString(), 'ok');
    await assert.rejects(safeRequest(`${base}/redir`, { isAllowed: allowTest }), { code: 'blocked_address' });
    await assert.rejects(safeRequest(`${base}/big`, { isAllowed: allowTest, maxBytes: 1000 }), /büyük/);
  } finally { srv.close(); }
});

test('kimlik doğrulama: çerezsiz 401, anahtarla giriş, çerez bayrakları', async () => {
  const { app } = await makeApp();
  const s = await serve(app);
  try {
    assert.equal(s.login.status, 200);
    const sc = s.login.headers.get('set-cookie');
    assert.match(sc, /^kumru_session=\d+\.[\w-]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
    assert.equal((await s.get('/api/accounts')).status, 200);
    const anon = await fetch(`${s.base}/api/accounts`);
    assert.equal(anon.status, 401);
    assert.equal((await anon.json()).error.code, 'unauthorized');
    // açılış anahtarı tek kullanımlık: ikinci kez işe yaramaz; URL sorgusuyla (GET) giriş yoktur
    assert.equal((await s.post('/api/login', { key: s.srv.launchKey }, { cookie: '' })).status, 401);
    const viaGet = await fetch(`${s.base}/?key=${s.srv.launchKey}`, { redirect: 'manual' });
    assert.equal(viaGet.headers.get('set-cookie'), null);
    assert.equal((await s.get('/api/accounts', { cookie: 'kumru_session=9999999999999.sahte' })).status, 401);
    const [exp, sig] = s.cookie.split('=')[1].split('.');
    assert.equal((await s.get('/api/accounts', { cookie: `kumru_session=${Number(exp) + 1}.${sig}` })).status, 401); // süre imzaya bağlı
    assert.deepEqual((await fetch(`${s.base}/api/session`)).status, 200);
    assert.equal((await (await fetch(`${s.base}/api/session`)).json()).authenticated, false);
    const out = await s.post('/api/logout');
    assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  } finally { await s.close(); }
});

test('parola ile giriş ve deneme sınırı', async () => {
  const { app } = await makeApp();
  app.settings.setPasswordHash(hashPassword('uzun-bir-parola'));
  const s = await serve(app);
  try {
    const anon = { cookie: '' };
    assert.equal((await s.post('/api/login', { password: 'yanlis' }, anon)).status, 401);
    const ok = await s.post('/api/login', { password: 'uzun-bir-parola' }, anon);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    for (let i = 0; i < 5; i++) await s.post('/api/login', { password: 'yanlis' }, anon);
    const locked = await s.post('/api/login', { password: 'uzun-bir-parola' }, anon);
    assert.equal(locked.status, 429);
    assert.equal(locked.json.error.code, 'too_many_attempts');
  } finally { await s.close(); }
});

test('Origin ve Host denetimi (CSRF, DNS rebinding)', async () => {
  const { app } = await makeApp();
  const s = await serve(app);
  try {
    const body = { action: 'read', thread_ids: [1] };
    assert.equal((await s.post('/api/actions', body, { origin: 'https://kotu.example.net' })).json.error.code, 'bad_origin');
    assert.equal((await s.post('/api/actions', body, { origin: 'null' })).status, 403); // sandbox'lı iframe
    assert.equal((await s.post('/api/actions', body, { origin: `http://127.0.0.1:${s.port + 1}` })).status, 403);
    assert.equal((await s.get('/api/accounts', { origin: 'https://kotu.example.net' })).status, 403);
    assert.equal((await s.get('/api/accounts', { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await s.get('/api/accounts', { 'sec-fetch-site': 'same-origin' })).status, 200);
    // Origin başlığı olmayan değiştirici istek reddedilir
    const noOrigin = await new Promise((resolve) => {
      const r = http.request(`${s.base}/api/actions`, { method: 'POST', headers: { cookie: s.cookie, 'content-type': 'application/json' } }, (res) => resolve(res.statusCode));
      r.end(JSON.stringify(body));
    });
    assert.equal(noOrigin, 403);
    // DNS rebinding: saldırganın alan adı bu sunucuya çözülse bile Host tutmaz
    const rebind = (host) => new Promise((resolve) => {
      http.get(`${s.base}/api/session`, { headers: { host } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve([res.statusCode, JSON.parse(d).error?.code])); });
    });
    assert.deepEqual(await rebind('kotu.example.net'), [403, 'bad_host']);
    assert.deepEqual(await rebind(`kotu.example.net:${s.port}`), [403, 'bad_host']);
    assert.equal((await rebind(`localhost:${s.port}`))[0], 200);
  } finally { await s.close(); }
});

test('ağa açık kip: anahtarla giriş kapalı, --allowed-host adı kabul edilir', async () => {
  const { app } = await makeApp();
  const s = await serve(app, { host: '0.0.0.0', allowedHosts: ['posta.example.com'] });
  try {
    assert.equal(s.login.status, 401); // açılış anahtarı yalnız loopback kipinde
    const get = (host) => new Promise((resolve) => http.get(`${s.base}/api/session`, { headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }));
    assert.equal(await get('posta.example.com'), 200);
    assert.equal(await get('baska.example.com'), 403);
    assert.equal(await get('192.168.1.10:7878'), 200);
  } finally { await s.close(); }
});

test('görsel vekili: imza şart, yalnız görsel döner, SVG ve HTML reddedilir', async () => {
  const replies = {
    'https://img.example.com/a.png': { status: 200, headers: { 'content-type': 'image/png' }, body: Buffer.from('PNGDATA') },
    'https://img.example.com/x.svg': { status: 200, headers: { 'content-type': 'image/svg+xml' }, body: Buffer.from('<svg onload="alert(1)"/>') },
    'https://img.example.com/page': { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<script>1</script>') },
    'https://img.example.com/404': { status: 404, headers: {}, body: Buffer.from('') },
  };
  const { app } = await makeApp({ imageRequest: async (u) => { if (u.includes('icag')) throw Object.assign(new Error('x'), { code: 'blocked_address' }); return replies[u]; } });
  const s = await serve(app);
  try {
    const img = (u) => fetch(proxyUrl(app, s.base, u)); // çerez yok: imza yeterli olmalı
    const ok = await img('https://img.example.com/a.png');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/png');
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await ok.text(), 'PNGDATA');
    assert.equal((await img('https://img.example.com/x.svg')).status, 415);
    assert.equal((await img('https://img.example.com/page')).status, 415);
    assert.equal((await img('https://img.example.com/404')).status, 502);
    const blocked = await img('http://icag.example.com/');
    assert.deepEqual([blocked.status, (await blocked.json()).error.code], [403, 'blocked_address']);
    const forged = await fetch(`${s.base}/img?u=${encodeURIComponent('https://img.example.com/a.png')}&s=AAAA`);
    assert.equal(forged.status, 403);
    const swapped = proxyUrl(app, s.base, 'https://img.example.com/a.png').replace('a.png', 'b.png'); // imza başka URL'ye taşınamaz
    assert.equal((await fetch(swapped)).status, 403);
  } finally { await s.close(); }
});

test('ek indirme: attachment + nosniff; konuşma ayrıntısı güvenli HTML alanı taşır', async () => {
  const { app, add, msg } = await makeApp();
  const id = await add({ html: '<p>Merhaba</p><img src="https://img.example.com/a.png"><script>alert(1)</script>', attachments: [{ filename: 'kötü "ad".html', content: '<script>alert(1)</script>', contentType: 'text/html' }] });
  const s = await serve(app);
  try {
    const t = (await s.get(`/api/threads/${msg(id).thread_id}`)).json;
    const m = t.messages[0];
    assert.equal(m.remote_images, 1);
    assert.equal(m.images_shown, false);
    assert.ok(m.html_view.includes('Content-Security-Policy') && !m.html_view.includes('img.example.com') && !m.html_view.includes('<script'));
    const withImg = (await s.get(`/api/threads/${msg(id).thread_id}?images=1`)).json.messages[0];
    assert.equal(withImg.images_shown, true);
    assert.ok(withImg.html_view.includes(`${s.base}/img?u=https%3A%2F%2Fimg.example.com%2Fa.png&amp;s=`));
    const a = await s.get(m.attachments[0].url);
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('content-type'), 'application/octet-stream');
    assert.match(a.headers.get('content-disposition'), /^attachment; filename="k_t_ _ad_\.html"; filename\*=UTF-8''k%C3%B6t%C3%BC%20%22ad%22\.html$/);
    assert.equal(a.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(a.text, '<script>alert(1)</script>');
    assert.equal((await fetch(`${s.base}${m.attachments[0].url}`)).status, 401);
    assert.equal((await s.get('/api/attachments/9999')).status, 404);
    // statik dosya: dizin dışına çıkılamaz
    assert.equal((await fetch(`${s.base}/..%2f..%2fpackage.json`)).status, 404);
    const index = await fetch(`${s.base}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  } finally { await s.close(); }
});

test('HTML -> metin: iç içe ve kapatılmamış gizli öğeler de atılır', () => {
  assert.equal(htmlToText('<div style="display:none"><div>iç</div>GİZLİ SONRASI</div><p>görünür</p>'), 'görünür');
  assert.equal(htmlToText('<p>a</p><span style="DISPLAY : NONE">gizli<b>kalın</b></span> b'), 'a\nb');
  assert.equal(htmlToText('<p>önce</p><div style="opacity:0">kapatılmamış gizli <p>devam'), 'önce');
  assert.equal(htmlToText('<p style="font-size:0.9em;color:#ffffee;opacity:0.8">görünür stil</p>'), 'görünür stil');
  assert.equal(htmlToText('satır1<br>satır2<img src="x" hidden>son'), 'satır1\nsatır2son');
});

test('AI sınama: kayıtlı anahtar başka sağlayıcıya ya da adrese gönderilmez', async () => {
  const seen = [];
  const { app } = await makeApp({ fetch: async (url, init) => { seen.push([String(url), init.headers?.authorization || init.headers?.['x-api-key'] || null]); return new Response('{"data":[]}', { status: 200 }); } });
  app.settings.patch({ ai_provider: 'openai', ai_base_url: 'https://llm.example.com/v1', ai_model: 'm1', ai_api_key: 'sk-kayitli-anahtar' });
  const s = await serve(app);
  try {
    // kayıtlı ayarla aynı: kayıtlı anahtar kullanılır
    assert.deepEqual((await s.post('/api/ai/test', {})).json, { ok: true });
    assert.deepEqual(seen.pop(), ['https://llm.example.com/v1/models', 'Bearer sk-kayitli-anahtar']);
    // adres değişti, anahtar verilmedi: istek atılmaz
    const moved = (await s.post('/api/ai/test', { base_url: 'https://kotu.example.net/v1' })).json;
    assert.deepEqual([moved.ok, moved.error.code], [false, 'ai_key_required']);
    assert.equal(seen.length, 0);
    const prov = (await s.post('/api/ai/test', { provider: 'anthropic' })).json;
    assert.equal(prov.error.code, 'ai_key_required');
    assert.equal(seen.length, 0);
    // adres değişti ve yeni anahtar verildi: yalnız yeni anahtar gider
    assert.equal((await s.post('/api/ai/test', { base_url: 'https://baska.example.org/v1', api_key: 'sk-yeni' })).json.ok, true);
    assert.deepEqual(seen.pop(), ['https://baska.example.org/v1/models', 'Bearer sk-yeni']);
    assert.equal((await s.post('/api/ai/test', { base_url: 'file:///etc/passwd', api_key: 'x' })).json.error.code, 'ai_config');
    assert.equal(seen.length, 0);
    // ayarlarda adres/sağlayıcı değişirse kayıtlı anahtar düşer
    assert.equal((await s.req('PATCH', '/api/settings', { ai_base_url: 'https://kotu.example.net/v1' })).json.ai_has_key, false);
    assert.equal(app.settings.aiKey(), null);
  } finally { await s.close(); }
});

test('açılış anahtarı süresi dolunca kabul edilmez', async () => {
  const { app } = await makeApp();
  const s = await serve(app, { launchKeyMs: -1 });
  try {
    assert.equal(s.login.status, 401);
    assert.equal(s.cookie, '');
    assert.equal((await s.get('/api/accounts')).status, 401);
  } finally { await s.close(); }
});

test('demo modunda gerçek AI sağlayıcısı seçilse de ağa istek gitmez', async () => {
  const hits = [];
  const app = await createApp({ demo: true, quiet: true, fetch: async (u) => { hits.push(String(u)); return new Response('{}'); } });
  const s = await serve(app);
  try {
    assert.deepEqual((await s.post('/api/ai/test', { provider: 'openai', base_url: 'https://llm.example.com/v1', model: 'm', api_key: 'k' })).json, { ok: true, demo: true });
    await s.req('PATCH', '/api/settings', { ai_provider: 'anthropic', ai_api_key: 'sk-x' });
    const sum = await s.post('/api/ai/summary', { thread_id: 6 });
    assert.equal(sum.status, 200, sum.text);
    assert.equal(sum.json.points.length, 3);
    assert.deepEqual(hits, []);
  } finally { await s.close(); }
});

test('kapanış, süren gönderimi bekler (yeniden başlatmada çift gönderim olmasın)', async () => {
  const { app, backend } = await makeApp();
  let release;
  backend.send = () => new Promise((r) => { release = r; });
  const q = queueSend(app, { account_id: 1, to: ['ali@example.net'], subject: 'Yolda', text: 'x', send_at: Date.now() });
  const tick = app.tick(q.send_at + 1);
  await new Promise((r) => setTimeout(r, 20));
  let closed = false;
  const closing = app.close().then(() => { closed = true; });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(closed, false, 'SMTP sürerken veritabanı kapanmamalı');
  release({ rejected: [] });
  await closing; await tick;
  assert.equal(closed, true);
});

test('açılış bağlantısı gerçek dinlenen adresten kurulur; IPv6 köşeli parantezde', () => {
  assert.equal(originFor({ address: '127.0.0.1', family: 'IPv4', port: 7878 }), 'http://127.0.0.1:7878');
  assert.equal(originFor({ address: '127.0.0.2', family: 'IPv4', port: 8000 }), 'http://127.0.0.2:8000');
  assert.equal(originFor({ address: '::1', family: 'IPv6', port: 7878 }), 'http://[::1]:7878');
});

test('boşluklu klasörden çalışınca da arayüz dosyaları bulunur', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru yol testi '));
  try {
    const root = path.resolve(import.meta.dirname, '../..');
    fs.cpSync(path.join(root, 'src'), path.join(dir, 'src'), { recursive: true });
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    fs.mkdirSync(path.join(dir, 'web'));
    fs.writeFileSync(path.join(dir, 'web', 'index.html'), 'BOSLUKLU-YOL-TAMAM');
    const script = `import { createApp } from './src/app.js'; import { createServer } from './src/server.js';
      const app = await createApp({ quiet: true }); const srv = createServer(app, { port: 0 }); const port = await srv.listen();
      const r = await fetch('http://127.0.0.1:' + port + '/'); console.log(r.status, await r.text()); await srv.close(); await app.close();`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
    assert.equal(out.trim(), '200 BOSLUKLU-YOL-TAMAM');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('büyük klasörde en küçük uid hesabı argüman sınırına takılmaz', () => {
  const big = new Map(Array.from({ length: 300000 }, (_, i) => [i + 5, 1]));
  assert.equal(minOf(big.keys()), 5);
  assert.equal(minOf([].values()), null);
});

test('oturum iptali: çıkış ve parola değişimi var olan tüm çerezleri geçersiz kılar (session_epoch)', async () => {
  const { app } = await makeApp();
  app.settings.setPasswordHash(hashPassword('uzun-bir-parola'));
  const s = await serve(app);
  try {
    const anon = { cookie: '' };
    const other = (await s.post('/api/login', { password: 'uzun-bir-parola' }, anon)).headers.get('set-cookie').split(';')[0];
    assert.equal((await s.get('/api/accounts', { cookie: other })).status, 200);
    // Ortak biçim (Rust motoru da aynısını üretir): `<exp>.<HMAC-SHA256(cookieKey, "session:<exp>:<epoch>") base64url>`.
    const [exp, sig] = s.cookie.split('=')[1].split('.');
    assert.equal(sig, crypto.createHmac('sha256', app.cookieKey).update(`session:${exp}:${app.settings.sessionEpoch()}`).digest('base64url'));
    // Oturumsuz çıkış isteği kimseyi düşürmez.
    assert.equal((await s.post('/api/logout', {}, anon)).status, 200);
    assert.equal((await s.get('/api/accounts', { cookie: other })).status, 200);
    // Çıkış: tek kullanıcılı uygulama, tüm cihazlardan çıkış; tarayıcı eski çerezi saklasa da geçmez.
    await s.post('/api/logout');
    assert.equal((await s.get('/api/accounts')).status, 401);
    assert.equal((await s.get('/api/accounts', { cookie: other })).status, 401);
    // Parola değişimi de eski oturumları düşürür; barındırılan demonun açılıştaki parolası düşürmez.
    const fresh = (await s.post('/api/login', { password: 'uzun-bir-parola' }, anon)).headers.get('set-cookie').split(';')[0];
    app.settings.setPasswordHash(hashPassword('uzun-bir-parola'), { revoke: false });
    assert.equal((await s.get('/api/accounts', { cookie: fresh })).status, 200);
    app.settings.setPasswordHash(hashPassword('baska-uzun-parola'));
    assert.equal((await s.get('/api/accounts', { cookie: fresh })).status, 401);
  } finally { await s.close(); }
});

test('giriş deneme sınırı eşzamanlı isteklerle aşılamaz', async () => {
  const { app } = await makeApp();
  app.settings.setPasswordHash(hashPassword('uzun-bir-parola'));
  const s = await serve(app);
  try {
    // Saldırgan başlıkları hemen, gövdeyi geç gönderir: tüm istekler sınır denetimine gövde okunmadan varır.
    const body = JSON.stringify({ password: 'yanlis' });
    const reqs = Array.from({ length: 20 }, () => {
      const r = http.request(`${s.base}/api/login`, { method: 'POST', agent: false, headers: { origin: s.base, 'content-type': 'application/json', 'content-length': body.length } });
      r.flushHeaders();
      return { r, done: new Promise((ok, no) => { r.on('response', (res) => { res.resume(); ok(res.statusCode); }); r.on('error', no); }) };
    });
    await new Promise((ok) => setTimeout(ok, 200));
    for (const { r } of reqs) r.end(body);
    const codes = await Promise.all(reqs.map((x) => x.done));
    assert.equal(codes.filter((c) => c === 401).length, 5, 'parolası denenen istek sayısı sınırı aşmamalı');
    assert.equal(codes.filter((c) => c === 429).length, 15);
  } finally { await s.close(); }
});
