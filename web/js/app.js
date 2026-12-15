// Kabuk: açılış, giriş, yönlendirme, kenar çubuğu, konuşma listesi, canlı olaylar.
import { h, add, clear, $, $$, debounce } from './dom.js';
import { icon } from './icons.js';
import { get, post, qs, ApiError } from './api.js';
import { t, setLang, lang, errText } from './i18n.js';
import { S, cmd, CATS, tabCats, aiOn, account, accStatus, firstSync, myEmails, fmtShort, fmtWhen, nameOf, avatarColor, initials } from './store.js';
import { toast, toastErr, iconBtn, menu } from './ui.js';
import './actions.js';
import './thread.js';
import './compose.js';
import './settings.js';
import './ai.js';
import './palette.js';
import './select.js';
import './tools.js';
import './notify.js';

const root = $('#app');
const mqNarrow = matchMedia('(max-width: 820px)');
const mqDark = matchMedia('(prefers-color-scheme: dark)');

// ---- tema, stil ve dil ----
const STYLES = ['sade', 'canli', 'keskin'];
export function getStyle() { try { const v = localStorage.getItem('kumru.style'); return STYLES.includes(v) ? v : 'sade'; } catch { return 'sade'; } }
cmd.getStyle = getStyle;
cmd.setStyle = (v) => { try { localStorage.setItem('kumru.style', STYLES.includes(v) ? v : 'sade'); } catch { /* özel kip: yalnız bu oturumda geçerli olmaz */ } applyPrefs(); };
export function applyPrefs() {
  const s = S.settings || {};
  const th = s.theme && s.theme !== 'auto' ? s.theme : (mqDark.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = th;
  // Stil (Sade / Canlı / Keskin) yalnız bu tarayıcıda saklanır; sunucu ayarı değildir.
  const st = getStyle();
  if (st === 'sade') delete document.documentElement.dataset.style; else document.documentElement.dataset.style = st;
  // Durum çubuğu rengi her stil ve temada liste zeminiyle aynı olur.
  $('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--base').trim() || (th === 'dark' ? '#000000' : '#ffffff');
  try { localStorage.setItem('kumru.theme', s.theme || 'auto'); localStorage.setItem('kumru.lang', s.language || 'auto'); } catch { /* özel kip */ }
  setLang(s.language);
}
mqDark.addEventListener('change', () => applyPrefs());
// Ayar değişince yalnız gerekeni yeniden çiz: dil değiştiyse kabuğun tamamı, AI aç/kapa değiştiyse konuşma; yazılan arama ve kaydırma konumu korunur.
let shown = '';
const snapshot = () => `${lang()}|${JSON.stringify(S.ai)}`;
cmd.applyPrefs = () => {
  const [l0, ai0] = shown.split('|');
  applyPrefs();
  const [l1, ai1] = snapshot().split('|');
  shown = snapshot();
  if (l0 !== l1) renderShell(); else { renderSidebar(); if (ai0 !== ai1) cmd.renderThread(); }
};

// ---- yönlendirme ----
const num = (v) => (v ? Number(v) : null);
function parseRoute() {
  const m = location.hash.match(/^#\/([a-z]+)(?:\?(.*))?$/);
  if (!m) return { box: 'inbox', tab: 'important' };
  const p = new URLSearchParams(m[2] || '');
  return { box: m[1], tab: p.get('tab'), q: p.get('q') || '', account: num(p.get('a')), folder: num(p.get('f')), t: num(p.get('t')), sort: p.get('s') === 'relevance' ? 'relevance' : null };
}
export function href(r) {
  const q = qs({ tab: r.box === 'inbox' ? (r.tab || 'important') : cmd.tools[r.box]?.tabs ? r.tab : null, q: r.q, a: r.account, f: r.box === 'folder' ? r.folder : null, t: r.t, s: r.q && !cmd.tools[r.box] ? r.sort : null });
  return `#/${r.box}${q ? `?${q}` : ''}`;
}
export function go(p, replace) {
  const u = href({ ...S.route, ...p });
  if (replace) { history.replaceState(null, '', u); onRoute(); } else if (location.hash !== u) location.hash = u; else onRoute();
}
cmd.go = go; cmd.href = href;
cmd.back = () => { if (S.narrow && S.fromList) history.back(); else go({ t: null }, S.narrow); };
cmd.goBox = (box, extra = {}) => go({ box, tab: cmd.tools[box] ? null : 'important', q: '', folder: null, t: null, ...extra });
const listKey = (r) => [r.box, r.box === 'inbox' ? r.tab || 'important' : cmd.tools[r.box] ? r.tab || '' : '', r.q, r.account, r.folder, r.q ? r.sort : ''].join('|');

// Klasör/araç değişince satırlar kademeli girer (açılıştaki boot.js animasyonunun kısası; kenar çubuğu tekrar oynamaz).
let enterT;
function replayEnter() { const c = document.documentElement.classList; c.add('enter-l'); clearTimeout(enterT); enterT = setTimeout(() => c.remove('enter-l'), 900); }
function onRoute() {
  const prev = S.route, r = parseRoute();
  S.route = r;
  // Konuşma listeden açıldıysa kapatırken geçmişte geri gidilir; böylece tarayıcı geri tuşu uygulamadan çıkarmaz, yinelenen kayıt da kalmaz.
  if (!r.t) S.fromList = false; else if (!prev.t && S.listLoaded && listKey(prev) === listKey(r)) S.fromList = true;
  document.body.classList.toggle('has-thread', !!r.t);
  document.body.classList.remove('nav-open');
  if (listKey(prev) !== listKey(r) || !S.listLoaded) { cmd.clearSel(true); renderSidebar(); renderListHead(); renderNotice(); loadList(); replayEnter(); }
  else markSelected();
  if (r.t) cmd.openThread(r.t); else cmd.closeThread();
}

// ---- veri ----
export async function loadMeta() {
  const [f, a] = await Promise.all([get('/api/folders'), get('/api/accounts')]);
  S.folders = f.folders; S.counts = f.counts; S.accounts = a.accounts;
  if (!S.schoolSeen) get('/api/threads?box=inbox&tab=school&limit=1').then((d) => { if (d.threads.length) { S.schoolSeen = true; renderTabs(); } }, () => {});
  renderSidebar(); renderTabs(); renderNotice(); cmd.showUnread();
}
// Kayıtlı aramalar ve hazır yanıtlar (kenar çubuğu ve yazma penceresi için).
async function loadExtras() {
  try { const [s, tp] = await Promise.all([get('/api/searches'), get('/api/templates')]); S.searches = s.searches; S.templates = tp.templates; renderSidebar(); renderListHead(); } catch { /* sonraki olayda yenilenir */ }
}
cmd.loadExtras = loadExtras;
cmd.loadMeta = loadMeta;
const refreshCounts = debounce(async () => {
  try { const f = await get('/api/folders'); S.folders = f.folders; S.counts = f.counts; renderSidebar(); renderTabs(); cmd.showUnread(); } catch { /* sonraki olayda yenilenir */ }
}, 200);
cmd.refreshCounts = refreshCounts;

let seq = 0;
function listParams() {
  const r = S.route;
  return { box: r.box, tab: r.box === 'inbox' ? r.tab || 'important' : null, q: r.q, account_id: r.account, folder_id: r.box === 'folder' ? r.folder : null };
}
cmd.listParams = listParams;
export async function loadList({ silent, more } = {}) {
  if (more && (!S.cursor || S.loading)) return;   // sıra numarası artmadan çık: süren yüklemenin sonucu atılmasın
  const r = S.route, my = ++seq, tool = cmd.tools[r.box];
  S.loading = true; S.listError = null;
  if (!silent && !more) { S.threads = []; S.cursor = null; S.listLoaded = false; if (!r.q) S.search = null; renderRows(); renderSearchInfo(); }
  try {
    const jobs = [];
    if (tool) jobs.push(tool.load({ more, silent, live: () => my === seq }));
    else if (r.box === 'outbox') jobs.push(get('/api/outbox').then((d) => { S.outbox = d.outbox; }));
    else {
      const limit = more ? 50 : Math.min(200, Math.max(50, silent ? S.threads.length : 0));
      // Arama /api/search ile yapılır: uygulanan süzgeçler ve metin parçaları (çip + vurgu) gelir; sıralama en yeni ya da en alakalı.
      const searching = !!r.q;
      jobs.push(get(`/api/${searching ? 'search' : 'threads'}?${qs({ ...listParams(), sort: searching ? r.sort : null, limit, cursor: more ? S.cursor : null })}`).then((d) => {
        if (my !== seq) return;
        S.threads = more ? S.threads.concat(d.threads) : d.threads; S.cursor = d.next_cursor;
        S.search = searching ? { filters: d.filters || [], terms: d.terms || [] } : null;
      }));
      if (r.box === 'drafts') jobs.push(get('/api/drafts').then((d) => { S.drafts = d.drafts; }));
      if (r.box === 'screener') jobs.push(get('/api/screener').then((d) => { S.screener = d; }));
    }
    await Promise.all(jobs);
  } catch (e) { if (my === seq) S.listError = e; }
  if (my !== seq) return;
  S.loading = false; S.listLoaded = true;
  renderRows(); renderSearchInfo();
  nearEnd();
}
// Liste sonuna yaklaşıldıysa (ya da ilk sayfa ekranı doldurmadıysa) sonraki sayfayı getir.
function nearEnd() {
  const el = $('#lscroll');
  if (el && S.cursor && !S.listError && el.scrollTop + el.clientHeight > el.scrollHeight - 600) loadList({ more: true });
}
cmd.loadList = loadList;
const softReload = debounce(() => { loadList({ silent: true }); refreshCounts(); }, 150);
cmd.softReload = softReload;

// ---- canlı olaylar ----
function connectEvents() {
  const es = new EventSource('/api/events');
  const on = (name, fn) => es.addEventListener(name, (e) => { let d = {}; try { d = JSON.parse(e.data); } catch { /* boş */ } fn(d); });
  es.onopen = () => { if (S.sse === 'lost') softReload(); S.sse = 'on'; renderStatus(); };
  es.onerror = () => { S.sse = 'lost'; renderStatus(); };
  on('mail', (d) => { softReload(); cmd.threadChanged(d.thread_ids); });
  on('snooze', () => softReload());
  on('outbox', (d) => { cmd.outboxEvent(d); refreshCounts(); if (S.route.box === 'outbox' || S.route.box === 'sent') softReload(); });
  on('sync', (d) => {
    S.sync[d.account_id] = d;
    const a = account(d.account_id), was = a?.status?.state;
    if (a && d.status) a.status = d.status;
    if (was === a?.status?.state) return;   // durum değişmediyse (olağan eşitleme turu) hiçbir şeyi yeniden çizme: odak kaybolmasın
    renderSidebar(); renderNotice(); cmd.accStatusRefresh?.();
    if (S.listLoaded && !S.threads.length && !cmd.tools[S.route.box]) renderRows();   // ilk eşitleme bittiyse/başladıysa boş durum değişir
  });
  on('new_mail', (d) => cmd.notifyMail(d));
  on('unread', (d) => { S.counts.unread = d.count; });
  on('badge', (d) => { S.counts.badge = d.count; cmd.showUnread(); });
  on('reminder', (d) => { softReload(); cmd.threadChanged(d.thread_ids); cmd.reminderDue(d); });
  on('attachment', (d) => cmd.attachmentEvent(d));
  on('accounts', () => loadMeta());
  on('settings', async () => { S.settings = await get('/api/settings'); S.ai = await get('/api/ai/status'); cmd.applyPrefs(); loadExtras(); if (cmd.tools[S.route.box]) softReload(); });
}

// ---- kabuk ----
const BOXES = [
  ['inbox', 'inbox'], ['screener', 'screener'], ['starred', 'star'], ['snoozed', 'clock'], ['drafts', 'draft'], ['outbox', 'outbox'],
  ['sent', 'send'], ['archive', 'archive'], ['spam', 'spam'], ['trash', 'trash'], ['all', 'all'],
];
function boxCount(b) {
  const c = S.counts;
  if (b === 'inbox') return Object.values(c.inbox || {}).reduce((x, y) => x + y, 0);
  return { screener: c.screener, snoozed: c.snoozed, drafts: c.drafts, outbox: c.outbox }[b] || 0;
}
export function boxTitle(r = S.route) {
  if (cmd.tools[r.box]) return t(`box.${r.box}`);
  if (r.q) return S.searches.find((x) => x.query === r.q)?.name || t('search.results');
  if (r.box === 'folder') return S.folders.find((f) => f.id === r.folder)?.name || t('box.folder');
  return t(`box.${r.box}`);
}
cmd.boxTitle = boxTitle;
function logo(size = 26) { const s = icon('kumru', size); s.classList.add('logo'); return s; }

function renderShell() {
  clear(root,
    h('a', { class: 'skip', href: '#list' }, t('skip')),
    h('div', { class: 'scrim', onclick: () => document.body.classList.remove('nav-open') }),
    h('nav', { class: 'side', id: 'side', 'aria-label': t('nav') }),
    h('section', { class: 'listcol', 'aria-label': t('list') },
      h('div', { class: 'bulk', id: 'bulk', hidden: true }),
      // Büyük başlık ve arama içerikle birlikte kayar; üstte yalnız ince çubuk ve sekmeler yapışık kalır.
      h('div', { class: 'lscroll', id: 'lscroll' },
        h('header', { class: 'list-head', id: 'list-head' }),
        h('div', { class: 'sinfo', id: 'sinfo', hidden: true }),
        h('div', { id: 'notice' }),
        h('div', { class: 'tabs', id: 'tabs', role: 'tablist', 'aria-label': t('tabs') }),
        h('div', { class: 'rows', id: 'list', tabindex: '-1' }))),
    h('main', { class: 'reader', id: 'reader', 'aria-label': t('reader') }),
    iconBtn('compose', t('compose'), () => cmd.openCompose(), 'fab'));
  renderSidebar(); renderListHead(); renderNotice(); renderRows(); cmd.renderThread(); cmd.renderBulk();
  const sc = $('#lscroll');
  sc.addEventListener('scroll', () => { sc.parentNode.classList.toggle('scrolled', sc.scrollTop > 34); nearEnd(); }, { passive: true });
}

function navItem(label, ic, r, count, active) {
  return h('a', { class: `nav-i ${active ? 'on' : ''}`, href: href(r), 'aria-current': active ? 'page' : null },
    icon(ic, 18), h('span', { class: 'nav-l' }, label), count ? h('span', { class: 'nav-c', 'aria-label': t('n.unread', { n: count }) }, count) : null);
}
// Katlanabilir grup; açık/kapalı durumu bu tarayıcıda hatırlanır.
function navGroup(key, title, items) {
  let open = true; try { open = localStorage.getItem(`kumru.nav.${key}`) !== '0'; } catch { /* özel kip */ }
  const d = h('details', { class: 'nav-g fold-g', open }, h('summary', { class: 'nav-h' }, title, icon('down', 14)), items);
  d.addEventListener('toggle', () => { try { localStorage.setItem(`kumru.nav.${key}`, d.open ? '1' : '0'); } catch { /* özel kip */ } });
  return d;
}
function renderSidebar() {
  const el = $('#side'); if (!el) return;
  const r = S.route;
  const keep = $('.side-nav', el)?.scrollTop || 0;
  const tools = Object.entries(cmd.tools).filter(([, x]) => !x.ai || aiOn(x.ai));
  const base = { tab: 'important', q: '', folder: null, t: null, account: r.account };
  const boxes = BOXES.filter(([b]) => b !== 'screener' || S.settings.screener || S.counts.screener);
  const custom = S.folders.filter((f) => !f.role && (!r.account || f.account_id === r.account));
  clear(el,
    h('div', { class: 'brand' }, logo(), h('span', { class: 'brand-n' }, 'Kumru'), S.session.demo ? h('span', { class: 'chip' }, t('demo')) : null,
      iconBtn('close', t('close'), () => document.body.classList.remove('nav-open'), 'nav-x')),
    h('button', { type: 'button', class: 'btn primary compose-b', onclick: () => cmd.openCompose() }, icon('compose', 18), t('compose')),
    // Orta bölüm kendi içinde kayar; marka, "Yeni posta" ve alt bölüm hep görünür.
    h('div', { class: 'side-nav' },
    h('div', { class: 'nav-g' }, boxes.map(([b, ic]) => navItem(t(`box.${b}`), ic, { ...base, box: b }, boxCount(b), r.box === b && !r.q))),
    navGroup('tools', t('nav.tools'), tools.map(([b, x]) => navItem(t(`box.${b}`), x.icon, { ...base, box: b, tab: null }, 0, r.box === b))),
    S.searches.length ? navGroup('views', t('nav.views'), S.searches.map((x) => navItem(x.name, 'bookmark', { ...base, box: 'all', q: x.query }, 0, r.box === 'all' && r.q === x.query))) : null,
    custom.length ? navGroup('folders', t('folders'),
      custom.map((f) => navItem(f.name, 'folder', { ...base, box: 'folder', folder: f.id, account: f.account_id }, f.unread, r.box === 'folder' && r.folder === f.id))) : null,
    S.accounts.length > 1 ? h('div', { class: 'nav-g' }, h('div', { class: 'nav-h' }, t('accounts')),
      h('a', { class: `nav-i ${!r.account ? 'on' : ''}`, href: href({ ...r, account: null, t: null, box: r.box === 'folder' ? 'inbox' : r.box }) }, icon('all', 18), h('span', { class: 'nav-l' }, t('accounts.all'))),
      S.accounts.map((a, i) => h('a', { class: `nav-i ${r.account === a.id ? 'on' : ''}`, href: href({ ...r, account: a.id, t: null, box: r.box === 'folder' ? 'inbox' : r.box }), title: a.email },
        h('i', { class: `acc-dot a${i % 4}` }), h('span', { class: 'nav-l' }, a.email), accMark(a)))) : null),
    h('div', { class: 'side-foot' },
      aiOn('ask') ? h('button', { type: 'button', class: 'nav-i', onclick: () => cmd.openAsk() }, icon('ask', 18), h('span', { class: 'nav-l' }, t('ask.title'))) : null,
      h('button', { type: 'button', class: 'nav-i', onclick: () => cmd.openPalette() }, icon('keyboard', 18), h('span', { class: 'nav-l' }, t('palette.title')), h('kbd', {}, /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K')),
      h('button', { type: 'button', class: 'nav-i', onclick: () => cmd.openSettings() }, icon('settings', 18), h('span', { class: 'nav-l' }, t('settings'))),
      h('button', { type: 'button', class: 'status', id: 'status', 'aria-live': 'polite', onclick: () => cmd.openSettings('accounts') })));
  renderStatus();
  $('.side-nav', el).scrollTop = keep;
}
// Sorunlu hesabın yanında küçük işaret (ad + durum ekran okuyucuya da okunur).
function accMark(a) {
  const st = accStatus(a);
  if (st.level === 'ok') return null;
  return h('span', { class: `acc-mark ${st.level}`, title: st.text, 'aria-label': st.text }, st.level === 'sync' ? h('i', { class: 'dot sync' }) : icon('alert', 15));
}
function renderStatus() {
  const el = $('#status'); if (!el) return;
  const sts = S.accounts.map((a) => ({ a, st: accStatus(a) }));
  const bad = sts.find((x) => x.st.level === 'err') || sts.find((x) => x.st.level === 'warn');
  el.title = t('status.open');
  if (S.sse === 'lost') clear(el, h('i', { class: 'dot warn' }), h('span', {}, t('status.lost')));
  else if (bad) clear(el, h('i', { class: `dot ${bad.st.level}` }), h('span', {}, S.accounts.length > 1 ? `${bad.a.email}: ${bad.st.text}` : bad.st.text));
  else if (sts.some((x) => x.st.level === 'sync')) clear(el, h('i', { class: 'dot sync' }), h('span', {}, t('status.syncing')));
  else clear(el, h('i', { class: 'dot ok' }), h('span', {}, t('status.ok')));
}
// Liste üstündeki uyarı alanı: sorunlu hesap için "ne oldu, ne yapmalı" ve bildirim izni sorusu.
function renderNotice() {
  const el = $('#notice'); if (!el) return;
  const bad = S.accounts.map((a) => ({ a, st: accStatus(a) })).filter((x) => x.st.level === 'err' || x.st.level === 'warn');
  clear(el, bad.map(({ a, st }) => h('div', { class: `notice ${st.level}`, role: 'alert' }, icon('alert', 18),
    h('div', { class: 'notice-t' }, h('b', {}, `${a.email}: ${st.text}`), h('span', {}, st.short || st.detail)),
    h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.retrySync(a) }, t('acc.retry')),
    h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.openSettings('accounts') }, t('notice.what')))),
    cmd.notifyAsk?.());
}
cmd.renderNotice = renderNotice;

// ---- liste başlığı: başlık, arama, sekmeler ----
const HINTS = ['from:', 'to:', 'subject:', 'in:', 'has:attachment', 'is:unread', 'is:starred', 'category:invoice', 'after:dün', 'after:hafta', 'before:bugün'];
function renderListHead() {
  const el = $('#list-head'); if (!el) return;
  const r = S.route;
  const tool = cmd.tools[r.box];
  const saved = r.q && !tool ? S.searches.find((x) => x.query === r.q) : null;
  const saveBtn = () => (!r.q || tool ? null : saved
    ? iconBtn('bookmark', t('view.menu', { name: saved.name }), (e) => menu(e.currentTarget, [{ label: t('view.rename'), icon: 'compose', fn: () => cmd.saveSearch(saved.query, saved) }, { label: t('view.del'), icon: 'trash', danger: true, fn: () => cmd.removeSearch(saved) }], { title: saved.name }), 'on view-b')
    : iconBtn('bookmark', t('view.save'), () => cmd.saveSearch(r.q), 'view-b'));
  if ($('#q') === document.activeElement && $('#q').dataset.box === r.box) { $('.list-title', el).textContent = $('.list-mini', el).textContent = boxTitle(); $('.view-b', el)?.remove(); const b = saveBtn(); if (b) $('.list-bar', el).append(b); renderTabs(); return; }
  const input = h('input', { id: 'q', type: 'search', class: 'search-i', dataset: { box: r.box }, placeholder: t(tool?.search || 'search.ph'), 'aria-label': t('search'), value: r.q || '', autocomplete: 'off', enterKeyHint: 'search' });
  const hints = h('div', { class: 'hints', hidden: true }, h('span', { class: 'hints-l' }, t('search.hints')),
    HINTS.map((x) => h('button', { type: 'button', class: 'hint', onmousedown: (e) => e.preventDefault(), onclick: () => {
      input.value = `${input.value.trim()} ${x}`.trim() + (x.endsWith(':') ? '' : ' '); input.focus(); if (!x.endsWith(':')) run();
    } }, x)));
  const run = () => {
    const q = input.value.trim(); if (q === (S.route.q || '')) return;
    if (tool) go({ q, t: null }, true);   // araç ekranında arama o ekranı süzer
    else if (q) go({ box: 'all', q, t: null, folder: null }, !!S.route.q); else go({ box: 'inbox', q: '', t: null });
  };
  const live = debounce(run, 350);
  input.addEventListener('input', live);
  input.addEventListener('focus', () => { hints.hidden = !!tool; });
  input.addEventListener('blur', () => { hints.hidden = true; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { run(); } else if (e.key === 'Escape') { e.stopPropagation(); if (input.value) { input.value = ''; run(); } input.blur(); } });
  clear(el,
    h('div', { class: 'list-bar' },
      iconBtn('menu', t('nav'), () => document.body.classList.add('nav-open'), 'only-narrow'),
      h('span', { class: 'list-mini', 'aria-hidden': 'true' }, boxTitle()), saveBtn()),
    h('h1', { class: 'list-title' }, boxTitle()),
    r.box === 'inbox' && !r.q ? h('p', { class: 'list-sub', id: 'list-sub' }) : null,
    tool && !tool.search ? null : h('div', { class: 'search-wrap' }, h('div', { class: 'search' }, icon('search', 18), input), hints));
  renderTabs();
}
// Büyük sayı + soluk birim ("7 okunmamış").
function renderListSub() {
  const el = $('#list-sub'); if (el) clear(el, h('b', {}, String(boxCount('inbox'))), ` ${t('n.unread', { n: '' }).trim()}`);
}
function renderTabs() {
  renderListSub();
  const el = $('#tabs'); if (!el) return;
  const r = S.route, tt = cmd.tools[r.box]?.tabs;
  el.hidden = r.box !== 'inbox' && !tt;
  if (el.hidden) return;
  const cur = r.tab || 'important';
  const tabs = tt ? tt().map(([k, label]) => h('a', { class: `tab ${(r.tab || '') === k ? 'on' : ''}`, role: 'tab', 'aria-selected': String((r.tab || '') === k), href: href({ ...r, tab: k || null, t: null }) }, label))
    : tabCats().map((c) => h('a', { class: `tab ${cur === c ? 'on' : ''}`, role: 'tab', 'aria-selected': String(cur === c), href: href({ ...r, tab: c, t: null }) },
      t(`cat.${c}`), S.counts.inbox?.[c] ? h('span', { class: 'tab-c' }, S.counts.inbox[c]) : null));
  // Gösterge öğesi yerinde kalır, yalnız sekmeler yenilenir: seçili sekmenin hapı eski yerinden yenisine kayar.
  for (const x of $$('.tab', el)) x.remove();
  add(el, tabs);
  placeTabInd(el, tabKind !== (tabKind = `${r.box}|${!!tt}`));
}
let tabKind = '';
function placeTabInd(el = $('#tabs'), still) {
  if (!el || el.hidden) return;
  let ind = $('.tab-ind', el);
  if (!ind) { ind = h('i', { class: 'tab-ind still', 'aria-hidden': 'true' }); el.prepend(ind); still = true; new ResizeObserver(() => placeTabInd(el, true)).observe(el); }
  const on = $('.tab.on', el);
  if (still && on) if (on.offsetLeft + on.offsetWidth > el.scrollLeft + el.clientWidth || on.offsetLeft < el.scrollLeft) el.scrollLeft = on.offsetLeft + on.offsetWidth - el.clientWidth + 16;   // dar ekranda seçili sekme (ör. Okul) görünür kalsın
  el.classList.toggle('has-ind', !!on);
  ind.hidden = !on;
  if (!on) return;
  ind.classList.toggle('still', !!still);   // başka kutuya geçişte ve yeniden boyutlanmada kayma yok, yerine oturur
  ind.style.width = `${on.offsetWidth}px`; ind.style.height = `${on.offsetHeight}px`;
  ind.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  if (still) { void ind.offsetWidth; ind.classList.remove('still'); }
}

// ---- satırlar ----
export function avatar(a, size = '') {
  return h('span', { class: `av ${size}`, style: `background-color:${avatarColor(a?.email || '')}`, 'aria-hidden': 'true' }, initials(a));
}
cmd.avatar = avatar;
function people(th) {
  const me = myEmails();
  const others = th.participants.filter((p) => !me.has(p.email.toLowerCase()));
  const list = others.length ? others : th.participants;
  const names = list.map((p) => (list.length > 1 ? nameOf(p).split(' ')[0] : nameOf(p)));
  return { first: list[0], text: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') };
}
// Arama vurgusu: metin parçaları sözcük başında aranır (API.md §6 önek eşleşmesi); ı=i, büyük/küçük harf ve aksan farkı yok sayılır. Yalnız <mark> düğümleri üretilir.
const fold = (s) => String(s).split('').map((c) => c.toLocaleLowerCase('tr').normalize('NFD')[0].replace('ı', 'i')).join('');
function hl(text) {
  const terms = (S.search?.terms || []).map((x) => fold(x).trim()).filter(Boolean);
  if (!terms.length || !text) return text;
  const src = String(text), f = fold(src), out = []; let last = 0, i = 0;
  while (i < f.length) {
    const hit = !/[\p{L}\p{N}]/u.test(f[i - 1] || ' ') && terms.filter((x) => f.startsWith(x, i)).sort((a, b) => b.length - a.length)[0];
    if (hit) { out.push(src.slice(last, i), h('mark', {}, src.slice(i, i + hit.length))); i += hit.length; last = i; } else i++;
  }
  return out.length ? [...out, src.slice(last)] : src;
}
// Liste üstü: uygulanan süzgeçler (kaldırılabilir çipler) ve sıralama.
function dropFilter(q, f) {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|\\s)${esc(f.key)}:(?:"${esc(f.value)}"|${esc(f.value)})(?=\\s|$)`, 'i');
  return q.replace(re, ' ').replace(/\s+/g, ' ').trim();
}
function renderSearchInfo() {
  const el = $('#sinfo'); if (!el) return;
  const r = S.route, s = S.search;
  el.hidden = !(r.q && s && !cmd.tools[r.box]);
  if (el.hidden) { clear(el); return; }
  const V = { okunmamış: 'unread', okunmuş: 'read', yıldızlı: 'starred', ek: 'attachment' };
  const label = (f) => (['is', 'has'].includes(f.key) ? t(`sf.v.${V[f.value] || f.value}`, null, f.value) : t(`sf.k.${f.key}`, { v: f.value }, f.key) + (['after', 'before'].includes(f.key) ? '' : `: ${f.value}`));
  clear(el,
    s.filters.length ? h('div', { class: 'sf', role: 'group', 'aria-label': t('sf.title') }, s.filters.map((f) => h('button', { type: 'button', class: 'chip btnlike opt-x', title: t('sf.remove', { f: label(f) }), 'aria-label': t('sf.remove', { f: label(f) }),
      onclick: () => go({ q: dropFilter(r.q, f), t: null }, true) }, label(f), icon('close', 13)))) : null,
    s.terms.length ? h('fieldset', { class: 'seg sm sortseg' }, h('legend', { class: 'sr' }, t('sort.label')),
      [['date', t('sort.date')], ['relevance', t('sort.relevance')]].map(([v, l]) => h('label', {}, h('input', { type: 'radio', name: 'sort', value: v, checked: (r.sort || 'date') === v, onchange: () => go({ sort: v === 'date' ? null : v, t: null }, true) }), h('span', {}, l)))) : null);
}
cmd.renderSearchInfo = renderSearchInfo;
function threadRow(th) {
  const r = S.route, p = people(th);
  const accIdx = S.accounts.findIndex((a) => a.id === th.account_id);
  const chips = [
    th.reminded ? h('span', { class: 'chip woke' }, icon('bell', 13), t('row.reminded')) : null,
    th.muted ? h('span', { class: 'chip' }, icon('bellOff', 13), t('row.muted')) : null,
    th.woke ? h('span', { class: 'chip woke' }, t('row.woke')) : null,
    th.snoozed_until ? h('span', { class: 'chip' }, icon('clock', 13), fmtWhen(th.snoozed_until)) : null,
    th.needs_reply ? h('span', { class: 'chip reply' }, t('row.needs_reply')) : null,
    r.box !== 'inbox' && th.category && th.category !== 'important' && th.category !== 'other' ? h('span', { class: 'chip' }, t(`cat.${th.category}`)) : null,
  ];
  const main = h('a', { class: 'row-main', href: href({ ...r, t: th.id }), 'aria-current': r.t === th.id ? 'true' : null,
    'aria-label': `${th.unread ? `${t('unread')}. ` : ''}${p.text}. ${th.subject || t('nosubject')}. ${fmtShort(th.date)}` },
    h('i', { class: 'unread-dot' }), avatar(p.first),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-top' },
        h('span', { class: 'row-who' }, hl(p.text)), th.count > 1 ? h('span', { class: 'row-n' }, th.count) : null,
        h('span', { class: 'row-meta' },
          S.accounts.length > 1 && !r.account ? h('i', { class: `acc-dot a${accIdx % 4}`, title: account(th.account_id)?.email }) : null,
          th.has_attachments ? icon('attach', 14) : null, th.flagged ? h('span', { class: 'starred' }, icon('star', 14)) : null,
          h('time', { class: 'row-date' }, fmtShort(th.date)))),
      h('div', { class: 'row-sub' }, th.subject ? hl(th.subject) : t('nosubject')),
      h('div', { class: 'row-snip' }, chips, h('span', { class: 'row-snip-t' }, hl(th.snippet)))));
  const quick = h('div', { class: 'row-quick' },
    r.box === 'inbox' ? iconBtn('archive', t('act.archive'), () => cmd.act('archive', [th.id]), 'sm') : null,
    r.box !== 'trash' ? iconBtn('trash', t('act.trash'), () => cmd.act('trash', [th.id]), 'sm') : null,
    r.box === 'inbox' ? iconBtn('clock', t('act.snooze'), (e) => cmd.snoozeMenu(e.currentTarget, [th.id]), 'sm') : null,
    iconBtn(th.unread ? 'mailOpen' : 'mail', t(th.unread ? 'act.read' : 'act.unread'), () => cmd.act(th.unread ? 'read' : 'unread', [th.id]), 'sm'));
  const picked = S.sel.has(th.id);
  const check = h('button', { type: 'button', class: 'row-check', role: 'checkbox', 'aria-checked': String(picked), 'aria-label': t('sel.pick', { who: p.text }), title: t('sel.pick.h'),
    onclick: (e) => cmd.selToggle(th.id, { range: e.shiftKey }) }, icon(picked ? 'boxOn' : 'box', 22));
  // Doğrulama kodu: en yeni kod bir günden eski değilse satırda tek dokunuşla kopyalanır.
  const otp = th.otp && Date.now() - th.otp.date < 86400e3 ? h('div', { class: 'row-extra' }, h('span', { class: 'otp-code' }, th.otp.code), cmd.copyBtn(th.otp.code)) : null;
  const li = h('div', { class: `row ${th.unread ? 'unread' : ''} ${r.t === th.id ? 'sel' : ''} ${picked ? 'picked' : ''}`, role: 'listitem', dataset: { id: th.id } },
    h('span', { class: 'sw sw-l' }, icon('clock', 20), t('act.snooze')), h('span', { class: 'sw sw-r' }, t('act.archive'), icon('archive', 20)), main, check, otp, quick);
  // Seçim: Shift ile aralık, Ctrl/Cmd ile tek tek; telefonda seçim kipindeyken dokunuş seçer.
  main.addEventListener('click', (e) => {
    if (Date.now() < heldUntil) { e.preventDefault(); return; }
    if (e.shiftKey || ((e.ctrlKey || e.metaKey) && S.sel.size) || (S.sel.size && S.selTouch)) { e.preventDefault(); cmd.selToggle(th.id, { range: e.shiftKey }); }
  });
  hold(li, th);
  if (r.box === 'inbox') swipe(li, main, th);
  return li;
}
// Telefonda uzun basış seçim kipini başlatır.
let heldUntil = 0, touching = 0;
function hold(li, th) {
  let timer = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  li.addEventListener('touchstart', (e) => {
    touching = Date.now();
    if (e.touches.length > 1 || e.target.closest('.row-extra, .row-check')) return;
    timer = setTimeout(() => { timer = null; heldUntil = Date.now() + 900; S.selTouch = true; navigator.vibrate?.(12); cmd.selToggle(th.id); }, 480);
  }, { passive: true });
  li.addEventListener('touchmove', cancel, { passive: true });
  li.addEventListener('touchend', cancel); li.addEventListener('touchcancel', cancel);
  li.addEventListener('contextmenu', (e) => { if (Date.now() - touching < 1500) e.preventDefault(); });   // uzun basışta bağlantı menüsü çıkmasın
}

// Dokunmatik: sola kaydır arşivle, sağa kaydır ertele. Satır parmağı birebir izler; eşik (96 px) geçilince eylem "kurulur".
function swipe(li, main, th) {
  let x0 = 0, y0 = 0, dx = 0, on = null, armed = false;
  li.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; on = null; armed = false; }, { passive: true });
  li.addEventListener('touchmove', (e) => {
    if (S.sel.size) return;
    dx = e.touches[0].clientX - x0; const dy = e.touches[0].clientY - y0;
    if (on === null) { if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) on = true; else if (Math.abs(dy) > 12) on = false; }
    if (!on) return;
    main.style.transform = `translateX(${dx}px)`; main.style.transition = 'none';
    li.dataset.sw = dx < 0 ? 'r' : 'l';
    const now = Math.abs(dx) > 96;
    if (now !== armed) { armed = now; li.classList.toggle('armed', now); if (now) navigator.vibrate?.(8); }
  }, { passive: true });
  li.addEventListener('touchend', (e) => {
    if (!on) return;
    e.preventDefault();
    const go = Math.abs(dx) > 96, left = dx < 0;
    main.style.transition = '';
    // Arşiv: satır geldiği yönde ekrandan çıkar, eylem hemen uygulanır (geri al bildirimiyle).
    main.style.transform = go && left ? 'translateX(-105%)' : '';
    if (!(go && left)) { li.classList.remove('armed'); setTimeout(() => { if (!main.style.transform) delete li.dataset.sw; }, 320); }
    if (go) { if (left) cmd.act('archive', [th.id]); else cmd.snoozeMenu(li, [th.id]); }
    // Arşiv satırı bu görünümden kaldırmadıysa (ör. aramada) satır ekran dışında kalmasın: renderRows aynı düğümü yeniden kullanır.
    if (go && left && S.threads.some((x) => x.id === th.id)) { main.style.transform = ''; li.classList.remove('armed'); delete li.dataset.sw; }
  });
  li.addEventListener('touchcancel', () => { main.style.transition = ''; main.style.transform = ''; li.classList.remove('armed'); delete li.dataset.sw; on = null; });
}

function draftRow(d) {
  return h('div', { class: 'row', role: 'listitem' }, h('button', { type: 'button', class: 'row-main', onclick: () => cmd.openCompose({ draft: d }) },
    h('i', { class: 'unread-dot' }), h('span', { class: 'av plain', 'aria-hidden': 'true' }, icon('draft', 18)),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-top' }, h('span', { class: 'row-who' }, (d.to || []).map((x) => (typeof x === 'string' ? x : nameOf(x))).join(', ') || t('draft.norecipient')),
        h('span', { class: 'row-meta' }, h('span', { class: 'chip' }, t('draft.local')), h('time', { class: 'row-date' }, fmtShort(d.updated_at)))),
      h('div', { class: 'row-sub' }, d.subject || t('nosubject')),
      h('div', { class: 'row-snip' }, h('span', { class: 'row-snip-t' }, (d.text || '').trim().slice(0, 140))))));
}
function outboxRow(o) {
  const failed = o.status === 'failed';
  return h('div', { class: 'row static', role: 'listitem' }, h('div', { class: 'row-main' },
    h('i', { class: 'unread-dot' }), h('span', { class: `av plain ${failed ? 'bad' : ''}`, 'aria-hidden': 'true' }, icon(failed ? 'alert' : 'clock', 18)),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-top' }, h('span', { class: 'row-who' }, o.to.map(nameOf).join(', ')), h('span', { class: 'row-meta' }, h('time', { class: 'row-date' }, fmtWhen(o.send_at)))),
      h('div', { class: 'row-sub' }, o.subject || t('nosubject')),
      h('div', { class: `row-snip wrap ${failed ? 'bad' : ''}` }, failed ? cmd.outboxError(o.error) : t(o.status === 'sending' ? 'outbox.sending' : 'outbox.scheduled', { when: fmtWhen(o.send_at) })),
      h('div', { class: 'row-acts' },
        failed ? h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.retryOutbox(o) }, t('outbox.retry')) : null,
        o.status !== 'sending' ? h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.cancelOutbox(o.id) }, t(failed ? 'outbox.todraft' : 'outbox.cancel')) : null))));
}
function screenerRow(s) {
  return h('div', { class: 'row static', role: 'listitem' }, h('div', { class: 'row-main' },
    h('i', { class: 'unread-dot' }), avatar(s),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-top' }, h('span', { class: 'row-who' }, s.name || s.email), s.count > 1 ? h('span', { class: 'row-n' }, s.count) : null, h('span', { class: 'row-meta' }, h('time', { class: 'row-date' }, fmtShort(s.latest_date)))),
      h('div', { class: 'row-sub muted' }, s.email),
      h('div', { class: 'row-snip' }, h('span', { class: 'row-snip-t' }, s.latest_subject)),
      h('div', { class: 'row-acts' },
        h('button', { type: 'button', class: 'btn sm primary', onclick: () => cmd.screen(s, 'accept') }, icon('check', 16), t('screener.accept')),
        h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.screen(s, 'block') }, t('screener.block'))))));
}

const EMPTY = { inbox: 'inbox', starred: 'star', snoozed: 'clock', screener: 'screener', drafts: 'draft', outbox: 'outbox', sent: 'send', archive: 'archive', spam: 'spam', trash: 'trash', all: 'all', folder: 'folder' };
function skeleton() { return h('div', { class: 'skel', 'aria-hidden': 'true' }, Array.from({ length: 9 }, () => h('div', { class: 'skel-row' }, h('i', { class: 'sk av' }), h('div', {}, h('i', { class: 'sk l1' }), h('i', { class: 'sk l2' }), h('i', { class: 'sk l3' }))))); }
let rowCache = new Map();
function renderRows() {
  const el = $('#list'); if (!el) return;
  const sc = $('#lscroll'), r = S.route, keep = sc.scrollTop;
  el.setAttribute('aria-busy', String(S.loading));
  const tool = cmd.tools[r.box];
  if (!S.listLoaded) { clear(el, skeleton()); return; }
  if (S.listError) {
    clear(el, h('div', { class: 'empty' }, icon('alert', 36), h('h2', {}, t('list.error')), h('p', {}, errText(S.listError)),
      h('button', { type: 'button', class: 'btn', onclick: () => loadList() }, t('retry'))));
    return;
  }
  if (tool) { clear(el, h('div', { class: 'rows-in tool' }, tool.render())); sc.scrollTop = keep; return; }
  const parts = [];
  if (r.box === 'outbox') parts.push(S.outbox.map(outboxRow));
  if (r.box === 'drafts' && !r.q) parts.push(S.drafts.map(draftRow));
  if (r.box === 'screener' && !r.q) {
    parts.push(h('p', { class: 'list-note' }, t('screener.note')), S.screener.senders.map(screenerRow));
    if (S.threads.length) parts.push(h('div', { class: 'list-sep' }, t('screener.mails')));
  }
  if (r.box !== 'outbox') {
    // Değişmeyen satırın düğümü yeniden kullanılır: canlı yenileme sırasında tıklama ve odak kaybolmasın.
    const next = new Map(), ctx = `${listKey(r)}|${S.accounts.length}|${lang()}|${!!S.sel.size}`;
    parts.push(S.threads.map((th) => {
      const sig = `${JSON.stringify(th)}|${ctx}|${S.search?.terms.join(' ')}|${r.t === th.id}|${S.sel.has(th.id)}`, old = rowCache.get(th.id);
      const hit = old && old.sig === sig ? old : { sig, el: threadRow(th) };
      next.set(th.id, hit); return hit.el;
    }));
    rowCache = next;
  }
  const n = r.box === 'outbox' ? S.outbox.length : S.threads.length + (r.box === 'drafts' ? S.drafts.length : 0) + (r.box === 'screener' ? S.screener.senders.length : 0);
  const syncing = !r.q && ['inbox', 'all', 'sent', 'archive'].includes(r.box) && firstSync(r.account);
  if (!n && syncing) {
    // İlk eşitleme: boş kutu yerine "geliyor" hissi.
    parts.length = 0;
    parts.push(h('div', { class: 'sync-note', role: 'status' }, h('i', { class: 'dot sync' }), h('div', {}, h('b', {}, t('sync.first.t')), h('span', {}, t('sync.first.d')))), skeleton());
  } else if (!n) {
    const key = r.q ? 'search' : r.box === 'inbox' ? `inbox` : r.box;
    parts.length = 0;
    parts.push(h('div', { class: 'empty' }, icon(r.q ? 'search' : EMPTY[r.box] || 'inbox', 36), h('h2', {}, t(`empty.${key}.t`)), h('p', {}, t(`empty.${key}.d`)), olderBtn()));
  } else if (!S.cursor && r.box !== 'outbox') parts.push(h('div', { class: 'list-end' }, olderBtn() || t('list.end')));
  else if (S.cursor) parts.push(h('div', { class: 'list-end' }, t('loading')));
  if (n && syncing) parts.unshift(h('div', { class: 'sync-note', role: 'status' }, h('i', { class: 'dot sync' }), h('div', {}, h('b', {}, t('sync.first.t')), h('span', {}, t('sync.more')))));
  clear(el, h('div', { role: 'list', class: `rows-in ${S.sel.size ? 'selecting' : ''}` }, parts));
  sc.scrollTop = keep;
}
cmd.renderRows = renderRows;
// "Daha eskileri getir": klasör başına ilk eşitleme sınırının ötesi.
function olderBtn() {
  const r = S.route; if (r.q || S.session.demo) return null;
  const role = { inbox: 'inbox', sent: 'sent', archive: 'archive', trash: 'trash', spam: 'spam' }[r.box];
  const fs = r.box === 'folder' ? S.folders.filter((f) => f.id === r.folder) : role ? S.folders.filter((f) => f.role === role && (!r.account || f.account_id === r.account)) : [];
  if (!fs.length) return null;
  const b = h('button', { type: 'button', class: 'btn sm', onclick: async () => {
    b.disabled = true; b.textContent = t('loading');
    try { const res = await Promise.all(fs.map((f) => post(`/api/folders/${f.id}/older`, {}))); const n = res.reduce((x, y) => x + y.loaded, 0); toast({ text: n ? t('older.loaded', { n }) : t('older.none') }); loadList({ silent: true }); }
    catch (e) { toastErr(errText(e)); b.disabled = false; b.textContent = t('older'); }
  } }, t('older'));
  return b;
}
function markSelected() {
  rowCache.clear();
  for (const el of $$('#list .row')) { const on = Number(el.dataset.id) === S.route.t; el.classList.toggle('sel', on); $('.row-main', el)?.setAttribute('aria-current', on ? 'true' : 'false'); }
}

// ---- giriş ve açılış ----
function centerCard(...kids) { clear(root, h('div', { class: 'center' }, h('div', { class: 'card-login' }, h('div', { class: 'brand big' }, logo(40), h('span', { class: 'brand-n' }, 'Kumru')), kids))); }
function showLogin() {
  const s = S.session;
  if (!s.password_login) { centerCard(h('h1', {}, t('login.title')), h('p', {}, t('login.restart')), h('pre', { class: 'code' }, 'npx kumru')); return; }
  const pw = h('input', { type: 'password', class: 'inp', autocomplete: 'current-password', 'aria-label': t('login.password'), placeholder: t('login.password'), required: true });
  const err = h('p', { class: 'form-err', role: 'alert' });
  centerCard(h('h1', {}, t('login.title')), h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { await post('/api/login', { password: pw.value }); start(); } catch (x) { err.textContent = errText(x); pw.select(); }
  } }, pw, err, h('button', { class: 'btn primary', type: 'submit' }, t('login.submit'))));
  pw.focus();
}
function showOffline() {
  centerCard(h('h1', {}, t('offline.title')), h('p', {}, t('offline.text')), h('button', { type: 'button', class: 'btn primary', onclick: () => start() }, t('retry')));
}
window.addEventListener('kumru:unauth', () => { if (S.session?.authenticated) { S.session.authenticated = false; showLogin(); } });

let started = false;
async function start() {
  setLang((() => { try { return localStorage.getItem('kumru.lang'); } catch { return null; } })());
  const key = new URLSearchParams(location.hash.slice(1)).get('key');
  if (key) {
    history.replaceState(null, '', '/');   // anahtar adres çubuğunda kalmasın
    try { await post('/api/login', { key }); } catch { /* aşağıda oturum durumuna göre giriş ekranı çıkar */ }
  }
  try { S.session = await get('/api/session'); } catch (e) { if (e instanceof ApiError && e.code === 'offline') return showOffline(); throw e; }
  if (!S.session.authenticated) return showLogin();
  try {
    [S.settings, S.ai] = await Promise.all([get('/api/settings'), get('/api/ai/status')]);
    try { const [s, tp] = await Promise.all([get('/api/searches'), get('/api/templates')]); S.searches = s.searches; S.templates = tp.templates; } catch { /* eski sunucu: görünümler boş kalır */ }
    const [f, a] = await Promise.all([get('/api/folders'), get('/api/accounts')]);
    S.folders = f.folders; S.counts = f.counts; S.accounts = a.accounts;
    S.schoolSeen = (await get('/api/threads?box=inbox&tab=school&limit=1').catch(() => ({ threads: [] }))).threads.length > 0;
  } catch (e) { if (e.code === 'offline') return showOffline(); if (e.status === 401) return; throw e; }
  applyPrefs();
  shown = snapshot();
  S.narrow = mqNarrow.matches;
  renderShell();
  if (!started) {
    started = true;
    window.addEventListener('hashchange', onRoute);
    mqNarrow.addEventListener('change', () => { S.narrow = mqNarrow.matches; cmd.renderThread(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) cmd.showUnread(); });
    connectEvents();
  }
  S.listLoaded = false;
  cmd.showUnread();
  onRoute();
  if (!S.accounts.length) cmd.openWizard({ first: true });
}
cmd.restart = start;
start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
