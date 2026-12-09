import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AiToolsScreen, SettingsScreen, WizardScreen, lightTheme, darkTheme, makeTheme } from '../src';
import { OAuthFlow } from '../src/OAuthFlow';
import { Provider } from '../src/kit';

import { t as webT, setLang } from '../../../../web/js/i18n.js';
setLang('tr');
const t = (k: string, v?: any) => webT(k, v);   // gerçek web sözlüğü (TR)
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
  it('açık ve koyu tema web tokenlarıyla aynı', () => {
    expect(lightTheme.colors.accent).toBe('#0060df');
    expect(darkTheme.colors.bg).toBe('#000000');
    expect(makeTheme('dark', 'canli').colors.accent).toBe('#ff5c9d');
    expect(makeTheme('light', 'keskin').radius.btn).toBe(6);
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
