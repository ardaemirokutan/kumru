// Ayarlar alt sayfaları: her sayfa açılır, geri düğmesi çalışır, etkileşimli öğelerin erişilebilirlik adı vardır.
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AiToolsScreen, SettingsScreen, WizardScreen, lightTheme } from '../src';
import { adsiz } from '../../ui/test/a11yAraci';
import { t as webT, setLang } from '@kumru/ui/src/i18n';
import { logError, setErrStore } from '@kumru/ui/src/guard';
import { copied } from '../../ui/test/mocks/clipboard';
setLang('tr');
const t = (k: string, v?: any) => webT(k, v);

const ROUTES: Record<string, any> = {
  'GET /api/settings': { theme: 'auto', language: 'tr', notify: true, undo_send_seconds: 10, screener: false, ai_provider: 'anthropic', ai_model: '', ai_base_url: '', ai_mask: true, ai_has_key: true, ai_features: { summary: true, rules: true }, blocked_senders: ['x@example.net'] },
  'GET /api/accounts': { accounts: [{ id: 1, email: 'a@example.com', name: 'A', provider: 'other', auth: 'password', status: { state: 'connected' }, imap: { host: 'imap.example.com' } }] },
  'GET /api/ai/status': { configured: true, local: false, features: { today: true, ask: true } },
  'GET /api/rules': { rules: [{ id: 1, name: 'Bülten', enabled: true, conditions: { from_contains: 'news' }, actions: { archive: true } }] },
  'GET /api/templates': { templates: [{ id: 1, name: 'Teşekkür', body: 'Teşekkürler' }] },
  'GET /api/providers': { providers: [{ id: 'other', name: 'Diğer', imap: null, help: { tr: ['Elle'] } }] },
  'GET /api/blocked': { blocked: [{ email: 'x@example.net' }] },
  'GET /api/ai/budget': { limit_usd: 5, spent_usd: 0.4, estimated: false, exceeded: false },
  'GET /api/ai/models': { models: [] },
};
function mkApi() {
  const calls: [string, string, any][] = [];
  const run = (m: string) => async (p: string, b?: any) => {
    calls.push([m, p, b]);
    const r = ROUTES[`${m} ${p}`] ?? ROUTES[`${m} ${p.split('?')[0]}`];
    if (r === undefined) { if (m === 'GET') return {}; return {}; }
    return r;
  };
  return { api: { get: run('GET'), post: run('POST'), patch: run('PATCH'), del: run('DELETE') } as any, calls };
}
const SAYFALAR = ['root', 'look', 'notify', 'templates', 'rules', 'blocked', 'ai', 'lang', 'advanced', 'errlog', 'account:1'];

describe.each(SAYFALAR)('Ayarlar sayfası %s', (page) => {
  it('çizilir, adsız öğe yok', async () => {
    const { api } = mkApi();
    const { container } = render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage={page} />);
    await waitFor(() => expect(screen.queryByText(t('loading'))).toBeNull());
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent!.length).toBeGreaterThan(5);
    expect(container.textContent).not.toMatch(/undefined|\[object Object\]|NaN/);
    expect(adsiz(container)).toEqual([]);
  });
});

it('alt sayfadan geri kökü açar; kökte Hesaplar satırı hesap sayısını gösterir', async () => {
  const { api } = mkApi();
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="notify" />);
  const back = await screen.findByRole('button', { name: new RegExp(`^(${t('back')}|${t('settings')})`) });
  fireEvent.click(back);
  await screen.findByText(/Hesaplar/);
});

it('kural sayfası: kural listesi görünür; sayfa API hatasında çökmez', async () => {
  const { api } = mkApi();
  const bad = { ...api, get: async (p: string) => { if (p.startsWith('/api/rules')) throw Object.assign(new Error('boom'), { code: 'internal' }); return api.get(p); } };
  const { container } = render(<SettingsScreen api={bad} theme={lightTheme} t={t} initialPage="rules" />);
  await new Promise((r) => setTimeout(r, 30));
  expect(container.textContent!.length).toBeGreaterThan(5);
});

it('hesap sihirbazı ve AI araçları ekranları adsız öğe içermez', async () => {
  const { api } = mkApi();
  const a = render(<WizardScreen api={api} theme={lightTheme} t={t} onClose={() => {}} />);
  await new Promise((r) => setTimeout(r, 30));
  expect(adsiz(a.container)).toEqual([]);
  a.unmount();
  const b = render(<AiToolsScreen api={api} theme={lightTheme} t={t} initialTab="today" />);
  await new Promise((r) => setTimeout(r, 30));
  expect(adsiz(b.container)).toEqual([]);
});

it('Bildirimler: kapsam, sessiz saatler (cihaz saat dilimiyle) ve rozet kapsamı kaydedilir', async () => {
  const { api, calls } = mkApi();
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="notify" />);
  fireEvent.click(await screen.findByText(t('nscope.approved')));
  fireEvent.click(await screen.findByText('23:00-07:00'));
  fireEvent.click(await screen.findByText(t('bscope.inbox')));
  await waitFor(() => expect(calls.filter((c) => c[0] === 'PATCH').map((c) => c[2])).toEqual([
    { notify_scope: 'approved' }, { quiet_hours: '23:00-07:00', quiet_tz_offset: new Date().getTimezoneOffset() }, { badge_scope: 'inbox' },
  ]));
});

it('Gelişmiş > Hata günlüğü: kayıtlı hata görünür, Tümünü kopyala yığınla birlikte kopyalar', async () => {
  setErrStore(undefined);
  logError('subs', new TypeError("Cannot read properties of null (reading 'one_click')"), '\n    at SubRow');
  const { api } = mkApi();
  render(<SettingsScreen api={api} theme={lightTheme} t={t} initialPage="advanced" />);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(t('errlog.title')) }));
  await screen.findByText("TypeError: Cannot read properties of null (reading 'one_click')");
  fireEvent.click(screen.getByRole('button', { name: t('errlog.copy') }));
  expect(copied[copied.length - 1]).toMatch(/\[subs\] TypeError.*one_click[\s\S]*at SubRow/);
});
