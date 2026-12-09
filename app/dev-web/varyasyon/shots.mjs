// YALNIZ GELİŞTİRME: demo motoru + Vite kaldırır, 9 varyasyonun 390 px açık/koyu görüntüsünü alır.
// Çalıştır (app/dev-web içinde): node varyasyon/shots.mjs. Çıktı: OUT (varsayılan ana depodaki web/tasarim/ekranlar).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT || path.join(process.env.HOME, 'projeler/kumru/web/tasarim/ekranlar');
fs.mkdirSync(OUT, { recursive: true });
const demo = await startDemo();
process.env.KUMRU_ENGINE = demo.origin;
const root = path.dirname(here);
const vite = await createServer({ configFile: path.join(root, 'vite.config.ts'), root, server: { port: 0 }, logLevel: 'error' });
await vite.listen();
const base = vite.resolvedUrls.local[0].replace(/\/$/, '');
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const errors = [];
try {
  const first = await browser.newContext();
  const fp = await first.newPage();
  await fp.goto(`${base}/varyasyon/index.html?ekran=gelen#key=${demo.url.split('#key=')[1]}`);
  await fp.getByText('Gelen Kutusu').first().waitFor({ timeout: 30000 });
  const storageState = await first.storageState();
  await first.close();
  for (const ekran of ['gelen', 'okuma', 'ayarlar']) for (const v of [1, 2, 3]) for (const tema of ['acik', 'koyu']) {
    const ctx = await browser.newContext({ storageState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: tema === 'koyu' ? 'dark' : 'light', locale: 'tr-TR' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${ekran}-${v}: ${e}`));
    await p.goto(`${base}/varyasyon/index.html?ekran=${ekran}&v=${v}&tema=${tema}`);
    await p.waitForFunction(() => (document.getElementById('root')?.innerText || '').length > 40, null, { timeout: 30000 });
    await p.waitForTimeout(900);
    await p.screenshot({ path: path.join(OUT, `${ekran}-${v}-${tema}.png`) });
    await ctx.close();
  }
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
