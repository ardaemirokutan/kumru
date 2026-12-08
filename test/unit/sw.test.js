// Servis çalışanı: yalnız arayüz kabuğu önbelleğe girer; API, görsel vekili ve OAuth geri çağırması (kod + state taşır) hiç dokunulmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../../web/sw.js', import.meta.url), 'utf8');

test('servis çalışanı: OAuth geri çağırması, /api/ ve /img önbelleğe alınmaz; kabuk dosyaları alınır', () => {
  const on = {};
  const self = { addEventListener: (k, fn) => { on[k] = fn; } };
  vm.runInNewContext(SRC, { self, location: { origin: 'http://127.0.0.1:7878' }, URL, caches: {}, fetch: () => new Promise(() => {}) });
  const handled = (p) => { let hit = false; on.fetch({ request: { method: 'GET', url: `http://127.0.0.1:7878${p}` }, respondWith: () => { hit = true; } }); return hit; };
  assert.equal(handled('/oauth/google/callback?state=S&code=KOD'), false);
  assert.equal(handled('/api/threads'), false);
  assert.equal(handled('/img?u=x&s=y'), false);
  assert.equal(handled('/js/app.js'), true);
  assert.equal(handled('/'), true);
});
