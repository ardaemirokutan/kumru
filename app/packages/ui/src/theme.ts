// Tasarım tokenları: Pano'nun "modern Iconly dili" (~/projeler/pano-app/TASARIM.md, lib/tema.ts) Kumru'ya uyarlandı.
// Açık: #EFEFF1 zemin, beyaz büyük yuvarlak kartlar, çok hafif gölge. Koyu: sıcak siyah gradyan + cam kart (yarı saydam,
// ince açık kenar, üst-sol parlama). Renk yalnız durum/vurgu için; arayüzün çoğu nötr. Ekranlarda ham renk/ölçü yazılmaz.
import { createContext, useContext } from 'react';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';

const light = {
  base: '#EFEFF1', bg: '#EFEFF1', surface: '#FFFFFF', raised: '#FFFFFF',
  side: '#EFEFF1', bar: '#FFFFFF', barBg: '#EFEFF1', glass: '#FFFFFF',
  surface2: 'rgba(17, 17, 20, .06)', fill2: 'rgba(17, 17, 20, .1)',
  line: 'rgba(17, 17, 20, .08)', lineStrong: 'rgba(17, 17, 20, .16)',
  text: '#111114', text2: '#3E3E45', text3: '#66666E',
  accent: '#4450E0', accentFill: '#4450E0', accentSoft: 'rgba(68, 80, 224, .12)', onAccent: '#ffffff',
  ok: '#17753a', okFill: '#2FB672', warn: '#9a5200', warnSoft: 'rgba(237, 173, 76, .2)',
  danger: '#C42B21', dangerFill: '#d1001f', dangerSoft: 'rgba(238, 83, 73, .12)',
  swSnooze: '#EDAD4C', swArchive: '#4450E0', swArchiveInk: '#ffffff',
  invBg: '#111114', invText: '#ffffff', invAccent: '#9098FF',
  paper: '#ffffff', scrim: 'rgba(17, 17, 20, .35)', avInk: '#ffffff',
  // Seçili (açık konuşma, seçili hap): siyah dolu (Iconly).
  selBg: '#111114', selInk: '#ffffff',
  edge: 'rgba(17, 17, 20, .04)',
  // Iconly yüzeyleri: birincil düğme siyah, kart içi karo, segment izi, gölgeler, zemin gradyanı, cam parlaması.
  ink: '#111114', onInk: '#ffffff', tile: '#F3F3F6', track: 'rgba(17, 17, 20, .07)', trackOn: '#FFFFFF',
  shadow: '0px 6px 20px rgba(17, 17, 20, 0.06)', btnShadow: '0px 2px 10px rgba(17, 17, 20, 0.08)',
  bgGrad: 'linear-gradient(180deg, #F3F3F5 0%, #EFEFF1 40%, #EAEAEE 100%)', gloss: 'none',
};
export type Colors = typeof light;
const dark: Colors = {
  // Sıcak siyah (Iconly s08). Zemin saf siyah değil (tasarim-kontrol 15); gradyan zeminin renginden başlar (üst çubukla şerit olmasın).
  base: '#1C1917', bg: '#1C1917', surface: '#2A2522', raised: '#2A2522',
  side: '#1C1917', bar: '#1C1917', barBg: '#1C1917', glass: 'rgba(255, 255, 255, .07)',
  surface2: 'rgba(255, 255, 255, .08)', fill2: 'rgba(255, 255, 255, .14)',
  line: 'rgba(255, 255, 255, .1)', lineStrong: 'rgba(255, 255, 255, .18)',
  text: '#F6F4F1', text2: '#CFCAC4', text3: '#A39D96',
  accent: '#9098FF', accentFill: '#4450E0', accentSoft: 'rgba(144, 152, 255, .2)', onAccent: '#ffffff',
  ok: '#4CD38A', okFill: '#2FB672', warn: '#F2B45C', warnSoft: 'rgba(237, 173, 76, .2)',
  danger: '#FF7B72', dangerFill: '#d9202b', dangerSoft: 'rgba(238, 83, 73, .2)',
  swSnooze: '#EDAD4C', swArchive: '#4450E0', swArchiveInk: '#ffffff',
  invBg: '#F6F4F1', invText: '#141210', invAccent: '#4450E0',
  paper: '#ffffff', scrim: 'rgba(0, 0, 0, .6)', avInk: '#ffffff',
  selBg: '#F6F4F1', selInk: '#141210',
  edge: 'rgba(255, 255, 255, .12)',
  ink: '#F6F4F1', onInk: '#141210', tile: 'rgba(255, 255, 255, .07)', track: 'rgba(255, 255, 255, .08)', trackOn: 'rgba(255, 255, 255, .2)',
  shadow: '0px 10px 30px rgba(0, 0, 0, 0.25)', btnShadow: 'none',
  bgGrad: 'linear-gradient(180deg, #1C1917 0%, #141210 45%, #0C0B0A 100%)',
  gloss: 'linear-gradient(135deg, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0) 55%)',
};
export const colors = { light, dark };

// İnce çizgi: cihazın en ince çizgisi (0.5 sabit değeri bazı ekranlarda yuvarlanıp kayboluyordu).
export const hair = StyleSheet.hairlineWidth;
export const size = { sideW: 264, hit: 44, avatar: 44, icon: 40, iconS: 28, iconL: 48, fab: 56 };   // hit: dokunma hedefi (44 pt daire düğme)
// 4/8 pt ızgarası; edge = ekran kenarı (20), m = ızgara karoları arası (12)
// top: sekme köklerinde büyük başlığın üstündeki tek boşluk (44 pt daire düğme satırı + 8); her sekmede başlık aynı yükseklikte.
export const space = { xs: 4, s: 8, m: 12, l: 16, edge: 20, xl: 24, xxl: 32, xxxl: 56, top: 52 };
// İç içe yarıçaplar: büyük blok > kart > karo/şerit > çip
export const radius = { chip: 12, tile: 18, card: 26, block: 36, full: 999 };

// Plus Jakarta Sans (OFL; app/mobile/assets/fonts). Ağırlık başına ayrı aile (iOS sahte kalınlık üretmesin): text.tsx
// fontWeight'i buradaki aileye çevirir, ekranlar yalnız fontWeight yazar. Yüklenmemişse sistem yazısına düşer.
export const fonts: Record<string, string> = {
  '400': 'Jakarta-Medium', '500': 'Jakarta-Medium', '600': 'Jakarta-SemiBold', '700': 'Jakarta-Bold', '800': 'Jakarta-ExtraBold', '900': 'Jakarta-ExtraBold',
  normal: 'Jakarta-Medium', bold: 'Jakarta-Bold', light: 'Jakarta-Regular',
};
const tab = { fontVariant: ['tabular-nums' as const] };
// Metin ölçeği (Pano yazi). Büyük kalın sayı + küçük soluk birim (s08 "850 ml"): hero/number + unit.
export const type = {
  hero: { fontSize: 56, lineHeight: 62, fontWeight: '800' as const, letterSpacing: -2, ...tab },
  number: { fontSize: 30, lineHeight: 36, fontWeight: '800' as const, letterSpacing: -0.8, ...tab },
  large: { fontSize: 34, lineHeight: 40, fontWeight: '800' as const, letterSpacing: -0.9 },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.6 },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.4 },
  title3: { fontSize: 18, lineHeight: 24, fontWeight: '700' as const, letterSpacing: -0.2 },
  headline: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '500' as const },
  read: { fontSize: 17, lineHeight: 25, fontWeight: '400' as const },   // posta metni (uzun okuma)
  sub: { fontSize: 14, lineHeight: 20, fontWeight: '500' as const },
  foot: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600' as const },
  tiny: { fontSize: 11, lineHeight: 14, fontWeight: '600' as const },
  unit: { fontSize: 15, lineHeight: 20, fontWeight: '600' as const },
};
// Eski adlar (Body 16, Subhead 14): yeni ölçeğe bağlı.
export const font = { body: type.body.fontSize, sub: type.sub.fontSize };
// Hareket dili (Pano tema.ts `hareket`, tek kaynak). Süreler ms; çıkış hızlı, giriş biraz uzun, hepsi ease-out.
export const motion = {
  press: 120, color: 200, enter: 250, exit: 150, layout: 400, stagger: 40, staggerMax: 8, rise: 10, stretch: 0.12,
  digit: 450,   // sayı kayması (basamak sütunu)
  toastRise: 24,   // toast alttan bu kadar (pt) yükselip ödül yayıyla oturur
  spring: { stiffness: 815, damping: 50, mass: 1 },        // gösterge, hap: sıkı, zıplamasız
  rewardSpring: { stiffness: 685, damping: 29, mass: 1 },  // zıplamalı oturma (toast); yalnız nadir an
  pressSpring: { stiffness: 420, damping: 20, mass: 0.6 }, // basma
  ease: [0.23, 1, 0.32, 1] as const,
};
// Basma geri bildirimi: 0.97 ölçek, yaylı (Pano useBasma).
export const press = { scale: 0.97, downMs: 70, upMs: 260 };

// CSS gradyanı: iOS/Android'de RN çekirdeği çizer (experimental_backgroundImage); web önizlemede CSS'e gider.
export const gradient = (g: string): ViewStyle => (g === 'none' ? {} : (Platform.OS === 'web' ? { backgroundImage: g } : { experimental_backgroundImage: g }) as ViewStyle);
/** Ekran zemini: açıkta düz gri, koyuda sıcak siyah gradyan. */
export const screenBg = (c: Colors): ViewStyle => ({ backgroundColor: c.bg, ...gradient(c.bgGrad) });
/** Kart yüzeyi: açıkta beyaz + çok hafif gölge, koyuda cam (yarı saydam + ince açık kenar + üst-sol parlama). */
export const card = (c: Colors, r: number = radius.card): ViewStyle => ({
  backgroundColor: c.glass, borderRadius: r, borderCurve: 'continuous', borderWidth: 1, borderColor: c.edge,
  boxShadow: c.shadow, ...gradient(c.gloss),
} as ViewStyle);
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
    padV: (k ? 6 : 8) - (siki ? 2 : 0), avatar: k ? (phone ? 36 : 34) : 40, radius: k ? 8 : radius.card, chip: k ? 4 : radius.full,
    avatarRadius: (s: number) => (l.style === 'canli' ? Math.round(s * 0.3) : s / 2),
    lines: siki || !phone ? 1 : 2, strongPick: l.style === 'canli',   // masaüstü her zaman tek satır (geniş liste)
  };
}

export type Theme = { c: Colors; dark: boolean; look: Look };
export const ThemeContext = createContext<Theme>({ c: light, dark: false, look: defaultLook });
export const useTheme = () => useContext(ThemeContext);
