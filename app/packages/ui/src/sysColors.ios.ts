// iOS: "Sade" stilinin zemin, çizgi ve ana metin tokenları sistemin semantik renkleri (PlatformColor). Açık/koyu, yükseltilmiş
// sayfa (sheet içinde bir kademe açık) ve "Kontrastı artır" ayarını sistem çözer; koyu zemin saf siyah değil (#1c1c1e kademesi).
// İkincil metin (text2/text3) ve vurgu bilerek token: sistemin secondaryLabel'ı beyaz üstünde ~3.4:1, 4.5:1 alt sınırını geçmez.
// Not: bu renkler Reanimated stillerine verilmez (opak yerel nesne).
import { PlatformColor } from 'react-native';
import type { Colors } from './theme';

const P = (n: string) => PlatformColor(n) as unknown as string;
export function sysColors(): Partial<Colors> {
  return {
    base: P('secondarySystemGroupedBackground'),   // liste: açık #fff, koyu #1c1c1e
    bg: P('secondarySystemBackground'),             // okuma zemini: açık #f2f2f7, koyu #1c1c1e
    surface: P('tertiarySystemBackground'),         // posta kartı: açık #fff, koyu #2c2c2e
    raised: P('systemBackground'),                  // sayfa içinde sistem bir kademe açar
    side: P('secondarySystemBackground'), barBg: P('secondarySystemBackground'),
    surface2: P('tertiarySystemFill'), fill2: P('secondarySystemFill'),
    line: P('separator'), lineStrong: P('opaqueSeparator'),
    text: P('label'),
  };
}
