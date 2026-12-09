// YALNIZ GELİŞTİRME: birleşik uygulamanın (gelen kutusu + ayarlar + sihirbaz + AI araçları) görüntüleri.
// Çalıştır: node shots-birlesik.mjs  (app/dev-web içinde). Çıktı: SHOTS_DIR (varsayılan ../../../kumru-tasarim/yerel/birlesik).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../../kumru-tasarim/yerel/birlesik');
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

  const sizes = { telefon: { width: 390, height: 844 }, masaustu: { width: 1280, height: 800 } };
  for (const [name, viewport] of Object.entries(sizes)) {
    const phone = name === 'telefon';
    for (const scheme of ['light', 'dark']) {
      const tag = `${name}-${scheme === 'light' ? 'acik' : 'koyu'}`;
      const open = async (hesapsiz) => {
        const ctx = await browser.newContext({ storageState, viewport, deviceScaleFactor: 2, colorScheme: scheme, locale: 'tr-TR' });
        const p = await ctx.newPage();
        p.on('pageerror', (e) => errors.push(String(e)));
        if (hesapsiz) await p.route('**/api/accounts', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { accounts: [] } }) : r.continue()));
        await p.goto(`${base}/?platform=${phone ? 'ios' : 'macos'}`);
        return { ctx, p };
      };
      const shot = async (p, what) => { await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };

      let { ctx, p } = await open(false);
      await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 });
      await shot(p, '1-gelen');
      // Ayarlar
      if (phone) await p.getByRole('button', { name: 'Klasörler' }).first().click();
      await p.getByRole('button', { name: 'Ayarlar' }).first().click();
      await p.getByText('Görünüm').first().waitFor({ timeout: 10000 });
      await shot(p, '2-ayarlar');
      await p.getByText('Görünüm').first().click();
      await p.getByText('Stil').first().waitFor();
      await shot(p, '3-ayarlar-gorunum');
      // AI araçları (kenar çubuğunda Bugün / Sor)
      if (phone) { await p.getByText('‹ Ayarlar').click(); await p.getByRole('button', { name: 'Geri' }).first().click(); await p.getByRole('button', { name: 'Klasörler' }).first().click(); }
      await p.getByRole('button', { name: /Bugün/ }).first().click();
      await shot(p, '4-ai-bugun');
      await ctx.close();

      ({ ctx, p } = await open(true));
      await p.getByText(/Kumru'ya hoş geldiniz/).first().waitFor({ timeout: 30000 });
      await shot(p, '5-sihirbaz');
      await ctx.close();
    }
  }
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
