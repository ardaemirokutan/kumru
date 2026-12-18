// Motor istemcisi: docs/API.md tek sözleşme. Motor (Rust core ya da Node) 127.0.0.1'de çalışır.
// Kimlik (API.md §2): açılış anahtarı (engine.token) bir kez POST /api/login ile oturum çerezine çevrilir.
// Değiştirici isteklerde Origin başlığı motorun kendi kökeni olmalı; RN fetch bunu kendiliğinden eklemez, biz ekleriz.
// Tarayıcıda (yalnız dev-web) Origin ve Cookie yasak başlıktır: tarayıcı kendisi koyar, set-cookie okunamaz, sorun değil.
import { lang } from './i18n';

export type Addr = { name: string; email: string };
export type Category = 'important' | 'other' | 'newsletter' | 'notification' | 'invoice' | 'school';
export type Otp = { code: string; message_id: number; date: number } | null;
export type Thread = {
  id: number; account_id: number; subject: string; snippet: string; participants: Addr[];
  count: number; unread: boolean; flagged: boolean; has_attachments: boolean; date: number; sort_date: number;
  category: Category | null; needs_reply: boolean; snoozed_until: number | null; woke: boolean;
  folder_roles: string[]; muted: boolean; reminded: boolean; otp: Otp;
  vip?: boolean; // v0.7: konuşmada önemli göndericiden posta var
};
export type Attachment = { id: number; filename: string; mime: string; size: number; inline: boolean; url: string; state?: 'ready' | 'remote' };
// Takvim daveti özeti (API.md §7). attendee_list/uid/sequence v0.7.
export type CalTime = { date: string; time?: string; all_day: boolean; utc?: boolean; tzid?: string | null; epoch?: number };
export type Calendar = {
  summary: string; location: string | null; start: CalTime; end: CalTime | null; organizer: Addr | null; attendees: number;
  attendee_list?: (Addr & { status: string })[]; uid?: string | null; sequence?: number; method: string | null; cancelled: boolean;
} | null;
/** Kişi kartı (API.md §9, v0.7). */
export type Contact = { email: string; name: string; vip: boolean; sender_status: 'accepted' | 'blocked' | null; images: boolean; received: number; sent: number; first_date: number | null; last_received: number | null; last_sent: number | null };
export type Warning = { level: 'danger' | 'warning'; reasons: string[]; claimed?: string | null } | null;
export type Message = {
  id: number; account_id: number; folder_id: number; folder_role: string | null;
  from: Addr; to: Addr[]; cc: Addr[]; reply_to: Addr[]; subject: string; date: number;
  seen: boolean; flagged: boolean; answered: boolean; text: string; html_view: string | null;
  remote_images: number; trackers: number; images_shown: boolean; attachments: Attachment[];
  otp: string | null; warning: Warning; category: Category | null; calendar?: Calendar;
  // §7: liste postasının çıkış bilgisi ve göndericinin screener/engel durumu.
  list_unsubscribe?: { one_click: boolean; url: string | null; mailto: { to: string } | null } | null; sender_status?: 'accepted' | 'blocked' | null;
};
/** Kayıtlı arama ("Görünüm", API.md §17.5). */
export type SavedSearch = { id: number; name: string; query: string };
export type Folder = { id: number; account_id: number; path: string; name: string; role: string | null; synced: boolean; total: number; unread: number };
export type Counts = { inbox: Partial<Record<Category, number>>; screener?: number; snoozed?: number; starred?: number; outbox?: number; drafts?: number; unread?: number; badge?: number };
export type Account = { id: number; email: string; name?: string; school_suggestion?: string | null; status?: { state?: string; error?: { code: string; message: string } | null; last_sync?: number | null } };
export type Session = { authenticated: boolean; password_login: boolean; demo: boolean; version: string };
export type Draft = { id: number; updated_at: number; account_id?: number; to?: (string | Addr)[]; cc?: (string | Addr)[]; bcc?: (string | Addr)[]; subject?: string; text?: string; reply_to_message_id?: number; attachments?: number[]; forward_attachment_ids?: number[]; remind_days?: number };
export type ComposeBody = {
  account_id?: number; to: (string | Addr)[]; cc?: (string | Addr)[]; bcc?: (string | Addr)[];
  subject: string; text: string; reply_to_message_id?: number; forward_attachment_ids?: number[]; attachments?: number[]; remind_days?: number;
};
export type Prefill = ComposeBody & { signature?: string; forward_attachments?: { id: number; filename: string; size: number }[] };
export type AiToday = { empty: boolean; summary?: string; items: { text: string; kind: 'waiting' | 'date' | 'important'; group?: 'reply' | 'important' | 'info'; thread_id: number; message_id?: number; subject?: string; from?: Addr; date?: number }[] };
// sources (v0.6): maddenin postadaki birebir dayanağı; point 1'den sayar, offset postanın text alanında (UTF-16).
export type AiSource = { point: number; message_id: number; quote: string; offset: number };
export type AiSummary = { points: string[]; asked_of_you: string | null; truncated: boolean; sources?: AiSource[] };
export type SearchFilter = { key: string; value: string };
export type AiAnswer = { answer: string | null; no_results: boolean; sources: { message_id: number; thread_id: number; subject: string; from: Addr; date: number }[] };
export type ListParams = { box?: string; folder_id?: number; account_id?: number; tab?: string; q?: string; limit?: number; cursor?: string | null; sort?: 'date' | 'relevance' };

export class ApiError extends Error {
  status: number; code: string; body: Record<string, unknown>;
  constructor(status: number, code: string, message?: string, body?: Record<string, unknown>) {
    super(message || code); this.status = status; this.code = code; this.body = body || {};
  }
}

export const qs = (o: Record<string, unknown>): string =>
  Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');

type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; status: number; headers: { get(n: string): string | null }; json(): Promise<unknown> }>;

export class KumruClient {
  readonly base: string;
  private origin: string;
  private cookie: string | null = null;
  private token?: string;
  private fetchFn: FetchLike;
  onUnauthorized?: () => void;

  constructor(engine: { baseUrl: string; token?: string }, fetchFn?: FetchLike) {
    this.base = engine.baseUrl.replace(/\/+$/, '');
    const m = /^https?:\/\/[^/]+/i.exec(this.base);
    this.origin = m ? m[0] : '';
    this.token = engine.token;
    this.fetchFn = fetchFn || ((u, i) => fetch(u, i as RequestInit) as never);
  }

  url(path: string): string { return /^https?:/i.test(path) ? path : this.base + path; }

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.origin && method !== 'GET') headers.Origin = this.origin;
    if (this.cookie) headers.Cookie = this.cookie;
    let res;
    try {
      res = await this.fetchFn(this.url(path), { method, headers, credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body) });
    } catch { throw new ApiError(0, 'offline', ''); }
    const sc = res.headers.get('set-cookie');
    const c = sc && /kumru_session=[^;,\s]*/.exec(sc);
    if (c) this.cookie = c[0].endsWith('=') ? null : c[0];
    let data: any = null;
    try { data = await res.json(); } catch { /* gövde yok */ }
    if (!res.ok) {
      const e = data?.error || {};
      if (res.status === 401 && e.code === 'unauthorized') this.onUnauthorized?.();
      throw new ApiError(res.status, e.code || 'internal', e.message, e);
    }
    return data as T;
  }

  // Açılış: anahtar varsa bir kez girişte kullanılır (tek kullanımlık; yeniden açılışta 401 dönmesi olağan, çerez zaten vardır).
  async start(): Promise<Session> {
    if (this.token) {
      const key = this.token; this.token = undefined;
      try { await this.request('POST', '/api/login', { key }); } catch (e) { if (!(e instanceof ApiError) || e.code !== 'bad_credentials') throw e; }
    }
    return this.request<Session>('GET', '/api/session');
  }
  login(password: string) { return this.request('POST', '/api/login', { password }); }

  folders() { return this.request<{ folders: Folder[]; counts: Counts }>('GET', '/api/folders'); }
  accounts() { return this.request<{ accounts: Account[] }>('GET', '/api/accounts'); }
  threads(p: ListParams) { return this.request<{ threads: Thread[]; next_cursor: string | null }>('GET', `/api/threads?${qs(p)}`); }
  // Arama (API.md §6, v0.6): uygulanan süzgeçler (filters) ve vurgulanacak metin parçaları (terms) da döner.
  search(p: ListParams) { return this.request<{ threads: Thread[]; next_cursor: string | null; filters?: SearchFilter[]; terms?: string[] }>('GET', `/api/search?${qs(p)}`); }
  thread(id: number, images = false) { return this.request<{ thread: Thread; messages: Message[]; auto_summary?: boolean }>('GET', `/api/threads/${id}${images ? '?images=1' : ''}`); }
  act(action: string, ids: { thread_ids?: number[]; message_ids?: number[] }) {
    return this.request<{ ok: true; affected: number; undo_token: string }>('POST', '/api/actions', { action, ...ids });
  }
  // "Listenin tamamını seç" (API.md §8, v0.7): more true ise kalanlar için next_cursor opts.cursor olarak verilip yeniden çağrılır.
  // opts.folder_id: 'move' hedefi (query.folder_id kaynak klasördür).
  actQuery(action: string, query: Omit<ListParams, 'limit' | 'cursor' | 'sort'>, opts: { folder_id?: number; cursor?: string | null } = {}) {
    return this.request<{ ok: true; affected: number; undo_token: string | null; more: boolean; next_cursor: string | null }>('POST', '/api/actions', { action, query, ...opts });
  }
  // Alıcı önerisi (§9) ve kişi kartı (v0.7).
  contacts(q: string, limit = 8) { return this.request<{ contacts: Addr[] }>('GET', `/api/contacts?${qs({ q, limit })}`); }
  contact(email: string) { return this.request<{ contact: Contact }>('GET', `/api/contacts/${encodeURIComponent(email)}`); }
  // Önemli göndericiler (v0.7): listenin tamamı yazılır.
  setVipSenders(emails: string[]) { return this.request<{ vip_senders: string[] }>('PATCH', '/api/settings', { vip_senders: emails }); }
  // Davete yanıt (§7, v0.7): olağan geri alma süresiyle kuyruğa girer; geri almak için cancelSend(outbox_id).
  respondInvite(messageId: number, response: 'accepted' | 'tentative' | 'declined') {
    return this.request<{ ok: true; response: string; outbox_id: number; to: string; subject: string; send_at: number }>('POST', '/api/calendar/respond', { message_id: messageId, response });
  }
  move(threadIds: number[], folderId: number) {
    return this.request<{ ok: true; undo_token: string }>('POST', '/api/actions', { action: 'move', thread_ids: threadIds, folder_id: folderId });
  }
  snooze(threadIds: number[], until: number | null) { return this.request<{ ok: true; undo_token: string }>('POST', '/api/snooze', { thread_ids: threadIds, until }); }
  // Yalnız öneri: dönen metin kutuya yazılır, hiçbir şey gönderilmez (API.md §13).
  // AI çıktısı arayüz dilinde (posta İngilizce olsa bile): her istekte language gönderilir.
  aiDraft(messageId: number, intent: 'accept' | 'decline' | 'later') { return this.request<{ text: string }>('POST', '/api/ai/draft', { message_id: messageId, intent, language: lang() }); }
  // AI uçları (API.md §13). Hepsi yalnız okur/öneri döner; çıktı düz metin basılır, hiçbir şey kendiliğinden uygulanmaz.
  aiToday() { return this.request<AiToday>('POST', '/api/ai/today', { tz: new Date().getTimezoneOffset(), language: lang() }); }
  aiSummary(threadId: number) { return this.request<AiSummary>('POST', '/api/ai/summary', { thread_id: threadId, language: lang() }); }
  aiTranslate(messageId: number) { return this.request<{ text: string; language: string; truncated: boolean }>('POST', '/api/ai/translate', { message_id: messageId, language: lang() }); }
  aiAsk(question: string) { return this.request<AiAnswer>('POST', '/api/ai/ask', { question, language: lang() }); }
  aiRewrite(text: string, mode: 'fix' | 'shorten' | 'formal' | 'friendly') { return this.request<{ text: string }>('POST', '/api/ai/rewrite', { text, mode }); }
  undo(token: string) { return this.request('POST', '/api/undo', { token }); }
  allowImages(email: string) { return this.request('POST', '/api/senders/images', { email, show_images: true }); }
  settings() { return this.request<{ language?: string; theme?: string; undo_send_seconds?: number; school_domains?: string[]; vip_senders?: string[] }>('GET', '/api/settings'); }
  prefill(mode: 'reply' | 'reply_all' | 'forward', messageId: number) {
    return this.request<Prefill>('GET', `/api/compose/prefill?${qs({ mode, message_id: messageId, tz: new Date().getTimezoneOffset() })}`);
  }
  drafts() { return this.request<{ drafts: Draft[] }>('GET', '/api/drafts'); }
  saveDraft(body: Partial<ComposeBody>, id?: number | null) {
    return this.request<{ id: number }>(id ? 'PUT' : 'POST', id ? `/api/drafts/${id}` : '/api/drafts', body);
  }
  deleteDraft(id: number) { return this.request('DELETE', `/api/drafts/${id}`); }
  send(body: ComposeBody & { draft_id?: number; send_at?: number }) {
    return this.request<{ id: number; send_at: number; status: string }>('POST', '/api/send', body);
  }
  cancelSend(id: number) { return this.request<{ ok: true; draft_id: number }>('DELETE', `/api/outbox/${id}`); }
}
