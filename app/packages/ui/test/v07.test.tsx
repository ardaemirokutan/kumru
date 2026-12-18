// Motor v0.7 arayüzü: alıcı önerisi, kişi kartı, VIP, takvim daveti yanıtı + geri al, listenin tamamında eylem, açık tema varsayılanı.
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Compose, lastToken, pickToken } from '../src/screens/Compose';
import { ContactCard, InviteCard, calTime, toggleVip } from '../src/screens/People';
import { MailList } from '../src/screens/MailList';
import { effectiveTheme } from '../src/App';
import { ApiError } from '../src/api';
import { setLang, t } from '../src/i18n';

beforeAll(() => { setLang('tr'); });
const notFound = () => Promise.reject(new ApiError(404, 'not_found', 'yok'));

test('yazma: Kime kutusuna yazınca kişi önerisi çıkar; seçilen adres son parçanın yerine yazılır', async () => {
  const contacts = jest.fn(async () => ({ contacts: [{ name: 'Elif Kaya', email: 'elif@example.net' }] }));
  const client: any = { contacts, saveDraft: async () => ({ id: 1 }), deleteDraft: async () => ({}), send: async () => ({ id: 1 }), prefill: async () => ({}) };
  render(<Compose client={client} req={{ mode: 'new' }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={() => {}} onSent={() => {}} notify={() => {}} />);
  const to = screen.getByLabelText(t('compose.to'));
  fireEvent.focus(to);
  fireEvent.change(to, { target: { value: 'can@example.org, el' } });
  fireEvent.click(await screen.findByRole('button', { name: `${t('compose.suggest.pick')}: Elif Kaya <elif@example.net>` }));
  expect(contacts).toHaveBeenCalledWith('el', 5);
  // type=email kutusu sondaki boşluğu tarayıcıda atar; değer yine "..., " ile biter (yerelde boşluk kalır).
  expect((screen.getByLabelText(t('compose.to')) as HTMLInputElement).value.trimEnd()).toBe('can@example.org, Elif Kaya <elif@example.net>,');
  expect(lastToken('a@x.org, b')).toBe('b');
  expect(pickToken('x', { name: '', email: 'x@y.org' })).toBe('x@y.org, ');
});

test('kişi kartı: sayılar, VIP listeye eklenir, postalarını göster aramaya gider; eski motorda (404) yalnız ad', async () => {
  const contact = { email: 'elif@example.net', name: 'Elif Kaya', vip: false, sender_status: null, images: false, received: 12, sent: 4, first_date: 1, last_received: Date.now(), last_sent: null };
  const setVipSenders = jest.fn(async (l: string[]) => ({ vip_senders: l }));
  const client: any = { contact: async () => ({ contact }), settings: async () => ({ vip_senders: ['a@example.org'] }), setVipSenders, request: jest.fn(async () => ({})) };
  const onSearch = jest.fn(), notify = jest.fn();
  const { unmount } = render(<ContactCard client={client} who={{ name: 'Elif', email: 'elif@example.net' }} notify={notify} onSearch={onSearch} />);
  expect(await screen.findByLabelText(`12 ${t('contact.received')}`)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('vip.on') }));
  await waitFor(() => expect(setVipSenders).toHaveBeenCalledWith(['a@example.org', 'elif@example.net']));
  expect(await screen.findByRole('button', { name: t('vip.off') })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('contact.mails') }));
  expect(onSearch).toHaveBeenCalledWith('from:elif@example.net');
  unmount();
  render(<ContactCard client={{ contact: notFound } as any} who={{ name: 'Elif', email: 'elif@example.net' }} notify={notify} />);
  expect(await screen.findByText(t('contact.none'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('vip.on') })).toBeNull();
});

test('VIP çıkarma: büyük/küçük harf farkı olsa da listeden düşer', async () => {
  const setVipSenders = jest.fn(async (l: string[]) => ({ vip_senders: l }));
  await toggleVip({ settings: async () => ({ vip_senders: ['elif@example.net', 'b@example.org'] }), setVipSenders } as any, 'Elif@Example.net', false);
  expect(setVipSenders).toHaveBeenCalledWith(['b@example.org']);
});

test('davet kartı: yanıt kuyruğa girer, Geri al gönderimi iptal eder; uid yoksa (eski motor) düğme yok', async () => {
  const cal: any = { summary: 'Ürün yol haritası', location: 'Toplantı odası 2', start: { date: '2026-12-20', time: '14:00', all_day: false }, end: { date: '2026-12-20', time: '15:00', all_day: false },
    organizer: { name: 'Selin', email: 'selin@example.com' }, attendees: 3, attendee_list: [{ name: 'Selin', email: 'selin@example.com', status: 'accepted' }, { name: '', email: 'can@example.org', status: 'needs-action' }],
    uid: 'u1', sequence: 0, method: 'REQUEST', cancelled: false };
  const respondInvite = jest.fn(async () => ({ ok: true, response: 'accepted', outbox_id: 9, to: 'selin@example.com', subject: 'Kabul', send_at: 1 }));
  const cancelSend = jest.fn(async () => ({ ok: true }));
  const notify = jest.fn();
  const { unmount } = render(<InviteCard client={{ respondInvite, cancelSend } as any} messageId={25} cal={cal} notify={notify} />);
  expect(screen.getByText('Ürün yol haritası')).toBeTruthy();
  expect(screen.getByText('Toplantı odası 2')).toBeTruthy();
  expect(screen.getByLabelText(t('inv.people', { n: 3 }))).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: t('inv.accepted') }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith(t('inv.sent.accepted'), expect.objectContaining({ label: t('undo') })));
  expect(respondInvite).toHaveBeenCalledWith(25, 'accepted');
  notify.mock.lastCall[1].run();
  await waitFor(() => expect(cancelSend).toHaveBeenCalledWith(9));
  unmount();
  render(<InviteCard client={{} as any} messageId={25} cal={{ ...cal, uid: undefined }} notify={notify} />);
  expect(screen.queryByRole('radio', { name: t('inv.accepted') })).toBeNull();
  expect(calTime({ date: '2026-12-20', all_day: true })).not.toContain(':');
});

test('Tümünü seç: sorguyla eylem next_cursor bitene kadar sürer; tek Geri al hepsini geri alır', async () => {
  const th = { id: 1, account_id: 1, subject: 'Bülten', snippet: '', participants: [{ name: 'A', email: 'a@example.org' }], count: 1, unread: false, flagged: false, has_attachments: false,
    date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: false, snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: null, vip: true };
  const actQuery = jest.fn()
    .mockResolvedValueOnce({ ok: true, affected: 1000, undo_token: 'u1', more: true, next_cursor: 'n1' })
    .mockResolvedValueOnce({ ok: true, affected: 5, undo_token: 'u2', more: false, next_cursor: null });
  const undo = jest.fn(async () => ({}));
  const client: any = { threads: async () => ({ threads: [th], next_cursor: 'c1' }), actQuery, undo, request: async () => ({}) };
  const notify = jest.fn();
  render(<MailList client={client} route={{ box: 'inbox', tab: 'important', q: '' }} go={jest.fn()} counts={{ inbox: {} }} accounts={[{ id: 1, email: 'deniz@example.com' }]}
    openId={null} onOpen={jest.fn()} onOpenDraft={jest.fn()} act={jest.fn()} reloadKey={0} touch={false} phone notify={notify} onChanged={jest.fn()}
    tabs={{ search: false, onPeek: jest.fn(), onSnooze: jest.fn() }} />);
  expect(await screen.findByLabelText(t('vip'))).toBeTruthy();   // VIP rozeti satırda
  fireEvent.click(screen.getByRole('button', { name: t('m.select') }));
  fireEvent.click(screen.getByRole('button', { name: t('sel.everything', { n: '1+' }) }));
  expect(screen.getByText(t('sel.everything.on'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('act.archive') }));
  await waitFor(() => expect(actQuery).toHaveBeenCalledTimes(2));
  expect(actQuery.mock.calls[0]).toEqual(['archive', expect.objectContaining({ box: 'inbox', tab: 'important' }), { cursor: null }]);
  expect(actQuery.mock.calls[1][2]).toEqual({ cursor: 'n1' });
  await waitFor(() => expect(notify).toHaveBeenCalledWith(t('done.n', { n: 1005, what: t('done.archive') }), expect.objectContaining({ label: t('undo') })));
  notify.mock.lastCall[1].run();
  await waitFor(() => expect(undo).toHaveBeenCalledTimes(2));
});

test('tema: cihazda seçim yoksa motorun "auto"su açık sayılır; seçim yapılınca motor değeri izlenir', () => {
  expect(effectiveTheme('auto', false)).toBe('light');
  expect(effectiveTheme('dark', false)).toBe('dark');
  expect(effectiveTheme('auto', true)).toBe('auto');
});

// Codex bulguları (P1/P2): kısmi hata, yeniden giriş, düzenleyensiz davet.
const listTh = { id: 1, account_id: 1, subject: 'Bülten', snippet: '', participants: [{ name: 'A', email: 'a@example.org' }], count: 1, unread: false, flagged: false, has_attachments: false,
  date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: false, snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: null };
function selectAllList(client: any, notify: jest.Mock) {
  render(<MailList client={client} route={{ box: 'inbox', tab: 'important', q: '' }} go={jest.fn()} counts={{ inbox: {} }} accounts={[{ id: 1, email: 'deniz@example.com' }]}
    openId={null} onOpen={jest.fn()} onOpenDraft={jest.fn()} act={jest.fn()} reloadKey={0} touch={false} phone notify={notify} onChanged={jest.fn()}
    tabs={{ search: false, onPeek: jest.fn(), onSnooze: jest.fn() }} />);
}
test('Tümünü seç: ikinci parti düşerse yapılan sayı söylenir ve Geri al tamamlanan partiyi geri alır', async () => {
  const actQuery = jest.fn()
    .mockResolvedValueOnce({ ok: true, affected: 1000, undo_token: 'u1', more: true, next_cursor: 'n1' })
    .mockRejectedValueOnce(new ApiError(500, 'internal', 'bozuk'));
  const undo = jest.fn(async () => ({}));
  const notify = jest.fn();
  selectAllList({ threads: async () => ({ threads: [listTh], next_cursor: 'c1' }), actQuery, undo, request: async () => ({}) }, notify);
  fireEvent.click(await screen.findByRole('button', { name: t('m.select') }));
  fireEvent.click(screen.getByRole('button', { name: t('sel.everything', { n: '1+' }) }));
  fireEvent.click(screen.getByRole('button', { name: t('act.trash') }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('1000'), expect.objectContaining({ label: t('undo') })));
  notify.mock.lastCall[1].run();
  await waitFor(() => expect(undo).toHaveBeenCalledWith('u1'));
});
test('Tümünü seç: eylem sürerken ikinci dokunuş yeni eylem başlatmaz', async () => {
  let finish: (v: any) => void = () => {};
  const actQuery = jest.fn(() => new Promise((r) => { finish = r; }));
  const notify = jest.fn();
  selectAllList({ threads: async () => ({ threads: [listTh], next_cursor: 'c1' }), actQuery, undo: jest.fn(), request: async () => ({}) }, notify);
  fireEvent.click(await screen.findByRole('button', { name: t('m.select') }));
  fireEvent.click(screen.getByRole('button', { name: t('sel.everything', { n: '1+' }) }));
  fireEvent.click(screen.getByRole('button', { name: t('act.archive') }));
  fireEvent.click(screen.getByRole('button', { name: t('act.trash') }));
  await waitFor(() => expect(actQuery).toHaveBeenCalledTimes(1));
  finish({ ok: true, affected: 1, undo_token: 'u', more: false, next_cursor: null });
  await waitFor(() => expect(notify).toHaveBeenCalled());
  expect(actQuery).toHaveBeenCalledTimes(1);
});
test('davet: düzenleyen adresi yoksa yanıt düğmeleri gösterilmez', () => {
  const cal: any = { summary: 'Toplantı', location: null, start: { date: '2026-12-20', time: '14:00', all_day: false }, end: null,
    organizer: null, attendees: 0, uid: 'u1', sequence: 0, method: 'REQUEST', cancelled: false };
  render(<InviteCard client={{} as any} messageId={1} cal={cal} notify={jest.fn()} />);
  expect(screen.getByText('Toplantı')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: t('inv.accepted') })).toBeNull();
});
