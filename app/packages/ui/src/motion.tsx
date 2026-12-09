// Hareket katmanı, DÜZ sürüm: masaüstü (Windows/macOS), dev-web ve Jest bunu kullanır; animasyon yok, davranış aynı.
// iOS/Android'de Metro motion.ios.tsx / motion.android.tsx'i seçer (Reanimated + Gesture Handler: motion.mobile.tsx).
// İki sürümün dışa aktarımları aynı olmalı (motion.mobile.tsx sonunda tür denetimi var).
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Animated, FlatList, PanResponder, Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type Kids = { children?: React.ReactNode };

/** Kökü sarar (telefonda hareket tanıyıcı kökü). */
export function MotionRoot({ children }: Kids) { return <>{children}</>; }

export type PushHandle = { close: () => void };
/** Yığına itilen ekran (telefon): sağdan girer, geri ile sağa çıkar; iOS'ta soldan kaydırarak geri. close() çıkışı oynatır, sonra onClosed. */
export const Push = forwardRef<PushHandle, Kids & { onClosed: () => void; edgeBack?: boolean; style?: StyleProp<ViewStyle> }>(
  function Push({ children, onClosed, style }, ref) {
    useImperativeHandle(ref, () => ({ close: onClosed }), [onClosed]);
    return <View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }, style]}>{children}</View>;
  });

/** Takılıp çıkan katman: yazma penceresi (alttan), çekmece (soldan), perde (solma), sihirbaz adımı (sağdan). */
export function Appear({ children, style }: Kids & { from: 'bottom' | 'left' | 'right' | 'fade'; style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none' | 'auto' }) {
  return <View style={style}>{children}</View>;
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
export const haptic = { light: () => {}, medium: () => {}, success: () => {} };

const SWIPE_AT = 96;   // web ile aynı eşik (px)
/** Kaydırarak arşivle (sola) / sil (sağa). Düz sürüm: önceki PanResponder davranışı (dev-web'de fareyle). */
export function SwipeRow({ enabled, canLeft, canRight, onCommit, background, children }: Kids & {
  enabled: boolean; canLeft: boolean; canRight: boolean; onCommit: (dir: 'left' | 'right') => void; background: (dir: 'left' | 'right') => React.ReactNode;
}) {
  const x = useRef(new Animated.Value(0)).current;
  const [dir, setDir] = useState<'left' | 'right' | null>(null);
  // PanResponder bir kez kurulur; güncel değerleri ref'ten okur.
  const live = useRef({ enabled, canLeft, canRight, onCommit });
  live.current = { enabled, canLeft, canRight, onCommit };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => live.current.enabled && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_, g) => {
      const { canLeft: l, canRight: r } = live.current;
      const dx = (g.dx < 0 && !l) || (g.dx > 0 && !r) ? 0 : g.dx;
      setDir(dx < 0 ? 'left' : dx > 0 ? 'right' : null); x.setValue(dx);
    },
    onPanResponderRelease: (_, g) => {
      const { canLeft: l, canRight: r, onCommit: commit } = live.current;
      const go = Math.abs(g.dx) > SWIPE_AT && ((g.dx < 0 && l) || (g.dx > 0 && r));
      if (go) Animated.timing(x, { toValue: g.dx < 0 ? -600 : 600, duration: 180, useNativeDriver: false }).start(() => { commit(g.dx < 0 ? 'left' : 'right'); x.setValue(0); setDir(null); });
      else Animated.spring(x, { toValue: 0, useNativeDriver: false }).start(() => setDir(null));
    },
    onPanResponderTerminate: () => { x.setValue(0); setDir(null); },
  })).current;
  return (
    <View style={{ overflow: 'hidden' }}>
      {dir ? background(dir) : null}
      <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>
  );
}
