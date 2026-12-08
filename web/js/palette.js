// Komut paleti (Ctrl/Cmd+K), klavye kısayolları ve kısayol listesi.
import { h, clear, $, $$ } from './dom.js';
import { icon } from './icons.js';
import { post } from './api.js';
import { t } from './i18n.js';
import { S, cmd, CATS, aiOn } from './store.js';
import { dialog, overlayOpen, closeTop, toast } from './ui.js';

const norm = (s) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');
// Bulanık eşleşme: harfler sırayla geçmeli; bitişik ve sözcük başı eşleşmeler öne çıkar.
export function fuzzy(query, text) {
  const q = norm(query).replace(/\s+/g, ''), s = norm(text);
  if (!q) return 1;
  let score = 0, j = 0, prev = -2;
  for (let i = 0; i < s.length && j < q.length; i++) {
    if (s[i] !== q[j]) continue;
    score += 1 + (i === prev + 1 ? 3 : 0) + (i === 0 || s[i - 1] === ' ' ? 2 : 0);
    prev = i; j++;
  }
  if (j < q.length) return 0;
  const i = s.replace(/\s+/g, '').indexOf(q);   // birebir geçen yazım her zaman öne
  return score - s.length * 0.01 + (i === 0 ? 80 : i > 0 ? 50 : 0);
}

function commands() {
  const c = [], add = (label, ic, fn, key, group = 'go') => c.push({ label, icon: ic, fn, key, group });
  const th = S.thread?.data;
  if (th) {
    for (const a of cmd.threadActions()) add(a.label, a.icon === 'starFill' ? 'star' : a.icon, () => a.fn(), a.key, 'thread');
    add(t('act.reply_all'), 'replyAll', () => cmd.reply('reply_all'), 'a', 'thread');
    add(t('act.forward'), 'forward', () => cmd.reply('forward'), 'f', 'thread');
    if (aiOn('summary')) add(t('ai.summarize'), 'summary', () => cmd.summarize(), null, 'thread');
    const last = th.messages[th.messages.length - 1];
    const code = th.thread.otp?.code;
    if (code) add(`${t('otp.copy')}: ${code}`, 'copy', () => navigator.clipboard?.writeText(code).then(() => toast({ text: t('otp.copied'), duration: 2500 }), () => toast({ text: t('otp.failed') })), null, 'thread');
    if (last && aiOn('translate')) add(t('tr.do'), 'globe', () => cmd.translateLast(), null, 'thread');
    if (aiOn('draft')) for (const i of ['accept', 'decline', 'later']) add(`${t('ai.draft')} ${t(`ai.intent.${i}`)}`, 'compose', () => cmd.openCompose({ mode: 'reply', message: th.messages[th.messages.length - 1], ai: { intent: i } }), null, 'thread');
  }
  add(t('compose'), 'compose', () => cmd.openCompose(), 'c', 'do');
  add(t('search'), 'search', () => focusSearch(), '/', 'do');
  add(t('undo.last'), 'undo', () => cmd.undo(), 'z', 'do');
  if (aiOn('ask')) add(t('ask.title'), 'ask', () => cmd.openAsk(), null, 'do');
  add(t('rule.new'), 'rule', () => cmd.openRule(), null, 'do');
  if (S.sel.size) add(t('sel.clear'), 'close', () => cmd.clearSel(), 'Esc', 'do');
  else if (S.threads.length && !cmd.tools[S.route.box]) add(t('sel.start'), 'boxOn', () => cmd.selCurrent(), 'x', 'do');
  if (S.route.q && !cmd.tools[S.route.box] && !S.searches.some((x) => x.query === S.route.q)) add(t('view.save'), 'bookmark', () => cmd.saveSearch(S.route.q), null, 'do');
  add(t('tpl.manage'), 'draft', () => cmd.openSettings('templates'), null, 'do');
  if (cmd.notifyState() === 'default') add(t('notify.ask.t'), 'bell', () => cmd.notifyRequest(), null, 'do');
  if (S.ai.configured) add(t('ai.classify.now'), 'tag', () => cmd.classifyNow(), null, 'do');
  add(t('acc.syncall'), 'inbox', async () => { for (const a of S.accounts) await post(`/api/accounts/${a.id}/sync`).catch(() => {}); toast({ text: t('acc.syncing'), duration: 2500 }); }, null, 'do');
  for (const b of ['inbox', 'screener', 'starred', 'snoozed', 'drafts', 'outbox', 'sent', 'archive', 'spam', 'trash', 'all'])
    add(`${t('goto')} ${t(`box.${b}`)}`, 'right', () => cmd.goBox(b), { inbox: 'g i', starred: 'g s', drafts: 'g d', sent: 'g t', all: 'g a' }[b]);
  for (const [b, x] of Object.entries(cmd.tools)) if (!x.ai || aiOn(x.ai)) add(`${t('goto')} ${t(`box.${b}`)}`, x.icon, () => cmd.goBox(b, { tab: null }), { today: 'g b' }[b]);
  for (const s of S.searches) add(`${t('nav.views')}: ${s.name}`, 'bookmark', () => cmd.goBox('all', { q: s.query }));
  for (const k of CATS) add(`${t('goto')} ${t('box.inbox')} · ${t(`cat.${k}`)}`, 'right', () => cmd.goBox('inbox', { tab: k }));
  for (const a of S.accounts) add(`${t('accounts')}: ${a.email}`, 'user', () => cmd.goBox('inbox', { account: a.id }));
  if (S.accounts.length > 1) add(`${t('accounts')}: ${t('accounts.all')}`, 'all', () => cmd.goBox('inbox', { account: null }));
  const set = async (p) => { const { patch } = await import('./api.js'); S.settings = await patch('/api/settings', p); cmd.applyPrefs(); };
  add(`${t('set.theme')}: ${t('set.light')}`, 'sun', () => set({ theme: 'light' }), null, 'set');
  add(`${t('set.theme')}: ${t('set.dark')}`, 'moon', () => set({ theme: 'dark' }), null, 'set');
  add(`${t('set.theme')}: ${t('set.auto')}`, 'sun', () => set({ theme: 'auto' }), null, 'set');
  add(`${t('set.language')}: Türkçe`, 'globe', () => set({ language: 'tr' }), null, 'set');
  add(`${t('set.language')}: English`, 'globe', () => set({ language: 'en' }), null, 'set');
  for (const k of ['general', 'look', 'accounts', 'oauth', 'inbox', 'templates', 'ai', 'about']) add(`${t('settings')}: ${t(`set.${k}`)}`, 'settings', () => cmd.openSettings(k), null, 'set');
  add(t('acc.add'), 'plus', () => cmd.openWizard({}), null, 'set');
  add(t('help.title'), 'keyboard', () => cmd.openHelp(), '?', 'set');
  return c;
}

cmd.openPalette = () => {
  if ($('.palette')) return;
  const all = commands();
  const input = h('input', { type: 'text', class: 'pal-i', placeholder: t('palette.ph'), 'aria-label': t('palette.title'), role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', autocomplete: 'off', spellcheck: false });
  const list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' });
  let items = [], sel = 0;
  const run = (it) => { d.close(); it.fn(); };
  const draw = () => {
    const q = input.value.trim();
    items = all.map((c) => ({ c, s: fuzzy(q, c.label) })).filter((x) => x.s > 0);
    if (q) items.sort((a, b) => b.s - a.s);
    items = items.map((x) => x.c).slice(0, 40);
    if (q) items.push({ label: t('palette.search', { q }), icon: 'search', fn: () => cmd.go({ box: 'all', q, t: null, folder: null }) });
    sel = Math.min(sel, items.length - 1); if (sel < 0) sel = 0;
    let group = null;
    clear(list, items.flatMap((it, i) => {
      const out = [];
      if (!q && it.group !== group) { group = it.group; out.push(h('div', { class: 'pal-g' }, t(`palette.g.${group}`))); }
      out.push(h('button', { type: 'button', class: `pal-it ${i === sel ? 'on' : ''}`, role: 'option', id: `pal-${i}`, 'aria-selected': String(i === sel), tabindex: -1, onclick: () => run(it) },
        icon(it.icon, 18), h('span', { class: 'mi-l' }, it.label), it.key ? h('kbd', {}, it.key) : null));
      return out;
    }));
    input.setAttribute('aria-activedescendant', `pal-${sel}`);
    $('.pal-it.on', list)?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; draw(); }
    else if (e.key === 'Enter' && items[sel]) { e.preventDefault(); run(items[sel]); }
  });
  const d = dialog({ title: t('palette.title'), cls: 'palette', body: h('div', {}, h('div', { class: 'pal-head' }, icon('search', 18), input), list) });
  draw(); input.focus();
};

const KEYS = [
  ['nav', [['j / k', 'help.jk'], ['u / Esc', 'back'], ['/', 'search'], ['g i', 'box.inbox'], ['g s', 'box.starred'], ['g d', 'box.drafts'], ['g t', 'box.sent'], ['g b', 'box.today'], ['Ctrl/⌘ K', 'palette.title'], ['?', 'help.title']]],
  ['mail', [['e', 'act.archive'], ['#', 'act.trash'], ['b', 'act.snooze'], ['s', 'act.star'], ['Shift U', 'act.unread'], ['!', 'act.spam'], ['m', 'act.mute'], ['z', 'undo']]],
  ['sel', [['x', 'help.x'], ['Shift', 'help.shift'], ['e / #', 'help.selact'], ['Esc', 'sel.clear']]],
  ['write', [['c', 'compose'], ['r', 'act.reply'], ['a', 'act.reply_all'], ['f', 'act.forward'], ['Ctrl/⌘ Enter', 'send']]],
];
cmd.openHelp = () => dialog({ title: t('help.title'), cls: 'help', body: h('div', { class: 'help-cols' },
  KEYS.map(([g, rows]) => h('section', {}, h('h3', {}, t(`help.g.${g}`)), h('dl', {}, rows.map(([k, l]) => h('div', {}, h('dt', {}, k.split(' / ').flatMap((x, i) => [i ? ' / ' : null, h('kbd', {}, x)])), h('dd', {}, t(l))))))),
  h('p', { class: 'field-h' }, t('help.note'))) });

function focusSearch() { if (S.narrow && S.route.t) cmd.go({ t: null }); setTimeout(() => $('#q')?.focus(), 0); }
function step(dir) {
  const list = S.threads; if (!list.length) return;
  const i = list.findIndex((x) => x.id === S.route.t);
  const next = list[i < 0 ? 0 : Math.min(list.length - 1, Math.max(0, i + dir))];
  if (!next || next.id === S.route.t) return;
  cmd.go({ t: next.id }, !!S.route.t);
  $(`#list .row[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
}
let gPending = 0;
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('.palette')) closeTop(); else cmd.openPalette(); return; }
  if (e.key === 'Escape') { if (closeTop()) e.preventDefault(); else if (cmd.clearSel()) e.preventDefault(); else if (S.route.t && !cmd.composeOpen()) cmd.back(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || overlayOpen() || !S.session?.authenticated) return;
  const el = e.target;
  if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
  const k = e.key;
  if (gPending && Date.now() - gPending < 1200) {
    gPending = 0;
    const box = { i: 'inbox', s: 'starred', d: 'drafts', t: 'sent', a: 'all', b: aiOn('today') ? 'today' : null }[k];
    if (box) { e.preventDefault(); cmd.goBox(box); }
    return;
  }
  // Seçim varken e / # / Shift+U seçililere uygulanır.
  if (S.sel.size && !S.route.t) {
    const a = { e: 'archive', '#': 'trash', U: 'unread', I: 'read' }[k];
    if (a) { e.preventDefault(); const ids = [...S.sel]; cmd.clearSel(); cmd.act(a, ids); return; }
  }
  if (k === 'x') { e.preventDefault(); cmd.selCurrent(); return; }
  const act = cmd.threadActions().find((a) => a.key === k);
  if (k === 'g') gPending = Date.now();
  else if (k === 'j') step(1);
  else if (k === 'k') step(-1);
  else if (k === 'u') cmd.back();
  else if (k === 'c') cmd.openCompose();
  else if (k === '/') focusSearch();
  else if (k === 'z') cmd.undo();
  else if (k === '?') cmd.openHelp();
  else if (k === 'a' && S.thread?.data) cmd.reply('reply_all');
  else if (k === 'f' && S.thread?.data) cmd.reply('forward');
  else if (act) act.fn();
  else return;
  e.preventDefault();
});
