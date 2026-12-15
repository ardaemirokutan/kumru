// YALNIZ GELİŞTİRME: v2 (Iconly dili) telefon ekranları, açık + koyu. Çalıştır: node shots-v2.mjs (app/dev-web içinde).
// Çıktı: SHOTS_DIR (varsayılan ../../../kumru-tasarim/v2). ONLY=acik|koyu tek tema; SCREENS=gelen,ayarlar süzer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../../kumru-tasarim/v2');
const want = process.env.SCREENS ? new Set(process.env.SCREENS.split(',')) : null;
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
    if (process.env.ONLY && process.env.ONLY !== tag) continue;
    const ctx = await browser.newContext({ storageState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme, locale: 'tr-TR' });
    // Koyu: kullanıcı bilerek seçmiş say (varsayılan açık; işaret varsa motorun 'auto'su sistemi izler).
    if (scheme === 'dark') await ctx.addInitScript(() => localStorage.setItem('kumru.tema.secildi', '1'));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    const shot = async (what) => { if (want && !want.has(what)) return; await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };
    const home = async () => { await p.goto(`${base}/?platform=ios`); await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 }); };
    await home();
    await shot('gelen');
    await p.getByText('Cumartesi kahvaltı?').first().click();
    await p.getByRole('button', { name: /Yanıtla/ }).first().waitFor();
    await shot('konusma');
    await home();
    await p.getByRole('button', { name: 'Yeni posta' }).first().click();
    await p.getByRole('button', { name: 'Gönder', exact: true }).waitFor();
    await shot('yazma');
    await home();
    await p.getByRole('tab', { name: /^Ara/ }).click();
    await p.locator('input[aria-label="Ara"]').first().fill('fatura');
    await p.getByRole('heading', { name: 'Arama sonuçları' }).waitFor().catch(() => {});
    await p.waitForTimeout(800);
    await shot('arama');
    await p.locator('input[aria-label="Ara"]').first().fill('zzqqxx');
    await p.waitForTimeout(1200);
    await shot('bos');
    await home();
    await p.getByRole('tab', { name: /Bugün/ }).click();
    await p.waitForTimeout(1200);
    await shot('bugun');
    await home();
    await p.getByRole('tab', { name: /Ayarlar/ }).click();
    await p.waitForTimeout(800);
    await shot('ayarlar');
    await p.getByRole('button', { name: /Görünüm/ }).first().click().catch(() => {});
    await p.waitForTimeout(800);
    await shot('ayarlar-gorunum');
    await ctx.close();
  }
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
