// Gömülü Rust motoru. start(): motoru 127.0.0.1'de başlatır (çalışıyorsa aynı adres) ve yeni bir açılış anahtarı verir.
// token, POST /api/login {"key": token} ile oturum çerezine çevrilir (docs/API.md §2); tek kullanımlık, 5 dakika geçerli.
import { requireOptionalNativeModule } from 'expo-modules-core';

export type Engine = { baseUrl: string; token?: string };

type Native = { start(demo: boolean): Promise<Engine>; stop(): Promise<void> };
const native = requireOptionalNativeModule<Native>('KumruEngine');

export const available = native !== null;

export function start(options: { demo?: boolean } = {}): Promise<Engine> {
  if (!native) return Promise.reject(new Error('KumruEngine yerel modülü bu derlemede yok'));
  return native.start(!!options.demo);
}

export function stop(): Promise<void> {
  return native ? native.stop() : Promise.resolve();
}
