// YALNIZ GELİŞTİRME: web ile eşitliğin kalanları (sessize al / engelle / sekme değiştir, kayıtlı aramalar, hatırlatmalar,
// konuşmada abonelikten çık, Taslaklar'da Kutular, bildirimin FAB üstünde durması, koyu zemin) 390 px görüntüleri.
// Çalıştır: node shots-kalanlar.mjs (app/dev-web içinde). Çıktı: SHOTS_DIR (varsayılan web/tasarim/kalanlar, git dışı).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { loadPlaywright, startDemo } from '../../test/web/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SHOTS_DIR || path.resolve(here, '../../web/tasarim/kalanlar');
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const errors = [];
const NEWS = 'Bu hafta: yerel yapay zekâ modelleri ve 3 yeni araç';
try {
  for (const scheme of ['light', 'dark']) {
    const demo = await startDemo();
    process.env.KUMRU_ENGINE = demo.origin;
    const vite = await createServer({ configFile: path.join(here, 'vite.config.ts'), root: here, server: { port: 0 }, logLevel: 'error' });
    await vite.listen();
    const base = vite.resolvedUrls.local[0].replace(/\/$/, '');
    const tag = scheme === 'light' ? 'acik' : 'koyu';
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: scheme, locale: 'tr-TR' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e.stack || e).split('\n').slice(0, 8).join(' / ')));
    const shot = async (what) => { await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, `${what}-${tag}.png`) }); };
    const step = async (name, fn) => { try { await fn(); } catch (e) { errors.push(`${name} (${tag}): ${String(e).split('\n').slice(0, 6).join(' | ')}`); } };
    const api = (method, url, body) => p.evaluate(async ([m, u, b]) => (await fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json(), [method, url, body]);
    const inbox = async () => { await p.getByRole('tab', { name: /Gelen Kutusu/ }).click(); await p.waitForTimeout(300); };
    const box = async (name) => { await inbox(); await p.getByRole('button', { name: 'Kutular' }).first().click(); await p.getByRole('button', { name, exact: true }).last().click(); };
    const back = async () => { await p.getByRole('button', { name: 'Geri' }).first().click(); await p.waitForTimeout(300); };
    await p.goto(`${base}/?platform=ios#key=${demo.url.split('#key=')[1]}`);
    await p.getByText('Cumartesi kahvaltı?').first().waitFor({ timeout: 30000 });

    await step('liste koyu zemin', async () => { await shot('1-gelen'); });
    await step('basili tut', async () => {
      const row = p.getByText('Cumartesi kahvaltı?').first();
      await row.hover(); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up();
      await p.getByText('Sessize al').last().waitFor(); await shot('2-basili-tut-menu');
      await p.getByText('Sessize al').last().click();
      await p.getByText(/Sessize alındı/).waitFor(); await shot('3-bildirim-fab-ustunde');
    });
    await step('diger menusu', async () => {
      await p.getByRole('tab', { name: 'Bülten' }).click();
      await p.getByText(NEWS).first().click();
      await p.getByText('Abonelikten çık').first().waitFor({ timeout: 10000 });
      await shot('4-konusma-liste-postasi');
      await p.getByRole('button', { name: 'Abonelikten çık' }).first().click(); await shot('5-konusma-cik-onay');
      await p.getByRole('button', { name: 'Vazgeç' }).first().click();
      await p.getByRole('button', { name: 'Diğer' }).first().click(); await p.getByText('Sekmeyi değiştir').last().waitFor(); await shot('6-diger-menusu');
      await p.getByText('Sekmeyi değiştir').last().click(); await p.getByText('Fatura').last().waitFor(); await shot('7-sekme-degistir');
      await p.mouse.click(195, 80); await p.waitForTimeout(400);
      await p.getByRole('button', { name: 'Diğer' }).first().click(); await p.getByText('Göndereni engelle').last().click();
      await p.getByText('Bu göndericiyi engelle').last().waitFor(); await shot('8-engelle-onay');
      await p.mouse.click(195, 80); await p.waitForTimeout(400);
      await back();
    });
    await step('kayitli arama', async () => {
      await p.getByRole('tab', { name: 'Ara' }).click();
      await p.getByLabel('Ara').first().fill('has:attachment');
      await p.getByRole('button', { name: 'Bu aramayı görünüm olarak kaydet' }).first().click();
      await p.getByLabel('Görünümün adı').fill('Ekli postalar'); await shot('9-arama-kaydet');
      await p.getByRole('button', { name: 'Bu aramayı görünüm olarak kaydet' }).last().click();
      await p.getByText('Görünümü sil').waitFor(); await shot('10-gorunum-kayitli');
      await p.getByLabel('Ara').first().fill(''); await p.waitForTimeout(800); await shot('11-ara-gorunum-cipi');
      await inbox(); await p.getByRole('button', { name: 'Kutular' }).first().click(); await p.getByText('Görünümler').first().waitFor(); await shot('12-kutular-gorunumler');
      await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    });
    await step('taslaklar', async () => {
      await api('POST', '/api/drafts', { account_id: 1, to: ['elif@example.net'], subject: 'Cuma toplantısı', text: 'Merhaba' });
      await box(/^Taslaklar/); await p.getByText('Cuma toplantısı').first().waitFor({ timeout: 10000 }); await shot('13-taslaklar-kutular');
    });
    await step('hatirlatma', async () => {
      await api('POST', '/api/send', { account_id: 1, to: ['elif@example.net'], subject: 'Teklif', text: 'Teklifimiz ekte.', remind_days: 3, send_at: Date.now() + 2000 });
      await p.waitForTimeout(4000);
      const r = await api('POST', '/api/demo/event', { type: 'reminder' });
      // Konuşmanın sekmesine geç (önce başka sekme: liste yeniden okunur).
      const cat = (await api('GET', `/api/threads/${r.thread_id}`)).thread?.category || 'important';
      const CAT = { important: 'Önemli', other: 'Diğer', newsletter: 'Bülten', notification: 'Bildirim', invoice: 'Fatura', school: 'Okul' };
      await box(/^Gelen Kutusu/); await p.getByRole('tab', { name: cat === 'other' ? /^Bülten/ : /^Diğer/ }).click(); await p.waitForTimeout(600);
      await p.getByRole('tab', { name: new RegExp(`^${CAT[cat]}`) }).click(); await p.waitForTimeout(800);
      await p.getByText('Yanıt gelmedi').first().waitFor({ timeout: 10000 }); await shot('14-liste-yanit-gelmedi');
      await p.getByText('Yanıt gelmedi').first().click(); await p.getByText('Bu postaya beklediğiniz yanıt gelmedi.').waitFor(); await shot('15-konusma-hatirlatma-tamam');
      await back();
      await api('POST', '/api/send', { account_id: 1, to: ['can@example.net'], subject: 'Sözleşme taslağı', text: 'Görüşlerinizi bekliyorum.', remind_days: 5, send_at: Date.now() + 2000 });
      await p.waitForTimeout(4000);
      await p.getByRole('tab', { name: 'Ayarlar' }).click(); await p.getByText('Gelişmiş').first().click();
      await p.getByText('Bekleyen hatırlatmalar').first().click(); await p.getByText('Vazgeç').first().waitFor({ timeout: 10000 }); await shot('16-bekleyen-hatirlatmalar');
      if (!r?.ok) errors.push(`hatırlatma tetiği (${tag}): ${JSON.stringify(r)}`);
    });
    await ctx.close(); await vite.close(); await demo.stop();
  }
} finally {
  await browser.close();
}
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).join('\n'));
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
