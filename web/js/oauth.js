// OAuth ile giriş ekranları: Microsoft cihaz kodu ve Google yönlendirmeli akış. Tek sözleşme: docs/API.md "OAuth (v0.3)".
// Sunucudan gelen her metin (kod, hata, adım) metin düğümü olarak basılır; anahtar/sır arayüze hiç gelmez.
import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { get, post, del } from './api.js';
import { t, lang, errText, D } from './i18n.js';
import { cmd } from './store.js';

export async function oauthStatus() { try { return await get('/api/oauth/status'); } catch { return null; } }
const https = (u) => (/^https:\/\//.test(String(u || '')) ? u : null);   // yalnız https bağlantı açılır
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const NAME = { microsoft: 'Microsoft', google: 'Google' };

// Giriş kullanılamıyorsa (kimlik girilmemiş, demo, yerel adres değil) dürüst açıklama + ne yapmalı.
export function unavailable(kind, st, openSettings) {
  const reason = st?.reason || 'unknown', L = lang(), steps = st?.setup?.[L] || st?.setup?.tr || [], url = https(st?.setup?.url);
  if (reason !== 'no_client_id') return h('div', { class: 'note warn oa-why' }, icon('info', 16), h('span', { class: 'note-t' }, D[`oauth.why.${reason}`] ? t(`oauth.why.${reason}`) : st?.message || t('oauth.why.unknown')));
  return h('section', { class: 'oa-setup' },
    h('h3', { class: 'oa-h' }, t('oauth.need.t')),
    h('p', {}, t('oauth.need.d', { name: NAME[kind] })),
    h('p', { class: 'field-h' }, t(`oauth.need.${kind}`)),
    steps.length ? h('ol', {}, steps.map((x) => h('li', {}, x))) : null,
    h('div', { class: 'inline' },
      h('button', { type: 'button', class: 'btn primary', onclick: openSettings }, icon('settings', 18), t('oauth.need.go')),
      url ? h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, t('oauth.need.doc')) : null));
}

// el içine akışı çizer ve yürütür. Dönen nesne: active() (onay bekleniyor mu), cancel() (iptal ucunu çağırır).
export function runFlow(el, kind, payload, { onDone, onBack, help = [], helpUrl } = {}) {
  let id = null, state = 'starting', poll = null, tick = null, deadline = 0, dead = false;
  const stop = () => { clearTimeout(poll); clearInterval(tick); poll = tick = null; };
  const back = () => h('button', { type: 'button', class: 'btn', onclick: () => { stop(); onBack?.(); } }, t('back'));
  const again = () => h('button', { type: 'button', class: 'btn primary', onclick: start }, t('oauth.restart'));
  const fail = (title, text, extra) => { stop(); state = 'failed';
    clear(el, h('div', { class: 'note bad', role: 'alert' }, icon('alert', 18), h('div', {}, h('b', {}, title), text ? h('p', {}, text) : null)), extra, h('div', { class: 'inline' }, back(), again())); };
  const failFlow = (f) => {
    const code = f.error?.code || 'oauth_failed';
    const text = D[`oauth.err.${code}`] ? t(`oauth.err.${code}`) : f.error?.message || t('oauth.err.oauth_failed');
    // Başka hesapla giriş / IMAP kapalı: sağlayıcının kendi adımları da gösterilir.
    const steps = code === 'account_mismatch' && help.length ? h('div', { class: 'wiz-help' }, h('ol', {}, help.map((x) => h('li', {}, x))),
      https(helpUrl) ? h('a', { href: helpUrl, target: '_blank', rel: 'noopener noreferrer' }, t('wiz.help.link')) : null) : null;
    fail(t('oauth.failed'), text, steps);
  };
  const check = async () => {
    poll = null;
    let f;
    try { f = await get(`/api/oauth/flows/${id}`); }
    catch (e) { if (dead || state !== 'pending') return; if (e.status === 404) return fail(t('oauth.expired.t'), t('oauth.expired.d')); poll = setTimeout(check, 2500); return; }   // ağ kesintisi: yoklama sürer
    if (dead || state !== 'pending') return;
    if (f.state === 'pending') { if (f.expires_in != null) deadline = Date.now() + f.expires_in * 1000; poll = setTimeout(check, 2500); return; }
    if (f.state === 'done') { stop(); state = 'done'; clear(el, h('div', { class: 'note', role: 'status' }, icon('check', 18), h('span', {}, t(f.reauthorized ? 'oauth.reauth.done' : 'oauth.done')))); onDone?.(f); return; }
    if (f.state === 'expired') return fail(t('oauth.expired.t'), t('oauth.expired.d'));
    if (f.state === 'declined') return fail(t('oauth.declined.t'), t('oauth.declined.d'));
    if (f.state === 'cancelled') { stop(); state = 'cancelled'; onBack?.(); return; }
    failFlow(f);
  };
  const waiting = (f) => {
    state = 'pending'; deadline = Date.now() + (f.expires_in || 600) * 1000;
    const left = h('span', { class: 'oa-left' });
    const paint = () => { const s = Math.max(0, Math.round((deadline - Date.now()) / 1000)); left.textContent = t('oauth.left', { time: mmss(s) }); };
    const cancelB = h('button', { type: 'button', class: 'btn', onclick: async () => { await api.cancel(); onBack?.(); } }, t('cancel'));
    const wait = h('div', { class: 'oa-wait', role: 'status' }, h('i', { class: 'dot sync' }), h('span', { class: 'grow' }, t('oauth.waiting')), left);
    if (kind === 'microsoft') {
      const uri = https(f.verification_uri);
      clear(el,
        h('h3', { class: 'oa-h' }, t('oauth.ms.t')),
        h('ol', { class: 'oa-steps' }, h('li', {}, t('oauth.ms.s1')), h('li', {}, t('oauth.ms.s2')), h('li', {}, t('oauth.ms.s3', { email: f.email || payload.email || '' }))),
        h('div', { class: 'oa-codebox' }, h('span', { class: 'oa-l' }, t('oauth.code')), h('output', { class: 'oa-code', 'aria-label': t('oauth.code') }, f.user_code || ''), cmd.copyBtn(f.user_code || '')),
        uri ? h('a', { class: 'btn primary oa-open', href: uri, target: '_blank', rel: 'noopener noreferrer' }, t('oauth.ms.open'), icon('right', 16)) : null,
        uri ? h('p', { class: 'field-h oa-uri' }, uri) : null,
        wait, h('div', { class: 'inline' }, cancelB));
    } else {
      const url = https(f.auth_url);
      // Açılır pencere engellenmiş olabilir: bağlantı düğmesi her zaman durur.
      if (url) { try { window.open(url, '_blank', 'noopener'); } catch { /* düğme yeterli */ } }
      clear(el,
        h('h3', { class: 'oa-h' }, t('oauth.g.t')),
        h('p', {}, t('oauth.g.d')),
        url ? h('a', { class: 'btn primary oa-open', href: url, target: '_blank', rel: 'noopener noreferrer' }, t('oauth.g.open'), icon('right', 16)) : null,
        wait, h('div', { class: 'inline' }, cancelB));
    }
    paint(); tick = setInterval(paint, 1000);
    poll = setTimeout(check, 2500);
  };
  async function start() {
    stop(); state = 'starting'; id = null;
    clear(el, h('div', { class: 'oa-wait', role: 'status' }, h('i', { class: 'dot sync' }), h('span', {}, t('oauth.starting'))));
    let f;
    try { f = await post(`/api/oauth/${kind}/start`, payload); }
    catch (e) { if (!dead) fail(t('oauth.failed'), D[`oauth.err.${e.code}`] ? t(`oauth.err.${e.code}`) : errText(e)); return; }
    id = f.flow_id;
    if (dead) { del(`/api/oauth/flows/${id}`).catch(() => {}); return; }   // başlarken pencere kapandı: akış sunucuda asılı kalmasın
    waiting(f);
  }
  const api = {
    active: () => state === 'pending' || state === 'starting',
    cancel: async () => { const was = state; dead = true; stop(); state = 'cancelled'; if (id && was === 'pending') { try { await del(`/api/oauth/flows/${id}`); } catch { /* akış çoktan bitmiş */ } } },
  };
  start();
  return api;
}
