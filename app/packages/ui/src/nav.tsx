// Gezinme kabuğu, DÜZ sürüm: Android, masaüstü, dev-web ve Jest. iOS'ta Metro nav.ios.tsx'i seçer (yerel UINavigationController
// yığını + UITabBarController). Burada başlıklar ekranların kendi içinde çizilir (nativeChrome=false), geçiş animasyonu yok.
// İki sürümün dışa aktarımları aynı olmalı (nav.ios.tsx sonunda tür denetimi var).
import React from 'react';
import { Pressable, View, type ColorValue } from 'react-native';
import { radius, screenBg, space, useTheme } from './theme';

/** true ise başlık, geri düğmesi, arama ve sekme çubuğu sistemin; ekranlar kendi üst çubuğunu çizmez. */
export const nativeChrome: boolean = false;

export type NavMenuItem = { label: string; sf?: string; danger?: boolean; run: () => void };
export type NavButton = { key: string; label: string; sf?: string; onPress?: () => void; menu?: NavMenuItem[]; prominent?: boolean };
export type NavHeader = {
  title?: string; large?: boolean; backTitle?: string; hidden?: boolean;
  search?: { placeholder: string; onChange: (q: string) => void; autoFocus?: boolean };
  right?: NavButton[];
};
export type NavScreen = {
  id: string; node: React.ReactNode; header?: NavHeader;
  /** push: yığına itilir (kenardan geri). sheet: formSheet (tutamaçlı, aşağı çekip kapanır). modal: pageSheet (yazma). */
  present?: 'push' | 'sheet' | 'modal';
  /** modal/sheet aşağı çekilerek kapanabilir mi (yazma: hayır, taslak kaybolmasın). */
  dismissable?: boolean;
  /** Kök çocuğu contentInsetAdjustmentBehavior="automatic" kaydırma görünümü: içerik çubukların altından akar (büyük başlık
   *  küçülür, sekme çubuğu boşluğu kaydırmada). Değilse içerik güvenli alana sığdırılır. */
  scroll?: boolean;
  /** Ekran zemini: üst çubuğun ve durum çubuğunun arkası da bu renk olur (içerikle aynı; şerit kalmaz). */
  bg?: ColorValue;
};

/** Her şeyin (sistem sayfaları dahil) üstünde çizilen katman: kilit perdesi. Düz sürümde olduğu yerde. */
export function Overlay({ children }: { children?: React.ReactNode }) { return <>{children}</>; }

/** Ekranın kendi başlık ayarı (yerel üst çubuğa gider). Düz sürümde etkisiz. */
export function useNavHeader(_h: NavHeader | null) {}

const FILL = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

/** Yığın: ilk ekran kök, sonrakiler üstüne. onPop: kullanıcı geri/aşağı çekme ile bir ekranı kapattı. */
export function NavStack({ screens, onPop }: { screens: NavScreen[]; onPop: (id: string) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      {screens.map((s, i) => {
        if (i === 0) return <View key={s.id} style={{ flex: 1 }}>{s.node}</View>;
        if (s.present === 'sheet') {
          return (
            <View key={s.id} style={[FILL, { zIndex: 70, justifyContent: 'flex-end' }]}>
              <Pressable accessibilityRole="button" onPress={() => onPop(s.id)} style={[FILL, { backgroundColor: c.scrim }]} />
              <View style={{ backgroundColor: c.raised, borderTopLeftRadius: radius.block, borderTopRightRadius: radius.block, borderCurve: 'continuous', maxHeight: '80%', paddingBottom: space.xl }}>{s.node}</View>
            </View>
          );
        }
        return <View key={s.id} style={[FILL, { zIndex: s.present === 'modal' ? 50 : 10 }, s.present === 'modal' ? { backgroundColor: c.raised } : screenBg(c)]}>{s.node}</View>;
      })}
    </View>
  );
}

export type NavTab = { key: string; title: string; sf: string; sfOn?: string; badge?: number; search?: boolean };
/** Alt sekmeler. Düz sürüm: etkin sekmenin içeriği + verilen çubuk (bar). hidden: konuşma açıkken çubuk gizli (yanıt kutusu altta). */
export function NavTabs({ active, render, bar, hidden }: { tabs: NavTab[]; active: string; onTab: (k: string) => void; render: (k: string) => React.ReactNode; bar: React.ReactNode; hidden?: boolean }) {
  return <View style={{ flex: 1 }}>{render(active)}{hidden ? null : bar}</View>;
}
