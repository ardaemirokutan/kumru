// Ekran görüntüleri: 1440 ve 390 px, açık ve koyu tema -> docs/assets/. Çalıştır: node test/web/shots.mjs
// Ayrıca PWA simgelerini (PNG) web/icons/kumru.svg dosyasından üretir.
import fs from 'node:fs';
import path from 'node:path';
import { loadPlaywright, startDemo, ROOT } from './harness.mjs';

const OUT = path.join(ROOT, 'docs/assets');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = loadPlaywright();
const demo = await startDemo();
// Yazı tipi ipuçlaması kapalı ve GPU bileşimi açık: bulanık (backdrop-filter) çubuklar ve harf aralıkları gerçek cihazdaki gibi çıksın.
const browser = await chromium.launch({ args: ['--font-render-hinting=none', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const written = [];
// Telefon boyutunda yalnız telefona özgü değeri olan ek ekranlar tutulur (depo şişmesin).
const MOBILE_EXTRA = new Set(['html-posta', 'kurulum-giris', 'erteleme', 'coklu-secim', 'dogrulama-kodu', 'guvenlik-uyarisi', 'abonelikler', 'ekler', 'bugun', 'davet', 'kurallar', 'hesap-durumu']);
const MAIN = new Set(['gelen-kutusu', 'konusma', 'yazma', 'komut-paleti']);
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.rmSync(path.join(OUT, f));

try {
  // Tek kullanımlık anahtarla bir kez giriş; diğer bağlamlar çerezi devralır.
  const first = await browser.newContext({ locale: 'tr-TR' });
  const fp = await first.newPage();
  await fp.goto(demo.url);
  await fp.waitForSelector('#list .row');
  const state = await first.storageState();
  // Kurallar ekranı boş görünmesin: var olan postalara dokunmayan iki örnek kural.
  await fp.evaluate(async () => {
    const mk = (b) => fetch('/api/rules', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, apply_existing: false }) }).then((r) => r.text());
    await mk({ description: 'Sepetim faturaları', rule: { match: { from_domain: 'sepetim.example.com' }, category: 'invoice', actions: { star: true } } });
    await mk({ description: 'İş takip bildirimleri', rule: { match: { subject_contains: 'PRJ-' }, actions: { mark_read: true } } });
  });

  // PWA simgeleri
  const svg = fs.readFileSync(path.join(ROOT, 'web/icons/kumru.svg'), 'utf8');
  // Zemin rengi SVG'den okunur (tek kaynak). full: köşesiz tam kare; iOS ana ekran simgesi (180) saydam köşeyi siyaha boyar, köşeyi kendisi yuvarlar.
  const bg = svg.match(/<rect[^>]*fill="(#[0-9a-f]{6})"/i)[1];
  for (const [name, size, pad, full] of [['kumru-180', 180, 0, true], ['kumru-192', 192, 0, false], ['kumru-512', 512, 0, false], ['kumru-maskable-512', 512, 0.1, true]]) {
    const inner = Math.round(size * (1 - pad * 2));
    await fp.setViewportSize({ width: size, height: size });
    await fp.setContent(`<body style="margin:0;background:${full ? bg : 'transparent'};display:grid;place-items:center;height:100vh"><div style="width:${inner}px;height:${inner}px">${full ? svg.replace('rx="14"', 'rx="0"') : svg}</div></body>`);
    await fp.screenshot({ path: path.join(ROOT, 'web/icons', `${name}.png`), omitBackground: !full, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await first.close();

  for (const [w, hgt, mobile] of [[1440, 900, false], [390, 844, true]]) {
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, locale: 'tr-TR', storageState: state, colorScheme: theme, isMobile: mobile, hasTouch: mobile });
      ctx.setDefaultTimeout(10000);
      const p = await ctx.newPage();
      // Sunucu olayını taklit edebilmek için (hesap durumu görüntüsü) EventSource yakalanır.
      await p.addInitScript(() => { const ES = window.EventSource; window.EventSource = class extends ES { constructor(...a) { super(...a); window.__es = this; } }; });
      const emit = (name, data) => p.evaluate(([n, d]) => window.__es.dispatchEvent(new MessageEvent(n, { data: JSON.stringify(d) })), [name, data]);
      const tool = async (name) => { if (mobile) await p.locator('.list-bar [aria-label="Klasörler"]').tap(); await p.locator('#side .nav-i', { hasText: name }).click(); };
      const shot = async (name) => { if (mobile && !MAIN.has(name) && !MOBILE_EXTRA.has(name)) return; await p.waitForTimeout(750); const f = `${name}-${w}-${theme}.png`; await p.screenshot({ path: path.join(OUT, f) }); written.push(f); };
      const nav = async (hash) => { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForTimeout(350); };
      const palette = async (text) => { await p.keyboard.press('Control+k'); await p.locator('.pal-i').fill(text); await p.keyboard.press('Enter'); };
      const row = (text) => p.locator('#list .row', { has: p.locator('.row-sub', { hasText: text }) }).locator('.row-main');
      const all = theme === 'light';   // ek ekranlar yalnız açık temada

      await p.goto(demo.origin);
      await p.waitForSelector('#list .row');
      await shot('gelen-kutusu');

      await row('Kapadokya').click();
      await p.locator('#sum-btn').click();
      await p.locator('.sum li').first().waitFor();
      await shot('konusma');

      if (all) {
        await nav('#/inbox?tab=newsletter');
        await row('yerel yapay zekâ').click();
        await p.locator('.msg.open iframe').waitFor();
        await shot('html-posta');
      }

      await nav('#/inbox?tab=important');
      await row('Cumartesi kahvaltı').click();
      await p.locator('.ai-row.in-thread .chip', { hasText: 'Kabul et' }).click();
      await p.locator('.compose .c-status', { hasText: 'Taslak eklendi' }).waitFor();
      await shot('yazma');
      await p.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
      await p.locator('.dlg.small .btn.danger').click();
      await p.locator('.compose').waitFor({ state: 'detached' });

      await nav('#/inbox?tab=important');
      await p.keyboard.press('Control+k');
      await p.locator('.pal-i').fill('ars');
      await shot('komut-paleti');
      await p.keyboard.press('Escape');

      // ---- v0.2 ekranları ----
      await nav('#/inbox?tab=important');
      await row('olağan dışı işlem').click();
      await p.locator('.warn-strip').waitFor();
      await shot('guvenlik-uyarisi');
      await nav('#/inbox?tab=important');
      await row('Bayram planı').waitFor();
      if (mobile) {
        const hold = (text, type) => p.locator('#list .row', { has: p.locator('.row-sub', { hasText: text }) }).evaluate((el, ty) => { const r = el.getBoundingClientRect(), t = new Touch({ identifier: 1, target: el, clientX: r.left + 200, clientY: r.top + 30 }); el.dispatchEvent(new TouchEvent(ty, { bubbles: true, cancelable: true, touches: ty === 'touchend' ? [] : [t], changedTouches: [t] })); }, type);
        await hold('Bayram planı', 'touchstart'); await p.locator('#bulk .bulk-n').waitFor(); await hold('Bayram planı', 'touchend'); await p.waitForTimeout(950);
        await row('Intro call').tap(); await row('Q4 raporu').tap();
      } else for (const x of ['Bayram planı', 'Intro call', 'Q4 raporu']) { const r = p.locator('#list .row', { has: p.locator('.row-sub', { hasText: x }) }); await r.hover(); await r.locator('.row-check').click(); }
      await p.locator('#bulk .bulk-n', { hasText: '3' }).waitFor();
      await p.mouse.move(700, 500);
      await shot('coklu-secim');
      await p.locator('#bulk [aria-label="Seçimi bırak"]').click();
      await tool('Abonelikler');
      await p.locator('#list .row').first().waitFor();
      await shot('abonelikler');

      if (all) {
        await nav('#/inbox?tab=notification');
        await row('Doğrulama kodunuz').click();
        await p.locator('.otp-card').waitFor();
        if (mobile) await p.locator('.t-bar .back').tap();
        await shot('dogrulama-kodu');
        await tool('Ekler');
        await p.locator('#list .file-row').first().waitFor();
        await p.locator('#list .file-row', { hasText: 'davet.ics' }).locator('.row-main').click();
        await p.locator('.cal-card').waitFor();
        if (mobile) { await shot('davet'); await p.locator('.t-bar .back').tap(); }
        await shot('ekler');
        await tool('Kurallar');
        await p.locator('#list .rule-row').first().waitFor();
        await shot('kurallar');
        await tool('Bugün');
        await p.locator('#list .today-i').first().waitFor();
        if (!mobile) { await p.locator('#list .today-i').first().click(); await p.locator('.t-subject').waitFor(); }
        await shot('bugun');
        await nav('#/inbox?tab=important');
        await emit('sync', { account_id: 1, state: 'error', status: { state: 'auth_error', error: { code: 'auth_failed', message: '' }, last_sync: Date.now() - 2 * 3600e3 } });
        await p.locator('#notice .notice.err').waitFor();
        await shot('hesap-durumu');
        await emit('sync', { account_id: 1, state: 'idle', status: { state: 'connected', error: null, last_sync: Date.now() } });
        if (!mobile) {
          await palette('Hazır yanıtları yönet');
          await p.locator('.set-pane .tpl-list li').first().waitFor();
          await shot('hazir-yanitlar');
          await p.keyboard.press('Escape');
          await p.keyboard.press('c');
          await p.locator('.compose .c-text').fill('selam elif cumartesi 10 bana uyar kordonda buluşuruz görüşürüz\n\nDeniz');
          await p.locator('.compose .c-tool-wand').click();
          await p.locator('.menu .mi', { hasText: 'Resmileştir' }).click();
          await p.locator('.dlg.rw .rw-out .rw-text').waitFor();
          await shot('metin-donustur');
          await p.keyboard.press('Escape');
          await p.locator('.compose .c-foot [aria-label="Taslağı sil"]').click();
          await p.locator('.dlg.small .btn.danger').click();
          await p.locator('.compose').waitFor({ state: 'detached' });
        }
      }

      if (all) {
        await palette('Ayarlar: Yapay zekâ');
        await p.locator('.set-pane .switch').first().waitFor();
        await shot('ayarlar-ai');
        await p.keyboard.press('Escape');

        await palette('Hesap ekle');
        await p.locator('.prov').first().waitFor();
        await p.locator('.prov', { hasText: 'Gmail' }).click();
        await shot('kurulum-giris');
        await p.keyboard.press('Escape');

        await nav('#/screener');
        await p.locator('.row-acts').first().waitFor();
        await shot('onay-bekleyenler');

        await nav('#/inbox?tab=important');
        await palette('Gelen kutuna sor');
        await p.locator('.dlg.ask .inp').fill('Elektrik faturası ne kadar ve ne zaman ödenecek?');
        await p.keyboard.press('Enter');
        await p.locator('.ask-a').waitFor();
        await shot('gelen-kutuna-sor');
        await p.keyboard.press('Escape');

        await row('Q4 raporu').click();
        await p.locator('.t-subject').waitFor();
        await p.keyboard.press('b');
        await p.locator('.menu').waitFor();
        await shot('erteleme');
        await p.keyboard.press('Escape');
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await demo.stop();
}
console.log(written.join('\n'));
console.log(`${written.length} görüntü -> docs/assets/`);
