// Araç ekranları (liste sütununda açılır): Bugün, Abonelikler, Ekler, Kurallar; ayrıca kayıtlı aramalar ve hazır yanıtlar.
// Gönderen adı, dosya adı, kural/şablon/arama adı ve AI çıktısı hep metin düğümü olarak basılır.
import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { get, post, patch, put, del, qs } from './api.js';
import { t, errText, lang } from './i18n.js';
import { S, cmd, fmtShort, fmtSize, nameOf } from './store.js';
import { toast, toastErr, iconBtn, dialog, confirm, field } from './ui.js';

const empty = (ic, title, text, extra) => h('div', { class: 'empty' }, icon(ic, 36), h('h2', {}, title), h('p', {}, text), extra);
const undoable = (text, token) => { if (token) { S.lastUndo = token; toast({ text, duration: 8000, action: { label: t('undo'), fn: () => cmd.undo(token) } }); } else toast({ text, duration: 4000 }); };
const reload = () => cmd.loadList({ silent: true });
const hereHref = (p) => cmd.href({ ...S.route, ...p });

// ---- Bugün (AI, API.md §13): her madde kaynak konuşmaya gider; çıktı düz metin ----
let today = null;   // { items, empty } | { error }
cmd.tools.today = {
  icon: 'today', ai: 'today',
  async load({ silent, live }) {
    if (silent && today) return;   // canlı olaylarda modeli yeniden çağırma; kullanıcı "Yenile" der
    // Yanıt geç gelip kullanıcı başka kutuya geçtiyse hiçbir şeye (S.cursor dahil) dokunulmaz.
    try { const d = await post('/api/ai/today', { tz: new Date().getTimezoneOffset(), language: lang() }); if (!live()) return; today = d; }
    catch (e) { if (!live()) return; today = { error: e }; }
    S.cursor = null;
  },
  render() {
    const again = h('button', { type: 'button', class: 'btn sm', onclick: () => { today = null; cmd.loadList(); } }, t('today.refresh'));
    if (!today) return null;
    if (today.error) return empty('alert', t('today.error'), errText(today.error), again);
    if (today.empty || !today.items.length) return empty('today', t('today.empty.t'), t('today.empty.d'), again);
    return [h('div', { class: 'tool-head' }, h('p', {}, t('today.note')), again),
      h('div', { role: 'list' }, today.items.map((it) => h('div', { class: `row ${S.route.t === it.thread_id ? 'sel' : ''}`, role: 'listitem', dataset: { id: it.thread_id } },
        h('a', { class: 'row-main today-i', href: hereHref({ t: it.thread_id }) },
          h('i', { class: 'unread-dot' }), cmd.avatar(it.from),
          h('div', { class: 'row-body' },
            h('div', { class: 'row-top' }, h('span', { class: `chip ${it.kind === 'waiting' ? 'reply' : it.kind === 'date' ? 'woke' : ''}` }, t(`today.k.${it.kind}`, null, it.kind)), h('span', { class: 'row-meta' }, h('time', { class: 'row-date' }, fmtShort(it.date)))),
            h('div', { class: 'today-t' }, it.text),
            h('div', { class: 'row-snip' }, h('span', { class: 'row-snip-t' }, `${nameOf(it.from)} · ${it.subject || t('nosubject')}`))))))),
      h('div', { class: 'list-end' }, t('ai.note'))];
  },
};

// ---- Abonelikler (API.md §17.1) ----
let subs = [], subsShown = 50;
function subsView() {
  const r = S.route, q = (r.q || '').toLocaleLowerCase('tr');
  return subs.filter((s) => (r.tab === 'inbox' ? s.in_inbox > 0 : r.tab === 'unread' ? s.unread > 0 : true) && (!q || `${s.name} ${s.email}`.toLocaleLowerCase('tr').includes(q)));
}
function subRow(s) {
  const who = s.name || s.email;
  const news = h('button', { type: 'button', class: `btn sm ${s.newsletter_rule_id ? 'on' : ''}`, 'aria-pressed': String(!!s.newsletter_rule_id), onclick: async () => {
    try {
      if (s.newsletter_rule_id) { await del(`/api/rules/${s.newsletter_rule_id}`); toast({ text: t('subs.news.off', { who }), duration: 4000 }); }
      else { const r = await post('/api/rules', { description: `${who} → ${t('cat.newsletter')}`, rule: { match: { from: s.email }, category: 'newsletter' } }); undoable(t('subs.news.on', { who }), r.undo_token); }
      await reload(); cmd.refreshCounts();
    } catch (e) { toastErr(errText(e)); }
  }, title: t('subs.news.h'), 'aria-label': t('subs.news.h') }, s.newsletter_rule_id ? icon('check', 16) : null, t('subs.news'));
  return h('div', { class: 'row static', role: 'listitem' }, h('div', { class: 'row-main' },
    h('i', { class: 'unread-dot' }), cmd.avatar(s),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-top' }, h('span', { class: 'row-who strong' }, who),
        h('span', { class: 'row-meta' }, h('time', { class: 'row-date' }, fmtShort(s.latest_date)))),
      h('div', { class: 'row-sub muted' }, s.email),
      h('div', { class: 'row-snip' }, h('span', { class: 'chip' }, t('subs.count', { n: s.count })),
        s.in_inbox ? h('span', { class: 'chip' }, t('subs.in_inbox', { n: s.in_inbox })) : null, s.unread ? h('span', { class: 'chip reply' }, t('n.unread', { n: s.unread })) : null),
      h('div', { class: 'row-acts' },
        // Çıkış her zaman onay ister (cmd.unsubscribe onay kutusu açar).
        !s.unsubscribe ? null : h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.unsubscribe({ id: s.unsubscribe.message_id, list_unsubscribe: s.unsubscribe, from: { name: s.name, email: s.email }, account_id: null }), title: t('subs.leave.h', { who }), 'aria-label': t('subs.leave.h', { who }) }, t('subs.leave')),
        h('button', { type: 'button', class: 'btn sm', disabled: !s.in_inbox, onclick: async () => {
          try { const r = await post('/api/subscriptions/archive', { email: s.email }); undoable(t('subs.archived', { n: r.affected }), r.undo_token); await reload(); cmd.refreshCounts(); } catch (e) { toastErr(errText(e)); }
        }, title: t('subs.archive.h', { n: s.in_inbox }), 'aria-label': t('subs.archive.h', { n: s.in_inbox }) }, t('subs.archive')),
        news,
        h('a', { class: 'ib', href: cmd.href({ box: 'all', q: `from:${s.email}` }), 'aria-label': t('subs.show'), title: t('subs.show') }, icon('search'))))));
}
cmd.tools.subs = {
  icon: 'news', search: 'subs.search.ph',
  tabs: () => [['', t('subs.all')], ['inbox', t('subs.inbox')], ['unread', t('subs.unread')]],
  async load({ more, live }) {
    if (more) subsShown += 50;
    else { const d = await get('/api/subscriptions'); if (!live()) return; subs = d.subscriptions; subsShown = Math.max(50, Math.min(subsShown, 200)); }
    S.cursor = subsView().length > subsShown ? 'more' : null;
  },
  render() {
    const list = subsView();
    if (!subs.length) return empty('news', t('subs.empty.t'), t('subs.empty.d'));
    if (!list.length) return empty('search', t('empty.search.t'), t('tool.nomatch'));
    return [h('p', { class: 'list-note' }, t('subs.note')), h('div', { role: 'list' }, list.slice(0, subsShown).map(subRow)),
      h('div', { class: 'list-end' }, list.length > subsShown ? t('loading') : t('subs.total', { n: list.length }))];
  },
};

// ---- Ekler (API.md §17.2) ----
let files = [];
const TYPE_ICON = { image: 'image', calendar: 'calendar', pdf: 'draft', document: 'draft', spreadsheet: 'summary', presentation: 'expand', archive: 'archive' };
const fileDl = new Map();   // ek id -> {row, status}: liste yeniden çizilse de ilerleme canlı satıra yazılsın
function fileRow(a) {
  const status = h('span', { class: 'row-snip-t' }, a.subject || t('nosubject'));
  const getBtn = a.state === 'remote'
    ? iconBtn('download', t('files.download', { name: a.filename }), async () => {
      if (fileDl.has(a.id)) return;
      const d = fileDl.set(a.id, { row, status }).get(a.id), say = (x) => { d.text = x; d.status.textContent = x; };
      d.row.classList.remove('bad'); say(t('file.downloading', { p: 0 }));
      try { await cmd.download(a, ({ p }) => say(t('file.downloading', { p }))); fileDl.delete(a.id); d.row.replaceWith(fileRow(a)); }
      catch (e) { fileDl.delete(a.id); d.row.classList.add('bad'); d.status.textContent = `${errText(e)} ${t('file.retry')}`; }
    }, 'file-get')
    : h('a', { class: 'ib file-get', href: a.url, download: a.filename, 'aria-label': t('files.download', { name: a.filename }), title: t('files.download', { name: a.filename }) }, icon('download'));
  const row = h('div', { class: 'row file-row', role: 'listitem' },
    h('a', { class: 'row-main', href: hereHref({ t: a.thread_id }), 'aria-label': `${a.filename}. ${nameOf(a.from)}. ${t('files.goto')}` },
      h('i', { class: 'unread-dot' }), h('span', { class: 'av plain', 'aria-hidden': 'true' }, icon(TYPE_ICON[a.type] || 'attach', 18)),
      h('div', { class: 'row-body' },
        h('div', { class: 'row-top' }, h('span', { class: 'row-who strong' }, a.filename), h('span', { class: 'row-meta' }, h('time', { class: 'row-date' }, fmtShort(a.date)))),
        h('div', { class: 'row-sub' }, `${nameOf(a.from)} · ${fmtSize(a.size)}${a.state === 'remote' ? ` · ${t('file.remote')}` : ''}`),
        h('div', { class: 'row-snip' }, status))),
    getBtn);
  const live = fileDl.get(a.id);
  if (live) { live.row = row; live.status = status; status.textContent = live.text; }
  return row;
}
cmd.tools.files = {
  icon: 'attach', search: 'files.search.ph',
  tabs: () => [['', t('subs.all')], ...['image', 'pdf', 'document', 'spreadsheet', 'calendar', 'other'].map((k) => [k, t(`files.t.${k}`)])],
  async load({ more, silent, live }) {
    const r = S.route;
    const d = await get(`/api/attachments?${qs({ type: r.tab, q: r.q, account_id: r.account, limit: more ? 50 : Math.min(200, Math.max(50, silent ? files.length : 0)), cursor: more ? S.cursor : null })}`);
    if (!live()) return;
    files = more ? files.concat(d.attachments) : d.attachments; S.cursor = d.next_cursor;
  },
  render() {
    const r = S.route;
    if (!files.length) return r.q || r.tab ? empty('search', t('empty.search.t'), t('tool.nomatch')) : empty('attach', t('files.empty.t'), t('files.empty.d'));
    return [h('div', { role: 'list' }, files.map(fileRow)), h('div', { class: 'list-end' }, S.cursor ? t('loading') : t('files.total', { n: files.length }))];
  },
};

// ---- Kurallar (API.md §14): elle ve düz dille yazılan kurallar aynı listede ----
let rules = [];
function ruleRow(r, i) {
  const move = async (d) => {
    const ids = rules.map((x) => x.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    try { await put('/api/rules/order', { ids }); await reload(); } catch (e) { toastErr(errText(e)); }
  };
  const sw = h('input', { type: 'checkbox', role: 'switch', checked: r.enabled !== false, 'aria-label': t('rules.enabled', { name: r.description || '' }), onchange: async () => {
    try { await patch(`/api/rules/${r.id}`, { enabled: sw.checked }); await reload(); } catch (e) { sw.checked = !sw.checked; toastErr(errText(e)); }
  } });
  return h('div', { class: `row static rule-row ${r.enabled === false ? 'off' : ''}`, role: 'listitem' }, h('div', { class: 'row-main' },
    h('i', { class: 'unread-dot' }), h('span', { class: 'av plain', 'aria-hidden': 'true' }, i + 1),
    h('div', { class: 'row-body' },
      h('div', { class: 'row-top' }, h('span', { class: 'row-who strong' }, r.description || cmd.ruleText(r)), h('label', { class: 'switch mini' }, sw, h('i', { class: 'switch-k' }))),
      h('div', { class: 'row-snip wrap' }, cmd.ruleText(r)),
      h('div', { class: 'row-acts' },
        h('button', { type: 'button', class: 'btn sm', onclick: () => cmd.openRule(reload, r) }, icon('compose', 16), t('edit')),
        Object.assign(iconBtn('up', t('rules.up'), () => move(-1), 'sm'), { disabled: i === 0 }), Object.assign(iconBtn('down', t('rules.down'), () => move(1), 'sm'), { disabled: i === rules.length - 1 }),
        h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'btn sm danger-o', 'aria-label': `${t('delete')}: ${r.description || ''}`, onclick: async () => {
          if (!await confirm({ title: t('rules.del'), text: t('rules.del.q', { name: r.description || cmd.ruleText(r) }), ok: t('delete'), danger: true })) return;
          try { await del(`/api/rules/${r.id}`); await reload(); } catch (e) { toastErr(errText(e)); }
        } }, t('delete'))))));
}
cmd.tools.rules = {
  icon: 'rule',
  async load({ live }) { const d = await get('/api/rules'); if (live()) { rules = d.rules; S.cursor = null; } },
  render() {
    const add = h('button', { type: 'button', class: 'btn primary', onclick: () => cmd.openRule(reload) }, icon('plus', 18), t('rule.new'));
    if (!rules.length) return empty('rule', t('rules.empty.t'), t('rules.empty.d'), add);
    return [h('div', { class: 'tool-head' }, h('p', {}, t('rules.note')), add), h('div', { role: 'list' }, rules.map(ruleRow))];
  },
};

// ---- Kayıtlı aramalar ("Görünümler", API.md §17.5) ----
// existing verilirse yeniden adlandırma.
cmd.saveSearch = (query, existing) => {
  const name = h('input', { type: 'text', class: 'inp', maxLength: 100, value: existing?.name || query.slice(0, 100), autofocus: true });
  const err = h('p', { class: 'form-err', role: 'alert' });
  const save = async (d) => {
    if (!name.value.trim()) { name.focus(); return; }
    try { if (existing) await patch(`/api/searches/${existing.id}`, { name: name.value.trim() }); else await post('/api/searches', { name: name.value.trim(), query }); d.close(); await cmd.loadExtras(); toast({ text: t('view.saved'), duration: 4000 }); } catch (e) { err.textContent = errText(e); }
  };
  const d = dialog({ title: t(existing ? 'view.rename' : 'view.save'), cls: 'small', body: h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); save(d); } },
    field(t('view.name'), name, t('view.name.h')), h('code', { class: 'code sm' }, query), err), actions: [{ label: t('cancel'), fn: (x) => x.close() }, { label: t('save'), kind: 'primary', fn: save }] });
  name.select();
};
cmd.removeSearch = async (s) => {
  if (!await confirm({ title: t('view.del'), text: t('view.del.q', { name: s.name }), ok: t('delete'), danger: true })) return;
  try { await del(`/api/searches/${s.id}`); await cmd.loadExtras(); toast({ text: t('view.deleted'), duration: 4000 }); } catch (e) { toastErr(errText(e)); }
};

// ---- Hazır yanıtlar (API.md §17.4): ayarlar bölmesi ----
cmd.templatesPane = async (refresh) => {
  const { templates } = await get('/api/templates'); S.templates = templates;
  const edit = (tp) => {
    const name = h('input', { type: 'text', class: 'inp', maxLength: 100, value: tp?.name || '', required: true }), subject = h('input', { type: 'text', class: 'inp', maxLength: 300, value: tp?.subject || '' });
    const text = h('textarea', { class: 'inp', rows: 7, maxLength: 20000 }); text.value = tp?.text || '';
    const err = h('p', { class: 'form-err', role: 'alert' });
    dialog({ title: t(tp ? 'tpl.edit' : 'tpl.new'), cls: 'tpl', body: h('div', { class: 'stack' }, field(t('tpl.name'), name), field(t('tpl.subject'), subject, t('tpl.subject.h')), field(t('tpl.text'), text), err), actions: [
      { label: t('cancel'), fn: (x) => x.close() },
      { label: t('save'), kind: 'primary', fn: async (x) => {
        if (!name.value.trim()) { name.focus(); return; }
        const body = { name: name.value.trim(), subject: subject.value, text: text.value };
        try { if (tp) await patch(`/api/templates/${tp.id}`, body); else await post('/api/templates', body); x.close(); refresh(); } catch (e) { err.textContent = errText(e); }
      } }] });
  };
  return h('div', { class: 'stack' }, h('p', { class: 'field-h' }, t('tpl.intro')),
    templates.length ? h('ul', { class: 'plain tpl-list' }, templates.map((tp) => h('li', {}, h('span', {}, h('b', {}, tp.name), h('span', { class: 'field-h clamp' }, tp.text.trim().replace(/\s+/g, ' ').slice(0, 120))),
      h('span', { class: 'inline nowrap' }, h('button', { type: 'button', class: 'btn sm', 'aria-label': `${t('edit')}: ${tp.name}`, onclick: () => edit(tp) }, t('edit')),
        h('button', { type: 'button', class: 'btn sm danger-o', 'aria-label': `${t('delete')}: ${tp.name}`, onclick: async () => {
          if (!await confirm({ title: t('tpl.del'), text: t('tpl.del.q', { name: tp.name }), ok: t('delete'), danger: true })) return;
          try { await del(`/api/templates/${tp.id}`); refresh(); } catch (e) { toastErr(errText(e)); }
        } }, t('delete')))))) : h('p', { class: 'field-h' }, t('tpl.none')),
    h('button', { type: 'button', class: 'btn', onclick: () => edit(null) }, icon('plus', 18), t('tpl.new')));
};
