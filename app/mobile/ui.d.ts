// @kumru/ui sözleşmesi (kumru-tasarim/yerel-plan.md). Paket metro.config.js ile bağlanır; yoksa KumruApp null gelir.
declare module '@kumru/ui' {
  import type { ComponentType } from 'react';
  export const KumruApp: ComponentType<{
    engine: { baseUrl: string; token?: string };
    platform: 'ios' | 'android' | 'windows' | 'macos';
    device?: DeviceKit;
  }> | null;
  export function lockStep(s: string, st: { on: boolean; busy: boolean; locked: boolean; cover: boolean }): { locked: boolean; cover: boolean; ask: boolean };
  export type DeviceKit = {
    prefs: { lock: boolean; badge: boolean };
    setPref: (k: 'lock' | 'badge', v: boolean) => Promise<'ok' | 'denied' | 'unavailable'>;
    setBadge: (n: number) => void;
    locked: boolean;
    unlock: () => void;
  };
}
