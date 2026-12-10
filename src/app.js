// Uygulama bağlamı: veritabanı, anahtarlar, ayarlar, hesap arka uçları, olay yayını, zamanlayıcı.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { openDb } from './db.js';
import { loadKey } from './secret.js';
import { unreadCount, badgeCount } from './store.js';
import { createSettings } from './settings.js';
import { wakeSnoozed, fireReminders } from './mail.js';
import { processOutbox } from './outbox.js';
import { demoBackend, seedDemo } from './demo.js';
import { ImapBackend } from './imap.js';
import { attachAutoClassify } from './ai/index.js';
import { createOAuth } from './oauth.js';
import { createAvatars } from './avatar.js';
import { dropAttachments } from './storage.js';

/** opts: {dataDir, demo, quiet, pollMs, now} ; dataDir yoksa her şey bellekte (demo/test). */
export async function createApp(opts = {}) {
  const { dataDir = null, demo = false } = opts;
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const key = loadKey(dataDir);
  const sub = (label) => crypto.createHmac('sha256', key).update(label).digest();
  const bus = new EventEmitter();
  bus.setMaxListeners(0);
  const app = {
    demo, opts, key,
    db: openDb(dataDir ? path.join(dataDir, 'kumru.db') : ':memory:'),
    proxyKey: sub('img-proxy'), cookieKey: sub('cookie'),
    // Taşınıp sunucudan yeni uid alamayan postalar (uzlaştırmanın tek kanıtı; STALE_COPIES yalnız bunları siler).
    undo: new Map(), backends: new Map(), fetch: opts.fetch || globalThis.fetch,
    // Günlük: yalnız kısa durum satırı; şifre, anahtar, posta gövdesi yazılmaz.
    log: (line) => { if (!opts.quiet) console.error(`[kumru] ${line}`); },
    emit: (type, data = {}) => bus.emit('event', { type, data }),
    on: (fn) => { bus.on('event', fn); return () => bus.off('event', fn); },
    backend(accountId) {
      if (opts.backend) return opts.backend; // testler için
      if (demo) return demoBackend;
      let b = app.backends.get(accountId);
      if (!b) { b = new ImapBackend(app, accountId); app.backends.set(accountId, b); }
      return b;
    },
  };
  app.settings = createSettings(app.db, key);
  app.oauth = createOAuth(app);
  app.avatars = createAvatars(app);
  if (demo) await seedDemo(app);
  attachAutoClassify(app);
  // Okunmamış sayacı: posta durumunu değiştiren her olaydan sonra sayı değiştiyse "unread" olayı (sekme başlığı / simge rozeti).
  // Rozet (badge_scope'a göre) ayrı "badge" olayıyla; kapsam ayarı değişince de yeniden hesaplanır.
  let lastUnread = null, lastBadge = null;
  app.on(({ type }) => {
    if (!['mail', 'snooze', 'reminder', 'accounts', 'settings'].includes(type)) return;
    try {
      const n = unreadCount(app.db); if (n !== lastUnread) { lastUnread = n; app.emit('unread', { count: n }); }
      const b = badgeCount(app.db, app.settings.get().badge_scope); if (b !== lastBadge) { lastBadge = b; app.emit('badge', { count: b }); }
    } catch { /* veritabanı kapanırken */ }
  });

  let timer = null, ticking = null, closed = false, prunedAt = 0;
  app.tick = (now = Date.now()) => {
    if (closed) return Promise.resolve();
    if (!ticking) {
      ticking = (async () => {
        try {
          wakeSnoozed(app, now); fireReminders(app, now); await processOutbox(app, now);
          // Eklerin yerel saklama süresi (attachment_keep_days): saatte bir, yalnız yeniden indirilebilir ekler.
          const keep = app.settings.get().attachment_keep_days;
          if (keep > 0 && now - prunedAt >= 3600e3) { prunedAt = now; dropAttachments(app, keep, now); }
        } catch (e) { app.log(`zamanlayıcı hatası: ${e.code || e.message}`); }
      })().finally(() => { ticking = null; });
    }
    return ticking;
  };
  app.start = () => {
    // Süreç gönderim sırasında kapandıysa posta gitmiş olabilir: çift gönderim yerine kullanıcıya bırak.
    app.db.prepare("UPDATE outbox SET status = 'failed', error = 'interrupted' WHERE status = 'sending'").run();
    timer = setInterval(() => app.tick(), 1000);
    if (!demo) for (const a of app.db.prepare('SELECT id FROM accounts').all()) app.backend(a.id).start();
  };
  app.close = async () => {
    clearInterval(timer);
    closed = true;
    await ticking; // süren SMTP gönderimi bitmeden veritabanı kapanmaz (yoksa posta yeniden başlatmada ikinci kez gider)
    await Promise.all([...app.backends.values()].map((b) => b.stop()));
    app.db.close();
  };
  return app;
}
