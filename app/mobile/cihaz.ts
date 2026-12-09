// Telefonun cihaz yetenekleri (@kumru/ui DeviceKit): Face ID kilidi, simge rozeti, ikisinin ayarı.
// Yerel modüller (expo-local-authentication, expo-notifications, expo-secure-store) yalnız yeni derlemede var: eski kurulu
// sürüme OTA ile gelen JS onları bulamazsa useDevice() null döner ve Ayarlar'daki "Bu telefon" bölümü görünmez.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { lockStep, type DeviceKit } from '@kumru/ui';

const yerel = ['ExpoLocalAuthentication', 'ExpoBadgeModule', 'ExpoSecureStore'].every((m) => requireOptionalNativeModule(m));
const Auth: typeof import('expo-local-authentication') | null = yerel ? require('expo-local-authentication') : null;
const Notif: typeof import('expo-notifications') | null = yerel ? require('expo-notifications') : null;
const Store: typeof import('expo-secure-store') | null = yerel ? require('expo-secure-store') : null;

type Prefs = DeviceKit['prefs'];
const KEY = 'kumru.cihaz';   // {"lock":bool,"badge":bool}; varsayılan ikisi de kapalı

export function useDevice(): DeviceKit | null {
  // Açılışta eşzamanlı okunur: kilit açıksa ilk karede bile içerik görünmez.
  const [prefs, setPrefs] = useState<Prefs | null>(() => {
    if (!Store) return null;
    try { return { lock: false, badge: false, ...JSON.parse(Store.getItem(KEY) || '{}') }; } catch { return { lock: false, badge: false }; }
  });
  const [locked, setLocked] = useState(!!prefs?.lock);
  const [cover, setCover] = useState(false);   // gizlilik kapağı: uygulama değiştirici görüntüsü için ('inactive')
  const busy = useRef(false);   // kimlik sorulurken uygulama 'inactive' olur; onu arka plana gitmek sanma

  const unlock = useCallback(async () => {
    if (!Auth || busy.current) return;
    busy.current = true;
    try { if ((await Auth.authenticateAsync({ promptMessage: 'Kumru' })).success) setLocked(false); } finally { busy.current = false; }
  }, []);

  useEffect(() => { if (prefs?.lock) unlock(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => AppState.addEventListener('change', (s) => {
    const r = lockStep(s, { on: !!prefs?.lock, busy: busy.current, locked, cover });
    setLocked(r.locked); setCover(r.cover);
    if (r.ask) unlock();
  }).remove, [prefs, locked, cover, unlock]);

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
    Store.setItem(KEY, JSON.stringify(next));
    setPrefs(next);
    return 'ok' as const;
  }, [prefs]);

  return useMemo(() => (Store && prefs ? { prefs, setPref, setBadge, locked: locked || cover, unlock } : null), [prefs, setPref, setBadge, locked, cover, unlock]);
}
