// Ayarlar satırlarının renkli kare simgeleri. Düz sürüm (Android, web, Jest): iOS sistem renklerinin açık mod değerleri (HIG Color).
// iOS'ta Metro tint.ios.ts'i seçer (sistem renkleri: açık/koyu ve kontrast ayarını sistem çözer).
export type Tint = 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'gray' | 'indigo' | 'teal' | 'pink';
const TINT: Record<Tint, string> = { blue: '#007aff', green: '#34c759', orange: '#ff9500', red: '#ff3b30', purple: '#af52de', gray: '#8e8e93', indigo: '#5856d6', teal: '#30b0c7', pink: '#ff2d55' };
export const tint = (n: Tint): string => TINT[n];
