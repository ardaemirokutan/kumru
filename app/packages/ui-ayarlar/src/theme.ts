// Temel renkler (sade, açık + koyu) tek kaynaktan: @kumru/ui tokenları. Burada yalnız stil (canlı / keskin) farkları ve şekil kalır.
// Yalnız theme dosyası alınır (paket girişi değil): ui, ui-ayarlar'ı içe aktardığı için döngü olmasın.
import { accentColors, colors as base, type AccentName, type Colors, type StyleName } from '@kumru/ui/src/theme';
export type { StyleName, AccentName };
export type Mode = 'light' | 'dark';
export interface Theme {
  mode: Mode;
  style: StyleName;
  colors: Colors;
  radius: { btn: number; field: number; row: number; sheet: number; chip: number };
  title: { size: number; weight: '600' | '650' | '700' | '800' };
  hit: number;   // dokunma hedefi (px)
}

const canli: Record<Mode, Partial<Colors>> = {
  light: { bg: '#f1f2f6', surface2: 'rgba(90,96,122,0.11)', fill2: 'rgba(90,96,122,0.2)', line: 'rgba(40,44,66,0.13)', lineStrong: 'rgba(40,44,66,0.3)', text: '#0c0d12', text2: '#3c4052', text3: '#5f6478',
    accent: '#b0004b', accentFill: '#d6005c', accentSoft: 'rgba(214,0,92,0.1)', ok: '#00694f', okFill: '#00a884' },
  dark: { base: '#0b0c10', bg: '#0b0c10', surface: '#171821', raised: '#1d1f29', surface2: 'rgba(150,156,190,0.16)', fill2: 'rgba(150,156,190,0.27)', line: 'rgba(150,156,190,0.2)', lineStrong: 'rgba(150,156,190,0.4)',
    text: '#f5f6fa', text2: '#c4c7d4', text3: '#979bac', accent: '#ff5c9d', accentFill: '#ff3d8b', accentSoft: 'rgba(255,61,139,0.18)', onAccent: '#1c0410', ok: '#2de2b5', okFill: '#18b892' },
};
const keskin: Record<Mode, Partial<Colors>> = {
  light: { bg: '#f2f4f7', surface2: 'rgba(60,74,100,0.1)', fill2: 'rgba(60,74,100,0.18)', line: 'rgba(21,25,34,0.14)', lineStrong: 'rgba(21,25,34,0.3)', text: '#151922', text2: '#3a4252', text3: '#5a6373',
    accent: '#224ed7', accentFill: '#224ed7', accentSoft: 'rgba(34,78,215,0.1)' },
  dark: { base: '#0b0d11', bg: '#0b0d11', surface: '#151922', raised: '#1a1e27', surface2: 'rgba(140,156,190,0.14)', fill2: 'rgba(140,156,190,0.25)', line: 'rgba(140,156,190,0.2)', lineStrong: 'rgba(140,156,190,0.4)',
    text: '#eef1f6', text2: '#c0c7d4', text3: '#949cac', accent: '#9eb1ff', accentFill: '#9eb1ff', accentSoft: 'rgba(158,177,255,0.16)', onAccent: '#0b1026' },
};
const SHAPE: Record<StyleName, Pick<Theme, 'radius' | 'title'>> = {
  // Sade = Iconly (ui theme.ts radius): şerit grubu 18 (karo), alan 18, sayfa 36 (blok).
  sade: { radius: { btn: 999, field: 18, row: 18, sheet: 36, chip: 999 }, title: { size: 34, weight: '800' } },
  canli: { radius: { btn: 99, field: 14, row: 18, sheet: 22, chip: 99 }, title: { size: 32, weight: '800' } },
  keskin: { radius: { btn: 6, field: 6, row: 6, sheet: 10, chip: 4 }, title: { size: 30, weight: '650' } },
};

/** accent: Ayarlar > Görünüm > Vurgu rengi; 'auto' stilin kendi rengini bırakır. */
export function makeTheme(mode: Mode = 'light', style: StyleName = 'sade', accent: AccentName = 'auto'): Theme {
  const over = style === 'canli' ? canli[mode] : style === 'keskin' ? keskin[mode] : {};
  return { mode, style, colors: { ...base[mode], ...over, ...accentColors(accent, mode === 'dark') }, ...SHAPE[style], hit: 44 };
}
export const lightTheme = makeTheme('light');
export const darkTheme = makeTheme('dark');
