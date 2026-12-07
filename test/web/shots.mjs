// Ekran görüntüleri: 1440 ve 390 px, açık ve koyu tema -> docs/assets/. Çalıştır: node test/web/shots.mjs
// Ayrıca PWA simgelerini (PNG) web/icons/kumru.svg dosyasından üretir.
import fs from 'node:fs';
import path from 'node:path';
import { loadPlaywright, startDemo, ROOT } from './harness.mjs';

const OUT = path.join(ROOT, 'docs/assets');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = loadPlaywright();
const demo = await startDemo();
const browser = await chromium.launch();
const written = [];

try {
  // Tek kullanımlık anahtarla bir kez giriş; diğer bağlamlar çerezi devralır.
  const first = await browser.newContext({ locale: 'tr-TR' });
  const fp = await first.newPage();
  await fp.goto(demo.url);
  await fp.waitForSelector('#list .row');
  const state = await first.storageState();

  // PWA simgeleri
  const svg = fs.readFileSync(path.join(ROOT, 'web/icons/kumru.svg'), 'utf8');
  for (const [name, size, pad] of [['kumru-180', 180, 0], ['kumru-192', 192, 0], ['kumru-512', 512, 0], ['kumru-maskable-512', 512, 0.1]]) {
    const inner = Math.round(size * (1 - pad * 2));
    await fp.setViewportSize({ width: size, height: size });
    await fp.setContent(`<body style="margin:0;background:#a8472a;display:grid;place-items:center;height:100vh"><div style="width:${inner}px;height:${inner}px">${svg.replace('rx="14"', pad ? 'rx="0"' : 'rx="14"')}</div></body>`);
    await fp.screenshot({ path: path.join(ROOT, 'web/icons', `${name}.png`), omitBackground: !pad, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await first.close();

  for (const [w, hgt, mobile] of [[1440, 900, false], [390, 844, true]]) {
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, locale: 'tr-TR', storageState: state, colorScheme: theme, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
      ctx.setDefaultTimeout(10000);
      const p = await ctx.newPage();
      const shot = async (name) => { await p.waitForTimeout(250); const f = `${name}-${w}-${theme}.png`; await p.screenshot({ path: path.join(OUT, f) }); written.push(f); };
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

      if (all) {
        await palette('Ayarlar: Yapay zekâ');
        await p.locator('.set-pane .switch').first().waitFor();
        await shot('ayarlar-ai');
        await p.keyboard.press('Escape');

        await palette('Hesap ekle');
        await p.locator('.prov').first().waitFor();
        await shot('kurulum-saglayici');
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

        await palette('Yeni kural');
        await p.locator('.dlg.rule .inp').first().fill("Sepetim'den gelenleri Fatura'ya koy");
        await p.keyboard.press('Enter');
        await p.locator('.rule-card').waitFor();
        await shot('kural');
        await p.keyboard.press('Escape');

        await row('Q4 raporu').click();
        await p.locator('.t-subject').waitFor();
        await p.keyboard.press('b');
        await p.locator('.menu').waitFor();
        await shot('erteleme');
        await p.keyboard.press('Escape');

        await nav('#/all?q=fatura');
        await p.locator('#list .row').first().waitFor();
        await shot('arama');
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
