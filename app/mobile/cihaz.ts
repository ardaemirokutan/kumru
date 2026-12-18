// Telefonun cihaz yetenekleri (@kumru/ui DeviceKit): Face ID kilidi, simge rozeti, ikisinin ayarı.
// Yerel modüller (expo-local-authentication, expo-notifications, expo-secure-store) yalnız yeni derlemede var: eski kurulu
// sürüme OTA ile gelen JS onları bulamazsa useDevice() null döner ve Ayarlar'daki "Bu telefon" bölümü görünmez.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import Constants from 'expo-constants';
import { lockStep, readPrefs, type DeviceKit } from '@kumru/ui';
import { phone } from './telefon';

const yerel = ['ExpoLocalAuthentication', 'ExpoBadgeModule', 'ExpoSecureStore'].every((m) => requireOptionalNativeModule(m));
const Auth: typeof import('expo-local-authentication') | null = yerel ? require('expo-local-authentication') : null;
const Notif: typeof import('expo-notifications') | null = yerel ? require('expo-notifications') : null;
const Store: typeof import('expo-secure-store') | null = yerel ? require('expo-secure-store') : null;

/** Görünüm seçimleri için küçük kalıcı depo (güvenli depo, eşzamanlı). Modül yoksa (eski derleme) undefined: seçim bellekte kalır. */
export const lookStore = (() => {
  const S = requireOptionalNativeModule('ExpoSecureStore') ? require('expo-secure-store') as typeof import('expo-secure-store') : null;
  return S ? { get: (k: string) => S.getItem(k), set: (k: string, v: string) => S.setItem(k, v) } : undefined;
})();

type Prefs = DeviceKit['prefs'];
const KEY = 'kumru.cihaz';   // eski sürümde güvenli depodaki anahtar (yalnız bir kez taşınır)
// {"lock":bool,"badge":bool}; varsayılan ikisi de kapalı. Gizli değil: anahtarlık okunamasa da (ör. imzasız simülatör -34018) okunur.
const prefsFile = new File(Paths.document, 'kumru-cihaz.json');
const file = { get: () => (prefsFile.exists ? prefsFile.textSync() : null), set: (v: string) => prefsFile.writeSync(v) };

export function useDevice(): DeviceKit | null {
  // Açılışta eşzamanlı okunur: kilit açıksa ilk karede bile içerik görünmez.
  const [prefs, setPrefs] = useState<Prefs | null>(() => {
    if (!Store) return null;
    return readPrefs(file, () => Store.getItem(KEY), Constants.expoConfig?.extra?.demo === true).prefs;   // dosya okunamazsa kilitli başlar (kimlik doğrulanınca açılır)
  });
  const [locked, setLockedState] = useState(!!prefs?.lock);
  const [cover, setCoverState] = useState(false);   // gizlilik kapağı: uygulama değiştirici görüntüsü için ('inactive')
  const busy = useRef(false);   // kimlik sorulurken uygulama 'inactive' olur; onu arka plana gitmek sanma
  // Dinleyici her zaman güncel değeri okusun (kapanmadaki eski değer kilidi düşürebiliyordu).
  const st = useRef({ locked, cover, on: !!prefs?.lock });
  st.current.on = !!prefs?.lock;
  const setCover = (v: boolean) => { st.current.cover = v; setCoverState(v); };
  const setLocked = (v: boolean) => { st.current.locked = v; setLockedState(v); };

  const unlock = useCallback(async () => {
    if (!Auth || busy.current) return;
    busy.current = true;
    try { if ((await Auth.authenticateAsync({ promptMessage: 'Kumru' })).success) setLocked(false); } finally { busy.current = false; }   // kilidi açan TEK yer
  }, []);

  useEffect(() => { if (prefs?.lock) unlock(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => AppState.addEventListener('change', (s) => {
    const r = lockStep(s, { on: st.current.on, busy: busy.current, locked: st.current.locked, cover: st.current.cover });
    if (r.locked && !st.current.locked) setLocked(true);   // olaylar kilidi yalnız yükseltir
    setCover(r.cover);
    if (r.ask) unlock();
  }).remove, [unlock]);   // eslint-disable-line react-hooks/exhaustive-deps

  const lastBadge = useRef(0);
  const setBadge = useCallback((n: number) => {
    lastBadge.current = n;
    if (Notif && prefs?.badge) Notif.setBadgeCountAsync(n).catch(() => {});
  }, [prefs]);

  const setPref = useCallback(async (k: 'lock' | 'badge', v: boolean) => {
    if (!Auth || !Notif || !Store || !prefs) return 'unavailable' as const;
    if (v && k === 'lock') {
      if (!(await Auth.hasHardwareAsync()) || !(await Auth.isEnrolledAsync())) return 'unavailable' as const;
      if (!(await Auth.authenticateAsync({ promptMessage: 'Kumru' })).success) return 'denied' as const;
    }
    if (k === 'badge') {
      if (v) {
        const r = await Notif.requestPermissionsAsync({ ios: { allowBadge: true, allowAlert: false, allowSound: false } });
        if (!r.granted && r.ios?.allowsBadge !== true) return 'denied' as const;
        Notif.setBadgeCountAsync(lastBadge.current).catch(() => {});
      } else Notif.setBadgeCountAsync(0).catch(() => {});
    }
    const next = { ...prefs, [k]: v };
    file.set(JSON.stringify(next));
    setPrefs(next);
    return 'ok' as const;
  }, [prefs]);

  return useMemo(() => (Store && prefs ? { prefs, setPref, setBadge, locked: locked || cover, unlock, phone } : null), [prefs, setPref, setBadge, locked, cover, unlock]);
}
