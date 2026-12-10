// Tasarım tokenları: web/css/tokens.css "Sade" stilinin (A yönü) değerleri, açık + koyu.
// RN'de backdrop-filter yok: yarı saydam malzemeler yerine tokens.css'teki "saydamlığı azalt" opak değerleri kullanılır.
import { createContext, useContext } from 'react';
import { StyleSheet } from 'react-native';

const light = {
  base: '#ffffff', bg: '#f2f2f7', surface: '#ffffff', raised: '#ffffff',
  side: '#f2f2f7', bar: '#ffffff', barBg: '#f2f2f7', glass: '#ffffff',
  surface2: 'rgba(118, 118, 128, .12)', fill2: 'rgba(118, 118, 128, .2)',
  line: 'rgba(60, 60, 67, .16)', lineStrong: 'rgba(60, 60, 67, .3)',
  text: '#0a0a0c', text2: '#45454d', text3: '#68686e',
  accent: '#0060df', accentFill: '#0060df', accentSoft: 'rgba(0, 96, 223, .12)', onAccent: '#ffffff',
  ok: '#17753a', okFill: '#30b955', warn: '#9a5200', warnSoft: 'rgba(255, 149, 0, .16)',
  danger: '#d1001f', dangerFill: '#d1001f', dangerSoft: 'rgba(255, 59, 48, .12)',
  swSnooze: '#ff9f0a', swArchive: '#0060df', swArchiveInk: '#ffffff',
  invBg: '#26262a', invText: '#ffffff', invAccent: '#7dbbff',
  paper: '#ffffff', scrim: 'rgba(0, 0, 0, .28)', avInk: '#ffffff',
  selBg: '#0060df', selInk: '#ffffff',
  edge: 'rgba(60, 60, 67, .08)',
};
export type Colors = typeof light;
const dark: Colors = {
  // Koyu zemin saf siyah değil (tasarim-kontrol 15): iOS koyu gruplu renkleri; zemin secondarySystemGroupedBackground #1c1c1e,
  // yükseltilmiş yüzey tertiarySystemGroupedBackground #2c2c2e, yüzen çubuk bir kademe daha açık (systemGray5 #3a3a3c).
  base: '#1c1c1e', bg: '#1c1c1e', surface: '#2c2c2e', raised: '#2c2c2e',
  side: '#1c1c1e', bar: '#1c1c1e', barBg: '#1c1c1e', glass: '#3a3a3c',
  surface2: 'rgba(120, 120, 128, .24)', fill2: 'rgba(120, 120, 128, .36)',
  line: 'rgba(84, 84, 88, .55)', lineStrong: 'rgba(110, 110, 116, .7)',
  text: '#ffffff', text2: '#d0d0d6', text3: '#9c9ca4',
  accent: '#4aa3ff', accentFill: '#0a6af0', accentSoft: 'rgba(10, 132, 255, .22)', onAccent: '#ffffff',
  ok: '#3ddc6c', okFill: '#30d158', warn: '#ffb648', warnSoft: 'rgba(255, 159, 10, .2)',
  danger: '#ff6b63', dangerFill: '#d9202b', dangerSoft: 'rgba(255, 69, 58, .2)',
  swSnooze: '#ff9f0a', swArchive: '#0a6af0', swArchiveInk: '#ffffff',
  invBg: '#3e3e42', invText: '#ffffff', invAccent: '#7dbbff',
  paper: '#ffffff', scrim: 'rgba(0, 0, 0, .52)', avInk: '#ffffff',
  selBg: '#0a6af0', selInk: '#ffffff',
  edge: 'rgba(255, 255, 255, .06)',
};
export const colors = { light, dark };

// İnce çizgi: cihazın en ince çizgisi (0.5 sabit değeri bazı ekranlarda yuvarlanıp kayboluyordu).
export const hair = StyleSheet.hairlineWidth;
export const size = { sideW: 264 };   // tokens.css --side-w
// Ölçüler: yazı iOS metin stillerinden (Body/Headline 17, Subhead 15), boşluk 4'ün katı (İzRota theme/typography.ts).
export const font = { body: 17, sub: 15 };
export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32, xxxl: 56 };
// Basma geri bildirimi (İzRota theme/motion.ts pressScale): parmak değince hemen iner, bırakınca yumuşak kalkar.
export const press = { scale: 0.96, downMs: 70, upMs: 260 };
/** Kart yüzeyi (İzRota GlassCard): zeminden bir kademe yukarıda, ince kenar çizgisi (koyuda ışık alan kenar) ve sürekli (squircle) köşe. */
export const card = (c: Colors, radius: number) => ({ backgroundColor: c.surface, borderRadius: radius, borderCurve: 'continuous' as const, borderWidth: hair, borderColor: c.edge });
// Avatar renkleri (web/js/store.js HUES) ve hesap noktası renkleri (app.css .acc-dot a0..a3).
export const HUES = ['#0064e6', '#c2410c', '#15803d', '#be185d', '#0e7490', '#b45309', '#4f46e5', '#b91c1c', '#0f766e', '#6d28d9'];
export const accDot = (c: Colors, i: number) => [c.swSnooze, c.okFill, '#ff375f', c.text3][i % 4];

// Görünüm seçimleri (Ayarlar > Görünüm; cihazda saklanır, motorda değil). Tema (açık/koyu) motor ayarıdır, burada yok.
export type StyleName = 'sade' | 'canli' | 'keskin';
export type AccentName = 'auto' | 'mavi' | 'mor' | 'pembe' | 'turuncu' | 'yesil' | 'turkuaz' | 'grafit';
export type Density = 'rahat' | 'siki';
export type Look = { style: StyleName; accent: AccentName; density: Density };
export const defaultLook: Look = { style: 'sade', accent: 'auto', density: 'rahat' };
export const STYLES: StyleName[] = ['sade', 'canli', 'keskin'];
export const DENSITIES: Density[] = ['rahat', 'siki'];
// Vurgu renkleri: [açık metin+dolgu, koyu metin, koyu dolgu]. Hepsi 4.5:1 üstü: açık metin beyaz ve #f2f2f7 üstünde, beyaz yazı
// dolgu üstünde, koyu metin #000/#1c1c1e/#2c2c2e üstünde (test/look.test.ts ölçer). 'auto': stilin kendi rengi (Sade'de sistem mavisi).
export const ACCENTS: Record<Exclude<AccentName, 'auto'>, [string, string, string]> = {
  mavi: ['#0060df', '#4aa3ff', '#0a6af0'], mor: ['#7b3fd6', '#c49bff', '#7b3fd6'], pembe: ['#c2185b', '#ff7eaa', '#c2185b'],
  turuncu: ['#b04a00', '#ffa45c', '#b04a00'], yesil: ['#1d7a3e', '#5bd88a', '#1d7a3e'], turkuaz: ['#00727f', '#45cfdc', '#00727f'],
  grafit: ['#4a505c', '#c3c8d2', '#4a505c'],
};
export const ACCENT_NAMES = ['auto', ...Object.keys(ACCENTS)] as AccentName[];
/** Seçilen vurgunun tokenları (stil renklerinin üstüne yazılır). 'auto' boş döner. */
export function accentColors(a: AccentName, dark: boolean): Partial<Colors> {
  if (a === 'auto' || !ACCENTS[a]) return {};
  const [l, d, f] = ACCENTS[a];
  const fill = dark ? f : l, rgb = parseInt(fill.slice(1), 16);
  return { accent: dark ? d : l, accentFill: fill, accentSoft: `rgba(${rgb >> 16}, ${(rgb >> 8) & 255}, ${rgb & 255}, ${dark ? 0.24 : 0.12})`,
    onAccent: '#ffffff', selBg: fill, selInk: '#ffffff' };
}
/** Bilinmeyen/eski kayıtlı değerleri ayıklar (cihaz deposundan gelen JSON). */
export function parseLook(raw: string | null | undefined): Look {
  let o: any = {};
  try { o = JSON.parse(raw || '{}') || {}; } catch { /* bozuk kayıt: varsayılan */ }
  return {
    style: STYLES.includes(o.style) ? o.style : defaultLook.style,
    accent: ACCENT_NAMES.includes(o.accent) ? o.accent : defaultLook.accent,
    density: DENSITIES.includes(o.density) ? o.density : defaultLook.density,
  };
}
/** Posta satırının şekli: Keskin sıkı ve köşeli, Canlı köşeli avatar + belirgin seçim, yoğunluk önizleme satır sayısı. */
export function rowShape(l: Look, phone = true) {
  const k = l.style === 'keskin', siki = l.density === 'siki';
  return {
    padV: (k ? 6 : 10) - (siki ? 2 : 0), avatar: k ? (phone ? 36 : 34) : phone ? 42 : 40, radius: k ? 6 : 12, chip: k ? 4 : 99,
    avatarRadius: (s: number) => (l.style === 'canli' ? Math.round(s * 0.3) : s / 2),
    lines: siki || !phone ? 1 : 2, strongPick: l.style === 'canli',   // masaüstü her zaman tek satır (geniş liste)
  };
}

export type Theme = { c: Colors; dark: boolean; look: Look };
export const ThemeContext = createContext<Theme>({ c: light, dark: false, look: defaultLook });
export const useTheme = () => useContext(ThemeContext);
