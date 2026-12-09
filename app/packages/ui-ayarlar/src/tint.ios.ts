// iOS: renkli kare simgelerin zemini sistem renkleri (systemBlue, systemGreen ...). Düz sürüm: tint.ts.
import { PlatformColor } from 'react-native';
import type * as Flat from './tint';
export type { Tint } from './tint';
export const tint: typeof Flat.tint = (n) => PlatformColor(`system${n[0].toUpperCase()}${n.slice(1)}`) as unknown as string;
