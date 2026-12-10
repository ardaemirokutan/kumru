// v0.6 ekran görüntüleri: 1440 ve 390 px, açık ve koyu, üç stil. Çalıştır: node test/web/shots-v06.mjs <çıktı klasörü>
import fs from 'node:fs';
import path from 'node:path';
import { loadPlaywright, startDemo } from './harness.mjs';

const OUT = process.argv[2] || '/tmp/kumru-web06-shots';
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = loadPlaywright();
const demo = await startDemo();
const browser = await chromium.launch({ args: ['--font-render-hinting=none'] });
const first = await browser.newContext({ locale: 'tr-TR' });
const fp = await first.newPage();
await fp.goto(demo.url); await fp.waitForSelector('#list .row');
const state = await first.storageState();
const shots = [];
for (const [vp, w, h, mobile] of [['1440', 1440, 900, false], ['390', 390, 844, true]]) for (const theme of ['light', 'dark']) for (const style of ['sade', 'canli', 'keskin']) {
  if (style !== 'sade' && !(theme === 'light' && vp === '1440') ) continue;   // stil çeşitlemesi yalnız 1440 açık
  const ctx = await browser.newContext({ storageState: state, viewport: { width: w, height: h }, locale: 'tr-TR', colorScheme: theme, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  await ctx.addInitScript(([th, st]) => { localStorage.setItem('kumru.theme', th); localStorage.setItem('kumru.style', st); }, [theme, style]);
  const p = await ctx.newPage();
  const snap = async (name) => { const f = `${name}-${vp}-${theme}${style === 'sade' ? '' : `-${style}`}.png`; await p.waitForTimeout(450); await p.screenshot({ path: path.join(OUT, f) }); shots.push(f); };
  const tapOrClick = (l) => (mobile ? l.tap() : l.click());
  await p.goto(`${demo.origin}/#/all?q=${encodeURIComponent('is:unread has:attachment')}`); await p.waitForSelector('#sinfo .chip');
  if (style === 'sade') await snap('arama-suzgec');
  await p.goto(`${demo.origin}/#/all?q=rapor&s=relevance`); await p.waitForSelector('#list mark'); await snap('arama-alakali');
  await p.goto(`${demo.origin}/#/inbox?tab=school`); await p.waitForSelector('#list .row'); if (style === 'sade') await snap('okul');
  if (style === 'sade') {
    // özet dayanağı (taklit yanıt)
    const d = await (await ctx.request.get(`${demo.origin}/api/threads/20`)).json();
    const m = d.messages.find((x) => (x.text || '').length > 60);
    await p.route(/\/api\/ai\/summary$/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ points: ['Sunum perşembe sabahı.', 'Uydurma madde.', 'Son onay yarın öğlene kadar bekleniyor.'], asked_of_you: null, truncated: false,
      sources: [{ point: 1, message_id: m.id, quote: m.text.slice(0, 40), offset: 0 }, { point: 3, message_id: m.id, quote: m.text.slice(20, 70), offset: 20 }] }) }));
    await p.goto(`${demo.origin}/#/inbox?tab=important&t=20`); await p.locator('#sum-btn').click(); await p.waitForSelector('.sum .src-n');
    await tapOrClick(p.locator('.sum .src-n').nth(1)); await p.waitForSelector('.quote-hl'); await snap('ozet-dayanak');
    // ayarlar sekmeleri
    const openSet = async (tab) => { await p.goto(`${demo.origin}/#/inbox?tab=important`); await p.waitForSelector('#list .row'); await p.keyboard.press('Control+k').catch(() => {}); };
    await p.goto(`${demo.origin}/#/inbox?tab=important`); await p.waitForSelector('#list .row');
    if (mobile) await p.locator('.only-narrow').first().tap();
    await tapOrClick(p.locator('.side-foot .nav-i', { hasText: 'Ayarlar' }));
    await p.waitForSelector('.dlg.settings');
    for (const [tab, name] of [['depolama', 'Depolama'], ['ai', 'Yapay zekâ'], ['hesap', 'Hesaplar'], ['gelen', 'Gelen kutusu']]) {
      await tapOrClick(p.locator('.set-tab', { hasText: name })); await p.waitForTimeout(300);
      if (tab === 'hesap') await p.locator('.set-pane .acc').first().waitFor();
      await snap(`ayar-${tab}`);
    }
  }
  await ctx.close();
}
await browser.close(); await demo.stop();
console.log(shots.join('\n'));
