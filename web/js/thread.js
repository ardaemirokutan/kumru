// Okuma bölmesi: konuşma, postalar, güvenli HTML gösterimi, ekler.
import { h, add, clear, $ } from './dom.js';
import { icon } from './icons.js';
import { get, post } from './api.js';
import { t, errText } from './i18n.js';
import { S, cmd, aiOn, myEmails, fmtFull, fmtShort, fmtWhen, fmtSize, fmtDay, fmtTime, nameOf } from './store.js';
import { toast, toastErr, iconBtn, menu } from './ui.js';

const reader = () => $('#reader');
const msgSig = (d) => JSON.stringify([d.thread.muted, d.thread.reminded, d.messages.map((m) => [m.id, m.folder_role, m.images_shown, m.screen, m.sender_status, m.answered, m.attachments.map((a) => a.state)])]);

cmd.openThread = async (id) => {
  if (S.thread?.id === id) return;
  S.thread = { id, data: null, open: new Set(), images: false, tall: new Set(), summary: null, tr: new Map() };
  renderThread();
  await fetchThread();
  const th = S.thread?.data?.thread;
  if (th && th.id === id && th.unread) cmd.act('read', [id]);
};
// Telefonda okuma bölmesi kayarak kapanır; içerik geçiş bitene kadar yerinde kalır.
cmd.closeThread = () => { if (!S.thread) return; S.thread = null; if (S.narrow) setTimeout(() => { if (!S.thread) renderThread(); }, 420); else renderThread(); };
cmd.threadChanged = (ids) => { if (S.thread && (!ids?.length || ids.includes(S.thread.id))) fetchThread(true); };

async function fetchThread(silent) {
  const st = S.thread; if (!st) return;
  try {
    const d = await get(`/api/threads/${st.id}${st.images ? '?images=1' : ''}`);
    if (S.thread !== st) return;
    const same = st.data && msgSig(st.data) === msgSig(d);
    st.data = d; st.error = null;
    if (!st.open.size) { const ms = d.messages; ms.forEach((m, i) => { if (i === ms.length - 1 || !m.seen) st.open.add(m.id); }); }
    if (same) renderBar(); else renderThread();
    // Uzun okul postası: motor auto_summary derse özet kendiliğinden istenir (ayar kapalıysa motor false verir; burada da denetlenir).
    if (d.auto_summary && !st.autoAsked && !st.summary && aiOn('summary') && S.settings.ai_features?.auto_summary !== false) { st.autoAsked = true; cmd.summarize(); }
    // Uzun konuşmada ilk açık (okunmamış ya da son) postaya in.
    if (!st.scrolled) { st.scrolled = true; const first = $('.msg.open', reader()); if (first && first.previousElementSibling?.classList.contains('msg')) first.scrollIntoView({ block: 'start' }); }
  } catch (e) {
    if (S.thread !== st) return;
    if (silent && e.status !== 404) return;
    st.error = e; st.data = null; renderThread();
  }
}

// ---- eylem çubuğu ----
function actions(th) {
  const roles = th.folder_roles || [], inbox = roles.includes('inbox'), ids = [th.id];
  return [
    inbox ? { icon: 'archive', label: t('act.archive'), key: 'e', fn: () => cmd.act('archive', ids) }
      : roles.some((r) => ['archive', 'trash'].includes(r)) ? { icon: 'inbox', label: t('act.inbox'), fn: () => cmd.act('inbox', ids) } : null,
    roles.includes('trash') ? null : { icon: 'trash', label: t('act.trash'), key: '#', fn: () => cmd.act('trash', ids) },
    inbox ? { icon: 'clock', label: t('act.snooze'), key: 'b', fn: (e) => cmd.snoozeMenu(e?.currentTarget || $('.t-bar'), ids) } : null,
    th.snoozed_until ? { icon: 'inbox', label: t('snooze.remove'), fn: () => cmd.snooze(ids, null) } : null,
    { icon: 'reply', label: t('act.reply'), key: 'r', fn: () => reply('reply'), narrowOnly: true },
    { icon: th.flagged ? 'starFill' : 'star', on: th.flagged, label: t(th.flagged ? 'act.unstar' : 'act.star'), key: 's', fn: () => cmd.act(th.flagged ? 'unstar' : 'star', ids) },
    { icon: 'mail', label: t('act.unread'), key: 'U', fn: () => { cmd.act('unread', ids); cmd.back(); } },
    { icon: 'move', label: t('act.move'), fn: (e) => cmd.moveMenu(e?.currentTarget || $('.t-bar'), th) },
    { icon: 'tag', label: t('cat.move'), fn: (e) => cmd.categoryMenu(e?.currentTarget || $('.t-bar'), th) },
    roles.includes('spam') ? { icon: 'shield', label: t('act.not_spam'), fn: () => cmd.act('not_spam', ids) } : { icon: 'spam', label: t('act.spam'), key: '!', fn: () => cmd.act('spam', ids) },
    th.muted ? { icon: 'bell', label: t('act.unmute'), key: 'm', fn: () => cmd.mute(ids, false) } : { icon: 'bellOff', label: t('act.mute'), key: 'm', fn: () => cmd.mute(ids, true) },
  ].filter(Boolean);
}
cmd.threadActions = () => (S.thread?.data ? actions(S.thread.data.thread) : []);
function bar(th) {
  const all = actions(th);
  const btn = (a) => { const b = iconBtn(a.icon === 'starFill' ? 'star' : a.icon, a.label, a.fn, a.on ? 'on' : ''); return b; };
  const back = iconBtn('back', t('back'), () => cmd.back(), 'back');
  if (!S.narrow) return h('div', { class: 't-bar', role: 'toolbar', 'aria-label': t('thread.actions') }, back, all.filter((a) => !a.narrowOnly).map(btn));
  const main = all.slice(0, 4), rest = all.slice(4);
  return h('div', { class: 't-bar', role: 'toolbar', 'aria-label': t('thread.actions') }, back, h('span', { class: 't-bar-title' }, cmd.boxTitle()),
    h('div', { class: 't-dock' }, main.map((a) => h('button', { type: 'button', class: 'dock-b', onclick: a.fn }, icon(a.icon === 'starFill' ? 'star' : a.icon, 22), h('span', {}, a.label))),
      h('button', { type: 'button', class: 'dock-b', onclick: (e) => menu(e.currentTarget, rest.map((a) => ({ label: a.label, icon: a.icon === 'starFill' ? 'star' : a.icon, fn: a.fn })), { title: t('more') }) }, icon('more', 22), h('span', {}, t('more')))));
}
function chips(th) {
  return h('div', { class: 't-chips' },
    h('button', { type: 'button', class: 'chip btnlike', onclick: (e) => cmd.categoryMenu(e.currentTarget, th), 'aria-label': `${t('cat.move')}: ${t(`cat.${th.category}`)}` }, icon('tag', 13), t(`cat.${th.category || 'other'}`), icon('down', 12)),
    th.needs_reply ? h('span', { class: 'chip reply' }, t('row.needs_reply')) : null,
    th.muted ? h('span', { class: 'chip' }, icon('bellOff', 13), t('row.muted')) : null,
    th.snoozed_until ? h('span', { class: 'chip' }, icon('clock', 13), t('thread.snoozed', { when: fmtWhen(th.snoozed_until) })) : null,
    th.flagged ? h('span', { class: 'chip starred' }, icon('star', 13), t('box.starred')) : null,
    aiOn('summary') ? h('button', { type: 'button', class: 'chip btnlike accent', id: 'sum-btn', onclick: () => cmd.summarize() }, icon('summary', 13), t('ai.summarize')) : null);
}
function renderBar() {
  const th = S.thread?.data?.thread; if (!th) return;
  $('.t-bar', reader())?.replaceWith(bar(th));
  $('.t-chips', reader())?.replaceWith(chips(th));
}
cmd.renderThreadBar = renderBar;

// ---- posta gövdesi ----
// Düz metin: bağlantılar güvenli <a>, alıntılar katlanır. Hepsi metin düğümü.
function plainText(text) {
  const out = h('div', { class: 'msg-text' });
  const linkify = (el, s) => {
    let last = 0;
    for (const m of s.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
      el.append(s.slice(last, m.index), h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
      last = m.index + m[0].length;
    }
    el.append(s.slice(last));
  };
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let i = 0, buf = [];
  const flush = () => { if (buf.length) { linkify(out, buf.join('\n') + '\n'); buf = []; } };
  while (i < lines.length) {
    if (lines[i].startsWith('>')) {
      const q = []; while (i < lines.length && (lines[i].startsWith('>') || (lines[i].trim() === '' && lines[i + 1]?.startsWith('>')))) q.push(lines[i++]);
      flush();
      const d = h('details', { class: 'quote' }, h('summary', {}, t('thread.quote', { n: q.length })), h('div', {}, q.join('\n')));
      out.append(d);
    } else buf.push(lines[i++]);
  }
  flush();
  return out;
}
function htmlFrame(m) {
  const st = S.thread;
  // API.md §7: yalnız sandbox'lı iframe + srcdoc. allow-scripts ve allow-same-origin YOK.
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  f.setAttribute('referrerpolicy', 'no-referrer');
  f.title = t('thread.htmlTitle', { who: nameOf(m.from) });
  f.className = 'msg-frame';
  // sandbox yüzünden içerik ölçülemez: metin uzunluğundan kestirilir, kullanıcı büyütebilir.
  const est = Math.round(Math.min(1100, Math.max(280, 200 + (m.text || '').length * 0.55 + (m.remote_images ? 160 : 0))));
  const wrap = h('div', { class: 'paper' }, f);
  // Sabit genişlikli bültenler dar ekranda taşmasın: iframe postanın kendi genişliğinde çizilir ve sığacak kadar küçültülür.
  const fixed = Math.max(0, ...[...m.html_view.matchAll(/(?<!max-|min-)width\s*[=:]\s*["']?(\d{3,4})(?![\d%])/gi)].map((x) => Number(x[1])).filter((n) => n <= 1200));
  const setH = () => {
    const cw = wrap.clientWidth, need = fixed + 40, k = fixed && cw && need > cw ? cw / need : 1;
    const hh = st.tall.has(m.id) ? Math.max(est * 2.2, 1400) : est;
    f.style.width = k < 1 ? `${need}px` : '100%'; f.style.transform = k < 1 ? `scale(${k})` : '';
    f.style.height = `${hh}px`; wrap.style.height = k < 1 ? `${Math.round(hh * k)}px` : '';
    tg.textContent = t(st.tall.has(m.id) ? 'thread.shrink' : 'thread.grow');
  };
  const tg = h('button', { type: 'button', class: 'linkb', onclick: () => { st.tall.has(m.id) ? st.tall.delete(m.id) : st.tall.add(m.id); setH(); } });
  setH();
  new ResizeObserver(setH).observe(wrap);
  f.srcdoc = m.html_view;
  return [wrap, h('div', { class: 'frame-foot' }, tg)];
}
function imageBar(m) {
  if (!m.remote_images) return null;
  const tr = m.trackers ? t('img.trackers', { n: m.trackers }) : '';
  if (m.images_shown) return h('div', { class: 'note' }, icon('shield', 16), h('span', {}, `${t('img.shown')} ${tr}`));
  return h('div', { class: 'note' }, icon('eyeOff', 16), h('span', { class: 'note-t' }, `${t('img.hidden', { n: m.remote_images })} ${tr}`),
    h('button', { type: 'button', class: 'btn sm', onclick: () => { S.thread.images = true; fetchThread(); } }, t('img.show')),
    h('button', { type: 'button', class: 'btn sm', onclick: async () => {
      try {
        await post('/api/senders/images', { email: m.from.email, show_images: true });
        S.lastUndo = () => post('/api/senders/images', { email: m.from.email, show_images: false });
        toast({ text: t('img.always.done', { who: nameOf(m.from) }), action: { label: t('undo'), fn: () => cmd.undo() } });
        fetchThread();
      } catch (e) { toastErr(errText(e)); }
    } }, t('img.always')));
}
// ---- güvenlik uyarısı, doğrulama kodu, takvim daveti (hepsi yerelde algılanır, AI gerektirmez) ----
function warnStrip(m) {
  const w = m.warning;
  return h('section', { class: `warn-strip ${w.level === 'danger' ? 'danger' : ''}`, role: 'alert' }, icon('alert', 22),
    h('div', { class: 'warn-t' },
      h('b', {}, t(w.level === 'danger' ? 'warn.title.danger' : 'warn.title')),
      h('ul', {}, w.reasons.map((k) => h('li', {}, t(`warn.${k}`, { claimed: w.claimed ? w.claimed[0].toLocaleUpperCase() + w.claimed.slice(1) : '', email: m.from.email }, k)))),
      h('p', {}, t('warn.advice')),
      h('div', { class: 'inline' },
        m.sender_status === 'blocked' ? h('span', { class: 'chip' }, icon('block', 13), t('block.already')) : h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.blockSender(m.from) }, icon('block', 16), t('block.ok')),
        (S.thread?.data?.thread.folder_roles || []).includes('spam') ? null : h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.act('spam', [S.thread.id]) }, icon('spam', 16), t('act.spam')))));
}
function otpCard(m) {
  return h('div', { class: 'otp-card' }, h('span', { class: 'otp-l' }, t('otp.label')), h('span', { class: 'otp-code big' }, m.otp), cmd.copyBtn(m.otp, 'primary'));
}
function calCard(c) {
  const day = (p) => (p.utc && !p.all_day ? fmtDay(new Date(p.epoch).toLocaleDateString('sv')) : fmtDay(p.date));
  const time = (p) => (p.all_day ? '' : p.utc ? fmtTime(p.epoch) : p.time);
  const s = c.start, e = c.end;
  let when = s.all_day ? `${day(s)} · ${t('cal.allday')}` : `${day(s)} · ${time(s)}`;
  if (e && !s.all_day) when += day(e) === day(s) ? ` - ${time(e)}` : ` - ${day(e)} ${time(e)}`;
  else if (e && s.all_day && e.date !== s.date) when = `${day(s)} - ${day(e)}`;
  if (!s.utc && !s.all_day && s.tzid) when += ` (${s.tzid})`;
  const line = (ic, text) => (text ? h('div', { class: 'cal-l' }, icon(ic, 16), h('span', {}, text)) : null);
  return h('section', { class: `cal-card ${c.cancelled ? 'off' : ''}`, 'aria-label': t('cal.title') },
    h('div', { class: 'cal-date', 'aria-hidden': 'true' }, h('b', {}, String(Number((s.utc && !s.all_day ? new Date(s.epoch).toLocaleDateString('sv') : s.date).slice(8)))), h('span', {}, new Intl.DateTimeFormat(document.documentElement.lang, { month: 'short' }).format(s.utc && !s.all_day ? new Date(s.epoch) : new Date(`${s.date}T12:00`)))),
    h('div', { class: 'cal-t' },
      h('span', { class: 'cal-k' }, t(c.cancelled ? 'cal.cancelled' : 'cal.title')),
      h('b', { class: 'cal-s' }, c.summary || t('nosubject')),
      line('clock', when), line('folder', c.location),
      line('user', c.organizer ? t('cal.organizer', { who: nameOf(c.organizer) }) + (c.attendees ? ` · ${t('cal.attendees', { n: c.attendees })}` : '') : ''),
      h('span', { class: 'field-h' }, t('cal.note'))));
}

// ---- ekler: büyük ekler (state: remote) istenince posta sunucusundan indirilir (API.md §7) ----
const watchers = new Map();   // ek id -> ilerleme dinleyicisi
cmd.attachmentEvent = (d) => watchers.get(d.id)?.(d);
// İndirir ve tarayıcıya kaydettirir; ilerleme on({p}) ile bildirilir. Hata fırlatır (code alanıyla).
cmd.download = async (a, on) => {
  watchers.set(a.id, (d) => { if (d.state === 'downloading' && d.size) on?.({ p: Math.min(99, Math.round((d.received / d.size) * 100)) }); });
  try {
    // shortcut: ek belleğe alınıp kaydedilir; yüzlerce MB'lık eklerde akışla kaydetmeye (File System Access) geçilmeli.
    const res = await fetch(a.url, { credentials: 'same-origin' });
    if (!res.ok) { let code = 'attachment_download_failed'; try { code = (await res.json()).error.code; } catch { /* gövde yok */ } throw Object.assign(new Error(code), { code }); }
    const blob = await res.blob(), u = URL.createObjectURL(blob);
    const link = h('a', { href: u, download: a.filename, hidden: true });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
    a.state = 'ready'; a.size = blob.size;
  } catch (e) { if (!e.code) e.code = 'offline'; throw e; }
  finally { watchers.delete(a.id); }
};
function fileChip(a) {
  const ic = icon(/^image\//.test(a.mime) ? 'image' : a.mime === 'text/calendar' ? 'calendar' : 'attach', 18);
  if (a.state !== 'remote') return h('a', { class: 'file', href: a.url, download: a.filename }, ic, h('span', { class: 'file-n' }, a.filename), h('span', { class: 'file-s' }, fmtSize(a.size)), icon('download', 16));
  const size = h('span', { class: 'file-s', role: 'status' }, `${fmtSize(a.size)} · ${t('file.remote')}`), bar = h('i', { class: 'file-bar' });
  const b = h('button', { type: 'button', class: 'file remote', title: t('file.remote.h'), onclick: async () => {
    b.classList.remove('bad'); b.classList.add('busy'); size.textContent = t('file.downloading', { p: 0 }); bar.style.width = '4%';
    try { await cmd.download(a, ({ p }) => { size.textContent = t('file.downloading', { p }); bar.style.width = `${p}%`; }); b.replaceWith(fileChip(a)); }
    catch (e) { b.classList.remove('busy'); b.classList.add('bad'); bar.style.width = '0'; size.textContent = `${errText(e)} ${t('file.retry')}`; }
  } }, ic, h('span', { class: 'file-n' }, a.filename), size, icon('download', 16), bar);
  return b;
}
cmd.fileChip = fileChip;

// ---- yazdır: sade baskı görünümü (düz metin); e-posta HTML'i sandbox dışına hiç çıkmaz ----
function printMessage(m) {
  const th = S.thread.data.thread;
  const el = h('div', { id: 'print' },
    h('h1', {}, th.subject || t('nosubject')),
    h('p', {}, h('b', {}, `${nameOf(m.from)} <${m.from.email}>`)),
    h('p', {}, t('thread.to', { who: [...m.to, ...m.cc].map((a) => a.name ? `${a.name} <${a.email}>` : a.email).join(', ') || '-' })),
    h('p', {}, fmtFull(m.date)),
    h('hr', {}),
    h('div', { class: 'print-body' }, m.text || ''),
    m.attachments.some((a) => !a.inline) ? h('p', {}, `${t('attachments')}: ${m.attachments.filter((a) => !a.inline).map((a) => a.filename).join(', ')}`) : null);
  document.body.append(el);
  const done = () => { el.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}
// ---- postayı çevir (AI; çıktı düz metin) ----
async function translate(m) {
  const st = S.thread;
  st.tr.set(m.id, { loading: true }); st.open.add(m.id); renderThread();
  try { st.tr.set(m.id, await post('/api/ai/translate', { message_id: m.id })); } catch (e) { st.tr.set(m.id, { error: e }); }
  if (S.thread === st) renderThread();
}
function trBox(m) {
  const st = S.thread, x = st.tr.get(m.id); if (!x) return null;
  const close = h('button', { type: 'button', class: 'linkb', onclick: () => { st.tr.delete(m.id); renderThread(); } }, t('close'));
  if (x.loading) return h('section', { class: 'sum tr', 'aria-busy': 'true' }, h('h2', {}, t('tr.title')), h('i', { class: 'sk l2' }), h('i', { class: 'sk l3' }));
  if (x.error) return h('section', { class: 'sum tr' }, h('h2', {}, t('tr.title')), h('p', { class: 'form-err' }, errText(x.error)), h('div', { class: 'inline' }, h('button', { type: 'button', class: 'linkb', onclick: () => translate(m) }, t('retry')), close));
  return h('section', { class: 'sum tr', 'aria-label': t('tr.title') }, h('header', {}, h('h2', {}, t('tr.title')), close),
    h('div', { class: 'tr-text' }, x.text),
    x.truncated ? h('p', { class: 'field-h' }, t('tr.truncated')) : null, h('p', { class: 'field-h' }, t('ai.note')));
}

// Özet dayanağı: alıntı postadaki konumuyla (çevresindeki metinle) vurgulanır. HTML postada iframe içine uzanılamaz, bu yüzden kart gövdenin üstünde durur.
function quoteCard(m, src) {
  const text = m.text || '';
  let at = text.slice(src.offset, src.offset + src.quote.length) === src.quote ? src.offset : text.indexOf(src.quote);
  const ctx = (a, b) => text.slice(a, b).replace(/\s+/g, ' ');
  return h('blockquote', { class: 'quote-hl', 'aria-label': `${t('quote.t')}: ${src.quote}` },
    at >= 0 ? [at > 80 ? '… ' : '', ctx(Math.max(0, at - 80), at), h('mark', {}, src.quote), ctx(at + src.quote.length, at + src.quote.length + 80), at + src.quote.length + 80 < text.length ? ' …' : ''] : h('mark', {}, src.quote),
    h('button', { type: 'button', class: 'linkb', onclick: () => { S.thread.hilite = null; renderThread(); } }, t('close')));
}
cmd.showSource = (src) => {
  const st = S.thread; if (!st) return;
  st.hilite = src; st.open.add(src.message_id); renderThread();
  $('.quote-hl', reader())?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};
function reply(mode, m) {
  const ms = S.thread?.data?.messages; if (!ms?.length) return;
  cmd.openCompose({ mode, message: m || ms[ms.length - 1] });
}
cmd.reply = reply;
function message(m, isLast) {
  const st = S.thread, open = st.open.has(m.id), me = myEmails().has(m.from.email.toLowerCase());
  const files = m.attachments.filter((a) => !a.inline);
  const toggle = () => { open ? st.open.delete(m.id) : st.open.add(m.id); el.replaceWith(message(m, isLast)); };
  const rcpt = [...m.to, ...m.cc].map(nameOf).join(', ');
  const head = h('header', { class: 'msg-head' },
    cmd.avatar(m.from),
    h('button', { type: 'button', class: 'msg-toggle', 'aria-expanded': String(open), onclick: toggle },
      h('span', { class: 'msg-from' }, h('b', {}, me ? t('me') : nameOf(m.from)), open && m.from.name ? h('span', { class: 'msg-email' }, m.from.email) : null),
      h('span', { class: 'msg-sub' }, open ? t('thread.to', { who: rcpt || '-' }) : (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 140))),
    h('time', { class: 'msg-date', title: fmtFull(m.date) }, open ? fmtFull(m.date) : fmtShort(m.date)),
    open ? h('div', { class: 'msg-acts' },
      iconBtn('reply', t('act.reply'), () => reply('reply', m), 'sm'),
      iconBtn('more', t('more'), (e) => menu(e.currentTarget, [
        { label: t('act.reply'), icon: 'reply', fn: () => reply('reply', m) },
        { label: t('act.reply_all'), icon: 'replyAll', fn: () => reply('reply_all', m) },
        { label: t('act.forward'), icon: 'forward', fn: () => reply('forward', m) },
        aiOn('translate') ? { label: t('tr.do'), icon: 'globe', fn: () => translate(m) } : null,
        { sep: true },
        { label: t('msg.print'), icon: 'print', fn: () => printMessage(m) },
        m.eml_url ? { label: t('msg.eml'), icon: 'download', fn: () => { const a = h('a', { href: m.eml_url, download: '', hidden: true }); document.body.append(a); a.click(); a.remove(); } } : null,
        m.list_unsubscribe ? { label: t('unsub.title'), icon: 'eyeOff', fn: () => cmd.unsubscribe(m) } : null,
        me ? null : { sep: true },
        me ? null : m.sender_status === 'blocked' ? { label: t('block.undo'), icon: 'check', fn: () => cmd.blockSender(m.from, false) } : { label: t('block.ok'), icon: 'block', danger: true, fn: () => cmd.blockSender(m.from) },
      ]), 'sm')) : null);
  const el = h('article', { class: `msg ${open ? 'open' : ''}`, dataset: { id: m.id }, 'aria-label': t('thread.msgFrom', { who: nameOf(m.from) }) }, head);
  if (!open) return el;
  add(el,
    m.screen === 'pending' ? h('div', { class: 'note warn' }, icon('screener', 16), h('span', { class: 'note-t' }, t('screener.first', { who: nameOf(m.from) })),
      h('button', { type: 'button', class: 'btn sm primary', onclick: () => cmd.screen(m.from, 'accept') }, t('screener.accept')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.screen(m.from, 'block') }, t('screener.block'))) : null,
    m.list_unsubscribe ? h('div', { class: 'msg-list' }, t('unsub.listmail'), ' ', h('button', { type: 'button', class: 'linkb', onclick: () => cmd.unsubscribe(m) }, t('unsub.title'))) : null,
    m.sender_status === 'blocked' && !m.warning ? h('div', { class: 'note' }, icon('block', 16), h('span', { class: 'note-t' }, t('block.note')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.blockSender(m.from, false) }, t('block.undo'))) : null,
    m.otp ? otpCard(m) : null,
    m.calendar ? calCard(m.calendar) : null,
    imageBar(m),
    trBox(m),
    st.hilite?.message_id === m.id ? quoteCard(m, st.hilite) : null,
    h('div', { class: 'msg-body' }, m.html_view ? htmlFrame(m) : plainText(m.text)),
    files.length ? h('div', { class: 'files', 'aria-label': t('attachments') }, files.map(fileChip)) : null);
  return el;
}

function greeting() {
  const hr = new Date().getHours(), n = S.counts.inbox?.important || 0;
  return h('div', { class: 'empty reader-empty' }, (() => { const s = icon('kumru', 72); s.classList.add('logo', 'faint'); return s; })(),
    h('h2', {}, t(hr < 6 ? 'greet.night' : hr < 12 ? 'greet.morning' : hr < 18 ? 'greet.day' : 'greet.evening')),
    h('p', {}, n ? t('greet.unread', { n }) : t('greet.clear')),
    h('p', { class: 'keys' }, h('kbd', {}, 'j'), h('kbd', {}, 'k'), ' ', t('greet.move'), ' · ', h('kbd', {}, 'c'), ' ', t('compose'), ' · ', h('kbd', {}, '?'), ' ', t('help.title')));
}
export function renderThread() {
  const el = reader(); if (!el) return;
  const st = S.thread;
  if (!st) { clear(el, greeting()); return; }
  const back = iconBtn('back', t('back'), () => cmd.back(), 'back');
  if (st.error) {
    clear(el, h('div', { class: 't-bar' }, back), h('div', { class: 'empty' }, icon('alert', 36), h('h2', {}, t(st.error.status === 404 ? 'thread.gone' : 'thread.error')), h('p', {}, st.error.status === 404 ? '' : errText(st.error)),
      h('button', { type: 'button', class: 'btn', onclick: () => { st.error = null; renderThread(); fetchThread(); } }, t('retry'))));
    return;
  }
  if (!st.data) { clear(el, h('div', { class: 't-bar' }, back), h('div', { class: 'skel t', 'aria-hidden': 'true' }, h('i', { class: 'sk h' }), h('i', { class: 'sk l2' }), h('i', { class: 'sk block' }))); el.setAttribute('aria-busy', 'true'); return; }
  el.removeAttribute('aria-busy');
  const { thread: th, messages: ms } = st.data, keep = $('.t-scroll', el)?.scrollTop;
  const last = ms[ms.length - 1];
  const multi = last && (last.to.length + last.cc.length > 1);
  clear(el, bar(th),
    h('div', { class: 't-scroll' },
      h('div', { class: 't-in' },
        h('h1', { class: 't-subject' }, th.subject || t('nosubject')),
        chips(th),
        th.reminded ? h('div', { class: 'note warn remind-note' }, icon('bell', 16), h('span', { class: 'note-t' }, t('remind.due')),
          h('button', { type: 'button', class: 'btn sm', onclick: async () => { try { await post('/api/threads/remind/dismiss', { thread_ids: [th.id] }); cmd.softReload(); cmd.threadChanged(); } catch (e) { toastErr(errText(e)); } } }, t('ok'))) : null,
        ms.filter((m) => m.warning).slice(0, 1).map(warnStrip),
        h('div', { id: 'summary' }),
        ms.map((m, i) => message(m, i === ms.length - 1)),
        last ? h('div', { class: 'reply-bar' },
          h('button', { type: 'button', class: 'btn', onclick: () => reply('reply') }, icon('reply', 18), t('act.reply')),
          multi ? h('button', { type: 'button', class: 'btn', onclick: () => reply('reply_all') }, icon('replyAll', 18), t('act.reply_all')) : null,
          h('button', { type: 'button', class: 'btn', onclick: () => reply('forward') }, icon('forward', 18), t('act.forward')),
          aiOn('draft') ? cmd.draftChips(last) : null) : null)));
  if (keep) $('.t-scroll', el).scrollTop = keep;
  cmd.renderSummary?.();
}
cmd.renderThread = renderThread;
cmd.translateLast = () => { const ms = S.thread?.data?.messages; if (ms?.length) translate(ms[ms.length - 1]); };
