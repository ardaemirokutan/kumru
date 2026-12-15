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
  const ctx = await browser.newContext({ storageState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'light', locale: 'tr-TR' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (what) => { await p.waitForTimeout(600); await p.screenshot({ path: path.join(OUT, `${what}.png`) }); };
  const home = async () => { await p.goto(`${base}/?platform=ios`); await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 }); };
  await home();
  await p.getByRole('button', { name: 'Yeni posta' }).first().click();
  await p.getByRole('button', { name: 'Bilgi / Gizli' }).click();
  await p.getByLabel('Gizli').fill('gizli@example.net');
  await shot('bcc');
  await home();
  await p.getByRole('button', { name: 'Daha eskileri getir' }).first().scrollIntoViewIfNeeded().catch(() => {});
  await shot('eskiler');
  await p.getByText('Cumartesi kahvaltı?').first().click();
  await p.getByRole('button', { name: /Yanıtla/ }).first().waitFor();
  await p.getByRole('button', { name: 'Diğer' }).first().click();
  await shot('paylas');
  await p.getByRole('button', { name: 'Ertele' }).first().click();
  await p.getByRole('button', { name: 'Tarih ve saat seç' }).click();
  await p.getByRole('button', { name: new Date(Date.now() + 864e5).toLocaleDateString('tr-TR', { weekday: 'short', day: 'numeric', month: 'short' }) }).click();   // yarın: 18:00 geçmişte kalmasın
  await p.getByRole('button', { name: '18:00' }).click();
  await shot('ertele-ozel');
  await ctx.close();
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
