// Ayarlar ve hesap ekleme sihirbazı.
import { h, add, clear, $ } from './dom.js';
import { icon } from './icons.js';
import { get, post, patch, del } from './api.js';
import { t, lang, errText } from './i18n.js';
import { S, cmd, accStatus, fmtWhen, fmtSize } from './store.js';
import { toast, toastErr, dialog, confirm, field, toggle } from './ui.js';
import { oauthStatus, unavailable, runFlow } from './oauth.js';

async function save(p) {
  try {
    S.settings = await patch('/api/settings', p);
    S.ai = await get('/api/ai/status');
    cmd.applyPrefs();
    return true;
  } catch (e) { toastErr(errText(e)); redraw?.(); return false; }   // kaydedilmeyen ayar ekranda değişmiş görünmesin
}
const seg = (label, value, opts, on) => h('fieldset', { class: 'seg' }, h('legend', {}, label),
  opts.map(([v, l]) => h('label', {}, h('input', { type: 'radio', name: label, value: v, checked: v === value, onchange: () => on(v) }), h('span', {}, l))));

const TABS = ['general', 'look', 'accounts', 'oauth', 'inbox', 'templates', 'ai', 'storage', 'about'];
const TAB_ICON = { look: 'sun', general: 'settings', accounts: 'user', oauth: 'shield', inbox: 'inbox', templates: 'draft', ai: 'summary', storage: 'folder', about: 'info' };
// Süren giriş akışı varken pencere kapatılırsa akış tamamlanmaz: önce sorulur, sonra iptal ucu çağrılır.
const flowGuard = (cur) => async () => { const f = cur(); if (!f?.active()) return true; if (!await confirm({ title: t('oauth.leave.t'), text: t('oauth.leave.q'), ok: t('oauth.leave.ok'), danger: true })) return false; await f.cancel(); return true; };
// "Yeniden giriş yap": hesap silinmez; aynı başlatma ucu {account_id} ile çağrılır (API.md OAuth §4).
function reauth(a, kind, refresh) {
  const box = h('div', { class: 'oa' }); let fl = null;
  const dd = dialog({ title: `${t('oauth.reauth')}: ${a.email}`, cls: 'rule', body: box, beforeClose: flowGuard(() => fl), onClose: () => fl?.cancel() });
  fl = runFlow(box, kind, { account_id: a.id }, { onBack: () => dd.close(), onDone: async () => { dd.close(); await cmd.loadMeta(); toast({ text: t('oauth.reauth.done'), duration: 4000 }); refresh(); } });
}
let provHelp = null;   // sağlayıcı yardım adımları (kimlik hatasında hesap satırında gösterilir)
// Bildirim: sunucu ayarı (notify) + bu tarayıcının izni ayrı ayrı gösterilir; altında kapsam, sessiz saatler ve rozet.
const QUIETS = ['', '22:00-07:00', '23:00-07:00', '00:00-08:00'];
const pick = (label, value, opts, on, hint) => field(label, h('select', { class: 'inp narrow', onchange: (e) => on(e.target.value) },
  opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l))), hint);
function notifyBlock(refresh) {
  const st = cmd.notifyState(), s = S.settings;
  return h('section', { class: 'stack tight' },
    pick(t('set.nscope'), s.notify_scope || 'important', ['important', 'approved', 'school', 'all', 'off'].map((k) => [k, t(`nscope.${k}`)]), (v) => save({ notify_scope: v }), t('set.nscope.h')),
    pick(t('set.quiet'), s.quiet_hours || '', [...new Set([...QUIETS, s.quiet_hours || ''])].map((q) => [q, q || t('set.off')]),
      (v) => save({ quiet_hours: v, quiet_tz_offset: new Date().getTimezoneOffset() }), t('set.quiet.h')),
    pick(t('set.badge'), s.badge_scope || 'important', ['important', 'inbox', 'off'].map((k) => [k, t(`bscope.${k}`)]), (v) => save({ badge_scope: v }), t('set.badge.h')),
    toggle(t('set.notify'), S.settings.notify, async (v) => { if (await save({ notify: v })) { if (v && cmd.notifyState() === 'default') await cmd.notifyRequest(); refresh(); cmd.renderNotice(); } }, t('set.notify.h')),
    !S.settings.notify ? null
      : st === 'granted' ? h('p', { class: 'note' }, icon('check', 16), t('notify.granted'))
        : st === 'default' ? h('p', { class: 'note' }, icon('bell', 16), h('span', { class: 'note-t' }, t('notify.default')), h('button', { type: 'button', class: 'btn sm', onclick: async () => { await cmd.notifyRequest(); refresh(); } }, t('notify.ask.yes')))
          : h('p', { class: 'note warn' }, icon('info', 16), t(st === 'denied' ? 'notify.denied' : 'notify.unsupported')));
}
// Hesap durumu: düzey, ne oldu/ne yapmalı, son eşitleme ve "Yeniden dene" (sunucu zaten kendiliğinden dener; bu hemen dener).
cmd.retrySync = async (a) => {
  try { await post(`/api/accounts/${a.id}/sync`); toast({ text: t('acc.retrying'), duration: 2500 }); } catch (e) { toastErr(errText(e)); }
};
function statusBlock(a) {
  const st = accStatus(a), help = st.state === 'auth_error' ? provHelp?.find((p) => p.id === a.provider) : null, steps = help?.help?.[lang()] || help?.help?.tr || [];
  return h('div', { class: `acc-st ${st.level}`, role: 'status', dataset: { acc: a.id } }, st.level === 'sync' || st.level === 'ok' ? h('i', { class: `dot ${st.level}` }) : icon('alert', 18),
    h('div', {}, h('b', {}, st.text), st.fix || st.detail ? h('span', {}, st.fix || st.detail) : null,
      h('span', { class: 'field-h' }, st.last ? t('acc.last', { when: fmtWhen(st.last) }) : t('sync.never')),
      steps.length ? h('ol', {}, steps.map((x) => h('li', {}, x))) : null,
      help?.help_url ? h('a', { href: help.help_url, target: '_blank', rel: 'noopener noreferrer' }, t('wiz.help.link')) : null),
    st.level === 'warn' || st.level === 'err' ? h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.retrySync(a) }, t('acc.retry')) : null);
}
// Eşitleme durumu değişince açık ayar penceresindeki durum kutuları yerinde yenilenir (yazılan ad/imza bozulmaz).
cmd.accStatusRefresh = () => { for (const el of document.querySelectorAll('.acc-st[data-acc]')) { const a = S.accounts.find((x) => x.id === Number(el.dataset.acc)); if (a) el.replaceWith(statusBlock(a)); } };
let dlg = null;
let redraw = null;   // açık ayar bölmesini sunucudaki değerlerle yeniden çizer
cmd.openSettings = (tab = 'general') => {
  dlg?.close();
  const pane = h('div', { class: 'set-pane', role: 'tabpanel' });
  const nav = h('div', { class: 'set-nav', role: 'tablist', 'aria-label': t('settings') });
  const show = (k) => {
    tab = k;
    clear(nav, TABS.map((x) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(x === k), class: `set-tab ${x === k ? 'on' : ''}`, onclick: () => show(x) }, icon(TAB_ICON[x], 18), t(`set.${x}`))));
    clear(pane, h('p', { class: 'field-h' }, t('loading')));
    Promise.resolve(PANES[k](() => show(k), reopen)).then((n) => { if (tab === k) clear(pane, n); }, (e) => clear(pane, h('p', { class: 'form-err' }, errText(e))));
  };
  const reopen = () => cmd.openSettings(tab);
  redraw = () => show(tab);
  show(tab);
  dlg = dialog({ title: t('settings'), cls: 'settings', body: h('div', { class: 'set' }, nav, pane), onClose: () => { dlg = null; redraw = null; } });
};

// "Şifreyi güncelle": yeni bilgi önce sunucuda sınanır, başarısızsa eski bilgi kalır (API.md §4). Hesap silinmez.
function pwBox(a, st, refresh) {
  const pw = h('input', { type: 'password', class: 'inp', autocomplete: 'off' });
  const user = h('input', { type: 'text', class: 'inp', value: a.username || '', autocomplete: 'off', spellcheck: false });
  const err = h('p', { class: 'form-err', role: 'alert' });
  const go = async () => {
    err.textContent = '';
    const body = {}, u = user.value.trim();
    if (pw.value) body.password = pw.value;
    if (u && u !== a.username) body.username = u;
    // Kullanıcı adı değişiyorsa şifre zorunlu: kayıtlı şifre başka bir kimlikle sunucuya gönderilmez.
    if (!body.password) { err.textContent = t(body.username ? 'err.password_required' : 'acc.pw.need'); pw.focus(); return; }
    try { await patch(`/api/accounts/${a.id}`, body); await cmd.loadMeta(); toast({ text: t('acc.pw.done'), duration: 4000 }); refresh(); }
    catch (e) {
      const bad = e.code === 'connection_failed' ? [e.body.imap, e.body.smtp].find((x) => x && !x.ok) : null;
      err.textContent = bad ? `${t(`conn.${bad.code}`, null, bad.message)}. ${t(`conn.${bad.code}.fix`, null, '')}` : errText(e);
    }
  };
  return h('details', { class: 'fold acc-pw', open: st.state === 'auth_error' }, h('summary', {}, t('acc.pw')),
    h('div', { class: 'stack' }, field(t('acc.pw.new'), pw, t('acc.pw.h')), field(t('wiz.username'), user, t('acc.pw.user.h')), err,
      h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn primary sm', onclick: go }, t('acc.pw.go')))));
}

// Okul alan adları (API.md §12 school_domains). Sunucu alan adını doğrular; hata iletisi gösterilir.
const addDomain = async (d, refresh) => {
  const v = d.trim().replace(/^@/, '').toLowerCase(); if (!v) return false;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) { toastErr(t('sch.bad')); return false; }
  const cur = S.settings.school_domains || [];
  if (!cur.includes(v) && !await save({ school_domains: [...cur, v] })) return false;
  cmd.loadMeta(); cmd.softReload(); refresh?.(); return true;
};
// Hesap Microsoft 365 ya da .edu/.k12 alanındaysa: "Bu okul hesabı mı?" Evet dersen alan adı ayara eklenir.
function schoolOffer(a, refresh) {
  const d = a.school_suggestion;
  if (!d || (S.settings.school_domains || []).includes(d)) return null;
  const box = h('div', { class: 'note school-q', role: 'group' }, icon('info', 16), h('span', { class: 'note-t' }, h('b', {}, t('sch.q', { d })), ' ', t('sch.q.d')),
    h('button', { type: 'button', class: 'btn sm primary', onclick: async () => { if (await addDomain(d, refresh)) { box.remove(); toast({ text: t('saved'), duration: 2500 }); } } }, t('sch.yes')),
    h('button', { type: 'button', class: 'btn sm', onclick: () => box.remove() }, t('sch.no')));
  return box;
}
function schoolBlock(refresh) {
  const list = S.settings.school_domains || [], inp = h('input', { type: 'text', class: 'inp', autocomplete: 'off', spellcheck: false, placeholder: 'okul.example.com', 'aria-label': t('sch.field') });
  return h('section', { class: 'stack tight' }, h('h3', {}, t('sch.title')), h('p', { class: 'field-h' }, t('sch.h')),
    list.length ? h('ul', { class: 'plain' }, list.map((d) => h('li', {}, h('span', {}, d),
      h('button', { type: 'button', class: 'btn sm', 'aria-label': `${t('sch.remove')}: ${d}`, onclick: async () => { if (await save({ school_domains: list.filter((x) => x !== d) })) { cmd.softReload(); refresh(); } } }, t('sch.remove'))))) : h('p', { class: 'field-h' }, t('sch.none')),
    h('form', { class: 'inline', onsubmit: async (e) => { e.preventDefault(); await addDomain(inp.value, refresh); } }, inp, h('button', { type: 'submit', class: 'btn' }, icon('plus', 18), t('sch.add'))));
}

const PANES = {
  general: (_, reopen) => {
    const s = S.settings;
    return h('div', { class: 'stack' },
      seg(t('set.language'), s.language, [['auto', t('set.auto')], ['tr', 'Türkçe'], ['en', 'English']], async (v) => { if (await save({ language: v })) reopen(); }),
      field(t('set.undo'), h('select', { class: 'inp narrow', onchange: (e) => save({ undo_send_seconds: Number(e.target.value) }) },
        [0, 5, 10, 20, 30, 60].map((n) => h('option', { value: n, selected: n === s.undo_send_seconds }, n ? t('set.seconds', { n }) : t('set.off')))), t('set.undo.h')),
      notifyBlock(reopen),
      toggle(t('set.images_auto'), !!s.images_auto, (v) => save({ images_auto: v }), t('set.images_auto.h')),
      field(t('set.lazy'), h('select', { class: 'inp narrow', onchange: (e) => save({ attachment_lazy_bytes: Number(e.target.value) }) },
        [...new Set([0, 1048576, 5242880, 26214400, s.attachment_lazy_bytes])].sort((a, b) => a - b).map((n) => h('option', { value: n, selected: n === s.attachment_lazy_bytes }, n ? t('set.lazy.over', { n: Math.round(n / 104857.6) / 10 }) : t('set.lazy.all')))), t('set.lazy.h')),
      field(t('set.synclimit'), h('input', { type: 'number', class: 'inp narrow', min: 10, max: 5000, value: s.sync_limit, onchange: (e) => save({ sync_limit: Math.min(5000, Math.max(10, Number(e.target.value) || 500)) }) }), t('set.synclimit.h')));
  },
  // Görünüm: tema (açık/koyu) ve ondan bağımsız stil. Stil yalnız tasarım değişkenlerini değiştirir; düzen aynıdır.
  look: (refresh) => {
    const cur = cmd.getStyle();
    return h('div', { class: 'stack' },
      seg(t('set.theme'), S.settings.theme, [['auto', t('set.auto')], ['light', t('set.light')], ['dark', t('set.dark')]], (v) => save({ theme: v })),
      h('fieldset', { class: 'style-list' }, h('legend', {}, t('set.style')),
        ['sade', 'canli', 'keskin'].map((k) => h('label', { class: `style-o s-${k}` },
          h('input', { type: 'radio', name: 'style', value: k, checked: k === cur, onchange: () => { cmd.setStyle(k); refresh(); } }),
          h('span', { class: 'style-p', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {})),
          h('span', { class: 'style-t' }, h('b', {}, t(`style.${k}`)), h('span', { class: 'field-h' }, t(`style.${k}.h`)))))),
      h('p', { class: 'field-h' }, t('set.style.h')));
  },
  accounts: async (refresh) => {
    if (!provHelp && S.accounts.some((a) => a.status?.state === 'auth_error' || a.auth === 'oauth')) { try { provHelp = (await get('/api/providers')).providers; } catch { /* adımlar olmadan da metin yeterli */ } }
    return h('div', { class: 'stack' },
    S.accounts.map((a) => {
      const name = h('input', { type: 'text', class: 'inp', value: a.name || '' });
      const sig = h('textarea', { class: 'inp', rows: 3 }); sig.value = a.signature || '';
      const st = accStatus(a);
      return h('section', { class: 'acc' },
        h('header', {}, cmd.avatar(a), h('div', {}, h('b', {}, a.email), h('span', { class: 'field-h' }, `${a.imap?.host || ''} · ${a.provider}`))),
        statusBlock(a), schoolOffer(a, refresh),
        a.auth === 'oauth'
          ? (st.state === 'auth_error' ? h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn primary', onclick: () => reauth(a, provHelp?.find((p) => p.id === a.provider)?.oauth || (a.provider === 'gmail' ? 'google' : 'microsoft'), refresh) }, icon('shield', 18), t('oauth.reauth'))) : h('p', { class: 'field-h' }, t('oauth.acc.note')))
          : pwBox(a, st, refresh),
        field(t('acc.name'), name), field(t('acc.signature'), sig, t('acc.signature.h')),
        h('div', { class: 'inline' },
          h('button', { type: 'button', class: 'btn primary sm', onclick: async () => { try { await patch(`/api/accounts/${a.id}`, { name: name.value, signature: sig.value }); await cmd.loadMeta(); toast({ text: t('saved'), duration: 2500 }); } catch (e) { toastErr(errText(e)); } } }, t('save')),
          h('button', { type: 'button', class: 'btn sm', onclick: async () => { try { await post(`/api/accounts/${a.id}/sync`); toast({ text: t('acc.syncing'), duration: 2500 }); } catch (e) { toastErr(errText(e)); } } }, t('acc.sync')),
          h('span', { class: 'grow' }),
          h('button', { type: 'button', class: 'btn sm danger-o', onclick: async () => {
            if (!await confirm({ title: t('acc.remove'), text: t('acc.remove.q', { email: a.email }), ok: t('acc.remove'), danger: true })) return;
            try { await del(`/api/accounts/${a.id}`); await cmd.loadMeta(); cmd.goBox('inbox', { account: null }); refresh(); } catch (e) { toastErr(errText(e)); }
          } }, t('acc.remove'))));
    }),
    h('button', { type: 'button', class: 'btn', onclick: () => { dlg?.close(); cmd.openWizard({}); } }, icon('plus', 18), t('acc.add')));
  },
  // Kullanıcının kendi uygulama kimlikleri. Sır yalnız yazılır, geri gösterilmez (API.md §12).
  oauth: async (refresh) => {
    const s = S.settings, st = await oauthStatus(), L = lang();
    const how = (kind) => { const x = st?.[kind]?.setup, steps = x?.[L] || x?.tr || []; return steps.length ? h('details', { class: 'fold' }, h('summary', {}, t('oauth.set.how')), h('ol', { class: 'oa-how' }, steps.map((v) => h('li', {}, v))),
      /^https:\/\//.test(x.url || '') ? h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, t('oauth.need.doc')) : null) : null; };
    const put = async (p) => { if (await save(p)) { toast({ text: t('saved'), duration: 2500 }); refresh(); } };
    const ms = h('input', { type: 'text', class: 'inp', id: 'oa-ms-id', value: s.oauth_microsoft_client_id || '', autocomplete: 'off', spellcheck: false, placeholder: '00000000-0000-0000-0000-000000000000' });
    const gid = h('input', { type: 'text', class: 'inp', id: 'oa-g-id', value: s.oauth_google_client_id || '', autocomplete: 'off', spellcheck: false, placeholder: '....apps.googleusercontent.com' });
    const gsec = h('input', { type: 'password', class: 'inp', id: 'oa-g-secret', autocomplete: 'off', placeholder: s.oauth_google_has_secret ? t('oauth.set.secret.saved') : '' });
    return h('div', { class: 'stack' },
      h('p', {}, t('oauth.set.intro')), h('p', { class: 'field-h' }, t('oauth.set.why')),
      h('section', { class: 'acc', 'aria-label': 'Microsoft' }, h('header', {}, h('div', {}, h('b', {}, 'Microsoft'), h('span', { class: 'field-h' }, t('oauth.set.ms.h')))),
        field(t('oauth.set.id'), ms), how('microsoft'),
        h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn primary sm', onclick: () => put({ oauth_microsoft_client_id: ms.value.trim() }) }, t('save')),
          s.oauth_microsoft_client_id ? h('button', { type: 'button', class: 'btn sm danger-o', onclick: () => put({ oauth_microsoft_client_id: '' }) }, t('delete')) : null)),
      h('section', { class: 'acc', 'aria-label': 'Google' }, h('header', {}, h('div', {}, h('b', {}, 'Google'), h('span', { class: 'field-h' }, t('oauth.set.g.h')))),
        field(t('oauth.set.id'), gid), field(t('oauth.set.secret'), gsec, t('oauth.set.secret.h')), how('google'),
        st?.google?.reason === 'not_loopback' ? h('p', { class: 'note warn' }, icon('info', 16), h('span', { class: 'note-t' }, t('oauth.why.not_loopback'))) : null,
        h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn primary sm', onclick: () => {
          // Kimlik değişirken sır verilmezse sunucu kayıtlı sırrı siler: yeniden yazılması istenir.
          const id = gid.value.trim(), p = { oauth_google_client_id: id };
          if (gsec.value) p.oauth_google_client_secret = gsec.value;
          else if (id !== (s.oauth_google_client_id || '') && s.oauth_google_has_secret) { toastErr(t('oauth.set.secret.again')); gsec.focus(); return; }
          return put(p);
        } }, t('save')),
          s.oauth_google_client_id || s.oauth_google_has_secret ? h('button', { type: 'button', class: 'btn sm danger-o', onclick: () => put({ oauth_google_client_id: '', oauth_google_client_secret: null }) }, t('delete')) : null)));
  },
  templates: (refresh) => cmd.templatesPane(refresh),
  inbox: async (refresh) => {
    const [sc, ru, rem] = await Promise.all([get('/api/screener'), get('/api/rules'), get('/api/reminders').catch(() => ({ reminders: [] }))]);
    return h('div', { class: 'stack' },
      schoolBlock(refresh),
      toggle(t('set.screener'), S.settings.screener, (v) => save({ screener: v, screener_asked: true }), t('set.screener.h')),
      sc.blocked.length ? h('section', {}, h('h3', {}, t('set.blocked')), h('ul', { class: 'plain' }, sc.blocked.map((e) => h('li', {}, h('span', {}, e),
        h('button', { type: 'button', class: 'btn sm', onclick: async () => { try { await post('/api/screener', { email: e, decision: 'accept' }); refresh(); } catch (x) { toastErr(errText(x)); } } }, t('set.unblock')))))) : null,
      rem.reminders.length ? h('section', {}, h('h3', {}, t('set.reminders')), h('ul', { class: 'plain' }, rem.reminders.map((x) => h('li', {}, h('span', {}, h('b', {}, x.subject || t('nosubject')), h('span', { class: 'field-h' }, t('set.reminders.due', { when: fmtWhen(x.due_at) }))),
        h('button', { type: 'button', class: 'btn sm', 'aria-label': `${t('remind.cancel')}: ${x.subject || ''}`, onclick: async () => { try { await del(`/api/reminders/${x.id}`); refresh(); } catch (e) { toastErr(errText(e)); } } }, t('remind.cancel')))))) : null,
      h('section', {}, h('h3', {}, t('set.rules')), h('p', { class: 'field-h' }, t('set.rules.h')),
        ru.rules.length ? h('ul', { class: 'plain' }, ru.rules.map((r) => h('li', {}, h('span', {}, h('b', {}, r.description || cmd.ruleText(r)), h('span', { class: 'field-h' }, cmd.ruleText(r))),
          h('button', { type: 'button', class: 'btn sm', 'aria-label': `${t('delete')}: ${r.description}`, onclick: async () => { try { await del(`/api/rules/${r.id}`); refresh(); } catch (x) { toastErr(errText(x)); } } }, t('delete'))))) : h('p', { class: 'field-h' }, t('set.rules.none')),
        h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn', onclick: () => cmd.openRule(refresh) }, icon('plus', 18), t('rule.new')),
          h('button', { type: 'button', class: 'btn', onclick: () => { dlg?.close(); cmd.goBox('rules'); } }, icon('rule', 18), t('rules.manage')))));
  },
  ai: (refresh) => {
    const s = S.settings;
    // Ana anahtar: kapalıyken sağlayıcı ayarı bile gösterilmez, hiçbir AI isteği yapılmaz (API.md §12 ai_enabled).
    const master = toggle(t('ai.master'), s.ai_enabled !== false, async (v) => { if (await save({ ai_enabled: v })) refresh(); }, t('ai.master.h'));
    if (s.ai_enabled === false) return h('div', { class: 'stack' }, master, h('p', { class: 'note' }, icon('info', 16), t('ai.master.off')));
    const prov = h('select', { class: 'inp' }, [['', t('ai.off')], ['anthropic', 'Anthropic (Claude)'], ['openai', t('ai.p.openai')], ['ollama', t('ai.p.ollama')], ...(s.ai_provider === 'mock' ? [['mock', t('ai.p.mock')]] : [])]
      .map(([v, l]) => h('option', { value: v, selected: (s.ai_provider || '') === v }, l)));
    const model = h('input', { type: 'text', class: 'inp', value: s.ai_model || '', autocomplete: 'off', spellcheck: false });
    const base = h('input', { type: 'url', class: 'inp', value: s.ai_base_url || '', autocomplete: 'off', spellcheck: false });
    const key = h('input', { type: 'password', class: 'inp', autocomplete: 'off', placeholder: s.ai_has_key ? t('ai.key.saved') : '' });
    const fModel = field(t('ai.model'), model), fBase = field(t('ai.base'), base), fKey = field(t('ai.key'), key, t('ai.key.h'));
    const res = h('p', { class: 'ai-res', role: 'status' });
    const sync = () => {
      const p = prov.value;
      fModel.hidden = !p || p === 'mock'; fBase.hidden = !(p === 'openai' || p === 'ollama'); fKey.hidden = !(p === 'anthropic' || p === 'openai');
      model.placeholder = p === 'anthropic' ? 'claude-haiku-5-5' : p === 'ollama' ? 'llama3.2' : '';
      base.placeholder = p === 'ollama' ? 'http://127.0.0.1:11434' : 'https://sunucu.example.com/v1';
    };
    prov.addEventListener('change', sync); sync();
    const body = () => ({ provider: prov.value || null, model: model.value.trim(), base_url: base.value.trim(), ...(key.value ? { api_key: key.value } : {}) });
    const say = (ok, text) => { res.className = `ai-res ${ok ? 'ok' : 'bad'}`; res.textContent = text; };
    const feats = S.ai.configured ? h('section', {}, h('h3', {}, t('ai.features')),
      ['summary', ...(s.ai_features.summary ? ['auto_summary'] : []), 'draft', 'ask', 'today', 'rewrite', 'translate', 'rules', 'classify'].map((f) => toggle(t(`ai.f.${f}`), !!s.ai_features[f], (v) => save({ ai_features: { [f]: v } }), t(`ai.f.${f}.h`))),
      h('h3', {}, t('ai.privacy')),
      S.ai.local ? h('p', { class: 'note' }, icon('shield', 16), t('ai.local')) : toggle(t('ai.mask'), s.ai_mask, (v) => save({ ai_mask: v }), t('ai.mask.h')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.classifyNow() }, t('ai.classify.now'))) : h('p', { class: 'note' }, icon('info', 16), t('ai.off.note'));
    return h('div', { class: 'stack' },
      master, h('p', { class: 'field-h' }, t('ai.intro')),
      field(t('ai.provider'), prov), fModel, fBase, fKey,
      h('div', { class: 'inline' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          say(true, t('ai.testing'));
          try { const r = await post('/api/ai/test', body()); say(r.ok, r.ok ? (r.demo ? t('ai.test.demo') : t('ai.test.ok')) : `${t(`err.${r.error.code}`, null, r.error.message)}`); } catch (e) { say(false, errText(e)); }
        } }, t('ai.test')),
        h('button', { type: 'button', class: 'btn primary', onclick: async () => {
          const b = body();
          const p = { ai_provider: b.provider, ai_model: b.model, ai_base_url: b.base_url, ...(b.api_key ? { ai_api_key: b.api_key } : {}) };
          if (await save(p)) { toast({ text: t('saved'), duration: 2500 }); refresh(); }
        } }, t('save'))),
      res, feats);
  },
  storage: async (refresh) => {
    const d = await get('/api/storage'), s = S.settings, mail = Math.max(0, d.database - d.attachments);
    const total = mail + d.attachments + d.cache || 1;
    const parts = [['mail', t('st.mail'), mail], ['att', t('st.att'), d.attachments], ['cache', t('st.cache'), d.cache]];
    return h('div', { class: 'stack' }, h('p', { class: 'field-h' }, t('st.h')),
      h('div', { class: 'st-bar', role: 'img', 'aria-label': parts.map(([, l, n]) => `${l}: ${fmtSize(n)}`).join(', ') }, parts.map(([k, , n]) => h('i', { class: `st-${k}`, style: `flex-grow:${Math.max(n, total / 200)}` }))),
      h('ul', { class: 'st-list' }, parts.map(([k, l, n]) => h('li', {}, h('i', { class: `st-dot st-${k}`, 'aria-hidden': 'true' }, ''), h('span', {}, l, k === 'att' && d.attachments_removable ? h('span', { class: 'field-h' }, t('st.removable', { n: fmtSize(d.attachments_removable) })) : null), h('b', {}, fmtSize(n))))),
      h('section', { class: 'stack tight' }, h('p', { class: 'field-h' }, t('st.clear.h')),
        h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn', onclick: async () => {
          if (!await confirm({ title: t('st.clear'), text: t('st.clear.q'), ok: t('st.clear'), danger: true })) return;
          try { const r = await post('/api/storage/clear', { cache: true, attachments_older_than_days: 0 }); toast({ text: t('st.cleared', { n: fmtSize((r.cache_bytes || 0) + (r.attachment_bytes || 0)) }) }); refresh(); cmd.softReload(); } catch (e) { toastErr(errText(e)); }
        } }, t('st.clear')))),
      field(t('st.keep'), h('select', { class: 'inp narrow', onchange: (e) => save({ attachment_keep_days: Number(e.target.value) }) },
        [...new Set([0, 30, 90, 180, 365, s.attachment_keep_days || 0])].sort((a, b) => a - b).map((n) => h('option', { value: n, selected: n === (s.attachment_keep_days || 0) }, n ? t('st.days', { n }) : t('st.always')))), t('st.keep.h')));
  },
  about: () => h('div', { class: 'stack' },
    h('p', {}, h('b', {}, `Kumru ${S.session.version}`), S.session.demo ? ` · ${t('demo')}` : ''),
    h('p', {}, t('about.privacy')),
    h('div', { class: 'inline' },
      h('button', { type: 'button', class: 'btn', onclick: () => cmd.openHelp() }, icon('keyboard', 18), t('help.title')),
      h('button', { type: 'button', class: 'btn', onclick: async () => { try { await post('/api/logout'); } catch { /* yine de çık */ } location.reload(); } }, icon('logout', 18), t('logout'))),
    h('p', { class: 'note' }, icon('info', 16), t('logout.h'))),
};

// ---- sihirbaz ----
const SEC = [['tls', 'TLS'], ['starttls', 'STARTTLS'], ['none', 'none']];
cmd.openWizard = async ({ first } = {}) => {
  let data, oa, flow = null;
  // OAuth durumu isteğin geldiği adrese göre değişir: sihirbaz her açılışta yeniden sorar.
  try { [data, oa] = await Promise.all([get('/api/providers'), oauthStatus()]); } catch (e) { toastErr(errText(e)); return; }
  const L = lang();
  const body = h('div', { class: 'wiz' });
  const d = dialog({ title: t(first ? 'wiz.welcome' : 'acc.add'), cls: 'wizard', body, closable: !first, beforeClose: flowGuard(() => flow), onClose: () => flow?.cancel() });
  const toSettings = () => { d.close(); cmd.openSettings('oauth'); };
  const steps = (n) => h('ol', { class: 'wiz-steps', 'aria-label': t('wiz.steps') }, ['wiz.s1', 'wiz.s2', 'wiz.s3'].map((k, i) => h('li', { class: i === n ? 'on' : i < n ? 'done' : '', 'aria-current': i === n ? 'step' : null }, h('i', {}, i + 1), t(k))));

  const pickProvider = () => clear(body, steps(0),
    first ? h('p', { class: 'lead' }, t('wiz.lead')) : null,
    h('div', { class: 'prov-list' }, data.providers.map((p) => h('button', { type: 'button', class: 'prov', onclick: () => creds(p) },
      h('span', { class: 'av', style: `background-color:${{ gmail: '#c5221f', icloud: '#0064e6', fastmail: '#1e3a8a', yahoo: '#6d28d9', outlook: '#0f6cbd', microsoft365: '#c43e1c' }[p.id] || '#5b5b63'}`, 'aria-hidden': 'true' }, p.id === 'other' ? icon('mail', 18) : p.name[0]),
      h('span', { class: 'prov-t' }, h('b', {}, p.id === 'other' ? t('wiz.other') : p.name), h('span', {}, p.imap ? p.imap.host : t('wiz.other.h'))), icon('right', 18)))));

  // Akış ekranı: cihaz kodu ya da Google sekmesi; bitince sihirbazın olağan son adımları.
  const flowScreen = (p, kind, payload) => {
    const box = h('div', { class: 'oa' });
    clear(body, steps(1), box);
    flow = runFlow(box, kind, payload, { help: p.help?.[L] || p.help?.tr || [], helpUrl: p.help_url, onBack: () => { flow = null; creds(p); },
      onDone: async () => { flow = null; await cmd.loadMeta(); if (!S.settings.screener_asked) askScreener(); else done(); } });
  };
  // Yalnız OAuth ile eklenen sağlayıcı (Outlook.com, Microsoft 365): şifre formu hiç gösterilmez.
  const oauthOnly = (p) => {
    const st = oa?.[p.oauth], kind = p.oauth, help = p.help?.[L] || p.help?.tr || [];
    const email = h('input', { type: 'email', class: 'inp', required: true, autocomplete: 'email', placeholder: 'ad@outlook.com' }), name = h('input', { type: 'text', class: 'inp', autocomplete: 'name' });
    const backB = h('button', { type: 'button', class: 'btn', onclick: pickProvider }, t('back'));
    if (!st?.available) { clear(body, steps(1), h('h3', { class: 'oa-h' }, p.name), unavailable(kind, st, toSettings), h('div', { class: 'inline' }, backB)); return; }
    clear(body, steps(1), h('div', { class: 'wiz-cols' },
      h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); flowScreen(p, kind, { provider: p.id, email: email.value.trim(), name: name.value.trim() || undefined }); } },
        h('p', {}, t('oauth.ms.lead')), field(t('wiz.email'), email), field(t('wiz.name'), name, t('wiz.name.h')),
        h('div', { class: 'inline' }, backB, h('button', { type: 'submit', class: 'btn primary' }, icon('shield', 18), t('oauth.ms.go')))),
      h('aside', { class: 'wiz-help' }, h('h3', {}, t('oauth.ms.help')), h('ol', {}, help.map((s) => h('li', {}, s))),
        p.help_url ? h('a', { href: p.help_url, target: '_blank', rel: 'noopener noreferrer' }, t('wiz.help.link')) : null,
        h('p', { class: 'field-h' }, t('oauth.safe')))));
    email.focus();
  };

  const creds = (p) => {
    if (p.oauth_only) return oauthOnly(p);
    const other = p.id === 'other';
    const f = { name: h('input', { type: 'text', class: 'inp', autocomplete: 'name' }), email: h('input', { type: 'email', class: 'inp', required: true, autocomplete: 'email', placeholder: 'ad@example.com' }),
      password: h('input', { type: 'password', class: 'inp', required: true, autocomplete: 'off' }) };
    const srv = (kind, port) => { const o = { host: h('input', { type: 'text', class: 'inp', required: true, placeholder: `${kind}.example.com` }), port: h('input', { type: 'number', class: 'inp', value: port, min: 1, max: 65535, required: true }),
      security: h('select', { class: 'inp' }, SEC.map(([v, l]) => h('option', { value: v }, l))) }; return o; };
    const imap = srv('imap', 993), smtp = srv('smtp', 465), user = h('input', { type: 'text', class: 'inp', autocomplete: 'off' });
    const err = h('div', { class: 'wiz-err', role: 'alert' });
    const go = h('button', { type: 'submit', class: 'btn primary' }, t('wiz.connect'));
    const help = p.help?.[L] || p.help?.tr || [];
    const gmail = p.id === 'gmail';
    const problem = (label, r) => (r && !r.ok ? h('div', { class: 'note bad' }, icon('alert', 16), h('div', {},
      h('b', {}, `${label}: ${t(`conn.${r.code}`, null, r.message)}`), h('p', {}, t(`conn.${r.code}.fix`, null, '')),
      r.detail ? h('details', {}, h('summary', {}, t('wiz.detail')), h('code', {}, r.detail)) : null)) : null);
    const submit = async (e) => {
      e.preventDefault(); clear(err); go.disabled = true; go.textContent = t('wiz.connecting');
      const b = { provider: p.id, email: f.email.value.trim(), password: f.password.value, name: f.name.value.trim() || undefined };
      if (other) { const pack = (o) => ({ host: o.host.value.trim(), port: Number(o.port.value), security: o.security.value }); b.imap = pack(imap); b.smtp = pack(smtp); if (user.value.trim()) b.username = user.value.trim(); }
      try {
        await post('/api/accounts', b);
        await cmd.loadMeta();
        if (!S.settings.screener_asked) askScreener(); else done();
      } catch (x) {
        if (x.code === 'connection_failed') clear(err, problem(t('wiz.incoming'), x.body.imap), problem(t('wiz.outgoing'), x.body.smtp));
        else clear(err, h('div', { class: 'note bad' }, icon('alert', 16), h('span', {}, errText(x))));
        go.disabled = false; go.textContent = t('wiz.connect');
      }
    };
    clear(body, steps(1), h('div', { class: 'wiz-cols' },
      h('form', { class: 'stack', onsubmit: submit },
        field(t('wiz.email'), f.email), field(t(other ? 'wiz.password.other' : 'wiz.password'), f.password, other ? t('wiz.password.other.h') : t('wiz.password.h')), field(t('wiz.name'), f.name, t('wiz.name.h')),
        other ? h('fieldset', { class: 'srv' }, h('legend', {}, t('wiz.incoming')), h('div', { class: 'grid3' }, field(t('wiz.host'), imap.host), field(t('wiz.port'), imap.port), field(t('wiz.security'), imap.security))) : null,
        other ? h('fieldset', { class: 'srv' }, h('legend', {}, t('wiz.outgoing')), h('div', { class: 'grid3' }, field(t('wiz.host'), smtp.host), field(t('wiz.port'), smtp.port), field(t('wiz.security'), smtp.security))) : null,
        other ? field(t('wiz.username'), user, t('wiz.username.h')) : null,
        S.session.demo ? h('p', { class: 'note' }, icon('info', 16), t('wiz.demo')) : null,
        err,
        h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn', onclick: pickProvider }, t('back')), go),
        // Google ile giriş ikincil seçenektir; yalnız kullanılabilirken görünür. Değilse nedeni kısaca yazılır, uygulama şifresi yolu durur.
        p.oauth === 'google' && oa?.google && oa.google.reason !== 'demo' ? (oa.google.available
          ? h('div', { class: 'oa-alt' }, h('span', { class: 'field-h' }, t('oauth.g.or')), h('button', { type: 'button', class: 'btn', id: 'oa-google', onclick: () => { if (f.email.reportValidity()) flowScreen(p, 'google', { email: f.email.value.trim(), name: f.name.value.trim() || undefined }); } }, icon('shield', 18), t('oauth.g.go')))
          : h('p', { class: 'field-h oa-gnote' }, t('oauth.g.off'), ' ', t(`oauth.why.${['no_client_id', 'not_loopback'].includes(oa.google.reason) ? oa.google.reason : 'unknown'}`), ' ',
            oa.google.reason === 'no_client_id' ? h('button', { type: 'button', class: 'linkb', onclick: toSettings }, t('oauth.need.go')) : null)) : null),
      h('aside', { class: 'wiz-help' }, h('h3', {}, t(other ? 'wiz.help.other' : 'wiz.help', { name: p.name })),
        gmail ? h('p', { class: 'note warn' }, icon('shield', 16), h('span', {}, t('wiz.gmail.2fa'))) : null,
        h('ol', {}, help.map((s) => h('li', {}, s))),
        gmail ? h('a', { class: 'btn sm', href: 'https://myaccount.google.com/apppasswords', target: '_blank', rel: 'noopener noreferrer' }, t('wiz.gmail.open')) : null,
        gmail ? h('p', { class: 'field-h' }, t('wiz.gmail.tip')) : null,
        p.help_url ? h('a', { href: p.help_url, target: '_blank', rel: 'noopener noreferrer' }, t('wiz.help.link')) : null,
        h('p', { class: 'field-h' }, t('wiz.help.safe')))));
    f.email.focus();
  };
  const askScreener = () => {
    const set = async (v) => { await save({ screener: v, screener_asked: true }); done(); };
    clear(body, steps(2), h('h3', {}, t('wiz.screener.t')), h('p', {}, t('wiz.screener.d')),
      h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn primary', onclick: () => set(true) }, t('wiz.screener.on')), h('button', { type: 'button', class: 'btn', onclick: () => set(false) }, t('wiz.screener.off'))));
  };
  const done = () => {
    clear(body, steps(2), h('div', { class: 'empty' }, icon('check', 36), h('h2', {}, t('wiz.done.t')), h('p', {}, t('wiz.done.d')),
      S.accounts.map((a) => schoolOffer(a)),
      h('div', { class: 'sync-note', role: 'status' }, h('i', { class: 'dot sync' }), h('div', {}, h('b', {}, t('sync.first.t')), h('span', {}, t('sync.first.d')))),
      h('button', { type: 'button', class: 'btn primary', onclick: () => { d.close(); cmd.goBox('inbox'); cmd.loadList(); } }, t('wiz.done.go'))));
  };
  pickProvider();
};
