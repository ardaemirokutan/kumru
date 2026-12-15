// Local mail store: ingest (parse -> thread -> classify -> screen -> FTS) and read queries.
import crypto from 'node:crypto';
import { simpleParser } from 'mailparser';
import { tx } from './db.js';
import { classify, ruleMatches } from './classify.js';
import { analyzeHtml, renderHtml, htmlToText } from './html.js';
import { parseListUnsubscribe } from './unsubscribe.js';
import { parseQuery, pageSize, FTS_FOLD, VIP_SQL } from './search.js';
import { detectCode } from './otp.js';
import { senderWarning } from './authcheck.js';
import { parseIcs } from './ics.js';

const addrs = (x) => (Array.isArray(x) ? x : x ? [x] : []).flatMap((g) => g.value || [])
  .flatMap((a) => (a.group ? a.group : [a])).filter((a) => a.address).map((a) => ({ name: a.name || '', email: a.address.toLowerCase() }));
const ph = (arr) => arr.map(() => '?').join(',');

// Yinelenen başlıkta yalnız İLK (en üstteki) satır tutulur. Authentication-Results için bu bilerek böyledir:
// en üstteki başlığı alıcı sunucu ekler; gönderenin postaya koyduğu sahte başlık altta kalır ve okunmaz (authcheck.js).
function rawHeaders(parsed) {
  const map = new Map();
  for (const { key, line } of parsed.headerLines || []) {
    if (!map.has(key)) map.set(key, line.slice(line.indexOf(':') + 1).replace(/\r?\n[ \t]+/g, ' ').trim());
  }
  return map;
}

export function myEmails(db) {
  return new Set(db.prepare('SELECT lower(email) e FROM accounts').all().map((r) => r.e));
}

function findThread(db, accountId, gmThrid, msgid, refs) {
  if (gmThrid) {
    const t = db.prepare('SELECT id FROM threads WHERE account_id = ? AND gm_thrid = ?').get(accountId, gmThrid);
    if (t) return t.id;
    return Number(db.prepare('INSERT INTO threads (account_id, gm_thrid) VALUES (?, ?)').run(accountId, gmThrid).lastInsertRowid);
  }
  const ids = new Set();
  const look = [...refs, msgid].filter(Boolean);
  if (look.length) {
    for (const r of db.prepare(`SELECT DISTINCT thread_id FROM messages WHERE account_id = ? AND msgid IN (${ph(look)})`).all(accountId, ...look)) ids.add(r.thread_id);
  }
  if (msgid) {
    for (const r of db.prepare('SELECT DISTINCT m.thread_id FROM msg_refs r JOIN messages m ON m.id = r.message_id WHERE r.account_id = ? AND r.ref = ?').all(accountId, msgid)) ids.add(r.thread_id);
  }
  if (!ids.size) return Number(db.prepare('INSERT INTO threads (account_id) VALUES (?)').run(accountId).lastInsertRowid);
  const [keep, ...rest] = [...ids].sort((a, b) => a - b);
  for (const t of rest) {
    db.prepare('UPDATE messages SET thread_id = ? WHERE thread_id = ?').run(keep, t);
    db.prepare('DELETE FROM threads WHERE id = ?').run(t);
  }
  return keep;
}

export function screenFor(app, fromEmail, folderRole, date) {
  const db = app.db;
  const c = db.prepare('SELECT screen, sent_to FROM contacts WHERE email = ?').get(fromEmail);
  if (c?.screen === 'blocked') return 'blocked';
  const s = app.settings.get();
  if (folderRole !== 'inbox' || !s.screener || date < (s.screener_since || 0)) return null;
  if (c?.screen === 'accepted' || c?.sent_to || myEmails(db).has(fromEmail) || s.vip_senders.includes(fromEmail)) return null;
  return 'pending';
}

export function userRules(db) {
  return db.prepare('SELECT id, rule, created_at FROM rules WHERE enabled = 1 ORDER BY position, id').all().map((r) => ({ id: r.id, created_at: r.created_at, ...JSON.parse(r.rule) }));
}

/** Parses and stores one message. Returns the new message id (or existing id if already stored). */
export async function ingest(app, args) {
  return (await prepareIngest(app, args))();
}

/** Ayrıştırma ve sınıflandırma (eşzamansız); dönen işlev yazımı yapar. Eşitleme bir partinin yazımlarını tek işlemde toplar. */
export async function prepareIngest(app, { accountId, folderId, uid = null, raw, flags = new Set(), gmThrid = null, gmMsgid = null, lazy = false }) {
  const db = app.db;
  const parsed = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true, skipHtmlToText: true });
  const h = rawHeaders(parsed);
  const folder = db.prepare('SELECT role FROM folders WHERE id = ?').get(folderId);
  const from = addrs(parsed.from)[0] || { name: '', email: '' };
  const to = addrs(parsed.to), cc = addrs(parsed.cc), replyTo = addrs(parsed.replyTo);
  const msgid = parsed.messageId || null;
  const refs = [...new Set([...(Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : []), parsed.inReplyTo].filter(Boolean))];
  const html = parsed.html || null;
  const text = parsed.text || (html ? htmlToText(html) : '');
  const date = parsed.date?.getTime?.() || Date.now();
  const atts = (parsed.attachments || []).map((a) => {
    // Tembel indirme (imap.js assembleLazy): büyük ek boş gövdeyle gelir, IMAP parça numarası X-Kumru-Part'tadır.
    const part = lazy ? String(a.headers?.get('x-kumru-part') || '').trim() || null : null;
    const enc = Number(a.headers?.get('x-kumru-size')) || 0;
    return {
      filename: a.filename || (a.cid ? `${a.cid}` : 'ek'), mime: a.contentType || 'application/octet-stream',
      size: part ? (/base64/i.test(String(a.headers?.get('content-transfer-encoding') || '')) ? Math.round(enc * 0.73) : enc) : a.size || a.content?.length || 0,
      cid: a.cid || null, inline: a.contentDisposition === 'inline' && !!a.cid && !!html && html.includes(`cid:${a.cid}`), content: part ? null : a.content, part,
    };
  });
  const { remote_images, trackers } = analyzeHtml(html);
  const unsub = h.get('list-unsubscribe') || null;
  const cls = classify({ from_email: from.email, subject: parsed.subject || '', text, headers: h, to, attachments: atts }, {
    myEmails: myEmails(db), schoolDomains: app.settings.get().school_domains, isContact: (e) => !!db.prepare('SELECT 1 FROM contacts WHERE email = ? AND (sent_to = 1 OR screen = \'accepted\')').get(e),
  });
  // Önemli gönderen (vip_senders): kural tabanlı sınıf ne derse desin Önemli; kullanıcı kuralı yine üstündür.
  if (app.settings.get().vip_senders.includes(from.email)) cls.category = 'important';
  const rule = userRules(db).find((r) => r.category && ruleMatches(r, { from_email: from.email, subject: parsed.subject, text, to: [...to, ...cc] }));
  if (rule) { cls.category = rule.category; cls.source = 'user_rule'; if (cls.category !== 'important') cls.needs_reply = 0; }

  return () => tx(db, () => {
    if (uid != null) {
      const ex = db.prepare('SELECT id FROM messages WHERE folder_id = ? AND uid = ?').get(folderId, uid);
      if (ex) return ex.id;
      // A message we moved/sent ourselves has uid NULL until the server reports it.
      if (msgid) {
        const pending = db.prepare('SELECT id FROM messages WHERE folder_id = ? AND uid IS NULL AND msgid = ?').get(folderId, msgid);
        if (pending) { db.prepare('UPDATE messages SET uid = ? WHERE id = ?').run(uid, pending.id); return pending.id; }
      }
    }
    const threadId = findThread(db, accountId, gmThrid, msgid, refs);
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 200);
    const id = Number(db.prepare(`INSERT INTO messages (account_id, folder_id, uid, thread_id, msgid, in_reply_to, subject, from_name, from_email,
      to_json, cc_json, reply_to_json, date, snippet, text, html, seen, flagged, answered, has_attachments, category, category_source, needs_reply,
      list_unsubscribe, list_unsubscribe_post, remote_images, trackers, screen, auth_results, gm_msgid, otp)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      accountId, folderId, uid, threadId, msgid, parsed.inReplyTo || null, parsed.subject || '', from.name, from.email,
      JSON.stringify(to), JSON.stringify(cc), JSON.stringify(replyTo), date, snippet, text, html,
      flags.has('\\Seen') ? 1 : 0, flags.has('\\Flagged') ? 1 : 0, flags.has('\\Answered') ? 1 : 0, atts.some((a) => !a.inline) ? 1 : 0,
      cls.category, cls.source || 'rule', cls.needs_reply, unsub, /one-click/i.test(h.get('list-unsubscribe-post') || '') ? 1 : 0,
      remote_images, trackers, screenFor(app, from.email, folder?.role, date), h.get('authentication-results') || null,
      gmMsgid, myEmails(db).has(from.email) ? null : detectCode(parsed.subject, text),
    ).lastInsertRowid);
    for (const r of refs) db.prepare('INSERT INTO msg_refs (message_id, account_id, ref) VALUES (?,?,?)').run(id, accountId, r);
    for (const a of atts) {
      db.prepare('INSERT INTO attachments (message_id, filename, mime, size, cid, inline, content, part) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, a.filename, a.mime, a.size, a.cid, a.inline ? 1 : 0, a.content, a.part);
    }
    db.prepare(`INSERT INTO messages_fts (rowid, subject, sender, body) VALUES (?, ${FTS_FOLD('?')}, ${FTS_FOLD('?')}, ${FTS_FOLD('?')})`).run(id, parsed.subject || '', `${from.name} ${from.email}`, text.slice(0, 100000));
    if (folder?.role === 'sent') {
      for (const a of [...to, ...cc]) db.prepare('INSERT INTO contacts (email, sent_to) VALUES (?, 1) ON CONFLICT(email) DO UPDATE SET sent_to = 1').run(a.email);
    }
    return id;
  });
}

/** Tam eşitlemeden sonra uzlaştırma (Gmail dışı; Gmail'in kendi hayalet temizliği var): taşınıp uid alamamış (moved_no_uid tablosu) yerel kopya,
 *  aynı Message-ID'li sunucuda doğrulanmış (uid'li) kopya BAŞKA klasörde varsa bayattır (ör. aynı postaya eşzamanlı arşiv + çöp). Yanlış silinse de
 *  posta sunucudaysa sonraki eşitleme onu yeniden indirir. Rust: store.rs STALE_COPIES (aynı metin). */
export const STALE_COPIES = `SELECT g.id FROM messages g WHERE g.account_id = ? AND g.uid IS NULL AND g.msgid IS NOT NULL AND g.id IN (SELECT message_id FROM moved_no_uid)
    AND EXISTS (SELECT 1 FROM messages o WHERE o.account_id = g.account_id AND o.msgid = g.msgid AND o.folder_id <> g.folder_id AND o.uid IS NOT NULL)`;

export function deleteMessages(db, ids) {
  tx(db, () => {
    for (const id of ids) {
      db.prepare('DELETE FROM messages_fts WHERE rowid = ?').run(id);
      db.prepare('DELETE FROM messages WHERE id = ?').run(id);
    }
  });
}

// ---------- read side ----------

const BOX = {
  // Gelen kutusu + "yanıt gelmedi" hatırlatması dolan konuşmalar (yalnız Gönderilenler'de olsalar da başa döner).
  inbox: "((f.role = 'inbox' AND m.snoozed_until IS NULL AND m.screen IS NULL) OR m.thread_id IN (SELECT id FROM threads WHERE reminded_at IS NOT NULL))",
  starred: "m.flagged = 1 AND COALESCE(f.role, '') NOT IN ('trash','spam') AND m.screen IS NULL",
  snoozed: 'm.snoozed_until IS NOT NULL',
  screener: "m.screen = 'pending'",
  all: "COALESCE(f.role, '') NOT IN ('trash','spam') AND COALESCE(m.screen, '') <> 'blocked'",
  sent: "f.role = 'sent'", drafts: "f.role = 'drafts'", archive: "f.role = 'archive'", trash: "f.role = 'trash'", spam: "f.role = 'spam'",
};
export const BOXES = [...Object.keys(BOX), 'folder'];

/** sort: 'date' (varsayılan) ya da 'relevance' (FTS bm25; metin parçası yoksa tarih). Alaka sırasında cursor "r<kaydırma>" biçimindedir. */
export function listThreads(app, { box = 'inbox', folder_id, account_id, tab, q, cursor, limit = 50, sort = 'date' }) {
  const db = app.db;
  sort ||= 'date';
  if (!['date', 'relevance'].includes(sort)) throw Object.assign(new Error("sort 'date' ya da 'relevance' olmalı"), { status: 400, code: 'bad_request' });
  const where = [], params = [];
  let cte = '', join = '', rel = false;
  if (box === 'folder') { where.push('m.folder_id = ?'); params.push(Number(folder_id)); }
  else if (BOX[box]) where.push(BOX[box]);
  else throw Object.assign(new Error('geçersiz box'), { status: 400, code: 'bad_request' });
  if (account_id) { where.push('m.account_id = ?'); params.push(Number(account_id)); }
  if (tab && box === 'inbox') { where.push('m.category = ?'); params.push(tab); }
  if (q) {
    const p = parseQuery(q);
    where.push(...p.where); params.push(...p.params);
    if (p.fts && sort === 'relevance') {
      // Konu ve gönderen eşleşmesi gövdeden ağır basar; konuşmanın en iyi postası sırayı belirler.
      // MATERIALIZED: düzleştirilen alt sorguda bm25() kullanılamaz ("unable to use function bm25").
      cte = 'WITH s AS MATERIALIZED (SELECT rowid AS rid, bm25(messages_fts, 3.0, 2.0, 1.0) AS score FROM messages_fts WHERE messages_fts MATCH ?) ';
      join = 'JOIN s ON s.rid = m.id';
      params.unshift(p.fts); rel = true;
    } else if (p.fts) { where.push('m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)'); params.push(p.fts); }
  }
  let having = '', offset = 0;
  const hp = [];
  if (rel) offset = Math.max(0, Math.trunc(Number(String(cursor || 'r0').slice(1))) || 0);
  else if (cursor) {
    const [k, i] = String(cursor).split(':').map(Number);
    if (Number.isFinite(k) && Number.isFinite(i)) { having = 'HAVING sort_key < ? OR (sort_key = ? AND tid < ?)'; hp.push(k, k, i); }
  }
  const lim = pageSize(limit);
  const rows = db.prepare(`${cte}SELECT m.thread_id AS tid, MAX(COALESCE(m.woke_at, m.date), COALESCE((SELECT reminded_at FROM threads t WHERE t.id = m.thread_id), 0)) AS sort_key${rel ? ', MIN(s.score) AS score' : ''}
    FROM messages m JOIN folders f ON f.id = m.folder_id ${join} WHERE ${where.join(' AND ')}
    GROUP BY m.thread_id ${having} ORDER BY ${rel ? 'score ASC, ' : ''}sort_key DESC, tid DESC LIMIT ? OFFSET ?`).all(...params, ...hp, lim + 1, offset);
  const more = rows.length > lim;
  const page = rows.slice(0, lim);
  const threads = page.map((r) => threadSummary(db, r.tid, box, r.sort_key));
  const last = page[page.length - 1];
  return { threads, next_cursor: more && last ? (rel ? `r${offset + lim}` : `${last.sort_key}:${last.tid}`) : null };
}

/** GET /api/search: listThreads (varsayılan box=all) + uygulanan süzgeçler ve metin parçaları. */
export function search(app, query) {
  const { fts, filters, terms } = parseQuery(query.q);
  const res = listThreads(app, { box: 'all', ...query });
  return { ...res, sort: query.sort === 'relevance' && fts ? 'relevance' : 'date', filters, terms };
}

function threadSummary(db, threadId, box, sortKey) {
  const inTrash = box === 'trash' || box === 'spam';
  const msgs = db.prepare(`SELECT m.*, f.role FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.thread_id = ?
    ${inTrash ? '' : "AND COALESCE(f.role,'') NOT IN ('trash','spam')"} ORDER BY m.date ASC`).all(threadId);
  const uniq = dedupe(msgs);
  const latest = uniq[uniq.length - 1] || msgs[msgs.length - 1];
  const inboxMsgs = uniq.filter((m) => m.role === 'inbox');
  const lead = inboxMsgs[inboxMsgs.length - 1] || latest;
  const t = db.prepare('SELECT muted, reminded_at FROM threads WHERE id = ?').get(threadId);
  const coded = [...uniq].reverse().find((m) => m.otp);
  const people = [];
  for (const m of uniq) if (!people.some((p) => p.email === m.from_email)) people.push({ name: m.from_name, email: m.from_email });
  return {
    id: threadId, account_id: latest.account_id, subject: uniq[0]?.subject || latest.subject, snippet: latest.snippet,
    participants: people, count: uniq.length, unread: uniq.some((m) => !m.seen), flagged: uniq.some((m) => m.flagged),
    has_attachments: uniq.some((m) => m.has_attachments), date: latest.date, sort_date: sortKey,
    category: lead.category,
    // Yanıt bekliyor: son gelen posta soru soruyor, yanıtlanmamış ve konuşmada son sözü kullanıcı söylememiş.
    needs_reply: !!lead.needs_reply && !lead.answered && !myEmails(db).has(latest.from_email), snoozed_until: Math.max(0, ...uniq.map((m) => m.snoozed_until || 0)) || null,
    woke: !!lead.woke_at, folder_roles: [...new Set(msgs.map((m) => m.role).filter(Boolean))],
    muted: !!t?.muted, reminded: !!t?.reminded_at,
    vip: !!db.prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND from_email IN ${VIP_SQL}`).get(threadId),
    // Doğrulama kodu: konuşmadaki en yeni kodlu posta ("Kodu kopyala"); arayüz eski kodu (ör. 1 saatten eski) göstermeyebilir.
    otp: coded ? { code: coded.otp, message_id: coded.id, date: coded.date } : null,
  };
}

// Same Message-ID in several folders (Gmail labels): keep one, prefer the inbox copy, then a non-archive copy.
function dedupe(msgs) {
  const byId = new Map(), out = [];
  for (const m of msgs) {
    if (!m.msgid) { out.push(m); continue; }
    const prev = byId.get(m.msgid);
    if (!prev) { byId.set(m.msgid, m); out.push(m); }
    else if ((prev.role === 'archive' && m.role !== 'archive') || (m.role === 'inbox' && prev.role !== 'inbox')) { out[out.indexOf(prev)] = m; byId.set(m.msgid, m); }
  }
  return out;
}

export function proxyUrl(app, origin, url) {
  const s = crypto.createHmac('sha256', app.proxyKey).update(url).digest('base64url');
  return `${origin}/img?u=${encodeURIComponent(url)}&s=${s}`;
}
export function checkProxySig(app, url, sig) {
  const want = crypto.createHmac('sha256', app.proxyKey).update(String(url)).digest();
  const got = Buffer.from(String(sig || ''), 'base64url');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const AUTO_SUMMARY_CHARS = 1500;

export function getThread(app, threadId, { remote = false, origin = '' } = {}) {
  const db = app.db;
  const all = db.prepare('SELECT m.*, f.role, f.path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.thread_id = ? ORDER BY m.date ASC').all(threadId);
  if (!all.length) return null;
  const live = all.filter((m) => !['trash', 'spam'].includes(m.role));
  const msgs = dedupe(live.length ? live : all);
  const thread = threadSummary(db, threadId, live.length ? 'inbox' : 'trash', null);
  const s = app.settings.get();
  return {
    thread,
    // Uzun okul postası: arayüz açılışta özeti kendiliğinden ister (AI ve ilgili özellikler açıksa).
    auto_summary: !!s.ai_provider && s.ai_enabled && s.ai_features.summary && s.ai_features.auto_summary && thread.category === 'school'
      && msgs.some((m) => (m.text || '').length >= AUTO_SUMMARY_CHARS),
    messages: msgs.map((m) => {
      const atts = db.prepare('SELECT id, filename, mime, size, cid, inline, content IS NULL AND part IS NOT NULL AS remote FROM attachments WHERE message_id = ?').all(m.id);
      const ics = atts.find((a) => !a.remote && (/^text\/calendar/i.test(a.mime) || /\.ics$/i.test(a.filename)));
      const mine = myEmails(db);
      const contact = db.prepare('SELECT show_images, screen FROM contacts WHERE email = ?').get(m.from_email);
      const showImages = !!(remote || contact?.show_images || app.settings.get().images_auto);
      let html_view = null;
      if (m.html) {
        html_view = renderHtml(m.html, {
          cid: (cid) => {
            const a = db.prepare('SELECT mime, content FROM attachments WHERE message_id = ? AND cid = ?').get(m.id, cid);
            return a && /^image\/(png|gif|jpe?g|webp)$/i.test(a.mime) && a.content && a.content.length < 2e6 ? `data:${a.mime};base64,${Buffer.from(a.content).toString('base64')}` : null;
          },
          proxy: showImages && origin ? (u) => proxyUrl(app, origin, u) : null,
          imgSrc: showImages && origin ? `${origin}/img` : '',
        });
      }
      return {
        id: m.id, account_id: m.account_id, folder_id: m.folder_id, folder_role: m.role, msgid: m.msgid,
        from: { name: m.from_name, email: m.from_email }, to: JSON.parse(m.to_json), cc: JSON.parse(m.cc_json), reply_to: JSON.parse(m.reply_to_json),
        subject: m.subject, date: m.date, seen: !!m.seen, flagged: !!m.flagged, answered: !!m.answered,
        text: m.text, html_view, remote_images: m.remote_images, trackers: m.trackers, images_shown: showImages,
        attachments: atts.map((a) => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, inline: !!a.inline, url: `/api/attachments/${a.id}`, state: a.remote ? 'remote' : 'ready' })),
        otp: m.otp || null,
        warning: ['sent', 'drafts'].includes(m.role) ? null : senderWarning(m, { mine: mine.has(m.from_email) }),
        calendar: ics ? parseIcs(Buffer.from(db.prepare('SELECT content FROM attachments WHERE id = ?').get(ics.id).content || '').toString('utf8')) : null,
        eml_url: `/api/messages/${m.id}/eml`,
        list_unsubscribe: parseListUnsubscribe(m.list_unsubscribe, m.list_unsubscribe_post ? 'List-Unsubscribe=One-Click' : ''),
        category: m.category, category_source: m.category_source, needs_reply: !!m.needs_reply,
        snoozed_until: m.snoozed_until, screen: m.screen, sender_status: contact?.screen || null,
      };
    }),
  };
}

export function listFolders(app) {
  const db = app.db;
  const folders = db.prepare(`SELECT f.id, f.account_id, f.path, f.name, f.role, f.synced,
    (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id) AS total,
    (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id AND m.seen = 0) AS unread
    FROM folders f ORDER BY f.account_id, CASE f.role WHEN 'inbox' THEN 0 WHEN 'drafts' THEN 1 WHEN 'sent' THEN 2 WHEN 'archive' THEN 3 WHEN 'spam' THEN 4 WHEN 'trash' THEN 5 ELSE 6 END, f.path`).all();
  const counts = { inbox: {}, screener: 0, snoozed: 0, starred: 0, outbox: 0, drafts: 0 };
  for (const r of db.prepare(`SELECT m.category c, COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE ${BOX.inbox} AND m.seen = 0 GROUP BY m.category`).all()) counts.inbox[r.c] = r.n;
  counts.screener = db.prepare("SELECT COUNT(DISTINCT from_email) n FROM messages WHERE screen = 'pending'").get().n;
  counts.snoozed = db.prepare('SELECT COUNT(DISTINCT thread_id) n FROM messages WHERE snoozed_until IS NOT NULL').get().n;
  counts.starred = db.prepare(`SELECT COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id WHERE ${BOX.starred}`).get().n;
  counts.outbox = db.prepare("SELECT COUNT(*) n FROM outbox WHERE status IN ('queued','failed')").get().n;
  counts.drafts = db.prepare('SELECT COUNT(*) n FROM drafts').get().n;
  counts.unread = unreadCount(db);
  counts.badge = badgeCount(db, app.settings.get().badge_scope);
  return { folders: folders.map((f) => ({ ...f, synced: !!f.synced })), counts };
}

/** Gelen kutusundaki okunmamış konuşma sayısı (sekme başlığı ve uygulama simgesi rozeti için). */
export function unreadCount(db) {
  return db.prepare(`SELECT COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id WHERE ${BOX.inbox} AND m.seen = 0`).get().n;
}

/**
 * Uygulama simgesi ve sekme rozeti (tek kaynak): gelen kutusundaki okunmamış konuşmalar; scope 'important' yalnız Önemli,
 * 'inbox' bütün sekmeler, 'off' 0. Spam/çöp/arşiv (klasör), ertelenmiş, onay bekleyen/engellenmiş ve sessize alınmış konuşma sayılmaz.
 */
export function badgeCount(db, scope) {
  if (scope === 'off') return 0;
  return db.prepare(`SELECT COUNT(DISTINCT m.thread_id) n FROM messages m JOIN folders f ON f.id = m.folder_id JOIN threads t ON t.id = m.thread_id
    WHERE f.role = 'inbox' AND m.seen = 0 AND m.snoozed_until IS NULL AND m.screen IS NULL AND t.muted = 0${scope === 'inbox' ? '' : " AND m.category = 'important'"}`).get().n;
}

// Alıcı önerisi: yazdığım kişiler (ağırlıklı) ve bana yazan gerçek kişiler; otomatik göndericiler ve onaysızlar hariç.
// shortcut: her çağrıda tüm postalar taranır; on binlerce postada yavaşlarsa contacts tablosuna sayaç eklenmeli.
export function suggestContacts(db, q, limit) {
  const mine = myEmails(db), found = new Map();
  const bump = (name, email, weight, date, written) => {
    if (!email || mine.has(email)) return;
    const c = found.get(email) || found.set(email, { name: '', email, score: 0, date: 0, written: 0 }).get(email);
    if (name && !c.name) c.name = name;
    c.score += weight; c.date = Math.max(c.date, date);
    if (written) c.written = 1; // kullanıcının kendisinin yazdığı adres
  };
  for (const r of db.prepare("SELECT m.to_json, m.cc_json, m.date FROM messages m JOIN folders f ON f.id = m.folder_id WHERE f.role = 'sent'").all()) {
    for (const a of [...JSON.parse(r.to_json), ...JSON.parse(r.cc_json)]) bump(a.name, a.email, 3, r.date, true);
  }
  // Spam ve çöpteki postalar sayılmaz: benzer görünen sahte adres öneriye giremesin.
  for (const r of db.prepare(`SELECT m.from_name n, m.from_email e, COUNT(*) c, MAX(m.date) d FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.category IN ('important','other') AND m.screen IS NULL AND COALESCE(f.role, '') NOT IN ('spam', 'trash') GROUP BY m.from_email`).all()) bump(r.n, r.e, r.c, r.d);
  const fold = (x) => String(x || '').toLocaleLowerCase('tr').replace(/ı/g, 'i'); // "SIRKET" de "sirket" de eşleşsin
  const needle = fold(q);
  return [...found.values()].filter((c) => !needle || fold(`${c.name} ${c.email}`).includes(needle))
    .sort((a, b) => b.written - a.written || b.score - a.score || b.date - a.date).slice(0, pageSize(limit, 8, 20)).map(({ name, email }) => ({ name, email }));
}

/** Kişi kartı (GET /api/contacts/:email): yazışma sayıları ve tarihleri, önemli/engel durumu. Hiç iz yoksa null. */
export function contactCard(app, email) {
  const db = app.db, e = String(email || '').trim().toLowerCase();
  const live = "COALESCE(f.role, '') NOT IN ('trash','spam')";
  const got = db.prepare(`SELECT COUNT(DISTINCT COALESCE(m.msgid, m.id)) n, MIN(m.date) first, MAX(m.date) last FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE m.from_email = ? AND ${live}`).get(e);
  // Alıcı listeleri JSON metni olarak saklanır ({"name","email"} sırası motorlara göre değişebilir; "email":"..." parçası değişmez).
  const needle = `"email":${JSON.stringify(e)}`;
  const sent = db.prepare(`SELECT COUNT(DISTINCT COALESCE(m.msgid, m.id)) n, MIN(m.date) first, MAX(m.date) last FROM messages m JOIN folders f ON f.id = m.folder_id
    WHERE f.role = 'sent' AND (instr(lower(m.to_json), ?) > 0 OR instr(lower(m.cc_json), ?) > 0)`).get(needle, needle);
  const c = db.prepare('SELECT screen, show_images FROM contacts WHERE email = ?').get(e);
  if (!got.n && !sent.n && !c) return null;
  const firsts = [got.first, sent.first].filter((x) => x != null);
  const name = db.prepare("SELECT from_name n FROM messages WHERE from_email = ? AND from_name <> '' ORDER BY date DESC LIMIT 1").get(e)?.n || '';
  return {
    email: e, name, vip: app.settings.get().vip_senders.includes(e), sender_status: c?.screen || null, images: !!c?.show_images,
    received: got.n, sent: sent.n, first_date: firsts.length ? Math.min(...firsts) : null,
    last_received: got.last ?? null, last_sent: sent.last ?? null,
  };
}

/** "Listenin tamamını seç": sorgunun (box/tab/folder_id/account_id/q) konuşma kimlikleri, cursor'dan başlayarak en çok max tane;
 *  next_cursor: kalanların devam imleci (yoksa null). İmleç sıra konumudur: eylem listeden düşürse de düşürmese de kalanlara ilerler. */
export function threadIdsFor(app, query, max, cursor = null) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) throw Object.assign(new Error('query nesne olmalı'), { status: 400, code: 'bad_request' });
  const p = {};
  for (const k of ['box', 'tab', 'folder_id', 'account_id', 'q']) if (query[k] != null && query[k] !== '') p[k] = String(query[k]);
  if (cursor != null && typeof cursor !== 'string') throw Object.assign(new Error('cursor metin olmalı'), { status: 400, code: 'bad_request' });
  const ids = [];
  // shortcut: sayfalar özetleriyle kurulur (kimlik için fazlası); binlerce konuşmada yavaşlarsa yalnız kimlik dönen sorgu yazılmalı.
  do {
    const r = listThreads(app, { ...p, cursor, limit: Math.min(200, max - ids.length) });
    ids.push(...r.threads.map((t) => t.id));
    cursor = r.next_cursor;
  } while (cursor && ids.length < max);
  return { ids, next_cursor: cursor };
}

export function messageRefs(db, messageId) {
  return db.prepare('SELECT ref FROM msg_refs WHERE message_id = ?').all(messageId).map((r) => r.ref);
}
