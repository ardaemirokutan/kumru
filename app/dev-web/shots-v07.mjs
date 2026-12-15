// YALNIZ GELİŞTİRME: v0.7 ekranları (açık + koyu): kişi kartı, davet, alıcı önerisi, tümünü seç, Bugün. Çalıştır: node shots-v07.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../../kumru-tasarim/v2');
fs.mkdirSync(OUT, { recursive: true });
const demo = await startDemo();
process.env.KUMRU_ENGINE = demo.origin;
const vite = await createServer({ configFile: path.join(here, 'vite.config.ts'), root: here, server: { port: 0 }, logLevel: 'error' });
await vite.listen();
const base = vite.resolvedUrls.local[0].replace(/\/$/, '');
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const errors = [];
try {
  const first = await browser.newContext({ locale: 'tr-TR' });
  const fp = await first.newPage();
  await fp.goto(`${base}/#key=${demo.url.split('#key=')[1]}`);
  await fp.getByText('Gelen Kutusu').first().waitFor({ timeout: 30000 });
  const storageState = await first.storageState();
  await first.close();
  for (const scheme of ['light', 'dark']) {
  const tag = scheme === 'light' ? 'acik' : 'koyu';
  const ctx = await browser.newContext({ storageState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme, locale: 'tr-TR' });
  if (scheme === 'dark') await ctx.addInitScript(() => localStorage.setItem('kumru.tema.secildi', '1'));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (what) => { await p.waitForTimeout(600); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };
  const home = async () => { await p.goto(`${base}/?platform=ios`); await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 }); };
  await home();
  await p.getByText('Cumartesi kahvaltı?').first().click();
  await p.getByRole('button', { name: /^Kişi kartı/ }).first().click();
  await p.getByText('alınan').first().waitFor({ timeout: 10000 });
  await shot('kisi-karti');
  await home();
  await p.getByText(/Ürün yol haritası/).first().click();
  await p.getByText('Takvim daveti').first().waitFor({ timeout: 10000 });
  await p.getByText('Takvim daveti').first().scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, 0));
  await shot('davet');
  await home();
  await p.getByRole('button', { name: 'Yeni posta' }).first().click();
  const to = p.getByLabel('Kime', { exact: true });
  await to.click(); await to.fill('e');
  await p.getByRole('button', { name: /^Ekle:/ }).first().waitFor({ timeout: 10000 });
  await shot('yazma-oneri');
  await home();
  await p.getByRole('button', { name: 'Seç' }).first().click();
  await p.getByRole('button', { name: /^Tümünü seç/ }).first().click();
  await shot('tumunu-sec');
  await home();
  await p.getByRole('tab', { name: /Bugün/ }).click();
  await p.waitForTimeout(1200);
  await shot('bugun');
  await ctx.close();
  }
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
