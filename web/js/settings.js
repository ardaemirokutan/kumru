// Ayarlar ve hesap ekleme sihirbazı.
import { h, add, clear, $ } from './dom.js';
import { icon } from './icons.js';
import { get, post, patch, del } from './api.js';
import { t, lang, errText } from './i18n.js';
import { S, cmd, accStatus, fmtWhen } from './store.js';
import { toast, toastErr, dialog, confirm, field, toggle } from './ui.js';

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

const TABS = ['general', 'accounts', 'inbox', 'templates', 'ai', 'about'];
const TAB_ICON = { general: 'settings', accounts: 'user', inbox: 'inbox', templates: 'draft', ai: 'summary', about: 'info' };
let provHelp = null;   // sağlayıcı yardım adımları (kimlik hatasında hesap satırında gösterilir)
// Bildirim: sunucu ayarı (notify) + bu tarayıcının izni ayrı ayrı gösterilir.
function notifyBlock(refresh) {
  const st = cmd.notifyState();
  return h('section', { class: 'stack tight' },
    toggle(t('set.notify'), S.settings.notify, async (v) => { if (await save({ notify: v })) { if (v && cmd.notifyState() === 'default') await cmd.notifyRequest(); refresh(); cmd.renderNotice(); } }, t('set.notify.h')),
    !S.settings.notify ? null
      : st === 'granted' ? h('p', { class: 'note' }, icon('check', 16), t('notify.granted'))
        : st === 'default' ? h('p', { class: 'note' }, icon('bell', 16), h('span', { class: 'note-t' }, t('notify.default')), h('button', { type: 'button', class: 'btn sm', onclick: async () => { await cmd.notifyRequest(); refresh(); } }, t('notify.ask.yes')))
          : h('p', { class: 'note warn' }, icon('info', 16), t(st === 'denied' ? 'notify.denied' : 'notify.unsupported')));
}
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

const PANES = {
  general: (_, reopen) => {
    const s = S.settings;
    return h('div', { class: 'stack' },
      seg(t('set.theme'), s.theme, [['auto', t('set.auto')], ['light', t('set.light')], ['dark', t('set.dark')]], (v) => save({ theme: v })),
      seg(t('set.language'), s.language, [['auto', t('set.auto')], ['tr', 'Türkçe'], ['en', 'English']], async (v) => { if (await save({ language: v })) reopen(); }),
      field(t('set.undo'), h('select', { class: 'inp narrow', onchange: (e) => save({ undo_send_seconds: Number(e.target.value) }) },
        [0, 5, 10, 20, 30, 60].map((n) => h('option', { value: n, selected: n === s.undo_send_seconds }, n ? t('set.seconds', { n }) : t('set.off')))), t('set.undo.h')),
      notifyBlock(reopen),
      field(t('set.lazy'), h('select', { class: 'inp narrow', onchange: (e) => save({ attachment_lazy_bytes: Number(e.target.value) }) },
        [...new Set([0, 1048576, 5242880, 26214400, s.attachment_lazy_bytes])].sort((a, b) => a - b).map((n) => h('option', { value: n, selected: n === s.attachment_lazy_bytes }, n ? t('set.lazy.over', { n: Math.round(n / 104857.6) / 10 }) : t('set.lazy.all')))), t('set.lazy.h')),
      field(t('set.synclimit'), h('input', { type: 'number', class: 'inp narrow', min: 10, max: 5000, value: s.sync_limit, onchange: (e) => save({ sync_limit: Math.min(5000, Math.max(10, Number(e.target.value) || 500)) }) }), t('set.synclimit.h')));
  },
  accounts: async (refresh) => {
    if (!provHelp && S.accounts.some((a) => a.status?.state === 'auth_error')) { try { provHelp = (await get('/api/providers')).providers; } catch { /* adımlar olmadan da metin yeterli */ } }
    return h('div', { class: 'stack' },
    S.accounts.map((a) => {
      const name = h('input', { type: 'text', class: 'inp', value: a.name || '' });
      const sig = h('textarea', { class: 'inp', rows: 3 }); sig.value = a.signature || '';
      const st = accStatus(a), help = st.state === 'auth_error' ? provHelp?.find((p) => p.id === a.provider) : null, steps = help?.help?.[lang()] || help?.help?.tr || [];
      return h('section', { class: 'acc' },
        h('header', {}, cmd.avatar(a), h('div', {}, h('b', {}, a.email), h('span', { class: 'field-h' }, `${a.imap?.host || ''} · ${a.provider}`))),
        h('div', { class: `acc-st ${st.level}`, role: 'status' }, st.level === 'sync' || st.level === 'ok' ? h('i', { class: `dot ${st.level}` }) : icon('alert', 18),
          h('div', {}, h('b', {}, st.text), st.fix || st.detail ? h('span', {}, st.fix || st.detail) : null,
            st.last ? h('span', { class: 'field-h' }, t('acc.last', { when: fmtWhen(st.last) })) : null,
            steps.length ? h('ol', {}, steps.map((x) => h('li', {}, x))) : null,
            help?.help_url ? h('a', { href: help.help_url, target: '_blank', rel: 'noopener noreferrer' }, t('wiz.help.link')) : null)),
        pwBox(a, st, refresh),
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
  templates: (refresh) => cmd.templatesPane(refresh),
  inbox: async (refresh) => {
    const [sc, ru, rem] = await Promise.all([get('/api/screener'), get('/api/rules'), get('/api/reminders').catch(() => ({ reminders: [] }))]);
    return h('div', { class: 'stack' },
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
      ['summary', 'draft', 'ask', 'today', 'rewrite', 'translate', 'rules', 'classify'].map((f) => toggle(t(`ai.f.${f}`), !!s.ai_features[f], (v) => save({ ai_features: { [f]: v } }), t(`ai.f.${f}.h`))),
      h('h3', {}, t('ai.privacy')),
      S.ai.local ? h('p', { class: 'note' }, icon('shield', 16), t('ai.local')) : toggle(t('ai.mask'), s.ai_mask, (v) => save({ ai_mask: v }), t('ai.mask.h')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.classifyNow() }, t('ai.classify.now'))) : h('p', { class: 'note' }, icon('info', 16), t('ai.off.note'));
    return h('div', { class: 'stack' },
      h('p', { class: 'field-h' }, t('ai.intro')),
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
  about: () => h('div', { class: 'stack' },
    h('p', {}, h('b', {}, `Kumru ${S.session.version}`), S.session.demo ? ` · ${t('demo')}` : ''),
    h('p', {}, t('about.privacy')),
    h('div', { class: 'inline' },
      h('button', { type: 'button', class: 'btn', onclick: () => cmd.openHelp() }, icon('keyboard', 18), t('help.title')),
      h('button', { type: 'button', class: 'btn', onclick: async () => { try { await post('/api/logout'); } catch { /* yine de çık */ } location.reload(); } }, icon('logout', 18), t('logout')))),
};

// ---- sihirbaz ----
const SEC = [['tls', 'TLS'], ['starttls', 'STARTTLS'], ['none', 'none']];
cmd.openWizard = async ({ first } = {}) => {
  let data;
  try { data = await get('/api/providers'); } catch (e) { toastErr(errText(e)); return; }
  const L = lang();
  const body = h('div', { class: 'wiz' });
  const d = dialog({ title: t(first ? 'wiz.welcome' : 'acc.add'), cls: 'wizard', body, closable: !first });
  const steps = (n) => h('ol', { class: 'wiz-steps', 'aria-label': t('wiz.steps') }, ['wiz.s1', 'wiz.s2', 'wiz.s3'].map((k, i) => h('li', { class: i === n ? 'on' : i < n ? 'done' : '', 'aria-current': i === n ? 'step' : null }, h('i', {}, i + 1), t(k))));

  const pickProvider = () => clear(body, steps(0),
    first ? h('p', { class: 'lead' }, t('wiz.lead')) : null,
    h('div', { class: 'prov-list' }, data.providers.map((p) => h('button', { type: 'button', class: 'prov', onclick: () => creds(p) },
      h('span', { class: 'av', style: `background-color:${{ gmail: '#c5221f', icloud: '#0064e6', fastmail: '#1e3a8a', yahoo: '#6d28d9' }[p.id] || '#5b5b63'}`, 'aria-hidden': 'true' }, p.id === 'other' ? icon('mail', 18) : p.name[0]),
      h('span', { class: 'prov-t' }, h('b', {}, p.id === 'other' ? t('wiz.other') : p.name), h('span', {}, p.imap ? p.imap.host : t('wiz.other.h'))), icon('right', 18)))),
    h('p', { class: 'note warn' }, icon('info', 16), h('span', {}, data.unsupported[L] || data.unsupported.tr)));

  const creds = (p) => {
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
        h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn', onclick: pickProvider }, t('back')), go)),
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
      h('div', { class: 'sync-note', role: 'status' }, h('i', { class: 'dot sync' }), h('div', {}, h('b', {}, t('sync.first.t')), h('span', {}, t('sync.first.d')))),
      h('button', { type: 'button', class: 'btn primary', onclick: () => { d.close(); cmd.goBox('inbox'); cmd.loadList(); } }, t('wiz.done.go'))));
  };
  pickProvider();
};
