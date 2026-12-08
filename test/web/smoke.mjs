// Arayüz duman testi: demo sunucu + makinede kurulu Playwright. Çalıştır: node test/web/smoke.mjs
// Konsol hatası, sayfa hatası, başarısız istek ya da 4xx/5xx yanıt varsa kırmızı olur.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadPlaywright, startDemo, ROOT } from './harness.mjs';

const problems = [];
let failed = 0;
let current = '';
async function step(name, fn) {
  const t0 = Date.now();
  current = name;
  try { await fn(); console.log(`ok   ${name} (${Date.now() - t0} ms)`); }
  catch (e) {
    failed++; console.log(`FAIL ${name}\n     ${String(e.message).split('\n').join('\n     ')}`);
    // Hata anının görüntüsü: neyin eksik olduğunu görmek için.
    const shot = path.join(os.tmpdir(), `kumru-smoke-fail-${failed}.png`);
    try { await globalThis.activePage?.screenshot({ path: shot }); console.log(`     görüntü: ${shot}`); } catch { /* sayfa yok */ }
    // Sonraki adımlar yarım kalan pencereye takılmasın.
    try { await globalThis.activePage?.reload(); await globalThis.activePage?.waitForSelector('#list'); } catch { /* sayfa yok */ }
  }
}
let quiet = false;   // bilerek bozulan isteklerin sınandığı adımlarda hata toplama kapatılır
function watch(page, tag) {
  page.on('console', (m) => { if (m.type() === 'error' && !quiet) problems.push(`[${tag}] konsol: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${tag}] sayfa hatası: ${e.message}`));
  page.on('requestfailed', (r) => { if (!r.url().endsWith('/api/events')) problems.push(`[${tag}] (${current}) istek başarısız: ${r.method()} ${r.url()} ${r.failure()?.errorText}`); });
  page.on('response', (r) => { if (r.status() >= 400 && !quiet) problems.push(`[${tag}] HTTP ${r.status()}: ${r.request().method()} ${r.url()}`); });
}

// ---- statik denetimler (tarayıcı gerekmez) ----
await step('sözlük: kullanılan her anahtar iki dilde var', async () => {
  const { D } = await import(path.join(ROOT, 'web/js/i18n.js'));
  const src = fs.readdirSync(path.join(ROOT, 'web/js')).map((f) => fs.readFileSync(path.join(ROOT, 'web/js', f), 'utf8')).join('\n');
  const used = new Set([...src.matchAll(/\bt\('([a-z_][\w.]*)'/g)].map((m) => m[1]));
  assert.deepEqual([...used].filter((k) => !D[k]), [], 'sözlükte eksik anahtar');
  assert.deepEqual(Object.entries(D).filter(([, v]) => v.length !== 2 || !v[0] || !v[1]).map(([k]) => k), [], 'çevirisi eksik anahtar');
});
await step('güvenlik: innerHTML yalnız simge dosyasında, dış adres yok', async () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'web/js'))) {
    const s = fs.readFileSync(path.join(ROOT, 'web/js', f), 'utf8');
    if (f !== 'icons.js') assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(s), `${f} içinde HTML basımı var`);
    assert.ok(!/\beval\(|new Function\(/.test(s), `${f} içinde eval var`);
  }
  for (const f of ['index.html', 'css/app.css', 'css/tokens.css']) {
    const s = fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
    assert.ok(!/(src|href)="https?:|url\(\s*['"]?https?:|@import/.test(s), `${f} dış kaynak yüklüyor`);
    assert.ok(!/<script(?![^>]*\bsrc=)/.test(s), `${f} içinde satır içi script var`);
  }
});

const { chromium } = loadPlaywright();
const demo = await startDemo();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
ctx.setDefaultTimeout(8000);
const page = await ctx.newPage();
watch(page, '1440');
globalThis.activePage = page;
const rowBySubject = (p, text) => p.locator('#list .row', { has: p.locator('.row-sub', { hasText: text }) });
const toastAction = (p) => p.locator('#toasts .toast-act').last();

try {
  await step('giriş: açılış anahtarı, hash silinir, çerez kalıcı', async () => {
    await page.goto(demo.url);
    await page.waitForSelector('#list .row');
    assert.ok(!page.url().includes('key='), 'anahtar adres çubuğunda kaldı');
    await page.reload();
    await page.waitForSelector('#list .row');
  });

  await step('liste: sekmeler ve sayılar', async () => {
    assert.ok(await page.locator('#list .row').count() >= 5, 'Önemli sekmesinde en az 5 konuşma');
    assert.equal(await page.locator('#tabs .tab').count(), 5);
    await page.locator('#tabs .tab', { hasText: 'Fatura' }).click();
    await rowBySubject(page, 'Kasım ayı faturanız').waitFor();
    await page.locator('#tabs .tab', { hasText: 'Önemli' }).click();
    await rowBySubject(page, 'Q4 raporu').waitFor();
  });

  await step('konuşma: HTML posta sandbox iframe içinde, uzak görseller kapalı', async () => {
    await page.locator('#tabs .tab', { hasText: 'Bülten' }).click();
    await rowBySubject(page, 'yerel yapay zekâ').locator('.row-main').click();
    const frame = page.locator('.msg.open iframe.msg-frame');
    await frame.waitFor();
    assert.equal(await frame.getAttribute('sandbox'), 'allow-popups allow-popups-to-escape-sandbox');
    assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer');
    assert.ok((await frame.getAttribute('srcdoc')).includes('Content-Security-Policy'), 'srcdoc sunucunun html_view belgesi olmalı');
    await page.locator('.msg.open .note button', { hasText: 'Görselleri göster' }).click();
    await page.locator('.msg.open .note', { hasText: 'Kumru üzerinden' }).waitFor();
    assert.ok((await page.locator('.msg.open iframe.msg-frame').getAttribute('srcdoc')).includes('/img?u='), 'görseller vekil adresiyle gelmeli');
    await page.locator('#tabs .tab', { hasText: 'Önemli' }).click();
  });

  await step('arşivle + geri al', async () => {
    const row = rowBySubject(page, 'Bayram planı');
    await row.locator('.row-main').click();
    await page.locator('.t-subject', { hasText: 'Bayram planı' }).waitFor();
    await page.keyboard.press('e');
    await row.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await row.waitFor();
  });

  await step('yanıt yaz, gönder, geri al; sonra gerçekten gönder', async () => {
    await rowBySubject(page, 'Cumartesi kahvaltı').locator('.row-main').click();
    await page.locator('.t-subject', { hasText: 'Cumartesi kahvaltı' }).waitFor();
    await page.locator('.reply-bar .btn', { hasText: 'Yanıtla' }).click();
    const body = page.locator('.compose .c-text');
    await body.waitFor();
    assert.match(await page.locator('#c-to').inputValue(), /elif@example\.net/);
    await body.pressSequentially('Olur, saat 10 uygun.');
    await page.locator('.compose .c-status', { hasText: 'Taslak kaydedildi' }).waitFor({ timeout: 6000 });
    await page.locator('.compose .c-foot .btn.primary').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
    await page.locator('#toasts .toast', { hasText: 'Gönderiliyor' }).waitFor();
    await toastAction(page).click();
    await page.locator('.compose .c-text').waitFor();
    assert.match(await page.locator('.compose .c-text').inputValue(), /Olur, saat 10 uygun\./, 'geri alınan posta taslak olarak açılmalı');
    await page.evaluate(() => fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ undo_send_seconds: 1 }) }).then((r) => r.text()));
    await page.locator('.compose .c-text').press('Control+Enter');
    await page.locator('#toasts .toast', { hasText: 'Gönderildi' }).waitFor({ timeout: 8000 });
    await page.evaluate(() => fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ undo_send_seconds: 10 }) }).then((r) => r.text()));
  });

  await step('arama', async () => {
    await page.keyboard.press('Escape');
    await page.keyboard.press('/');
    await page.locator('#q').fill('fatura has:attachment');
    await page.locator('.list-title', { hasText: 'Arama sonuçları' }).waitFor();
    await rowBySubject(page, 'Faturanız hazır').waitFor();
    await page.locator('#q').fill('');
    await page.locator('.list-title', { hasText: 'Gelen Kutusu' }).waitFor();
  });

  await step('erteleme + ertelenenler kutusu + geri al', async () => {
    const row = rowBySubject(page, 'Intro call');
    await row.waitFor();
    await row.hover();
    await row.locator('.row-quick button[aria-label="Ertele"]').click();
    await page.locator('.menu .mi', { hasText: 'Yarın sabah' }).click();
    await row.waitFor({ state: 'detached' });
    await page.locator('#side .nav-i', { hasText: 'Ertelenenler' }).click();
    await rowBySubject(page, 'Intro call').waitFor();
    await page.locator('#side .nav-i', { hasText: 'Gelen Kutusu' }).click();
    await page.keyboard.press('z');
    await rowBySubject(page, 'Intro call').waitFor();
  });

  await step('AI: konuşma özeti düz metin olarak', async () => {
    await rowBySubject(page, 'Kapadokya').locator('.row-main').click();
    await page.locator('#sum-btn').click();
    await page.locator('.sum li').first().waitFor();
    assert.ok(await page.locator('.sum li').count() >= 1);
    assert.equal(await page.locator('.sum a, .sum img').count(), 0, 'özet içinde bağlantı/görsel işlenmemeli');
  });

  await step('komut paleti: bulanık arama ve çalıştırma', async () => {
    await page.keyboard.press('Control+k');
    await page.locator('.pal-i').fill('ayrl gnl');
    assert.match(await page.locator('.pal-it.on').innerText(), /Ayarlar: Genel/);
    await page.keyboard.press('Enter');
    await page.locator('.dlg.settings').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.dlg.settings').waitFor({ state: 'detached' });
    await page.keyboard.press('?');
    await page.locator('.dlg.help').waitFor();
    await page.keyboard.press('Escape');
  });

  const palette = async (text) => { await page.keyboard.press('Control+k'); await page.locator('.pal-i').fill(text); await page.keyboard.press('Enter'); };
  const side = (text) => page.locator('#side .nav-i', { hasText: text });

  await step('taslaklar ve giden kutusu: taslağı aç, zamanlanmış gönderimi iptal et', async () => {
    await side('Taslaklar').click();
    await rowBySubject(page, 'Hediye fikri').locator('.row-main').click();
    assert.match(await page.locator('.compose .c-text').inputValue(), /kulaklık/);
    await page.locator('.compose .c-head .ib').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
    await side('Giden kutusu').click();
    const out = rowBySubject(page, 'Haftalık durum özeti');
    await out.locator('.btn', { hasText: 'taslağa al' }).click();
    await page.locator('.compose .c-text').waitFor();
    assert.match(await page.locator('#c-to').inputValue(), /burak@/, 'iptal edilen postanın alıcısı taslakta durmalı');
    await page.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
    await page.locator('.dlg.small .btn.danger').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
  });

  await step('screener: reddet + geri al, kabul et', async () => {
    await side('Onay bekleyenler').click();
    const senders = page.locator('#list .row.static');
    await senders.first().waitFor();
    assert.equal(await senders.count(), 3);
    await senders.first().locator('.btn', { hasText: 'Reddet' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#list .row.static').length === 2);
    await toastAction(page).click();
    await page.locator('#toasts .toast', { hasText: 'Geri alındı' }).waitFor();
    await senders.first().locator('.btn', { hasText: 'Kabul et' }).click();
    await page.locator('#toasts .toast', { hasText: 'kabul edildi' }).waitFor();
  });

  await step('abonelikten çık: önce onay sorar', async () => {
    await side('Gelen Kutusu').click();
    await page.locator('#tabs .tab', { hasText: 'Bülten' }).click();
    await rowBySubject(page, 'yerel yapay zekâ').locator('.row-main').click();
    await page.locator('.msg-list .linkb').click();
    await page.locator('.dlg.small').waitFor();
    await page.locator('.dlg.small .btn', { hasText: 'Vazgeç' }).click();
    await page.locator('.msg-list .linkb').click();
    await page.locator('.dlg.small .btn.primary').click();
    await page.locator('#toasts .toast').last().waitFor();
    await page.locator('#tabs .tab', { hasText: 'Önemli' }).click();
  });

  await step('yıldız, sekme değiştir + geri al, klasöre taşı + geri al', async () => {
    const row = rowBySubject(page, 'Toplantı notları');
    await row.locator('.row-main').click();
    await page.locator('.t-subject', { hasText: 'Toplantı notları' }).waitFor();
    await page.keyboard.press('s');
    await page.locator('.t-bar .ib.on').waitFor();
    await page.keyboard.press('s');
    await page.locator('.t-bar .ib.on').waitFor({ state: 'detached' });
    await page.locator('.t-chips .chip.btnlike').first().click();
    await page.locator('.menu .mi', { hasText: 'Diğer' }).click();
    await row.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await row.waitFor();
    await page.locator('.t-bar [aria-label="Klasöre taşı"]').click();
    await page.locator('.menu .mi', { hasText: 'Arşiv' }).click();
    await row.waitFor({ state: 'detached' });
    await page.keyboard.press('z');
    await row.waitFor();
  });

  await step('yeni posta: ek yükle, sonra gönder, zamanlamayı geri al', async () => {
    await page.keyboard.press('Escape');
    await page.keyboard.press('c');
    await page.locator('#c-to').fill('can@example.net');
    await page.locator('.compose input.c-inp').last().fill('Deneme eki');
    await page.locator('.compose .c-text').fill('Ekte.');
    await page.locator('.compose input[type=file]').setInputFiles({ name: 'not.txt', mimeType: 'text/plain', buffer: Buffer.from('merhaba') });
    await page.locator('.c-files .file:not(.busy)', { hasText: 'not.txt' }).waitFor();
    await page.locator('.compose .c-foot [aria-label="Sonra gönder"]').click();
    await page.locator('.menu .mi', { hasText: 'Yarın sabah' }).click();
    await page.locator('#toasts .toast', { hasText: 'zamanlandı' }).waitFor();
    await toastAction(page).click();
    await page.locator('.c-files .file', { hasText: 'not.txt' }).waitFor();
    await page.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
    await page.locator('.dlg.small .btn.danger').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
  });

  await step('ilet: özgün ekler yazma penceresine gelir', async () => {
    await rowBySubject(page, 'Geçen haftaki fotoğraflar').locator('.row-main').click();
    await page.locator('.files a.file').first().waitFor();
    assert.match(await page.locator('.files a.file').first().getAttribute('href'), /^\/api\/attachments\/\d+$/);
    await page.keyboard.press('f');
    await page.locator('.c-files .file').first().waitFor();
    assert.match(await page.locator('.compose input.c-inp').last().inputValue(), /^(Fwd|İlt|FW)/i);
    await page.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
    await page.locator('.dlg.small .btn.danger').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
  });

  await step('ayarlar: tema ve dil; AI kapanınca AI düğmeleri kaybolur', async () => {
    await palette('Ayarlar: Genel');
    await page.locator('.seg label', { hasText: 'Koyu' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.locator('.seg label', { hasText: 'Sisteme göre' }).first().click();
    await page.locator('.seg label', { hasText: 'English' }).click();
    await page.locator('#side .nav-i.on', { hasText: 'Inbox' }).waitFor();
    await page.locator('.seg label', { hasText: 'Türkçe' }).click();
    await page.locator('#side .nav-i.on', { hasText: 'Gelen Kutusu' }).waitFor();
    await page.locator('.set-tab', { hasText: 'Yapay zekâ' }).click();
    await page.locator('.set-pane select').selectOption('');
    await page.locator('.set-pane .btn.primary').click();
    await side('Gelen kutuna sor').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.locator('.t-subject').waitFor();
    assert.equal(await page.locator('#sum-btn, .ai-row').count(), 0, 'AI kapalıyken AI düğmesi görünmemeli');
    await page.evaluate(() => fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ai_provider: 'mock' }) }).then((r) => r.text()));
    await side('Gelen kutuna sor').waitFor();
  });

  await step('AI: gelen kutuna sor, kaynak postaya git', async () => {
    await side('Gelen kutuna sor').click();
    await page.locator('.dlg.ask .inp').fill('Elektrik faturası ne kadar?');
    await page.keyboard.press('Enter');
    await page.locator('.ask-a').waitFor();
    await page.locator('.src-i').first().click();
    await page.locator('.dlg.ask').waitFor({ state: 'detached' });
    await page.locator('.t-subject').waitFor();
  });

  await step('AI: taslak yanıt düzenleme kutusuna düşer, gönderilmez', async () => {
    await side('Gelen Kutusu').click();
    await rowBySubject(page, 'Bayram planı').locator('.row-main').click();
    await page.locator('.ai-row.in-thread .chip', { hasText: 'Sonra dönerim' }).click();
    await page.locator('.compose .c-status', { hasText: 'Taslak eklendi' }).waitFor();
    assert.ok((await page.locator('.compose .c-text').inputValue()).trim().length > 10);
    await page.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
    await page.locator('.dlg.small .btn.danger').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
  });

  await step('kural: düz dille yaz, önizle, onayla; ayarlardan sil', async () => {
    await palette('Yeni kural');
    await page.locator('.dlg.rule .inp').first().fill("Sepetim'den gelenleri Fatura'ya koy");
    await page.keyboard.press('Enter');
    await page.locator('.rule-card').waitFor();
    await page.locator('.dlg.rule .dlg-foot .btn.primary').click();
    await page.locator('#toasts .toast', { hasText: 'Kural kaydedildi' }).waitFor();
    await palette('Ayarlar: Gelen kutusu');
    await page.locator('.set-pane ul.plain .btn', { hasText: 'Sil' }).click();
    await page.locator('.set-pane', { hasText: 'Henüz kural yok' }).waitFor();
    await page.keyboard.press('Escape');
  });

  await step('hesap ekleme sihirbazı: sağlayıcı, adımlar, Outlook uyarısı; hesabı kaldır', async () => {
    await palette('Hesap ekle');
    await page.locator('.prov').first().waitFor();
    assert.equal(await page.locator('.prov').count(), 5);
    assert.match(await page.locator('.wiz .note.warn').innerText(), /Outlook/);
    await page.locator('.prov', { hasText: 'Gmail' }).click();
    assert.ok(await page.locator('.wiz-help ol li').count() >= 3, 'uygulama şifresi adımları');
    await page.locator('.wiz input[type=email]').fill('yeni@example.com');
    await page.locator('.wiz input[type=password]').fill('abcd efgh ijkl mnop');
    await page.locator('.wiz .btn.primary').click();
    await page.locator('.wiz .empty .btn.primary').click();
    await side('yeni@example.com').waitFor();
    await palette('Ayarlar: Hesaplar');
    await page.locator('.acc', { hasText: 'yeni@example.com' }).locator('.danger-o').click();
    await page.locator('.dlg.small .btn.danger').click();
    await side('yeni@example.com').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
  });

  // ---- yazma penceresi sağlamlığı (Codex bulguları) ----
  const openNew = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('c'); await page.locator('#c-to').waitFor(); };
  const drafts = () => page.evaluate(async () => (await (await fetch('/api/drafts')).json()).drafts);
  const dropDrafts = () => page.evaluate(async () => { for (const d of (await (await fetch('/api/drafts')).json()).drafts) if (d.subject !== 'Hediye fikri') await (await fetch(`/api/drafts/${d.id}`, { method: 'DELETE' })).text(); });
  const breakApi = (re) => page.route(re, (r) => (r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"sınama"}}' })));
  const discard = async () => {
    await page.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
    await page.locator('.dlg.small .btn.danger').click({ timeout: 1500 }).catch(() => {});
    await page.locator('.compose').waitFor({ state: 'detached' });
  };
  const subject = () => page.locator('#c-subject');

  await step('yazma: taslak kaydedilemezse pencere kapanmaz, metin kaybolmaz', async () => {
    quiet = true;
    try {
      await breakApi(/\/api\/drafts/);
      await openNew();
      await page.locator('.compose .c-text').fill('bu metin kaybolmasın');
      await page.locator('.compose .c-head .ib').click();
      await page.locator('.compose .form-err', { hasText: 'kaydedilemedi' }).waitFor();
      assert.equal(await page.locator('.compose .c-text').inputValue(), 'bu metin kaybolmasın');
      await page.unroute(/\/api\/drafts/);
      await page.locator('.compose .c-head .ib').click();
      await page.locator('.compose').waitFor({ state: 'detached' });
      assert.ok((await drafts()).some((d) => d.text === 'bu metin kaybolmasın'), 'ikinci denemede taslak kaydedilmeli');
    } finally { await page.unroute(/\/api\/drafts/); quiet = false; await dropDrafts(); }
  });

  await step('yazma: art arda iki Ctrl+Enter tek gönderim yapar', async () => {
    let sends = 0;
    const count = (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/send')) sends++; };
    page.on('request', count);
    await openNew();
    await page.locator('#c-to').fill('can@example.net');
    await subject().fill('Çift gönderim denemesi');
    await page.locator('.compose .c-text').fill('Bir kez gitmeli.');
    await page.locator('.compose .c-text').evaluate((el) => { for (let i = 0; i < 2; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); });
    await page.locator('#toasts .toast', { hasText: 'Gönderiliyor' }).first().waitFor();
    await page.waitForTimeout(400);
    page.off('request', count);
    assert.equal(sends, 1, 'posta iki kez kuyruğa girdi');
    await toastAction(page).click();
    await page.locator('.compose .c-text').waitFor();
    await discard();
  });

  await step('yazma: gönderim reddedilirse son düzenleme taslağa yazılır', async () => {
    try {
      await openNew();
      await page.locator('#c-to').fill('can@example.net');
      await subject().fill('Hata denemesi');
      await page.locator('.compose .c-text').fill('ilk');
      await page.locator('.compose .c-status', { hasText: 'Taslak kaydedildi' }).waitFor({ timeout: 6000 });
      quiet = true;
      await breakApi(/\/api\/send/);
      await page.locator('.compose .c-text').fill('ilk ve son düzenleme');
      await page.locator('.compose .c-foot .btn.primary').click();
      await page.locator('.compose .form-err:not(:empty)').waitFor();
      await page.unroute(/\/api\/send/);
      quiet = false;
      await page.waitForFunction(async () => (await (await fetch('/api/drafts')).json()).drafts.some((d) => d.text === 'ilk ve son düzenleme'), null, { timeout: 6000, polling: 500 });
      await discard();
    } finally { await page.unroute(/\/api\/send/); quiet = false; }
  });

  await step('yazma: "Soyad, Ad <adres>" tek alıcı sayılır', async () => {
    await openNew();
    await page.locator('#c-to').fill('"Yılmaz, Deniz" <dy@example.net>; Can Demir <can@example.net>, elif@example.net');
    await subject().fill('Alıcı ayrıştırma');
    await page.locator('.compose .c-status', { hasText: 'Taslak kaydedildi' }).waitFor({ timeout: 6000 });
    const d = (await drafts()).find((x) => x.subject === 'Alıcı ayrıştırma');
    assert.deepEqual(d.to.map((x) => x.email), ['dy@example.net', 'can@example.net', 'elif@example.net']);
    assert.equal(d.to[0].name, 'Yılmaz, Deniz');
    await discard();
  });

  await step('yazma: yükleme sürerken kapatınca yarım ek taslağa yazılmaz', async () => {
    await page.route(/\/api\/uploads/, async (r) => { await new Promise((ok) => setTimeout(ok, 1200)); await r.continue(); });
    try {
      await openNew();
      await subject().fill('Yavaş ek');
      await page.locator('.compose input[type=file]').setInputFiles({ name: 'not.txt', mimeType: 'text/plain', buffer: Buffer.from('merhaba') });
      await page.locator('.c-files .file.busy').waitFor();
      await page.locator('.compose .c-head .ib').click();
      await page.locator('.compose').waitFor({ state: 'detached' });
      const d = (await drafts()).find((x) => x.subject === 'Yavaş ek');
      assert.ok(d, 'taslak kaydedilmeli');
      assert.ok((d.attachments || []).every((x) => Number.isInteger(x)), `taslakta geçersiz ek: ${JSON.stringify(d.attachments)}`);
      assert.deepEqual((d.attachment_files || []).map((x) => x.filename), ['not.txt'], 'biten yükleme taslakta adıyla durmalı');
      await side('Taslaklar').click();
      await rowBySubject(page, 'Yavaş ek').locator('.row-main').click();
      await page.locator('.c-files .file', { hasText: 'not.txt' }).locator('button').waitFor();
      await discard();
    } finally { await page.unroute(/\/api\/uploads/); await dropDrafts(); await side('Gelen Kutusu').click(); }
  });

  await step('yazma: yalnız Gizli alıcısı olan taslak da kaydedilir', async () => {
    await openNew();
    await page.locator('.compose .c-line .linkb').click();
    await page.locator('#c-bcc').fill('gizli@example.net');
    await page.locator('.compose .c-head .ib').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
    assert.ok((await drafts()).some((d) => (d.bcc || []).some((x) => x.email === 'gizli@example.net')), 'yalnız Bcc içeren taslak atıldı');
    await dropDrafts();
  });

  await step('yazma: alıcı önerisi /api/contacts üzerinden gelir', async () => {
    await openNew();
    await page.locator('#c-to').pressSequentially('eli');
    await page.locator('.sug .sug-i', { hasText: 'elif@example.net' }).waitFor();
    await page.keyboard.press('Enter');
    assert.match(await page.locator('#c-to').inputValue(), /Elif Kaya <elif@example\.net>/);
    await discard();
  });

  await step('ayarlar: kayıt başarısızsa anahtar eski hâline döner', async () => {
    await palette('Ayarlar: Gelen kutusu');
    const sw = page.locator('.set-pane .switch input').first();
    await sw.waitFor();
    const before = await sw.isChecked();
    quiet = true;
    try {
      await breakApi(/\/api\/settings/);
      await page.locator('.set-pane .switch').first().click();
      await page.locator('#toasts .toast.err').waitFor();
      assert.equal(await page.locator('.set-pane .switch input').first().isChecked(), before, 'kaydedilmeyen ayar açık/kapalı görünmemeli');
    } finally { await page.unroute(/\/api\/settings/); quiet = false; await page.keyboard.press('Escape'); }
  });

  await step('screener: kabul de geri alınabilir', async () => {
    await side('Onay bekleyenler').click();
    const senders = page.locator('#list .row.static');
    await senders.first().waitFor();
    const n = await senders.count();
    await senders.first().locator('.btn', { hasText: 'Kabul et' }).click();
    await page.waitForFunction((x) => document.querySelectorAll('#list .row.static').length === x - 1, n);
    await toastAction(page).click();
    await page.waitForFunction((x) => document.querySelectorAll('#list .row.static').length === x, n);
    await side('Gelen Kutusu').click();
  });

  await step('klavye: j/k ile gezinme, u ile listeye dönüş', async () => {
    await side('Gelen Kutusu').click();
    await page.keyboard.press('Escape');
    await page.locator('#reader .reader-empty').waitFor();
    await page.keyboard.press('j');
    await page.locator('.t-subject').waitFor();
    const first = await page.locator('.t-subject').innerText();
    await page.keyboard.press('j');
    await page.waitForFunction((s) => document.querySelector('.t-subject')?.textContent !== s, first);
    await page.keyboard.press('k');
    await page.waitForFunction((s) => document.querySelector('.t-subject')?.textContent === s, first);
    await page.keyboard.press('u');
    await page.locator('#reader .reader-empty').waitFor();
  });

  await step('uzun liste: aşağı kaydırınca sonraki sayfa yüklenir', async () => {
    // Demo kutusu küçük olduğu için sayfa boyu isteği araya girilerek 8'e indirilir.
    await page.route(/\/api\/threads\?/, (r) => r.continue({ url: r.request().url().replace(/limit=\d+/, 'limit=8') }));
    await side('Tüm postalar').click();
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length >= 16);   // ekran dolana kadar kendiliğinden
    const before = await page.locator('#list .row').count();
    await page.locator('#list').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForFunction((n) => document.querySelectorAll('#list .row').length > n, before);
    const ids = await page.locator('#list .row').evaluateAll((els) => els.map((e) => e.dataset.id));
    assert.equal(new Set(ids).size, ids.length, 'sayfalar arasında yinelenen satır var');
    await page.unroute(/\/api\/threads\?/);
    await side('Gelen Kutusu').click();
  });

  await step('canlı güncelleme: başka sekmedeki değişiklik SSE ile listeye yansır', async () => {
    const row = rowBySubject(page, 'Q4 raporu');
    await row.waitFor();
    const id = await row.getAttribute('data-id');
    const p2 = await ctx.newPage();
    await p2.goto(demo.origin);
    await p2.waitForSelector('#list .row');
    await p2.evaluate((x) => fetch('/api/actions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'star', thread_ids: [Number(x)] }) }).then((r) => r.text()), id);
    await row.locator('.starred').waitFor();
    await p2.evaluate((x) => fetch('/api/actions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'unstar', thread_ids: [Number(x)] }) }).then((r) => r.text()), id);
    await row.locator('.starred').waitFor({ state: 'detached' });
    await p2.close();
  });

  // ---- v0.2 ----
  const nav = async (hash, p = page) => { await p.evaluate((x) => { location.hash = x; }, hash); };
  const toastText = (text, p = page) => p.locator('#toasts .toast', { hasText: text });
  const quietly = async (fn) => { quiet = true; try { await fn(); } finally { quiet = false; } };
  // Sunucu olayını taklit etmek için: sayfanın EventSource nesnesi yakalanır, olay ona gönderilir.
  const withEvents = async () => {
    const p = await ctx.newPage();
    watch(p, 'olay');
    await p.addInitScript(() => { const ES = window.EventSource; window.EventSource = class extends ES { constructor(...a) { super(...a); window.__es = this; } }; });
    await p.goto(demo.origin);
    await p.waitForSelector('#list .row');
    await p.waitForFunction(() => window.__es?.readyState === 1);
    const emit = (name, data) => p.evaluate(([n, d]) => window.__es.dispatchEvent(new MessageEvent(n, { data: JSON.stringify(d) })), [name, data]);
    return { p, emit };
  };

  await step('hesap durumu: kimlik hatası ve bağlantı yok anlaşılır metinle; düzelince kaybolur', async () => {
    const { p, emit } = await withEvents();
    await emit('sync', { account_id: 1, state: 'error', status: { state: 'auth_error', error: { code: 'auth_failed', message: 'x' }, last_sync: Date.now() - 3600e3 } });
    const notice = p.locator('#notice .notice.err');
    await notice.waitFor();
    assert.match(await notice.innerText(), /deniz@example\.com: Şifre kabul edilmedi/);
    assert.match(await notice.innerText(), /yeni bir uygulama şifresi/);
    assert.match(await p.locator('#status').innerText(), /Şifre kabul edilmedi/);
    await p.locator('#side .acc-mark.err').waitFor();
    await notice.locator('.btn', { hasText: 'Ne yapmalıyım?' }).click();
    const st = p.locator('.set-pane .acc', { hasText: 'deniz@example.com' }).first().locator('.acc-st.err');
    await st.waitFor();
    assert.ok(await st.locator('ol li').count() >= 1, 'sağlayıcı adımları');
    assert.match(await st.innerText(), /Son eşitleme/);
    await p.keyboard.press('Escape');
    await emit('sync', { account_id: 1, state: 'error', status: { state: 'offline', error: { code: 'timeout', message: 'x' }, last_sync: null } });
    await p.locator('#notice .notice.warn', { hasText: 'kendiliğinden yeniden bağlanır' }).waitFor();
    await emit('sync', { account_id: 1, state: 'idle', status: { state: 'connected', error: null, last_sync: Date.now() } });
    await p.locator('#notice .notice').waitFor({ state: 'detached' });
    assert.match(await p.locator('#status').innerText(), /Güncel/);
    await p.close();
  });

  await step('ilk eşitleme: boş kutu yerine iskelet + "postalar getiriliyor"', async () => {
    const { p, emit } = await withEvents();
    await p.route(/\/api\/threads\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"threads":[],"next_cursor":null}' }));
    for (const id of [1, 2]) await emit('sync', { account_id: id, state: 'syncing', status: { state: 'syncing', error: null, last_sync: null } });
    await nav('#/inbox?tab=other', p);
    await p.locator('#list .sync-note', { hasText: 'Postalar getiriliyor' }).waitFor();
    assert.ok(await p.locator('#list .skel-row').count() > 3, 'iskelet satırları');
    assert.equal(await p.locator('#list .empty').count(), 0, 'eşitleme sürerken "tertemiz" denmemeli');
    for (const id of [1, 2]) await emit('sync', { account_id: id, state: 'idle', status: { state: 'connected', error: null, last_sync: Date.now() } });
    await p.locator('#list .empty', { hasText: 'tertemiz' }).waitFor();
    await p.close();
  });

  await step('büyük ek (uzak): dokununca indirilir, hata gösterir, yeniden deneme çalışır', async () => {
    await page.route(/\/api\/threads\/43(\?|$)/, async (r) => {
      const res = await r.fetch(), d = await res.json();
      for (const m of d.messages) for (const a of m.attachments) a.state = 'remote';
      await r.fulfill({ response: res, json: d });
    });
    await nav('#/all?t=43');
    const chip = page.locator('.msg.open .file.remote');
    await chip.waitFor();
    assert.match(await chip.innerText(), /sunucuda/);
    await page.route(/\/api\/attachments\/10$/, (r) => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":{"code":"attachment_download_failed","message":"sınama"}}' }));
    await quietly(async () => { await chip.click(); await page.locator('.msg.open .file.remote.bad', { hasText: 'indirilemedi' }).waitFor(); });
    await page.unroute(/\/api\/attachments\/10$/);
    const [dl] = await Promise.all([page.waitForEvent('download'), chip.click()]);
    assert.equal(dl.suggestedFilename(), 'fatura-48213.pdf');
    await page.locator('.msg.open a.file', { hasText: 'fatura-48213.pdf' }).waitFor();
    await page.unroute(/\/api\/threads\/43(\?|$)/);
    await nav('#/inbox?tab=important');
  });

  await step('çoklu seçim: onay kutusu, Shift ile aralık, x, tümünü seç; toplu arşiv + tek geri al', async () => {
    await rowBySubject(page, 'Q4 raporu').waitFor();
    const rows = page.locator('#list .row');
    const total = await rows.count();
    await rows.nth(1).hover();
    await rows.nth(1).locator('.row-check').click();
    await page.locator('#bulk .bulk-n', { hasText: '1 seçildi' }).waitFor();
    await rows.nth(3).hover();
    await rows.nth(3).locator('.row-check').click({ modifiers: ['Shift'] });
    await page.locator('#bulk .bulk-n', { hasText: '3 seçildi' }).waitFor();
    assert.equal(await page.locator('#list .row.picked').count(), 3);
    await page.locator('#bulk .linkb', { hasText: 'Görünenlerin tümünü seç' }).click();
    await page.locator('#bulk .bulk-n', { hasText: `${total} seçildi` }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#bulk').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#list .row.picked').count(), 0);
    // x: klavyeyle seç; e: seçilileri arşivle
    const a = rowBySubject(page, 'Bayram planı'), b = rowBySubject(page, 'Intro call');
    await a.hover(); await a.locator('.row-check').click();
    await b.hover(); await b.locator('.row-check').click();
    await page.locator('#bulk .bulk-n', { hasText: '2 seçildi' }).waitFor();
    await page.locator('#bulk [aria-label="Arşivle"]').click();
    await a.waitFor({ state: 'detached' }); await b.waitFor({ state: 'detached' });
    await toastText('2 konuşma: Arşivlendi').waitFor();
    await page.locator('#bulk').waitFor({ state: 'hidden' });
    await toastAction(page).click();
    await a.waitFor(); await b.waitFor();
    await page.locator('#list').focus();
    await page.keyboard.press('x');
    await page.locator('#bulk .bulk-n', { hasText: '1 seçildi' }).waitFor();
    await page.keyboard.press('x');
    await page.locator('#bulk').waitFor({ state: 'hidden' });
  });

  await step('toplu işlem: okundu/okunmadı, sekme değiştir + geri al, ertele; 1000 sınırı anlaşılır', async () => {
    const a = rowBySubject(page, 'Bayram planı'), b = rowBySubject(page, 'Intro call');
    const pick = async () => { await a.hover(); await a.locator('.row-check').click(); await b.hover(); await b.locator('.row-check').click(); await page.locator('#bulk .bulk-n', { hasText: '2 seçildi' }).waitFor(); };
    await pick();
    await page.locator('#bulk [aria-label="Okunmadı yap"]').click();
    await page.locator('#list .row.unread', { has: page.locator('.row-sub', { hasText: 'Bayram planı' }) }).waitFor();
    await toastText('2 konuşma: Okunmadı yapıldı').waitFor();
    await pick();
    await page.locator('#bulk [aria-label="Okundu yap"]').click();
    await page.locator('#list .row:not(.unread)', { has: page.locator('.row-sub', { hasText: 'Bayram planı' }) }).waitFor();
    await pick();
    await page.locator('#bulk [aria-label="Sekmeyi değiştir"]').click();
    await page.locator('.menu .mi', { hasText: 'Diğer' }).click();
    await a.waitFor({ state: 'detached' }); await b.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await a.waitFor(); await b.waitFor();
    await pick();
    await page.locator('#bulk [aria-label="Ertele"]').click();
    await page.locator('.menu .mi', { hasText: 'Yarın sabah' }).click();
    await a.waitFor({ state: 'detached' }); await b.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await a.waitFor(); await b.waitFor();
    await pick();
    await page.route(/\/api\/actions$/, (r) => r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":{"code":"too_many_ids","message":"sınama"}}' }));
    await quietly(async () => { await page.locator('#bulk [aria-label="Sil"]').click(); await toastText('en çok 1000 konuşma').waitFor(); });
    await page.unroute(/\/api\/actions$/);
    await a.waitFor(); await b.waitFor();
  });

  await step('doğrulama kodu: listede ve konuşmada tek dokunuşla panoya', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: demo.origin });
    await page.locator('#tabs .tab', { hasText: 'Bildirim' }).click();
    const row = rowBySubject(page, 'Doğrulama kodunuz');
    await row.waitFor();
    assert.equal((await row.locator('.otp-code').innerText()).trim(), '482913');
    await row.locator('.copy-b').click();
    await row.locator('.copy-b.done', { hasText: 'Kopyalandı' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '482913');
    await page.evaluate(() => navigator.clipboard.writeText('x'));
    await row.locator('.row-main').click();
    await page.locator('.otp-card .copy-b').click();
    await page.locator('.otp-card .copy-b.done').waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '482913');
    await page.locator('#tabs .tab', { hasText: 'Önemli' }).click();
  });

  await step('güvenlik uyarısı: şerit nedeni sade dille söyler; göndereni engelle + geri al', async () => {
    const row = rowBySubject(page, 'olağan dışı işlem');
    await row.locator('.row-main').click();
    const strip = page.locator('.warn-strip');
    await strip.waitFor();
    assert.match(await strip.innerText(), /Paypal/i);
    assert.match(await strip.innerText(), /odeme-dogrulama\.example\.net/);
    assert.match(await strip.innerText(), /bağlantılara tıklamayın/i);
    assert.equal(await strip.getAttribute('role'), 'alert');
    await strip.locator('.btn', { hasText: 'Bu göndericiyi engelle' }).click();
    await page.locator('.dlg.small .btn.danger').click();
    await toastText('engellendi').waitFor();
    await row.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await row.waitFor();
    // uyarısı olmayan postada "güvenli" rozeti de şerit de yok
    await rowBySubject(page, 'Q4 raporu').locator('.row-main').click();
    await page.locator('.t-subject', { hasText: 'Q4 raporu' }).waitFor();
    assert.equal(await page.locator('.warn-strip').count(), 0);
    await page.keyboard.press('Escape');
  });

  await step('PWA: manifest, simgeler, çevrimdışı kabuk; API yanıtı önbelleğe girmez', async () => {
    const man = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
    assert.equal(man.display, 'standalone');
    for (const i of man.icons) assert.ok(fs.existsSync(path.join(ROOT, 'web', i.src)), `simge yok: ${i.src}`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForSelector('#list .row');
    const cached = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; });
    assert.ok(cached.includes('/js/app.js'), 'kabuk önbellekte olmalı');
    assert.deepEqual(cached.filter((u) => u.startsWith('/api/') || u === '/img'), [], 'API yanıtı önbelleğe girmiş');
    const off = await ctx.newPage();
    await ctx.setOffline(true);
    await off.goto(demo.origin);
    await off.locator('.card-login', { hasText: 'ulaşılamıyor' }).waitFor();
    await ctx.setOffline(false);
    await off.close();
  });

  await step('oturum yokken giriş ekranı açıklama gösterir', async () => {
    const anon = await browser.newContext({ locale: 'tr-TR' });
    const ap = await anon.newPage();
    await ap.goto(demo.origin);
    await ap.locator('.card-login', { hasText: 'yeniden başlatın' }).waitFor();
    assert.equal(await ap.locator('#list').count(), 0);
    await anon.close();
  });

  await step('390 px: tek sütun, konuşma, alt eylem çubuğu, taşma yok', async () => {
    const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'tr-TR', hasTouch: true, isMobile: true, storageState: await ctx.storageState() });
    m.setDefaultTimeout(8000);
    const mp = await m.newPage();
    watch(mp, '390');
    await mp.goto(demo.origin);
    await mp.waitForSelector('#list .row');
    const overflow = () => mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(await overflow() <= 0, 'liste yatay taşıyor');
    assert.ok(!await mp.locator('#reader').isVisible(), 'telefonda okuma bölmesi başta gizli olmalı');
    assert.ok(!await mp.locator('#side').isVisible() || (await mp.locator('#side').boundingBox()).x < 0, 'kenar çubuğu çekmecede olmalı');
    await rowBySubject(mp, 'Q4 raporu').locator('.row-main').tap();
    await mp.locator('.t-dock').waitFor();
    assert.ok(await mp.locator('#reader').isVisible());
    assert.ok(await overflow() <= 0, 'konuşma yatay taşıyor');
    const small = await mp.evaluate(() => [...document.querySelectorAll('#reader button, #reader a')].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { t: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20), w: r.width, h: r.height }; }).filter((x) => x.h < 43.5 && !(x.w === 0)));
    assert.deepEqual(small, [], 'dokunma hedefi 44 px altında');
    // sabit genişlikli HTML bülten telefonda sığacak kadar küçültülür
    await mp.locator('.t-bar .back').tap();
    await mp.locator('#tabs .tab', { hasText: 'Bülten' }).tap();
    await rowBySubject(mp, 'yerel yapay zekâ').locator('.row-main').tap();
    await mp.locator('.msg.open iframe.msg-frame').waitFor();
    await mp.waitForFunction(() => document.querySelector('.msg-frame').style.transform.startsWith('scale('));
    assert.ok(await overflow() <= 0, 'HTML posta yatay taşıyor');
    await mp.locator('.t-bar .back').tap();
    await mp.locator('#tabs .tab', { hasText: 'Önemli' }).tap();
    // çekmece
    await mp.locator('.list-bar .only-narrow').tap();
    await mp.locator('#side .nav-i', { hasText: 'Yıldızlı' }).tap();
    await mp.locator('.list-title', { hasText: 'Yıldızlı' }).waitFor();
    await mp.locator('.list-bar .only-narrow').tap();
    await mp.locator('#side .nav-i', { hasText: 'Gelen Kutusu' }).tap();
    // sola kaydır: arşivle, sonra geri al
    const sw = rowBySubject(mp, 'Hesabınız askıya');
    await sw.waitFor();
    await sw.evaluate((el) => {
      const r = el.getBoundingClientRect(), y = r.top + r.height / 2;
      const fire = (type, x) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y }); el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
      fire('touchstart', 320); fire('touchmove', 290); fire('touchmove', 180); fire('touchmove', 120); fire('touchend', 120);
    });
    await sw.waitFor({ state: 'detached' });
    await mp.locator('#toasts .toast-act').tap();
    await sw.waitFor();
    await rowBySubject(mp, 'Q4 raporu').locator('.row-main').tap();
    await mp.locator('.t-dock').waitFor();
    await mp.locator('.t-bar .back').tap();
    await mp.locator('#reader').waitFor({ state: 'hidden' });
    await mp.locator('.fab').tap();
    await mp.locator('.compose').waitFor();
    assert.ok(await overflow() <= 0, 'yazma penceresi yatay taşıyor');
    // tarayıcı geri tuşu: önce yazma penceresi, sonra konuşma kapanır; uygulamadan çıkılmaz
    await mp.goBack();
    await mp.locator('.compose').waitFor({ state: 'detached' });
    await rowBySubject(mp, 'Q4 raporu').locator('.row-main').tap();
    await mp.locator('.t-dock').waitFor();
    await mp.locator('.t-dock .dock-b').nth(3).tap();
    await mp.locator('.compose').waitFor();
    await mp.goBack();
    await mp.locator('.compose').waitFor({ state: 'detached' });
    assert.ok(await mp.locator('.t-dock').isVisible(), 'geri tuşu yalnız yazma penceresini kapatmalı');
    await mp.goBack();
    await mp.locator('#reader').waitFor({ state: 'hidden' });
    assert.ok(await mp.locator('#list .row').first().isVisible(), 'geri tuşu uygulamadan çıkmamalı');
    await m.close();
  });
} finally {
  await browser.close();
  await demo.stop();
}

if (problems.length) { failed++; console.log(`FAIL tarayıcı hataları (${problems.length}):\n     ${[...new Set(problems)].join('\n     ')}`); }
console.log(failed ? `\nKIRMIZI: ${failed} adım başarısız` : '\nYEŞİL: tüm arayüz adımları geçti');
process.exit(failed ? 1 : 0);
