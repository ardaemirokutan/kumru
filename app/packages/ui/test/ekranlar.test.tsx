// Kapsamı düşük ekranlar: Sidebar, Thread, Compose, Mobile alt bileşenleri; her ekranda erişilebilirlik adı denetimi.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Sidebar } from '../src/screens/Sidebar';
import { ThreadView } from '../src/screens/Thread';
import { Compose } from '../src/screens/Compose';
import { LockCover, OptionSheet, Peek, PhoneSettings, QuickReply, TabBar, lockStep, snoozeTimes } from '../src/screens/Mobile';
import { ApiError } from '../src/api';
import { setLang, t } from '../src/i18n';
import { adsiz } from './a11yAraci';
import { lightTheme } from '@kumru/ui-ayarlar';
import { Provider } from '@kumru/ui-ayarlar/src/kit';

beforeAll(() => { setLang('tr'); });

const addr = (name: string, email: string) => ({ name, email });
const msg = (o: any = {}) => ({
  id: 1, account_id: 1, folder_id: 1, folder_role: 'inbox', from: addr('Elif Kaya', 'elif@example.net'), to: [addr('Deniz', 'deniz@example.com')], cc: [], reply_to: [],
  subject: 'Kahvaltı', date: Date.now(), seen: true, flagged: false, answered: false, text: 'Selam Deniz', html_view: null, remote_images: 0, trackers: 0,
  images_shown: false, attachments: [], otp: null, warning: null, category: 'important', ...o,
});
const thr = (o: any = {}) => ({
  id: 9, account_id: 1, subject: 'Kahvaltı', snippet: 's', participants: [addr('Elif Kaya', 'elif@example.net')], count: 1, unread: false, flagged: false,
  has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: false, snoozed_until: null, woke: false,
  folder_roles: ['inbox'], muted: false, reminded: false, otp: null, ...o,
});
const accounts = [{ id: 1, email: 'deniz@example.com' }];
function client(over: any = {}) {
  const calls: { fn: string; args: any[] }[] = [];
  const mk = (fn: string, def: any) => (...args: any[]) => { calls.push({ fn, args }); const v = over[fn] ?? def; return (async () => (typeof v === 'function' ? v(...args) : v))(); };
  const c: any = {
    thread: mk('thread', { thread: thr(), messages: [msg()] }), act: mk('act', {}), allowImages: mk('allowImages', {}), prefill: mk('prefill', { account_id: 1, to: ['elif@example.net'], cc: [], subject: 'Re: Kahvaltı', text: '\n> Selam', signature: '' }),
    saveDraft: mk('saveDraft', { id: 4 }), deleteDraft: mk('deleteDraft', {}), send: mk('send', { id: 11 }), aiDraft: mk('aiDraft', { text: 'Olur.' }), aiRewrite: mk('aiRewrite', { text: 'x' }),
  };
  return { client: c, calls };
}
const tp = (o: any = {}) => ({ phone: true, accounts, notify: () => {}, reloadKey: 0, act: () => {}, onReply: () => {}, id: 9, ...o });
const noAdsiz = (c: ParentNode) => expect(adsiz(c)).toEqual([]);

describe('Sidebar', () => {
  const props = (o: any = {}) => ({
    route: { box: 'inbox', tab: 'important', q: '' }, counts: { inbox: {}, unread: 4, screener: 2, snoozed: 1, drafts: 3 }, folders: [], accounts, demo: false, drawer: true,
    go: jest.fn(), onCompose: jest.fn(), onSettings: jest.fn(), settingsOn: false, ai: {}, onAi: jest.fn(), panelOn: false, aiOn: null, ...o,
  });
  it('kutular, sayaçlar ve gezinme; Yeni posta ve Ayarlar çağrılır', () => {
    const p = props();
    const { container } = render(<Sidebar {...p} />);
    expect(screen.getByRole('button', { name: new RegExp(t('box.inbox')) }).textContent).toContain('4');
    expect(screen.getByRole('button', { name: new RegExp(t('box.screener')) }).textContent).toContain('2');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('box.archive')) }));
    expect(p.go).toHaveBeenCalledWith({ box: 'archive', q: '', folderId: undefined });
    fireEvent.click(screen.getByText(t('compose')));
    expect(p.onCompose).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('settings') }));
    expect(p.onSettings).toHaveBeenCalled();
    noAdsiz(container);
  });
  it('Gözden geçirme sayacı 0 ise kutu gizlenir; demo rozeti', () => {
    render(<Sidebar {...props({ counts: { inbox: {}, unread: 0 }, demo: true })} />);
    expect(screen.queryByRole('button', { name: new RegExp(t('box.screener')) })).toBeNull();
    expect(screen.getByText(t('demo'))).toBeTruthy();
  });
  it('kullanıcı klasörü ve çoklu hesap; hesap seçilince accountId gider; klasör yalnız o hesabın', () => {
    const p = props({ folders: [{ id: 5, account_id: 1, path: 'Is', name: 'İş', role: null, synced: true, total: 3, unread: 2 }, { id: 6, account_id: 2, path: 'Ev', name: 'Ev', role: null, synced: true, total: 0, unread: 0 }],
      accounts: [{ id: 1, email: 'a@example.com' }, { id: 2, email: 'b@example.com' }] });
    const { container } = render(<Sidebar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: /İş/ }));
    expect(p.go).toHaveBeenCalledWith({ box: 'folder', folderId: 5, q: '' });
    fireEvent.click(screen.getByRole('button', { name: 'b@example.com' }));
    expect(p.go).toHaveBeenCalledWith({ accountId: 2, box: 'inbox' });
    noAdsiz(container);
  });
  it('hesap süzgeci açıkken yalnız o hesabın klasörleri görünür', () => {
    const f = [{ id: 5, account_id: 1, path: 'Is', name: 'İş', role: null, synced: true, total: 3, unread: 0 }, { id: 6, account_id: 2, path: 'Ev', name: 'Ev', role: null, synced: true, total: 0, unread: 0 }];
    render(<Sidebar {...props({ folders: f, route: { box: 'inbox', tab: 'important', q: '', accountId: 2 } })} />);
    expect(screen.queryByRole('button', { name: /İş/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Ev/ })).toBeTruthy();
  });
  it('AI araçları bölümü yalnız açıksa; yığın kipinde marka ve Yeni posta düğmesi yok; kapat düğmesi adlı', () => {
    const p = props({ ai: { today: true, ask: true }, onClose: jest.fn() });
    const { container, rerender } = render(<Sidebar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: t('box.today') }));
    expect(p.onAi).toHaveBeenCalledWith('today');
    fireEvent.click(screen.getByRole('button', { name: t('close') }));
    expect(p.onClose).toHaveBeenCalled();
    noAdsiz(container);
    rerender(<Sidebar {...p} stack />);
    expect(screen.queryByText('Kumru')).toBeNull();
    expect(screen.queryByText(t('compose'))).toBeNull();
  });
});

describe('Thread', () => {
  it('okunmamış konuşma açılınca okundu işaretlenir; son posta açık, eski posta kapalı; üstbilgi dokununca açılır', async () => {
    const { client: c, calls } = client({ thread: { thread: thr({ unread: true }), messages: [msg({ id: 1, text: 'ilk metin', seen: true, date: 1 }), msg({ id: 2, text: 'son metin', seen: true, date: 2 })] } });
    const { container } = render(<ThreadView client={c} {...tp()} />);
    await screen.findByText('son metin');
    expect(calls.find((x) => x.fn === 'act')?.args).toEqual(['read', { thread_ids: [9] }]);
    const heads = screen.getAllByRole('button', { name: t('thread.msgFrom', { who: 'Elif Kaya' }) });
    expect(screen.getAllByText('elif@example.net')).toHaveLength(1);   // yalnız son posta açık (gönderen adresi açık kartta)
    fireEvent.click(heads[0]);
    await waitFor(() => expect(screen.getAllByText('elif@example.net')).toHaveLength(2));
    noAdsiz(container);
  });
  it('konuşma yok (not_found) ve genel hata iki ayrı metin gösterir', async () => {
    const a = client({ thread: () => { throw new ApiError(404, 'not_found', 'x'); } });
    const { unmount } = render(<ThreadView client={a.client} {...tp()} />);
    await screen.findByText(t('thread.gone'));
    unmount();
    const b = client({ thread: () => { throw new Error('boom'); } });
    render(<ThreadView client={b.client} {...tp({ id: 10 })} />);
    await screen.findByText(t('thread.error'));
  });
  it('ekler: gömülü ek listede yok, boyut biçimli; tehlike uyarısı alert rolüyle', async () => {
    const m = msg({ attachments: [{ id: 1, filename: 'rapor.pdf', mime: 'application/pdf', size: 2048, inline: false, url: '/a/1' }, { id: 2, filename: 'logo.png', mime: 'image/png', size: 10, inline: true, url: '/a/2' }, { id: 3, filename: 'bos.txt', mime: 'text/plain', size: 0, inline: false, url: '/a/3' }],
      warning: { level: 'danger', reasons: ['lookalike'], claimed: 'Banka' } });
    const { client: c } = client({ thread: { thread: thr(), messages: [m] } });
    render(<ThreadView client={c} {...tp()} />);
    await screen.findByText('rapor.pdf');
    expect(screen.queryByText('logo.png')).toBeNull();
    expect(screen.getByText('bos.txt')).toBeTruthy();   // sıfır baytlık ek de listelenir
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(t('warn.title.danger'))).toBeTruthy();
  });
  it('uzak görseller gizli: Göster yeniden yükler (images=true); Hep göster allowImages çağırır', async () => {
    const m = msg({ remote_images: 3, trackers: 1 });
    const { client: c, calls } = client({ thread: { thread: thr(), messages: [m] } });
    render(<ThreadView client={c} {...tp()} />);
    fireEvent.click(await screen.findByText(t('img.show')));
    await waitFor(() => expect(calls.filter((x) => x.fn === 'thread').some((x) => x.args[1] === true)).toBe(true));
    fireEvent.click(screen.getByText(t('img.always')));
    await waitFor(() => expect(calls.find((x) => x.fn === 'allowImages')?.args[0]).toBe('elif@example.net'));
  });
  it('eylem çubuğu: arşiv/çöp/okunmadı/yanıtla ilgili eylemi çağırır; gelen kutusunda değilse arşiv yok', async () => {
    const act = jest.fn(), onReply = jest.fn();
    const { client: c } = client();
    const { container } = render(<ThreadView client={c} {...tp({ phone: false, act, onReply })} />);
    await screen.findByText('Selam Deniz');
    for (const [k, a] of [['act.archive', 'archive'], ['act.trash', 'trash'], ['act.unread', 'unread']]) { fireEvent.click(screen.getAllByRole('button', { name: t(k) })[0]); expect(act).toHaveBeenLastCalledWith(a, [9]); }
    fireEvent.click(screen.getAllByRole('button', { name: t('act.reply') })[0]);
    expect(onReply).toHaveBeenCalledWith('reply', expect.objectContaining({ id: 1 }));
    noAdsiz(container);
    const d = client({ thread: { thread: thr({ folder_roles: ['trash'] }), messages: [msg()] } });
    render(<ThreadView client={d.client} {...tp({ phone: false, id: 11 })} />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: t('act.trash') }).length).toBeGreaterThan(1));
    expect(screen.getAllByRole('button', { name: t('act.archive') })).toHaveLength(1);   // yalnız ilk (inbox) konuşmada
  });
  it('doğrulama kodlu / no-reply / bülten postasına hızlı yanıt kutusu çıkmaz; kişiden gelene çıkar', async () => {
    const mobile = { aiDraft: false, onMore: jest.fn(), options: () => [], onSent: jest.fn() };
    const noreply = client({ thread: { thread: thr(), messages: [msg({ from: addr('X', 'no-reply@example.net') })] } });
    const { unmount } = render(<ThreadView client={noreply.client} {...tp({ mobile })} />);
    await screen.findByText('Selam Deniz');
    expect(screen.queryByLabelText(t('m.quick.ph'))).toBeNull();
    unmount();
    const news = client({ thread: { thread: thr({ category: 'newsletter' }), messages: [msg()] } });
    const u2 = render(<ThreadView client={news.client} {...tp({ mobile })} />);
    await screen.findByText('Selam Deniz');
    expect(screen.queryByLabelText(t('m.quick.ph'))).toBeNull();
    u2.unmount();
    const person = client();
    const { container } = render(<ThreadView client={person.client} {...tp({ mobile })} />);
    await screen.findByLabelText(t('m.quick.ph'));
    noAdsiz(container);
  });
  it('takvim davetinde hızlı yanıt da AI "yanıt öner" eylemi de yok (tüketicisiz menü öğesi kalmaz)', async () => {
    const onAiMenu = jest.fn();
    const mobile = { aiDraft: true, onMore: jest.fn(), onAiMenu, options: () => [], onSent: jest.fn() };
    const cal = { method: 'CANCEL', cancelled: true, uid: 'u1', summary: 'Toplantı', start: 1, end: 2, organizer: addr('Elif', 'elif@example.net') };
    const inv = client({ thread: { thread: thr(), messages: [msg({ calendar: cal })] } });
    render(<ThreadView client={inv.client} {...tp({ mobile, ai: { on: true, f: { draft: true, ask: true } }, onAsk: jest.fn() })} />);
    await screen.findByText('Selam Deniz');
    expect(screen.queryByLabelText(t('m.quick.ph'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('ai.mark') }));
    expect(onAiMenu.mock.calls[0][0].map((a: { key: string }) => a.key)).not.toContain('sug');
  });
  it('geri düğmesi önceki ekranın adını taşır', async () => {
    const onBack = jest.fn();
    render(<ThreadView client={client().client} {...tp({ onBack, backLabel: 'Arşiv' })} />);
    fireEvent.click(await screen.findByRole('button', { name: t('back') }));
    expect(onBack).toHaveBeenCalled();
    expect(screen.getByText('Arşiv')).toBeTruthy();
  });
});

describe('Compose', () => {
  const baseProps = (c: any, o: any = {}) => ({ client: c, req: { mode: 'new' as const }, accounts, onClose: jest.fn(), onSent: jest.fn(), notify: jest.fn(), ...o });
  it('alıcı yokken gönderilmez, uyarı çıkar', () => {
    const { client: c, calls } = client(); const p = baseProps(c);
    render(<Compose {...p} />);
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    expect(p.notify).toHaveBeenCalledWith(t('compose.norecipient'));
    expect(calls.some((x) => x.fn === 'send')).toBe(false);
  });
  it('yanıt: prefill alanları doldurur; gönderim reply_to_message_id ile gider', async () => {
    const { client: c, calls } = client({ prefill: { account_id: 1, reply_to_message_id: 5, to: ['elif@example.net'], cc: ['x@example.net'], subject: 'Re: Kahvaltı', text: '\n> Selam', signature: 'Deniz' } });
    const p = baseProps(c, { req: { mode: 'reply', messageId: 5 } });
    const { container } = render(<Compose {...p} />);
    await waitFor(() => expect((screen.getByLabelText(t('compose.body')) as HTMLTextAreaElement).value).toContain('Deniz'));
    expect((screen.getByLabelText(t('compose.to')) as HTMLInputElement).value).toBe('elif@example.net');
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    await waitFor(() => expect(p.onSent).toHaveBeenCalledWith(11));
    expect(calls.find((x) => x.fn === 'send')!.args[0]).toMatchObject({ reply_to_message_id: 5, subject: 'Re: Kahvaltı' });
    noAdsiz(container);
  });
  it('prefill düşerse bildirim verir ve ekran kapanır', async () => {
    const { client: c } = client({ prefill: () => { throw new ApiError(404, 'not_found', 'x'); } });
    const p = baseProps(c, { req: { mode: 'forward', messageId: 5 } });
    render(<Compose {...p} />);
    await waitFor(() => expect(p.onClose).toHaveBeenCalled());
    expect(p.notify).toHaveBeenCalled();
  });
  it('gönderim hatası bildirilir, ekran açık kalır, düğme yeniden açılır', async () => {
    const { client: c } = client({ send: () => { throw new ApiError(502, 'smtp_failed', 'x'); } });
    const p = baseProps(c);
    render(<Compose {...p} />);
    fireEvent.change(screen.getByLabelText(t('compose.to')), { target: { value: 'a@example.net' } });
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    await waitFor(() => expect(p.notify).toHaveBeenCalled());
    expect(p.onSent).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: t('send') }) as HTMLButtonElement).disabled).toBeFalsy();
  });
  it('kapatırken kayıt düşerse ekran kapanmaz; kayıt başarılıysa kapanır', async () => {
    let fail = true;
    const { client: c } = client({ saveDraft: () => { if (fail) throw new Error('offline'); return { id: 3 }; } });
    const p = baseProps(c);
    render(<Compose {...p} />);
    fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: 'yarım' } });
    fireEvent.click(screen.getByRole('button', { name: t('compose.close') }));
    await waitFor(() => expect(p.notify).toHaveBeenCalledWith(t('compose.savefail.close')));
    expect(p.onClose).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: t('compose.close') }));
    await waitFor(() => expect(p.onClose).toHaveBeenCalled());
  });
  it('değişiklik yoksa kapatmak taslak oluşturmaz', async () => {
    const { client: c, calls } = client(); const p = baseProps(c);
    render(<Compose {...p} />);
    fireEvent.click(screen.getByRole('button', { name: t('compose.close') }));
    await waitFor(() => expect(p.onClose).toHaveBeenCalled());
    expect(calls.some((x) => x.fn === 'saveDraft')).toBe(false);
  });
});

describe('Mobile alt bileşenleri', () => {
  it('TabBar: Bugün yalnız AI açıkken; rozet adda; dokununca onTab', () => {
    const onTab = jest.fn();
    const { container, rerender } = render(<TabBar tab="inbox" onTab={onTab} today={false} badge={12} />);
    expect(screen.queryByRole('tab', { name: t('m.today') })).toBeNull();
    const inbox = screen.getByRole('tab', { name: /Gelen Kutusu/ });
    expect(inbox.getAttribute('aria-label')).toContain('12');
    fireEvent.click(screen.getByRole('tab', { name: t('search') }));
    expect(onTab).toHaveBeenCalledWith('search');
    rerender(<TabBar tab="today" onTab={onTab} today badge={0} />);
    expect(screen.getByRole('tab', { name: t('m.today') })).toBeTruthy();
    noAdsiz(container);
  });
  it('OptionSheet: seçenek önce kapatır sonra çalıştırır; tehlikeli/işaretli seçenekler', () => {
    const order: string[] = []; const onClose = () => order.push('kapat');
    const { container } = render(<OptionSheet title="Ertele" onClose={onClose} options={[{ icon: 'clock', label: 'Yarın', hint: '08:00', run: () => order.push('calis') }, { icon: 'trash', label: 'Sil', danger: true, on: true, run: () => {} }]} />);
    expect(screen.getByRole('heading', { name: 'Ertele' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Yarın/ }));
    expect(order).toEqual(['kapat', 'calis']);
    noAdsiz(container);
  });
  it('snoozeTimes: 17:00 öncesi "bu akşam", sonrası "3 saat"; hafta sonu seçeneği yalnız Pzt-Prş; Cuma/Cumartesi/Pazar', () => {
    const labels = (d: Date) => snoozeTimes(d).map((x) => x.label);
    expect(labels(new Date(2026, 11, 7, 10))[0]).toBe(t('time.tonight'));          // Pazartesi 10:00
    expect(labels(new Date(2026, 11, 7, 10))).toContain(t('time.weekend'));
    expect(labels(new Date(2026, 11, 7, 18))[0]).toBe(t('time.in3h'));
    expect(labels(new Date(2026, 11, 11, 10))).not.toContain(t('time.weekend'));    // Cuma
    expect(labels(new Date(2026, 11, 12, 10))).not.toContain(t('time.weekend'));    // Cumartesi
    const sun = new Date(2026, 11, 13, 10);                                         // Pazar: gelecek hafta ertesi gün (Pazartesi)
    const nw = snoozeTimes(sun).find((x) => x.label === t('time.nextweek'))!;
    expect(new Date(nw.at).getDay()).toBe(1);
    expect(nw.at).toBeGreaterThan(sun.getTime());
    const mon = new Date(2026, 11, 7, 10);                                          // Pazartesi: "gelecek hafta" 7 gün sonra
    expect(Math.round((snoozeTimes(mon).find((x) => x.label === t('time.nextweek'))!.at - mon.getTime()) / 86400e3)).toBe(7);
    for (const d of [mon, sun]) snoozeTimes(d).forEach((x) => expect(x.at).toBeGreaterThan(d.getTime()));
  });
  it('lockStep: kapalıyken ve biyometrik sürerken değişmez; arka plan kilitler; etkin kilitliyse sorar', () => {
    const st = { on: true, busy: false, locked: false, cover: false };
    expect(lockStep('background', { ...st, on: false })).toEqual({ locked: false, cover: false, ask: false });
    expect(lockStep('inactive', { ...st, busy: true }).cover).toBe(false);
    expect(lockStep('background', st)).toEqual({ locked: true, cover: true, ask: false });
    expect(lockStep('active', { ...st, locked: true, cover: true })).toEqual({ locked: true, cover: false, ask: true });
    expect(lockStep('unknown', st)).toEqual({ locked: false, cover: false, ask: false });
  });
  it('LockCover: başlık ve adlı Aç düğmesi', () => {
    const onUnlock = jest.fn();
    const { container } = render(<LockCover onUnlock={onUnlock} />);
    fireEvent.click(screen.getByRole('button', { name: t('m.unlock') }));
    expect(onUnlock).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: t('m.locked') })).toBeTruthy();
    noAdsiz(container);
  });
  it('Peek: son postanın metni; yükleme düşse de çökmez, özet gösterir', async () => {
    const a = client({ thread: { thread: thr(), messages: [msg({ text: 'Cuma görüşelim' })] } });
    const { unmount } = render(<Peek client={a.client} th={thr()} mine={new Set()} />);
    await screen.findByText('Cuma görüşelim');
    unmount();
    const b = client({ thread: () => { throw new Error('x'); } });
    render(<Peek client={b.client} th={thr({ snippet: 'yalnız özet' })} mine={new Set()} />);
    await screen.findByText('yalnız özet');
  });
  it('QuickReply: gönderim prefill + send; hata bildirilir; boşken gönder kapalı', async () => {
    const { client: c, calls } = client();
    const notify = jest.fn(), onSent = jest.fn();
    const { container } = render(<QuickReply client={c} last={msg() as any} aiDraft={false} onSent={onSent} notify={notify} />);
    const send = screen.getByRole('button', { name: t('send') }) as HTMLButtonElement;
    expect(send.disabled || send.getAttribute('aria-disabled') === 'true').toBe(true);
    fireEvent.change(screen.getByLabelText(t('m.quick.ph')), { target: { value: 'Olur' } });
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(11));
    expect(calls.find((x) => x.fn === 'send')!.args[0]).toMatchObject({ reply_to_message_id: undefined, text: expect.stringContaining('Olur') });
    noAdsiz(container);
  });
  it('QuickReply: gönderim hatası notify ile bildirilir ve metin korunur', async () => {
    const { client: c } = client({ send: () => { throw new ApiError(502, 'smtp_failed', 'x'); } });
    const notify = jest.fn(), onSent = jest.fn();
    render(<QuickReply client={c} last={msg() as any} aiDraft={false} onSent={onSent} notify={notify} />);
    fireEvent.change(screen.getByLabelText(t('m.quick.ph')), { target: { value: 'Olur' } });
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    expect((screen.getByLabelText(t('m.quick.ph')) as HTMLTextAreaElement).value).toBe('Olur');
    expect(onSent).not.toHaveBeenCalled();
  });
  it('PhoneSettings: izin reddedilirse anahtar açılmaz ve not görünür; verilirse açılır', async () => {
    const setPref = jest.fn(async (k: string) => (k === 'lock' ? 'unavailable' : 'ok')) as any;
    const { container } = render(<Provider api={{} as any} theme={lightTheme} t={t}><PhoneSettings device={{ prefs: { lock: false, badge: false }, setPref, setBadge: () => {}, locked: false, unlock: () => {} }} /></Provider>);
    fireEvent.click(screen.getByLabelText(t('m.lock')));
    await screen.findByText(t('m.lock.none'));
    fireEvent.click(screen.getByLabelText(t('m.badge')));
    await waitFor(() => expect(setPref).toHaveBeenCalledWith('badge', true));
    await waitFor(() => expect(screen.queryByText(t('m.lock.none'))).toBeNull());   // başarılı seçim notu temizler
    noAdsiz(container);
  });
});
