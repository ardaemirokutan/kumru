// YALNIZ GELİŞTİRME: tıklamalı akışlar (sihirbaz, sor, kural önizleme) + ekran görüntüleri. node dev/flows.mjs <çıktı klasörü>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'), args: ['--no-sandbox'] });
const U = 'http://127.0.0.1:5179/';
for (const mode of ['light', 'dark']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  const shot = (n) => pg.screenshot({ path: path.join(out, `${n}-${mode}.png`) });
  const go = async (qs) => { await pg.goto(`${U}?${qs}&mode=${mode}`); await pg.waitForTimeout(700); };
  const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('ADIM HATASI', name, String(e.message).split('\n')[0]); } };
  await step('gmail', async () => {
    await go('screen=wizard&fake=conn'); await pg.getByText('Gmail').first().click(); await pg.waitForTimeout(400); await shot('sihirbaz-gmail');
    await pg.getByLabel('E-posta adresi').fill('ad@example.com');
    await pg.getByLabel('Uygulama şifresi', { exact: false }).last().fill('deneme-sifre');
    await pg.getByRole('button', { name: 'Bağlan' }).click(); await pg.waitForTimeout(500);
    await pg.locator('[role=alert]').first().scrollIntoViewIfNeeded(); await shot('sihirbaz-hata');
  });
  await step('diger', async () => { await go('screen=wizard'); await pg.getByText('Diğer (IMAP)').click(); await pg.waitForTimeout(400); await shot('sihirbaz-diger'); });
  await step('outlook', async () => { await go('screen=wizard'); await pg.getByText(/Outlook\.com/).click(); await pg.waitForTimeout(500); await shot('sihirbaz-outlook'); });
  await step('sor', async () => {
    await go('screen=ai&tab=ask'); await pg.getByLabel('Gelen kutuna sor').first().fill('Elektrik faturası ne kadar?');
    await pg.getByRole('button', { name: 'Sor', exact: true }).click(); await pg.waitForTimeout(1500); await shot('sor-yanit');
  });
  await step('kural', async () => {
    await go('screen=settings&page=rules'); await pg.getByRole('button', { name: 'Yeni kural' }).click(); await pg.waitForTimeout(400);
    await pg.getByRole('textbox').first().fill("Sepetim'den gelenleri Fatura'ya koy"); await pg.getByRole('button', { name: /Önizle/ }).first().click(); await pg.waitForTimeout(1500); await shot('kural-yeni');
  });
  await ctx.close();
}
await b.close(); console.log('bitti');
