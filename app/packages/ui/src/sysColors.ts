// Sistem (semantik) renkleri: yalnız iOS'ta (sysColors.ios.ts). Burada (Android, masaüstü, web, Jest) tokenlar olduğu gibi kalır.
import type { Colors } from './theme';
export function sysColors(): Partial<Colors> { return {}; }
