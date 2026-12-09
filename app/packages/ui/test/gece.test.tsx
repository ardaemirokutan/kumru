// Gece turu (2026-12-10): çeviri şeridi, AI gizlilik bilgisi, klavye kısayolları, boş/hata/çevrimdışı durumları.
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { KumruApp } from '../src/App';
import { setLang, t } from '../src/i18n';
import { detectLang } from '../src/detect';
import { keyAct } from '../src/keys';
import { forgetAll, ThreadAi, useThreadAi } from '../src/screens/Ai';
import type { Thread } from '../src/api';

beforeAll(() => { setLang('tr'); });
beforeEach(() => { forgetAll(); });

test('dil kestirimi: İngilizce, Türkçe, Almanca; kısa metinde karar yok', () => {
  expect(detectLang('Hi Deniz, thanks for the update. Please send me the report by Friday if you can, and let us know about the meeting.')).toBe('en');
  expect(detectLang('Merhaba Deniz, toplantı için teşekkürler. Raporu cuma gününe kadar gönderebilir misin? Bir de sunum var.')).toBe('tr');
  expect(detectLang('Hallo Deniz, vielen Dank für die Nachricht. Wir haben die Unterlagen bekommen und sie ist nicht zu spät.')).toBe('de');
  expect(detectLang('Привет, как дела? Мы получили документы и скоро ответим тебе.')).toBe('ru');
  expect(detectLang('OK')).toBeNull();
});

test('kısayol eşlemesi: metin alanında yalnız Esc; Ctrl/Cmd ile basılanlar sistemin', () => {
  expect(keyAct({ key: 'j' }, false)).toBe('next');
  expect(keyAct({ key: '#' }, false)).toBe('trash');
  expect(keyAct({ key: 'j' }, true)).toBeNull();
  expect(keyAct({ key: 'Escape' }, true)).toBe('close');
  expect(keyAct({ key: 'c', metaKey: true }, false)).toBeNull();
  expect(keyAct({ key: 'x' }, false)).toBeNull();
});

const enMsg = { id: 51, from: { name: 'Sam', email: 'sam@example.org' }, text: 'Hi Deniz, thanks for the update. Please send me the report by Friday if you can, and let us know about the meeting.', attachments: [] } as any;
function trApp(client: any, ai: any) {
  const Host = () => { const st = useThreadAi([enMsg], ai); return <ThreadAi client={client} th={{ id: 1 } as any} messages={[enMsg]} ai={ai} state={st} />; };
  return render(<Host />);
}

test('çeviri şeridi: yabancı posta için "Bu posta İngilizce · Çevir"; çeviri, sağlayıcı bilgisi ve orijinale geçiş', async () => {
  const client: any = { aiTranslate: jest.fn(async () => ({ text: 'Selam Deniz, güncelleme için teşekkürler.', language: 'tr', truncated: false })) };
  trApp(client, { on: true, f: { translate: true }, setup: () => {}, provider: 'anthropic', local: false });
  expect(screen.getByText(t('tr.strip', { lang: t('lang.en') }))).toBeTruthy();
  expect(client.aiTranslate).not.toHaveBeenCalled();   // kendiliğinden gönderilmez
  fireEvent.click(screen.getByRole('button', { name: t('tr.show') }));
  expect(await screen.findByText('Selam Deniz, güncelleme için teşekkürler.')).toBeTruthy();
  expect(screen.getByText(t('ai.sent', { p: 'Anthropic' }))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('tr.orig') }));
  expect(screen.queryByText('Selam Deniz, güncelleme için teşekkürler.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: t('tr.again') }));
  expect(await screen.findByText('Selam Deniz, güncelleme için teşekkürler.')).toBeTruthy();
  expect(client.aiTranslate).toHaveBeenCalledTimes(1);   // geri dönmek yeniden ücretlendirmez
  expect(client.aiTranslate).toHaveBeenCalledWith(51);
});

test('çeviri boş dönerse açık hata + yeniden dene; yerel modelde "dışarı gitmedi"', async () => {
  let n = 0;
  const client: any = { aiTranslate: jest.fn(async () => (++n === 1 ? { text: '  ', language: 'tr', truncated: false } : { text: 'Tamam.', language: 'tr', truncated: false })) };
  trApp(client, { on: true, f: { translate: true }, setup: () => {}, provider: 'ollama', local: true });
  fireEvent.click(screen.getByRole('button', { name: t('tr.show') }));
  expect(await screen.findByText(t('err.tr_empty'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('retry') }));
  expect(await screen.findByText('Tamam.')).toBeTruthy();
  expect(screen.getByText(t('ai.sent.local'))).toBeTruthy();
});

test('çeviri özelliği kapalıysa şerit yok', () => {
  trApp({ aiTranslate: jest.fn() }, { on: true, f: { summary: true }, setup: () => {} });
  expect(screen.queryByText(t('tr.strip', { lang: t('lang.en') }))).toBeNull();
});

// Masaüstü/iPad (jsdom genişliği 1024: liste + okuma) ve sahte motor.
const th = (o: Partial<Thread>): Thread => ({
  id: 1, account_id: 1, subject: 'S', snippet: '', participants: [{ name: 'Elif', email: 'elif@example.net' }], count: 1, unread: false, flagged: false,
  has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'important', needs_reply: false, snoozed_until: null, woke: false,
  folder_roles: ['inbox'], muted: false, reminded: false, otp: null, ...o,
});
const msg = (id: number, text: string) => ({ id, account_id: 1, folder_id: 1, folder_role: 'inbox', from: { name: 'Elif', email: 'elif@example.net' }, to: [], cc: [], reply_to: [], subject: 'S', date: Date.now(), seen: true, flagged: false, answered: false, text, html_view: null, remote_images: 0, trackers: 0, images_shown: false, attachments: [], otp: null, warning: null, category: 'important' });
function engine(over: (u: string, m: string) => unknown) {
  const reqs: { m: string; u: string; b?: any }[] = [];
  (globalThis as any).fetch = jest.fn(async (u: string, init: any) => {
    reqs.push({ m: init.method, u, b: init.body ? JSON.parse(init.body) : undefined });
    const r = over(u, init.method) ?? base(u, init.method);
    const err = r instanceof Error ? r as Error & { status: number; code: string } : null;
    return { ok: !err, status: err ? err.status : 200, headers: { get: () => null }, json: async () => (err ? { error: { code: err.code, message: err.message } } : r) };
  });
  return reqs;
}
function base(u: string, m: string): unknown {
  if (u.endsWith('/api/session')) return { authenticated: true, password_login: false, demo: false, version: '0.3.0' };
  if (u.endsWith('/api/settings')) return { language: 'tr', theme: 'light' };
  if (u.endsWith('/api/folders')) return { folders: [], counts: { inbox: {} } };
  if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com', status: { state: 'connected', last_sync: 1 } }] };
  if (u.endsWith('/api/ai/status')) return { configured: false, features: {} };
  if (u.endsWith('/api/actions') && m === 'POST') return { ok: true, affected: 1, undo_token: 'x' };
  if (u.includes('/api/compose/prefill')) return { to: [], subject: 'Re: S', text: '' };
  if (u.endsWith('/api/drafts')) return { drafts: [] };
  return {};
}
const key = (k: string) => act(() => { fireEvent.keyDown(document.body, { key: k }); });

test('klavye: j sonraki konuşmayı açar, e arşivler, c yeni posta, Esc kapatır; yazı alanındayken harfler yazıya gider', async () => {
  const reqs = engine((u) => {
    if (u.includes('/api/threads?')) return { threads: [th({ id: 1, subject: 'Birinci' }), th({ id: 2, subject: 'İkinci' })], next_cursor: null };
    if (/\/api\/threads\/\d+$/.test(u)) { const id = Number(u.split('/').pop()); return { thread: th({ id, subject: id === 1 ? 'Birinci' : 'İkinci' }), messages: [msg(id * 10, `gövde ${id}`)] }; }
    return undefined;
  });
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="macos" />);
  await screen.findByText('Birinci');
  key('j');
  expect(await screen.findByText('gövde 1')).toBeTruthy();
  key('j');
  expect(await screen.findByText('gövde 2')).toBeTruthy();
  key('k');
  expect(await screen.findByText('gövde 1')).toBeTruthy();
  key('e');
  await waitFor(() => expect(reqs.some((r) => r.u.endsWith('/api/actions') && r.b?.action === 'archive' && r.b.thread_ids[0] === 1)).toBe(true));
  // Arama kutusuna odak: harfler kısayol değil, yazı.
  key('/');
  const box = await screen.findByLabelText(t('search'));
  await waitFor(() => expect(document.activeElement).toBe(box));
  const before = reqs.length;
  act(() => { fireEvent.keyDown(box, { key: 'c' }); });
  expect(screen.queryByLabelText(t('compose.to'), { exact: false })).toBeNull();
  expect(reqs.length).toBe(before);
  (box as HTMLElement).blur();
  key('c');
  expect(await screen.findByRole('button', { name: t('send') })).toBeTruthy();
  key('Escape');
  await waitFor(() => expect(screen.queryByRole('button', { name: t('send') })).toBeNull());
});

test('boş durumlar: gelen kutusu "her şey okundu" / ilk eşitleme; sonuçsuz arama önerisi ve temizle', async () => {
  let accState = 'syncing';
  engine((u) => {
    if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com', status: { state: accState, last_sync: accState === 'syncing' ? null : 1 } }] };
    if (u.includes('/api/threads?') || u.includes('/api/search?')) return { threads: [], next_cursor: null };
    return undefined;
  });
  const v = render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="macos" />);
  expect(await screen.findByText(t('empty.first.t'))).toBeTruthy();
  v.unmount();
  accState = 'connected';
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="macos" />);
  expect(await screen.findByText(t('empty.inbox.done.t'))).toBeTruthy();
  fireEvent.change(screen.getByLabelText(t('search')), { target: { value: 'kargo' } });
  expect(await screen.findByText(t('empty.search.q', { q: 'kargo' }), undefined, { timeout: 2000 })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('search.clear') }));
  expect(await screen.findByText(t('empty.inbox.done.t'))).toBeTruthy();
});

test('hata ve çevrimdışı: liste yüklenemezse Yeniden dene; hesap çevrimdışıysa şerit', async () => {
  let fail = true;
  engine((u) => {
    if (u.endsWith('/api/accounts')) return { accounts: [{ id: 1, email: 'deniz@example.com', status: { state: 'offline', last_sync: 1 } }] };
    if (u.includes('/api/threads?')) return fail ? Object.assign(new Error('x'), { status: 500, code: 'internal' }) : { threads: [th({ id: 3, subject: 'Geldi' })], next_cursor: null };
    return undefined;
  });
  render(<KumruApp engine={{ baseUrl: 'http://127.0.0.1:9' }} platform="macos" />);
  expect(await screen.findByText(t('list.error'))).toBeTruthy();
  expect(screen.getByText(t('offline.strip'))).toBeTruthy();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: t('retry') }));
  expect(await screen.findByText('Geldi')).toBeTruthy();
});
