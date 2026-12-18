import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AiToolsScreen, SettingsScreen, WizardScreen, lightTheme, darkTheme, makeTheme } from '../src';
import { OAuthFlow } from '../src/OAuthFlow';
import { Provider } from '../src/kit';

import { t as webT, setLang } from '@kumru/ui/src/i18n';
setLang('tr');
const t = (k: string, v?: any) => webT(k, v);   // uygulamanın sözlüğü (TR)
const T = t;
// Sahte api: yol -> yanıt ya da işlev; çağrılar kaydedilir.
function mkApi(routes: Record<string, any>) {
  const calls: [string, string, any][] = [];
  const run = (m: string) => async (p: string, b?: any) => {
    calls.push([m, p, b]);
    const r = routes[`${m} ${p}`] ?? routes[`${m} ${p.split('?')[0]}`];
    if (r === undefined) throw Object.assign(new Error('yol yok: ' + m + ' ' + p), { code: 'not_found', status: 404 });
    const v = typeof r === 'function' ? r(b) : r;
    if (v instanceof Error) throw v;
    return v;
  };
  return { api: { get: run('GET'), post: run('POST'), patch: run('PATCH'), del: run('DELETE') }, calls };
}
const fill = (key: string, value: string) => fireEvent.change(screen.getByLabelText(T(key)), { target: { value } });
const click = (key: string) => fireEvent.click(screen.getByRole('button', { name: T(key) }));

const PROVIDERS = { providers: [
  { id: 'gmail', name: 'Gmail', imap: { host: 'imap.gmail.com' }, smtp: {}, oauth: 'google', help: { tr: ['Adım bir'], en: ['Step one'] }, help_url: 'https://example.com/h' },
  { id: 'outlook', name: 'Outlook.com', imap: { host: 'outlook.office365.com' }, oauth: 'microsoft', oauth_only: true, help: { tr: ['MS adımı'] } },
  { id: 'other', name: 'Diğer', imap: null, help: { tr: ['Elle'] } },
] };

describe('tema', () => {
  it('açık ve koyu tema v2 (Iconly) tokenlarıyla aynı', () => {
    // v2 (2026-12-15, Pano Iconly dili): açık #EFEFF1 zemin + indigo vurgu, koyu sıcak siyah (saf siyah değil).
    expect(lightTheme.colors.accent).toBe('#4450E0');
    expect(lightTheme.colors.bg).toBe('#EFEFF1');
    expect(darkTheme.colors.bg).toBe('#1C1917');
    expect(makeTheme('dark', 'canli').colors.accent).toBe('#ff5c9d');
    expect(makeTheme('light', 'keskin').radius.btn).toBe(6);
    // Vurgu rengi stilin rengini ezer; koyu Canlı'da koyu yazı yerine beyaz yazı (dolgu koyu ton).
    expect(makeTheme('dark', 'canli', 'yesil').colors).toMatchObject({ accent: '#5bd88a', accentFill: '#1d7a3e', onAccent: '#ffffff' });
    expect(makeTheme('light', 'sade', 'auto').colors.accent).toBe('#4450E0');
  });
});

describe('hesap ekleme sihirbazı', () => {
  const routes = (post: any) => ({ 'GET /api/providers': PROVIDERS, 'GET /api/oauth/status': { microsoft: { available: false, reason: 'no_client_id', setup: { tr: ['kayıt aç'] } }, google: { available: false, reason: 'not_loopback' } }, 'GET /api/session': { demo: false }, 'GET /api/settings': { screener_asked: true }, 'POST /api/accounts': post });

  it('Gmail: uygulama şifresiyle ekler, gövde doğru', async () => {
    const { api, calls } = mkApi(routes({ account: { id: 3 } }));
    render(<WizardScreen api={api} theme={lightTheme} t={t} />);
    fireEvent.click(await screen.findByText('Gmail'));
    fill('wiz.email', ' ad@example.com '); fill('wiz.password', 'gizli-sifre');
    click('wiz.connect');
    await screen.findByText(T('wiz.done.t'));
    expect(calls.find((c) => c[1] === '/api/accounts')![2]).toEqual({ provider: 'gmail', email: 'ad@example.com', password: 'gizli-sifre', name: undefined });
  });

  it('bağlantı hatası kodunu ve çözümünü gösterir', async () => {
    const e = Object.assign(new Error('x'), { code: 'connection_failed', body: { imap: { ok: false, code: 'auth_failed', message: 'x', detail: 'ham-ayrıntı' }, smtp: { ok: true } } });
    const { api } = mkApi(routes(e));
    render(<WizardScreen api={api} theme={lightTheme} t={t} />);
    fireEvent.click(await screen.findByText('Gmail'));
    fill('wiz.email', 'ad@example.com'); fill('wiz.password', 'x'); click('wiz.connect');
    expect(await screen.findByText(new RegExp(T('conn.auth_failed')))).toBeTruthy();
    expect(screen.getByText(T('conn.auth_failed.fix'))).toBeTruthy();
    expect(screen.getByText(/ham-ayrıntı/)).toBeTruthy();
    expect(screen.getByText('Adım bir')).toBeTruthy();   // auth_failed: yardım adımları kendiliğinden açılır
  });

  it('OAuth-yalnız sağlayıcı: kimlik yoksa şifre formu yok, kurulum adımları var', async () => {
    const { api } = mkApi(routes({}));
    render(<WizardScreen api={api} theme={lightTheme} t={t} />);
    fireEvent.click(await screen.findByText('Outlook.com'));
    await screen.findByText(T('oauth.need.t'));
    expect(screen.getByText('kayıt aç')).toBeTruthy();
    expect(screen.queryByLabelText(T('wiz.password'))).toBeNull();
  });

  it('Diğer: IMAP/SMTP alanları gövdeye girer', async () => {
    const { api, calls } = mkApi(routes({ account: { id: 4 } }));
    render(<WizardScreen api={api} theme={lightTheme} t={t} />);
    fireEvent.click(await screen.findByText(T('wiz.other')));
    fill('wiz.email', 'ad@example.org'); fill('wiz.password.other', 'p');
    const hosts = screen.getAllByLabelText(T('wiz.host'));
    fireEvent.change(hosts[0], { target: { value: 'imap.example.org' } }); fireEvent.change(hosts[1], { target: { value: 'smtp.example.org' } });
    click('wiz.connect');
    await screen.findByText(T('wiz.done.t'));
    const b = calls.find((c) => c[1] === '/api/accounts')![2];
    expect(b.imap).toEqual({ host: 'imap.example.org', port: 993, security: 'tls' });
    expect(b.smtp).toEqual({ host: 'smtp.example.org', port: 465, security: 'tls' });
  });
});

describe('OAuth akışı', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('Microsoft: cihaz kodunu gösterir, yoklar, bitince onDone', async () => {
    let n = 0;
    const { api, calls } = mkApi({
      'POST /api/oauth/microsoft/start': { flow_id: 'f1', state: 'pending', user_code: 'ABCD-1234', verification_uri: 'https://login.example.com/device', expires_in: 600, email: 'ad@outlook.com' },
      'GET /api/oauth/flows/f1': () => (++n < 2 ? { state: 'pending', expires_in: 590 } : { state: 'done', account: { id: 9 } }),
    });
    const done = jest.fn();
    render(<Provider api={api} theme={lightTheme} t={t}><OAuthFlow kind="microsoft" payload={{ provider: 'outlook', email: 'ad@outlook.com' }} onDone={done} onBack={() => {}} /></Provider>);
    expect(await screen.findByText('ABCD-1234')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(2600); });
    await act(async () => { jest.advanceTimersByTime(2600); });
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(calls.some((c) => c[0] === 'DELETE')).toBe(false);   // biten akış iptal edilmez
  });

  it('hata kodu çevrilmiş metinle gösterilir', async () => {
    const { api } = mkApi({
      'POST /api/oauth/google/start': { flow_id: 'g1', state: 'pending', auth_url: 'https://accounts.example.com/x', expires_in: 600 },
      'GET /api/oauth/flows/g1': { state: 'error', error: { code: 'account_mismatch', message: 'm' } },
    });
    render(<Provider api={api} theme={lightTheme} t={t}><OAuthFlow kind="google" payload={{ email: 'a@example.com' }} help={['İlk adım']} onDone={() => {}} onBack={() => {}} /></Provider>);
    await screen.findByText(T('oauth.g.t'));
    await act(async () => { jest.advanceTimersByTime(2600); });
    expect(await screen.findByText(T('oauth.err.account_mismatch'))).toBeTruthy();
    expect(screen.getByText('İlk adım')).toBeTruthy();
  });
});

describe('ayarlar', () => {
  const base = { 'GET /api/settings': { theme: 'auto', language: 'tr', notify: true, undo_send_seconds: 10, screener: false, ai_provider: 'anthropic', ai_model: '', ai_base_url: '', ai_mask: true, ai_has_key: true, ai_features: { summary: true } },
    'GET /api/accounts': { accounts: [{ id: 1, email: 'a@example.com', name: 'A', provider: 'other', auth: 'password', status: { state: 'connected' }, imap: { host: 'imap.example.com' } }] },
    'GET /api/ai/status': { configured: true, local: false, features: {} } };

  it('bildirim anahtarı PATCH /api/settings gönderir', async () => {
    const { api, calls } = mkApi({ ...base, 'PATCH /api/settings': { notify: false } });
    const changed = jest.fn();
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="notify" onSettingsChange={changed} />);
    const sw = await screen.findByLabelText(T('set.notify'));
    fireEvent.click(sw);
    await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ notify: false }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('görselleri otomatik göster varsayılan kapalı; açılınca images_auto gider, açıklama görünür', async () => {
    const { api, calls } = mkApi({ ...base, 'PATCH /api/settings': { images_auto: true } });
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="look" />);
    const sw = await screen.findByLabelText(T('set.images_auto'));
    expect((sw as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('Açıkken gönderen postayı açtığını görebilir; görseller Kumru üzerinden yüklenir.')).toBeTruthy();
    fireEvent.click(sw);
    await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ images_auto: true }));
  });

  it('görünüm: stil, vurgu ve yoğunluk motora gitmez, onLookChange ile cihazda saklanır; önizleme ve simge satırı var', async () => {
    const { api, calls } = mkApi(base);
    const changed = jest.fn();
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="look" look={{ style: 'sade', accent: 'auto', density: 'rahat' }} onLookChange={changed} />);
    expect(await screen.findByText(T('look.demo.s1'))).toBeTruthy();
    expect(screen.getByText(T('set.appicon'))).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: T('accent.mor') }));
    expect(changed).toHaveBeenLastCalledWith({ style: 'sade', accent: 'mor', density: 'rahat' });
    expect(screen.getByRole('radio', { name: T('accent.mor') }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(T('density.siki')) }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${T('style.keskin')}`) }));
    expect(changed).toHaveBeenLastCalledWith({ style: 'keskin', accent: 'mor', density: 'siki' });
    expect(calls.some((c) => c[0] === 'PATCH')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${T('set.dark')}`) }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ theme: 'dark' }));
  });

  it('AI anahtarı alanı kayıtlı anahtarı göstermez; yazılan anahtar ai_api_key olarak gider', async () => {
    const { api, calls } = mkApi({ ...base, 'PATCH /api/settings': { ai_has_key: true } });
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="ai" />);
    const key = await screen.findByLabelText(T('ai.key')) as HTMLInputElement;
    expect(key.value).toBe('');
    expect(key.type).toBe('password');
    fireEvent.change(key, { target: { value: 'sk-test-123' } });
    click('save');
    await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toMatchObject({ ai_provider: 'anthropic', ai_api_key: 'sk-test-123' }));
  });

  it('klavye kısayolları: yalnız keys verilince satır görünür; sayfa tuşları listeler', async () => {
    const { api } = mkApi(base);
    const v = render(<SettingsScreen api={api} theme={lightTheme} t={t} />);
    expect(await screen.findByText(T('set.language'))).toBeTruthy();
    expect(screen.queryByText(T('help.title'))).toBeNull();
    v.unmount();
    render(<SettingsScreen api={api} theme={lightTheme} t={t} keys />);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(T('help.title')) }));
    expect(await screen.findByText(T('help.jk'))).toBeTruthy();
    expect(screen.getByText('j / k')).toBeTruthy();
    expect(screen.getByText('#')).toBeTruthy();
    expect(screen.getByText('Esc')).toBeTruthy();
  });

  it('AI sayfası postanın nereye gittiğini söyler', async () => {
    const { api } = mkApi(base);
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="ai" />);
    expect(await screen.findByText(T('ai.where'))).toBeTruthy();
  });

  it('hesap sil: onay sorar, onaylanınca DELETE', async () => {
    const { api, calls } = mkApi({ ...base, 'DELETE /api/accounts/1': { ok: true } });
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="account:1" />);
    fireEvent.click(await screen.findByRole('button', { name: T('acc.remove') }));
    expect(calls.some((c) => c[0] === 'DELETE')).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: T('acc.remove') })[1]);
    await waitFor(() => expect(calls.some((c) => c[0] === 'DELETE' && c[1] === '/api/accounts/1')).toBe(true));
  });
});

describe('AI araçları', () => {
  it('AI kapalıysa araç düğmesi yok, açıklama var', async () => {
    const { api } = mkApi({ 'GET /api/ai/status': { configured: false, features: {} } });
    render(<AiToolsScreen api={api} theme={lightTheme} t={t} />);
    expect(await screen.findByText(T('ai.off.note'))).toBeTruthy();
    expect(screen.queryByText(T('ask.go'))).toBeNull();
  });

  it('Bugün maddeleri düz metin basılır ve dokununca konuşma açılır', async () => {
    const { api } = mkApi({ 'GET /api/ai/status': { configured: true, features: { today: true, ask: true } },
      'POST /api/ai/today': { empty: false, items: [{ text: '<b>Selin</b> onay bekliyor', kind: 'waiting', thread_id: 20, subject: 'Rapor', from: { name: 'Selin' }, date: 1796667497000 }] } });
    const open = jest.fn();
    render(<AiToolsScreen api={api} theme={darkTheme} t={t} onOpenThread={open} />);
    const item = await screen.findByText('<b>Selin</b> onay bekliyor');   // etiket yorumlanmadı
    fireEvent.click(item);
    expect(open).toHaveBeenCalledWith(20);
  });

  const TODAY = { empty: false, summary: 'Selin yanıtını bekliyor.', items: [
    { text: 'Rapor için onayını bekliyor.', kind: 'waiting', group: 'reply', thread_id: 20, from: { name: 'Selin Aydın', email: 's@example.com' }, date: 1796667497000 },
    { text: 'Yeni dönem başladı.', kind: 'important', group: 'info', thread_id: 21, from: { name: 'Liste', email: 'l@example.com' }, date: 1796667497000 }] };
  const todayApi = () => mkApi({ 'GET /api/ai/status': { configured: true, features: { today: true, ask: true } }, 'POST /api/ai/today': TODAY });

  it('Bugün A: özet paragrafı, yalnız dolu gruplar; "Gelen kutuna sor" girişi soru ekranını açar, geri Bugün', async () => {
    render(<AiToolsScreen api={todayApi().api} theme={lightTheme} t={t} />);
    expect(await screen.findByText('Selin yanıtını bekliyor.')).toBeTruthy();
    expect(screen.getByText(T('today.g.reply'))).toBeTruthy();
    expect(screen.getByText(T('today.g.info'))).toBeTruthy();
    expect(screen.queryByText(T('today.g.important'))).toBeNull();   // boş grup gizli
    expect(screen.queryByRole('radiogroup')).toBeNull();               // segment yok
    expect(screen.queryByText(T('today.refresh'))).toBeNull();         // dev "Yenile" düğmesi yok
    expect(screen.getAllByText(T('ai.note'))).toHaveLength(1);
    click('ask.title');
    expect(await screen.findByLabelText(T('ask.title'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('box.today') }));
    expect(await screen.findByText('Selin yanıtını bekliyor.')).toBeTruthy();
  });

  it('Bugün: yapıldı işareti sayacı düşürür, postaya dokunmaz; Bilgi için grubunda çip ve işaret yok; satır konuşmayı açar', async () => {
    const { api, calls } = todayApi();
    const open = jest.fn();
    render(<AiToolsScreen api={api} theme={darkTheme} t={t} onOpenThread={open} />);
    expect(await screen.findByText(T('today.todo.n', { n: 1 }))).toBeTruthy();
    expect(screen.getAllByText(T('today.act.reply'))).toHaveLength(1);
    expect(screen.queryByText(T('today.act.read'))).toBeNull();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);          // yalnız eylem isteyen satırda
    expect(screen.getByLabelText(`0 / 1 ${T('today.done.unit')}`)).toBeTruthy();   // yapılan / toplam, çubukla aynı oran
    fireEvent.click(screen.getByRole('checkbox', { name: T('today.done') }));
    expect(screen.getByText(T('today.todo.all'))).toBeTruthy();
    expect(screen.getByLabelText(`1 / 1 ${T('today.done.unit')}`)).toBeTruthy();
    expect(screen.queryByText(T('today.act.reply'))).toBeNull();
    expect(calls.filter((c) => c[0] !== 'GET' && c[1] !== '/api/ai/today')).toHaveLength(0);
    fireEvent.click(screen.getByText('Yeni dönem başladı.'));
    expect(open).toHaveBeenCalledWith(21);
  });

  it('Sor: yanıt ve kaynaklar; yeni soruda eski yanıt temizlenir', async () => {
    let n = 0;
    const { api } = mkApi({ 'GET /api/ai/status': { configured: true, features: { ask: true } },
      'POST /api/ai/ask': (b: any) => (++n === 1 ? { answer: 'İlk yanıt', no_results: false, sources: [{ subject: 'Fatura', thread_id: 7, from: { email: 'e@example.com' }, date: 1 }] } : { answer: null, no_results: true, sources: [] }) });
    render(<AiToolsScreen api={api} theme={lightTheme} t={t} />);
    await screen.findByLabelText(T('ask.title')); fill('ask.title', 'ne kadar?'); click('ask.go');
    expect(await screen.findByText('İlk yanıt')).toBeTruthy(); expect(screen.getByText('Fatura')).toBeTruthy();
    click('ask.go');
    expect(await screen.findByText(T('ask.none'))).toBeTruthy();
    expect(screen.queryByText('İlk yanıt')).toBeNull();
  });
});

describe('telefon yetenekleri', () => {
  const settings = { theme: 'auto', language: 'tr', notify: true, undo_send_seconds: 10, ai_provider: null, ai_model: '', ai_base_url: '', ai_mask: true, ai_has_key: false, ai_features: {} };
  const accounts = { accounts: [
    { id: 1, email: 'a@example.com', name: 'A', provider: 'gmail', auth: 'password', username: 'a@example.com', status: { state: 'connected' } },
    { id: 2, email: 'g@example.com', provider: 'gmail', auth: 'oauth', status: { state: 'connected' } }] };

  it('sihirbaz Gmail: Google ile giriş kodu motora verir (exchange)', async () => {
    const code = { code: 'kod', code_verifier: 'v'.repeat(43), redirect_uri: 'com.googleusercontent.apps.1-a:/oauth2redirect', client_id: '1-a.apps.googleusercontent.com' };
    const { api, calls } = mkApi({ 'GET /api/providers': PROVIDERS, 'GET /api/oauth/status': {}, 'GET /api/session': { demo: false }, 'GET /api/settings': { screener_asked: true },
      'POST /api/oauth/google/exchange': { state: 'done', account: { id: 4 } } });
    render(<WizardScreen api={api} theme={lightTheme} t={t} phone={{ name: 'iPhone', googleSignIn: async () => code }} />);
    fireEvent.click(await screen.findByText('Gmail'));
    click('oauth.g.go');
    await screen.findByText(T('wiz.done.t'));
    expect(calls.find((c) => c[1] === '/api/oauth/google/exchange')![2]).toEqual(code);
  });

  it('AI: Gemini seçilip listeden model alınır; önerilen üstte, OpenAI uyumlu adresle kaydedilir', async () => {
    const { api, calls } = mkApi({ 'GET /api/settings': settings, 'GET /api/accounts': accounts, 'GET /api/ai/status': { configured: false }, 'GET /api/ai/budget': null,
      'GET /api/ai/models': { provider: 'gemini', models: [{ id: 'gemini-a', context: 1000000, price_in: 0.1, price_out: 0.4 }, { id: 'gemini-b', name: 'Gemini B' }], manual: true, recommended: ['gemini-b'] },
      'PATCH /api/settings': settings });
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="ai" />);
    fireEvent.click(await screen.findByText('Google Gemini'));
    fireEvent.click(screen.getByText(T('ai.model.default')));
    await screen.findByText('Gemini B');
    const rows = screen.getAllByRole('button').map((b) => b.textContent || '');
    expect(rows.findIndex((x) => x.includes('Gemini B'))).toBeLessThan(rows.findIndex((x) => x.includes('gemini-a')));
    expect(screen.getByText(T('ai.model.other'))).toBeTruthy();
    expect(calls.find((c) => c[1].startsWith('/api/ai/models'))![1]).toBe('/api/ai/models?provider=gemini');
    fireEvent.click(screen.getByText('Gemini B'));
    fireEvent.change(screen.getByLabelText(T('ai.key')), { target: { value: 'g-key' } });
    click('save');
    await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ ai_provider: 'openai', ai_model: 'gemini-b', ai_base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', ai_api_key: 'g-key' }));
  });

  it('eşleştirme: QR okut, hesap + şifre + onay, zarflı istek, kayıt', async () => {
    const util = require('util'); Object.assign(globalThis, { TextEncoder: util.TextEncoder, TextDecoder: util.TextDecoder });
    const nc = require('node:crypto');
    const { b64u, fingerprint, open, seal } = require('../src/phone');
    const ids = nc.generateKeyPairSync('ed25519'), idPub = new Uint8Array(ids.publicKey.export({ format: 'der', type: 'spki' }).subarray(12));
    const crypto = {
      sha256: async (b: Uint8Array) => new Uint8Array(nc.createHash('sha256').update(b).digest()),
      random: (n: number) => new Uint8Array(nc.randomBytes(n)),
      gcmSeal: async (k: any, n: any, p: any, a: any) => { const c = nc.createCipheriv('aes-256-gcm', k, n); c.setAAD(a); return new Uint8Array(Buffer.concat([c.update(p), c.final(), c.getAuthTag()])); },
      gcmOpen: async (k: any, n: any, d: any, a: any) => { const c = nc.createDecipheriv('aes-256-gcm', k, n); c.setAAD(a); c.setAuthTag(d.subarray(d.length - 16)); return new Uint8Array(Buffer.concat([c.update(d.subarray(0, d.length - 16)), c.final()])); },
      ed25519Verify: async (pub: Uint8Array, m: Uint8Array, sig: Uint8Array) => nc.verify(null, m, nc.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(pub) }, format: 'jwk' }), sig),
    };
    const key = new Uint8Array(32).fill(5), hk = (i: string) => new Uint8Array(nc.hkdfSync('sha256', key, 'kumru-pair-v1', i, 32));
    let inner: any;
    (globalThis as any).fetch = async (_u: string, init: any) => {
      inner = await open(crypto, hk('request'), 'K7MZ2QXA', JSON.parse(init.body).sealed);
      return { ok: true, status: 200, json: async () => ({ device_id: 'd1', server_id: b64u(idPub), sig: b64u(nc.sign(null, Buffer.from('kumru-pair-v1\npair\nK7MZ2QXA\nd1'), ids.privateKey)), sealed: await seal(crypto, hk('response'), 'K7MZ2QXA', { device_secret: 's1', accounts: [{ ok: true, account_id: 9 }] }) }) };
    };
    const saved: any[] = [];
    const qr = JSON.stringify({ kumru_pair: 1, server: 'http://192.168.1.20:8094', code: 'K7MZ2QXA', key: b64u(key), id: b64u(idPub) });
    const pair = { Scanner: ({ onScan }: any) => <button onClick={() => onScan(qr)}>sahte-tarayici</button>, camera: async () => true, pushToken: async () => 'ExponentPushToken[x]',
      load: () => null, save: (p: any) => saved.push(p), crypto };
    const { api } = mkApi({ 'GET /api/settings': settings, 'GET /api/accounts': accounts });
    render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="pair" phone={{ name: 'iPhone', pair }} />);
    fireEvent.click(await screen.findByRole('button', { name: T('pair.scan') }));
    fireEvent.click(await screen.findByText('sahte-tarayici'));
    await screen.findByText(T('pair.found'));
    expect(screen.getByText(T('pair.found.d', { server: 'http://192.168.1.20:8094', fp: fingerprint(idPub) }), { normalizer: (x) => x })).toBeTruthy();   // adres + parmak izi onaydan önce
    expect(screen.getByText(T('pair.acc.oauth'))).toBeTruthy();   // OAuth hesabı seçilemez
    fireEvent.click(screen.getByLabelText('a@example.com'));
    const go = screen.getByRole('button', { name: T('pair.go') });
    expect(go.getAttribute('aria-disabled')).toBe('true');   // şifre ve onay yokken kapalı
    fireEvent.change(screen.getByLabelText(T('pair.pw', { email: 'a@example.com' })), { target: { value: 'uyg-sifre' } });
    fireEvent.click(screen.getByLabelText(T('pair.consent')));
    click('pair.go');
    await screen.findByText(T('pair.on'));
    expect(inner).toEqual({ credentials_consent: true, accounts: [{ provider: 'gmail', email: 'a@example.com', password: 'uyg-sifre', name: 'A' }] });
    expect(saved[0]).toEqual({ server: 'http://192.168.1.20:8094', device_id: 'd1', device_secret: 's1', privacy: 'sender_subject', server_id: b64u(idPub) });
  });
});
