// YALNIZ GELİŞTİRME: tüm ekranlar, koyu/açık, telefon + iPad. VP=390x844 SCHEME=dark SHOTS_DIR=... SCREENS=a,b node shots-koyu-ipad.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../../kumru-tasarim/v2-koyu');
const [W, H] = (process.env.VP || '390x844').split('x').map(Number);
const scheme = process.env.SCHEME || 'dark';
const suffix = process.env.SUFFIX || '';
const phone = W < 821;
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
  const ctx = await browser.newContext({ storageState, viewport: { width: W, height: H }, deviceScaleFactor: phone ? 2 : 1, colorScheme: scheme, locale: 'tr-TR' });
  if (scheme === 'dark') await ctx.addInitScript(() => localStorage.setItem('kumru.tema.secildi', '1'));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (what) => { if (want && !want.has(what)) return; await p.waitForTimeout(600); await p.screenshot({ path: path.join(OUT, `${what}${suffix}.png`) }); };
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.error(`ADIM ${name}: ${String(e).split('\n')[0]}`); } };
  const home = async () => { await p.goto(`${base}/?platform=ios`); await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 }); };
  const tab = async (re) => {
    if (phone) return p.getByRole('tab', { name: re }).click();
    const ham = p.getByRole('button', { name: 'Klasörler' });   // dikey iPad: kenar çubuğu çekmecede
    if (await ham.count() && await ham.first().isVisible()) { await ham.first().click(); await p.waitForTimeout(500); }
    await p.getByRole('button', { name: re }).first().click();
  };
  await home(); await shot('gelen');
  await step('konusma', async () => { await p.getByText('Cumartesi kahvaltı?').first().click(); await p.getByRole('button', { name: /Yanıtla/ }).first().waitFor(); await shot('konusma'); });
  await step('kisi', async () => { await p.getByRole('button', { name: /^Kişi kartı/ }).first().click(); await p.getByText('alınan').first().waitFor({ timeout: 10000 }); await shot('kisi-karti'); });
  await home(); await step('davet', async () => { await p.getByText(/Ürün yol haritası/).first().click(); await p.getByText('Takvim daveti').first().waitFor({ timeout: 10000 }); await shot('davet'); });
  await home(); await step('yazma', async () => {
    await p.getByRole('button', { name: 'Yeni posta' }).first().click();
    await p.getByRole('button', { name: 'Gönder', exact: true }).waitFor(); await shot('yazma');
    const to = p.getByLabel('Kime', { exact: true }); await to.click(); await to.fill('e');
    await p.getByRole('button', { name: /^Ekle:/ }).first().waitFor({ timeout: 10000 }); await shot('yazma-oneri');
    await to.fill('');
    await p.getByRole('button', { name: 'Bilgi / Gizli' }).click(); await p.getByLabel('Gizli').fill('gizli@example.net'); await shot('bcc');
  });
  await home(); await step('ertele', async () => {
    await p.getByText('Cumartesi kahvaltı?').first().click(); await p.getByRole('button', { name: /Yanıtla/ }).first().waitFor();
    await p.getByRole('button', { name: 'Diğer' }).first().click(); await p.getByRole('button', { name: 'Ertele' }).first().click(); await p.getByRole('button', { name: 'Tarih ve saat seç' }).click();
    await p.getByRole('button', { name: new Date(Date.now() + 864e5).toLocaleDateString('tr-TR', { weekday: 'short', day: 'numeric', month: 'short' }) }).click();
    await p.getByRole('button', { name: '18:00' }).click(); await shot('ertele-ozel');
  });
  await home(); await step('secim', async () => { await p.getByRole('button', { name: 'Seç', exact: true }).first().click(); await p.getByRole('button', { name: /^Tümünü seç/ }).first().click(); await shot('secim'); });
  await home(); await step('bugun', async () => { await tab(phone ? /Bugün/ : /^Bugün$/); await p.waitForTimeout(1200); await shot('bugun'); });
  await home(); await step('ara', async () => {
    if (phone) await tab(/^Ara/); const inp = phone ? p.locator('input[aria-label="Ara"]').first() : p.getByPlaceholder('Postalarda ara').first();
    await inp.fill('fatura'); await p.waitForTimeout(1000); await shot('arama');
    await inp.fill('zzqqxx'); await p.waitForTimeout(1200); await shot('arama-bos');
  });
  await home(); await step('kutular', async () => { if (phone) { await p.getByRole('button', { name: /Kutular/ }).first().click(); await shot('kutular'); } else await shot('kutular'); });
  await home(); await step('ayarlar', async () => {
    await tab(/Ayarlar/); await p.waitForTimeout(800); await shot('ayarlar');
    const names = await p.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent?.trim()));
    console.error('AYARLAR DÜĞMELERİ: ' + JSON.stringify(names));
    const subs = (process.env.SUBS || 'Görünüm,Yapay zekâ,Hazır yanıtlar,Dil,Gelişmiş,Hesap ekle,Deniz Yılmaz').split(',');
    for (const s of subs) {
      await step('alt-' + s, async () => {
        await p.getByRole('button', { name: new RegExp(s) }).first().click(); await shot('ayarlar-' + s.toLowerCase().replace(/ı/g,'i').replace(/â/g,'a').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ğ/g,'g').replace(/[^a-z]/g, ''));
        if (phone) { await p.getByRole('button', { name: /Geri|Ayarlar/ }).first().click().catch(() => {}); }
        else { await p.goto(`${base}/?platform=ios`); await p.getByText('Cumartesi kahvaltı?').first().waitFor(); await tab(/^Ayarlar/); }
      });
    }
  });
  await ctx.close();
  await step('sihirbaz', async () => {
    const c2 = await browser.newContext({ storageState, viewport: { width: W, height: H }, deviceScaleFactor: phone ? 2 : 1, colorScheme: scheme, locale: 'tr-TR' });
    if (scheme === 'dark') await c2.addInitScript(() => localStorage.setItem('kumru.tema.secildi', '1'));
    await c2.route('**/api/accounts', (r) => r.request().method() === 'GET' ? r.fulfill({ json: { accounts: [] } }) : r.continue());
    const q = await c2.newPage(); await q.goto(`${base}/?platform=ios`); await q.waitForTimeout(2500);
    if (!want || want.has('sihirbaz')) await q.screenshot({ path: path.join(OUT, `sihirbaz${suffix}.png`) });
    await c2.close();
  });
} finally {
  await browser.close(); await vite.close(); await demo.stop();
}
if (errors.length) { console.error('Sayfa hataları:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`Görüntüler: ${OUT}`);
