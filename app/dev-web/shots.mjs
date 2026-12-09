// YALNIZ GELİŞTİRME: demo motoru + Vite önizlemesi kaldırır, @kumru/ui ekranlarının görüntüsünü alır.
// Çalıştır: npm run shots (app/ içinde). Çıktı: SHOTS_DIR (varsayılan ../../../kumru-tasarim/yerel/ui, depo dışı).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../../kumru-tasarim/yerel/ui');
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
  fp.on('pageerror', (e) => errors.push(String(e)));
  await fp.goto(`${base}/#key=${demo.url.split('#key=')[1]}`);
  await fp.getByText('Gelen Kutusu').first().waitFor({ timeout: 30000 });
  const storageState = await first.storageState();
  await first.close();

  const sizes = { telefon: { width: 390, height: 844 }, masaustu: { width: 1280, height: 800 } };
  for (const [name, viewport] of Object.entries(sizes)) {
    for (const scheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ storageState, viewport, deviceScaleFactor: 2, colorScheme: scheme, locale: 'tr-TR' });
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(String(e)));
      const tag = `${name}-${scheme === 'light' ? 'acik' : 'koyu'}`;
      const shot = async (what) => { await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };
      await p.goto(`${base}/?platform=${name === 'telefon' ? 'ios' : 'macos'}`);
      await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 });
      await shot('1-gelen');
      await p.getByText('Cumartesi kahvaltı?').first().click();
      await p.getByRole('button', { name: /Yanıtla/ }).first().waitFor();
      await shot('2-konusma');
      if (name === 'telefon') { await p.getByRole('button', { name: 'Geri' }).first().click(); }
      // Doğrulama kodu ve HTML gövde: Bildirim sekmesinde kodlu posta, Bülten'de HTML posta.
      await p.getByRole('tab', { name: /Bülten/ }).click();
      await p.waitForTimeout(600);
      const rows = p.locator('[aria-label*=". "]');
      await rows.first().click();
      await p.locator('iframe').first().waitFor({ timeout: 10000 }).catch(() => {});
      await shot('3-html-posta');
      if (name === 'telefon') await p.getByRole('button', { name: 'Geri' }).first().click();
      await p.getByRole('button', { name: 'Yeni posta' }).first().click();
      await p.getByRole('button', { name: 'Gönder', exact: true }).waitFor();
      await shot('4-yazma');
      if (tag === 'telefon-acik') {
        // Gönderim: alanları doldur, taslak kaydını bekle, gönder -> "Gönderiliyor... Geri al".
        await p.getByLabel('Kime', { exact: true }).fill('can@example.net');
        await p.getByLabel('Konu', { exact: true }).fill('Deneme');
        await p.getByLabel('Posta metni').fill('Merhaba');
        await p.waitForTimeout(2600);
        await p.getByRole('button', { name: 'Gönder', exact: true }).click();
        await p.getByText('Gönderiliyor...').waitFor();
        await shot('5-gonderim');
        // Bildirim sekmesi (doğrulama kodu satırı), uzun basışla seçim, arama.
        await p.getByRole('tab', { name: /Bildirim/ }).click();
        await p.getByText('Kodu kopyala').first().waitFor({ timeout: 10000 });
        await shot('6-kod');
        const row = p.locator('[aria-label*=". "]').first();
        await row.hover(); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up();
        await p.getByText(/seçildi/).waitFor();
        await shot('7-secim');
        await p.getByRole('button', { name: 'Seçimi bırak' }).click();
        await p.getByLabel('Ara', { exact: true }).fill('fatura');
        await p.getByRole('heading', { name: 'Arama sonuçları' }).waitFor();
        await p.waitForTimeout(800);
        await shot('8-arama');
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
