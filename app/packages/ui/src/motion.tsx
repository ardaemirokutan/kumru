// Hareket katmanı, DÜZ sürüm: masaüstü (Windows/macOS), dev-web ve Jest bunu kullanır; animasyon yok, davranış aynı.
// iOS/Android'de Metro motion.ios.tsx / motion.android.tsx'i seçer (Reanimated + Gesture Handler: motion.mobile.tsx).
// İki sürümün dışa aktarımları aynı olmalı (motion.mobile.tsx sonunda tür denetimi var).
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, FlatList, PanResponder, Pressable, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { SWIPE, swipePick, type SwipeAct, type SwipeProps } from './swipe';
import { actHaptic } from './motion-logic';
import { Text } from './text';
export { SWIPE, swipePick, type SwipeAct, type SwipeProps };

type Kids = { children?: React.ReactNode };
const FILL = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

/** Kökü sarar (telefonda hareket tanıyıcı kökü). */
export function MotionRoot({ children }: Kids) { return <>{children}</>; }

/** "Hareketi azalt" açık mı (telefonda Reanimated useReducedMotion; burada sistem ayarı). Açıksa her geçiş anlık son hâle atlar. */
export function useReduced() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { if (live) setOn(v); }, () => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setOn);
    return () => { live = false; sub?.remove(); };
  }, []);
  return on;
}

/** toast: alttan yükselip zıplayarak oturur (telefonda). */
export type AppearFrom = 'bottom' | 'left' | 'right' | 'fade' | 'pop' | 'toast';
/** Takılıp çıkan katman: yazma penceresi (alttan), çekmece (soldan), perde (solma), sihirbaz adımı (sağdan), önizleme (pop). */
export function Appear({ children, style }: Kids & { from: AppearFrom; style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none' | 'auto' }) {
  return <View style={style}>{children}</View>;
}

export type PushHandle = { close: () => void };
/** Liste öğesi ilk görünüşte 40 ms arayla hafifçe aşağıdan belirir (ilk 8 öğe); top: sonradan gelen yeni öğe üstten iner;
 *  çıkarken solar (telefonda). Düz sürümde hareketsiz. */
export function Rise({ children, style }: Kids & { i: number; top?: boolean; style?: StyleProp<ViewStyle> }) { return <View style={style}>{children}</View>; }

/** Sayı kayması: değer değişince her basamak yeni rakamına kayar (telefonda). Düz sürümde düz metin. */
export function Roll({ value, style }: { value: string | number; style?: StyleProp<TextStyle> }) { return <Text style={style}>{String(value)}</Text>; }

/** Doluluk çubuğu: p (0-1) değişince genişlik yumuşak büyür (telefonda). */
export function Bar({ p, style }: { p: number; style?: StyleProp<ViewStyle> }) { return <View style={[style, { width: `${Math.round(p * 100)}%` }]} />; }

/** Opaklık geçişi: to değişince yumuşak solar (telefonda). */
export function Fade({ to, style, children }: Kids & { to: number; style?: StyleProp<ViewStyle> }) { return <View style={[style, { opacity: to }]}>{children}</View>; }

/** Alt sayfa (ayarlardaki model seçici): perde + alttan panel. Telefonda sistemin sayfası (pageSheet). close() sonra onClosed. */
export const Sheet = forwardRef<PushHandle, Kids & { onClosed: () => void; scrim: string; style?: StyleProp<ViewStyle> }>(
  function Sheet({ children, onClosed, scrim, style }, ref) {
    useImperativeHandle(ref, () => ({ close: onClosed }), [onClosed]);
    return (
      <View style={[FILL, { zIndex: 70, justifyContent: 'flex-end' }]}>
        <Pressable accessibilityRole="button" onPress={onClosed} style={[FILL, { backgroundColor: scrim }]} />
        <View style={style}>{children}</View>
      </View>
    );
  });

/** Buzlu cam zemin (telefonda gerçek bulanıklık; burada yarı saydam renk). */
export function Blur({ children, style, fallback }: Kids & { style?: StyleProp<ViewStyle>; dark: boolean; fallback: string }) {
  return <View style={[style, { backgroundColor: fallback }]}>{children}</View>;
}

/** Konuşma listesi (telefonda satır çıkınca kalanlar kayarak kapanır). */
export const List = FlatList;

/** Okunmadı noktası (telefonda okununca söner). */
export function Dot({ style }: { style: StyleProp<ViewStyle> }) { return <View style={style} />; }

/** Basınca hafifçe küçülen düğme. */
export function Press({ style, ...p }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  return <Pressable {...p} style={({ pressed }) => [style, { opacity: pressed ? 0.7 : 1 }]} />;
}

/** Dokunsal geri bildirim (telefonda). */
export const haptic = { success: () => {}, error: () => {}, tick: () => {}, warn: () => {}, act: (action: string) => { haptic[actHaptic(action)](); } };

/** Düz sürüm: PanResponder (dev-web'de fareyle). Eylem rengi zemin olur, simge zeminle görünür. */
export function SwipeRow({ enabled, right, left, children }: SwipeProps) {
  const x = useRef(new Animated.Value(0)).current;
  const [cur, setCur] = useState<{ dx: number; w: number } | null>(null);
  const live = useRef({ enabled, right, left, w: 390 });
  live.current = { ...live.current, enabled, right, left };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => live.current.enabled && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_, g) => {
      const { right: r, left: l } = live.current;
      const dx = (g.dx > 0 && !r?.length) || (g.dx < 0 && !l?.length) ? g.dx * 0.15 : g.dx;
      setCur({ dx, w: live.current.w }); x.setValue(dx);
    },
    onPanResponderRelease: (_, g) => {
      const { right: r, left: l, w } = live.current;
      const act = swipePick(g.dx, w, r, l);
      const back = () => Animated.spring(x, { toValue: 0, useNativeDriver: false }).start(() => setCur(null));
      if (act?.remove) Animated.timing(x, { toValue: g.dx < 0 ? -w : w, duration: 180, useNativeDriver: false }).start(() => { act.run(); x.setValue(0); setCur(null); });
      else { back(); act?.run(); }
    },
    onPanResponderTerminate: () => { x.setValue(0); setCur(null); },
  })).current;
  const act = cur ? swipePick(cur.dx, cur.w, right, left) ?? (cur.dx > 0 ? right?.[0] : left?.[0]) : null;
  return (
    <View style={{ overflow: 'hidden' }} onLayout={(e) => { live.current.w = e.nativeEvent.layout.width; }}>
      {cur && act ? (
        <View style={[FILL, { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, justifyContent: cur.dx < 0 ? 'flex-end' : 'flex-start', backgroundColor: act.color }]}>{act.icon}</View>
      ) : null}
      <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>
  );
}

/** Yatay kaydırarak önceki/sonraki (telefon). Düz sürümde kaydırma yok; düğmeler/klavye yeter. */
export function Pager({ children }: Kids & { onPrev?: () => void; onNext?: () => void }) { return <>{children}</>; }
