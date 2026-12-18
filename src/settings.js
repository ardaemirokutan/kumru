// Ayarlar: settings tablosunda anahtar -> JSON. Sırlar (AI anahtarı, parola özeti) ayrı anahtarlarda durur, get() ile dönmez.
import { encrypt, decrypt } from './secret.js';
import { HttpError } from './http-error.js';
import { VIP_SQL } from './search.js';

export const DEFAULTS = {
  language: 'auto', // auto | tr | en
  theme: 'auto', // auto | light | dark
  undo_send_seconds: 10,
  screener: false,
  screener_asked: false,
  screener_since: 0,
  sync_limit: 500,
  attachment_lazy_bytes: 1048576, // bundan büyük ekler ilk eşitlemede indirilmez (0 = hepsi hemen indirilir)
  attachment_keep_days: 0, // >0: bundan eski postaların yeniden indirilebilir ekleri yerelden silinir (storage.js); 0 = hep sakla
  vip_senders: [], // önemli göndericiler (adres): postaları Önemli'ye düşer, bildirimi her kapsamda (off hariç) gelir, listede vip: true
  school_domains: [], // okul postası alan adları (ör. "okul.example.com"): bu alanlardan gelenler "Okul" sekmesine düşer
  notify: true, // yeni "Önemli" posta bildirimi (arayüz ayrıca tarayıcı izni ister)
  // Bildirim kuralları (tarayıcı/masaüstü new_mail ve telefon push'u ortak): hangi postalar, sessiz saatler (yerel saatle).
  notify_scope: 'important', // important | approved (screener'da kabul / yazıştığım) | school (Önemli + Okul) | all | off
  quiet_hours: '', // "" (kapalı) ya da "HH:MM-HH:MM" (gece yarısını aşabilir, ör. "23:00-07:00")
  quiet_tz_offset: -180, // Date.getTimezoneOffset() kuralı: Türkiye -180 (UTC+3)
  badge_scope: 'important', // uygulama simgesi ve sekme rozeti: important | inbox | off
  ai_provider: null, // null | anthropic | openai | openrouter | ollama | mock
  ai_model: '',
  ai_base_url: '',
  ai_enabled: true, // false: AI tamamen kapalı (sağlayıcı ayarlı olsa da hiçbir AI isteği yapılmaz)
  ai_mask: true,
  oauth_microsoft_client_id: '', // OAuth istemci kimlikleri gizli değildir; Google "masaüstü" istemcisinin sırrı ayrı anahtarda şifreli durur
  oauth_google_client_id: '',
  // Profil resimleri (avatar.js): Google kişileri yalnız Google OAuth hesabında, zaten bağlı olunan Google'a gider; şirket logosu
  // gönderenin alan adına (BIMI/simge) istek atar, arayüz ilk açılışta bir kez bilgilendirir ve avatar_logos_notice'i true yapar.
  avatar_contacts: true,
  avatar_logos: true,
  avatar_logos_notice: false,
  images_auto: false, // true: uzak görseller her postada görsel vekili üzerinden kendiliğinden yüklenir (varsayılan kapalı)
  ai_features: { summary: true, auto_summary: true, draft: true, classify: false, ask: true, rules: true, today: true, rewrite: true, translate: true },
};
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const ENUMS = { language: ['auto', 'tr', 'en'], theme: ['auto', 'light', 'dark'], ai_provider: [null, 'anthropic', 'openai', 'openrouter', 'ollama', 'mock'],
  notify_scope: ['important', 'approved', 'school', 'vip', 'all', 'off'], badge_scope: ['important', 'inbox', 'off'] };
const VIP_EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const QUIET = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/;

export function createSettings(db, key) {
  const read = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  const write = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  let cache = null;
  const api = {
    get() {
      if (cache) return cache;
      const s = structuredClone(DEFAULTS);
      for (const k of Object.keys(DEFAULTS)) {
        const raw = read(k);
        if (raw !== undefined) s[k] = k === 'ai_features' ? { ...DEFAULTS.ai_features, ...JSON.parse(raw) } : JSON.parse(raw);
      }
      return (cache = s);
    },
    /** API'ye dönen görünüm: sır yok, yalnız "anahtar var mı". */
    public() { return { ...api.get(), ai_has_key: read('ai_key_enc') !== undefined, oauth_google_has_secret: read('oauth_google_secret_enc') !== undefined }; },
    patch(body) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'bad_request', 'JSON nesnesi gerekli');
      const cur = api.get();
      const next = {};
      for (const [k, v] of Object.entries(body)) {
        if (k === 'ai_api_key' || k === 'oauth_google_client_secret') continue;
        if (!(k in DEFAULTS)) throw new HttpError(400, 'bad_request', `bilinmeyen ayar: ${k}`);
        if (ENUMS[k]) { if (!ENUMS[k].includes(v)) throw new HttpError(400, 'bad_request', `${k} geçersiz`); }
        else if (k === 'ai_features') {
          if (!v || typeof v !== 'object' || Object.entries(v).some(([f, on]) => !(f in DEFAULTS.ai_features) || typeof on !== 'boolean')) throw new HttpError(400, 'bad_request', 'ai_features geçersiz');
        } else if (k === 'school_domains') {
          if (!Array.isArray(v) || v.length > 50 || v.some((d) => typeof d !== 'string' || !DOMAIN.test(d.replace(/^@/, '')))) throw new HttpError(400, 'bad_request', 'school_domains alan adı listesi olmalı (ör. "okul.example.com", en çok 50)');
        } else if (k === 'vip_senders') {
          if (!Array.isArray(v) || v.length > 500 || v.some((e) => typeof e !== 'string' || !VIP_EMAIL.test(e.trim()))) throw new HttpError(400, 'bad_request', 'vip_senders e-posta adresi listesi olmalı (en çok 500)');
        } else if (typeof v !== typeof DEFAULTS[k]) throw new HttpError(400, 'bad_request', `${k} türü yanlış`);
        if (k === 'undo_send_seconds' && !(Number.isInteger(v) && v >= 0 && v <= 120)) throw new HttpError(400, 'bad_request', 'undo_send_seconds 0-120 olmalı');
        if (k === 'sync_limit' && !(Number.isInteger(v) && v >= 10 && v <= 5000)) throw new HttpError(400, 'bad_request', 'sync_limit 10-5000 olmalı');
        if (k === 'attachment_lazy_bytes' && !(Number.isInteger(v) && v >= 0 && v <= 100 * 1024 * 1024)) throw new HttpError(400, 'bad_request', 'attachment_lazy_bytes 0-104857600 olmalı');
        if (k === 'attachment_keep_days' && !(Number.isInteger(v) && v >= 0 && v <= 3650)) throw new HttpError(400, 'bad_request', 'attachment_keep_days 0-3650 olmalı');
        if (k === 'quiet_hours' && v && !QUIET.test(v)) throw new HttpError(400, 'bad_request', 'quiet_hours "" ya da "SS:DD-SS:DD" olmalı');
        if (k === 'quiet_tz_offset' && !(Number.isInteger(v) && v >= -840 && v <= 840)) throw new HttpError(400, 'bad_request', 'quiet_tz_offset -840..840 olmalı');
        if (k === 'ai_base_url' && v && !/^https?:\/\/[^\s]+$/.test(v)) throw new HttpError(400, 'bad_request', 'ai_base_url http(s) adresi olmalı');
        if (k.startsWith('oauth_') && !/^[\w.-]{0,200}$/.test(v)) throw new HttpError(400, 'bad_request', `${k} geçersiz (harf, rakam, nokta, tire)`);
        next[k] = k === 'ai_features' ? { ...cur.ai_features, ...v } : k === 'school_domains' ? [...new Set(v.map((d) => d.replace(/^@/, '').toLowerCase()))]
          : k === 'vip_senders' ? [...new Set(v.map((e) => e.trim().toLowerCase()))] : v;
      }
      // Screener açılırken eski postalar onaya düşmesin diye başlangıç anı yazılır.
      if (next.screener === true && !cur.screener && !('screener_since' in next)) next.screener_since = Date.now();
      for (const [k, v] of Object.entries(next)) write(k, JSON.stringify(v));
      // Yeni okul alanından önceden gelmiş postalar da Okul'a geçer (kullanıcının elle verdiği kategoriye dokunulmaz).
      // shortcut: alan listeden çıkarılınca eski postalar Okul'da kalır (başlıklar saklanmadığı için yeniden sınıflandırılamaz).
      for (const d of next.school_domains || []) {
        // Önemli gönderen (vip_senders) Okul'a geçmez: yeni postası da Önemli'ye düşer.
        db.prepare(`UPDATE messages SET category = 'school', needs_reply = 0 WHERE category_source IN ('rule','ai') AND (lower(from_email) LIKE ? OR lower(from_email) LIKE ?)
          AND from_email NOT IN ${VIP_SQL}`).run(`%@${d}`, `%.${d}`);
      }
      // Önemli gönderenin önceden gelmiş postaları da Önemli'ye geçer (elle verilen ya da kullanıcı kuralının kategorisine dokunulmaz).
      // shortcut: listeden çıkarılan göndericinin postaları Önemli'de kalır (school_domains ile aynı).
      // Onay bekleyen postaları da serbest kalır (screener atlanır); engellenenlere (screen = 'blocked') dokunulmaz.
      for (const e of next.vip_senders || []) {
        db.prepare("UPDATE messages SET category = 'important' WHERE category_source IN ('rule','ai') AND from_email = ?").run(e);
        db.prepare("UPDATE messages SET screen = NULL WHERE screen = 'pending' AND from_email = ?").run(e);
      }
      // Anahtar, kaydedildiği sağlayıcı ve adrese bağlıdır: biri değişirse eski anahtar yeni adrese gitmesin diye silinir.
      if (['ai_provider', 'ai_base_url'].some((k) => k in next && next[k] !== cur[k])) db.prepare("DELETE FROM settings WHERE key = 'ai_key_enc'").run();
      if ('ai_api_key' in body) {
        const v = body.ai_api_key;
        if (v === null || v === '') db.prepare("DELETE FROM settings WHERE key = 'ai_key_enc'").run();
        else if (typeof v === 'string' && v.length <= 500) write('ai_key_enc', encrypt(key, v));
        else throw new HttpError(400, 'bad_request', 'ai_api_key metin olmalı');
      }
      // Google istemci sırrı kimliğiyle birlikte anlamlıdır: kimlik değişirken sır aynı istekte verilmezse silinir.
      if ('oauth_google_client_id' in next && next.oauth_google_client_id !== cur.oauth_google_client_id) db.prepare("DELETE FROM settings WHERE key = 'oauth_google_secret_enc'").run();
      if ('oauth_google_client_secret' in body) {
        const v = body.oauth_google_client_secret;
        if (v === null || v === '') db.prepare("DELETE FROM settings WHERE key = 'oauth_google_secret_enc'").run();
        else if (typeof v === 'string' && v.length <= 500) write('oauth_google_secret_enc', encrypt(key, v));
        else throw new HttpError(400, 'bad_request', 'oauth_google_client_secret metin olmalı');
      }
      cache = null;
      return api.public();
    },
    googleSecret() { const e = read('oauth_google_secret_enc'); return e === undefined ? null : decrypt(key, e); },
    aiKey() { const e = read('ai_key_enc'); return e === undefined ? null : decrypt(key, e); },
    passwordHash() { return read('password_hash') ?? null; },
    /** Oturum dönemi: oturum çerezinin imzasına girer; artınca var olan tüm oturumlar düşer. Değer düz tam sayı (Rust motoru da okur). */
    sessionEpoch() { return Number(read('session_epoch') ?? 0) || 0; },
    revokeSessions() { write('session_epoch', String(api.sessionEpoch() + 1)); },
    /** Parola değişince eski oturumlar düşer; revoke: false yalnız barındırılan demonun açılışta ortamdan parola yazması için. */
    setPasswordHash(h, { revoke = true } = {}) { write('password_hash', h); if (revoke) api.revokeSessions(); },
  };
  return api;
}
