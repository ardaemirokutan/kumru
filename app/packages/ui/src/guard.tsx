// Ekran sınırı ve cihazdaki küçük hata günlüğü. Release'te bir ekranın render hatası (JS ölümcül hata) tüm uygulamayı
// kapatıyordu; Guard o ekranın yerine "Bu ekran açılamadı" gösterir, hatayı günlüğe yazar (Ayarlar > Gelişmiş > Hata günlüğü).
// Günlüğe yalnız hata adı/mesajı ve yığın yazılır; posta içeriği yazılmaz.
import React, { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from './text';
import { t } from './i18n';
import { useTheme, radius, space, type } from './theme';
import { copyText } from './clipboard';

export type ErrEntry = { at: number; where: string; message: string; stack: string };
type Store = { get(k: string): string | null; set(k: string, v: string): void };
const KEY = 'kumru.hatalar', MAX = 20;
let store: Store | undefined;
let mem: ErrEntry[] | null = null;

/** Kalıcı depo (telefon: güvenli depo). Verilmezse günlük yalnız bellekte. */
export function setErrStore(s?: Store) { store = s; mem = null; }
/** En yeni önce, en çok 20 kayıt. */
export function errLog(): ErrEntry[] {
  if (!mem) { try { const v = JSON.parse(store?.get(KEY) || '[]'); mem = Array.isArray(v) ? v : []; } catch { mem = []; } }
  return mem;
}
// shortcut: mesaj 300, yığın 1500 karakterle kesilir (güvenli depo küçük); daha uzun yığın gerekirse dosyaya yazılmalı.
export function logError(where: string, e: unknown, stack?: string | null): ErrEntry {
  const err = e instanceof Error ? e : new Error(String(e));
  const entry = { at: Date.now(), where, message: `${err.name}: ${err.message}`.slice(0, 300), stack: `${stack || ''}\n${err.stack || ''}`.trim().slice(0, 1500) };
  mem = [entry, ...errLog()].slice(0, MAX);
  try { store?.set(KEY, JSON.stringify(mem)); } catch { /* depo yazılamazsa bellekte kalır */ }
  return entry;
}
export const entryText = (e: ErrEntry) => `${new Date(e.at).toISOString()} [${e.where}] ${e.message}\n${e.stack}`;

let hooked = false;
/** Render dışı ölümcül JS hataları da (olay işleyici, zamanlayıcı) kapanmadan önce günlüğe yazılsın. */
export function catchGlobal() {
  const eu = (globalThis as { ErrorUtils?: { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void } }).ErrorUtils;
  if (hooked || !eu) return;
  hooked = true;
  const prev = eu.getGlobalHandler();
  eu.setGlobalHandler((e, fatal) => { logError(fatal ? 'fatal' : 'js', e); prev(e, fatal); });
}

type Props = { name: string; children: React.ReactNode; onBack?: () => void; retry?: boolean };
/** onBack: yedek ekrandaki Geri. retry: Geri yerine "Yeniden dene" (kök: geri gidilecek yer yok). Yeni ekran için key değiştirin. */
export class Guard extends React.Component<Props, { entry: ErrEntry | null; failed: boolean }> {
  state = { entry: null as ErrEntry | null, failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) { this.setState({ entry: logError(this.props.name, e, info.componentStack) }); }
  render() {
    if (!this.state.failed) return this.props.children;
    const { onBack, retry } = this.props;
    return <Fallback entry={this.state.entry} onBack={retry ? () => this.setState({ failed: false, entry: null }) : onBack} backLabel={t(retry ? 'retry' : 'back')} />;
  }
}

function Fallback({ entry, onBack, backLabel }: { entry: ErrEntry | null; onBack?: () => void; backLabel: string }) {
  const { c } = useTheme();
  const [copied, setCopied] = useState(false);
  const btn = (label: string, run: () => void, primary?: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={run}
      style={{ minHeight: 44, paddingHorizontal: space.l, borderRadius: radius.full, justifyContent: 'center', backgroundColor: primary ? c.ink : c.tile }}>
      <Text style={{ ...type.body, fontWeight: '600', color: primary ? c.onInk : c.text }}>{label}</Text>
    </Pressable>
  );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.base }} contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.m }}>
      <Text accessibilityRole="header" style={{ ...type.title2, fontWeight: '700', color: c.text, textAlign: 'center' }}>{t('guard.title')}</Text>
      <Text style={{ ...type.sub, color: c.text2, textAlign: 'center' }}>{t('guard.detail')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, justifyContent: 'center' }}>
        {onBack ? btn(backLabel, onBack, true) : null}
        {entry ? btn(copied ? t('guard.copied') : t('guard.copy'), () => { copyText(entryText(entry)).then(setCopied); }) : null}
      </View>
    </ScrollView>
  );
}
