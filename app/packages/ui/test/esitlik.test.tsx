// Web ile eşitlik: Abonelikler, Ekler, Onay bekleyenler (Screener), Giden kutusu, sonra gönder + hatırlat + hazır yanıt.
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToolList } from '../src/screens/Tools';
import { MailList } from '../src/screens/MailList';
import { Sidebar } from '../src/screens/Sidebar';
import { Compose, insertTemplate } from '../src/screens/Compose';
import { snoozeTimes } from '../src/screens/Mobile';
import { setLang, t } from '../src/i18n';
import { adsiz } from './a11yAraci';

beforeAll(() => { setLang('tr'); });

/** İstek kaydeden sahte motor: yol -> yanıt (ya da yanıt üreten işlev). */
function engine(routes: Record<string, any>, extra: any = {}) {
  const calls: [string, string, any][] = [];
  const request = async (m: string, p: string, b?: any) => {
    calls.push([m, p, b]);
    const k = Object.keys(routes).find((x) => `${m} ${p}`.startsWith(x));
    if (!k) throw new Error(`beklenmeyen istek ${m} ${p}`);
    const v = routes[k]; return typeof v === 'function' ? v(b) : v;
  };
  return { client: { request, undo: jest.fn(async () => ({})), cancelSend: jest.fn(async () => ({ ok: true, draft_id: 7 })), drafts: async () => ({ drafts: [{ id: 7, updated_at: 1, subject: 'Teklif' }] }),
    threads: async () => ({ threads: [], next_cursor: null }), ...extra } as any, calls };
}
const sub = (o: any = {}) => ({ email: 'bulten@teknoloji.example.org', name: 'Teknoloji Bülteni', count: 3, latest_date: Date.now(), in_inbox: 2, unread: 1,
  unsubscribe: { message_id: 44, one_click: true, url: 'https://liste.example.org/cik', mailto: null }, newsletter_rule_id: null, ...o });

describe('Abonelikler', () => {
  it('liste, süzgeç, Çık onay ister ve tek tıkla çıkar, Arşivle geri alınabilir', async () => {
    const { client, calls } = engine({
      'GET /api/subscriptions': { subscriptions: [sub(), sub({ email: 'kampanya@magaza.example.com', name: 'Mağaza', in_inbox: 0, unread: 0 })] },
      'POST /api/unsubscribe': { ok: true, method: 'one_click', status: 200 },
      'POST /api/subscriptions/archive': { ok: true, affected: 2, undo_token: 'U1' },
    });
    const notify = jest.fn(), onChanged = jest.fn();
    const { container } = render(<ToolList client={client} box="subs" phone notify={notify} onOpen={jest.fn()} onChanged={onChanged} />);
    await screen.findByText('Teknoloji Bülteni');
    expect(screen.getByText('Mağaza')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: t('subs.inbox') }));
    expect(screen.queryByText('Mağaza')).toBeNull();   // gelen kutusunda postası olmayan süzülür
    // Çık: önce soru, istek yalnız onayla gider.
    fireEvent.click(screen.getByRole('button', { name: t('subs.leave.h', { who: 'Teknoloji Bülteni' }) }));
    expect(calls.some((c) => c[1] === '/api/unsubscribe')).toBe(false);
    expect(screen.getByText(t('unsub.oneclick', { who: 'Teknoloji Bülteni' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('unsub.ok') }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('unsub.done', { who: 'Teknoloji Bülteni' })));
    expect(calls.find((c) => c[1] === '/api/unsubscribe')![2]).toEqual({ message_id: 44, method: 'one_click' });
    fireEvent.click(screen.getByRole('button', { name: t('subs.archive.h', { n: 2 }) }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('subs.archived', { n: 2 }), expect.objectContaining({ label: t('undo') })));
    expect(onChanged).toHaveBeenCalled();
    notify.mock.lastCall[1].run();
    expect(client.undo).toHaveBeenCalledWith('U1');
    expect(adsiz(container)).toEqual([]);
  });
  it('posta ile çıkış: alıcıyı söyler; kuyruğa girer ve geri alınabilir', async () => {
    const { client } = engine({
      'GET /api/subscriptions': { subscriptions: [sub({ unsubscribe: { message_id: 45, one_click: false, url: null, mailto: { to: 'cik@liste.example.com' } } })] },
      'POST /api/unsubscribe': { ok: true, method: 'mailto', outbox_id: 9, to: 'cik@liste.example.com', subject: 'unsubscribe', send_at: Date.now() + 10000 },
    });
    const notify = jest.fn();
    render(<ToolList client={client} box="subs" phone notify={notify} onOpen={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: t('subs.leave.h', { who: 'Teknoloji Bülteni' }) }));
    expect(screen.getByText(t('unsub.mailto.any', { who: 'Teknoloji Bülteni', to: 'cik@liste.example.com' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('unsub.ok') }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('send.sending'), expect.objectContaining({ label: t('undo') })));
    notify.mock.lastCall[1].run();
    expect(client.cancelSend).toHaveBeenCalledWith(9);
  });
  it('boş liste ve hata durumu', async () => {
    const a = render(<ToolList client={engine({ 'GET /api/subscriptions': { subscriptions: [] } }).client} box="subs" phone notify={jest.fn()} onOpen={jest.fn()} />);
    await screen.findByText(t('subs.empty.t'));
    a.unmount();
    render(<ToolList client={engine({ 'GET /api/subscriptions': () => { throw Object.assign(new Error('x'), { code: 'offline' }); } }).client} box="subs" phone notify={jest.fn()} onOpen={jest.fn()} />);
    await screen.findByText(t('list.error'));
    expect(screen.getByRole('button', { name: t('retry') })).toBeTruthy();
  });
});

describe('Ekler', () => {
  it('türe göre süzer, sayfalar, satır konuşmayı açar', async () => {
    const file = (id: number, o: any = {}) => ({ id, filename: `dosya-${id}.pdf`, mime: 'application/pdf', size: 48213, type: 'pdf', state: 'ready', url: `/api/attachments/${id}`,
      message_id: 60 + id, thread_id: 50 + id, account_id: 1, subject: 'E-bilet', from: { name: 'Mavi Havayolu', email: 'bilet@havayolu.example.com' }, date: Date.now(), ...o });
    const { client, calls } = engine({ 'GET /api/attachments': { attachments: [file(1), file(2, { state: 'remote', filename: 'Q4.xlsx', type: 'spreadsheet' })], next_cursor: null } });
    const onOpen = jest.fn();
    const { container } = render(<ToolList client={client} box="files" phone notify={jest.fn()} onOpen={onOpen} />);
    await screen.findByText('dosya-1.pdf');
    expect(screen.getByText('Mavi Havayolu · 47 KB')).toBeTruthy();
    expect(screen.getByText(`Mavi Havayolu · 47 KB · ${t('file.remote')}`)).toBeTruthy();
    expect(calls[0][1]).toBe('/api/attachments?limit=50');
    fireEvent.click(screen.getByRole('tab', { name: t('files.t.pdf') }));
    await waitFor(() => expect(calls[calls.length - 1][1]).toBe('/api/attachments?limit=50&type=pdf'));
    fireEvent.click(await screen.findByRole('button', { name: `dosya-1.pdf. Mavi Havayolu. ${t('files.goto')}` }));
    expect(onOpen).toHaveBeenCalledWith(51);
    expect(adsiz(container)).toEqual([]);
  });
});

describe('Onay bekleyenler ve Giden kutusu', () => {
  const base = (client: any, o: any = {}) => ({ client, go: jest.fn(), counts: { inbox: {} }, accounts: [{ id: 1, email: 'deniz@example.com' }], openId: null,
    onOpen: jest.fn(), onOpenDraft: jest.fn(), act: jest.fn(), reloadKey: 0, touch: false, phone: true, notify: jest.fn(), onChanged: jest.fn(), ...o });
  it('Screener: gönderici satırı, Kabul et kararı yazar, Geri al pending gönderir', async () => {
    const { client, calls } = engine({
      'GET /api/screener': { senders: [{ email: 'satis@firsat.example.net', name: 'Fırsat Dijital', count: 1, latest_date: Date.now(), latest_subject: 'SEO teklifi' }], blocked: [] },
      'POST /api/screener': { ok: true },
    });
    const p = base(client, { route: { box: 'screener', tab: 'important', q: '' } });
    const { container } = render(<MailList {...p} />);
    await screen.findByText('Fırsat Dijital');
    expect(screen.getByText(t('screener.note'))).toBeTruthy();
    expect(screen.queryByText(t('empty.screener.t'))).toBeNull();   // bekleyen varken "kimse yok" denmez
    fireEvent.click(screen.getByRole('button', { name: `${t('screener.accept')}: Fırsat Dijital` }));
    await waitFor(() => expect(p.notify).toHaveBeenCalledWith(t('screener.accepted', { who: 'Fırsat Dijital' }), expect.objectContaining({ label: t('undo') })));
    expect(calls.find((c) => c[0] === 'POST')![2]).toEqual({ email: 'satis@firsat.example.net', decision: 'accept' });
    expect(p.onChanged).toHaveBeenCalled();
    p.notify.mock.lastCall[1].run();
    await waitFor(() => expect(calls.filter((c) => c[0] === 'POST').pop()![2]).toEqual({ email: 'satis@firsat.example.net', decision: 'pending' }));
    expect(adsiz(container)).toEqual([]);
  });
  it('Giden kutusu: zamanlanan ve başarısız posta; Vazgeç taslağı açar, Yeniden dene', async () => {
    const { client, calls } = engine({
      'GET /api/outbox': { outbox: [
        { id: 1, account_id: 1, send_at: Date.now() + 86400e3, status: 'queued', error: null, to: [{ name: 'Burak', email: 'burak@sirket.example.com' }], subject: 'Teklif' },
        { id: 2, account_id: 1, send_at: Date.now(), status: 'failed', error: 'attachment_missing', to: [{ name: '', email: 'x@example.net' }], subject: 'Rapor' },
      ] },
      'POST /api/outbox/2/retry': { ok: true },
    });
    const p = base(client, { route: { box: 'outbox', tab: 'important', q: '' } });
    render(<MailList {...p} />);
    await screen.findByText('Teklif');
    expect(screen.getByText(t('outbox.err.attachment'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('outbox.cancel') }));
    await waitFor(() => expect(p.onOpenDraft).toHaveBeenCalledWith(expect.objectContaining({ id: 7 })));
    expect(client.cancelSend).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: t('outbox.retry') }));
    await waitFor(() => expect(calls.some((c) => c[1] === '/api/outbox/2/retry')).toBe(true));
  });
  it('Kenar çubuğu: Abonelikler ve Ekler araçlarda; Giden kutusu yalnız doluyken', () => {
    const props = (counts: any) => ({ route: { box: 'inbox', tab: 'important', q: '' } as any, counts, folders: [], accounts: [], demo: false, drawer: true,
      go: jest.fn(), onCompose: jest.fn(), onSettings: jest.fn(), settingsOn: false, ai: {}, onAi: jest.fn(), panelOn: false, aiOn: null });
    const a = render(<Sidebar {...props({ inbox: {} })} />);
    expect(screen.queryByRole('button', { name: new RegExp(t('box.outbox')) })).toBeNull();
    const p = props({ inbox: {}, outbox: 2 });
    a.unmount(); render(<Sidebar {...p} />);
    expect(screen.getByRole('button', { name: new RegExp(t('box.outbox')) }).textContent).toContain('2');
    fireEvent.click(screen.getByRole('button', { name: t('box.subs') }));
    expect(p.go).toHaveBeenCalledWith({ box: 'subs', q: '', folderId: undefined });
    fireEvent.click(screen.getByRole('button', { name: t('box.files') }));
    expect(p.go).toHaveBeenCalledWith({ box: 'files', q: '', folderId: undefined });
  });
});

describe('Yazma: sonra gönder, hatırlat, hazır yanıt', () => {
  const tpl = { id: 1, name: 'Teşekkür', subject: 'Teşekkürler', text: 'Bilgi için teşekkürler.' };
  it('hazır yanıt imleç konumuna girer; konu yalnız boşsa yazılır', () => {
    expect(insertTemplate({ subject: '', text: 'ab' }, tpl, { start: 1, end: 1 })).toEqual({ subject: 'Teşekkürler', text: 'aBilgi için teşekkürler.b' });
    expect(insertTemplate({ subject: 'Var', text: 'seçili' }, tpl, { start: 0, end: 6 })).toEqual({ subject: 'Var', text: 'Bilgi için teşekkürler.' });
    expect(insertTemplate({ subject: '', text: 'x' }, tpl, { start: 99, end: 99 }).text).toBe('xBilgi için teşekkürler.');
  });
  it('seçenekler: zaman ve hatırlatma gönderime gider, düğme "Zamanla" olur; şablon eklenir', async () => {
    const send = jest.fn(async () => ({ id: 21, send_at: 1, status: 'queued' }));
    const { client } = engine({ 'GET /api/templates': { templates: [tpl] } }, { saveDraft: async () => ({ id: 4 }), deleteDraft: async () => ({}), send });
    const onSent = jest.fn();
    const { container } = render(<Compose client={client} req={{ mode: 'new' }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={jest.fn()} onSent={onSent} notify={jest.fn()} />);
    fireEvent.change(screen.getByLabelText(t('compose.to')), { target: { value: 'elif@example.net' } });
    fireEvent.click(screen.getByRole('button', { name: t('send.opts') }));
    const when = snoozeTimes()[1];   // Yarın sabah
    fireEvent.click(screen.getByRole('button', { name: when.label }));
    fireEvent.click(screen.getByRole('button', { name: t('remind.n', { n: 3 }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Teşekkür' }));
    expect((screen.getByLabelText(t('compose.body')) as HTMLTextAreaElement).value).toBe('Bilgi için teşekkürler.');
    expect((screen.getByLabelText(t('compose.subject')) as HTMLInputElement).value).toBe('Teşekkürler');
    // Panel kapanınca seçim tek satır özet olarak kalır.
    expect(screen.getByText(new RegExp(t('remind.on', { n: 3 })))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('send.schedule') }));
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(21, when.at));
    expect((send.mock.calls[0] as any)[0]).toMatchObject({ send_at: when.at, remind_days: 3, to: ['elif@example.net'] });
    expect(adsiz(container)).toEqual([]);
  });
  it('hazır yanıt yoksa nereden ekleneceğini söyler', async () => {
    const { client } = engine({ 'GET /api/templates': { templates: [] } }, { saveDraft: async () => ({ id: 4 }) });
    render(<Compose client={client} req={{ mode: 'new' }} accounts={[]} onClose={jest.fn()} onSent={jest.fn()} notify={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: t('send.opts') }));
    await screen.findByText(new RegExp(t('tpl.where').replace(/[.>]/g, '.')));
  });
});
