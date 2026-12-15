// Eşitlik 3: Gizli (Bcc), "Daha eskileri getir", özel tarih/saat seçici, Paylaş metni, abonelikte "Bülten'e koy".
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Compose } from '../src/screens/Compose';
import { MailList } from '../src/screens/MailList';
import { ToolList } from '../src/screens/Tools';
import { WhenPicker, whenAt, whenDays } from '../src/screens/Mobile';
import { shareText } from '../src/format';
import { ApiError } from '../src/api';
import { setLang, t } from '../src/i18n';

beforeAll(() => { setLang('tr'); });
afterEach(() => { jest.useRealTimers(); });

test('Gizli alanı: "Bilgi / Gizli" ile açılır, taslağa bcc olarak yazılır', async () => {
  const saveDraft = jest.fn(async () => ({ id: 1 }));
  render(<Compose client={{ request: async () => ({ templates: [] }), saveDraft } as any} req={{ mode: 'new' }} accounts={[{ id: 1, email: 'd@example.com' }]} onClose={jest.fn()} onSent={jest.fn()} notify={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: t('compose.ccbcc') }));
  fireEvent.change(screen.getByLabelText(t('compose.bcc')), { target: { value: 'gizli@example.net' } });
  await waitFor(() => expect(saveDraft).toHaveBeenCalled(), { timeout: 4000 });
  expect((saveDraft.mock.calls[0] as any)[0].bcc).toEqual(['gizli@example.net']);
});

describe('Daha eskileri getir', () => {
  const th = { id: 1, account_id: 1, subject: 'Konu 1', snippet: 's', participants: [{ name: 'K', email: 'k@example.net' }], count: 1, unread: false, flagged: false, has_attachments: false, date: 1, sort_date: 1,
    category: 'important', needs_reply: false, snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: null };
  const mk = (request: any) => render(<MailList client={{ threads: async () => ({ threads: [th], next_cursor: null }), request } as any} route={{ box: 'inbox', tab: 'important', q: '' } as any} go={jest.fn()}
    counts={{ inbox: {} }} accounts={[{ id: 1, email: 'd@example.com' }]} folders={[{ id: 7, account_id: 1, path: 'INBOX', name: 'INBOX', role: 'inbox', synced: true, total: 1, unread: 0 }]}
    openId={null} onOpen={jest.fn()} onOpenDraft={jest.fn()} act={jest.fn()} reloadKey={0} touch={false} phone={false} notify={jest.fn()} />);
  it('düğme klasör ucunu çağırır; 0 inerse "daha eski posta yok"', async () => {
    const request = jest.fn(async () => ({ loaded: 0 }));
    mk(request);
    fireEvent.click(await screen.findByRole('button', { name: t('older') }));
    expect(await screen.findByText(t('older.none'))).toBeTruthy();
    expect(request).toHaveBeenCalledWith('POST', '/api/folders/7/older', {});
  });
  it('indirme bitince yüklü sayfalar korunur: liste yüklü sayı + inen kadar limitle yeniden çekilir', async () => {
    const limits: number[] = [];
    const many = Array.from({ length: 60 }, (_, i) => ({ ...th, id: i + 1, subject: `K${i + 1}` }));
    render(<MailList client={{ threads: async (p: any) => { limits.push(p.limit); return { threads: many, next_cursor: null }; }, request: async () => ({ loaded: 30 }) } as any}
      route={{ box: 'inbox', tab: 'important', q: '' } as any} go={jest.fn()} counts={{ inbox: {} }} accounts={[{ id: 1, email: 'd@example.com' }]}
      folders={[{ id: 7, account_id: 1, path: 'INBOX', name: 'INBOX', role: 'inbox', synced: true, total: 1, unread: 0 }]}
      openId={null} onOpen={jest.fn()} onOpenDraft={jest.fn()} act={jest.fn()} reloadKey={0} touch={false} phone={false} notify={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: t('older') }));
    await waitFor(() => expect(limits).toEqual([50, 90]));
  });
  it('indirme sürerken rota değişirse eski rotanın yeniden yüklemesi çalışmaz', async () => {
    let done!: (v: any) => void;
    const calls: any[] = [];
    const client = { threads: async (p: any) => { calls.push(p); return { threads: [th], next_cursor: null }; }, request: () => new Promise((r) => { done = r; }) } as any;
    const props = { client, go: jest.fn(), counts: { inbox: {} }, accounts: [{ id: 1, email: 'd@example.com' }],
      folders: [{ id: 7, account_id: 1, path: 'INBOX', name: 'INBOX', role: 'inbox', synced: true, total: 1, unread: 0 }],
      openId: null, onOpen: jest.fn(), onOpenDraft: jest.fn(), act: jest.fn(), reloadKey: 0, touch: false, phone: false, notify: jest.fn() } as any;
    const { rerender } = render(<MailList {...props} route={{ box: 'inbox', tab: 'important', q: '' }} />);
    fireEvent.click(await screen.findByRole('button', { name: t('older') }));
    rerender(<MailList {...props} route={{ box: 'inbox', tab: 'other', q: '' }} />);
    await waitFor(() => expect(calls.length).toBe(2));
    done({ loaded: 5 });
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(2);
  });
  it('eski motorda (404) düğme gizlenir', async () => {
    mk(jest.fn(async () => { throw new ApiError(404, 'not_found'); }));
    fireEvent.click(await screen.findByRole('button', { name: t('older') }));
    await waitFor(() => expect(screen.queryByRole('button', { name: t('older') })).toBeNull());
    expect(screen.queryByText(t('older.none'))).toBeNull();
  });
});

describe('Özel tarih/saat seçici', () => {
  const now = new Date(2026, 11, 15, 10, 30);
  it('geçmiş saat kapalı; gün + saat seçilince onay o ana gider', () => {
    const onPick = jest.fn();
    render(<WhenPicker label="Ertele" now={now} onPick={onPick} />);
    expect((screen.getByRole('button', { name: '09:00' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Ertele' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '14:00' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ertele' }));
    expect(onPick).toHaveBeenCalledWith(whenAt(whenDays(now)[0], 14));
    expect(new Date(onPick.mock.calls[0][0]).getHours()).toBe(14);
  });
});

test('Paylaş metni gönderen, tarih ve gövdeyi taşır', () => {
  const s = shareText({ from: { name: 'Selin', email: 's@example.com' }, date: 0, text: '  Merhaba  ' });
  expect(s).toContain('Selin <s@example.com>');
  expect(s.endsWith('Merhaba')).toBe(true);
});

test('Abonelikte "Bülten\'e koy" kural kurar; açıksa kuralı siler', async () => {
  const sub = (id: number | null) => ({ email: 'b@example.org', name: 'Bülten', count: 2, latest_date: 1, in_inbox: 0, unread: 0, unsubscribe: null, newsletter_rule_id: id });
  let rule: number | null = null;
  const request = jest.fn(async (m: string, p: string) => { if (p === '/api/subscriptions') return { subscriptions: [sub(rule)] }; if (m === 'POST') { rule = 5; return { id: 5 }; } rule = null; return { ok: true }; });
  render(<ToolList client={{ request } as any} box="subs" phone notify={jest.fn()} onOpen={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: t('subs.news.h') }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('POST', '/api/rules', expect.objectContaining({ rule: { match: { from: 'b@example.org' }, category: 'newsletter' } })));
  await waitFor(() => expect(rule).toBe(5));
  fireEvent.click(await screen.findByRole('button', { name: t('subs.news.h') }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('DELETE', '/api/rules/5'));
});
