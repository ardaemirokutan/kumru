// Gezinme kabuğu, iOS: react-native-screens ile sistemin kendi bileşenleri (taklit yok).
// Yığın = UINavigationController (büyük başlık, arama çubuğu, kenardan geri jesti, geri düğmesi adı), sayfa = UISheetPresentation
// (formSheet: tutamaç + detent; yazma: pageSheet), sekmeler = UITabBarController (iOS 26'da Liquid Glass, kaydırınca küçülür,
// rozet). Geçiş, süre ve haptik sistemin: burada animasyon ya da dokunsal kod yok.
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { PlatformColor, SafeAreaView } from 'react-native';
import { FullWindowOverlay, ScreenStack, ScreenStackItem, ScreenStackHeaderSearchBarView, SearchBar, Tabs, type HeaderBarButtonItem } from 'react-native-screens';
import type * as Flat from './nav';
import type { NavButton, NavHeader, NavScreen, NavTab } from './nav';
export type { NavButton, NavHeader, NavMenuItem, NavScreen, NavTab } from './nav';

export const nativeChrome: boolean = true;

/** Kilit perdesi açık sayfaların (yazma, seçenekler) da üstünde olsun: sistem sayfası RN ağacının üstünde sunulur. */
export function Overlay({ children }: { children?: React.ReactNode }) { return <FullWindowOverlay>{children}</FullWindowOverlay>; }

const HeaderCtx = createContext<((h: NavHeader | null) => void) | null>(null);
/** Ekranın kendi başlık ayarı: yığının o ekranı için yerel üst çubuğa birleştirilir. */
export function useNavHeader(h: NavHeader | null) {
  const set = useContext(HeaderCtx);
  useEffect(() => { set?.(h); });
}

const sf = (name?: string) => (name ? { type: 'sfSymbol' as const, name } : undefined);
function barItems(bs?: NavButton[]): HeaderBarButtonItem[] | undefined {
  return bs?.map((b): HeaderBarButtonItem => (b.menu ? {
    type: 'menu', identifier: b.key, title: b.sf ? undefined : b.label, icon: sf(b.sf), accessibilityLabel: b.label,
    menu: { items: b.menu.map((m) => ({ type: 'action' as const, title: m.label, icon: sf(m.sf), destructive: m.danger, onPress: m.run })) },
  } : {
    type: 'button', identifier: b.key, title: b.sf ? undefined : b.label, icon: sf(b.sf), accessibilityLabel: b.label,
    variant: b.prominent ? 'prominent' : 'plain', onPress: () => b.onPress?.(),
  }));
}

function Item({ s, onPop }: { s: NavScreen; onPop: (id: string) => void }) {
  const [own, setOwn] = useState<NavHeader | null>(null);
  const h = { ...s.header, ...own };
  const search = h.search;
  // Arama çubuğunun geri çağrıları her çizimde yenilenir; yerel çubuğa sabit işlev verilir.
  const live = useRef(search); live.current = search;
  const sheet = s.present === 'sheet', modal = s.present === 'modal';
  return (
    <HeaderCtx.Provider value={setOwn}>
      <ScreenStackItem
        screenId={s.id}
        activityState={2}
        stackPresentation={sheet ? 'formSheet' : modal ? 'pageSheet' : 'push'}
        sheetAllowedDetents={sheet ? 'fitToContents' : undefined}
        sheetGrabberVisible={sheet}
        gestureEnabled={s.dismissable ?? true}
        onDismissed={() => onPop(s.id)}
        // formSheet: zemin saydam olmalı, yoksa iOS 26 sayfa camı görünmez (tasarim.md §5).
        contentStyle={sheet ? { backgroundColor: 'transparent' } : undefined}
        unstable_safeAreaEdges={s.scroll ? { top: false } : undefined}
        style={s.bg && !sheet ? { backgroundColor: s.bg } : undefined}
        headerConfig={{
          hidden: h.hidden ?? (sheet || modal),
          title: h.title ?? '',
          largeTitle: h.large,
          backgroundColor: sheet ? undefined : s.bg,   // üst çubuk içerikle aynı renk (koyuda siyah/gri ayrışıyordu)
          hideShadow: true,   // ayırıcı çizgi yok: iOS 26'da kaydırma kenarı efekti ayırır
          backTitle: h.backTitle,
          color: PlatformColor('link'),
          headerRightBarButtonItems: barItems(h.right),
          children: search ? (
            <ScreenStackHeaderSearchBarView>
              <SearchBar placeholder={search.placeholder} autoFocus={search.autoFocus} autoCapitalize="none" hideWhenScrolling={false}
                onChangeText={(e) => live.current?.onChange(e.nativeEvent.text)} onCancelButtonPress={() => live.current?.onChange('')} />
            </ScreenStackHeaderSearchBarView>
          ) : undefined,
        }}>
        {s.scroll || sheet ? s.node : <SafeAreaView style={{ flex: 1 }}>{s.node}</SafeAreaView>}
      </ScreenStackItem>
    </HeaderCtx.Provider>
  );
}

export function NavStack({ screens, onPop }: { screens: NavScreen[]; onPop: (id: string) => void }) {
  return <ScreenStack style={{ flex: 1 }}>{screens.map((s) => <Item key={s.id} s={s} onPop={onPop} />)}</ScreenStack>;
}

export function NavTabs({ tabs, active, onTab, render, hidden }: { tabs: NavTab[]; active: string; onTab: (k: string) => void; render: (k: string) => React.ReactNode; bar: React.ReactNode; hidden?: boolean }) {
  // Sistem sekme seçimini kendisi yapar; JS yalnız son bilinen durumu (provenance) geri gönderir.
  const [prov, setProv] = useState(0);
  return (
    <Tabs.Host navStateRequest={{ selectedScreenKey: active, baseProvenance: prov }}
      onTabSelected={(e) => { setProv(e.nativeEvent.provenance); if (e.nativeEvent.selectedScreenKey !== active) onTab(e.nativeEvent.selectedScreenKey); }}
      tabBarHidden={hidden} ios={{ tabBarMinimizeBehavior: 'onScrollDown' }}>
      {tabs.map((tb) => (
        <Tabs.Screen key={tb.key} screenKey={tb.key} title={tb.title} badgeValue={tb.badge ? (tb.badge > 99 ? '99+' : String(tb.badge)) : undefined}
          tabBarItemAccessibilityLabel={tb.title}
          ios={{ icon: sf(tb.sf), selectedIcon: sf(tb.sfOn ?? tb.sf), role: tb.search ? 'search' : undefined }}>
          {render(tb.key)}
        </Tabs.Screen>
      ))}
    </Tabs.Host>
  );
}

// İki sürüm aynı arayüzü vermeli (nav.tsx).
const _ayni: typeof Flat = { nativeChrome, useNavHeader, NavStack, NavTabs, Overlay };
void _ayni;
