// Maestro akışlarındaki sabit metinler arayüzde/tohumda gerçekten var mı? (Simülatör koşmadan adım uyuşmazlığını yakalar.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../../app/mobile/.maestro/', import.meta.url)); // .pathname Windows'ta /D:/ verir
const kaynak = [
  fs.readFileSync(new URL('../../app/packages/ui/src/i18n/strings.ts', import.meta.url), 'utf8'),
  fs.readFileSync(new URL('../../app/packages/ui/src/i18n/index.ts', import.meta.url), 'utf8'),   // Bugün metinleri burada
  fs.readFileSync(new URL('../../core/kumru-core/data/seed.json', import.meta.url), 'utf8').replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))),
  fs.readFileSync(new URL('../../app/packages/ui-ayarlar/src/WizardScreen.tsx', import.meta.url), 'utf8'),
].join('\n');
const akislar = fs.readdirSync(dir).filter((f) => /^\d.*\.yaml$/.test(f));

test('Maestro: akış dosyaları var, appId doğru', () => {
  assert.ok(akislar.length >= 7);
  for (const f of akislar) assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /^appId: dev\.ardaemiro\.kumru$/m, f);
});

for (const f of akislar) {
  test(`Maestro ${f}: metin seçicileri arayüzde bulunur`, () => {
    const yaml = fs.readFileSync(path.join(dir, f), 'utf8');
    const metinler = [...yaml.matchAll(/^\s*(?:- )?(?:tapOn|longPressOn|visible|element|assertNotVisible|text|from):\s*"([^"]+)"/gm)].map((m) => m[1]);
    for (const m of metinler) {
      // regex süslerini at: ".*Kapadokya gezisi.*" -> "Kapadokya gezisi"
      const duz = m.replace(/\.\*/g, '|').split('|').map((s) => s.trim()).filter((s) => s.length > 2);
      for (const parca of duz) assert.ok(kaynak.includes(parca), `${f}: "${parca}" ne i18n'de ne tohumda`);
    }
  });
}
