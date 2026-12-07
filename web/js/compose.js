// Yazma penceresi: yeni/yanıt/ilet, ek, kendiliğinden taslak kaydı, gönder ve sonra gönder.
import { h, clear, $, debounce } from './dom.js';
import { icon } from './icons.js';
import { get, post, put, del, api, qs } from './api.js';
import { t, errText } from './i18n.js';
import { S, cmd, aiOn, account, fmtSize, fmtShort } from './store.js';
import { toastErr, iconBtn, confirm } from './ui.js';

let C = null;   // açık pencere
const MAX = 25 * 1024 * 1024;
const withSig = (sig, rest = '') => (sig ? `\n\n${sig}` : '') + rest;

// ---- adresler: tırnak ve köşeli parantez içindeki virgül ayırıcı sayılmaz ----
export function splitAddrs(s) {
  const out = []; let cur = '', q = false, angle = false;
  for (const ch of String(s || '')) {
    if (ch === '"') q = !q; else if (!q && ch === '<') angle = true; else if (!q && ch === '>') angle = false;
    if (!q && !angle && (ch === ',' || ch === ';' || ch === '\n')) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
export function parseAddr(tok) {
  const m = tok.match(/^(.*)<([^<>]+)>$/);
  return m ? { name: m[1].trim().replace(/^"(.*)"$/, '$1').trim(), email: m[2].trim() } : { name: '', email: tok.replace(/^"|"$/g, '').trim() };
}
const fmtAddr = (a) => (typeof a === 'string' ? a : a.name ? `${/[,;<>"]/.test(a.name) ? `"${a.name.replace(/"/g, '')}"` : a.name} <${a.email}>` : a.email);
const addrs = (v) => (v || []).map(fmtAddr).join(', ');
const parseList = (s) => splitAddrs(s).map(parseAddr);

cmd.openDraftById = async (id) => {
  try { const d = (await get('/api/drafts')).drafts.find((x) => x.id === id); if (d) await cmd.openCompose({ draft: d }); } catch (e) { toastErr(errText(e)); }
};
cmd.composeOpen = () => !!C;
cmd.openCompose = async ({ mode, message, draft, ai } = {}) => {
  if (!S.accounts.length) { cmd.openWizard({ first: true }); return; }
  if (C && !await closeCompose()) return;   // açık pencere kaydedilemediyse üstüne yenisi açılmaz
  let d;
  try {
    if (draft) d = { ...draft, to: addrs(draft.to), cc: addrs(draft.cc), bcc: addrs(draft.bcc), files: (draft.attachment_files || []).map((x) => ({ id: x.id, filename: x.filename, size: x.size })) };
    else if (mode) {
      const p = await get(`/api/compose/prefill?${qs({ mode, message_id: message.id, tz: new Date().getTimezoneOffset() })}`);
      d = { account_id: p.account_id, to: addrs(p.to), cc: addrs(p.cc), bcc: addrs(p.bcc), subject: p.subject, text: withSig(p.signature, p.text),
        reply_to_message_id: p.reply_to_message_id, forward_attachment_ids: p.forward_attachment_ids, forward_attachments: p.forward_attachments, files: [] };
    } else {
      const acc = account(S.route.account) || S.accounts[0];
      d = { account_id: acc.id, to: '', cc: '', bcc: '', subject: '', text: withSig(acc.signature), files: [] };
    }
  } catch (e) { toastErr(errText(e)); return; }
  if (C) return;   // beklerken başka bir pencere açıldı
  C = { id: draft?.id || null, d, mode: mode || (d.reply_to_message_id ? 'reply' : d.forward_attachment_ids?.length ? 'forward' : 'new'), dirty: false, chain: Promise.resolve(true), timer: null, uploading: 0, sending: false, closing: false };
  render();
  if (ai) runAI(ai);
};

function gather(forSend) {
  const d = C.d, f = C.f;
  const body = { account_id: Number(f.from?.value || d.account_id), to: parseList(f.to.value), cc: parseList(f.cc.value), bcc: parseList(f.bcc.value), subject: f.subject.value, text: f.text.value,
    attachments: d.files.filter((x) => x.id != null).map((x) => x.id) };   // bitmemiş yükleme taslağa/gönderime girmez
  if (d.reply_to_message_id) body.reply_to_message_id = d.reply_to_message_id;
  if (d.forward_attachment_ids?.length) body.forward_attachment_ids = d.forward_attachment_ids;
  // İletilen eklerin adı prefill'den gelir; taslak yeniden açılınca gösterebilmek için taslakta saklanır.
  if (!forSend && d.forward_attachments) body.forward_attachments = d.forward_attachments;
  return body;
}
const hasContent = (b) => !!(b.to.length || b.cc.length || b.bcc.length || b.subject.trim() || b.text.trim() || b.attachments.length);
// Taslağı kaydeder; sonuç true/false. Kayıtlar sıraya girer (ilk POST bitmeden ikinci POST atılmaz).
function save() {
  const c = C; if (!c) return Promise.resolve(true);
  clearTimeout(c.timer);
  if (!c.dirty) return c.chain;
  c.dirty = false;
  const body = gather(false);
  c.chain = c.chain.then(async () => {
    try {
      if (c.id) await put(`/api/drafts/${c.id}`, body); else c.id = (await post('/api/drafts', body)).id;
      if (C === c) c.f.status.textContent = t('compose.saved', { when: fmtShort(Date.now()) });
      cmd.refreshCounts(); if (S.route.box === 'drafts') cmd.softReload();
      return true;
    } catch { c.dirty = true; if (C === c) c.f.status.textContent = t('compose.savefail'); return false; }
  });
  return c.chain;
}
function touch() { if (!C) return; C.dirty = true; C.f.status.textContent = ''; clearTimeout(C.timer); C.timer = setTimeout(save, 2000); }

function teardown(c) {
  clearTimeout(c.timer);
  c.el.remove(); document.body.classList.remove('composing');
  if (C === c) C = null;
  if (history.state?.kumruCompose) history.back();   // telefonda açılırken eklenen geçmiş kaydını geri al
  c.prev?.isConnected && c.prev.focus();
}
// Kaydedip kapatır. Kayıt başarısızsa pencere açık kalır (metin kaybolmasın) ve false döner.
async function closeCompose() {
  const c = C; if (!c) return true;
  if (c.closing) return false;
  c.closing = true;
  try {
    if (c.uploading) c.f.status.textContent = t('compose.uploading');
    while (c.uploading) await new Promise((r) => setTimeout(r, 100));   // yarım ek taslağa yazılmasın
    let ok = await c.chain;   // süren kayıt
    if (c.dirty && (c.id || hasContent(gather(false)))) ok = await save();
    if (!ok && c.dirty) { c.f.err.textContent = t('compose.savefail.close'); return false; }
    teardown(c);
    return true;
  } finally { c.closing = false; }
}
cmd.closeCompose = closeCompose;
// Telefonda tarayıcı geri tuşu / kenardan kaydırma yazma penceresini kapatır.
window.addEventListener('popstate', async () => {
  if (C && !history.state?.kumruCompose && !await closeCompose() && C) history.pushState({ kumruCompose: true }, '');
});
async function discard() {
  const c = C;
  if (hasContent(gather(false)) && !await confirm({ title: t('compose.discard'), text: t('compose.discard.q'), ok: t('compose.discard'), danger: true })) return;
  if (C !== c) return;
  clearTimeout(c.timer); c.dirty = false;
  await c.chain;
  teardown(c);
  try { if (c.id) await del(`/api/drafts/${c.id}`); } catch { /* taslak zaten yok */ }
  cmd.refreshCounts(); if (S.route.box === 'drafts') cmd.softReload();
}
// Tüm gönderim yolları (düğme, Ctrl/Cmd+Enter, sonra gönder) buradan geçer; "gönderiliyor" bayrağı ilk await'ten önce konur.
async function send(sendAt) {
  const c = C; if (!c || c.sending || c.closing) return;
  const f = c.f;
  c.sending = true; f.sendBtn.disabled = true;
  try {
    f.err.textContent = '';
    if (c.uploading) { f.err.textContent = t('compose.uploading'); return; }
    if (!splitAddrs(f.to.value).length && !splitAddrs(f.cc.value).length && !splitAddrs(f.bcc.value).length) { f.err.textContent = t('compose.norecipient'); f.to.focus(); return; }
    if (!f.subject.value.trim() && !await confirm({ title: t('compose.nosubject'), text: t('compose.nosubject.q'), ok: t('send') })) return;
    if (C !== c) return;
    clearTimeout(c.timer); c.dirty = false;
    await c.chain;
    let r;
    try { r = await post('/api/send', { ...gather(true), draft_id: c.id || undefined, send_at: sendAt || undefined }); }
    catch (e) {
      // Gönderilemedi: son düzenlemeler kaybolmasın diye taslak yeniden "kirli" sayılır ve kaydı zamanlanır.
      c.dirty = true; c.timer = setTimeout(save, 2000);
      f.err.textContent = e.code === 'bad_address' ? t('err.bad_address') : errText(e);
      return;
    }
    teardown(c);
    cmd.sendToast(r, !!sendAt);
    cmd.refreshCounts(); cmd.softReload();
  } finally { c.sending = false; f.sendBtn.disabled = false; }
}

async function upload(files) {
  const c = C;
  for (const file of files) {
    if (file.size > MAX) { c.f.err.textContent = t('compose.toobig', { name: file.name }); continue; }
    const item = { id: null, filename: file.name, size: file.size, busy: true };
    c.d.files.push(item); c.uploading++; renderFiles(c);
    try {
      const r = await api('POST', `/api/uploads?${qs({ filename: file.name })}`, file, { raw: true, type: file.type || 'application/octet-stream' });
      Object.assign(item, { id: r.id, size: r.size, busy: false });
      // Pencere bu arada silindiyse ya da ek kaldırıldıysa yükleme sunucuda sahipsiz kalmasın.
      if (C !== c || !c.d.files.includes(item)) del(`/api/uploads/${r.id}`).catch(() => {});
    } catch (e) { c.d.files.splice(c.d.files.indexOf(item), 1); if (C === c) c.f.err.textContent = `${file.name}: ${errText(e)}`; }
    c.uploading--;
    if (C === c) { renderFiles(c); touch(); }
  }
}
function renderFiles(c = C) {
  const d = c.d;
  clear(c.f.files,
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
  const rcpt = (key, label) => h('div', { class: 'c-line' }, h('label', { class: 'c-l', for: `c-${key}` }, label), suggest(inp(key, 'text', { id: `c-${key}`, inputMode: 'email' })));
  const ccLine = rcpt('cc', t('compose.cc')), bccLine = rcpt('bcc', t('compose.bcc'));
  const showCc = !!(d.cc || d.bcc); ccLine.hidden = bccLine.hidden = !showCc;
  const ccBtn = h('button', { type: 'button', class: 'linkb', hidden: showCc, onclick: () => { ccLine.hidden = bccLine.hidden = false; ccBtn.hidden = true; f.cc.focus(); } }, t('compose.ccbcc'));
  const toLine = rcpt('to', t('compose.to')); toLine.append(ccBtn);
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
    h('div', { class: 'c-fields' }, f.from ? line(t('compose.from'), f.from) : null, toLine, ccLine, bccLine, line(t('compose.subject'), inp('subject', 'text', { id: 'c-subject' }))),
    f.aiRow, f.text, f.files, f.err,
    h('footer', { class: 'c-foot' }, f.sendBtn,
      h('button', { type: 'button', class: 'btn', 'aria-label': t('send.later'), title: t('send.later'), onclick: (e) => cmd.timeMenu(e.currentTarget, t('send.later'), (at) => send(at)) }, icon('clock', 18), h('span', { class: 'hide-narrow' }, t('send.later'))),
      iconBtn('attach', t('compose.attach'), () => pick.click()), pick,
      h('span', { class: 'grow' }), iconBtn('trash', t('compose.discard'), discard)));
  c.el.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send(); }
    else if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); closeCompose(); }
  });
  c.el.addEventListener('dragover', (e) => { e.preventDefault(); c.el.classList.add('drop'); });
  c.el.addEventListener('dragleave', () => c.el.classList.remove('drop'));
  c.el.addEventListener('drop', (e) => { e.preventDefault(); c.el.classList.remove('drop'); if (e.dataTransfer?.files.length) upload([...e.dataTransfer.files]); });
  $('#layer').before(c.el);
  if (S.narrow) history.pushState({ kumruCompose: true }, '');
  document.body.classList.add('composing');
  renderFiles();
  if (c.mode === 'reply') { f.text.focus(); f.text.setSelectionRange(0, 0); f.text.scrollTop = 0; } else f.to.focus();
}

// Alıcı önerisi: yazılan son adres parçası /api/contacts ile aranır (API.md §9).
let sugId = 0;
function suggest(input) {
  const id = `sug${++sugId}`;
  const box = h('div', { class: 'sug', id, role: 'listbox', hidden: true });
  let items = [], sel = 0, seq = 0;
  const tokenStart = () => { const v = input.value; let q = false, angle = false, at = 0; for (let i = 0; i < v.length; i++) { const ch = v[i]; if (ch === '"') q = !q; else if (!q && ch === '<') angle = true; else if (!q && ch === '>') angle = false; else if (!q && !angle && (ch === ',' || ch === ';')) at = i + 1; } return at; };
  const close = () => { box.hidden = true; items = []; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const pick = (c) => { const at = tokenStart(); input.value = `${input.value.slice(0, at)}${at ? ' ' : ''}${fmtAddr(c)}, `; close(); touch(); input.focus(); };
  const draw = () => {
    clear(box, items.map((c, i) => h('div', { class: `sug-i ${i === sel ? 'on' : ''}`, role: 'option', id: `${id}-${i}`, 'aria-selected': String(i === sel), onmousedown: (e) => { e.preventDefault(); pick(c); } },
      cmd.avatar(c, 'sm'), h('span', { class: 'src-t' }, h('b', {}, c.name || c.email), c.name ? h('span', {}, c.email) : null))));
    box.hidden = !items.length; input.setAttribute('aria-expanded', String(!!items.length));
    if (items.length) input.setAttribute('aria-activedescendant', `${id}-${sel}`);
  };
  const load = debounce(async () => {
    const q = input.value.slice(tokenStart()).trim(), my = ++seq;
    if (!q) { close(); return; }
    try {
      const have = new Set(parseList(input.value).map((x) => x.email.toLowerCase()));
      const r = await get(`/api/contacts?${qs({ q, limit: 6 })}`);
      if (my !== seq || document.activeElement !== input) return;
      items = r.contacts.filter((c) => !have.has(c.email.toLowerCase())); sel = 0; draw();
    } catch { close(); }
  }, 120);
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', id); input.setAttribute('aria-expanded', 'false');
  input.addEventListener('input', load);
  input.addEventListener('blur', () => { seq++; close(); });
  input.addEventListener('keydown', (e) => {
    if (box.hidden || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowDown') { sel = (sel + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { sel = (sel - 1 + items.length) % items.length; draw(); }
    else if (e.key === 'Enter' || e.key === 'Tab') pick(items[sel]);
    else if (e.key === 'Escape') close();
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  return h('span', { class: 'sug-wrap' }, input, box);
}
