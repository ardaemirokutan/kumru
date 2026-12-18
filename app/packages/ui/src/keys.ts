// Donanım klavyesi kısayolları (web/kumru ile aynı harfler). Odak metin alanındayken yalnız Esc çalışır.
// Web (dev-web, masaüstü tarayıcı): document keydown. Android / RN Windows / RN macOS: kök View'in onKeyDown'ı (App).
// shortcut: iOS (iPad) RN'de JS'e tuş olayı yok; UIKeyCommand ile tuşu ileten küçük bir yerel modül gerekir.
import { useEffect, useRef } from 'react';
import { Platform, TextInput } from 'react-native';

export type KeyAct = 'next' | 'prev' | 'archive' | 'trash' | 'reply' | 'compose' | 'search' | 'close';
/** Ayarlar'daki liste: [tuş, açıklama anahtarı]. */
export const SHORTCUTS: [string, string][] = [
  ['j / k', 'help.jk'], ['e', 'act.archive'], ['#', 'act.trash'], ['r', 'act.reply'], ['c', 'compose'], ['/', 'search'], ['Esc', 'close'],
];
const MAP: Record<string, KeyAct> = { j: 'next', k: 'prev', e: 'archive', '#': 'trash', r: 'reply', c: 'compose', '/': 'search', Escape: 'close' };

type KeyLike = { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };
/** Tuş -> eylem. typing: odak bir metin alanında (o zaman yalnız Esc). Ctrl/Cmd/Alt'lı tuşlar sistemin. */
export function keyAct(e: KeyLike, typing: boolean): KeyAct | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const a = MAP[e.key] ?? null;
  return typing && a !== 'close' ? null : a;
}

function typingNow(): boolean {
  if (Platform.OS === 'web') {
    const el = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }
  return TextInput.State?.currentlyFocusedInput?.() != null;
}

/** Kısayolları dinler; dönen işlev yerel platformlarda kök View'e onKeyDown olarak verilir. run false dönerse tuş yutulmaz. */
export function useShortcuts(run: (a: KeyAct) => boolean, enabled: boolean) {
  // Web: KeyboardEvent; yerel: { nativeEvent: { key, ... } }.
  const handle = (e: Partial<KeyLike> & { preventDefault?: () => void; nativeEvent?: object }) => {
    if (!enabled) return;
    const a = keyAct((e.nativeEvent ?? e) as KeyLike, typingNow());
    if (a && run(a)) e.preventDefault?.();
  };
  const h = useRef(handle); h.current = handle;
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const on = (e: KeyboardEvent) => h.current(e);
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);
  return Platform.OS === 'web' ? undefined : handle;
}
