// YALNIZ GELİŞTİRME: v0.6 arayüzünün (arama süzgeçleri, Okul, özet dayanağı, depolama, okul alanları, AI anahtarı) 390 px görüntüleri.
// Çalıştır: node shots-v06.mjs (app/dev-web içinde). Çıktı: SHOTS_DIR (varsayılan deponun web/tasarim/v06'sı, git dışı).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../web/tasarim/v06');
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
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    const shot = async (what) => { await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };
    const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push(`${name} (${tag}): ${String(e).split('\n').slice(0, 6).join(' | ')}`); } };
    const home = async () => { await p.goto(`${base}/?platform=ios`); await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 }); };
    await home();
    await step('okul', async () => { await p.getByRole('tab', { name: 'Okul' }).click(); await p.getByText('Veli toplantısı: 18 Aralık').first().waitFor(); await shot('2-okul-sekmesi'); });
    await step('ozet', async () => {
      await p.getByText('Veli toplantısı: 18 Aralık').first().click();
      await p.getByRole('button', { name: 'Özetle' }).first().click();
      await p.getByRole('button', { name: /Dayanağı göster 1/ }).first().waitFor({ timeout: 10000 });
      await shot('3-ozet-dayanak');
      await p.getByRole('button', { name: /Dayanağı göster 1/ }).first().click();
      await p.getByText('Postanın tamamını göster').first().waitFor();
      await shot('4-dayanak-vurgu');
    });
    await home();
    await step('arama', async () => {
      await p.getByRole('tab', { name: 'Ara' }).click();
      const box = p.getByLabel('Ara', { exact: true }).first();
      await box.fill('toplantı from:okul');
      await p.getByRole('button', { name: /Süzgeci kaldır/ }).first().waitFor({ timeout: 10000 });
      await p.getByRole('button', { name: 'Tarih' }).first().click();
      await shot('1-arama');
    });
    await home();
    await step('ayarlar', async () => {
      await p.getByRole('tab', { name: 'Ayarlar' }).click();
      await p.getByText('Hesap ekle').first().waitFor({ timeout: 10000 });
      await shot('5-ayarlar-hesaplar');
      await p.getByText('Gelişmiş', { exact: true }).last().click();
      await p.getByText('Depolama', { exact: true }).last().waitFor();
      await shot('6-gelismis');
      await p.getByText('Depolama', { exact: true }).last().click();
      await p.getByText('Postalar ve arama dizini').first().waitFor();
      await shot('7-depolama');
      await p.getByRole('button', { name: 'Önbelleği temizle' }).first().click();
      await shot('7b-depolama-onay');
      await p.getByRole('button', { name: 'Vazgeç' }).last().click();
      await p.getByRole('button', { name: 'Gelişmiş' }).last().click();
      await p.getByText('Okul alan adları').last().click();
      await p.getByLabel('Alan adı ekle').fill('lise.example.org');
      const add = p.getByRole('button', { name: 'Ekle', exact: true });
      if (await add.isEnabled()) await add.click();
      await p.getByText('lise.example.org').first().waitFor();
      await shot('8-okul-alanlari');
      await p.getByRole('button', { name: 'Gelişmiş' }).last().click();
      await p.getByRole('button', { name: 'Ayarlar', exact: true }).last().click();
      await p.getByText('Yapay zekâ', { exact: true }).last().click();
      await p.getByLabel('Yapay zekâ', { exact: true }).waitFor();
      await shot('9-yapay-zeka');
      await p.getByLabel('Otomatik özet').first().scrollIntoViewIfNeeded();
      await shot('9b-yapay-zeka-ozellikler');
      await p.getByLabel('Yapay zekâ', { exact: true }).click();
      await p.waitForTimeout(600);
      await shot('10-yapay-zeka-kapali');
      await p.getByRole('button', { name: 'Ayarlar', exact: true }).last().click();
      await p.getByRole('tab', { name: /Gelen Kutusu/ }).click();
      await p.getByText('Cumartesi kahvaltı?').first().waitFor();
      await shot('11-ai-kapali-gelen');
      await p.getByRole('tab', { name: 'Ayarlar' }).click();
      await p.getByText('Yapay zekâ', { exact: true }).last().click();
      await p.getByLabel('Yapay zekâ', { exact: true }).click();   // geri aç (demo durumu sonraki tur için)
      await p.waitForTimeout(600);
    });
    await ctx.close();
  }
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).join('\n'));
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
