// Google ile tek tuş giriş (hazır istemci kimliği, mobil PKCE kod değişimi) ve gönderen profil resimleri (/api/avatar).
// Ağ yok: app.fetch sahtesi Google uçlarını, avatarRequest sahtesi görsel sunucularını, resolveTxt sahtesi DNS'i yanıtlar. Kimlikler uydurmadır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { insertAccount } from '../../src/accounts.js';
import { ENDPOINTS, loadGoogleDefault } from '../../src/oauth.js';
import { PEOPLE, safeSvg, bimiLocation, logoDomain, sniff } from '../../src/avatar.js';
import { makeApp, serve } from './helpers.js';

const GO = ENDPOINTS.google;
const IOS = '123456-abcdef.apps.googleusercontent.com', REDIRECT = 'com.googleusercontent.apps.123456-abcdef:/oauth2redirect';
const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(16)]);
const SVG = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Logo</title><rect width="10" height="10" fill="url(#g)"/></svg>';
const jwt = (claims) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.imza`;
const probeOk = async () => ({ ok: true, imap: { ok: true }, smtp: { ok: true }, is_gmail: true });

/** handler(url, init) -> [durum, gövde]; çağrılar f.calls. */
function fakeFetch(handler) {
  const f = async (url, init = {}) => {
    const call = { url: String(url), params: Object.fromEntries(new URLSearchParams(typeof init.body === 'string' ? init.body : '')), init };
    f.calls.push(call);
    const [status, body] = await handler(call.url, call);
    return { ok: status < 400, status, json: async () => body };
  };
  f.calls = [];
  return f;
}
const tokenOk = (claims = { aud: IOS, email: 'ben.google@example.com', email_verified: true, name: 'Ben' }) =>
  [200, { access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 3600, id_token: jwt(claims) }];

test('hazır istemci kimliği: ortam, sonra veri klasöründeki oauth.json; ayar girilmişse o önce gelir', async () => {
  assert.equal(loadGoogleDefault({}, {}), null);
  assert.deepEqual(loadGoogleDefault({}, { KUMRU_GOOGLE_CLIENT_ID: 'masa.apps.googleusercontent.com', KUMRU_GOOGLE_CLIENT_SECRET: 'S' }), { client_id: 'masa.apps.googleusercontent.com', client_secret: 'S' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-oauthjson-'));
  fs.writeFileSync(path.join(dir, 'oauth.json'), JSON.stringify({ google: { client_id: 'dosya.apps.googleusercontent.com' } }));
  assert.deepEqual(loadGoogleDefault({ dataDir: dir }, {}), { client_id: 'dosya.apps.googleusercontent.com' });
  assert.equal(loadGoogleDefault({}, { KUMRU_GOOGLE_CLIENT_ID: 'bad id' }), null);

  const fetch = fakeFetch(() => tokenOk());
  const { app } = await makeApp({ fetch, googleDefault: { client_id: 'masa.apps.googleusercontent.com', client_secret: 'MASA-SIR' } });
  const s = await serve(app);
  const st = (await s.get('/api/oauth/status')).json.google;
  assert.equal(st.available, true);
  const start = (await s.post('/api/oauth/google/start', { email: 'yeni@example.com' })).json;
  assert.match(start.auth_url, /client_id=masa\.apps/);
  assert.equal(new URL(start.auth_url).searchParams.get('scope'), GO.scope);
  assert.match(GO.scope, /^https:\/\/mail\.google\.com\/ openid email .*contacts\.readonly .*contacts\.other\.readonly$/);
  // Sır yanıtlarda ve ayarlarda görünmez.
  assert.doesNotMatch(JSON.stringify((await s.get('/api/settings')).json), /MASA-SIR/);
  await s.req('PATCH', '/api/settings', { oauth_google_client_id: 'kendi.apps.googleusercontent.com' });
  assert.match((await s.post('/api/oauth/google/start', { email: 'yeni2@example.com' })).json.auth_url, /client_id=kendi\.apps/);
  await s.close();
});

test('mobil kod değişimi: hesap XOAUTH2 ile eklenir, yenileme iOS istemcisiyle ve sırsız yapılır', async () => {
  const fetch = fakeFetch((url) => (url === GO.token ? tokenOk() : [404, {}]));
  const probed = [];
  const { app } = await makeApp({ fetch, testConnection: async (c) => { probed.push(c); return probeOk(); }, googleDefault: { client_id: 'masa.apps.googleusercontent.com', client_secret: 'MASA-SIR' } });
  const s = await serve(app);
  const body = { code: 'KOD-1', code_verifier: 'v'.repeat(43), redirect_uri: REDIRECT, client_id: IOS };
  const r = await s.post('/api/oauth/google/exchange', body);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state, 'done');
  assert.equal(r.json.account.email, 'ben.google@example.com');
  assert.equal(r.json.account.auth, 'oauth');
  assert.equal(probed[0].accessToken, 'AT-1');
  const call = fetch.calls.find((c) => c.url === GO.token);
  assert.deepEqual(call.params, { grant_type: 'authorization_code', code: 'KOD-1', code_verifier: 'v'.repeat(43), redirect_uri: REDIRECT, client_id: IOS });
  assert.doesNotMatch(JSON.stringify(r.json), /RT-1|AT-1|KOD-1/);
  // Yenileme: hesabın yetkilendirildiği istemci (iOS), sır yok.
  const id = r.json.account.id;
  await app.oauth.accessToken(id, { force: true });
  const ref = fetch.calls.filter((c) => c.params.grant_type === 'refresh_token').pop();
  assert.equal(ref.params.client_id, IOS);
  assert.equal(ref.params.client_secret, undefined);
  // Aynı adres ikinci kez eklenmez; yeniden giriş account_id ile.
  assert.equal((await s.post('/api/oauth/google/exchange', body)).status, 409);
  const re = await s.post('/api/oauth/google/exchange', { ...body, account_id: id });
  assert.equal(re.json.state, 'done');
  assert.equal(re.json.reauthorized, true);
  // Hesap silinince istemci kaydı da gider.
  await s.req('DELETE', `/api/accounts/${id}`);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM settings WHERE key LIKE 'oauth_client:%'").get().n, 0);
  await s.close();
});

test('mobil kod değişimi: doğrulamalar (şema, aud, adres uyuşmazlığı, demo)', async () => {
  let claims = { aud: 'baska.apps.googleusercontent.com', email: 'x@example.com' };
  const fetch = fakeFetch(() => tokenOk(claims));
  const { app } = await makeApp({ fetch, testConnection: probeOk });
  const s = await serve(app);
  const body = { code: 'K', code_verifier: 'v'.repeat(43), redirect_uri: REDIRECT, client_id: IOS };
  assert.equal((await s.post('/api/oauth/google/exchange', { ...body, redirect_uri: 'com.googleusercontent.apps.999-zzz:/oauth2redirect' })).status, 400);
  assert.equal((await s.post('/api/oauth/google/exchange', { ...body, redirect_uri: 'https://kotu.example/cb' })).status, 400);
  assert.equal((await s.post('/api/oauth/google/exchange', { ...body, client_id: 'kotu' })).status, 400);
  assert.equal((await s.post('/api/oauth/google/exchange', { ...body, code_verifier: 'kisa' })).status, 400);
  assert.equal(fetch.calls.length, 0, 'geçersiz istekte Google\'a gidilmez');
  const aud = await s.post('/api/oauth/google/exchange', body);
  assert.equal(aud.status, 502);
  assert.equal(aud.json.error.code, 'oauth_failed');
  claims = { aud: IOS, email: 'baska@example.com', email_verified: true };
  const reauth = await s.post('/api/oauth/google/exchange', { ...body, account_id: insertAccount(app, { name: 'G', email: 'g@example.com', provider: 'gmail', imap_host: 'imap.gmail.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.gmail.com', smtp_port: 465, smtp_security: 'tls', username: 'g@example.com', password: 'p' }) });
  assert.equal(reauth.status, 409);
  assert.equal(reauth.json.error.code, 'account_mismatch');
  await s.close();
  const demo = await makeApp({ demo: true });
  const d = await serve(demo.app);
  assert.equal((await d.post('/api/oauth/google/exchange', body)).json.error.reason, 'demo');
  await d.close();
});

test('saf işlevler: güvenli SVG, BIMI kaydı, logo alanı, tür koklama', () => {
  assert.ok(safeSvg(SVG));
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"></svg>', '<svg><image href="https://iz.example/p.png"/></svg>',
    '<svg><rect fill="url(https://iz.example/a)"/></svg>', '<!DOCTYPE svg [<!ENTITY a "b">]><svg></svg>', '<svg><foreignObject/></svg>',
    '<svg><style>@import "https://x.example/a.css";</style></svg>', '<svg><use xlink:href="#a"/></svg>', `<svg>${'a'.repeat(33000)}</svg>`, '<html></html>']) {
    assert.equal(safeSvg(bad), false, bad.slice(0, 40));
  }
  assert.equal(bimiLocation([['v=BIMI1; l=https://bimi.example/logo.svg; a=']]), 'https://bimi.example/logo.svg');
  assert.equal(bimiLocation([['v=BIMI1; l=http://bimi.example/logo.svg']]), null);
  assert.equal(bimiLocation([['v=spf1 -all'], ['v=BIMI1;', ' l=https://b.example/l.svg']]), 'https://b.example/l.svg');
  assert.equal(logoDomain('a@sirket.example'), 'sirket.example');
  for (const e of ['a@gmail.com', 'a@hotmail.com.tr', 'a@yahoo.co.uk', 'a@127.0.0.1', 'a@[::1]', 'a@localhost', 'a@example.com']) assert.equal(logoDomain(e), null, e);
  assert.equal(sniff(PNG), 'image/png');
  assert.equal(sniff(Buffer.from(SVG)), null);
  assert.equal(sniff(Buffer.from([0, 0, 1, 0, 1])), 'image/x-icon');
});

/** Google hesabı bağlı uygulama: People API sahtesi + görsel/DNS sahteleri. */
async function avatarApp({ people = {}, images = {}, txt = {}, extra = {} } = {}) {
  const fetch = fakeFetch((url) => {
    if (url === GO.token) return [200, { access_token: 'AT-P', expires_in: 3600 }];
    const page = Object.entries(people).find(([k]) => url === k);
    return page ? [200, page[1]] : [403, { error: { status: 'PERMISSION_DENIED' } }];
  });
  const fetched = [];
  const avatarRequest = async (url, opts) => {
    fetched.push(url);
    assert.equal(opts.noRedirect, true);
    const v = images[url];
    if (!v) return { status: 404, headers: {}, body: Buffer.alloc(0) };
    if (v.location) return { status: 302, headers: { location: v.location }, body: Buffer.alloc(0) };
    return { status: 200, headers: {}, body: Buffer.from(v) };
  };
  const dns = [];
  const resolveTxt = async (n) => { dns.push(n); if (!txt[n]) throw Object.assign(new Error('yok'), { code: 'ENOTFOUND' }); return txt[n]; };
  const { app } = await makeApp({ fetch, avatarRequest, resolveTxt, ...extra });
  const gid = insertAccount(app, { name: 'G', email: 'ben@gmail.example', provider: 'gmail', imap_host: 'imap.gmail.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.gmail.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@gmail.example', password: 'RT-G', auth: 'oauth' });
  app.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(`oauth_client:${gid}`, JSON.stringify(IOS));
  const s = await serve(app);
  return { app, s, fetch, fetched, dns };
}

test('avatar: Google kişileri (connections + otherContacts, sayfalı), önbellek, ayarla kapatma', async () => {
  const photo = 'https://lh3.googleusercontent.com/a/kisi1';
  const people = {
    [PEOPLE.connections]: { connections: [{ emailAddresses: [{ value: 'Kisi@Firma.example' }], photos: [{ url: photo }] }, { emailAddresses: [{ value: 'varsayilan@firma.example' }], photos: [{ url: 'https://lh3.googleusercontent.com/d', default: true }] }], nextPageToken: 'S2' },
    [`${PEOPLE.connections}&pageToken=S2`]: { connections: [{ emailAddresses: [{ value: 'iki@firma.example' }], photos: [{ url: photo }] }] },
    [PEOPLE.other]: { otherContacts: [{ emailAddresses: [{ value: 'diger@firma.example' }], photos: [{ url: 'https://kotu.example/p.png' }] }] },
  };
  const { app, s, fetch, fetched, dns } = await avatarApp({ people, images: { [photo]: PNG } });
  const r = await s.get('/api/avatar?email=kisi@firma.example');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  const peopleCall = fetch.calls.find((c) => c.url === PEOPLE.connections);
  assert.equal(peopleCall.init.headers.authorization, 'Bearer AT-P');
  assert.equal((await s.get('/api/avatar?email=iki@firma.example')).status, 200, 'ikinci sayfa');
  const before = fetched.length, peopleCalls = fetch.calls.length;
  assert.equal((await s.get('/api/avatar?email=kisi@firma.example')).status, 200);
  assert.equal(fetched.length, before, 'önbellekten');
  assert.equal(fetch.calls.length, peopleCalls, 'kişi listesi yeniden çekilmez');
  // Varsayılan (baş harfli) Google fotoğrafı ve googleusercontent dışı adres kullanılmaz; logo da yok (DNS + simge 404) -> 404.
  assert.equal((await s.get('/api/avatar?email=varsayilan@firma.example')).status, 404);
  assert.equal((await s.get('/api/avatar?email=diger@firma.example')).status, 404);
  assert.ok(!fetched.includes('https://kotu.example/p.png'));
  // Kapatılınca People API'ye ve Google'a gidilmez.
  await s.req('PATCH', '/api/settings', { avatar_contacts: false, avatar_logos: false });
  const n = fetch.calls.length, d = dns.length;
  assert.equal((await s.get('/api/avatar?email=yeni@firma.example')).status, 404);
  assert.equal(fetch.calls.length, n);
  assert.equal(dns.length, d);
  assert.equal((await s.get('/api/avatar?email=kotu')).status, 400);
  const set = (await s.get('/api/settings')).json;
  assert.deepEqual([set.avatar_contacts, set.avatar_logos, set.avatar_logos_notice], [false, false, false]);
  await s.close();
  assert.ok(app);
});

test('avatar: şirket logosu BIMI (yalnız https, güvenli SVG), yoksa simge; kişisel alanlara istek yok; diskte önbellek', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-avatar-'));
  const { s, fetched, dns } = await avatarApp({
    extra: { dataDir: data },
    txt: { 'default._bimi.bimi.example': [['v=BIMI1; l=https://bimi.example/logo.svg']], 'default._bimi.kotusvg.example': [['v=BIMI1; l=https://kotusvg.example/l.svg']],
      'default._bimi.httpli.example': [['v=BIMI1; l=http://httpli.example/l.svg']] },
    images: { 'https://bimi.example/logo.svg': SVG, 'https://kotusvg.example/l.svg': '<svg onload="x()"></svg>', 'https://kotusvg.example/apple-touch-icon.png': PNG,
      'https://yonlen.example/apple-touch-icon.png': { location: 'http://yonlen.example/i.png' }, 'https://yonlen.example/favicon.ico': { location: 'https://www.yonlen.example/favicon.ico' },
      'https://www.yonlen.example/favicon.ico': Buffer.from([0, 0, 1, 0, 9, 9]) },
  });
  const b = await s.get('/api/avatar?email=haber@bimi.example');
  assert.equal(b.status, 200, b.text);
  assert.equal(b.headers.get('content-type'), 'image/svg+xml');
  assert.match(b.headers.get('content-security-policy'), /default-src 'none'.*sandbox/);
  assert.equal(b.text, SVG);
  // Aynı alan başka adres: diskteki önbellekten.
  const files = fs.readdirSync(path.join(data, 'avatars'));
  assert.ok(files.length >= 1);
  assert.match(fs.readFileSync(path.join(data, 'avatars', files[0])).toString('latin1').split('\n')[0], /^KAV1 (image\/svg\+xml|-) \d+$/);
  const n = fetched.length;
  assert.equal((await s.get('/api/avatar?email=baska@bimi.example')).status, 200);
  assert.equal(fetched.length, n);
  // Güvensiz SVG atlanır, simgeye düşülür.
  const k = await s.get('/api/avatar?email=a@kotusvg.example');
  assert.equal(k.headers.get('content-type'), 'image/png');
  // http BIMI adresine gidilmez; http'ye yönlendirme izlenmez, https yönlendirmesi izlenir.
  assert.equal((await s.get('/api/avatar?email=a@httpli.example')).status, 404);
  assert.ok(!fetched.some((u) => u.startsWith('http://')));
  const y = await s.get('/api/avatar?email=a@yonlen.example');
  assert.equal(y.headers.get('content-type'), 'image/x-icon');
  // Kişisel posta alanı: DNS ve simge isteği yok.
  const d = dns.length, f = fetched.length;
  assert.equal((await s.get('/api/avatar?email=biri@gmail.com')).status, 404);
  assert.equal(dns.length, d);
  assert.equal(fetched.length, f);
  await s.close();
});

test('avatar: demo kipinde ağ yok, her zaman 404', async () => {
  const resolveTxt = async () => { throw new Error('ağ'); };
  const { app } = await makeApp({ demo: true, resolveTxt, avatarRequest: async () => { throw new Error('ağ'); } });
  const s = await serve(app);
  assert.equal((await s.get('/api/avatar?email=a@sirket.example')).status, 404);
  await s.close();
});
