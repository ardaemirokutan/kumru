/** @jest-environment node */
// Eşleştirme zarfı: HKDF, AES-GCM, HMAC ve Ed25519, Node'un bağımsız uygulamasıyla (crypto.hkdfSync, aes-256-gcm, createHmac, sign) karşılaştırılır.
import crypto from 'node:crypto';
import { accountBody, b64u, fingerprint, localServer, open, pairKey, pairRequest, pairWithServer, parseQr, seal, unb64u, type PairCrypto } from '../src/phone';

const nodeCrypto: PairCrypto = {
  sha256: async (b) => new Uint8Array(crypto.createHash('sha256').update(b).digest()),
  random: (n) => new Uint8Array(crypto.randomBytes(n)),
  gcmSeal: async (k, n, p, a) => { const c = crypto.createCipheriv('aes-256-gcm', k, n); c.setAAD(a); return new Uint8Array(Buffer.concat([c.update(p), c.final(), c.getAuthTag()])); },
  gcmOpen: async (k, n, d, a) => { const c = crypto.createDecipheriv('aes-256-gcm', k, n); c.setAAD(a); c.setAuthTag(d.subarray(d.length - 16)); return new Uint8Array(Buffer.concat([c.update(d.subarray(0, d.length - 16)), c.final()])); },
  ed25519Verify: async (pub, m, sig) => crypto.verify(null, m, crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(pub) }, format: 'jwk' }), sig),
};
const SECRET = new Uint8Array(32).map((_, i) => i * 7);
// Sunucu kimliği (Ed25519): Node anahtar çifti; açık anahtarın ham 32 baytı SPKI DER'in son 32 baytıdır.
const ID = crypto.generateKeyPairSync('ed25519'), ID_PUB = new Uint8Array(ID.publicKey.export({ format: 'der', type: 'spki' }).subarray(12));
const ssign = (...parts: string[]) => b64u(new Uint8Array(crypto.sign(null, Buffer.from(['kumru-pair-v1', ...parts].join('\n')), ID.privateKey)));
const QR = (server = 'http://192.168.1.20:8094') => JSON.stringify({ kumru_pair: 1, server, code: 'K7MZ2QXA', key: b64u(SECRET), id: b64u(ID_PUB) });
const hkdf = (info: string) => new Uint8Array(crypto.hkdfSync('sha256', SECRET, 'kumru-pair-v1', info, 32));

it('pairKey = RFC 5869 HKDF-SHA256', async () => {
  expect(await pairKey(nodeCrypto, SECRET, 'request')).toEqual(hkdf('request'));
  expect(await pairKey(nodeCrypto, SECRET, 'response')).toEqual(hkdf('response'));
});

it('zarf: AAD koda bağlı, açılır; başka kodla açılmaz', async () => {
  const k = hkdf('request');
  const z = await seal(nodeCrypto, k, 'K7MZ2QXA', { a: 1 });
  expect(unb64u(z.nonce)).toHaveLength(12);
  expect(await open(nodeCrypto, k, 'K7MZ2QXA', z)).toEqual({ a: 1 });
  await expect(open(nodeCrypto, k, 'K7MZ2QXB', z)).rejects.toThrow();
});

it('QR ayrıştırma', () => {
  const ok = QR().replace('K7MZ2QXA', 'k7mz2qxa');
  expect(parseQr(ok)).toEqual({ server: 'http://192.168.1.20:8094', code: 'K7MZ2QXA', key: SECRET, id: ID_PUB });
  for (const bad of ['x', '{}', ok.replace('http://', 'javascript:'), ok.replace('8094"', '8094/yol"'), JSON.stringify({ kumru_pair: 1, server: 'http://a', code: 'K7MZ2QXA', key: 'kısa' }),
    JSON.stringify({ ...JSON.parse(ok), id: undefined }), QR('http://kumru.example.com:8094'), QR('https://203.0.113.9')]) expect(parseQr(bad)).toBeNull();
});

it('QR sunucu adresi yalnız yerel ağ (Rust push::local_origin ile aynı liste)', () => {
  for (const ok of ['http://192.168.1.20:8094', 'http://10.0.0.5', 'https://172.16.3.4:1', 'http://169.254.1.1', 'http://127.0.0.1:7878', 'http://[fd12::1]:80', 'http://[fe80::1]', 'http://[::1]:9', 'http://kumru.local:8094'])
    expect([ok, localServer(ok)]).toEqual([ok, true]);
  for (const bad of ['http://kumru.example.com', 'https://203.0.113.9:8094', 'http://172.32.0.1', 'http://[2001:db8::1]', 'http://.local', 'http://local', 'ftp://192.168.1.2', 'http://8.8.8.8',
    'http://010.0.0.1', 'http://192.168.1.256', 'http://[fc::1]', 'http://192.168.1.2@evil.example.com', 'http://192.168.1.2.evil.example.com'])
    expect([bad, localServer(bad)]).toEqual([bad, false]);
});

it('parmak izi: açık anahtarın ilk 10 baytı, 4lü gruplar', () => {
  expect(fingerprint(new Uint8Array(32).map((_, i) => i * 17))).toBe('0011 2233 4455 6677 8899');
});

it('pairWithServer: sunucu gibi davranan sahte uçla uçtan uca', async () => {
  const qr = parseQr(QR())!;
  let seen: any, sig = ssign('pair', 'K7MZ2QXA', '9f2c');
  (globalThis as any).fetch = async (url: string, init: any) => {
    const b = JSON.parse(init.body);
    seen = { url, body: b, inner: await open(nodeCrypto, hkdf('request'), 'K7MZ2QXA', b.sealed) };
    const sealed = await seal(nodeCrypto, hkdf('response'), 'K7MZ2QXA', { device_secret: 'gizli', accounts: [{ ok: true, account_id: 3, created: true }], ai: null });
    return { ok: true, status: 200, json: async () => ({ device_id: '9f2c', summary: { ok: 1, failed: 0 }, server_id: b64u(ID_PUB), sig, sealed }) };
  };
  const acc = accountBody({ provider: 'gmail', email: 'ad@example.com', username: 'ad@example.com', name: '' }, 'uygulama-sifresi');
  const r = await pairWithServer({ qr, crypto: nodeCrypto, expoToken: 'ExponentPushToken[abc]', name: 'iPhone', privacy: 'minimal', accounts: [acc] });
  expect(seen.url).toBe('http://192.168.1.20:8094/api/pair');
  expect(seen.body).toMatchObject({ code: 'K7MZ2QXA', expo_token: 'ExponentPushToken[abc]', name: 'iPhone', privacy: 'minimal' });
  expect(seen.body.accounts).toBeUndefined();   // hassas alan düz gövdede yok
  expect(seen.inner).toEqual({ credentials_consent: true, accounts: [{ provider: 'gmail', email: 'ad@example.com', password: 'uygulama-sifresi' }] });
  expect(r.pairing).toEqual({ server: 'http://192.168.1.20:8094', device_id: '9f2c', device_secret: 'gizli', privacy: 'minimal', server_id: b64u(ID_PUB) });
  expect(r.accounts[0].ok).toBe(true);
  // Başka anahtarla imza ya da başka koda/cihaza ait imza: eşleşme reddedilir (QR'daki kimlik bağlıdır).
  for (const s of [ssign('pair', 'K7MZ2QXA', 'baska'), b64u(new Uint8Array(64)), undefined]) {
    sig = s as string;
    await expect(pairWithServer({ qr, crypto: nodeCrypto, expoToken: 'ExponentPushToken[abc]', name: 'iPhone', privacy: 'minimal', accounts: [] })).rejects.toMatchObject({ code: 'bad_server_sig' });
  }
});

it('pairRequest: HMAC imzası Node createHmac ile aynı; gövde cihaz anahtarıyla zarfta; yanıt imzası doğrulanır', async () => {
  const p = { server: 'http://192.168.1.20:8094', device_id: '9f2c', device_secret: 'cihaz-sirri-43-karakter-uydurma-0123456789a', privacy: 'minimal' as const, server_id: b64u(ID_PUB) };
  let seen: any, respSig: (n: string, m: string) => string | undefined = (n, m) => ssign('resp', m, n);
  (globalThis as any).fetch = async (url: string, init: any) => {
    const [, dev, ts, nonce, sig] = /^Kumru-HMAC ([^.]+)\.(\d+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(init.headers.Authorization)!;
    const text = init.body ?? '';
    const want = crypto.createHmac('sha256', p.device_secret).update([init.method, '/api/pair', ts, nonce, crypto.createHash('sha256').update(text).digest('hex')].join('\n')).digest('base64url');
    const dk = new Uint8Array(crypto.hkdfSync('sha256', Buffer.from(p.device_secret), 'kumru-pair-v1', 'device', 32));
    seen = { url, dev, ts: Number(ts), nonce, sigOk: sig === want, inner: text ? await open(nodeCrypto, dk, nonce, JSON.parse(text).sealed) : null, plain: text };
    return { ok: true, status: 200, json: async () => ({ ok: true, sig: respSig(nonce, init.method) }) };
  };
  await pairRequest(nodeCrypto, p, 'PATCH', { expo_token: 'ExponentPushToken[yeni]' });
  expect(seen).toMatchObject({ url: 'http://192.168.1.20:8094/api/pair', dev: '9f2c', sigOk: true, inner: { expo_token: 'ExponentPushToken[yeni]' } });
  expect(seen.plain).not.toContain('ExponentPushToken');   // belirteç düz gövdede yok
  expect(Math.abs(seen.ts - Date.now())).toBeLessThan(5000);
  const first = seen.nonce;
  await pairRequest(nodeCrypto, p, 'DELETE');
  expect(seen).toMatchObject({ sigOk: true, inner: null, plain: '' });
  expect(seen.nonce).not.toBe(first);   // her istekte yeni nonce
  // Yanıt imzası yoksa ya da başka isteğe aitse reddedilir; sunucu kimliği saklanmamış eski eşleşme istek atmaz.
  for (const f of [() => undefined, (n: string) => ssign('resp', 'PATCH', n), (_n: string, m: string) => ssign('resp', m, 'baska-nonce-000000')]) {
    respSig = f;
    await expect(pairRequest(nodeCrypto, p, 'DELETE')).rejects.toMatchObject({ code: 'bad_server_sig' });
  }
  seen = null;
  await expect(pairRequest(nodeCrypto, { ...p, server_id: undefined }, 'DELETE')).rejects.toMatchObject({ code: 'unauthorized' });
  expect(seen).toBeNull();
});
