// Depolama (Spark 1.8 GB şikâyeti): boyutlar ve yeniden indirilebilir önbelleğin temizliği. Posta asla silinmez.
import { HttpError } from './http-error.js';

const DAY = 86400e3;
// Yalnız posta sunucusundan yeniden çekilebilen ekler: IMAP parça numarası ve posta uid'i bilinen (tembel indirilip açılmış) ekler.
const REMOVABLE = 'a.content IS NOT NULL AND a.part IS NOT NULL AND m.uid IS NOT NULL';

export function storageInfo(app) {
  const db = app.db;
  const one = (sql, ...p) => db.prepare(sql).get(...p).n;
  return {
    database: one('SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()'),
    attachments: one('SELECT COALESCE(SUM(length(content)), 0) AS n FROM attachments WHERE content IS NOT NULL'),
    attachments_removable: one(`SELECT COALESCE(SUM(length(a.content)), 0) AS n FROM attachments a JOIN messages m ON m.id = a.message_id WHERE ${REMOVABLE}`),
    cache: app.avatars.cacheBytes(),
  };
}

/** Postası `days` günden eski, yeniden indirilebilir eklerin içeriğini yerelden siler (açılınca yeniden indirilir). -> {count, bytes} */
export function dropAttachments(app, days, now = Date.now()) {
  const where = `${REMOVABLE} AND m.date < ?`, before = now - days * DAY;
  const r = app.db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(length(a.content)), 0) AS n FROM attachments a JOIN messages m ON m.id = a.message_id WHERE ${where}`).get(before);
  if (r.c) app.db.prepare(`UPDATE attachments SET content = NULL WHERE id IN (SELECT a.id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE ${where})`).run(before);
  return { count: r.c, bytes: r.n };
}

/** POST /api/storage/clear {cache?: true, attachments_older_than_days?: 0-3650} */
export function clearStorage(app, body) {
  const { cache, attachments_older_than_days: days } = body || {};
  if (cache !== undefined && typeof cache !== 'boolean') throw new HttpError(400, 'bad_request', 'cache true/false olmalı');
  if (days !== undefined && !(Number.isInteger(days) && days >= 0 && days <= 3650)) throw new HttpError(400, 'bad_request', 'attachments_older_than_days 0-3650 olmalı');
  if (!cache && days === undefined) throw new HttpError(400, 'bad_request', 'cache ya da attachments_older_than_days gerekli');
  const cacheBytes = cache ? app.avatars.clearCache() : 0;
  const att = days !== undefined ? dropAttachments(app, days) : { count: 0, bytes: 0 };
  if (att.count) app.db.exec('VACUUM'); // dosya gerçekten küçülsün (yalnız kullanıcı isteyince; süre posta sayısıyla artar)
  if (att.count) app.emit('mail', {});
  return { ok: true, cache_bytes: cacheBytes, attachments_cleared: att.count, attachment_bytes: att.bytes, storage: storageInfo(app) };
}
