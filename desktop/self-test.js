// Öz-denetim koşucusu: `node self-test.js [paketlenmiş ikili]`. Demo (bellek) ve geçici veri klasörüyle iki kez çalıştırır.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const packaged = process.argv[2];
const bin = packaged ? path.resolve(packaged) : require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-oz-denetim-'));
let failed = false;
for (const extra of [['--demo'], ['--data', tmp]]) {
  let cmd = bin, argv = [...(packaged ? [] : [__dirname]), '--self-test', ...extra];
  if (process.platform === 'linux') {
    argv.push('--no-sandbox'); // CI kapsayıcılarında Chromium'un süreç kum havuzu kurulamayabiliyor; yalnız bu sınamada
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) { argv = ['-a', cmd, ...argv]; cmd = 'xvfb-run'; }
  }
  console.log(`\n> ${path.basename(bin)} --self-test ${extra.join(' ')}`);
  // AppImage FUSE ister; yoksa (CI, sunucu) kendini geçici klasöre açıp çalışır.
  const r = spawnSync(cmd, argv, { encoding: 'utf8', timeout: 120000, env: { ...process.env, APPIMAGE_EXTRACT_AND_RUN: '1' } });
  process.stdout.write((r.stdout || '').replace(/^.*appimage_extracted_.*\n/gm, '')); // AppImage'ın açtığı dosya dökümü
  if (r.status !== 0 || !/ÖZ-DENETİM GEÇTİ/.test(r.stdout || '')) {
    failed = true;
    process.stdout.write(`${r.stderr || ''}\nçıkış kodu: ${r.status} ${r.error?.message || ''}\n`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
