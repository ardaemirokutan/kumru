// Hareket katmanının saf mantığı (React/RN yok; test/hareket.test.tsx). İki hareket sürümü (motion.tsx, motion.mobile.tsx) ve ui.tsx buradan alır.
// Ayrı dosya: telefonda './motion' motion.ios.tsx'e döner; motion.mobile oradan değer alırsa döngü olur (bkz. swipe.ts).

/** Sayı kayması: metnin karakterleri, SAĞDAN anahtarlı (99 -> 100'de birler birlerle eşlenip kayar). d: rakamsa değeri. */
export function digitSlots(text: string): { key: number; ch: string; d: number | null }[] {
  const k = [...text];
  return k.map((ch, i) => ({ key: k.length - i, ch, d: /\d/.test(ch) ? +ch : null }));
}

/** Azaltılmış harekette süre 0 (anlık son hâl); yoksa verilen süre. Tüm zamanlı geçişler bunu kullanır. */
export const tweenMs = (ms: number, reduced: boolean) => (reduced ? 0 : ms);

export type HapticKind = 'tick' | 'success' | 'warn';
/** Dokunsal eşleme (tek kaynak): geri alınabilir/olumlu iş success, silme/istenmeyen/engelle warning, durum değişimi (okundu) seçim tıkı. */
export function actHaptic(action: string): HapticKind {
  if (['trash', 'spam', 'block', 'delete'].includes(action)) return 'warn';
  if (['read', 'unread'].includes(action)) return 'tick';
  return 'success';
}

/** Listenin başına yeni eklenen satır sayısı: ilk görülmüş satırın sırası. Hiçbiri görülmemişse (ilk yükleme, sekme değişimi) 0:
 *  o zaman olağan kademeli giriş; yoksa baştaki yeniler üstten iner. */
export function freshHead(ids: number[], seen: Set<number>): number {
  const i = ids.findIndex((id) => seen.has(id));
  return i < 0 ? 0 : i;
}
