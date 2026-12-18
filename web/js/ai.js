// AI özellikleri. Model çıktısı yalnız textContent ile basılır; her uygulama kullanıcının ayrı tıklamasıdır.
import { h, add, clear, $ } from './dom.js';
import { icon } from './icons.js';
import { post, patch } from './api.js';
import { t, errText, lang } from './i18n.js';
import { S, cmd, CATS, aiOn, fmtShort, nameOf } from './store.js';
import { toast, toastErr, dialog, field } from './ui.js';

// ---- konuşma özeti ----
cmd.summarize = async () => {
  const st = S.thread; if (!st?.data || !aiOn('summary') || st.summary?.loading) return;
  st.summary = { loading: true }; cmd.renderSummary();
  try { st.summary = { data: await post('/api/ai/summary', { thread_id: st.id, language: lang() }) }; } catch (e) { st.summary = { error: e }; }
  if (S.thread === st) cmd.renderSummary();
};
// v0.6: motor dayanak (sources) veriyorsa dayanağı olmayan madde gösterilmez; sources hiç yoksa (eski motor) maddeler olduğu gibi gösterilir.
const sourcedPoints = (d) => {
  const all = d.points.map((p, i) => ({ p, src: d.sources?.find((x) => x.point === i + 1) }));
  return d.sources ? all.filter((x) => x.src) : all;
};
cmd.renderSummary = () => {
  const el = $('#summary'), s = S.thread?.summary; if (!el) return;
  const btn = $('#sum-btn'); if (btn) btn.hidden = !!s;
  if (!s) { clear(el); return; }
  const close = h('button', { type: 'button', class: 'linkb', onclick: () => { S.thread.summary = null; cmd.renderSummary(); } }, t('close'));
  if (s.loading) clear(el, h('section', { class: 'sum', 'aria-busy': 'true' }, h('h2', {}, t('ai.summary')), h('i', { class: 'sk l2' }), h('i', { class: 'sk l3' })));
  else if (s.error) clear(el, h('section', { class: 'sum' }, h('h2', {}, t('ai.summary')), h('p', { class: 'form-err' }, errText(s.error)),
    h('div', { class: 'inline' }, h('button', { type: 'button', class: 'linkb', onclick: () => { S.thread.summary = null; cmd.summarize(); } }, t('retry')), close)));
  else clear(el, h('section', { class: 'sum', 'aria-label': t('ai.summary') }, h('header', {}, h('h2', {}, t('ai.summary')), close),
    sourcedPoints(s.data).length ? h('ul', { class: 'src-list' }, sourcedPoints(s.data).map(({ p, src }, i) => h('li', {},
      src ? h('button', { type: 'button', class: 'src-n', 'aria-label': `${t('ai.src')} ${i + 1}`, title: t('ai.src'), onclick: () => cmd.showSource(src) }, i + 1) : null, h('span', {}, p)))) : h('p', { class: 'field-h' }, t('ai.src.none')),
    s.data.asked_of_you ? h('p', { class: 'sum-ask' }, h('b', {}, t('ai.asked')), ' ', s.data.asked_of_you) : null,
    s.data.truncated ? h('p', { class: 'field-h' }, t('ai.summary.truncated')) : null,
    h('p', { class: 'field-h' }, t('ai.note'))));
};

// ---- taslak yanıt (konuşma altındaki hazır niyetler) ----
cmd.draftChips = (m) => {
  const free = h('input', { type: 'text', class: 'inp ai-free', placeholder: t('ai.draft.ph'), 'aria-label': t('ai.draft.ph') });
  return h('form', { class: 'ai-row in-thread', onsubmit: (e) => { e.preventDefault(); if (free.value.trim()) cmd.openCompose({ mode: 'reply', message: m, ai: { instruction: free.value.trim() } }); } },
    h('span', { class: 'c-l' }, t('ai.draft')),
    ['accept', 'decline', 'later'].map((i) => h('button', { type: 'button', class: 'chip btnlike', onclick: () => cmd.openCompose({ mode: 'reply', message: m, ai: { intent: i } }) }, t(`ai.intent.${i}`))),
    free);
};

// ---- gelen kutuna sor ----
cmd.openAsk = () => {
  if (!aiOn('ask')) return;
  const q = h('input', { type: 'text', class: 'inp', placeholder: t('ask.ph'), 'aria-label': t('ask.title'), autofocus: true });
  const out = h('div', { class: 'ask-out', 'aria-live': 'polite' }, h('p', { class: 'field-h' }, t('ask.hint')));
  const d = dialog({ title: t('ask.title'), cls: 'ask', body: h('div', {}, h('form', { class: 'inline', onsubmit: async (e) => {
    e.preventDefault(); const question = q.value.trim(); if (!question) return;
    clear(out, h('i', { class: 'sk l2' }), h('i', { class: 'sk l3' }));
    try {
      const r = await post('/api/ai/ask', { question, language: lang() });
      if (r.no_results) { clear(out, h('p', {}, t('ask.none'))); return; }
      clear(out, h('p', { class: 'ask-a' }, r.answer),
        r.sources.length ? h('h3', {}, t('ask.sources')) : null,
        h('div', { class: 'src' }, r.sources.map((s) => h('button', { type: 'button', class: 'src-i', onclick: () => { d.close(); cmd.go({ box: 'all', q: '', folder: null, t: s.thread_id }); } },
          cmd.avatar(s.from, 'sm'), h('span', { class: 'src-t' }, h('b', {}, s.subject), h('span', {}, `${nameOf(s.from)} · ${fmtShort(s.date)}`)), icon('right', 16)))),
        h('p', { class: 'field-h' }, t('ai.note')));
    } catch (x) { clear(out, h('p', { class: 'form-err' }, errText(x))); }
  } }, q, h('button', { class: 'btn primary', type: 'submit' }, t('ask.go'))), out) });
};

// ---- kural: düz dille (AI) ya da elle; her zaman önizleme + onay. Aynı pencere düzenleme için de kullanılır. ----
const ACTS = ['archive', 'mark_read', 'star'];
const ruleText = (r) => {
  const m = r.match || {};
  const conds = [
    m.from ? t('rule.m.from', { v: m.from }) : null, m.from_domain ? t('rule.m.domain', { v: m.from_domain }) : null, m.to ? t('rule.m.to', { v: m.to }) : null,
    m.subject_contains ? t('rule.m.subject', { v: m.subject_contains }) : null, m.body_contains ? t('rule.m.body', { v: m.body_contains }) : null,
  ].filter(Boolean).join(` ${t('and')} `);
  const outs = [r.category ? t(`cat.${r.category}`) : null, ...ACTS.filter((a) => r.actions?.[a]).map((a) => t(`rule.a.${a}`))].filter(Boolean).join(', ');
  return `${conds} → ${outs}`;
};
cmd.ruleText = ruleText;
cmd.openRule = (onSaved, editing) => {
  let cur = null;   // { rule, description }
  const er = editing || { match: {}, category: 'invoice' };
  const nl = h('input', { type: 'text', class: 'inp', placeholder: t('rule.nl.ph'), 'aria-label': t('rule.nl') });
  const mk = (k, ph) => { const el = h('input', { type: 'text', class: 'inp', placeholder: ph || '', value: er.match[k] || '', oninput: () => stale() }); return el; };
  const m = { from: mk('from', 'ad@example.com'), from_domain: mk('from_domain', 'example.com'), to: mk('to', 'liste@example.org'), subject_contains: mk('subject_contains'), body_contains: mk('body_contains') };
  const cat = h('select', { class: 'inp', onchange: () => stale() }, h('option', { value: '', selected: !er.category }, t('rule.nocat')), CATS.map((c) => h('option', { value: c, selected: c === er.category }, t(`cat.${c}`))));
  const acts = Object.fromEntries(ACTS.map((a) => [a, h('input', { type: 'checkbox', checked: !!er.actions?.[a], onchange: () => stale() })]));
  const desc = h('input', { type: 'text', class: 'inp', maxLength: 200, value: editing?.description || '', placeholder: t('rule.desc.ph') });
  const existing = h('input', { type: 'checkbox', checked: true });
  const out = h('div', { class: 'rule-out', 'aria-live': 'polite' });
  // Alanlar değişince eski önizleme geçersiz: kaydetmeden önce yeniden önizlenir.
  const stale = () => { if (cur) { cur = null; saveBtn.disabled = true; clear(out, h('p', { class: 'field-h' }, t('rule.stale'))); } };
  const show = (rule, description, preview) => {
    cur = { rule, description };
    clear(out, h('div', { class: 'rule-card' }, h('b', {}, ruleText(rule)),
      h('p', {}, t('rule.affects', { n: preview.count })),
      h('ul', { class: 'rule-samples' }, preview.samples.slice(0, 5).map((s) => h('li', {}, h('b', {}, nameOf(s.from)), ' ', s.subject))),
      h('p', { class: 'field-h' }, t(rule.actions && Object.keys(rule.actions).length ? 'rule.note.act' : 'rule.note'))));
    saveBtn.disabled = false;
  };
  const fail = (e) => { cur = null; saveBtn.disabled = true; clear(out, h('p', { class: 'form-err' }, e.code === 'bad_rule' ? t('err.bad_rule') : errText(e))); };
  const fromAI = async (e) => {
    e.preventDefault(); if (!nl.value.trim()) return;
    clear(out, h('i', { class: 'sk l2' }));
    try { const r = await post('/api/ai/rule', { text: nl.value.trim() }); show(r.rule, r.description, r.preview); } catch (x) { fail(x); }
  };
  const build = () => {
    const match = {}; for (const [k, el] of Object.entries(m)) if (el.value.trim()) match[k] = el.value.trim();
    const actions = {}; for (const a of ACTS) if (acts[a].checked) actions[a] = true;
    const rule = { match }; if (cat.value) rule.category = cat.value; if (Object.keys(actions).length) rule.actions = actions;
    return rule;
  };
  const manual = async (e) => {
    e.preventDefault();
    const rule = build();
    if (!rule.category && !rule.actions) { fail({ message: t('rule.need') }); return; }
    try { show(rule, desc.value.trim() || ruleText(rule), await post('/api/rules/preview', { rule })); } catch (x) { fail(x); }
  };
  const d = dialog({ title: t(editing ? 'rule.edit' : 'rule.new'), cls: 'rule', body: h('div', { class: 'stack' },
    aiOn('rules') && !editing ? h('form', { class: 'stack', onsubmit: fromAI }, field(t('rule.nl'), h('div', { class: 'inline' }, nl, h('button', { class: 'btn', type: 'submit' }, t('rule.preview'))), t('rule.nl.hint'))) : null,
    h('details', { class: 'fold', open: !aiOn('rules') || !!editing }, h('summary', {}, t('rule.manual')),
      h('form', { class: 'stack', onsubmit: manual },
        h('h3', {}, t('rule.if')),
        h('div', { class: 'grid2' }, field(t('rule.f.from'), m.from), field(t('rule.f.domain'), m.from_domain), field(t('rule.f.to'), m.to), field(t('rule.f.subject'), m.subject_contains), field(t('rule.f.body'), m.body_contains)),
        h('h3', {}, t('rule.then')),
        h('div', { class: 'grid2' }, field(t('rule.f.cat'), cat), h('fieldset', { class: 'checks' }, h('legend', { class: 'field-l' }, t('rule.f.acts')), ACTS.map((a) => h('label', { class: 'check' }, acts[a], t(`rule.a.${a}`))))),
        field(t('rule.desc'), desc),
        h('div', { class: 'inline' }, h('button', { class: 'btn', type: 'submit' }, t('rule.preview'))))),
    out,
    editing ? null : h('label', { class: 'check' }, existing, t('rule.existing'))), actions: [
    { label: t('cancel'), fn: (x) => x.close() },
    { label: t('rule.save'), kind: 'primary', fn: async (x) => {
      if (!cur) return;
      try {
        // Ad önizlemeden sonra değişmiş olabilir: kayıtta kutudaki güncel ad okunur.
        const description = desc.value.trim() || cur.description;
        if (editing) { await patch(`/api/rules/${editing.id}`, { description, rule: cur.rule }); x.close(); toast({ text: t('saved'), duration: 3000 }); }
        else {
          const r = await post('/api/rules', { ...cur, description, apply_existing: existing.checked }); x.close();
          if (r.undo_token) { S.lastUndo = r.undo_token; toast({ text: t('rule.saved', { n: r.applied }), duration: 8000, action: { label: t('undo'), fn: () => cmd.undo(r.undo_token) } }); }
          else toast({ text: t('rule.saved', { n: r.applied }) });
        }
        cmd.softReload(); onSaved?.();
      } catch (e) { fail(e); }
    } }] });
  const saveBtn = $('.dlg-foot .btn.primary', d.el); saveBtn.disabled = true;
  if (editing) manual({ preventDefault() {} });   // düzenlemede önizleme hazır gelsin
};
cmd.classifyNow = async () => {
  if (!S.ai.configured) return;
  toast({ text: t('ai.classifying'), duration: 2500 });
  try { const r = await post('/api/ai/classify', {}); toast({ text: t('ai.classified', { n: r.classified, c: r.changed }) }); } catch (e) { toastErr(errText(e)); }
};
