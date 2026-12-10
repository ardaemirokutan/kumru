// @kumru/ui sözleşmesi (kumru-tasarim/yerel-plan.md). Paket metro.config.js ile bağlanır; yoksa KumruApp null gelir.
declare module '@kumru/ui' {
  import type { ComponentType } from 'react';
  export const KumruApp: ComponentType<{
    engine: { baseUrl: string; token?: string };
    platform: 'ios' | 'android' | 'windows' | 'macos';
    device?: DeviceKit;
    store?: { get(k: string): string | null; set(k: string, v: string): void };   // görünüm seçimleri (cihazda kalıcı)
  }> | null;
  export function lockStep(s: string, st: { on: boolean; busy: boolean; locked: boolean; cover: boolean }): { locked: boolean; cover: boolean; ask: boolean };
  export function readPrefs(file: { get(): string | null; set(v: string): void }, legacy: () => string | null | undefined, demo?: boolean): { prefs: { lock: boolean; badge: boolean }; failed: boolean };
  export function openRouterCallback(scheme: unknown): string;
  export type DeviceKit = {
    prefs: { lock: boolean; badge: boolean };
    setPref: (k: 'lock' | 'badge', v: boolean) => Promise<'ok' | 'denied' | 'unavailable'>;
    setBadge: (n: number) => void;
    locked: boolean;
    unlock: () => void;
    phone?: PhoneKit;
  };
  // @kumru/ui-ayarlar/src/phone.ts ile aynı (paket metro ile bağlandığı için tür burada yinelenir).
  export type Pairing = { server: string; device_id: string; device_secret: string; privacy: 'sender_subject' | 'minimal'; server_id?: string };
  export interface PairCrypto {
    sha256(b: Uint8Array): Promise<Uint8Array>;
    random(n: number): Uint8Array;
    gcmSeal(key: Uint8Array, nonce: Uint8Array, plain: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
    gcmOpen(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
    ed25519Verify(publicKey: Uint8Array, msg: Uint8Array, sig: Uint8Array): Promise<boolean>;
  }
  export interface PhoneKit {
    name: string;
    googleSignIn?: () => Promise<{ code: string; code_verifier: string; redirect_uri: string; client_id: string } | null>;
    openRouterSignIn?: () => Promise<{ code: string; code_verifier: string } | null>;
    pair?: {
      Scanner: import('react').ComponentType<{ onScan: (data: string) => void }>;
      camera(): Promise<boolean>;
      pushToken(): Promise<string | null>;
      load(): Pairing | null;
      save(p: Pairing | null): void;
      crypto: PairCrypto;
    };
  }
}
