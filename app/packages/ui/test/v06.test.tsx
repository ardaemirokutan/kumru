// v0.6: arama süzgeç çipleri + vurgu + sıralama, Okul sekmesi, eşitleme satırı, özet dayanakları, otomatik özet, AI ana anahtarı.
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MailList, dropFilter, marked, token } from '../src/screens/MailList';
import { ThreadView } from '../src/screens/Thread';
import { quoteAt } from '../src/screens/Thread';
import { forgetAll } from '../src/screens/Ai';
import { KumruApp } from '../src/App';
import { ago } from '../src/format';
import { setLang, t } from '../src/i18n';

beforeAll(() => { setLang('tr'); });
beforeEach(() => { forgetAll(); });

const th = (id: number, o: any = {}) => ({
  id, account_id: 1, subject: `Konu ${id}`, snippet: 's', participants: [{ name: `Kişi ${id}`, email: `k${id}@example.net` }], count: 1, unread: false, flagged: false,
  has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: false, snoozed_until: null, woke: false,
  folder_roles: ['inbox'], muted: false, reminded: false, otp: null, ...o,
});
const route = (o: any = {}) => ({ box: 'inbox', tab: 'important', q: '', ...o });
function list(propsOver: any = {}, res: any = { threads: [th(1)], next_cursor: null }) {
  const calls: any[] = [];
  const client: any = { threads: async (p: any) => { calls.push(['threads', p]); return res; }, search: async (p: any) => { calls.push(['search', p]); return res; }, drafts: async () => ({ drafts: [] }) };
  const props = { client, route: route(), go: jest.fn(), counts: { inbox: {} }, accounts: [{ id: 1, email: 'deniz@example.com' }], openId: null,
    onOpen: jest.fn(), onOpenDraft: jest.fn(), act: jest.fn(), reloadKey: 0, touch: false, phone: true, notify: jest.fn(), ...propsOver };
  return { props, calls, ...render(<MailList {...props} />) };
}

test('süzgeç yardımcıları: işleç biçimi, tırnaklı/Türkçe harfli süzgeci sorgudan çıkarma, vurgu bölme', () => {
  expect(token('from', 'elif')).toBe('from:elif');
  expect(token('in', 'Okul/Duyurular 2')).toBe('in:"Okul/Duyurular 2"');
  expect(dropFilter('kapora from:Elif after:hafta', { key: 'from', value: 'elif' })).toBe('kapora after:hafta');
  expect(dropFilter('in:"Okul Duyuru" ödev', { key: 'in', value: 'Okul Duyuru' })).toBe('ödev');
  expect(dropFilter('from:İREM x', { key: 'from', value: 'irem' })).toBe('x');
  expect(dropFilter('fromage', { key: 'from', value: 'age' })).toBe('fromage');   // başka sözcüğün içi değil
  const parts = marked('Işık kaporası', ['ışık', 'kapora'], {}) as any[];
  expect(parts.filter((p) => typeof p !== 'string').map((p) => p.props.children)).toEqual(['Işık', 'kapora']);
  expect(marked('düz', [], {})).toBe('düz');
  expect(quoteAt('aa Kaporayı gönder. bb', { quote: 'Kaporayı gönder.', offset: 3 })).toBe(3);
  expect(quoteAt('Kaporayı gönder.', { quote: 'Kaporayı gönder.', offset: 9 })).toBe(0);   // offset kaymışsa metinde aranır
  expect(ago(Date.now() - 125000)).toBe(t('ago.m', { n: 2 }));
});

test('arama: /api/search kullanılır; yanıttaki süzgeçler çip olur, x kaldırır; eşleşen ifade vurgulu; sıralama', async () => {
  const res = { threads: [th(1, { subject: 'Kapora hatırlatma' })], next_cursor: null, filters: [{ key: 'from', value: 'elif' }, { key: 'after', value: 'hafta' }], terms: ['kapora'] };
  const { props, calls } = list({ route: route({ box: 'all', q: 'kapora from:elif after:hafta' }) }, res);
  const chip = await screen.findByRole('button', { name: t('sf.remove', { f: `${t('sf.k.from')}: elif` }) });
  expect(calls[0]).toEqual(['search', expect.objectContaining({ box: 'all', q: 'kapora from:elif after:hafta' })]);
  expect(screen.getByRole('button', { name: t('sf.remove', { f: t('sf.k.after', { v: t('sf.week') }) }) })).toBeTruthy();
  expect(screen.getByText('Kapora')).toBeTruthy();   // konu içinde ayrı (vurgulu) parça
  fireEvent.click(chip);
  await waitFor(() => expect(props.go).toHaveBeenCalledWith({ box: 'all', q: 'kapora after:hafta', folderId: undefined }), { timeout: 2000 });
  fireEvent.click(screen.getByRole('radio', { name: t('sort.relevance') }));
  expect(props.go).toHaveBeenCalledWith({ sort: 'relevance' });
});

test('arama çipleri: Ekli işleç ekler, Tarih > Bu hafta, Kimden yazılan değeri from: yapar; sıralama isteğe gider', async () => {
  const { props, calls } = list({ route: route({ box: 'all', q: 'fatura', sort: 'relevance' }), folders: [{ id: 1, account_id: 1, path: 'INBOX', name: 'INBOX', role: 'inbox', synced: true, total: 1, unread: 0 }] });
  await screen.findByText('Konu 1');
  expect(calls[0][1]).toMatchObject({ q: 'fatura', sort: 'relevance' });
  fireEvent.click(screen.getByRole('button', { name: t('sf.attach') }));
  await waitFor(() => expect(props.go).toHaveBeenLastCalledWith({ box: 'all', q: 'fatura has:attachment', folderId: undefined }), { timeout: 2000 });
  fireEvent.click(screen.getByRole('button', { name: t('sf.date') }));
  fireEvent.click(screen.getByRole('button', { name: t('sf.week') }));
  await waitFor(() => expect(props.go).toHaveBeenLastCalledWith({ box: 'all', q: 'fatura has:attachment after:week', folderId: undefined }), { timeout: 2000 });
  fireEvent.click(screen.getByRole('button', { name: t('sf.from') }));
  fireEvent.change(screen.getByLabelText(t('sf.from.ph')), { target: { value: 'Elif Su' } });
  fireEvent.click(screen.getByRole('button', { name: t('sch.add') }));
  await waitFor(() => expect(props.go).toHaveBeenLastCalledWith({ box: 'all', q: 'fatura has:attachment after:week from:"Elif Su"', folderId: undefined }), { timeout: 2000 });
  fireEvent.click(screen.getByRole('button', { name: t('sf.folder') }));
  fireEvent.click(screen.getByRole('button', { name: t('box.inbox') }));
  await waitFor(() => expect(props.go.mock.lastCall[0].q).toContain('in:inbox'), { timeout: 2000 });
});

test('Okul sekmesi yalnız school verilince görünür', async () => {
  const a = list();
  await screen.findByText('Konu 1');
  expect(screen.queryByRole('tab', { name: t('cat.school') })).toBeNull();
  a.unmount();
  list({ school: true });
  await screen.findByText('Konu 1');
  expect(screen.getByRole('tab', { name: t('cat.school') })).toBeTruthy();
});

const msg = (id: number, text: string) => ({ id, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Okul', email: 'duyuru@okul.example.com' }, to: [], cc: [], reply_to: [], subject: 'S', date: Date.now(), seen: true, flagged: false, answered: false, text, html_view: '<p>html</p>', remote_images: 0, trackers: 0, images_shown: false, attachments: [], otp: null, warning: null, category: 'school' });
test('okul postası: auto_summary ile özet kendiliğinden; dayanağı olmayan madde yok; dayanak dokununca alıntı vurgulanır', async () => {
  const text = 'Sevgili veliler. Gezi ücreti cuma gününe kadar yatırılmalıdır. Teşekkürler.';
  const client: any = {
    thread: async () => ({ thread: th(5, { category: 'school' }), messages: [msg(50, text)], auto_summary: true }),
    act: async () => ({}),
    aiSummary: jest.fn(async () => ({ points: ['Gezi ücreti cumaya kadar yatırılmalı.', 'Uydurma madde.'], asked_of_you: null, truncated: false,
      sources: [{ point: 1, message_id: 50, quote: 'Gezi ücreti cuma gününe kadar yatırılmalıdır.', offset: 17 }] })),
  };
  render(<ThreadView client={client} id={5} phone accounts={[]} act={jest.fn()} onReply={jest.fn()} notify={jest.fn()} reloadKey={0}
    ai={{ on: true, f: { summary: true }, setup: () => {} }} />);
  expect(await screen.findByText('Gezi ücreti cumaya kadar yatırılmalı.')).toBeTruthy();   // kısa posta, ama auto_summary
  expect(client.aiSummary).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Uydurma madde.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: `${t('ai.src')} 1` }));
  expect(await screen.findByLabelText(`${t('quote.t')}: Gezi ücreti cuma gününe kadar yatırılmalıdır.`)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('quote.full') }));
  await waitFor(() => expect(screen.queryByLabelText(`${t('quote.t')}: Gezi ücreti cuma gününe kadar yatırılmalıdır.`)).toBeNull());
});

test('otomatik özet kapalıyken uzun posta özeti kendiliğinden istemez; elle "Özetle" ister', async () => {
  const client: any = {
    thread: async () => ({ thread: th(6, { category: 'school' }), messages: [msg(60, 'Uzun duyuru. '.repeat(200))], auto_summary: false }),
    act: async () => ({}),
    aiSummary: jest.fn(async () => ({ points: ['Elle özet.'], asked_of_you: null, truncated: false, sources: [] })),
  };
  render(<ThreadView client={client} id={6} phone accounts={[]} act={jest.fn()} onReply={jest.fn()} notify={jest.fn()} reloadKey={0}
    ai={{ on: true, f: { summary: true, auto_summary: false }, setup: () => {} }} />);
  const btn = await screen.findByRole('button', { name: t('ai.summarize') });
  expect(client.aiSummary).not.toHaveBeenCalled();
  fireEvent.click(btn);
  await waitFor(() => expect(client.aiSummary).toHaveBeenCalledTimes(1));
});

// Uygulama düzeyi: sahte motor.
function engine(ai: any) {
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => {
    const r = u.endsWith('/api/session') ? { authenticated: true, password_login: false, demo: false, version: '0.6.0' }
      : u.endsWith('/api/settings') ? { language: 'tr', theme: 'light', school_domains: [] }
      : u.endsWith('/api/folders') ? { folders: [], counts: { inbox: {} } }
      : u.endsWith('/api/accounts') ? { accounts: [{ id: 1, email: 'deniz@example.com', status: { state: 'connected', last_sync: 1 } }] }
      : u.endsWith('/api/ai/status') ? ai
      : u.includes('/api/threads?') ? { threads: u.includes('tab=school') ? [th(9, { category: 'school', subject: 'Veli toplantısı' })] : [th(1, { subject: 'Birinci' })], next_cursor: null }
      : {};
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => r };
  });
}
test('AI ana anahtarı kapalıysa "Yapay zekâyı aç" çağrıları dahil AI öğesi yok; Okul postası varsa Okul sekmesi', async () => {
  engine({ configured: false, enabled: false, features: {} });
  const v = render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="macos" />);
  await screen.findByText('Birinci');
  expect(await screen.findByRole('tab', { name: t('cat.school') })).toBeTruthy();
  expect(screen.queryByText(t('ai.setup.t'))).toBeNull();
  v.unmount();
  engine({ configured: false, enabled: true, features: {} });   // yalnız sağlayıcı yok: kurulum çağrısı görünür
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="macos" />);
  await screen.findByText('Birinci');
  expect(await screen.findByText(t('ai.setup.t'))).toBeTruthy();
});
