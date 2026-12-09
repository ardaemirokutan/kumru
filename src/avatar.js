// Gönderen profil resimleri (GET /api/avatar). İki kaynak, ikisi de Ayarlar'dan ayrı kapatılır (SPEC "Profil resimleri"):
//  1. Google kişileri: bağlı Google OAuth hesabının People API'sinden (connections + otherContacts) e-posta -> fotoğraf.
//  2. Şirket logosu: gönderenin alan adının BIMI kaydı (DNS TXT default._bimi.<alan>, l= SVG), yoksa alanın kendi simgesi.
// Kişisel posta alanlarına (gmail.com vb.) ve toplu gönderim servislerine logo isteği atılmaz. Her dış istek: yalnız https,
// özel/yerel adres yok (net-guard), en çok 3 yönlendirme (her adım yeniden denetlenir), boyut ve süre sınırı.
// Önbellek: veri klasöründe avatars/<sha256(anahtar)>, biçim "KAV1 <tür|-> <ms>\n<bayt>" (Rust motoru aynısını okur/yazar).
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http-error.js';
import { safeRequest } from './net-guard.js';
import { EMAIL } from './accounts.js';

export const PEOPLE = {
  connections: 'https://people.googleapis.com/v1/people/me/connections?personFields=emailAddresses,photos&pageSize=1000',
  other: 'https://people.googleapis.com/v1/otherContacts?readMask=emailAddresses,photos&pageSize=1000',
};
const HIT_MS = 7 * 24 * 3600 * 1000, MISS_MS = 24 * 3600 * 1000, CONTACTS_MS = 24 * 3600 * 1000;
const MAX_PAGES = 10, IMG_MAX = 256 * 1024, SVG_MAX = 32 * 1024;
export const PERSONAL = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'yandex.com', 'yandex.ru', 'mail.ru', 'zoho.com', 'tutanota.com', 'fastmail.com',
  'hey.com', 'qq.com', '163.com', 'mynet.com', 'windowslive.com', 'rocketmail.com',
  // toplu gönderim / izleme servisleri (logo gönderenin değil servisin) ve belge alanları
  'sendgrid.net', 'mailchimpapp.com', 'mcsv.net', 'amazonses.com', 'mailgun.org', 'sparkpostmail.com', 'mandrillapp.com', 'sendinblue.com', 'brevo.com',
  'example.com', 'example.net', 'example.org'];
const PERSONAL_RE = /^(hotmail|outlook|live|yahoo|gmx|yandex)\.[a-z.]{2,6}$/;
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** Logo çekilebilir alan mı: geçerli ad, IP değil, kişisel posta / toplu gönderim alanı değil. */
export function logoDomain(email) {
  const d = String(email).split('@').pop().toLowerCase();
  return DOMAIN.test(d) && !PERSONAL.includes(d) && !PERSONAL_RE.test(d) ? d : null;
}

/** Görselin türü baytlarından (Content-Type'a güvenilmez). SVG ayrı yoldan gelir. */
export function sniff(b) {
  if (b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  return null;
}

const SVG_TAGS = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'title', 'desc', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'text', 'tspan'];
/** BIMI SVG'si için güvenli alt küme: yalnız şekil öğeleri; betik, olay özniteliği, dış bağlantı (href, dış url()), stil içe aktarma, DOCTYPE/ENTITY yok. */
export function safeSvg(text) {
  if (text.length > SVG_MAX || !/<svg[\s>]/i.test(text)) return false;
  const body = text.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*<\?xml[^?]*\?>/, '');
  if (/<[!?]/.test(body)) return false; // DOCTYPE, ENTITY, CDATA, işlem talimatı
  for (const m of body.matchAll(/<\/?\s*([A-Za-z][\w:.-]*)/g)) if (!SVG_TAGS.includes(m[1].toLowerCase().replace(/^svg:/, ''))) return false;
  if (/\son[a-z]+\s*=|href\s*=|@import|javascript:|data:/i.test(body)) return false;
  for (const m of body.matchAll(/url\s*\(\s*['"]?\s*(.)/gi)) if (m[1] !== '#') return false;
  return true;
}

/** BIMI kaydından logo adresi ("v=BIMI1; l=https://..."). Yalnız https. records: dns.resolveTxt biçimi (parça dizilerinin dizisi). */
export function bimiLocation(records) {
  for (const rec of records) {
    const s = rec.join('').trim();
    if (!/^v=BIMI1(;|$)/i.test(s)) continue;
    const l = /(?:^|;)\s*l=([^;]*)/i.exec(s)?.[1].trim();
    return l && /^https:\/\/\S+$/i.test(l) ? l : null;
  }
  return null;
}

export function createAvatars(app) {
  const now = () => (app.opts.now ? app.opts.now() : Date.now());
  const dir = app.opts.dataDir ? path.join(app.opts.dataDir, 'avatars') : null;
  const mem = new Map(); // veri klasörü yoksa (test) önbellek bellekte
  const inflight = new Map();
  const request = app.opts.avatarRequest || safeRequest; // testler: ağa çıkmadan yanıt
  const resolveTxt = app.opts.resolveTxt || ((n) => dns.resolveTxt(n));
  let contacts = { at: -Infinity, map: new Map(), loading: null };

  const file = (key) => path.join(dir, crypto.createHash('sha256').update(key).digest('hex'));
  function readCache(key) {
    let raw = mem.get(key);
    if (!raw && dir) { try { raw = fs.readFileSync(file(key)); } catch { return null; } }
    if (!raw) return null;
    const nl = raw.indexOf(10), m = nl > 0 && /^KAV1 (\S+) (\d+)$/.exec(raw.toString('latin1', 0, nl));
    if (!m) return null;
    const type = m[1] === '-' ? null : m[1];
    if (now() - Number(m[2]) > (type ? HIT_MS : MISS_MS)) return null;
    return { type, body: raw.subarray(nl + 1) };
  }
  function writeCache(key, type, body = Buffer.alloc(0)) {
    const raw = Buffer.concat([Buffer.from(`KAV1 ${type || '-'} ${now()}\n`, 'latin1'), body]);
    if (!dir) return mem.set(key, raw);
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(file(key), raw, { mode: 0o600 }); } catch (e) { app.log(`avatar önbelleği yazılamadı: ${e.code}`); }
  }

  /** Yalnız https; yönlendirmeler burada izlenir ve her adım yeniden denetlenir (şema burada, adres safeRequest'te). */
  async function getHttps(url, maxBytes) {
    let u = url;
    for (let hop = 0; hop <= 3; hop++) {
      if (!/^https:\/\//i.test(u)) return null;
      const r = await request(u, { maxBytes, timeoutMs: 8000, noRedirect: true, headers: { accept: 'image/*' } });
      if (r.status >= 300 && r.status < 400 && r.headers.location) { u = new URL(r.headers.location, u).toString(); continue; }
      return r.status === 200 ? r.body : null;
    }
    return null;
  }

  async function fetchJson(url, token) {
    const res = await app.fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw Object.assign(new Error('people'), { code: `people_${res.status}` });
    return res.json();
  }
  /** Tüm Google hesaplarının kişileri -> e-posta -> fotoğraf adresi. Günde bir yenilenir; hata veren kaynak atlanır. */
  async function loadContacts() {
    const map = new Map();
    for (const id of app.oauth.googleAccounts()) {
      for (const [src, base] of Object.entries(PEOPLE)) {
        try {
          const token = await app.oauth.accessToken(id);
          let pageToken = '';
          for (let page = 0; page < MAX_PAGES; page++) {
            const d = await fetchJson(base + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''), token);
            for (const p of [...(d.connections || []), ...(d.otherContacts || [])]) {
              const photo = (p.photos || []).find((x) => !x.default && typeof x.url === 'string')?.url;
              if (photo) for (const e of p.emailAddresses || []) if (typeof e.value === 'string') map.set(e.value.toLowerCase(), photo);
            }
            pageToken = typeof d.nextPageToken === 'string' ? d.nextPageToken : '';
            if (!pageToken) break;
          }
        } catch (e) { app.log(`google kişileri alınamadı (hesap ${id}, ${src}): ${e.code || e.name}`); }
      }
    }
    contacts = { at: now(), map, loading: null };
  }
  async function contactPhoto(email) {
    if (now() - contacts.at > CONTACTS_MS) { contacts.loading ||= loadContacts(); await contacts.loading; }
    const url = contacts.map.get(email);
    // Fotoğraf yalnız Google'ın görsel sunucusundan alınır.
    if (!url || !/^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//.test(url)) return null;
    const body = await getHttps(url, IMG_MAX);
    const type = body && sniff(body);
    return type ? { type, body } : null;
  }

  async function logo(domain) {
    try {
      const l = bimiLocation(await resolveTxt(`default._bimi.${domain}`));
      const svg = l && (await getHttps(l, SVG_MAX));
      if (svg && safeSvg(svg.toString('utf8'))) return { type: 'image/svg+xml', body: svg };
    } catch { /* BIMI kaydı yok ya da alınamadı: simgeye düş */ }
    for (const p of ['/apple-touch-icon.png', '/favicon.ico']) {
      const body = await getHttps(`https://${domain}${p}`, IMG_MAX).catch(() => null);
      const type = body && sniff(body);
      if (type) return { type, body };
    }
    return null;
  }

  /** Tek uçuş + önbellek: yoksa fn ile bulur; olumsuz sonuç da (daha kısa süre) saklanır. -> {type, body} | null */
  function cached(key, fn) {
    const hit = readCache(key);
    if (hit) return Promise.resolve(hit.type ? hit : null);
    if (!inflight.has(key)) {
      inflight.set(key, fn().catch(() => null).then((r) => { writeCache(key, r?.type, r?.body); return r; }).finally(() => inflight.delete(key)));
    }
    return inflight.get(key);
  }

  const files = () => { try { return fs.readdirSync(dir).map((f) => path.join(dir, f)); } catch { return []; } };
  return {
    /** Önbellek boyutu (bayt): veri klasöründe avatars/, yoksa bellek. */
    cacheBytes: () => (dir ? files().reduce((n, f) => n + (fs.statSync(f, { throwIfNoEntry: false })?.size || 0), 0) : [...mem.values()].reduce((n, b) => n + b.length, 0)),
    /** Önbelleği boşaltır (yeniden indirilebilir). -> silinen bayt */
    clearCache() {
      const n = this.cacheBytes();
      if (dir) for (const f of files()) fs.rmSync(f, { force: true }); else mem.clear();
      contacts = { at: -Infinity, map: new Map(), loading: null };
      return n;
    },
    async get(emailRaw) {
      const email = String(emailRaw || '').trim().toLowerCase();
      if (email.length > 254 || !EMAIL.test(email)) throw new HttpError(400, 'bad_request', 'email geçersiz');
      if (app.demo) return null; // demo ağ kullanmaz
      const s = app.settings.get();
      if (s.avatar_contacts && app.oauth.googleAccounts().length) {
        const r = await cached(`c:${email}`, () => contactPhoto(email));
        if (r) return r;
      }
      const d = s.avatar_logos && logoDomain(email);
      return d ? cached(`d:${d}`, () => logo(d)) : null;
    },
  };
}
