// YALNIZ GELİŞTİRME: web ile eşitlik turunun (Abonelikler, Ekler, Onay bekleyenler, sonra gönder/hatırlat/hazır yanıt, Giden kutusu)
// 390 px görüntüleri. Çalıştır: node shots-esitlik.mjs (app/dev-web içinde). Çıktı: SHOTS_DIR (varsayılan web/tasarim/esitlik, git dışı).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../web/tasarim/esitlik');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const errors = [];
try {
  for (const scheme of ['light', 'dark']) {
    // Her renk için temiz demo: zamanlanan posta ve screener kararı öbür turu etkilemesin.
    const demo = await startDemo();
    process.env.KUMRU_ENGINE = demo.origin;
    const vite = await createServer({ configFile: path.join(here, 'vite.config.ts'), root: here, server: { port: 0 }, logLevel: 'error' });
    await vite.listen();
    const base = vite.resolvedUrls.local[0].replace(/\/$/, '');
    const tag = scheme === 'light' ? 'acik' : 'koyu';
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme, locale: 'tr-TR' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e.stack || e).split('\n').slice(0, 8).join(' / ')));
    const shot = async (what) => { await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };
    const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push(`${name} (${tag}): ${String(e).split('\n').slice(0, 6).join(' | ')}`); } };
    await p.goto(`${base}/?platform=ios#key=${demo.url.split('#key=')[1]}`);
    await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 });
    const box = async (name) => {
      await p.getByRole('tab', { name: /Gelen Kutusu/ }).click();
      await p.getByRole('button', { name: 'Kutular' }).first().click();
      await p.getByRole('button', { name, exact: true }).last().click();
    };
    await step('kutular', async () => { await p.getByRole('button', { name: 'Kutular' }).first().click(); await p.getByText('Araçlar').first().waitFor(); await shot('1-kutular'); });
    await step('abonelikler', async () => {
      await p.getByRole('button', { name: 'Abonelikler', exact: true }).last().click();
      await p.getByText('Abonelikler').first().waitFor();
      await p.getByRole('button', { name: /aboneliğinden çık$/ }).first().waitFor({ timeout: 10000 });
      await shot('2-abonelikler');
      await p.getByRole('button', { name: /aboneliğinden çık$/ }).first().click();
      await shot('3-abonelik-cik-onay');
    });
    await step('ekler', async () => { await box('Ekler'); await p.getByRole('tab', { name: 'PDF' }).waitFor(); await p.waitForTimeout(800); await shot('4-ekler'); });
    await step('screener', async () => { await box(/^Onay bekleyenler/); await p.getByRole('button', { name: /^Kabul et:/ }).first().waitFor({ timeout: 10000 }); await shot('5-onay-bekleyenler'); });
    await step('yazma', async () => {
      await p.getByRole('tab', { name: /Gelen Kutusu/ }).click();
      await p.getByRole('button', { name: 'Yeni posta' }).last().click();
      await p.getByLabel('Kime').fill('elif@example.net');
      await p.getByLabel('Konu').fill('Cuma toplantısı');
      await p.getByRole('button', { name: 'Gönderim seçenekleri' }).click();
      await p.getByRole('button', { name: 'Yarın sabah' }).click();
      await p.getByRole('button', { name: '3 gün', exact: true }).click();
      await p.waitForTimeout(600);
      await shot('6-yazma-secenekler');
      await p.getByRole('button', { name: 'Gönderim seçenekleri' }).click();
      await shot('7-yazma-ozet');
      await p.getByRole('button', { name: 'Zamanla' }).click();
      await p.waitForTimeout(1200);
    });
    await step('giden', async () => { await box(/^Giden kutusu/); await p.getByText('Cuma toplantısı').first().waitFor({ timeout: 10000 }); await shot('8-giden-kutusu'); });
    await ctx.close(); await vite.close(); await demo.stop();
  }
} finally {
  await browser.close();
}
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).join('\n'));
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
