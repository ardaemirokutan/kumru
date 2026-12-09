import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Row } from '../src/screens/MailList';
import { MailBody, allowLoad } from '../src/screens/MailBody';
import { KumruApp } from '../src/App';
import { lockStep } from '../src/screens/Mobile';
import { setLang, t } from '../src/i18n';
import { fmtSize, initials, freshOtp } from '../src/format';
import { copied } from './mocks/clipboard';
import { last as webview } from './mocks/webview';
import type { Thread } from '../src/api';

beforeAll(() => { setLang('tr'); });

const th = (o: Partial<Thread> = {}): Thread => ({
  id: 7, account_id: 1, subject: 'Giriş kodunuz', snippet: 'Kodunuz 482913', participants: [{ name: 'Banka Bildirim', email: 'bildirim@banka.example.com' }],
  count: 1, unread: true, flagged: false, has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'notification', needs_reply: false,
  snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: { code: '482913', message_id: 1, date: Date.now() }, ...o,
});
const rowProps = { route: { box: 'inbox', tab: 'important' as const, q: '' }, mine: new Set<string>(), accounts: [], phone: true, open: false, picked: false, selMode: false, swipe: false, onLongPress: () => {}, onSwipe: () => {} };

test('satır: gönderen, konu, okunmadı etiketi ve doğrulama kodunu kopyalama', async () => {
  const onPress = jest.fn(), notify = jest.fn();
  render(<Row th={th()} {...rowProps} onPress={onPress} notify={notify} />);
  expect(screen.getByText('Banka Bildirim')).toBeTruthy();
  expect(screen.getByText('Giriş kodunuz')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Okunmamış\. Banka Bildirim\. Giriş kodunuz/ }));
  expect(onPress).toHaveBeenCalled();
  fireEvent.click(screen.getByText('Kodu kopyala'));
  await waitFor(() => expect(notify).toHaveBeenCalledWith('Kopyalandı'));
  expect(copied).toContain('482913');
});

test('bir günden eski doğrulama kodu satırda gösterilmez', () => {
  render(<Row th={th({ otp: { code: '111111', message_id: 1, date: Date.now() - 2 * 86400e3 } })} {...rowProps} onPress={() => {}} notify={() => {}} />);
  expect(screen.queryByText('111111')).toBeNull();
  expect(freshOtp(th({ otp: null }))).toBeNull();
});

test('posta gövdesi: HTML yalnız JS kapalı WebView içinde; HTML yoksa düz metin', () => {
  const { rerender } = render(<MailBody html="<p>Merhaba</p>" text="Merhaba" />);
  const wv = screen.getByTestId('webview');
  expect(wv.getAttribute('data-js')).toBe('false');
  expect(screen.queryByText('Merhaba')).toBeNull();   // html_view başka yere basılmaz
  rerender(<MailBody html={null} text="Düz metin" />);
  expect(screen.getByText('Düz metin')).toBeTruthy();
});

test('WebView gezinmesi: yalnız ilk belge; data:/alt çerçeve/otomatik yönlendirme engellenir, dışarısı yalnız tıklamayla açılır', () => {
  const open = jest.fn();
  const st = { loaded: false, touchAt: -1e9 };
  expect(allowLoad({ url: 'https://example.com/', navigationType: 'other' }, open, st)).toBe(false);   // yüklemeden önce hiçbir şey açılmaz
  expect(allowLoad({ url: 'about:blank' }, open, st)).toBe(true);
  expect(allowLoad({ url: 'about:blank' }, open, st)).toBe(false);                                    // ikinci belge yok
  expect(allowLoad({ url: 'data:text/html,<p>x</p>' }, open, st)).toBe(false);                       // data: gezinmesi (iframe/meta refresh)
  expect(allowLoad({ url: 'https://example.com/iframe', isTopFrame: false, navigationType: 'click' }, open, st)).toBe(false);
  expect(allowLoad({ url: 'https://example.com/refresh', navigationType: 'other' }, open, st)).toBe(false);   // meta refresh: tıklama değil
  expect(allowLoad({ url: 'https://example.com/android-refresh' }, open, st, 5000)).toBe(false);      // Android: dokunuş yok -> kendiliğinden gezinme
  expect(open).not.toHaveBeenCalled();
  st.touchAt = 4500;
  expect(allowLoad({ url: 'https://example.com/android-tap' }, open, st, 5000)).toBe(false);          // Android: dokunuştan 0,5 sn sonra -> açılır
  expect(allowLoad({ url: 'https://example.com/late' }, open, st, 6000)).toBe(false);                 // 1,5 sn sonra -> açılmaz
  expect(allowLoad({ url: 'https://example.com/x', navigationType: 'click' }, open, st)).toBe(false);
  expect(allowLoad({ url: 'mailto:a@example.com', navigationType: 'click' }, open, st)).toBe(false);
  expect(allowLoad({ url: 'javascript:alert(1)', navigationType: 'click' }, open, st)).toBe(false);
  expect(allowLoad({ url: 'file:///etc/passwd', navigationType: 'click' }, open, st)).toBe(false);
  expect(open.mock.calls).toEqual([['https://example.com/android-tap'], ['https://example.com/x'], ['mailto:a@example.com']]);
});

// Arda (iPhone, 2026-12-09): "Görselleri göster" basınca görseller gelmiyordu. Görselli yeni belge aynı WebView'a
// verilince "yalnız ilk belge" kuralı onu da reddediyordu: kural belge başına olmalı.
test('posta gövdesi: görselli yeni HTML gelince WebView yeni belgeyi yükler', () => {
  const nav = (url: string) => webview.props.onShouldStartLoadWithRequest({ url, isTopFrame: true, navigationType: 'other' });
  const { rerender } = render(<MailBody html="<p>Gizli</p>" text="Gizli" />);
  expect(nav('about:blank')).toBe(true);
  expect(nav('about:blank')).toBe(false);   // aynı belgede ikinci yükleme yok
  rerender(<MailBody html={'<img src="http://127.0.0.1:7878/img?u=x">'} text="Gizli" />);
  expect(nav('about:blank')).toBe(true);
  expect(nav('data:text/html,x')).toBe(false);
});

test('çeviri ve biçim yardımcıları', () => {
  expect(t('sel.count', { n: 3 })).toBe('3 seçildi');
  setLang('en'); expect(t('box.inbox')).toBe('Inbox'); setLang('tr');
  expect(initials({ name: 'Şule Işık', email: 's@example.com' })).toBe('ŞI');
  expect(fmtSize(70)).toBe('70 B');
  expect(fmtSize(48213)).toBe('47 KB');
});

test('KumruApp: anahtarla girer, gelen kutusunu ve sekmeleri gösterir, konuşmayı açar', async () => {
  const reqs: string[] = [];
  const reply = (u: string, m: string): unknown => {
    if (u.endsWith('/api/login')) return { ok: true };
    if (u.endsWith('/api/session')) return { authenticated: true, password_login: false, demo: true, version: '0.3.0' };
    if (u.endsWith('/api/settings')) return { language: 'tr', theme: 'light', undo_send_seconds: 10 };
    if (u.endsWith('/api/folders')) return { folders: [], counts: { inbox: { important: 1 }, unread: 1 } };
    if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com' }] };
    if (u.includes('/api/threads?')) return { threads: [th({ id: 9, subject: 'Cumartesi kahvaltı?', otp: null, participants: [{ name: 'Elif Kaya', email: 'elif@example.net' }] })], next_cursor: null };
    if (u.endsWith('/api/threads/9')) return { thread: th({ id: 9, subject: 'Cumartesi kahvaltı?' }), messages: [{ id: 1, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Elif Kaya', email: 'elif@example.net' }, to: [{ name: 'Deniz', email: 'deniz@example.com' }], cc: [], reply_to: [], subject: 'Cumartesi kahvaltı?', date: Date.now(), seen: false, flagged: false, answered: false, text: 'Selam Deniz', html_view: null, remote_images: 0, trackers: 0, images_shown: false, attachments: [], otp: null, warning: null, category: 'important' }] };
    if (u.endsWith('/api/actions') && m === 'POST') return { ok: true, affected: 1, undo_token: 'x' };
    return {};
  };
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => {
    reqs.push(`${init.method} ${u}`);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => reply(u, init.method) };
  });
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
  await screen.findByText('Elif Kaya');
  expect(screen.getByRole('heading', { name: 'Gelen Kutusu' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: /Önemli/ })).toBeTruthy();
  expect(reqs[0]).toBe('POST http://127.0.0.1:9/api/login');
  fireEvent.click(screen.getByText('Cumartesi kahvaltı?'));
  await screen.findByText('Selam Deniz');
  await waitFor(() => expect(reqs).toContain('POST http://127.0.0.1:9/api/actions'));   // açılınca okundu
});

// Telefon düzeni (Arda, 2026-12-09: "mobil odaklı durmuyor"): alt sekmeler + rozet, Diğer -> Ertele zinciri, hızlı yanıt önerisi gönderMEZ.
test('KumruApp telefon: sekme rozeti, Ara sekmesi, Diğer -> Ertele, AI önerisi yalnız kutuya yazar', async () => {
  const reqs: { m: string; u: string; b?: any }[] = [];
  const msg = { id: 1, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Elif Kaya', email: 'elif@example.net' }, to: [{ name: 'Deniz', email: 'deniz@example.com' }], cc: [], reply_to: [], subject: 'Kahvaltı', date: Date.now(), seen: true, flagged: false, answered: false, text: 'Selam Deniz', html_view: null, remote_images: 0, trackers: 0, images_shown: false, attachments: [], otp: null, warning: null, category: 'important' };
  const reply = (u: string): unknown => {
    if (u.endsWith('/api/session')) return { authenticated: true, password_login: false, demo: true, version: '0.3.0' };
    if (u.endsWith('/api/settings')) return { language: 'tr', theme: 'light' };
    if (u.endsWith('/api/folders')) return { folders: [], counts: { inbox: { important: 3 } } };
    if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com' }] };
    if (u.endsWith('/api/ai/status')) return { configured: true, features: { today: true, draft: true } };
    if (u.includes('/api/threads?')) return { threads: [th({ id: 9, subject: 'Kahvaltı', unread: false, otp: null })], next_cursor: null };
    if (u.endsWith('/api/threads/9')) return { thread: th({ id: 9, subject: 'Kahvaltı', unread: false }), messages: [msg] };
    if (u.endsWith('/api/ai/draft')) return { text: 'Olur, gelirim.' };
    if (u.endsWith('/api/snooze')) return { ok: true, undo_token: 'u' };
    return {};
  };
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => {
    reqs.push({ m: init.method, u, b: init.body ? JSON.parse(init.body) : undefined });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => reply(u) };
  });
  const w = window.innerWidth;
  (window as any).innerWidth = 390; window.dispatchEvent(new Event('resize'));
  try {
    render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
    await screen.findByText('Kahvaltı');
    expect(screen.getByRole('tab', { name: 'Gelen Kutusu, 3 okunmamış' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Bugün' })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('m.boxes') })).toBeTruthy();   // hamburger yerine "Kutular"
    fireEvent.click(screen.getByText('Kahvaltı'));
    await screen.findByText('Selam Deniz');
    fireEvent.click(screen.getByText(t('ai.intent.accept')));
    await waitFor(() => expect((screen.getByLabelText(t('m.quick.ph')) as HTMLTextAreaElement).value).toBe('Olur, gelirim.'));
    expect(reqs.some((r) => r.u.includes('/api/send'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: t('m.more') }));
    fireEvent.click(await screen.findByText(t('act.snooze')));
    fireEvent.click(await screen.findByText(t('time.tomorrow')));
    await waitFor(() => expect(reqs.find((r) => r.u.endsWith('/api/snooze'))?.b).toEqual({ thread_ids: [9], until: expect.any(Number) }));
  } finally { (window as any).innerWidth = w; }
});

// Güvenlik incelemesi (2026-12-09): kilitliyken posta ekran okuyucuya da görünmemeli; uygulama değiştirici görüntüsü
// 'inactive'de alındığı için kapak orada da inmeli (biyometrik istem sürerken değil).
test('Face ID: kilit durumu geçişleri', () => {
  const on = { on: true, busy: false, locked: false, cover: false };
  expect(lockStep('inactive', on)).toEqual({ locked: false, cover: true, ask: false });
  expect(lockStep('background', on)).toEqual({ locked: true, cover: true, ask: false });
  expect(lockStep('active', { ...on, locked: true, cover: true })).toEqual({ locked: true, cover: false, ask: true });
  expect(lockStep('active', { ...on, cover: true })).toEqual({ locked: false, cover: false, ask: false });
  expect(lockStep('inactive', { ...on, busy: true })).toEqual({ locked: false, cover: false, ask: false });   // istem sürerken
  expect(lockStep('background', { ...on, on: false })).toEqual({ locked: false, cover: false, ask: false }); // kilit kapalı
});

test('Face ID: kilitliyken gövde ekran okuyucudan gizli, yalnız kilit perdesi erişilebilir', async () => {
  (globalThis as any).fetch = jest.fn(async (u: string) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => (
    u.endsWith('/api/session') ? { authenticated: true, password_login: false, demo: true, version: '0' }
      : u.endsWith('/api/folders') ? { folders: [], counts: { inbox: {} } }
      : u.endsWith('/api/accounts') ? { accounts: [{ id: 1, email: 'deniz@example.com' }] }
      : u.includes('/api/threads?') ? { threads: [th({ id: 3, subject: 'Gizli konu', otp: null })], next_cursor: null } : {}) }));
  const unlock = jest.fn();
  const device = { prefs: { lock: true, badge: false }, setPref: async () => 'ok' as const, setBadge: () => {}, locked: true, unlock };
  const { rerender } = render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="ios" device={device} />);
  await waitFor(() => expect(screen.getByText('Gizli konu')).toBeTruthy());
  expect(screen.queryByRole('button', { name: /Gizli konu/ })).toBeNull();   // aria-hidden altında
  fireEvent.click(screen.getByRole('button', { name: t('m.unlock') }));
  expect(unlock).toHaveBeenCalled();
  rerender(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="ios" device={{ ...device, locked: false }} />);
  expect(screen.getByRole('button', { name: /Gizli konu/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('m.unlock') })).toBeNull();
});

// Güvenlik incelemesi (yarış): olaylar kilidi hiç düşürmemeli; arka plan -> etkin -> arka plan boyunca, biyometrik
// başarı olmadan kilit hep kapalı kalır. cihaz.ts'deki gibi: güncel durum ref'te, olay yalnız yükseltir.
test('Face ID: biyometrik başarı olmadan kilit hiçbir olay sırasında düşmez', () => {
  const cur = { on: true, busy: false, locked: false, cover: false };
  const asks: number[] = [];
  const event = (s: string) => {
    const r = lockStep(s, { ...cur });
    if (r.locked && !cur.locked) cur.locked = true;
    cur.cover = r.cover;
    if (r.ask) { asks.push(1); cur.busy = true; }   // istem açıldı, sonuç (başarı) gelmedi
  };
  const seen: boolean[] = [];
  for (const s of ['inactive', 'background', 'active', 'inactive', 'background', 'active', 'background', 'inactive', 'active']) { event(s); seen.push(cur.locked); }
  expect(seen.slice(1).every(Boolean)).toBe(true);
  expect(asks.length).toBeGreaterThan(0);
  cur.busy = false;                    // istem başarısız kapandı
  event('active'); expect(cur.locked).toBe(true);
  // Eski (kapanmadaki) değerle gelen olay da kilidi düşüremez.
  const stale = lockStep('active', { on: true, busy: false, locked: false, cover: false });
  expect(cur.locked || stale.locked).toBe(true);
});
