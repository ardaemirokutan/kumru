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
  // Yeniden yükleme/gezinme sürerken yarım kalan istek ERR_ABORTED ile iptal olur (SSE'nin tetiklediği sessiz yenileme); bu beklenen iptaldir, sunucu/ağ hatası değil.
  let navigating = 0;
  for (const m of ['reload', 'goto']) { const f = page[m].bind(page); page[m] = async (...a) => { navigating++; try { return await f(...a); } finally { navigating--; } }; }
  page.on('console', (m) => { if (m.type() === 'error' && !quiet) problems.push(`[${tag}] konsol: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${tag}] sayfa hatası: ${e.message}`));
  page.on('requestfailed', (r) => { if (!r.url().endsWith('/api/events') && !(navigating && r.failure()?.errorText === 'net::ERR_ABORTED')) problems.push(`[${tag}] (${current}) istek başarısız: ${r.method()} ${r.url()} ${r.failure()?.errorText}`); });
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
    assert.equal(await page.locator('#tabs .tab').count(), 6, 'demo okul postası içerir: Okul sekmesi görünür');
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
    await page.locator('.set-tab').last().click();   // Hakkında: çıkış tüm cihazlardan çıkıştır (oturum dönemi)
    await page.locator('.dlg.settings .note', { hasText: 'tüm cihazlardan' }).waitFor();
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
    await palette('Ayarlar: Görünüm');   // tema artık Görünüm bölmesinde
    await page.locator('.seg label', { hasText: 'Koyu' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await page.locator('.seg label', { hasText: 'Sisteme göre' }).first().click();
    await page.locator('.set-tab', { hasText: 'Genel' }).click();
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

  await step('görünüm stili: Sade / Canlı / Keskin; tarayıcıda saklanır, ilk boyamadan önce uygulanır; her stil ve temada metin kontrastı >= 4.5', async () => {
    await palette('Ayarlar: Görünüm');
    await page.locator('.style-o.s-canli').click();
    await page.waitForFunction(() => document.documentElement.dataset.style === 'canli');
    assert.equal(await page.evaluate(() => localStorage.getItem('kumru.style')), 'canli');
    assert.ok(await page.locator('.style-o.s-canli input').isChecked());
    // Yeniden yüklemede stil, uygulama betiği çalışmadan önce (boot.js) kök öğede olmalı.
    await page.route(/\/js\/app\.js$/, async (r) => { await new Promise((x) => setTimeout(x, 400)); await r.continue(); });
    await page.goto(demo.origin, { waitUntil: 'commit' });
    await page.waitForFunction(() => document.documentElement.dataset.style === 'canli' && !document.querySelector('#list'));
    await page.unroute(/\/js\/app\.js$/);
    await page.waitForSelector('#list .row');
    // Kontrast: metin ve vurgu renkleri, üç opak zeminin her birinde; dolgu üstü yazı kendi dolgusunda.
    const worst = await page.evaluate(() => {
      const probe = document.createElement('span'); document.body.append(probe);
      const rgb = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number); };
      const lum = (c) => { const [r, g, b] = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const out = [];
      for (const style of ['sade', 'canli', 'keskin']) for (const theme of ['light', 'dark']) {
        document.documentElement.dataset.theme = theme;
        if (style === 'sade') delete document.documentElement.dataset.style; else document.documentElement.dataset.style = style;
        for (const bg of ['--base', '--bg', '--surface']) for (const fg of ['--text', '--text-2', '--text-3', '--accent', '--warn', '--danger', '--ok'])
          out.push({ k: `${style}/${theme} ${fg} / ${bg}`, r: ratio(rgb(fg), rgb(bg)) });
        out.push({ k: `${style}/${theme} --on-accent / --accent-fill`, r: ratio(rgb('--on-accent'), rgb('--accent-fill')) });
      }
      probe.remove();
      return out.filter((x) => x.r && x.r < 4.5).map((x) => `${x.k}: ${x.r.toFixed(2)}`);
    });
    assert.deepEqual(worst, [], 'kontrastı 4.5 altında kalan renk çifti');
    await page.reload(); await page.waitForSelector('#list .row');
    await palette('Ayarlar: Görünüm');
    await page.locator('.style-o.s-keskin').click();
    await page.waitForFunction(() => document.documentElement.dataset.style === 'keskin');
    await page.locator('.style-o.s-sade').click();
    await page.waitForFunction(() => !document.documentElement.dataset.style);
    assert.equal(await page.evaluate(() => localStorage.getItem('kumru.style')), 'sade');
    await page.keyboard.press('Escape');
  });

  await step('hesap ekleme sihirbazı: sağlayıcı (Outlook ve Microsoft 365 dahil), adımlar; hesabı kaldır', async () => {
    await palette('Hesap ekle');
    await page.locator('.prov').first().waitFor();
    assert.equal(await page.locator('.prov').count(), 7);
    // v0.3: Outlook artık "desteklenmiyor" notu değil, seçilebilir sağlayıcı (OAuth adımları aşağıda ayrıca sınanır).
    assert.equal(await page.locator('.prov', { hasText: 'Outlook.com' }).count(), 1);
    assert.equal(await page.locator('.prov', { hasText: 'Microsoft 365' }).count(), 1);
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
    await page.route(/\/api\/(threads|search)\?/, (r) => r.continue({ url: r.request().url().replace(/limit=\d+/, 'limit=8') }));
    await side('Tüm postalar').click();
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length >= 16);   // ekran dolana kadar kendiliğinden
    // Önceki adımın SSE olayı sessiz yenilemeyi tam bu anda başlatabilir; sayfa boyu 8'e indirildiği için liste kısalır ve
    // kaydırma boşa gider (yalnız bu sınamaya özgü yarış). Liste durulana kadar beklenir.
    await page.waitForTimeout(500);
    await page.locator('#list[aria-busy="false"]').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length >= 16);
    const before = await page.locator('#list .row').count();
    await page.locator('#lscroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForFunction((n) => document.querySelectorAll('#list .row').length > n, before);
    const ids = await page.locator('#list .row').evaluateAll((els) => els.map((e) => e.dataset.id));
    assert.equal(new Set(ids).size, ids.length, 'sayfalar arasında yinelenen satır var');
    await page.unroute(/\/api\/(threads|search)\?/);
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
    assert.match(await notice.innerText(), /uygulama şifresi gerekiyor/);
    assert.match(await p.locator('#status').innerText(), /Şifre kabul edilmedi/);
    await p.locator('#side .acc-mark.err').waitFor();
    await notice.locator('.btn', { hasText: 'Ne yapmalıyım?' }).click();
    const st = p.locator('.set-pane .acc', { hasText: 'deniz@example.com' }).first().locator('.acc-st.err');
    await st.waitFor();
    assert.ok(await st.locator('ol li').count() >= 1, 'sağlayıcı adımları');
    assert.match(await st.innerText(), /Şifreyi güncelle/);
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
    await p.route(/\/api\/(threads|search)\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"threads":[],"next_cursor":null}' }));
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
    // .row content-visibility:auto kullanır: çizilene dek içerik atlanır ve innerText '' döner; kutu oluşana dek bekle
    await row.locator('.otp-code').waitFor();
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

  await step('abonelikler: süz, ara, çık onay ister, hepsini arşivle + geri al, hep Bülten kuralı', async () => {
    await side('Abonelikler').click();
    await page.locator('.list-title', { hasText: 'Abonelikler' }).waitFor();
    const rows = page.locator('#list .row');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 5);
    await page.locator('#tabs .tab', { hasText: 'Okunmamış' }).click();
    await page.waitForFunction(() => { const n = document.querySelectorAll('#list .row').length; return n >= 1 && n < 5; });
    assert.equal(await page.locator('#list .row .chip.reply').count(), await page.locator('#list .row').count(), 'yalnız okunmamışı olanlar');
    await page.locator('#tabs .tab', { hasText: 'Tümü' }).click();
    // "Okunmamış" süzgecinde de tek satır olabilir: aramadan önce tam listenin geri geldiği beklenir (yoksa aşağıdaki "1 satır" koşulu eski listeyle sağlanır).
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length === 5);
    await page.locator('#q').fill('kitap');
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length === 1);
    assert.match(await rows.first().innerText(), /Kitap Kulübü/);
    await page.locator('#q').fill('');
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length === 5);
    const pw = page.locator('#list .row', { hasText: 'Product Weekly' });
    await pw.locator('.btn', { hasText: 'Çık' }).click();   // düğme adı kısa; tam açıklama aria-label'da
    assert.match(await pw.locator('.btn', { hasText: 'Çık' }).getAttribute('aria-label'), /Product Weekly aboneliğinden çık/);
    await page.locator('.dlg.small', { hasText: 'Product Weekly' }).waitFor();   // çıkış her zaman onay ister
    await page.locator('.dlg.small .btn', { hasText: 'Vazgeç' }).click();
    await pw.locator('.btn[aria-label*="hepsini arşivle"]').click();
    await toastText('1 posta arşivlendi').waitFor();
    await pw.locator('.btn[disabled][aria-label*="hepsini arşivle"]').waitFor();
    await toastAction(page).click();
    await pw.locator('.btn:not([disabled])[aria-label*="hepsini arşivle"]').waitFor();
    await pw.locator('.btn', { hasText: "Bülten'e koy" }).click();
    await pw.locator('.btn.on[aria-pressed="true"]').waitFor();
    await pw.locator('.btn.on').click();
    await pw.locator('.btn[aria-pressed="false"]', { hasText: "Bülten'e koy" }).waitFor();
  });

  await step('ekler: türe göre süz, ara, indir, konuşmaya git; .ics davet kartı', async () => {
    await side('Ekler').click();
    await page.locator('.list-title', { hasText: 'Ekler' }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('#list .file-row').length === 10);
    await page.locator('#tabs .tab', { hasText: 'PDF' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#list .file-row').length === 5);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#list .file-row .file-get').first().click()]);
    assert.match(dl.suggestedFilename(), /\.pdf$/);
    await page.locator('#tabs .tab', { hasText: 'Tümü' }).click();
    await page.locator('#q').fill('davet');
    await page.waitForFunction(() => document.querySelectorAll('#list .file-row').length === 1);
    await page.locator('#list .file-row .row-main').click();
    await page.locator('.t-subject', { hasText: 'Davet' }).waitFor();
    const card = page.locator('.cal-card');
    await card.waitFor();
    assert.match(await card.innerText(), /Ürün yol haritası toplantısı/);
    assert.match(await card.innerText(), /Toplantı odası 2/);
    assert.match(await card.innerText(), /Selin Aydın/);
    assert.match(await card.innerText(), /\d{2}:\d{2} - \d{2}:\d{2}/);
    await page.locator('#q').fill('');
    await page.waitForFunction(() => document.querySelectorAll('#list .file-row').length === 10);
  });

  await step('posta: .eml indir ve yazdır (sade baskı görünümü)', async () => {
    await nav('#/all?t=51');
    await page.locator('.t-subject', { hasText: 'Davet' }).waitFor();
    await page.locator('.msg.open .msg-acts [aria-label="Diğer"]').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.menu .mi', { hasText: '.eml olarak indir' }).click()]);
    assert.match(dl.suggestedFilename(), /\.eml$/);
    await page.evaluate(() => { window.print = () => { window.__printed = document.querySelector('#print')?.innerText || ''; }; });
    await page.locator('.msg.open .msg-acts [aria-label="Diğer"]').click();
    await page.locator('.menu .mi', { hasText: 'Yazdır' }).click();
    const printed = await page.evaluate(() => window.__printed);
    assert.match(printed, /Davet: Ürün yol haritası/);
    assert.match(printed, /selin@sirket\.example\.com/);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.locator('#print').count(), 0);
    assert.match(fs.readFileSync(path.join(ROOT, 'web/css/app.css'), 'utf8'), /@media print/);
  });

  await step('kurallar: elle oluştur + önizle, sırala, kapat, düzenle, sil', async () => {
    await side('Kurallar').click();
    await page.locator('#list .empty', { hasText: 'Henüz kural yok' }).waitFor();
    const fld = (label) => page.locator('.dlg.rule .field', { hasText: label }).locator('input, select');
    const make = async (fill) => {
      await page.locator('#list .btn.primary', { hasText: 'Yeni kural' }).click();
      await page.locator('.dlg.rule .fold summary').click();
      await fill();
      await page.locator('.dlg.rule .fold .btn', { hasText: 'Önizle' }).click();
      await page.locator('.rule-card', { hasText: 'postayı etkiliyor' }).waitFor();
    };
    await make(async () => { await fld('Gönderen alan adı').fill('sepetim.example.com'); await page.locator('.dlg.rule .check', { hasText: 'Yıldızla' }).click(); await fld('Kuralın adı').fill('Sepetim'); });
    assert.match(await page.locator('.rule-card').innerText(), /alan adı sepetim\.example\.com → Fatura, Yıldızla/);
    await fld('Konuda geçen').fill('x');   // alan değişince eski önizleme geçersiz
    assert.ok(await page.locator('.dlg.rule .dlg-foot .btn.primary').isDisabled(), 'önizlemeden kaydedilmemeli');
    await fld('Konuda geçen').fill('');
    await page.locator('.dlg.rule .fold .btn', { hasText: 'Önizle' }).click();
    await page.locator('.rule-card').waitFor();
    await page.locator('.dlg.rule .dlg-foot .btn.primary').click();
    await toastText('Kural kaydedildi').waitFor();
    await page.locator('#list .rule-row', { hasText: 'Sepetim' }).waitFor();
    await toastAction(page).click();   // var olan postalara uygulanan yıldız geri alınır
    await toastText('Geri alındı').waitFor();
    await make(async () => { await fld('Konuda geçen').fill('toplantı'); await fld('Sekme').selectOption(''); await page.locator('.dlg.rule .check', { hasText: 'Okundu yap' }).click(); await fld('Kuralın adı').fill('Toplantılar'); await page.locator('.dlg.rule .check', { hasText: 'Var olan' }).click(); });
    await page.locator('.dlg.rule .dlg-foot .btn.primary').click();
    await page.locator('.dlg.rule').waitFor({ state: 'detached' });
    const names = () => page.locator('#list .rule-row .row-who').allInnerTexts();
    await page.waitForFunction(() => document.querySelectorAll('#list .rule-row').length === 2);
    assert.deepEqual(await names(), ['Sepetim', 'Toplantılar']);
    await page.locator('#list .rule-row', { hasText: 'Toplantılar' }).locator('[aria-label="Yukarı taşı"]').click();
    await page.waitForFunction(() => document.querySelector('#list .rule-row .row-who')?.textContent === 'Toplantılar');
    await page.locator('#list .rule-row', { hasText: 'Sepetim' }).locator('.switch.mini').click();
    await page.locator('#list .rule-row.off', { hasText: 'Sepetim' }).waitFor();
    await page.locator('#list .rule-row', { hasText: 'Toplantılar' }).locator('.btn', { hasText: 'Düzenle' }).click();
    await page.locator('.dlg.rule .rule-card').waitFor();
    assert.equal(await fld('Konuda geçen').inputValue(), 'toplantı');
    await fld('Kuralın adı').fill('Toplantı postaları');
    await page.locator('.dlg.rule .fold .btn', { hasText: 'Önizle' }).click();
    await page.locator('.dlg.rule .dlg-foot .btn.primary:not([disabled])').click();
    await page.locator('#list .rule-row', { hasText: 'Toplantı postaları' }).waitFor();
    for (const n of ['Toplantı postaları', 'Sepetim']) {
      await page.locator('#list .rule-row', { hasText: n }).locator('.btn', { hasText: 'Sil' }).click();
      await page.locator('.dlg.small .btn.danger').click();
      await page.locator('#list .rule-row', { hasText: n }).waitFor({ state: 'detached' });
    }
    await page.locator('#list .empty', { hasText: 'Henüz kural yok' }).waitFor();
  });

  await step('hazır yanıt: oluştur, yazarken ekle (konu da dolar), sil; hesap değişince imza değişir', async () => {
    await palette('Hazır yanıtları yönet');
    await page.locator('.set-pane .tpl-list li').first().waitFor();
    await page.locator('.set-pane .btn', { hasText: 'Yeni hazır yanıt' }).click();
    await page.locator('.dlg.tpl .field', { hasText: 'Ad' }).first().locator('input').fill('Sınama <b>şablonu</b>');
    await page.locator('.dlg.tpl textarea').fill('Şablon metni 123');
    await page.locator('.dlg.tpl .dlg-foot .btn.primary').click();
    await page.locator('.set-pane .tpl-list li', { hasText: 'Sınama <b>şablonu</b>' }).waitFor();   // ad düz metin olarak basılır
    await page.keyboard.press('Escape');
    await openNew();
    await page.locator('.compose .c-tool-draft').click();
    await page.locator('.menu .mi', { hasText: 'Sınama <b>şablonu</b>' }).click();
    assert.match(await page.locator('.compose .c-text').inputValue(), /Şablon metni 123/);
    await page.locator('.compose .c-tool-draft').click();
    await page.locator('.menu .mi', { hasText: 'Toplantı önerisi' }).click();
    assert.equal(await subject().inputValue(), 'Toplantı');
    assert.match(await page.locator('.compose .c-text').inputValue(), /kısa bir görüşmede/);
    assert.match(await page.locator('.compose .c-text').inputValue(), /\n\nDeniz$/);
    await page.locator('.compose select.c-inp').selectOption({ index: 1 });
    assert.match(await page.locator('.compose .c-text').inputValue(), /\n\nDeniz Yılmaz\nÜrün Yöneticisi$/);
    await discard();
    await palette('Hazır yanıtları yönet');
    await page.locator('.set-pane .tpl-list li', { hasText: 'Sınama' }).locator('.btn', { hasText: 'Sil' }).click();
    await page.locator('.dlg.small .btn.danger').click();
    await page.locator('.set-pane .tpl-list li', { hasText: 'Sınama' }).waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
  });

  await step('yanıt gelmezse hatırlat: seçenek gönderime eklenir; süre dolunca işaret ve "Tamam"', async () => {
    await openNew();
    await page.locator('#c-to').fill('elif@example.net');
    await subject().fill('Hatırlatma sınaması');
    await page.locator('.compose .c-tool-bell').click();
    await page.locator('.menu .mi', { hasText: '3 gün içinde yanıt gelmezse' }).click();
    await page.locator('.compose .c-opts .chip', { hasText: '3 gün içinde yanıt gelmezse hatırlat' }).waitFor();
    const [req] = await Promise.all([page.waitForRequest((r) => r.url().endsWith('/api/send')), page.locator('.compose .c-foot .btn.primary').click()]);
    assert.equal(req.postDataJSON().remind_days, 3);
    await toastText('Gönderiliyor').waitFor();
    await toastAction(page).click();
    await page.locator('.compose .c-text').waitFor();
    await discard();
    // sürenin dolması ayrı adımda gerçek SSE ile sınanır (demo tetiği)
  });

  await step('görünümler: kayıtlı aramayı aç, aramadan kaydet, sil', async () => {
    await side('Ekli faturalar').click();
    await page.locator('.list-title', { hasText: 'Ekli faturalar' }).waitFor();
    await rowBySubject(page, 'Faturanız hazır').waitFor();
    await page.locator('#q').fill('kapadokya');
    await page.locator('.list-title', { hasText: 'Arama sonuçları' }).waitFor();
    await page.locator('#list-head .view-b').click();
    await page.locator('.dlg.small input').fill('Gezi <i>planı</i>');
    await page.locator('.dlg.small .btn.primary').click();
    await side('Gezi <i>planı</i>').waitFor();   // ad düz metin
    await page.locator('.list-title', { hasText: 'Gezi <i>planı</i>' }).waitFor();
    await side('Gelen Kutusu').click();
    await side('Gezi <i>planı</i>').click();
    await rowBySubject(page, 'Kapadokya').waitFor();
    await page.locator('#list-head .view-b.on').click();
    await page.locator('.menu .mi', { hasText: 'Görünümü sil' }).click();
    await page.locator('.dlg.small .btn.danger').click();
    await side('Gezi <i>planı</i>').waitFor({ state: 'detached' });
    await page.locator('#q').fill('');
    await page.locator('.list-title', { hasText: 'Gelen Kutusu' }).waitFor();
  });

  await step('AI: Bugün özeti, her madde kaynak konuşmaya gider', async () => {
    await side('Bugün').click();
    const items = page.locator('#list .today-i');
    await items.first().waitFor();
    assert.ok(await items.count() >= 3);
    await page.locator('#list .today-i .chip', { hasText: 'Yanıt bekliyor' }).first().waitFor();
    await items.filter({ hasText: 'Kapadokya' }).click();
    await page.locator('.t-subject', { hasText: 'Kapadokya' }).waitFor();
    assert.ok(await items.first().isVisible(), 'özet listesi açık kalmalı');
    await page.keyboard.press('Escape');
  });

  await step('AI: yazarken metni dönüştür (önizleme + Uygula); postayı çevir', async () => {
    await openNew();
    const body = page.locator('.compose .c-text');
    await body.fill('toplantı yarın 3te gelirmisin\n\nDeniz');
    await page.locator('.compose .c-tool-wand').click();
    await page.locator('.menu .mi', { hasText: 'Yazımı düzelt' }).click();
    await page.locator('.dlg.rw .rw-out .rw-text').waitFor();
    assert.equal(await body.inputValue(), 'toplantı yarın 3te gelirmisin\n\nDeniz', 'Uygula denmeden metin değişmemeli');
    await page.locator('.dlg.rw .dlg-foot .btn.primary').click();
    assert.match(await body.inputValue(), /^Toplantı yarın/);
    await page.locator('.compose .c-tool-wand').click();
    await page.locator('.menu .mi', { hasText: 'Çevir' }).click();
    await page.locator('.menu .mi', { hasText: /İngilizce|English/ }).click();
    await page.locator('.dlg.rw .rw-out .rw-text').waitFor();
    await page.locator('.dlg.rw .dlg-foot .btn', { hasText: 'Vazgeç' }).click();
    await discard();
    await nav('#/inbox?tab=newsletter');
    await rowBySubject(page, 'Five things').locator('.row-main').click();
    await page.locator('.msg.open .msg-acts [aria-label="Diğer"]').click();
    await page.locator('.menu .mi', { hasText: 'Postayı çevir' }).click();
    await page.locator('.sum.tr .tr-text', { hasText: 'Five things' }).waitFor();
    await nav('#/inbox?tab=important');
  });

  await step('yazma: panodan görsel yapıştırma ve sürükle-bırak ek olur', async () => {
    await openNew();
    const fire = (type) => page.locator('.compose .c-text').evaluate((el, ty) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], ty === 'paste' ? 'image.png' : 'birakilan.png', { type: 'image/png' }));
      el.dispatchEvent(ty === 'paste' ? new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, type);
    await fire('paste');
    await page.locator('.compose .c-files .file:not(.busy)', { hasText: /pano-.*\.png/ }).waitFor();
    await fire('drop');
    await page.locator('.compose .c-files .file:not(.busy)', { hasText: 'birakilan.png' }).waitFor();
    await discard();
  });

  await step('okunmamış sayacı: sekme başlığı canlı güncellenir', async () => {
    await rowBySubject(page, 'Bayram planı').waitFor();
    const count = () => page.evaluate(() => Number((document.title.match(/^\((\d+)\) Kumru$/) || [])[1] || 0));
    const before = await count();
    assert.ok(before > 0, `başlıkta sayı yok: ${await page.title()}`);
    const row = rowBySubject(page, 'Bayram planı');
    await row.hover(); await row.locator('.row-quick [aria-label="Okunmadı yap"]').click();
    await page.waitForFunction((n) => document.title === `(${n + 1}) Kumru`, before);
    await row.hover(); await row.locator('.row-quick [aria-label="Okundu yap"]').click();
    await page.waitForFunction((n) => document.title === `(${n}) Kumru`, before);
    // Rozet kapsamı (badge_scope) değişince motor "badge" olayı yayar; başlık yeniden hesaplanmadan güncellenir.
    const scope = (v) => page.evaluate((b) => fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ badge_scope: b }) }).then((r) => r.status), v);
    assert.equal(await scope('off'), 200);
    await page.waitForFunction(() => document.title === 'Kumru');
    assert.equal(await scope('important'), 200);
    await page.waitForFunction((n) => document.title === `(${n}) Kumru`, before);
  });

  await step('bildirim: izin kibarca sorulur; yalnız gönderen + konu; ayardan kapatılır', async () => {
    const c2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR', storageState: await ctx.storageState() });
    c2.setDefaultTimeout(8000);
    const p = await c2.newPage();
    watch(p, 'bildirim');
    await p.addInitScript(() => {
      const ES = window.EventSource; window.EventSource = class extends ES { constructor(...a) { super(...a); window.__es = this; } };
      window.__perm = 'default'; window.__notes = [];
      window.Notification = class { constructor(t, o) { window.__notes.push([t, o]); } static get permission() { return window.__perm; } static async requestPermission() { window.__perm = 'granted'; return 'granted'; } };
      if (window.ServiceWorkerRegistration) ServiceWorkerRegistration.prototype.showNotification = function (t, o) { window.__notes.push([t, o]); return Promise.resolve(); };
    });
    await p.goto(demo.origin);
    await p.waitForSelector('#list .row');
    await p.waitForFunction(() => window.__es?.readyState === 1);
    // Gerçek yol: demo tetiği gelen kutusuna posta ekler, sunucu new_mail olayını SSE ile yayar.
    const emit = () => p.evaluate(async () => { const r = await (await fetch('/api/demo/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"type":"new_mail"}' })).json(); return (await (await fetch(`/api/threads/${r.thread_id}`)).json()).messages.pop(); });
    await emit();
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => window.__notes.length), 0, 'izin verilmeden bildirim olmaz');
    const ask = p.locator('#notice .notice.ask');
    await ask.waitFor();
    await ask.locator('.btn.primary').click();
    await ask.waitFor({ state: 'detached' });
    const m = await emit();
    await p.waitForFunction(() => window.__notes.length === 1);
    const [title, opts] = await p.evaluate(() => window.__notes[0]);
    assert.equal(title, m.from.name);
    assert.equal(opts.body, m.subject);
    assert.ok(m.text.trim().length > 5 && !JSON.stringify(opts).includes(m.text.trim().slice(0, 20)), 'bildirimde gövde metni olmamalı');
    await p.keyboard.press('Control+k'); await p.locator('.pal-i').fill('Ayarlar: Genel'); await p.keyboard.press('Enter');
    await p.locator('.set-pane .switch', { hasText: 'Yeni önemli posta bildirimi' }).click();
    await p.waitForFunction(async () => (await (await fetch('/api/settings')).json()).notify === false);
    await emit();
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => window.__notes.length), 1, 'ayar kapalıyken bildirim olmaz');
    await p.locator('.set-pane .switch', { hasText: 'Yeni önemli posta bildirimi' }).click();
    await p.waitForFunction(async () => (await (await fetch('/api/settings')).json()).notify === true);
    await c2.close();
  });

  await step('masaüstünde tarayıcı geri tuşu: önce yazma penceresi, sonra konuşma kapanır', async () => {
    await nav('#/inbox?tab=important');
    await rowBySubject(page, 'Q4 raporu').locator('.row-main').click();
    await page.locator('.t-subject', { hasText: 'Q4 raporu' }).waitFor();
    await page.keyboard.press('c');
    await page.locator('.compose').waitFor();
    await page.goBack();
    await page.locator('.compose').waitFor({ state: 'detached' });
    assert.ok(await page.locator('.t-subject', { hasText: 'Q4 raporu' }).isVisible(), 'geri tuşu yalnız yazma penceresini kapatmalı');
    await page.goBack();
    await page.locator('.reader-empty').waitFor();
    assert.ok(await rowBySubject(page, 'Q4 raporu').isVisible(), 'geri tuşu uygulamadan çıkmamalı');
  });

  await step('komut paleti ve kısayol listesi yeni eylemleri içerir', async () => {
    for (const [q, want] of [['abonelik', /Abonelikler/], ['ekler', /Ekler/], ['kurallar', /Kurallar/], ['bugün', /Bugün/], ['hazır yanıt', /Hazır yanıt/], ['konuşmayı seç', /Konuşmayı seç/], ['ekli fatura', /Görünümler: Ekli faturalar/]]) {
      await page.keyboard.press('Control+k');
      await page.locator('.pal-i').fill(q);
      assert.match(await page.locator('.pal-it.on').innerText(), want, `palet: ${q}`);
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('?');
    const help = await page.locator('.dlg.help').innerText();
    for (const w of ['Konuşmayı seç / bırak', 'Sessize al', 'Bugün']) assert.ok(help.includes(w), `kısayol listesinde yok: ${w}`);
    await page.keyboard.press('Escape');
  });

  await step('sessize al + geri al; toplu taşıma: tek hesap taşınır, karışık hesap uyarı verir', async () => {
    await nav('#/inbox?tab=important');
    const a = rowBySubject(page, 'Bayram planı'), b = rowBySubject(page, 'Intro call');
    await a.locator('.row-main').click();
    await page.locator('.t-subject', { hasText: 'Bayram planı' }).waitFor();
    await page.keyboard.press('m');
    await toastText('Sessize alındı').waitFor();
    await a.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await a.waitFor();
    await page.keyboard.press('Escape');
    await a.hover(); await a.locator('.row-check').click();
    await b.hover(); await b.locator('.row-check').click();
    await page.locator('#bulk [aria-label="Klasöre taşı"]').click();
    await toastText('farklı hesaplardan').waitFor();
    assert.equal(await page.locator('.menu').count(), 0);
    await b.hover(); await b.locator('.row-check').click();
    await page.locator('#bulk .bulk-n', { hasText: '1 seçildi' }).waitFor();
    await page.locator('#bulk [aria-label="Klasöre taşı"]').click();
    await page.locator('.menu .mi', { hasText: 'Arşiv' }).click();
    await a.waitFor({ state: 'detached' });
    await toastAction(page).click();
    await a.waitFor();
  });

  await step('sihirbaz: Gmail için 2 adımlı doğrulama şartı ve uygulama şifresi sayfası bağlantısı', async () => {
    await palette('Hesap ekle');
    await page.locator('.prov', { hasText: 'Gmail' }).click();
    assert.match(await page.locator('.wiz-help .note.warn').innerText(), /2 adımlı doğrulama açık olmalı/);
    const link = page.locator('.wiz-help a.btn');
    assert.equal(await link.getAttribute('href'), 'https://myaccount.google.com/apppasswords');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await link.getAttribute('target'), '_blank');
    await page.keyboard.press('Escape');
  });

  // ---- Codex (Astra) bulguları ve API 0.2.0 ----
  const api = (method, url, body, p = page) => p.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [method, url, body]);

  await step('seçim: "listenin tamamını seç" sürerken kutu değişirse eski görünümün postaları seçilmez', async () => {
    await page.route(/\/api\/(threads|search)\?/, async (r) => { if (r.request().url().includes('limit=200')) await new Promise((x) => setTimeout(x, 700)); await r.continue({ url: r.request().url().replace(/limit=\d+/, 'limit=8') }); });
    await side('Tüm postalar').click();
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length >= 16);
    await page.waitForTimeout(500);
    const first = page.locator('#list .row').first();
    await first.hover(); await first.locator('.row-check').click();
    await page.locator('#bulk .linkb', { hasText: 'Görünenlerin tümünü seç' }).click();
    await page.locator('#bulk .linkb', { hasText: 'Listenin tamamını seç' }).click();
    await side('Gelen Kutusu').click();   // istekler sürerken kutu değişir
    await rowBySubject(page, 'Q4 raporu').waitFor();
    await page.waitForTimeout(3500);
    assert.equal(await page.locator('#list .row.picked').count(), 0, 'yeni görünümde seçili satır olmamalı');
    assert.ok(!await page.locator('#bulk').isVisible(), 'eski görünümün kimlikleri seçime yazıldı');
    // aynı görünümde kalınırsa tamamı seçilir; yüklenmemiş konuşmaların hesabı ve okunmamış bilgisi de bilinir
    await nav(`#/all?q=${encodeURIComponent('to:deniz@example.com')}`);
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length >= 16);
    await page.waitForTimeout(500);
    const total = await page.evaluate(async (q) => { const out = []; let c = ''; do { const d = await (await fetch(`/api/threads?box=all&limit=200&q=${q}${c ? `&cursor=${encodeURIComponent(c)}` : ''}`)).json(); out.push(...d.threads); c = d.next_cursor; } while (c); return out; }, encodeURIComponent('to:deniz@example.com'));
    assert.ok(total.length > 16 && total.every((x) => x.account_id === 1), 'sınama verisi: tek hesap, birden çok sayfa');
    const f2 = page.locator('#list .row').first();
    await f2.hover(); await f2.locator('.row-check').click();
    await page.locator('#bulk .linkb', { hasText: 'Görünenlerin tümünü seç' }).click();
    await page.locator('#bulk .linkb', { hasText: 'Listenin tamamını seç' }).click();
    await page.locator('#bulk .bulk-n', { hasText: `${total.length} seçildi` }).waitFor();
    await page.locator('#bulk [aria-label="Klasöre taşı"]').click();
    await page.locator('.menu .mi', { hasText: 'Arşiv' }).waitFor();   // tek hesap: "karışık" sayılmamalı
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#bulk [aria-label="Okundu yap"]').count(), total.some((x) => x.unread) ? 1 : 0, 'okunmamış bilgisi yüklenmemiş sayfalardan da gelmeli');
    await page.keyboard.press('Escape');
    await page.unroute(/\/api\/(threads|search)\?/);
    await nav('#/inbox?tab=important');
    await rowBySubject(page, 'Q4 raporu').waitFor();
  });

  await step('sessize al: geri al sessiz bayrağını da kaldırır', async () => {
    const a = rowBySubject(page, 'Bayram planı');
    const id = Number(await a.getAttribute('data-id'));
    await a.hover(); await a.locator('.row-check').click();
    await page.locator('#bulk [aria-label="Diğer"]').click();
    await page.locator('.menu .mi', { hasText: 'Sessize al' }).click();
    await a.waitFor({ state: 'detached' });
    assert.equal((await api('GET', `/api/threads/${id}`)).thread.muted, true);
    await toastAction(page).click();
    await a.waitFor();
    assert.equal((await api('GET', `/api/threads/${id}`)).thread.muted, false, 'geri alınca konuşma sessizde kaldı');
  });

  await step('hatırlatma seçimi taslağa kaydedilir ve taslak açılınca geri gelir', async () => {
    await openNew();
    await page.locator('#c-to').fill('elif@example.net');
    await subject().fill('Hatırlatmalı taslak');
    await page.locator('.compose .c-status', { hasText: 'Taslak kaydedildi' }).waitFor({ timeout: 6000 });
    await page.locator('.compose .c-tool-bell').click();
    await page.locator('.menu .mi', { hasText: '7 gün içinde yanıt gelmezse' }).click();
    await page.locator('.compose [aria-label="Taslağı kaydet ve kapat"]').click();
    await page.locator('.compose').waitFor({ state: 'detached' });
    const d = (await drafts()).find((x) => x.subject === 'Hatırlatmalı taslak');
    assert.equal(d?.remind_days, 7, 'taslakta remind_days yok');
    await side('Taslaklar').click();
    await page.locator('#list .row', { hasText: 'Hatırlatmalı taslak' }).locator('.row-main').click();
    await page.locator('.compose .c-opts .chip', { hasText: '7 gün içinde yanıt gelmezse hatırlat' }).waitFor();
    await discard();
    await side('Gelen Kutusu').click();
  });

  await step('Bugün: ayrıldıktan sonra gelen yavaş yanıt gidilen kutunun sayfalamasını bozmaz', async () => {
    await page.route(/\/api\/ai\/today$/, async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
    await page.route(/\/api\/(threads|search)\?/, (r) => r.continue({ url: r.request().url().replace(/limit=\d+/, 'limit=8') }));
    await side('Bugün').click();
    await side('Tüm postalar').click();
    await page.waitForFunction(() => document.querySelectorAll('#list .row').length >= 16);
    await page.waitForTimeout(2200);   // geç yanıt bu sırada gelir
    await page.locator('#list[aria-busy="false"]').waitFor();
    const before = await page.locator('#list .row').count();
    await page.locator('#lscroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForFunction((n) => document.querySelectorAll('#list .row').length > n, before);
    await page.unroute(/\/api\/(threads|search)\?/); await page.unroute(/\/api\/ai\/today$/);
    await side('Gelen Kutusu').click();
  });

  await step('abonelikler: çıkış bilgisi olmayan satırda "Çık" yok, diğer eylemler duruyor', async () => {
    await page.route(/\/api\/subscriptions$/, async (r) => { const res = await r.fetch(), d = await res.json(); d.subscriptions[0].unsubscribe = null; await r.fulfill({ response: res, json: d }); });
    await side('Abonelikler').click();
    const row = page.locator('#list .row').first();
    await row.locator('.btn', { hasText: "Bülten'e koy" }).waitFor();
    assert.equal(await row.locator('.btn:not([disabled])', { hasText: 'Çık' }).count(), 0);
    assert.equal(await row.locator('.btn', { hasText: "Bülten'e koy" }).count(), 1);
    assert.equal(await page.locator('#list .row').nth(1).locator('.btn:not([disabled])', { hasText: 'Çık' }).count(), 1);
    await page.unroute(/\/api\/subscriptions$/);
  });

  await step('kurallar: önizlemeden sonra yalnız ad değişirse yeni ad kaydedilir; sınırdaki sıra düğmeleri gerçekten kapalı', async () => {
    for (const n of ['Bir', 'İki']) await api('POST', '/api/rules', { description: n, rule: { match: { subject_contains: `sınama-${n}` }, category: 'other' }, apply_existing: false });
    await side('Kurallar').click();
    const row = (n) => page.locator('#list .rule-row', { hasText: n });
    await row('Bir').waitFor();
    assert.ok(await row('Bir').locator('[aria-label="Yukarı taşı"]').isDisabled(), 'ilk kuralın Yukarı düğmesi klavyeye de kapalı olmalı');
    assert.ok(await row('İki').locator('[aria-label="Aşağı taşı"]').isDisabled(), 'son kuralın Aşağı düğmesi klavyeye de kapalı olmalı');
    assert.ok(!await row('İki').locator('[aria-label="Yukarı taşı"]').isDisabled());
    await row('Bir').locator('.btn', { hasText: 'Düzenle' }).click();
    await page.locator('.dlg.rule .rule-card').waitFor();
    await page.locator('.dlg.rule .field', { hasText: 'Kuralın adı' }).locator('input').fill('Birinci kural');
    await page.locator('.dlg.rule .dlg-foot .btn.primary:not([disabled])').click();
    await row('Birinci kural').waitFor();
    for (const r of (await api('GET', '/api/rules')).rules) await api('DELETE', `/api/rules/${r.id}`);
    await side('Gelen Kutusu').click();
  });

  await step('görünüm yeniden adlandırılır', async () => {
    await side('Ekli faturalar').click();
    await page.locator('#list-head .view-b').click();
    await page.locator('.menu .mi', { hasText: 'Yeniden adlandır' }).click();
    await page.locator('.dlg.small input').fill('Faturalar (ekli)');
    await page.locator('.dlg.small .btn.primary').click();
    await side('Faturalar (ekli)').waitFor();
    await page.locator('.list-title', { hasText: 'Faturalar (ekli)' }).waitFor();
    await page.locator('#list-head .view-b').click();
    await page.locator('.menu .mi', { hasText: 'Yeniden adlandır' }).click();
    await page.locator('.dlg.small input').fill('Ekli faturalar');
    await page.locator('.dlg.small .btn.primary').click();
    await side('Ekli faturalar').waitFor();
    await side('Gelen Kutusu').click();
  });

  await step('kimlik hatası: "Şifreyi güncelle" kutusu; reddedilirse neden gösterilir, hesap silinmez', async () => {
    const { p, emit } = await withEvents();
    await emit('sync', { account_id: 1, state: 'error', status: { state: 'auth_error', error: { code: 'auth_failed', message: 'x' }, last_sync: null } });
    await p.locator('#notice .notice.err .btn', { hasText: 'Ne yapmalıyım' }).click();
    const acc = p.locator('.set-pane .acc', { hasText: 'deniz@example.com' }).first();
    const box = acc.locator('.acc-pw');
    await box.locator('input[type=password]').waitFor();
    assert.ok(!/kaldırıp/.test(await acc.innerText()), 'hesabı silip yeniden ekleme önerilmemeli');
    await p.route(/\/api\/accounts\/1$/, (r) => r.fulfill({ status: 422, contentType: 'application/json', body: '{"error":{"code":"connection_failed","message":"x","imap":{"ok":false,"code":"auth_failed","message":"x"},"smtp":{"ok":true}}}' }));
    await box.locator('input[type=password]').fill('yanlis');
    quiet = true;
    await box.locator('.btn.primary').click();
    await box.locator('.form-err', { hasText: 'kabul edilmedi' }).waitFor();
    quiet = false;
    await p.unroute(/\/api\/accounts\/1$/);
    await box.locator('input[type=password]').fill('abcd efgh ijkl mnop');
    const [req] = await Promise.all([p.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/api/accounts/1')), box.locator('.btn.primary').click()]);
    assert.deepEqual(req.postDataJSON(), { password: 'abcd efgh ijkl mnop' });
    await p.locator('#toasts .toast', { hasText: 'Şifre güncellendi' }).waitFor();
    assert.equal((await api('GET', '/api/accounts', undefined, p)).accounts.length, 2);
    await p.close();
  });

  // ---- v0.6 özellikleri ----
  const settingsTab = async (p, name) => { await p.keyboard.press('Control+k'); await p.locator('.pal-i').fill('ayarlar'); await p.keyboard.press('Enter'); await p.locator('.dlg.settings').waitFor(); await p.locator('.set-tab', { hasText: name }).click(); };
  const closeSettings = async (p) => { await p.keyboard.press('Escape'); await p.locator('.dlg.settings').waitFor({ state: 'detached' }); };

  await step('v0.6 arama: süzgeç çipleri kaldırılır, En alakalı sıralama, eşleşme vurgulanır', async () => {
    await page.goto(`${demo.origin}/#/all?q=${encodeURIComponent('is:unread has:attachment')}`);
    await page.locator('#sinfo .sf .chip').nth(1).waitFor();
    assert.equal(await page.locator('#sinfo .sf .chip').count(), 2, 'iki süzgeç çipi');
    assert.equal(await page.locator('#sinfo .seg').count(), 0, 'metin parçası yokken sıralama gösterilmez');
    await page.locator('#sinfo .sf .chip').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#sinfo .sf .chip').length === 1);
    assert.doesNotMatch(decodeURIComponent(page.url()), /is:unread/);
    await page.goto(`${demo.origin}/#/all?q=rapor`);
    await page.locator('#sinfo .seg').waitFor();
    await page.locator('#list mark').first().waitFor();
    await page.locator('#sinfo .seg label', { hasText: 'En alakalı' }).click();
    await page.waitForFunction(() => location.hash.includes('s=relevance'));
    await page.locator('#list .row').first().waitFor();
    assert.ok(await page.locator('#list mark').count() >= 1, 'vurgu sıralamada da durur');
    const hints = await page.locator('.hints .hint').allInnerTexts();
    assert.ok(['in:', 'is:unread', 'after:dün', 'before:bugün'].every((x) => hints.includes(x)), 'yeni süzgeç ipuçları');
    await page.goto(`${demo.origin}/#/inbox?tab=important`);
    await page.waitForSelector('#list .row');
  });

  await step('v0.6 Okul: sekme okul postasını gösterir; alan adı ekle/kaldır; kategori menüsünde Okul var', async () => {
    await page.locator('#tabs .tab', { hasText: 'Okul' }).click();
    await rowBySubject(page, 'Veli toplantısı').waitFor();
    await rowBySubject(page, 'Veli toplantısı').locator('.row-main').click();
    await page.locator('.t-chips .chip', { hasText: 'Okul' }).first().click();
    assert.ok(await page.locator('.menu .mi', { hasText: 'Okul' }).count() >= 1);
    await page.keyboard.press('Escape');
    await settingsTab(page, 'Gelen kutusu');
    const sec = page.locator('.set-pane section', { hasText: 'Okul alan adları' });
    await sec.locator('input').fill('okul.example.net');
    const [req] = await Promise.all([page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/api/settings')), sec.locator('button[type=submit]').click()]);
    assert.ok(req.postDataJSON().school_domains.includes('okul.example.net'));
    await sec.locator('li', { hasText: 'okul.example.net' }).waitFor();
    await sec.locator('li', { hasText: 'okul.example.net' }).locator('.btn').click();
    await page.waitForFunction(() => ![...document.querySelectorAll('.set-pane li')].some((x) => x.textContent.includes('okul.example.net')));
    await closeSettings(page);
    await page.goto(`${demo.origin}/#/inbox?tab=important`);
    await page.waitForSelector('#list .row');
  });

  await step('v0.6 hesap durumu: bağlantı yok satırı son eşitlemeyi gösterir; "Yeniden dene" eşitleme ucunu çağırır', async () => {
    const { p, emit } = await withEvents();
    await emit('sync', { account_id: 1, state: 'error', status: { state: 'offline', error: { code: 'connect_failed', message: 'x' }, last_sync: Date.now() - 3600e3 } });
    const [req] = await Promise.all([p.waitForRequest((r) => r.method() === 'POST' && /\/api\/accounts\/1\/sync$/.test(r.url())), p.locator('#notice .notice .btn', { hasText: 'Yeniden dene' }).click()]);
    assert.ok(req);
    await p.keyboard.press('Control+k'); await p.locator('.pal-i').fill('ayarlar'); await p.keyboard.press('Enter');
    await p.locator('.set-tab', { hasText: 'Hesaplar' }).click();
    const st = p.locator('.set-pane .acc-st').first();
    await st.locator('.btn', { hasText: 'Yeniden dene' }).waitFor();
    await st.getByText('Son eşitleme').waitFor();
    await emit('sync', { account_id: 1, state: 'connected', status: { state: 'connected', error: null, last_sync: Date.now() } });
    await p.waitForFunction(() => !document.querySelector('.set-pane .acc-st .btn'));   // durum yerinde yenilendi, buton gitti
    await p.close();
  });

  await step('v0.6 Depolama: boyutlar, önbelleği temizle onaylı, ek saklama süresi kaydedilir', async () => {
    await settingsTab(page, 'Depolama');
    await page.locator('.st-bar').waitFor();
    assert.equal(await page.locator('.st-list li').count(), 3);
    await page.locator('.set-pane .btn', { hasText: 'Önbelleği temizle' }).click();
    await page.locator('.dlg.small').waitFor();
    await page.locator('.dlg.small .btn', { hasText: 'Vazgeç' }).click();
    await page.locator('.dlg.small').waitFor({ state: 'detached' });
    await page.locator('.set-pane .btn', { hasText: 'Önbelleği temizle' }).click();
    const [req] = await Promise.all([page.waitForRequest((r) => r.url().endsWith('/api/storage/clear')), page.locator('.dlg.small .btn.danger').click()]);
    assert.equal(req.postDataJSON().cache, true);
    await page.locator('#toasts .toast', { hasText: 'boşaltıldı' }).waitFor();
    await page.locator('.set-pane select').selectOption('90');
    await page.waitForFunction(async () => (await (await fetch('/api/settings')).json()).attachment_keep_days === 90);
    await page.locator('.set-pane select').selectOption('0');
    await closeSettings(page);
  });

  await step('v0.6 görselleri otomatik göster ayarı; AI ana anahtarı AI öğelerini gizler ve geri getirir', async () => {
    await settingsTab(page, 'Genel');
    await page.locator('.set-pane .switch', { hasText: 'Görselleri otomatik göster' }).click();
    await page.waitForFunction(async () => (await (await fetch('/api/settings')).json()).images_auto === true);
    await page.locator('.set-pane .switch', { hasText: 'Görselleri otomatik göster' }).click();
    await page.waitForFunction(async () => (await (await fetch('/api/settings')).json()).images_auto === false);
    await page.locator('.set-tab', { hasText: 'Yapay zekâ' }).click();
    const master = page.locator('.set-pane .switch', { hasText: 'Kapalıyken hiçbir AI isteği' });
    await master.waitFor();
    assert.ok(await page.locator('.set-pane .switch', { hasText: 'Otomatik özet' }).count() === 1, 'otomatik özet anahtarı');
    await master.click();
    await page.locator('.set-pane', { hasText: 'Yapay zekâ kapalı' }).waitFor();
    assert.equal(await page.locator('.set-pane select, .set-pane input[type=password]').count(), 0, 'kapalıyken sağlayıcı ayarı yok');
    await closeSettings(page);
    await rowBySubject(page, 'Q4 raporu').locator('.row-main').click();
    await page.locator('.t-chips').waitFor();
    assert.equal(await page.locator('#sum-btn').count(), 0, 'AI kapalıyken Özetle yok');
    assert.equal(await page.locator('.side-foot .nav-i', { hasText: 'Gelen kutuna sor' }).count(), 0);
    await settingsTab(page, 'Yapay zekâ');
    await page.locator('.set-pane .switch', { hasText: 'Kapalıyken hiçbir AI isteği' }).click();
    await page.locator('.set-pane .switch', { hasText: 'Otomatik özet' }).waitFor();
    await closeSettings(page);
    await page.locator('#sum-btn').waitFor();
  });

  await step('v0.6 özet dayanakları: dayanaksız madde gösterilmez, numaralı işaret alıntıyı vurgular; otomatik özet anahtarı', async () => {
    const d = await api('GET', '/api/threads/20');
    const m = d.messages.find((x) => (x.text || '').length > 40);
    const quote = m.text.slice(10, 40), asked = [];
    await page.route(/\/api\/ai\/summary$/, (r) => { asked.push(1); return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ points: ['Dayanaklı madde.', 'Uydurma madde.'], asked_of_you: null, truncated: false,
      sources: [{ point: 1, message_id: m.id, quote, offset: 10 }] }) }); });
    await page.goto(`${demo.origin}/#/inbox?tab=important&t=20`);
    await page.locator('#sum-btn').click();
    await page.locator('.sum li', { hasText: 'Dayanaklı madde.' }).waitFor();
    assert.equal(await page.locator('.sum li', { hasText: 'Uydurma madde.' }).count(), 0, 'dayanaksız madde gösterilmez');
    await page.locator('.sum .src-n').click();
    const q = page.locator('.quote-hl');
    await q.waitFor();
    assert.equal((await q.locator('mark').innerText()).replace(/\s+/g, ' '), quote.replace(/\s+/g, ' '));
    // otomatik özet: motor auto_summary derse özet kendiliğinden istenir; ayar kapalıysa istenmez
    await page.route(/\/api\/threads\/\d+(\?|$)/, async (r) => { const res = await r.fetch(); const j = await res.json(); j.auto_summary = true; await r.fulfill({ response: res, json: j }); });
    asked.length = 0;
    await page.goto(`${demo.origin}/#/inbox?tab=important&t=21`);
    await page.reload();
    await page.locator('.sum').waitFor();
    assert.ok(asked.length >= 1, 'otomatik özet istendi');
    await api('PATCH', '/api/settings', { ai_features: { auto_summary: false } });
    asked.length = 0;
    await page.goto(`${demo.origin}/#/inbox?tab=important&t=22`);
    await page.reload();
    await page.locator('.t-subject').waitFor();
    await page.waitForTimeout(500);
    assert.equal(asked.length, 0, 'otomatik özet kapalıyken istek yok');
    await api('PATCH', '/api/settings', { ai_features: { auto_summary: true } });
    await page.unroute(/\/api\/ai\/summary$/); await page.unroute(/\/api\/threads\/\d+(\?|$)/);
    await page.goto(`${demo.origin}/#/inbox?tab=important`);
    await page.waitForSelector('#list .row');
  });

  await step('gerçek SSE (demo tetiği): yeni posta sayacı artırır; hatırlatma işareti ve "Tamam"', async () => {
    await nav('#/inbox?tab=important');
    await rowBySubject(page, 'Q4 raporu').waitFor();
    const before = await page.evaluate(() => Number((document.title.match(/^\((\d+)\)/) || [])[1] || 0));
    const r = await api('POST', '/api/demo/event', { type: 'new_mail' });
    await page.waitForFunction((n) => document.title === `(${n + 1}) Kumru`, before);
    await page.locator(`#list .row.unread[data-id="${r.thread_id}"]`).waitFor();
    await api('POST', '/api/demo/event', { type: 'reminder', thread_id: 20 });
    await toastText('Beklediğiniz yanıt gelmedi').waitFor();
    const row = rowBySubject(page, 'Q4 raporu');
    await row.locator('.chip', { hasText: 'Yanıt gelmedi' }).waitFor();
    await page.locator('#toasts .toast-act', { hasText: 'Göster' }).click();
    await page.locator('.remind-note .btn').click();
    await page.locator('.remind-note').waitFor({ state: 'detached' });
    await nav('#/inbox?tab=important');
    await row.waitFor();
    assert.equal(await row.locator('.chip', { hasText: 'Yanıt gelmedi' }).count(), 0);
  });

  await step('gerçek uzak ek (demo): ilerleme gösterir, iner, hazır olur', async () => {
    await side('Ekler').click();
    const row = page.locator('#list .file-row', { hasText: 'Q4-rapor-taslak.xlsx' });
    await row.waitFor();
    assert.match(await row.textContent(), /sunucuda/);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), row.locator('.file-get').click(), row.locator('.row-snip', { hasText: /İndiriliyor\.\.\. %[1-9]/ }).waitFor()]);   // %0'dan sonra gerçek ilerleme olayı
    assert.equal(dl.suggestedFilename(), 'Q4-rapor-taslak.xlsx');
    await page.locator('#list .file-row a.file-get[download="Q4-rapor-taslak.xlsx"]').waitFor();
    await page.waitForFunction(() => !/sunucuda/.test([...document.querySelectorAll('#list .file-row')].find((e) => e.textContent.includes('Q4-rapor-taslak.xlsx'))?.textContent || 'sunucuda'));
    await page.keyboard.press('Escape');
    await side('Gelen Kutusu').click();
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

  // ---- OAuth ile giriş (v0.3). Demo sunucu OAuth'u kapalı döndürür (reason: demo) ve gerçek Microsoft/Google akışı ağsız
  // taklit edilemez: bu adımlarda /api/oauth/* yanıtları page.route ile taklit edilir; ayar kaydı gerçek sunucuya gider. ----
  const J = (r, o, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(o) });
  const SETUP = { url: 'https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app', tr: ['Birinci adım (sınama).', 'İkinci adım (sınama).'], en: ['Step one.', 'Step two.'] };
  const oaStatus = (ms, g) => page.route(/\/api\/oauth\/status$/, (r) => J(r, {
    microsoft: { available: ms === null, reason: ms, message: 'sınama', flow: 'device_code', providers: ['outlook', 'microsoft365'], setup: SETUP },
    google: { available: g === null, reason: g, message: 'sınama', flow: 'redirect', providers: ['gmail'], setup: SETUP } }));
  const PENDING = { flow_id: 'f1', state: 'pending', user_code: 'ABCD-1234', verification_uri: 'https://login.microsoft.com/device', expires_in: 900, interval: 5, email: 'ad@outlook.com' };
  // Akış taklidi: answers sırayla döner (sonuncusu yinelenir); başlatma gövdeleri ve iptal çağrıları kaydedilir.
  const oaFlow = async (kind, startBody, answers) => {
    const log = { starts: [], cancelled: 0, polls: 0 };
    await page.route(new RegExp(`/api/oauth/${kind}/start$`), (r) => { log.starts.push(r.request().postDataJSON()); return J(r, startBody); });
    await page.route(/\/api\/oauth\/flows\/f1$/, (r) => {
      if (r.request().method() === 'DELETE') { log.cancelled++; return J(r, { flow_id: 'f1', kind, state: 'cancelled', error: null }); }
      const a = answers[Math.min(log.polls++, answers.length - 1)];
      return J(r, { flow_id: 'f1', kind, expires_in: 880, interval: 5, error: null, reauthorized: false, ...a });
    });
    return log;
  };
  const oaClear = async () => { await page.unroute(/\/api\/oauth\/status$/); await page.unroute(/\/api\/oauth\/(microsoft|google)\/start$/).catch(() => {}); await page.unroute(/\/api\/oauth\/flows\/f1$/).catch(() => {}); };
  const outlook = async () => { await palette('Hesap ekle'); await page.locator('.prov', { hasText: 'Outlook.com' }).click(); };
  const msStart = async () => { await outlook(); await page.locator('.wiz input[type=email]').fill('ad@outlook.com'); await page.locator('.wiz .btn.primary', { hasText: 'Microsoft ile giriş yap' }).click(); await page.locator('.oa-code').waitFor(); };

  await step('OAuth (taklit yanıt, page.route): kimlik girilmemişse dürüst açıklama + Ayarlar; Outlook şifre formu göstermez; kimlik kaydet/sil (gerçek uç)', async () => {
    await oaStatus('no_client_id', 'no_client_id');
    await outlook();
    await page.locator('.oa-setup', { hasText: 'Bu giriş için bir uygulama kimliği gerekiyor' }).waitFor();
    assert.equal(await page.locator('.wiz input[type=password]').count(), 0, 'oauth_only sağlayıcıda şifre formu olmamalı');
    assert.equal(await page.locator('.oa-setup ol li').count(), 2, 'kurulum adımları');
    assert.match(await page.locator('.oa-setup').innerText(), /genel istemci akışlarına izin ver/);
    assert.equal(await page.locator('.wiz .btn', { hasText: 'Microsoft ile giriş yap' }).count(), 0, 'kimlik yokken giriş düğmesi olmamalı');
    // Gmail: Google düğmesi yok, neden yazıyor, uygulama şifresi formu duruyor
    await page.locator('.wiz .btn', { hasText: 'Geri' }).click();
    await page.locator('.prov', { hasText: 'Gmail' }).click();
    await page.locator('.wiz input[type=password]').waitFor();
    assert.equal(await page.locator('#oa-google').count(), 0, 'kimlik yokken Google düğmesi görünmemeli');
    assert.match(await page.locator('.oa-gnote').innerText(), /uygulama kimliği gerekiyor/);
    await page.locator('.oa-gnote .linkb').click();
    await page.locator('.set-tab.on', { hasText: 'Giriş kimlikleri' }).waitFor();
    assert.equal(await page.locator('.dlg.wizard').count(), 0, 'sihirbaz kapanmalı');
    // kimlik ve sır gerçek ayar ucuna kaydedilir; sır geri gösterilmez
    await page.locator('#oa-ms-id').fill('11111111-2222-3333-4444-555555555555');
    await page.locator('.acc[aria-label=Microsoft] .btn.primary').click();
    await toastText('Kaydedildi').waitFor();
    await page.waitForFunction(() => document.querySelector('#oa-ms-id')?.value === '11111111-2222-3333-4444-555555555555' && !!document.querySelector('.acc[aria-label=Microsoft] .danger-o'));
    await page.locator('#oa-g-id').fill('sinama.apps.googleusercontent.com');
    await page.locator('#oa-g-secret').fill('GOCSPX-sinama');
    await page.locator('.acc[aria-label=Google] .btn.primary').click();
    await page.waitForFunction(() => document.querySelector('#oa-g-secret')?.placeholder.startsWith('Kayıtlı') && document.querySelector('#oa-g-secret').value === '');
    const st = await page.evaluate(async () => (await fetch('/api/settings')).json());
    assert.equal(st.oauth_microsoft_client_id, '11111111-2222-3333-4444-555555555555');
    assert.equal(st.oauth_google_has_secret, true);
    assert.ok(!JSON.stringify(st).includes('GOCSPX'), 'sır hiçbir yanıtta dönmemeli');
    await page.locator('.acc[aria-label=Google] .danger-o').click();
    await page.waitForFunction(() => document.querySelector('#oa-g-id')?.value === '' && !document.querySelector('.acc[aria-label=Google] .danger-o'));
    await page.locator('.acc[aria-label=Microsoft] .danger-o').click();
    await page.waitForFunction(() => document.querySelector('#oa-ms-id')?.value === '' && !document.querySelector('.acc[aria-label=Microsoft] .danger-o'));
    const st2 = await page.evaluate(async () => (await fetch('/api/settings')).json());
    assert.ok(!st2.oauth_microsoft_client_id && !st2.oauth_google_client_id && !st2.oauth_google_has_secret, 'kimlikler silinmeli');
    await page.keyboard.press('Escape');
    await oaClear();
  });

  await step('OAuth (taklit yanıt, page.route): Microsoft cihaz kodu mutlu yol; kapatırken uyarı + iptal ucu', async () => {
    await oaStatus(null, 'no_client_id');
    const log = await oaFlow('microsoft', PENDING, [{ state: 'pending' }, { state: 'done', account: { id: 99, auth: 'oauth' } }]);
    await msStart();
    assert.deepEqual(log.starts[0], { provider: 'outlook', email: 'ad@outlook.com' });
    assert.equal(await page.locator('.oa-code').innerText(), 'ABCD-1234');
    const open = page.locator('.oa-open');
    assert.equal(await open.getAttribute('href'), 'https://login.microsoft.com/device');
    assert.equal(await open.getAttribute('target'), '_blank');
    assert.match(await open.getAttribute('rel'), /noopener/);
    assert.match(await page.locator('.oa-left').innerText(), /Kalan süre 1[45]:\d\d/);
    assert.ok(await page.locator('.oa-codebox .copy-b').isVisible(), 'kod kopyalanabilir olmalı');
    await page.locator('.wiz .empty', { hasText: 'Hesabınız bağlandı' }).waitFor();   // yoklama: bekliyor -> tamam
    assert.ok(log.polls >= 2, 'akış yoklanmalı');
    assert.equal(log.cancelled, 0);
    await page.locator('.wiz .empty .btn.primary').click();
    await page.locator('.dlg.wizard').waitFor({ state: 'detached' });
    // akış sürerken kapatma: önce sorulur, onaylanırsa iptal ucu çağrılır
    await page.unroute(/\/api\/oauth\/flows\/f1$/); await page.unroute(/\/api\/oauth\/microsoft\/start$/);
    const log2 = await oaFlow('microsoft', PENDING, [{ state: 'pending' }]);
    await msStart();
    await page.locator('.dlg.wizard .dlg-head .ib').click();
    await page.locator('.dlg.small', { hasText: 'Giriş yarım kalacak' }).waitFor();
    await page.locator('.dlg.small .btn', { hasText: 'Vazgeç' }).click();
    assert.ok(await page.locator('.oa-code').isVisible(), 'vazgeçince akış sürmeli');
    assert.equal(log2.cancelled, 0);
    await page.keyboard.press('Escape');
    await page.locator('.dlg.small .btn.danger', { hasText: 'Girişi iptal et' }).click();
    await page.locator('.dlg.wizard').waitFor({ state: 'detached' });
    assert.equal(log2.cancelled, 1, 'iptal ucu çağrılmalı');
    await oaClear();
  });

  await step('OAuth (taklit yanıt, page.route): süresi dolma -> yeniden başlat, reddedilme, account_mismatch yardım adımları, iptal', async () => {
    await oaStatus(null, 'no_client_id');
    let log = await oaFlow('microsoft', PENDING, [{ state: 'expired' }]);
    await msStart();
    await page.locator('.oa .note.bad', { hasText: 'Süre doldu' }).waitFor();
    assert.equal(await page.locator('.oa-code').count(), 0, 'süresi dolan kod ekranda kalmamalı');
    await page.unroute(/\/api\/oauth\/flows\/f1$/); await page.unroute(/\/api\/oauth\/microsoft\/start$/);
    log = await oaFlow('microsoft', { ...PENDING, user_code: 'WXYZ-9876' }, [{ state: 'declined' }]);
    await page.locator('.oa .btn.primary', { hasText: 'Yeniden başlat' }).click();
    await page.locator('.oa-code', { hasText: 'WXYZ-9876' }).waitFor();
    await page.locator('.oa .note.bad', { hasText: 'İzin verilmedi' }).waitFor();
    await page.unroute(/\/api\/oauth\/flows\/f1$/); await page.unroute(/\/api\/oauth\/microsoft\/start$/);
    log = await oaFlow('microsoft', PENDING, [{ state: 'error', error: { code: 'account_mismatch', message: '<b>sınama</b>' } }]);
    await page.locator('.oa .btn.primary', { hasText: 'Yeniden başlat' }).click();
    await page.locator('.oa .note.bad', { hasText: 'IMAP' }).waitFor();
    assert.ok(await page.locator('.oa .wiz-help ol li').count() >= 1, 'sağlayıcının yardım adımları');
    assert.equal(await page.locator('.oa b', { hasText: 'sınama' }).count(), 0, 'sunucu metni HTML olarak basılmamalı');
    // bilinmeyen hata kodu: sunucunun iletisi düz metin olarak gösterilir
    await page.unroute(/\/api\/oauth\/flows\/f1$/); await page.unroute(/\/api\/oauth\/microsoft\/start$/);
    log = await oaFlow('microsoft', PENDING, [{ state: 'error', error: { code: 'yeni_kod', message: '<i>düz metin</i>' } }]);
    await page.locator('.oa .btn.primary', { hasText: 'Yeniden başlat' }).click();
    await page.locator('.oa .note.bad', { hasText: '<i>düz metin</i>' }).waitFor();
    // iptal düğmesi: iptal ucu + forma dönüş
    await page.unroute(/\/api\/oauth\/flows\/f1$/); await page.unroute(/\/api\/oauth\/microsoft\/start$/);
    log = await oaFlow('microsoft', PENDING, [{ state: 'pending' }]);
    await page.locator('.oa .btn.primary', { hasText: 'Yeniden başlat' }).click();
    await page.locator('.oa-code').waitFor();
    await page.locator('.oa .btn', { hasText: 'Vazgeç' }).click();
    await page.locator('.wiz .btn.primary', { hasText: 'Microsoft ile giriş yap' }).waitFor();
    assert.equal(log.cancelled, 1);
    await page.keyboard.press('Escape');
    await page.locator('.dlg.wizard').waitFor({ state: 'detached' });
    await oaClear();
  });

  await step('OAuth (taklit yanıt, page.route): Google düğmesi yalnız kullanılabilirken; giriş yeni sekmede, akış yoklanır', async () => {
    await oaStatus('no_client_id', 'not_loopback');
    await palette('Hesap ekle');
    await page.locator('.prov', { hasText: 'Gmail' }).click();
    await page.locator('.wiz input[type=password]').waitFor();
    assert.equal(await page.locator('#oa-google').count(), 0, 'yerel adres değilken Google düğmesi görünmemeli');
    assert.match(await page.locator('.oa-gnote').innerText(), /127\.0\.0\.1/);
    await page.keyboard.press('Escape');
    await page.locator('.dlg.wizard').waitFor({ state: 'detached' });
    await page.unroute(/\/api\/oauth\/status$/);
    await oaStatus('no_client_id', null);
    const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=sinama';
    const log = await oaFlow('google', { flow_id: 'f1', state: 'pending', auth_url: AUTH, expires_in: 600, email: 'ad@gmail.com' }, [{ state: 'pending' }, { state: 'done', account: { id: 98, auth: 'oauth' } }]);
    await page.evaluate(() => { window.__opened = []; window.__open = window.open; window.open = (u, target, feat) => { window.__opened.push([u, target, feat]); return null; }; });   // gerçek Google'a gidilmesin
    await palette('Hesap ekle');
    await page.locator('.prov', { hasText: 'Gmail' }).click();
    await page.locator('#oa-google').waitFor();
    assert.ok(await page.locator('.wiz input[type=password]').isVisible(), 'uygulama şifresi formu durmalı');
    await page.locator('.wiz input[type=email]').fill('ad@gmail.com');
    await page.locator('#oa-google').click();
    await page.locator('.oa-open').waitFor();
    assert.deepEqual(log.starts[0], { email: 'ad@gmail.com' });
    assert.deepEqual(await page.evaluate(() => window.__opened), [[AUTH, '_blank', 'noopener']]);
    assert.equal(await page.locator('.oa-open').getAttribute('href'), AUTH);
    assert.equal(await page.locator('.wiz iframe').count(), 0, 'Google sayfası gömülmemeli');
    await page.locator('.wiz .empty', { hasText: 'Hesabınız bağlandı' }).waitFor();
    await page.locator('.wiz .empty .btn.primary').click();
    await page.locator('.dlg.wizard').waitFor({ state: 'detached' });
    await page.evaluate(() => { window.open = window.__open; });
    await oaClear();
  });

  await step('OAuth (taklit yanıt, page.route): oturumu düşen OAuth hesabında "Yeniden giriş yap" ({account_id} ile), şifre kutusu yok', async () => {
    // Hesap listesi taklidi: ilk hesap OAuth'lu ve yenileme anahtarı reddedilmiş (reauth_required).
    await page.route(/\/api\/accounts$/, async (r) => {
      if (r.request().method() !== 'GET') return r.continue();
      const res = await r.fetch(), d = await res.json();
      Object.assign(d.accounts[0], { auth: 'oauth', provider: 'outlook', status: { state: 'auth_error', error: { code: 'reauth_required', message: 'sınama' }, last_sync: Date.now() - 3600e3 } });
      await r.fulfill({ response: res, json: d });
    });
    await oaStatus(null, 'no_client_id');
    const log = await oaFlow('microsoft', PENDING, [{ state: 'done', reauthorized: true, account: { id: 1, auth: 'oauth' } }]);
    await page.reload(); await page.waitForSelector('#list .row');
    await page.locator('#notice .notice.err', { hasText: 'Yeniden giriş gerekiyor' }).waitFor();
    await page.locator('#notice .notice.err .btn', { hasText: 'Ne yapmalıyım' }).click();
    const acc = page.locator('.set-pane .acc').first();
    await acc.locator('.btn.primary', { hasText: 'Yeniden giriş yap' }).waitFor();
    assert.equal(await acc.locator('.acc-pw').count(), 0, 'OAuth hesabında "Şifreyi güncelle" olmamalı');
    assert.ok(await page.locator('.set-pane .acc').nth(1).locator('.acc-pw').count() === 1, 'şifreli hesapta "Şifreyi güncelle" durmalı');
    await acc.locator('.btn.primary', { hasText: 'Yeniden giriş yap' }).click();
    await page.locator('.oa-code', { hasText: 'ABCD-1234' }).waitFor();
    const id = await page.evaluate(async () => (await (await fetch('/api/accounts')).json()).accounts[0].id);
    assert.deepEqual(log.starts[0], { account_id: id });
    await toastText('Yeniden giriş yapıldı').waitFor();
    await page.locator('.oa-code').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.unroute(/\/api\/accounts$/);
    await oaClear();
    await page.reload(); await page.waitForSelector('#list .row');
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
    // Aramada arşiv satırı listeden kaldırmaz: kaydırılan satır yerine döner, ekran dışında kalmaz.
    await mp.evaluate(() => { location.hash = `#/inbox?q=${encodeURIComponent('askıya')}`; });
    const sq = rowBySubject(mp, 'Hesabınız askıya');
    await sq.waitFor();
    await sq.evaluate((el) => {
      const r = el.getBoundingClientRect(), y = r.top + r.height / 2;
      const fire = (type, x) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y }); el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
      fire('touchstart', 320); fire('touchmove', 290); fire('touchmove', 180); fire('touchmove', 120); fire('touchend', 120);
    });
    await mp.locator('#toasts .toast-act').waitFor();
    assert.equal(await sq.locator('.row-main').evaluate((el) => el.style.transform), '', 'aramada kaydırılan satır ekran dışında kaldı');
    await mp.locator('#toasts .toast-act').tap();
    await mp.locator('#toasts .toast-act').waitFor({ state: 'detached' });
    await mp.evaluate(() => { location.hash = '#/inbox'; });
    await sq.waitFor();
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

  await step('390 px: uzun basışla seçim kipi, toplu arşiv + geri al; araç ekranları taşmaz', async () => {
    const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'tr-TR', hasTouch: true, isMobile: true, storageState: await ctx.storageState() });
    m.setDefaultTimeout(8000);
    const mp = await m.newPage();
    watch(mp, '390-seçim');
    globalThis.activePage = mp;
    await mp.goto(demo.origin);
    await mp.waitForSelector('#list .row');
    const overflow = () => mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const small = (root) => mp.evaluate((sel) => [...document.querySelectorAll(`${sel} button, ${sel} a`)].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { t: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((x) => x.h < 43.5 || x.w < 43.5), root);
    const a = rowBySubject(mp, 'Bayram planı'), b = rowBySubject(mp, 'Intro call');
    const touch = (row, type) => row.evaluate((el, ty) => { const r = el.getBoundingClientRect(), t = new Touch({ identifier: 1, target: el, clientX: r.left + 200, clientY: r.top + 30 }); el.dispatchEvent(new TouchEvent(ty, { bubbles: true, cancelable: true, touches: ty === 'touchend' ? [] : [t], changedTouches: [t] })); }, type);
    await touch(a, 'touchstart');
    await mp.locator('#bulk .bulk-n', { hasText: '1 seçildi' }).waitFor();   // parmak kalkmadan seçim kipi açılır
    await touch(rowBySubject(mp, 'Bayram planı'), 'touchend');
    await mp.waitForTimeout(950);   // uzun basışı izleyen dokunuş yutulur
    await b.locator('.row-main').tap();
    await mp.locator('#bulk .bulk-n', { hasText: '2 seçildi' }).waitFor();
    assert.ok(!await mp.locator('#reader').isVisible(), 'seçim kipinde dokunuş konuşmayı açmamalı');
    assert.ok(await overflow() <= 0, 'seçim çubuğu yatay taşıyor');
    assert.deepEqual(await small('#bulk'), [], 'seçim çubuğunda dokunma hedefi 44 px altında');
    await mp.locator('#bulk [aria-label="Arşivle"]').tap();
    await a.waitFor({ state: 'detached' }); await b.waitFor({ state: 'detached' });
    await mp.locator('#toasts .toast-act').tap();
    await a.waitFor(); await b.waitFor();
    assert.ok(!await mp.locator('#bulk').isVisible());
    // kod kopyalama düğmesi telefonda da rahat
    await mp.locator('#tabs .tab', { hasText: 'Bildirim' }).tap();
    await rowBySubject(mp, 'Doğrulama kodunuz').locator('.copy-b').waitFor();
    assert.deepEqual(await small('#list .row-extra'), []);
    // araç ekranları
    for (const [name, sel] of [['Abonelikler', '#list .row'], ['Ekler', '#list .file-row'], ['Kurallar', '#list .empty'], ['Bugün', '#list .today-i']]) {
      await mp.locator('.list-bar [aria-label="Klasörler"]').tap();
      await mp.locator('#side .nav-i', { hasText: name }).tap();
      await mp.locator(sel).first().waitFor();
      assert.ok(await overflow() <= 0, `${name} yatay taşıyor`);
      assert.deepEqual(await small('#list'), [], `${name}: dokunma hedefi 44 px altında`);
    }
    // yazma: araçlar tek düğmede, alt çubuk taşmaz
    await mp.locator('.fab').tap();
    await mp.locator('.compose .c-more').tap();
    assert.equal(await mp.locator('.menu .mi').count(), 3);
    await mp.locator('.menu .mi', { hasText: 'Yanıt gelmezse hatırlat' }).tap();
    await mp.locator('.menu .mi', { hasText: '1 gün' }).tap();
    await mp.locator('.compose .c-opts .chip').waitFor();
    assert.ok(await overflow() <= 0, 'yazma penceresi yatay taşıyor');
    assert.deepEqual(await small('.compose'), [], 'yazma penceresinde dokunma hedefi 44 px altında');
    await mp.goBack();
    await mp.locator('.compose').waitFor({ state: 'detached' });
    // güvenlik uyarısı telefonda
    await mp.goto(`${demo.origin}/#/inbox?tab=important`);
    await rowBySubject(mp, 'olağan dışı işlem').locator('.row-main').tap();
    await mp.locator('.warn-strip').waitFor();
    assert.ok(await overflow() <= 0, 'uyarı şeridi yatay taşıyor');
    assert.deepEqual(await small('#reader'), [], 'konuşmada dokunma hedefi 44 px altında');
    globalThis.activePage = page;
    await m.close();
  });
} finally {
  await browser.close();
  await demo.stop();
}

if (problems.length) { failed++; console.log(`FAIL tarayıcı hataları (${problems.length}):\n     ${[...new Set(problems)].join('\n     ')}`); }
console.log(failed ? `\nKIRMIZI: ${failed} adım başarısız` : '\nYEŞİL: tüm arayüz adımları geçti');
process.exit(failed ? 1 : 0);
