// Web ile eşitliğin kalanları: güvenli çıkış bağlantısı, konuşmada abonelikten çık / hatırlatma "Tamam" / engeli kaldır,
// kayıtlı aramalar, yarıda kalan gönderimde onay, Taslaklar'da "Kutular", sessize al / engelle / sekme değiştir (telefon menüleri).
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Linking } from 'react-native';
import { OutboxRow, ToolList, hostOf, safeHttps, unsubQuestion } from '../src/screens/Tools';
import { ThreadView } from '../src/screens/Thread';
import { MailList } from '../src/screens/MailList';
import { Sidebar } from '../src/screens/Sidebar';
import { KumruApp } from '../src/App';
import { setLang, t } from '../src/i18n';
import type { Message, Thread } from '../src/api';

beforeAll(() => { setLang('tr'); });

function engine(routes: Record<string, any>, extra: any = {}) {
  const calls: [string, string, any][] = [];
  const request = async (m: string, p: string, b?: any) => {
    calls.push([m, p, b]);
    const k = Object.keys(routes).find((x) => `${m} ${p}`.startsWith(x));
    if (!k) throw new Error(`beklenmeyen istek ${m} ${p}`);
    const v = routes[k]; return typeof v === 'function' ? v(b) : v;
  };
  return { client: { request, undo: jest.fn(async () => ({})), cancelSend: jest.fn(async () => ({ ok: true, draft_id: 7 })), threads: async () => ({ threads: [], next_cursor: null }), ...extra } as any, calls };
}
const th = (o: Partial<Thread> = {}): Thread => ({
  id: 9, account_id: 1, subject: 'Haftalık bülten', snippet: 'Bu hafta', participants: [{ name: 'Teknoloji Bülteni', email: 'bulten@teknoloji.example.org' }],
  count: 1, unread: false, flagged: false, has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'newsletter', needs_reply: false,
  snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: null, ...o,
});
const msg = (o: Partial<Message> = {}): Message => ({
  id: 44, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Teknoloji Bülteni', email: 'bulten@teknoloji.example.org' }, to: [{ name: 'Deniz', email: 'deniz@example.com' }],
  cc: [], reply_to: [], subject: 'Haftalık bülten', date: Date.now(), seen: true, flagged: false, answered: false, text: 'Bu haftanın haberleri', html_view: null,
  remote_images: 0, trackers: 0, images_shown: false, attachments: [], otp: null, warning: null, category: 'newsletter', ...o,
});

describe('güvenli çıkış bağlantısı', () => {
  it('kullanıcı adı, ters eğik çizgi, http ve garip ana bilgisayar reddedilir; gösterilen = açılan', () => {
    expect(safeHttps('https://liste.example.org/cik?u=1')).toEqual({ url: 'https://liste.example.org/cik?u=1', host: 'liste.example.org' });
    expect(safeHttps('https://Liste.Example.org:8443')?.host).toBe('liste.example.org');
    for (const bad of ['https://iyi.com@kotu.example/x', 'https://iyi.com:parola@kotu.example/', 'https://iyi.com\\@kotu.example/', 'https://kotu.example\\iyi.com/',
      'http://liste.example.org/', 'https://liste.example.org /x', 'https://%6botu.example/', 'https://xn--, .example/', 'javascript:alert(1)', 'https://.example/', '', null])
      expect([bad, safeHttps(bad)]).toEqual([bad, null]);
    expect(hostOf('https://iyi.com@kotu.example/x')).toBe('');   // aldatan adreste ana bilgisayar gösterilmez
    // Yalnız bağlantı veren ve bağlantısı güvensiz olan listede "Çık" sorusu (ve düğmesi) yok.
    expect(unsubQuestion({ message_id: 1, one_click: false, mailto: null, url: 'https://iyi.com@kotu.example/x' }, 'X')).toBeNull();
    expect(unsubQuestion({ message_id: 1, one_click: false, mailto: null, url: 'https://liste.example.org/c' }, 'X')).toBe(t('unsub.link', { who: 'X', host: 'liste.example.org' }));
  });
  it('Abonelikler: aldatan bağlantıda Çık düğmesi görünmez', async () => {
    const { client } = engine({ 'GET /api/subscriptions': { subscriptions: [{ email: 'a@kotu.example', name: 'Kötü', count: 1, latest_date: Date.now(), in_inbox: 0, unread: 0,
      unsubscribe: { message_id: 3, one_click: false, url: 'https://banka.example@kotu.example/', mailto: null }, newsletter_rule_id: null }] } });
    render(<ToolList client={client} box="subs" phone notify={jest.fn()} onOpen={jest.fn()} />);
    await screen.findByText('Kötü');
    expect(screen.queryByRole('button', { name: t('subs.leave.h', { who: 'Kötü' }) })).toBeNull();
  });
});

describe('konuşma içi', () => {
  it('Abonelikten çık onay ister; hatırlatma "Tamam" kapatır; engelli gönderende engel kaldırılır', async () => {
    const open = jest.spyOn(Linking, 'openURL');
    const { client, calls } = engine({
      'POST /api/unsubscribe': { ok: true, method: 'one_click', status: 200 },
      'POST /api/threads/remind/dismiss': { ok: true },
      'POST /api/senders/block': { ok: true },
      'POST /api/actions': { ok: true },
    }, { thread: async () => ({ thread: th({ reminded: true }), messages: [msg({ list_unsubscribe: { one_click: true, url: 'https://liste.example.org/c', mailto: null }, sender_status: 'blocked' })] }) });
    const notify = jest.fn();
    render(<ThreadView client={client} id={9} phone accounts={[{ id: 1, email: 'deniz@example.com' }]} act={jest.fn()} onReply={jest.fn()} notify={notify} reloadKey={0} />);
    await screen.findByText(t('remind.due'));
    fireEvent.click(screen.getByRole('button', { name: t('unsub.title') }));
    expect(calls.some((c) => c[1] === '/api/unsubscribe')).toBe(false);   // önce soru
    expect(screen.getByText(t('unsub.oneclick', { who: 'Teknoloji Bülteni' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('unsub.ok') }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('unsub.done', { who: 'Teknoloji Bülteni' })));
    expect(calls.find((c) => c[1] === '/api/unsubscribe')![2]).toEqual({ message_id: 44, method: 'one_click' });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: `${t('ok')}: ${t('remind.due')}` }));
    await waitFor(() => expect(calls.find((c) => c[1] === '/api/threads/remind/dismiss')![2]).toEqual({ thread_ids: [9] }));
    expect(screen.getByText(t('block.note'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('block.undo') }));
    await waitFor(() => expect(calls.find((c) => c[1] === '/api/senders/block')![2]).toEqual({ email: 'bulten@teknoloji.example.org', blocked: false }));
  });
});

describe('kayıtlı aramalar', () => {
  const props = (client: any, o: any = {}) => ({ client, go: jest.fn(), counts: { inbox: {} }, accounts: [], openId: null, onOpen: jest.fn(), onOpenDraft: jest.fn(), act: jest.fn(),
    reloadKey: 0, touch: false, phone: true, notify: jest.fn(), onViews: jest.fn(), ...o });
  it('aramayı adıyla kaydeder; kayıtlıysa başlık görünüm adıdır ve silme geri alınabilir', async () => {
    const { client, calls } = engine({ 'POST /api/searches': { id: 3, name: 'Ekli faturalar', query: 'has:attachment' }, 'DELETE /api/searches/3': { ok: true } },
      { search: async () => ({ threads: [], next_cursor: null, filters: [], terms: [] }) });
    const p = props(client);
    const v = render(<MailList {...p} route={{ box: 'all', tab: 'important', q: 'has:attachment' }} />);
    fireEvent.click(await screen.findByRole('button', { name: t('view.save') }));
    fireEvent.change(screen.getByLabelText(t('view.name')), { target: { value: 'Ekli faturalar' } });
    fireEvent.click(screen.getByRole('button', { name: t('view.save') }));
    await waitFor(() => expect(calls.find((c) => c[0] === 'POST')![2]).toEqual({ name: 'Ekli faturalar', query: 'has:attachment' }));
    expect(p.onViews).toHaveBeenCalled();
    v.unmount();
    const p2 = props(client);
    render(<MailList {...p2} route={{ box: 'all', tab: 'important', q: 'has:attachment' }} views={[{ id: 3, name: 'Ekli faturalar', query: 'has:attachment' }]} />);
    expect(await screen.findByRole('heading', { name: 'Ekli faturalar' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('view.del') }));
    await waitFor(() => expect(p2.notify).toHaveBeenCalledWith(t('view.deleted'), expect.objectContaining({ label: t('undo') })));
    expect(calls.some((c) => c[0] === 'DELETE' && c[1] === '/api/searches/3')).toBe(true);
    p2.notify.mock.lastCall[1].run();
    await waitFor(() => expect(calls.filter((c) => c[0] === 'POST' && c[1] === '/api/searches').length).toBe(2));
  });
  it('Kutular\'da "Görünümler" ve Ara sekmesinde çip olarak çağrılır', async () => {
    const go = jest.fn();
    const views = [{ id: 3, name: 'Ekli faturalar', query: 'has:attachment' }];
    render(<Sidebar route={{ box: 'inbox', tab: 'important', q: '' }} counts={{ inbox: {} }} folders={[]} accounts={[]} demo={false} drawer go={go} onCompose={jest.fn()} onSettings={jest.fn()}
      settingsOn={false} ai={{}} onAi={jest.fn()} panelOn={false} aiOn={null} views={views} />);
    expect(screen.getByText(t('nav.views'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ekli faturalar' }));
    expect(go).toHaveBeenCalledWith({ box: 'all', q: 'has:attachment', folderId: undefined });
  });
});

describe('küçük hatalar', () => {
  it('yarıda kalan (interrupted) postada Yeniden dene önce onay ister', () => {
    const onRetry = jest.fn();
    render(<OutboxRow o={{ id: 1, send_at: Date.now(), status: 'failed', error: 'interrupted', to: [], subject: 'Teklif' }} onCancel={jest.fn()} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: t('outbox.retry') }));
    expect(onRetry).not.toHaveBeenCalled();
    expect(screen.getByText(t('outbox.retry.q'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('outbox.retry.ok') }));
    expect(onRetry).toHaveBeenCalled();
  });
  it('gelen kutusu başlığında sayı ile birim arasında birim metni boşlukla başlamaz (flex öğesinde kırpılır; boşluk gap'te)', async () => {
    const { client } = engine({});
    render(<MailList client={client} route={{ box: 'inbox', tab: 'important', q: '' }} go={jest.fn()} counts={{ inbox: { important: 7 } }} accounts={[]} openId={null} onOpen={jest.fn()} onOpenDraft={jest.fn()}
      act={jest.fn()} reloadKey={0} touch={false} phone={false} notify={jest.fn()} />);
    const unit = await screen.findByText(new RegExp(t('unit.unread')));
    expect(unit.textContent!.startsWith(' ')).toBe(false);
  });
  it('Taslaklar telefon sekme düzeninde "Kutular" geri düğmesi gösterir', async () => {
    const { client } = engine({}, { drafts: async () => ({ drafts: [{ id: 7, updated_at: 1, subject: 'Teklif' }] }) });
    const onBoxes = jest.fn();
    render(<MailList client={client} route={{ box: 'drafts', tab: 'important', q: '' }} go={jest.fn()} counts={{ inbox: {} }} accounts={[]} openId={null} onOpen={jest.fn()} onOpenDraft={jest.fn()}
      act={jest.fn()} reloadKey={0} touch phone notify={jest.fn()} tabs={{ search: false, onBoxes, onPeek: jest.fn(), onSnooze: jest.fn() }} />);
    await screen.findByText('Teklif');
    fireEvent.click(screen.getByRole('button', { name: t('m.boxes') }));
    expect(onBoxes).toHaveBeenCalled();
  });
});

// Telefon: konuşmanın Diğer menüsü ve basılı tutma menüsü -> sessize al (geri al), sekme değiştir, engelle (onaylı, geri al).
test('telefon menüleri: sessize al, sekmeyi değiştir, göndereni engelle', async () => {
  const reqs: { m: string; u: string; b?: any }[] = [];
  const reply = (u: string): unknown => {
    if (u.endsWith('/api/session')) return { authenticated: true, password_login: false, demo: false, version: '0.6.0' };
    if (u.endsWith('/api/settings')) return { language: 'tr', theme: 'light' };
    if (u.endsWith('/api/folders')) return { folders: [], counts: { inbox: { important: 1 } } };
    if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com' }] };
    if (u.endsWith('/api/searches')) return { searches: [] };
    if (u.includes('/api/threads?')) return { threads: [th()], next_cursor: null };
    if (u.endsWith('/api/threads/9')) return { thread: th(), messages: [msg()] };
    if (u.endsWith('/api/threads/mute')) return { ok: true, undo_token: 'M1' };
    if (u.endsWith('/api/categorize')) return { ok: true, undo_token: 'C1' };
    return { ok: true };
  };
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => {
    reqs.push({ m: init.method, u, b: init.body ? JSON.parse(init.body) : undefined });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => reply(u) };
  });
  const w = window.innerWidth;
  (window as any).innerWidth = 390; window.dispatchEvent(new Event('resize'));
  const body = (end: string) => reqs.filter((r) => r.u.endsWith(end)).map((r) => r.b);
  try {
    render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
    await screen.findByText('Haftalık bülten');
    fireEvent.click(screen.getByText('Haftalık bülten'));
    await screen.findByText('Bu haftanın haberleri');
    // Sekme değiştir: Bülten -> Önemli, geri alınabilir.
    fireEvent.click(screen.getByRole('button', { name: t('m.more') }));
    fireEvent.click(await screen.findByText(t('cat.move')));
    fireEvent.click((await screen.findAllByText(t('cat.important'))).pop()!);
    await waitFor(() => expect(body('/api/categorize')).toEqual([{ thread_ids: [9], category: 'important' }]));
    // Engelle: önce onay sayfası, sonra istek; Geri al engeli kaldırır.
    fireEvent.click(screen.getByRole('button', { name: t('m.more') }));
    fireEvent.click(await screen.findByText(t('block.title')));
    expect(await screen.findByText(t('block.q', { who: 'Teknoloji Bülteni', email: 'bulten@teknoloji.example.org' }))).toBeTruthy();
    expect(body('/api/senders/block')).toEqual([]);
    fireEvent.click(screen.getByText(t('block.ok')));
    await waitFor(() => expect(body('/api/senders/block')).toEqual([{ email: 'bulten@teknoloji.example.org', blocked: true }]));
    await screen.findByText(t('block.done', { who: 'Teknoloji Bülteni' }));
    fireEvent.click(await screen.findByRole('button', { name: t('undo') }));
    await waitFor(() => expect(body('/api/senders/block')[1]).toEqual({ email: 'bulten@teknoloji.example.org', blocked: false }));
    // Basılı tutma menüsünden sessize al; Geri al arşivi geri alır ve sessizi kaldırır.
    await screen.findByText('Haftalık bülten');
    // Basılı tutma (RN Web: 480 ms basılı kalan imleç).
    const row = screen.getByRole('button', { name: /Haftalık bülten/ });
    fireEvent.pointerDown(row, { pointerId: 1, buttons: 1 }); fireEvent.mouseDown(row);
    await act(async () => { await new Promise((r) => setTimeout(r, 650)); });
    fireEvent.pointerUp(row, { pointerId: 1 }); fireEvent.mouseUp(row);
    fireEvent.click(await screen.findByText(t('act.mute')));
    await waitFor(() => expect(body('/api/threads/mute')).toEqual([{ thread_ids: [9], muted: true }]));
    await screen.findByText(t('done.mute'));
    fireEvent.click(await screen.findByRole('button', { name: t('undo') }));
    await waitFor(() => expect(body('/api/threads/mute')[1]).toEqual({ thread_ids: [9], muted: false }));
    expect(body('/api/undo')).toEqual([{ token: 'M1' }]);
  } finally { (window as any).innerWidth = w; }
});
