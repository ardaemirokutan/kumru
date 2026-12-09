/** @jest-environment node */
// Eşleştirme zarfı: HKDF ve AES-GCM, Node'un bağımsız uygulamasıyla (crypto.hkdfSync, aes-256-gcm) karşılaştırılır.
import crypto from 'node:crypto';
import { accountBody, b64u, open, pairKey, pairWithServer, parseQr, seal, unb64u, type PairCrypto } from '../src/phone';

const nodeCrypto: PairCrypto = {
  sha256: async (b) => new Uint8Array(crypto.createHash('sha256').update(b).digest()),
  random: (n) => new Uint8Array(crypto.randomBytes(n)),
  gcmSeal: async (k, n, p, a) => { const c = crypto.createCipheriv('aes-256-gcm', k, n); c.setAAD(a); return new Uint8Array(Buffer.concat([c.update(p), c.final(), c.getAuthTag()])); },
  gcmOpen: async (k, n, d, a) => { const c = crypto.createDecipheriv('aes-256-gcm', k, n); c.setAAD(a); c.setAuthTag(d.subarray(d.length - 16)); return new Uint8Array(Buffer.concat([c.update(d.subarray(0, d.length - 16)), c.final()])); },
};
const SECRET = new Uint8Array(32).map((_, i) => i * 7);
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
  const ok = JSON.stringify({ kumru_pair: 1, server: 'http://192.168.1.20:8094', code: 'k7mz2qxa', key: b64u(SECRET) });
  expect(parseQr(ok)).toEqual({ server: 'http://192.168.1.20:8094', code: 'K7MZ2QXA', key: SECRET });
  for (const bad of ['x', '{}', ok.replace('http://', 'javascript:'), ok.replace('8094"', '8094/yol"'), JSON.stringify({ kumru_pair: 1, server: 'http://a', code: 'K7MZ2QXA', key: 'kısa' })]) expect(parseQr(bad)).toBeNull();
});

it('pairWithServer: sunucu gibi davranan sahte uçla uçtan uca', async () => {
  const qr = parseQr(JSON.stringify({ kumru_pair: 1, server: 'http://192.168.1.20:8094', code: 'K7MZ2QXA', key: b64u(SECRET) }))!;
  let seen: any;
  (globalThis as any).fetch = async (url: string, init: any) => {
    const b = JSON.parse(init.body);
    seen = { url, body: b, inner: await open(nodeCrypto, hkdf('request'), 'K7MZ2QXA', b.sealed) };
    const sealed = await seal(nodeCrypto, hkdf('response'), 'K7MZ2QXA', { device_secret: 'gizli', accounts: [{ ok: true, account_id: 3, created: true }], ai: null });
    return { ok: true, status: 200, json: async () => ({ device_id: '9f2c', summary: { ok: 1, failed: 0 }, sealed }) };
  };
  const acc = accountBody({ provider: 'gmail', email: 'ad@example.com', username: 'ad@example.com', name: '' }, 'uygulama-sifresi');
  const r = await pairWithServer({ qr, crypto: nodeCrypto, expoToken: 'ExponentPushToken[abc]', name: 'iPhone', privacy: 'minimal', accounts: [acc] });
  expect(seen.url).toBe('http://192.168.1.20:8094/api/pair');
  expect(seen.body).toMatchObject({ code: 'K7MZ2QXA', expo_token: 'ExponentPushToken[abc]', name: 'iPhone', privacy: 'minimal' });
  expect(seen.body.accounts).toBeUndefined();   // hassas alan düz gövdede yok
  expect(seen.inner).toEqual({ credentials_consent: true, accounts: [{ provider: 'gmail', email: 'ad@example.com', password: 'uygulama-sifresi' }] });
  expect(r.pairing).toEqual({ server: 'http://192.168.1.20:8094', device_id: '9f2c', device_secret: 'gizli', privacy: 'minimal' });
  expect(r.accounts[0].ok).toBe(true);
});
