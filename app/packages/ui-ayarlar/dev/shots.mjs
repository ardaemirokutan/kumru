// YALNIZ GELİŞTİRME: dev/serve.mjs çalışırken telefon (390x844) ekran görüntüleri alır. Kullanım: node dev/shots.mjs <çıktı klasörü> [süzgeç]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const out = process.argv[2], only = process.argv[3];
fs.mkdirSync(out, { recursive: true });
const exe = path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome');
const SHOTS = [
  ['kok', 'screen=settings'], ['hesaplar', 'screen=settings&page=accounts'], ['hesap', 'screen=settings&page=account:1'],
  ['gorunum', 'screen=settings&page=look'], ['gorunum-canli', 'screen=settings&page=look&style=canli'], ['gorunum-keskin', 'screen=settings&page=look&style=keskin'],
  ['bildirim', 'screen=settings&page=notify'], ['sablonlar', 'screen=settings&page=templates'], ['kurallar', 'screen=settings&page=rules'],
  ['engellenenler', 'screen=settings&page=blocked'], ['ai-ayar', 'screen=settings&page=ai'], ['dil', 'screen=settings&page=lang'],
  ['sihirbaz', 'screen=wizard&first=1'], ['bugun', 'screen=ai&tab=today'], ['sor', 'screen=ai&tab=ask'],
].filter(([n]) => !only || n.includes(only));
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
for (const mode of ['light', 'dark']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  for (const [name, qs] of SHOTS) {
    await pg.goto(`http://127.0.0.1:5179/?${qs}&mode=${mode}`);
    await pg.waitForTimeout(900);
    await pg.screenshot({ path: path.join(out, `${name}-${mode}.png`) });
  }
  await ctx.close();
}
await b.close();
console.log('bitti');
