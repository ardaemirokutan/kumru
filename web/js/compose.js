// Yazma penceresi: yeni/yanıt/ilet, ek, kendiliğinden taslak kaydı, gönder ve sonra gönder.
import { h, add, clear, $ } from './dom.js';
import { icon } from './icons.js';
import { get, post, put, del, api, qs } from './api.js';
import { t, errText } from './i18n.js';
import { S, cmd, aiOn, account, addrText, fmtSize, fmtShort } from './store.js';
import { toast, toastErr, iconBtn, confirm } from './ui.js';

let C = null;   // açık pencere
const MAX = 25 * 1024 * 1024;
const known = new Map();   // yükleme id -> ad/boyut: API yüklemenin bilgisini geri okutmuyor, bu oturumda yüklenenler burada tutulur
const addrs = (v) => (v || []).map((x) => (typeof x === 'string' ? x : addrText(x))).join(', ');
// shortcut: tırnak içinde virgül taşıyan adlar bölünür; adres çipleri gelince ayrıştırıcıya geçilir.
const split = (s) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const withSig = (sig, rest = '') => (sig ? `\n\n${sig}` : '') + rest;

cmd.openDraftById = async (id) => {
  try { const d = (await get('/api/drafts')).drafts.find((x) => x.id === id); if (d) await cmd.openCompose({ draft: d }); } catch (e) { toastErr(errText(e)); }
};
cmd.composeOpen = () => !!C;
cmd.openCompose = async ({ mode, message, draft, ai } = {}) => {
  if (!S.accounts.length) { cmd.openWizard({ first: true }); return; }
  if (C) await closeCompose();
  let d;
  try {
    if (draft) d = { ...draft, to: addrs(draft.to), cc: addrs(draft.cc), bcc: addrs(draft.bcc), files: draft.attachment_meta || (draft.attachments || []).map((id) => known.get(id) || { id, filename: t('compose.file', { id }), size: 0 }) };
    else if (mode) {
      const p = await get(`/api/compose/prefill?${qs({ mode, message_id: message.id })}`);
      d = { account_id: p.account_id, to: addrs(p.to), cc: addrs(p.cc), bcc: addrs(p.bcc), subject: p.subject, text: withSig(p.signature, p.text),
        reply_to_message_id: p.reply_to_message_id, forward_attachment_ids: p.forward_attachment_ids, forward_attachments: p.forward_attachments, files: [] };
    } else {
      const acc = account(S.route.account) || S.accounts[0];
      d = { account_id: acc.id, to: '', cc: '', bcc: '', subject: '', text: withSig(acc.signature), files: [] };
    }
  } catch (e) { toastErr(errText(e)); return; }
  C = { id: draft?.id || null, d, mode: mode || (d.reply_to_message_id ? 'reply' : d.forward_attachment_ids?.length ? 'forward' : 'new'), dirty: false, chain: Promise.resolve(), timer: null, uploading: 0 };
  render();
  if (ai) runAI(ai);
};

function gather(forSend) {
  const d = C.d, f = C.f;
  const body = { account_id: Number(f.from?.value || d.account_id), to: split(f.to.value), cc: split(f.cc.value), bcc: split(f.bcc.value), subject: f.subject.value, text: f.text.value,
    attachments: d.files.map((x) => x.id) };
  if (d.reply_to_message_id) body.reply_to_message_id = d.reply_to_message_id;
  if (d.forward_attachment_ids?.length) body.forward_attachment_ids = d.forward_attachment_ids;
  // Taslakta ek adları da saklanır (API yükleme bilgisini geri okutmuyor); gönderimde yollanmaz.
  if (!forSend) { body.attachment_meta = d.files; if (d.forward_attachments) body.forward_attachments = d.forward_attachments; }
  return body;
}
const hasContent = (b) => !!(b.to.length || b.subject.trim() || b.text.trim() || b.attachments.length);
function save() {
  const c = C; if (!c) return Promise.resolve();
  clearTimeout(c.timer);
  if (!c.dirty) return c.chain;
  c.dirty = false;
  const body = gather(false);
  c.chain = c.chain.then(async () => {
    try {
      if (c.id) await put(`/api/drafts/${c.id}`, body); else c.id = (await post('/api/drafts', body)).id;
      if (C === c) c.f.status.textContent = t('compose.saved', { when: fmtShort(Date.now()) });
      cmd.refreshCounts(); if (S.route.box === 'drafts') cmd.softReload();
    } catch (e) { c.dirty = true; if (C === c) c.f.status.textContent = t('compose.savefail'); }
  });
  return c.chain;
}
function touch() { if (!C) return; C.dirty = true; C.f.status.textContent = ''; clearTimeout(C.timer); C.timer = setTimeout(save, 2000); }

async function closeCompose({ keep = true } = {}) {
  const c = C; if (!c) return;
  if (keep && c.dirty && hasContent(gather(false))) await save();
  clearTimeout(c.timer);
  c.el.remove(); document.body.classList.remove('composing');
  if (C === c) C = null;
  c.prev?.isConnected && c.prev.focus();
}
cmd.closeCompose = closeCompose;
async function discard() {
  const c = C;
  if (hasContent(gather(false)) && !await confirm({ title: t('compose.discard'), text: t('compose.discard.q'), ok: t('compose.discard'), danger: true })) return;
  await c.chain; c.dirty = false;
  await closeCompose({ keep: false });
  try { if (c.id) await del(`/api/drafts/${c.id}`); } catch { /* taslak zaten yok */ }
  cmd.refreshCounts(); if (S.route.box === 'drafts') cmd.softReload();
}
async function send(sendAt) {
  const c = C, f = c.f;
  f.err.textContent = '';
  if (c.uploading) { f.err.textContent = t('compose.uploading'); return; }
  const body = gather(true);
  if (!body.to.length && !body.cc.length && !body.bcc.length) { f.err.textContent = t('compose.norecipient'); f.to.focus(); return; }
  if (!body.subject.trim() && !await confirm({ title: t('compose.nosubject'), text: t('compose.nosubject.q'), ok: t('send') })) return;
  f.sendBtn.disabled = true;
  try {
    clearTimeout(c.timer); c.dirty = false; await c.chain;
    const r = await post('/api/send', { ...body, draft_id: c.id || undefined, send_at: sendAt || undefined });
    await closeCompose({ keep: false });
    cmd.sendToast(r, !!sendAt);
    cmd.refreshCounts(); cmd.softReload();
  } catch (e) { f.sendBtn.disabled = false; f.err.textContent = e.code === 'bad_address' ? t('err.bad_address') : errText(e); }
}

async function upload(files) {
  const c = C;
  for (const file of files) {
    if (file.size > MAX) { c.f.err.textContent = t('compose.toobig', { name: file.name }); continue; }
    const item = { id: null, filename: file.name, size: file.size, busy: true };
    c.d.files.push(item); c.uploading++; renderFiles();
    try {
      const r = await api('POST', `/api/uploads?${qs({ filename: file.name })}`, file, { raw: true, type: file.type || 'application/octet-stream' });
      Object.assign(item, { id: r.id, size: r.size, busy: false });
      known.set(r.id, item);
    } catch (e) { c.d.files.splice(c.d.files.indexOf(item), 1); if (C === c) c.f.err.textContent = `${file.name}: ${errText(e)}`; }
    c.uploading--;
    if (C === c) { renderFiles(); touch(); }
  }
}
function renderFiles() {
  const d = C.d;
  clear(C.f.files,
    (d.forward_attachments || []).map((a) => h('span', { class: 'file' }, icon('attach', 16), h('span', { class: 'file-n' }, a.filename), h('span', { class: 'file-s' }, fmtSize(a.size)),
      iconBtn('close', t('compose.removefile', { name: a.filename }), () => { d.forward_attachments = d.forward_attachments.filter((x) => x !== a); d.forward_attachment_ids = d.forward_attachment_ids.filter((x) => x !== a.id); renderFiles(); touch(); }, 'sm'))),
    d.files.map((a) => h('span', { class: `file ${a.busy ? 'busy' : ''}` }, icon('attach', 16), h('span', { class: 'file-n' }, a.filename), h('span', { class: 'file-s' }, a.busy ? t('compose.uploading.short') : a.size ? fmtSize(a.size) : ''),
      a.busy ? null : iconBtn('close', t('compose.removefile', { name: a.filename }), () => { d.files = d.files.filter((x) => x !== a); renderFiles(); touch(); }, 'sm'))));
}

// AI taslağı: yalnız düzenleme kutusuna düşer, hiçbir şey gönderilmez.
async function runAI(req) {
  const c = C, f = c.f;
  f.aiState.textContent = t('ai.drafting'); f.aiRow.classList.add('busy');
  try {
    const r = await post('/api/ai/draft', { message_id: c.d.reply_to_message_id, ...req });
    if (C !== c) return;
    f.text.value = `${r.text.trim()}\n\n${f.text.value.replace(/^\s+/, '')}`;
    f.text.setSelectionRange(0, 0); f.text.scrollTop = 0; f.text.focus();
    f.aiState.textContent = r.truncated ? t('ai.truncated') : t('ai.drafted');
    touch();
  } catch (e) { if (C === c) f.aiState.textContent = errText(e); }
  f.aiRow.classList.remove('busy');
}

function render() {
  const c = C, d = c.d, f = c.f = {};
  c.prev = document.activeElement;
  const line = (label, input) => h('label', { class: 'c-line' }, h('span', { class: 'c-l' }, label), input);
  const inp = (key, type = 'text', extra = {}) => (f[key] = h('input', { type, class: 'c-inp', value: d[key] || '', oninput: touch, autocomplete: 'off', spellcheck: false, ...extra }));
  if (S.accounts.length > 1) f.from = h('select', { class: 'c-inp', onchange: touch }, S.accounts.map((a) => h('option', { value: a.id, selected: a.id === d.account_id }, a.name ? `${a.name} <${a.email}>` : a.email)));
  const ccLine = line(t('compose.cc'), inp('cc', 'text', { list: 'contacts' })), bccLine = line(t('compose.bcc'), inp('bcc', 'text', { list: 'contacts' }));
  const showCc = !!(d.cc || d.bcc); ccLine.hidden = bccLine.hidden = !showCc;
  const ccBtn = h('button', { type: 'button', class: 'linkb', hidden: showCc, onclick: () => { ccLine.hidden = bccLine.hidden = false; ccBtn.hidden = true; f.cc.focus(); } }, t('compose.ccbcc'));
  const toLine = h('div', { class: 'c-line' }, h('label', { class: 'c-l', for: 'c-to' }, t('compose.to')), inp('to', 'text', { id: 'c-to', list: 'contacts', inputMode: 'email' }), ccBtn);
  const seen = new Set();
  const contacts = h('datalist', { id: 'contacts' }, S.threads.flatMap((x) => x.participants).filter((p) => !seen.has(p.email) && seen.add(p.email)).slice(0, 80).map((p) => h('option', { value: addrText(p) })));
  f.text = h('textarea', { class: 'c-text', 'aria-label': t('compose.body'), oninput: touch, placeholder: t('compose.body.ph') }); f.text.value = d.text || '';
  f.files = h('div', { class: 'files c-files' });
  f.err = h('p', { class: 'form-err', role: 'alert' });
  f.status = h('span', { class: 'c-status', role: 'status' });
  const pick = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { upload([...pick.files]); pick.value = ''; } });
  f.sendBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => send() }, icon('send', 18), t('send'));
  if (d.reply_to_message_id && aiOn('draft')) {
    const free = h('input', { type: 'text', class: 'c-inp ai-free', placeholder: t('ai.draft.ph'), 'aria-label': t('ai.draft.ph'), onkeydown: (e) => { if (e.key === 'Enter' && free.value.trim()) { e.preventDefault(); runAI({ instruction: free.value.trim() }); } } });
    f.aiState = h('span', { class: 'c-status', role: 'status' });
    f.aiRow = h('div', { class: 'ai-row' }, h('span', { class: 'c-l' }, t('ai.draft')),
      ['accept', 'decline', 'later'].map((i) => h('button', { type: 'button', class: 'chip btnlike', onclick: () => runAI({ intent: i }) }, t(`ai.intent.${i}`))), free, f.aiState);
  } else { f.aiState = h('span'); f.aiRow = h('span', { hidden: true }); }
  c.el = h('section', { class: 'compose', role: 'dialog', 'aria-label': t(`compose.title.${c.mode}`) },
    h('header', { class: 'c-head' }, h('h2', {}, t(`compose.title.${c.mode}`)), f.status, iconBtn('close', t('compose.close'), () => closeCompose())),
    h('div', { class: 'c-fields' }, f.from ? line(t('compose.from'), f.from) : null, toLine, ccLine, bccLine, line(t('compose.subject'), inp('subject'))),
    f.aiRow, f.text, f.files, f.err,
    h('footer', { class: 'c-foot' }, f.sendBtn,
      h('button', { type: 'button', class: 'btn', 'aria-label': t('send.later'), title: t('send.later'), onclick: (e) => cmd.timeMenu(e.currentTarget, t('send.later'), (at) => send(at)) }, icon('clock', 18), h('span', { class: 'hide-narrow' }, t('send.later'))),
      iconBtn('attach', t('compose.attach'), () => pick.click()), pick,
      h('span', { class: 'grow' }), iconBtn('trash', t('compose.discard'), discard)),
    contacts);
  c.el.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send(); }
    else if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); closeCompose(); }
  });
  c.el.addEventListener('dragover', (e) => { e.preventDefault(); c.el.classList.add('drop'); });
  c.el.addEventListener('dragleave', () => c.el.classList.remove('drop'));
  c.el.addEventListener('drop', (e) => { e.preventDefault(); c.el.classList.remove('drop'); if (e.dataTransfer?.files.length) upload([...e.dataTransfer.files]); });
  $('#layer').before(c.el);
  document.body.classList.add('composing');
  renderFiles();
  if (c.mode === 'reply') { f.text.focus(); f.text.setSelectionRange(0, 0); f.text.scrollTop = 0; } else f.to.focus();
}
