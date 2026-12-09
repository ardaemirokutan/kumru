// Tasarım değerleri web/css/tokens.css'ten alındı (açık + koyu; stiller sade / canlı / keskin).
export type Mode = 'light' | 'dark';
export type StyleName = 'sade' | 'canli' | 'keskin';
export interface Theme {
  mode: Mode;
  style: StyleName;
  colors: {
    base: string; bg: string; surface: string; raised: string; surface2: string; fill2: string;
    line: string; lineStrong: string; text: string; text2: string; text3: string;
    accent: string; accentFill: string; accentSoft: string; onAccent: string;
    ok: string; okFill: string; warn: string; warnSoft: string; danger: string; dangerFill: string; dangerSoft: string; scrim: string;
  };
  radius: { btn: number; field: number; row: number; sheet: number; chip: number };
  title: { size: number; weight: '600' | '650' | '700' | '800' };
  hit: number;   // dokunma hedefi (px)
}

const light = {
  base: '#ffffff', bg: '#f2f2f7', surface: '#ffffff', raised: '#ffffff', surface2: 'rgba(118,118,128,0.12)', fill2: 'rgba(118,118,128,0.2)',
  line: 'rgba(60,60,67,0.16)', lineStrong: 'rgba(60,60,67,0.3)', text: '#0a0a0c', text2: '#45454d', text3: '#68686e',
  accent: '#0060df', accentFill: '#0060df', accentSoft: 'rgba(0,96,223,0.12)', onAccent: '#ffffff',
  ok: '#17753a', okFill: '#30b955', warn: '#9a5200', warnSoft: 'rgba(255,149,0,0.16)', danger: '#d1001f', dangerFill: '#d1001f', dangerSoft: 'rgba(255,59,48,0.12)', scrim: 'rgba(0,0,0,0.28)',
};
const dark: typeof light = {
  base: '#000000', bg: '#000000', surface: '#1c1c1e', raised: '#242426', surface2: 'rgba(120,120,128,0.24)', fill2: 'rgba(120,120,128,0.36)',
  line: 'rgba(84,84,88,0.55)', lineStrong: 'rgba(110,110,116,0.7)', text: '#ffffff', text2: '#d0d0d6', text3: '#9c9ca4',
  accent: '#4aa3ff', accentFill: '#0a6af0', accentSoft: 'rgba(10,132,255,0.22)', onAccent: '#ffffff',
  ok: '#3ddc6c', okFill: '#30d158', warn: '#ffb648', warnSoft: 'rgba(255,159,10,0.2)', danger: '#ff6b63', dangerFill: '#d9202b', dangerSoft: 'rgba(255,69,58,0.2)', scrim: 'rgba(0,0,0,0.52)',
};
const canli: Record<Mode, Partial<typeof light>> = {
  light: { bg: '#f1f2f6', surface2: 'rgba(90,96,122,0.11)', fill2: 'rgba(90,96,122,0.2)', line: 'rgba(40,44,66,0.13)', lineStrong: 'rgba(40,44,66,0.3)', text: '#0c0d12', text2: '#3c4052', text3: '#5f6478',
    accent: '#b0004b', accentFill: '#d6005c', accentSoft: 'rgba(214,0,92,0.1)', ok: '#00694f', okFill: '#00a884' },
  dark: { base: '#0b0c10', bg: '#0b0c10', surface: '#171821', raised: '#1d1f29', surface2: 'rgba(150,156,190,0.16)', fill2: 'rgba(150,156,190,0.27)', line: 'rgba(150,156,190,0.2)', lineStrong: 'rgba(150,156,190,0.4)',
    text: '#f5f6fa', text2: '#c4c7d4', text3: '#979bac', accent: '#ff5c9d', accentFill: '#ff3d8b', accentSoft: 'rgba(255,61,139,0.18)', onAccent: '#1c0410', ok: '#2de2b5', okFill: '#18b892' },
};
const keskin: Record<Mode, Partial<typeof light>> = {
  light: { bg: '#f2f4f7', surface2: 'rgba(60,74,100,0.1)', fill2: 'rgba(60,74,100,0.18)', line: 'rgba(21,25,34,0.14)', lineStrong: 'rgba(21,25,34,0.3)', text: '#151922', text2: '#3a4252', text3: '#5a6373',
    accent: '#224ed7', accentFill: '#224ed7', accentSoft: 'rgba(34,78,215,0.1)' },
  dark: { base: '#0b0d11', bg: '#0b0d11', surface: '#151922', raised: '#1a1e27', surface2: 'rgba(140,156,190,0.14)', fill2: 'rgba(140,156,190,0.25)', line: 'rgba(140,156,190,0.2)', lineStrong: 'rgba(140,156,190,0.4)',
    text: '#eef1f6', text2: '#c0c7d4', text3: '#949cac', accent: '#9eb1ff', accentFill: '#9eb1ff', accentSoft: 'rgba(158,177,255,0.16)', onAccent: '#0b1026' },
};
const SHAPE: Record<StyleName, Pick<Theme, 'radius' | 'title'>> = {
  sade: { radius: { btn: 99, field: 11, row: 12, sheet: 22, chip: 99 }, title: { size: 34, weight: '700' } },
  canli: { radius: { btn: 99, field: 14, row: 18, sheet: 22, chip: 99 }, title: { size: 32, weight: '800' } },
  keskin: { radius: { btn: 6, field: 6, row: 6, sheet: 10, chip: 4 }, title: { size: 30, weight: '650' } },
};

export function makeTheme(mode: Mode = 'light', style: StyleName = 'sade'): Theme {
  const over = style === 'canli' ? canli[mode] : style === 'keskin' ? keskin[mode] : {};
  return { mode, style, colors: { ...(mode === 'dark' ? dark : light), ...over }, ...SHAPE[style], hit: 44 };
}
export const lightTheme = makeTheme('light');
export const darkTheme = makeTheme('dark');
