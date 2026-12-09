// Kaydırma eylemi eşikleri ve seçimi: iki hareket sürümünün (motion.tsx, motion.mobile.tsx) ortak değerleri.
// Ayrı dosyada çünkü telefonda './motion' motion.ios.tsx'e çözülür; motion.mobile oradan değer alırsa
// yeniden dışa aktarım getter'ları birbirini sonsuz çağırır (açılışta "Maximum call stack size exceeded").
import type React from 'react';

/** Kaydırma eylemi: kısa çekişte [0], uzun çekişte [1] (varsa). remove: satır kayıp gider; değilse yerine yaylanır. */
export type SwipeAct = { color: string; icon: React.ReactNode; label: string; run: () => void; remove?: boolean };
export type SwipeProps = { children?: React.ReactNode; enabled: boolean; right?: SwipeAct[]; left?: SwipeAct[] };
export const SWIPE = { short: 80, long: 0.55 };   // kısa eşik px; uzun eşik satır genişliğinin oranı

/** Seçilecek eylem: dx > 0 sağa çekiş (right[]), dx < 0 sola (left[]). */
export function swipePick(dx: number, w: number, right?: SwipeAct[], left?: SwipeAct[]): SwipeAct | null {
  const set = dx > 0 ? right : left, d = Math.abs(dx);
  if (!set?.length || d < SWIPE.short) return null;
  return d >= w * SWIPE.long && set[1] ? set[1] : set[0];
}
