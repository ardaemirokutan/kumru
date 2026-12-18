// v0.6 motor özellikleri: AI ana anahtarı, depolama, okul alan adları, hesap eşitleme durumu.
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsScreen, WizardScreen, lightTheme } from '../src';
import { t as webT, setLang } from '@kumru/ui/src/i18n';
setLang('tr');
const t = (k: string, v?: any) => webT(k, v);

function mkApi(routes: Record<string, any>) {
  const calls: [string, string, any][] = [];
  const run = (m: string) => async (p: string, b?: any) => {
    calls.push([m, p, b]);
    const r = routes[`${m} ${p}`] ?? routes[`${m} ${p.split('?')[0]}`];
    if (r === undefined) throw Object.assign(new Error('yol yok: ' + m + ' ' + p), { code: 'not_found', status: 404 });
    return typeof r === 'function' ? r(b) : r;
  };
  return { api: { get: run('GET'), post: run('POST'), patch: run('PATCH'), del: run('DELETE') }, calls };
}
const settings = (o: any = {}) => ({ ai_provider: 'anthropic', ai_enabled: true, ai_features: { summary: true, auto_summary: true, today: true }, school_domains: [], attachment_keep_days: 0, ...o });
const base = (o: any = {}, acc: any[] = [{ id: 1, email: 'deniz@example.com', provider: 'other', status: { state: 'connected', last_sync: Date.now() - 120000 } }]) => ({
  'GET /api/settings': settings(o), 'GET /api/accounts': { accounts: acc }, 'GET /api/ai/status': { configured: o.ai_enabled !== false, enabled: o.ai_enabled !== false, features: {} },
  'GET /api/ai/budget': null, 'PATCH /api/settings': (b: any) => settings({ ...o, ...b }),
});

test('AI ana anahtarı en üstte; kapalıyken sağlayıcı ve özellikler gizli, açınca ai_enabled gider', async () => {
  const { api, calls } = mkApi(base({ ai_enabled: false }));
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="ai" />);
  const sw = await screen.findByLabelText(t('ai.master')) as HTMLInputElement;
  expect(sw.checked).toBe(false);
  expect(screen.queryByText(t('ai.provider'))).toBeNull();
  fireEvent.click(sw);
  await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ ai_enabled: true }));
});

test('AI açık ve ayarlıyken özellik anahtarları: Bugün, Özet, Otomatik özet, ... (her biri ayrı)', async () => {
  const { api, calls } = mkApi(base());
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="ai" />);
  for (const k of ['today', 'summary', 'auto_summary', 'draft', 'classify', 'translate', 'ask']) expect(await screen.findByLabelText(t(`ai.f.${k}`))).toBeTruthy();
  fireEvent.click(screen.getByLabelText(t('ai.f.auto_summary')));
  await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ ai_features: { auto_summary: false } }));
});

test('depolama: kalemler, onaylı önbellek temizliği (postalar silinmez), ek saklama süresi', async () => {
  const { api, calls } = mkApi({ ...base(), 'GET /api/storage': { database: 50 * 1048576, attachments: 40 * 1048576, attachments_removable: 30 * 1048576, cache: 204800 },
    'POST /api/storage/clear': { ok: true, cache_bytes: 204800, attachment_bytes: 30 * 1048576 } });
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="storage" />);
  expect(await screen.findByText('10.0 MB')).toBeTruthy();   // postalar = veritabanı - ekler
  expect(screen.getByText('40.0 MB')).toBeTruthy();
  expect(screen.getByText(t('st.clear.h'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('st.clear') }));
  expect(await screen.findByText(t('st.clear.q'))).toBeTruthy();
  expect(calls.some((c) => c[1] === '/api/storage/clear')).toBe(false);   // onaysız silinmez
  fireEvent.click(screen.getAllByRole('button', { name: t('st.clear') }).pop()!);
  await waitFor(() => expect(calls.find((c) => c[1] === '/api/storage/clear')?.[2]).toEqual({ cache: true, attachments_older_than_days: 0 }));
  expect(await screen.findByText(t('st.cleared', { n: '30.2 MB' }))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('st.days', { n: 30 }) }));
  await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ attachment_keep_days: 30 }));
});

test('okul: motorun önerisi soru olarak gelir, Evet alanı ekler; elle alan adı eklenir/kaldırılır', async () => {
  const acc = [{ id: 1, email: 'veli@okul.example.com', provider: 'other', school_suggestion: 'okul.example.com', status: { state: 'connected' } }];
  const { api, calls } = mkApi(base({ school_domains: ['eski.example.org'] }, acc));
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="school" />);
  expect(await screen.findByText(t('sch.q', { d: 'okul.example.com' }))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('sch.yes') }));
  await waitFor(() => expect(calls.find((c) => c[0] === 'PATCH')?.[2]).toEqual({ school_domains: ['eski.example.org', 'okul.example.com'] }));
  fireEvent.change(screen.getByLabelText(t('sch.field')), { target: { value: 'Ogretmen@Lise.Example.NET ' } });
  fireEvent.click(screen.getByRole('button', { name: t('sch.add') }));
  await waitFor(() => expect(calls.filter((c) => c[0] === 'PATCH').pop()?.[2].school_domains).toContain('lise.example.net'));
  fireEvent.click(screen.getAllByRole('button', { name: t('sch.remove') })[0]);
  await waitFor(() => expect(calls.filter((c) => c[0] === 'PATCH').pop()?.[2].school_domains).not.toContain('eski.example.org'));
});

test('okul: önce elle alan eklenip sonra öneri kabul edilince elle eklenen alan korunur', async () => {
  const acc = [{ id: 1, email: 'veli@okul.example.com', provider: 'other', school_suggestion: 'okul.example.com', status: { state: 'connected' } }];
  let cur = settings({ school_domains: ['eski.example.org'] });
  const { api, calls } = mkApi({ ...base({}, acc), 'GET /api/settings': () => cur, 'PATCH /api/settings': (b: any) => (cur = { ...cur, ...b }) });
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="school" />);
  expect(await screen.findByText(t('sch.q', { d: 'okul.example.com' }))).toBeTruthy();
  fireEvent.change(screen.getByLabelText(t('sch.field')), { target: { value: 'lise.example.net' } });
  fireEvent.click(screen.getByRole('button', { name: t('sch.add') }));
  await waitFor(() => expect(calls.filter((c) => c[0] === 'PATCH').pop()?.[2].school_domains).toContain('lise.example.net'));
  fireEvent.click(screen.getByRole('button', { name: t('sch.yes') }));
  await waitFor(() => expect(calls.filter((c) => c[0] === 'PATCH').pop()?.[2].school_domains).toContain('okul.example.com'));
  expect(cur.school_domains).toEqual(['eski.example.org', 'lise.example.net', 'okul.example.com']);
});

test('hesap ekleme bitince okul önerisi sorulur; "Hayır" soruyu kapatır', async () => {
  const acc = [{ id: 2, email: 'a@okul.example.com', school_suggestion: 'okul.example.com' }];
  const { api, calls } = mkApi({ ...base({ screener_asked: true }, acc), 'GET /api/providers': { providers: [{ id: 'fastmail', name: 'Posta', imap: { host: 'imap.example.com' }, smtp: {}, help: { tr: ['Adım'] } }] },
    'GET /api/session': {}, 'GET /api/oauth/status': {}, 'POST /api/accounts': { account: { id: 2 } } });
  render(<WizardScreen api={api} theme={lightTheme} t={t} />);
  fireEvent.click(await screen.findByText('Posta'));
  fireEvent.change(screen.getByLabelText(t('wiz.email')), { target: { value: 'a@okul.example.com' } });
  fireEvent.change(screen.getByLabelText(t('wiz.password')), { target: { value: 'x' } });
  fireEvent.click(screen.getByRole('button', { name: t('wiz.connect') }));
  expect(await screen.findByText(t('sch.q', { d: 'okul.example.com' }))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('sch.no') }));
  await waitFor(() => expect(screen.queryByText(t('sch.q', { d: 'okul.example.com' }))).toBeNull());
  expect(calls.some((c) => c[0] === 'PATCH' && c[2]?.school_domains)).toBe(false);
});

test('hesaplar: güncelse "Son eşitleme: 2 dk önce", hatadaysa Yeniden dene elle eşitler', async () => {
  const acc = [{ id: 1, email: 'deniz@example.com', provider: 'other', status: { state: 'connected', last_sync: Date.now() - 120000 } },
    { id: 2, email: 'is@example.org', provider: 'other', status: { state: 'offline', error: { code: 'timeout', message: 'x' }, last_sync: 1 } }];
  const { api, calls } = mkApi({ ...base({}, acc), 'POST /api/accounts/2/sync': { ok: true } });
  render(<SettingsScreen api={api} theme={lightTheme} t={t} />);
  expect(await screen.findByText(new RegExp(t('sync.line', { when: t('ago.m', { n: 2 }) })))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('retry') }));
  await waitFor(() => expect(calls.some((c) => c[0] === 'POST' && c[1] === '/api/accounts/2/sync')).toBe(true));
});
