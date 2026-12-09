// MailList: yükleme durumları, taslaklar, arama gecikmesi, sayfalama imleci, eski yanıtın yenisini ezmemesi, toplu seçim.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MailList } from '../src/screens/MailList';
import { setLang, t } from '../src/i18n';
import { adsiz } from './a11yAraci';

beforeAll(() => { setLang('tr'); });

const th = (id: number, o: any = {}) => ({
  id, account_id: 1, subject: `Konu ${id}`, snippet: 's', participants: [{ name: `Kişi ${id}`, email: `k${id}@example.net` }], count: 1, unread: true, flagged: false,
  has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: false, snoozed_until: null, woke: false,
  folder_roles: ['inbox'], muted: false, reminded: false, otp: null, ...o,
});
const route = (o: any = {}) => ({ box: 'inbox', tab: 'important', q: '', ...o });
function setup(over: any = {}, propsOver: any = {}) {
  const calls: any[] = [];
  const client: any = {
    threads: async (p: any) => { calls.push(p); const v = over.threads ?? { threads: [th(1), th(2)], next_cursor: null }; return typeof v === 'function' ? v(p) : v; },
    search: async (p: any) => client.threads(p),   // v0.6: arama /api/search'ten (aynı liste + filters/terms)
    drafts: async () => over.drafts ?? { drafts: [] },
  };
  const props = { client, route: route(), go: jest.fn(), counts: { inbox: { important: 2, other: 5 } }, accounts: [{ id: 1, email: 'deniz@example.com' }], openId: null,
    onOpen: jest.fn(), onOpenDraft: jest.fn(), act: jest.fn(), reloadKey: 0, touch: false, phone: false, notify: jest.fn(), ...propsOver };
  return { props, calls, ...render(<MailList {...props} />) };
}

test('liste yüklenir; istek kutu, sekme ve 50 limitiyle gider; sonda "Hepsi bu kadar"', async () => {
  const { calls, container } = setup();
  await screen.findByText('Konu 1');
  expect(calls[0]).toMatchObject({ box: 'inbox', tab: 'important', limit: 50 });
  expect(screen.getByText(t('list.end'))).toBeTruthy();
  expect(adsiz(container)).toEqual([]);
});

test('sayfalama: next_cursor varken "Hepsi bu kadar" yok', async () => {
  setup({ threads: { threads: [th(1)], next_cursor: 'c2' } });
  await screen.findByText('Konu 1');
  expect(screen.queryByText(t('list.end'))).toBeNull();
});

test('kategori sekmeleri sayacı gösterir; dokununca go({tab})', async () => {
  const { props } = setup();
  await screen.findByText('Konu 1');
  const other = screen.getAllByRole('tab').find((x) => x.textContent?.includes(t('cat.other')))!;
  expect(other.textContent).toContain('5');
  fireEvent.click(other);
  expect(props.go).toHaveBeenCalledWith({ tab: 'other' });
});

test('hata: "Liste yüklenemedi"; boş kutu: kutuya özel boş metin; boş arama: sonuç yok', async () => {
  const a = setup({ threads: () => { throw new Error('x'); } });
  await screen.findByText(t('list.error'));
  a.unmount();
  const b = setup({ threads: { threads: [], next_cursor: null } });
  await screen.findByText(t('empty.inbox.done.t'));
  b.unmount();
  setup({ threads: { threads: [], next_cursor: null } }, { route: route({ box: 'all', q: 'yokyok' }) });
  await screen.findByText(t('empty.search.q', { q: 'yokyok' }));
});

test('taslaklar kutusu yerel taslakları listeler; dokununca onOpenDraft', async () => {
  const d = { id: 3, to: ['a@example.net'], subject: 'Taslak konu', text: 'metin', updated_at: Date.now() };
  const { props, calls } = setup({ drafts: { drafts: [d] } }, { route: route({ box: 'drafts' }) });
  fireEvent.click(await screen.findByText('Taslak konu'));
  expect(props.onOpenDraft).toHaveBeenCalledWith(d);
  expect(calls).toHaveLength(0);   // sunucu iş parçacığı ucu çağrılmaz
});

test('arama kutusu: 350 ms bekler, boşlukları kırpar, "her yerde" (box=all) arar; yarım yazılanı gönderMEZ', async () => {
  jest.useFakeTimers();
  try {
    const { props } = setup();
    await act(async () => { await Promise.resolve(); });
    const box = screen.getByLabelText(t('search'));
    fireEvent.change(box, { target: { value: '  Kapadokya ' } });
    await act(async () => { jest.advanceTimersByTime(200); });
    expect(props.go).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(200); });
    expect(props.go).toHaveBeenCalledWith({ box: 'all', q: 'Kapadokya', folderId: undefined });
    fireEvent.change(box, { target: { value: '   ' } });
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(props.go).toHaveBeenLastCalledWith({ box: 'inbox', q: '' });   // boş arama gelen kutusuna döner
  } finally { jest.useRealTimers(); }
});

// SON-2 dersi: eş zamanlı iki yükleme varsa yalnız en son istek uygulanır.
test('yarış: yavaş eski yanıt, yeni rotanın listesini ezmez', async () => {
  let slow: (v: any) => void = () => {};
  const client: any = { threads: (p: any) => (p.box === 'inbox' ? new Promise((r) => { slow = r; }) : Promise.resolve({ threads: [th(7, { subject: 'Yeni liste' })], next_cursor: null })), drafts: async () => ({ drafts: [] }) };
  const base = { client, go: jest.fn(), counts: { inbox: {} }, accounts: [], openId: null, onOpen: jest.fn(), onOpenDraft: jest.fn(), act: jest.fn(), reloadKey: 0, touch: false, phone: false, notify: jest.fn() };
  const { rerender } = render(<MailList {...base} route={route()} />);
  rerender(<MailList {...base} route={route({ box: 'starred' })} />);
  await screen.findByText('Yeni liste');
  await act(async () => { slow({ threads: [th(8, { subject: 'Eski liste' })], next_cursor: null }); });
  expect(screen.queryByText('Eski liste')).toBeNull();
  expect(screen.getByText('Yeni liste')).toBeTruthy();
});

test('telefon "Seç": seçim kipi, toplu arşiv çağrısı seçilen kimliklerle gider', async () => {
  const onThreads = jest.fn();
  const { props } = setup({}, { phone: true, onThreads, tabs: { search: false, onPeek: jest.fn(), onSnooze: jest.fn(), onBoxes: jest.fn() } });
  await screen.findByText('Konu 1');
  await waitFor(() => expect(onThreads).toHaveBeenLastCalledWith([1, 2]));
  fireEvent.click(screen.getByRole('button', { name: t('m.select') }));
  fireEvent.click(screen.getByText('Konu 2'));
  expect(screen.getByText(t('sel.count', { n: 1 }))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('act.archive') }));
  expect(props.act).toHaveBeenCalledWith('archive', [2]);
  expect(screen.queryByText(t('sel.count', { n: 1 }))).toBeNull();   // eylem seçimi temizler
});

test('Çöp kutusunda toplu çöp eylemi yok; gelen kutusu dışında arşiv yok', async () => {
  setup({}, { phone: true, route: route({ box: 'trash' }), tabs: { search: false, onPeek: jest.fn(), onSnooze: jest.fn() } });
  await screen.findByText('Konu 1');
  fireEvent.click(screen.getByRole('button', { name: t('m.select') }));
  fireEvent.click(screen.getByText('Konu 1'));
  expect(screen.queryByRole('button', { name: t('act.trash') })).toBeNull();
  expect(screen.queryByRole('button', { name: t('act.archive') })).toBeNull();
});

test('reloadKey değişince liste yeniden istenir', async () => {
  const { calls, props, rerender } = setup();
  await screen.findByText('Konu 1');
  const n = calls.length;
  rerender(<MailList {...props} reloadKey={1} />);
  await waitFor(() => expect(calls.length).toBe(n + 1));
});
