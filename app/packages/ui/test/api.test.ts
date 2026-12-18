import { KumruClient, ApiError, qs } from '../src/api';

type Call = { url: string; init: any };
function fakeFetch(responses: Array<{ status?: number; body?: unknown; cookie?: string }>) {
  const calls: Call[] = [];
  const fn = async (url: string, init?: any) => {
    calls.push({ url, init });
    const r = responses.shift() || { body: {} };
    return {
      ok: (r.status || 200) < 400, status: r.status || 200,
      headers: { get: (n: string) => (n === 'set-cookie' ? r.cookie || null : null) },
      json: async () => r.body,
    };
  };
  return { fn, calls };
}

test('açılış anahtarıyla giriş yapar, çerezi saklar ve sonraki isteklerde gönderir', async () => {
  const { fn, calls } = fakeFetch([
    { body: { ok: true }, cookie: 'kumru_session=123.abc; Path=/; HttpOnly; SameSite=Strict' },
    { body: { authenticated: true, password_login: false, demo: true, version: '0.3.0' } },
  ]);
  const c = new KumruClient({ baseUrl: 'http://127.0.0.1:7878/', token: 'k1' }, fn);
  const s = await c.start();
  expect(s.authenticated).toBe(true);
  expect(calls[0].url).toBe('http://127.0.0.1:7878/api/login');
  expect(JSON.parse(calls[0].init.body)).toEqual({ key: 'k1' });
  expect(calls[0].init.headers.Origin).toBe('http://127.0.0.1:7878');
  expect(calls[1].init.headers.Cookie).toBe('kumru_session=123.abc');
  expect(calls[1].init.headers.Origin).toBeUndefined();   // GET'te Origin gerekmez
});

test('anahtar ikinci kez kullanılmaz; kullanılmış anahtarın 401 bad_credentials yanıtı açılışı bozmaz', async () => {
  const { fn, calls } = fakeFetch([
    { status: 401, body: { error: { code: 'bad_credentials', message: 'x' } } },
    { body: { authenticated: true } },
    { body: { authenticated: true } },
  ]);
  const c = new KumruClient({ baseUrl: 'http://127.0.0.1:1', token: 'eski' }, fn);
  await c.start();
  await c.start();
  expect(calls.map((x) => x.url.replace('http://127.0.0.1:1', ''))).toEqual(['/api/login', '/api/session', '/api/session']);
});

test('hata gövdesi ApiError olur; 401 unauthorized dinleyiciyi çağırır', async () => {
  const { fn } = fakeFetch([{ status: 401, body: { error: { code: 'unauthorized', message: 'oturum yok' } } }]);
  const c = new KumruClient({ baseUrl: 'http://127.0.0.1:1' }, fn);
  const seen = jest.fn();
  c.onUnauthorized = seen;
  await expect(c.folders()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  expect(seen).toHaveBeenCalled();
});

test('ağ hatası offline kodu verir', async () => {
  const c = new KumruClient({ baseUrl: 'http://127.0.0.1:1' }, async () => { throw new Error('ECONNREFUSED'); });
  const e = await c.folders().catch((x) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect(e.code).toBe('offline');
});

test('eylem, taslak ve liste istekleri API.md biçiminde', async () => {
  const { fn, calls } = fakeFetch([{ body: { ok: true, undo_token: 't' } }, { body: { id: 2 } }, { body: { id: 2 } }, { body: { threads: [], next_cursor: null } }]);
  const c = new KumruClient({ baseUrl: 'http://127.0.0.1:1' }, fn);
  await c.act('archive', { thread_ids: [20, 49] });
  await c.saveDraft({ subject: 'a' });
  await c.saveDraft({ subject: 'b' }, 2);
  await c.threads({ box: 'inbox', tab: 'important', q: '', cursor: null, limit: 50 });
  expect(JSON.parse(calls[0].init.body)).toEqual({ action: 'archive', thread_ids: [20, 49] });
  expect([calls[1].init.method, calls[1].url.endsWith('/api/drafts')]).toEqual(['POST', true]);
  expect([calls[2].init.method, calls[2].url.endsWith('/api/drafts/2')]).toEqual(['PUT', true]);
  expect(calls[3].url).toBe('http://127.0.0.1:1/api/threads?box=inbox&tab=important&limit=50');
});

test('qs boş değerleri atar ve kodlar', () => {
  expect(qs({ q: 'from:elif fatura', a: null, b: '', c: 0 })).toBe('q=from%3Aelif%20fatura&c=0');
});
