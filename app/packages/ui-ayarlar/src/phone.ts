// Telefonun verdiği yetenekler (app/mobile/telefon.ts uygular; masaüstünde yok) + ev sunucusuyla eşleştirme
// zarfı (docs/API.md §18.2): K = HKDF-SHA256(QR sırrı, "kumru-pair-v1", "request"|"response"), AES-256-GCM, AAD = kod.
// AES ve SHA-256 yerel (expo-crypto); HMAC/HKDF burada SHA-256 üzerine kurulu (birkaç satır, paket eklenmedi).
import type { ComponentType } from 'react';

export type GoogleCode = { code: string; code_verifier: string; redirect_uri: string; client_id: string };
export type Privacy = 'sender_subject' | 'minimal';
export type Pairing = { server: string; device_id: string; device_secret: string; privacy: Privacy };
export interface PairCrypto {
  sha256(b: Uint8Array): Promise<Uint8Array>;
  random(n: number): Uint8Array;
  /** AES-256-GCM: şifreli metin + 16 bayt etiket. */
  gcmSeal(key: Uint8Array, nonce: Uint8Array, plain: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
  /** Etiket tutmazsa hata fırlatır. */
  gcmOpen(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
}
export interface PhoneKit {
  name: string;   // cihaz adı, sunucudaki cihaz listesinde görünür
  /** Google iOS istemcisiyle PKCE kodu alır (kullanıcı vazgeçerse null). */
  googleSignIn?: () => Promise<GoogleCode | null>;
  /** OpenRouter PKCE kodu (kullanıcı vazgeçerse null). */
  openRouterSignIn?: () => Promise<{ code: string; code_verifier: string } | null>;
  pair?: {
    Scanner: ComponentType<{ onScan: (data: string) => void }>;
    camera(): Promise<boolean>;            // kamera izni
    pushToken(): Promise<string | null>;   // bildirim izni + Expo belirteci; izin yoksa null
    load(): Pairing | null;                // güvenli depo
    save(p: Pairing | null): void;
    crypto: PairCrypto;
  };
}

const te = { encode: (x: string) => new TextEncoder().encode(x) };   // modül yüklenirken değil (jsdom'da TextEncoder yok)
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
export function b64u(b: Uint8Array) { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
export function unb64u(s: string) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('base64url değil');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmac(c: PairCrypto, key: Uint8Array, msg: Uint8Array) {
  if (key.length > 64) throw new Error('HMAC anahtarı 64 baytı aşamaz');   // burada en çok 32 bayt
  const k = new Uint8Array(64); k.set(key);
  return c.sha256(cat(k.map((x) => x ^ 0x5c), await c.sha256(cat(k.map((x) => x ^ 0x36), msg))));
}
/** RFC 5869 HKDF-SHA256, 32 bayt (tek blok). Rust: kumru_core::push::pair_key. */
export async function pairKey(c: PairCrypto, secret: Uint8Array, info: 'request' | 'response') {
  return hmac(c, await hmac(c, te.encode('kumru-pair-v1'), secret), cat(te.encode(info), Uint8Array.of(1)));
}
export async function seal(c: PairCrypto, key: Uint8Array, code: string, plain: unknown) {
  const nonce = c.random(12);
  return { nonce: b64u(nonce), data: b64u(await c.gcmSeal(key, nonce, te.encode(JSON.stringify(plain)), te.encode(code))) };
}
export async function open(c: PairCrypto, key: Uint8Array, code: string, s: { nonce: string; data: string }) {
  return JSON.parse(new TextDecoder().decode(await c.gcmOpen(key, unb64u(s.nonce), unb64u(s.data), te.encode(code))));
}

export type Qr = { server: string; code: string; key: Uint8Array };
/** QR metni: {"kumru_pair":1,"server":"http://192.168.1.20:8094","code":"K7MZ2QXA","key":"<32 bayt base64url>"}. Geçersizse null. */
export function parseQr(text: string): Qr | null {
  try {
    const j = JSON.parse(text);
    if (j?.kumru_pair !== 1 || typeof j.server !== 'string' || typeof j.code !== 'string' || typeof j.key !== 'string') return null;
    if (!/^https?:\/\/[^\s/?#@]+$/.test(j.server) || !/^[A-Za-z0-9]{8}$/.test(j.code)) return null;
    const key = unb64u(j.key);
    return key.length === 32 ? { server: j.server, code: j.code.toUpperCase(), key } : null;
  } catch { return null; }
}

export type PairError = Error & { code: string; status?: number };
const fail = (code: string, message: string, status?: number): PairError => Object.assign(new Error(message), { code, status });

async function call(url: string, init: RequestInit, ms: number) {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { ...init, signal: ac.signal, headers: { 'Content-Type': 'application/json', ...(init.headers as any) } });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw fail(d?.error?.code || 'internal', d?.error?.message || `HTTP ${r.status}`, r.status);
    return d;
  } catch (e: any) { throw e?.code ? e : fail('unreachable', String(e?.message || e)); }
  finally { clearTimeout(tm); }
}

export type AccountBody = Record<string, unknown>;
/** POST {server}/api/pair. Hesaplar ve onay her zaman zarfta gider; yanıt zarfı açılır. */
export async function pairWithServer(o: { qr: Qr; crypto: PairCrypto; expoToken: string; name: string; privacy: Privacy; accounts: AccountBody[] }) {
  const { qr, crypto: c } = o;
  const inner = { credentials_consent: o.accounts.length > 0, accounts: o.accounts };
  const body = { code: qr.code, expo_token: o.expoToken, name: o.name, privacy: o.privacy, sealed: await seal(c, await pairKey(c, qr.key, 'request'), qr.code, inner) };
  // Sunucu her hesabı IMAP/SMTP ile sınar: hesap başına ~20 sn pay.
  const r = await call(`${qr.server}/api/pair`, { method: 'POST', body: JSON.stringify(body) }, 30000 + o.accounts.length * 20000);
  const z = await open(c, await pairKey(c, qr.key, 'response'), qr.code, r.sealed).catch(() => { throw fail('bad_sealed', 'yanıt zarfı çözülemedi'); });
  if (typeof z?.device_secret !== 'string' || typeof r.device_id !== 'string') throw fail('bad_sealed', 'yanıt eksik');
  const pairing: Pairing = { server: qr.server, device_id: r.device_id, device_secret: z.device_secret, privacy: o.privacy };
  return { pairing, accounts: (z.accounts || []) as { ok: boolean; account_id?: number; error?: { code: string; message: string } }[] };
}
/** PATCH / DELETE {server}/api/pair (Bearer cihaz sırrı). */
export function pairRequest(p: Pairing, method: 'PATCH' | 'DELETE', body?: object) {
  return call(`${p.server}/api/pair`, { method, headers: { Authorization: `Bearer ${p.device_secret}` }, body: body ? JSON.stringify(body) : undefined }, 15000);
}

/** Telefonun hesabını POST /api/accounts gövdesine çevirir (şifre motordan geri okunamaz: kullanıcı yeniden girer). */
export function accountBody(a: any, password: string): AccountBody {
  const b: AccountBody = { provider: a.provider, email: a.email, password, name: a.name || undefined };
  if (a.username && a.username !== a.email) b.username = a.username;
  if (a.provider === 'other') { b.imap = a.imap; b.smtp = a.smtp; }
  return b;
}
