// Hareket katmanı, DÜZ sürüm: masaüstü (Windows/macOS), dev-web ve Jest bunu kullanır; animasyon yok, davranış aynı.
// iOS/Android'de Metro motion.ios.tsx / motion.android.tsx'i seçer (Reanimated + Gesture Handler: motion.mobile.tsx).
// İki sürümün dışa aktarımları aynı olmalı (motion.mobile.tsx sonunda tür denetimi var).
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Animated, FlatList, PanResponder, Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type Kids = { children?: React.ReactNode };
const FILL = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

/** Kökü sarar (telefonda hareket tanıyıcı kökü). */
export function MotionRoot({ children }: Kids) { return <>{children}</>; }

export type PushHandle = { close: () => void };
/** Yığına itilen ekran (telefon): sağdan girer, geri ile sağa çıkar; iOS'ta soldan kaydırarak geri. close() çıkışı oynatır, sonra onClosed. */
export const Push = forwardRef<PushHandle, Kids & { onClosed: () => void; edgeBack?: boolean; style?: StyleProp<ViewStyle> }>(
  function Push({ children, onClosed, style }, ref) {
    useImperativeHandle(ref, () => ({ close: onClosed }), [onClosed]);
    return <View style={[FILL, style]}>{children}</View>;
  });

export type AppearFrom = 'bottom' | 'left' | 'right' | 'fade' | 'pop';
/** Takılıp çıkan katman: yazma penceresi (alttan), çekmece (soldan), perde (solma), sihirbaz adımı (sağdan), önizleme (pop). */
export function Appear({ children, style }: Kids & { from: AppearFrom; style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none' | 'auto' }) {
  return <View style={style}>{children}</View>;
}

/** Alt sayfa: perde + alttan gelen panel; telefonda aşağı çekerek kapanır. close() çıkışı oynatır, sonra onClosed. */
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
export const haptic = { light: () => {}, medium: () => {}, success: () => {}, tick: () => {} };

/** Kaydırma eylemi: kısa çekişte [0], uzun çekişte [1] (varsa). remove: satır kayıp gider; değilse yerine yaylanır. */
export type SwipeAct = { color: string; icon: React.ReactNode; label: string; run: () => void; remove?: boolean };
export type SwipeProps = Kids & { enabled: boolean; right?: SwipeAct[]; left?: SwipeAct[] };
export const SWIPE = { short: 80, long: 0.55 };   // kısa eşik px; uzun eşik satır genişliğinin oranı

/** Seçilecek eylem: dx > 0 sağa çekiş (right[]), dx < 0 sola (left[]). */
export function swipePick(dx: number, w: number, right?: SwipeAct[], left?: SwipeAct[]): SwipeAct | null {
  const set = dx > 0 ? right : left, d = Math.abs(dx);
  if (!set?.length || d < SWIPE.short) return null;
  return d >= w * SWIPE.long && set[1] ? set[1] : set[0];
}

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
