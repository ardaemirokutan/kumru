// Arayüz testleri için ortak parçalar: Playwright'ı bul, demo sunucuyu geçici klasör ve boş portta kaldır.
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Playwright depoya bağımlılık olarak eklenmez; makinede kurulu olan kullanılır.
export function loadPlaywright() {
  const dirs = [ROOT];
  try { const g = execSync('npm root -g', { encoding: 'utf8' }).trim(); dirs.push(g, path.join(g, '@playwright/mcp')); } catch { /* npm yok */ }
  for (const d of dirs) for (const name of ['playwright', 'playwright-core']) {
    try { return createRequire(path.join(d, 'x.js'))(name); } catch { /* sıradaki */ }
  }
  throw new Error('Playwright bulunamadı. Kurulum: npm i -g playwright && npx playwright install chromium');
}

export async function startDemo() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-web-'));
  // KUMRU_SERVER_CMD: aynı sınamayı başka bir motora (ör. core/target/release/kumru) karşı çalıştırır; boşsa Node sunucusu.
  const [cmd, pre] = process.env.KUMRU_SERVER_CMD ? [process.env.KUMRU_SERVER_CMD, []] : [process.execPath, [path.join(ROOT, 'bin/kumru.js')]];
  const proc = spawn(cmd, [...pre, '--demo', '--no-open', '--port', '0', '--data', data], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`demo sunucu açılmadı:\n${out}`)), 15000);
    const on = (c) => { out += c; const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/#key=\S+/); if (m) { clearTimeout(timer); resolve(m[0]); } };
    proc.stdout.on('data', on); proc.stderr.on('data', on);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`demo sunucu kapandı (${code}):\n${out}`)); });
  });
  // Test yarıda kesilirse (Ctrl+C, zaman aşımı) demo sunucu arkada kalmasın.
  const bail = () => { proc.kill(); fs.rmSync(data, { recursive: true, force: true }); process.exit(1); };
  process.once('SIGINT', bail); process.once('SIGTERM', bail);
  const stop = async () => { proc.kill(); await new Promise((r) => proc.once('exit', r)); fs.rmSync(data, { recursive: true, force: true }); };
  return { url, origin: url.split('/#')[0], stop };
}
