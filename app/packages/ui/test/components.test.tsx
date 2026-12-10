import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Row } from '../src/screens/MailList';
import { MailBody, allowLoad } from '../src/screens/MailBody';
import { KumruApp } from '../src/App';
import { lockStep, readPrefs } from '../src/screens/Mobile';
import { setLang, t } from '../src/i18n';
import { fmtSize, initials, freshOtp, openRouterCallback } from '../src/format';
import { copied } from './mocks/clipboard';
import { last as webview, navigate, opened } from './mocks/webview';
import type { Thread } from '../src/api';
import { Compose, ownPart } from '../src/screens/Compose';
import { act } from '@testing-library/react';
import { BackHandler, Platform } from 'react-native';
import { cached, forgetAll, ThreadAi, useThreadAi } from '../src/screens/Ai';
import { QuickReply } from '../src/screens/Mobile';
import { SettingsScreen, makeTheme } from '@kumru/ui-ayarlar';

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

// Codex Astra denetimi (2026-12-09): whitelist dışı şemalar (http, mailto, tel ...) kütüphane tarafından kararımız sorulmadan açılıyordu.
test('WebView entegrasyonu: her gezinme kararı allowLoad\'dan geçer; kendiliğinden yönlendirme dışarıda açılmaz', () => {
  opened.length = 0;
  render(<MailBody html="<p>x</p>" text="x" />);
  expect(navigate({ url: 'about:blank', isTopFrame: true, navigationType: 'other' })).toBe(true);
  for (const url of ['http://evil.example.com/', 'https://evil.example.com/', 'mailto:a@example.com', 'tel:+905551112233', 'intent://x#Intent;end'])
    expect(navigate({ url, isTopFrame: true, navigationType: 'other' })).toBe(false);   // tıklama yok: hiçbiri açılmaz
  expect(navigate({ url: 'https://example.com/', isTopFrame: false, navigationType: 'click' })).toBe(false);   // alt çerçeve
  expect(opened).toEqual([]);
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
    // Kişiden gelen posta (bildirim/kodlu postada hızlı yanıt gösterilmez).
    if (u.endsWith('/api/threads/9')) return { thread: th({ id: 9, subject: 'Kahvaltı', unread: false, category: 'important', otp: null }), messages: [msg] };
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

// AI görünürlüğü (Arda, 2026-12-09: "AI kullanıldığı belli olmuyor"): kapalıyken yerinde çağrı, açıkken kendiliğinden Bugün kartı,
// hata sessiz değil; konuşmada kod en üstte, AI çubuğundan tek dokunuşla özet.
function phoneApp(reply: (u: string, m: string) => unknown) {
  const reqs: { m: string; u: string }[] = [];
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => {
    reqs.push({ m: init.method, u });
    const r = reply(u, init.method);
    const err = r instanceof Error ? r as Error & { status: number; code: string } : null;
    return { ok: !err, status: err ? err.status : 200, headers: { get: () => null }, json: async () => (err ? { error: { code: err.code, message: err.message } } : r) };
  });
  return reqs;
}
const base = (u: string): unknown => {
  if (u.endsWith('/api/session')) return { authenticated: true, password_login: false, demo: false, version: '0.3.0' };
  if (u.endsWith('/api/settings')) return { language: 'tr', theme: 'light' };
  if (u.endsWith('/api/folders')) return { folders: [], counts: { inbox: { important: 1 } } };
  if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com' }] };
  if (u.includes('/api/threads?')) return { threads: [th({ id: 9, subject: 'Kahvaltı', unread: false, otp: null })], next_cursor: null };
  return undefined;
};
async function asPhone(run: () => Promise<void>) {
  const w = window.innerWidth;
  (window as any).innerWidth = 390; window.dispatchEvent(new Event('resize'));
  forgetAll();
  try { await run(); } finally { (window as any).innerWidth = w; }
}

test('AI kapalı: gelen kutusunda "Yapay zekâyı aç" kartı, dokununca Ayarlar > Yapay zekâ', () => asPhone(async () => {
  phoneApp((u) => base(u) ?? (u.endsWith('/api/ai/status') ? { configured: false, features: {} } : {}));
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
  await screen.findByText('Kahvaltı');
  expect(screen.getByText(t('ai.setup.t'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('ai.setup.go') }));
  expect(await screen.findByText(t('ai.provider'))).toBeTruthy();   // AI ayar sayfası açıldı
}));

test('AI açık: Bugün kartı kendiliğinden istenir; bütçe dolunca hata açıkça yazılır', () => asPhone(async () => {
  const reqs = phoneApp((u) => base(u) ?? (u.endsWith('/api/ai/status') ? { configured: true, features: { today: true } }
    : u.endsWith('/api/ai/today') ? Object.assign(new Error('limit'), { status: 409, code: 'ai_budget_exceeded' }) : {}));
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
  expect(await screen.findByText(t('err.ai_budget_exceeded'))).toBeTruthy();
  expect(reqs.filter((r) => r.u.endsWith('/api/ai/today'))).toHaveLength(1);
  expect(screen.getByRole('button', { name: t('ai.settings') })).toBeTruthy();
}));

test('konuşma: doğrulama kodu en üstte kopyalanır; AI çubuğundan Özetle maddeleri düz metin basar', () => asPhone(async () => {
  const msg = { id: 3, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Banka', email: 'b@banka.example.com' }, to: [{ name: 'Deniz', email: 'deniz@example.com' }], cc: [], reply_to: [], subject: 'Kod', date: Date.now(), seen: true, flagged: false, answered: false, text: 'Kodunuz 739201', html_view: null, remote_images: 0, trackers: 0, images_shown: false, attachments: [], otp: '739201', warning: null, category: 'notification' };
  phoneApp((u) => base(u) ?? (u.endsWith('/api/ai/status') ? { configured: true, features: { summary: true } }
    : u.endsWith('/api/threads/9') ? { thread: th({ id: 9, subject: 'Kahvaltı', unread: false }), messages: [msg] }
    : u.endsWith('/api/ai/summary') ? { points: ['<b>Kod</b> geldi.'], asked_of_you: null, truncated: false } : {}));
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
  fireEvent.click(await screen.findByText('Kahvaltı'));
  fireEvent.click(await screen.findByRole('button', { name: /739201/ }));
  await waitFor(() => expect(copied).toContain('739201'));
  fireEvent.click(screen.getByRole('button', { name: t('ai.summarize') }));
  expect(await screen.findByText('<b>Kod</b> geldi.')).toBeTruthy();   // HTML işlenmez, olduğu gibi metin
  expect(screen.queryByLabelText(t('m.quick.ph'))).toBeNull();   // kodlu/bildirim postasında hızlı yanıt yok
}));

// Codex Astra denetimi (2026-12-09): yazma ekranında veri kaybı yolları.
function fakeClient(o: Record<string, any> = {}) {
  const calls: { fn: string; args: any[] }[] = [];
  const rec = (fn: string, impl: (...a: any[]) => any) => (...args: any[]) => { calls.push({ fn, args }); return impl(...args); };
  const client: any = {
    saveDraft: rec('saveDraft', o.saveDraft || (async () => ({ id: 7 }))), deleteDraft: rec('deleteDraft', o.deleteDraft || (async () => ({ ok: true }))),
    send: rec('send', async () => ({ id: 1, send_at: 0, status: 'queued' })), prefill: async () => ({}),
  };
  return { client, calls };
}
const draft = { id: 5, updated_at: 1, account_id: 1, to: ['elif@example.net'], bcc: ['gizli@example.net'], subject: 'S', text: 'T', attachments: [3], forward_attachment_ids: [4] } as any;

test('yazma: taslak yeniden açılınca gizli alıcı, ekler ve iletilen ekler kayıtta ve gönderimde korunur', async () => {
  const { client, calls } = fakeClient();
  render(<Compose client={client} req={{ mode: 'new', draft }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={() => {}} onSent={() => {}} notify={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: t('send') }));
  await waitFor(() => expect(calls.find((c) => c.fn === 'send')).toBeTruthy());
  expect(calls.find((c) => c.fn === 'send')!.args[0]).toMatchObject({ bcc: ['gizli@example.net'], attachments: [3], forward_attachment_ids: [4], draft_id: 5 });
});

test('yazma: üst üste otomatik kayıtlar sıraya girer (ikinci kayıt ilk kaydın kimliğiyle PUT olur)', async () => {
  jest.useFakeTimers();
  try {
    let done: (v: { id: number }) => void = () => {};
    const { client, calls } = fakeClient({ saveDraft: () => new Promise((r) => { done = r; }) });
    render(<Compose client={client} req={{ mode: 'new' }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={() => {}} onSent={() => {}} notify={() => {}} />);
    fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: 'a' } });
    await act(async () => { jest.advanceTimersByTime(2100); });
    fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: 'ab' } });
    await act(async () => { jest.advanceTimersByTime(2100); });
    expect(calls.filter((c) => c.fn === 'saveDraft')).toHaveLength(1);   // ilki bitmeden ikinci POST yok
    const first = done;
    await act(async () => { first({ id: 7 }); });
    await act(async () => { jest.advanceTimersByTime(10); });
    const saves = calls.filter((c) => c.fn === 'saveDraft');
    expect(saves).toHaveLength(2);
    expect(saves[1].args[1]).toBe(7);
    expect(saves[1].args[0].text).toBe('ab');
  } finally { jest.useRealTimers(); }
});

test('OpenRouter dönüş adresi: şema dizi olsa da birincil şema (kumru) seçilir', () => {
  expect(openRouterCallback(['kumru', 'com.googleusercontent.apps.123'])).toBe('kumru://openrouter');
  expect(openRouterCallback('kumru')).toBe('kumru://openrouter');
  expect(openRouterCallback(undefined)).toBe('kumru://openrouter');
});

test('cihaz tercihi: dosyada; bozuk ya da okunamayan dosya kilitli, anahtarlık hatası tercihsiz kullanıcıyı kilitlemez', () => {
  const file = (v: string | null) => { const f = { v, get: () => f.v, set: (x: string) => { f.v = x; } }; return f; };
  const fail = () => { throw new Error('-34018'); };
  const off = { prefs: { lock: false, badge: false }, failed: false };
  expect(readPrefs(file('{"lock":true,"badge":true}'), fail)).toEqual({ prefs: { lock: true, badge: true }, failed: false });
  expect(readPrefs(file('{bozuk'), () => null).prefs.lock).toBe(true);
  expect(readPrefs({ get: fail, set: () => {} }, () => null)).toEqual({ prefs: { lock: true, badge: false }, failed: true });   // tercih açık + okunamaz: kapak
  // Anahtarlık hatası + tercih yok: kilit yok; dosyaya yazılmaz, taşıma sonra yeniden denenir.
  const empty = file(null);
  expect(readPrefs(empty, fail)).toEqual({ prefs: { lock: true, badge: false }, failed: true });   // gerçek cihaz: anahtarlık okunamaz -> kapak
  expect(readPrefs(empty, fail, true)).toEqual(off);   // demo/simülatör: kilitsiz
  expect(empty.v).toBeNull();
  // Hiç tercih yok: kilitsiz, varsayılan dosyaya yazılır (anahtarlığa bir daha bakılmaz).
  const fresh = file(null), never = jest.fn(() => null);
  expect(readPrefs(fresh, never)).toEqual(off);
  expect(fresh.v).toBe('{}');
  // Göç: eski sürümün güvenli depodaki tercihi bir kez dosyaya taşınır.
  const old = file(null), legacy = jest.fn(() => '{"lock":true,"badge":false}');
  expect(readPrefs(old, legacy).prefs.lock).toBe(true);
  expect(old.v).toBe('{"lock":true,"badge":false}');
  expect(readPrefs(old, legacy).prefs.lock).toBe(true);
  expect(legacy).toHaveBeenCalledTimes(1);
});

test('yazma: gönderirken bekleyen otomatik kayıt iptal edilir; gönderim düşerse sürdürülür', async () => {
  jest.useFakeTimers();
  try {
    let fail: (e: Error) => void = () => {};
    const { client, calls } = fakeClient();
    client.send = (...args: any[]) => { calls.push({ fn: 'send', args }); return new Promise((_, rej) => { fail = rej; }); };
    render(<Compose client={client} req={{ mode: 'new', draft }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={() => {}} onSent={() => {}} notify={() => {}} />);
    fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: 'yeni metin' } });
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    await act(async () => { jest.advanceTimersByTime(2100); });
    expect(calls.some((c) => c.fn === 'send')).toBe(true);
    expect(calls.filter((c) => c.fn === 'saveDraft')).toHaveLength(0);   // gönderim sürerken zamanlayıcı taslak yazmaz
    await act(async () => { fail(new Error('x')); });
    await act(async () => { jest.advanceTimersByTime(2100); });
    expect(calls.filter((c) => c.fn === 'saveDraft')).toHaveLength(1);   // gönderim düştü: otomatik kayıt sürer
  } finally { jest.useRealTimers(); }
});

test('yazma: taslaktaki remind_days kayıtta ve gönderimde korunur', async () => {
  jest.useFakeTimers();
  try {
    const { client, calls } = fakeClient();
    render(<Compose client={client} req={{ mode: 'new', draft: { ...draft, remind_days: 3 } }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={() => {}} onSent={() => {}} notify={() => {}} />);
    fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: 'yeni metin' } });
    await act(async () => { jest.advanceTimersByTime(2100); });
    expect(calls.find((c) => c.fn === 'saveDraft')!.args[0].remind_days).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: t('send') }));
    await act(async () => { jest.advanceTimersByTime(10); });
    expect(calls.find((c) => c.fn === 'send')!.args[0].remind_days).toBe(3);
  } finally { jest.useRealTimers(); }
});

test('yazma: taslak silinemezse hata gösterilir ve ekran açık kalır', async () => {
  const { client } = fakeClient({ deleteDraft: async () => { throw Object.assign(new Error('x'), { code: 'offline' }); } });
  const onClose = jest.fn(), notify = jest.fn();
  render(<Compose client={client} req={{ mode: 'new', draft }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onClose={onClose} onSent={() => {}} notify={notify} />);
  fireEvent.click(screen.getByRole('button', { name: t('compose.discard') }));
  await waitFor(() => expect(notify).toHaveBeenCalled());
  expect(onClose).not.toHaveBeenCalled();
});

test('Android geri tuşu: yazma ekranı önce taslağı kaydeder, sonra kapanır', () => asPhone(async () => {
  const os = Platform.OS; const handlers: (() => boolean)[] = [];
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_e: string, h: () => boolean) => { handlers.push(h); return { remove: () => { handlers.splice(handlers.indexOf(h), 1); } }; }) as any);
  (Platform as any).OS = 'android';
  try {
    const reqs = phoneApp((u, m) => base(u) ?? (u.endsWith('/api/ai/status') ? { configured: false, features: {} } : u.endsWith('/api/drafts') && m === 'POST' ? { id: 3 } : {}));
    render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="android" />);
    await screen.findByText('Kahvaltı');
    fireEvent.click(screen.getAllByRole('button', { name: t('compose') })[0]);
    fireEvent.change(await screen.findByLabelText(t('compose.body')), { target: { value: 'yarım kalan posta' } });
    await act(async () => { handlers[handlers.length - 1](); });
    await waitFor(() => expect(screen.queryByLabelText(t('compose.body'))).toBeNull());
    expect(reqs.some((r) => r.m === 'POST' && r.u.endsWith('/api/drafts'))).toBe(true);
  } finally { (Platform as any).OS = os; spy.mockRestore(); }
}));

test('yazma: AI yalnız alıntıdan önceki kısmı dönüştürür', () => {
  expect(ownPart('Merhaba\n\nDeniz\n\nElif yazdı:\n> Selam')).toBe('Merhaba\n\nDeniz');
  expect(ownPart('yalnız metin  ')).toBe('yalnız metin');
});

test('AI önbelleği: başarı yeniden ücretlendirilmez, hata önbellekte kalmaz', async () => {
  const ok = jest.fn(async () => 1);
  await cached('t1', 1000, ok); await cached('t1', 1000, ok);
  expect(ok).toHaveBeenCalledTimes(1);
  const bad = jest.fn(async () => { throw new Error('x'); });
  await cached('t2', 1000, bad).catch(() => {}); await new Promise((r) => setTimeout(r)); await cached('t2', 1000, bad).catch(() => {});
  expect(bad).toHaveBeenCalledTimes(2);
});

test('Ayarlar yığını: alt ayar ayrı ekran olarak itilir, geri ile kapanır', async () => {
  let pages: { id: string }[] = []; let pop: (id: string) => void = () => {};
  const api = { get: async (p: string) => (p === '/api/settings' ? { theme: 'auto', language: 'tr' } : p === '/api/accounts' ? { accounts: [{ id: 1, email: 'deniz@example.com', provider: 'gmail', status: { state: 'connected' } }] } : {}), post: async () => ({}), patch: async () => ({}), del: async () => ({}) };
  const { rerender } = render(<SettingsScreen api={api} theme={makeTheme('light')} t={(k, v) => t(k, v)} renderStack={(p, pp) => { pages = p; pop = pp; return <>{p.map((x) => <div key={x.id}>{x.node}</div>)}</>; }} />);
  fireEvent.click(await screen.findByRole('button', { name: t('set.look') }));
  await waitFor(() => expect(pages.map((p) => p.id)).toEqual(['set-0-root', 'set-1-look']));
  expect(screen.getByText('Gmail · ' + t('acc.st.connected'))).toBeTruthy();
  pop('set-1-look');
  await waitFor(() => expect(pages).toHaveLength(1));
  rerender(<></>);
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

// Codex Astra 2. tur (2026-12-09)
const aiCompose = (client: any, over: Record<string, any> = {}, ai: any = { on: false, f: {}, setup: jest.fn() }) => {
  const props = { onClose: jest.fn(), notify: jest.fn(), ...over };
  render(<Compose client={client} req={{ mode: 'new', draft }} accounts={[{ id: 1, email: 'deniz@example.com' }]} onSent={() => {}} ai={ai} {...props} />);
  return { ...props, ai };
};

test('yazma: AI kurulumuna gitmeden önceki kayıt düşerse ekran kapanmaz, kurulum açılmaz', async () => {
  const { client } = fakeClient({ saveDraft: async () => { throw new Error('x'); } });
  const p = aiCompose(client);
  fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: 'kaybolmasın' } });
  fireEvent.click(screen.getByRole('button', { name: t('rw.ai') }));
  fireEvent.click(screen.getByRole('button', { name: t('ai.setup.go') }));
  await waitFor(() => expect(p.notify).toHaveBeenCalled());
  expect(p.ai.setup).not.toHaveBeenCalled();
  expect(p.onClose).not.toHaveBeenCalled();
  expect((screen.getByLabelText(t('compose.body')) as HTMLTextAreaElement).value).toBe('kaybolmasın');
});

test('yazma: AI önizlemesi beklerken kullanıcı metni değiştiyse alıntıdaki aynı ifade değiştirilmez', async () => {
  const { client } = fakeClient();
  client.aiRewrite = async () => ({ text: 'Merhaba, nasılsınız' });
  const d = { ...draft, text: 'selam nasılsın\n\nElif yazdı:\n> selam nasılsın' };
  const p = aiCompose(client, { req: { mode: 'new', draft: d } }, { on: true, f: { rewrite: true }, setup: jest.fn() });
  fireEvent.click(screen.getByRole('button', { name: t('rw.ai') }));
  fireEvent.click(screen.getByRole('button', { name: t('rw.formal') }));
  await screen.findByText('Merhaba, nasılsınız');
  const edited = 'bambaşka\n\nElif yazdı:\n> selam nasılsın';
  fireEvent.change(screen.getByLabelText(t('compose.body')), { target: { value: edited } });
  fireEvent.click(screen.getByRole('button', { name: t('rw.apply') }));
  expect((screen.getByLabelText(t('compose.body')) as HTMLTextAreaElement).value).toBe(edited);
  expect(p.notify).toHaveBeenCalledWith(t('rw.moved'));
});

test('AI ayarı kısayolu tek seferlik: Ayarlar sonradan açılınca kökte açılır', () => asPhone(async () => {
  phoneApp((u) => base(u) ?? (u.endsWith('/api/ai/status') ? { configured: false, features: {} } : {}));
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9', token: 'k' }} platform="ios" />);
  await screen.findByText('Kahvaltı');
  fireEvent.click(screen.getByRole('button', { name: t('ai.setup.go') }));
  expect(await screen.findByText(t('ai.provider'))).toBeTruthy();
  fireEvent.click(screen.getAllByRole('tab')[0]);
  await waitFor(() => expect(screen.queryByText(t('ai.provider'))).toBeNull());
  fireEvent.click(screen.getAllByRole('tab').find((x) => x.getAttribute('aria-label') === t('m.settings') || /Ayarlar|Settings/.test(x.textContent || ''))!);
  expect(await screen.findByText(t('set.look'))).toBeTruthy();   // kök sayfa
  expect(screen.queryByText(t('ai.provider'))).toBeNull();
}));

const msgFor = (id: number) => ({ id, from: { name: 'Elif', email: 'e@example.net' }, text: 'merhaba', attachments: [] }) as any;
function trHost(client: any, m: any) {
  const ai = { on: true, f: { translate: true }, setup: () => {} } as any;
  const Host = () => {
    const st = useThreadAi([m], ai);
    React.useEffect(() => { st.setTr(true); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    return <ThreadAi client={client} th={{ id: 1 } as any} messages={[m]} ai={ai} state={st} />;
  };
  return render(<Host />);
}

test('AI önbelleği: çeviri anahtarı hedef dili içerir (dil değişince yeniden istenir)', async () => {
  forgetAll();
  const client: any = { aiTranslate: jest.fn(async () => ({ text: 'çeviri', language: 'x', truncated: false })) };
  try {
    setLang('tr'); const a = trHost(client, msgFor(41)); await screen.findByText('çeviri'); a.unmount();
    setLang('en'); const b = trHost(client, msgFor(41)); await waitFor(() => expect(client.aiTranslate).toHaveBeenCalledTimes(2)); b.unmount();
  } finally { setLang('tr'); }
});

test('AI önbelleği: istemci (motor/oturum) başına ayrıdır', async () => {
  forgetAll();
  const mk = () => ({ aiTranslate: jest.fn(async () => ({ text: 'çeviri', language: 'x', truncated: false })) }) as any;
  const c1 = mk(), c2 = mk();
  const a = trHost(c1, msgFor(42)); await screen.findByText('çeviri'); a.unmount();
  const b = trHost(c2, msgFor(42)); await waitFor(() => expect(c2.aiTranslate).toHaveBeenCalledTimes(1)); b.unmount();
  expect(c1.aiTranslate).toHaveBeenCalledTimes(1);
});

test('yanıt önerileri: Yeniden dene yalnız başarısızı yeniden ister', async () => {
  forgetAll();
  let declineFails = true;
  const aiDraft = jest.fn(async (_id: number, k: string) => { if (k === 'decline' && declineFails) throw Object.assign(new Error('x'), { code: 'offline' }); return { text: `yanıt ${k}` }; });
  render(<QuickReply client={{ aiDraft } as any} last={msgFor(43)} aiDraft auto onSent={() => {}} notify={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: t('retry') }));
  declineFails = false;
  await waitFor(() => expect(aiDraft.mock.calls.filter((c) => c[1] === 'decline')).toHaveLength(2));
  expect(aiDraft.mock.calls.filter((c) => c[1] === 'accept')).toHaveLength(1);
  expect(aiDraft.mock.calls.filter((c) => c[1] === 'later')).toHaveLength(1);
});

test('rozet: simge rozeti motorun counts.badge sayısını kullanır (Önemli sekmesi sayısını değil)', async () => {
  (globalThis as any).fetch = jest.fn(async (u: string) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => (
    u.endsWith('/api/session') ? { authenticated: true, password_login: false, demo: true, version: '0' }
      : u.endsWith('/api/folders') ? { folders: [], counts: { inbox: { important: 4 }, unread: 9, badge: 2 } }
      : u.endsWith('/api/accounts') ? { accounts: [{ id: 1, email: 'deniz@example.com' }] }
      : u.includes('/api/threads?') ? { threads: [], next_cursor: null } : {}) }));
  const setBadge = jest.fn();
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="ios" device={{ prefs: { lock: false, badge: true }, setPref: async () => 'ok' as const, setBadge, locked: false, unlock: () => {} }} />);
  await waitFor(() => expect(setBadge).toHaveBeenLastCalledWith(2));
});
