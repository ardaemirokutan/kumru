// @kumru/ui sözleşmesi (kumru-tasarim/yerel-plan.md). Paket metro.config.js ile bağlanır; yoksa KumruApp null gelir.
declare module '@kumru/ui' {
  import type { ComponentType } from 'react';
  export const KumruApp: ComponentType<{
    engine: { baseUrl: string; token?: string };
    platform: 'ios' | 'android' | 'windows' | 'macos';
  }> | null;
}
