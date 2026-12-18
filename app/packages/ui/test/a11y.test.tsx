// Erişilebilirlik denetimi (tüm uygulama): her ekranda etkileşimli öğelerin adı var mı (bkz. a11yAraci.ts).
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { KumruApp } from '../src/App';
import { setLang, t } from '../src/i18n';
import { forgetAll } from '../src/screens/Ai';
import { adsiz } from './a11yAraci';

beforeAll(() => { setLang('tr'); });

test('denetim aracı: adsız düğme ve alanı yakalar, adlıları geçirir', () => {
  const { container } = render(<div><div role="button" /><input /><div role="button" aria-label="Tamam" /><button>Yaz</button><input aria-label="Ad" /><div role="tab">Sekme</div></div>);
  const r = adsiz(container);
  expect(r).toHaveLength(2);
  expect(r[0]).toContain('role=button');
  expect(r[1]).toContain('<input');
});

const m = (o: any = {}) => ({ id: 1, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Elif Kaya', email: 'elif@example.net' }, to: [{ name: 'Deniz', email: 'deniz@example.com' }], cc: [], reply_to: [], subject: 'Kahvaltı', date: Date.now(), seen: false, flagged: false, answered: false, text: 'Selam Deniz', html_view: '<p>Merhaba</p>', remote_images: 2, trackers: 1, images_shown: false, attachments: [{ id: 1, filename: 'a.pdf', mime: 'application/pdf', size: 99, inline: false, url: '/x' }], otp: null, warning: { level: 'warning', reasons: ['reply_to_differs'] }, category: 'important', ...o });
const th = (o: any = {}) => ({ id: 9, account_id: 1, subject: 'Kahvaltı', snippet: 's', participants: [{ name: 'Elif Kaya', email: 'elif@example.net' }], count: 2, unread: true, flagged: true, has_attachments: true, date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: true, snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: { code: '123456', message_id: 1, date: Date.now() }, ...o });
function boot() {
  const reply = (u: string): any => {
    if (u.endsWith('/api/session')) return { authenticated: true, password_login: false, demo: true, version: '0.3.0' };
    if (u.endsWith('/api/settings')) return { language: 'tr', theme: 'light', notify: true, undo_send_seconds: 10, ai_features: {}, ai_has_key: false };
    if (u.endsWith('/api/folders')) return { folders: [{ id: 5, account_id: 1, path: 'Is', name: 'İş', role: null, synced: true, total: 1, unread: 1 }], counts: { inbox: { important: 2, other: 1 }, unread: 3, drafts: 1 } };
    if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com', provider: 'other', auth: 'password', status: { state: 'connected' } }] };
    if (u.endsWith('/api/ai/status')) return { configured: true, features: { today: true, draft: true, summary: true, ask: true }, local: false };
    if (u.includes('/api/threads?')) return { threads: [th(), th({ id: 10, subject: 'Bülten', unread: false, flagged: false, otp: null, needs_reply: false, category: 'newsletter' })], next_cursor: null };
    if (u.endsWith('/api/threads/9')) return { thread: th(), messages: [m(), m({ id: 2, seen: true })] };
    return {};
  };
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => reply(u) }));
}
async function phone(run: () => Promise<void>) {
  const w = window.innerWidth;
  (window as any).innerWidth = 390; window.dispatchEvent(new Event('resize'));
  forgetAll(); boot();
  try { await run(); } finally { (window as any).innerWidth = w; }
}
const app = (platform: 'ios' | 'android' = 'ios') => render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform={platform} />);

test('telefon: gelen kutusu listesi ve sekme çubuğundaki her öğenin adı var', () => phone(async () => {
  const { container } = app();
  await screen.findByText('Kahvaltı');
  expect(adsiz(container)).toEqual([]);
}));

test('telefon: konuşma ekranı (uyarı, ek, uzak görsel, hızlı yanıt) adsız öğe içermez', () => phone(async () => {
  const { container } = app();
  fireEvent.click(await screen.findByText('Kahvaltı'));
  await screen.findAllByText('a.pdf');
  expect(adsiz(container)).toEqual([]);
}));

test('telefon: Ayarlar sekmesi adsız öğe içermez', () => phone(async () => {
  const { container } = app();
  await screen.findByText('Kahvaltı');
  fireEvent.click(screen.getByRole('tab', { name: t('settings') }));
  await screen.findByText(/Hesaplar/);
  expect(adsiz(container)).toEqual([]);
}));

test('telefon: Yeni posta yazma ekranı adsız öğe içermez', () => phone(async () => {
  const { container } = app();
  await screen.findByText('Kahvaltı');
  fireEvent.click(screen.getAllByRole('button', { name: t('compose') })[0]);
  await screen.findByLabelText(t('compose.body'));
  expect(adsiz(container)).toEqual([]);
}));

test('geniş ekran: üç bölmeli düzen adsız öğe içermez', async () => {
  boot();
  const w = window.innerWidth; (window as any).innerWidth = 1400; window.dispatchEvent(new Event('resize'));
  try {
    const { container } = app();
    await screen.findByText('Kahvaltı');
    expect(adsiz(container)).toEqual([]);
  } finally { (window as any).innerWidth = w; }
});
