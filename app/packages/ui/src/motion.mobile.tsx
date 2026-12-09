// Hareket katmanı, TELEFON sürümü (iOS + Android; motion.ios.tsx / motion.android.tsx buraya yönlenir).
// Reanimated (hareket UI iş parçacığında, JS meşgulken de akar) + Gesture Handler (parmakla sürüklenen her şey).
// Eğriler/süreler: iOS yığın itme ~350 ms, perde/çekmece eğrisi (0.32,0.72,0,1), basma 120 ms. Azaltılmış hareket: kayma
// ve ölçek düşer, yalnız solma kalır (ReduceMotion.System + useReducedMotion).
// useAnimatedStyle bağımlılık dizileri yalnız Babel eklentisiz web önizlemesi için (telefonda eklenti var, zararsız).
import React, { forwardRef, useCallback, useImperativeHandle } from 'react';
import { FlatList, Pressable, View, useWindowDimensions, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing, FadeIn, FadeOut, LinearTransition, ReduceMotion, SlideInDown, SlideInLeft, SlideInRight, SlideOutDown, SlideOutLeft, SlideOutRight,
  useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import type * as Flat from './motion';

type Kids = { children?: React.ReactNode };
const SYS = ReduceMotion.System;
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1);
const PUSH_MS = 350;   // iOS gezinme yığını

export function MotionRoot({ children }: Kids) {
  return <GestureHandlerRootView style={{ flex: 1 }}>{children}</GestureHandlerRootView>;
}

export type PushHandle = { close: () => void };
export const Push = forwardRef<PushHandle, Kids & { onClosed: () => void; edgeBack?: boolean; style?: StyleProp<ViewStyle> }>(
  function Push({ children, onClosed, edgeBack, style }, ref) {
    const { width } = useWindowDimensions();
    const reduced = useReducedMotion();
    // Girişte sağdan; azaltılmış harekette yerinde solarak.
    const x = useSharedValue(reduced ? 0 : width);
    const o = useSharedValue(reduced ? 0 : 1);
    React.useEffect(() => {
      if (reduced) o.set(withTiming(1, { duration: 200 }));
      else x.set(withTiming(0, { duration: PUSH_MS, easing: EASE_SHEET, reduceMotion: SYS }));
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    const done = useCallback(() => onClosed(), [onClosed]);
    const close = useCallback(() => {
      const fin = (ok?: boolean) => { 'worklet'; if (ok) scheduleOnRN(done); };
      if (reduced) o.set(withTiming(0, { duration: 160 }, fin));
      else x.set(withTiming(width, { duration: 280, easing: EASE_OUT, reduceMotion: SYS }, fin));
    }, [reduced, width, done]);   // eslint-disable-line react-hooks/exhaustive-deps
    useImperativeHandle(ref, () => ({ close }), [close]);

    // Soldan kaydırarak geri (yalnız ekranın sol kenarından başlarsa): parmağı izler, bırakınca hız ya da mesafeyle karar.
    const pan = usePanGesture({
      enabled: !!edgeBack && !reduced,
      hitSlop: { left: 0, width: 28 },
      activeOffsetX: 10,
      failOffsetY: [-20, 20],
      onUpdate: (e) => { 'worklet'; x.set(Math.max(0, e.translationX)); },
      onDeactivate: (e) => {
        'worklet';
        if (e.translationX > width * 0.35 || e.velocityX > 700) x.set(withSpring(width, { duration: 300, dampingRatio: 1, velocity: e.velocityX, overshootClamping: true }, (ok) => { if (ok) scheduleOnRN(done); }));
        else x.set(withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: e.velocityX }));
      },
    });
    const anim = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }], opacity: o.get() }), [x, o]);
    const shade = useAnimatedStyle(() => ({ opacity: 0.18 * (1 - x.get() / width) }), [x, width]);
    return (
      <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000' }, shade]} />
        <GestureDetector gesture={pan}>
          <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: -4, height: 0 } }, style, anim]}>
            {children}
          </Animated.View>
        </GestureDetector>
      </View>
    );
  });

function inOut(from: 'bottom' | 'left' | 'right' | 'fade') {
  if (from === 'bottom') return [SlideInDown.duration(380).easing(EASE_SHEET), SlideOutDown.duration(260).easing(EASE_OUT)] as const;
  if (from === 'left') return [SlideInLeft.duration(300).easing(EASE_SHEET), SlideOutLeft.duration(240).easing(EASE_OUT)] as const;
  if (from === 'right') return [SlideInRight.duration(280).easing(EASE_OUT), FadeOut.duration(120)] as const;
  return [FadeIn.duration(220), FadeOut.duration(200)] as const;
}
export function Appear({ children, style, from, pointerEvents }: Kids & { from: 'bottom' | 'left' | 'right' | 'fade'; style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none' | 'auto' }) {
  const reduced = useReducedMotion();
  const [enter, exit] = reduced ? inOut('fade') : inOut(from);
  return <Animated.View pointerEvents={pointerEvents} entering={enter.reduceMotion(SYS)} exiting={exit.reduceMotion(SYS)} style={style}>{children}</Animated.View>;
}

// Satır çıkınca (arşiv/sil) kalan satırlar yerlerine kayar.
const LIST_MOVE = LinearTransition.duration(240).easing(EASE_OUT).reduceMotion(SYS);
export const List = ((props: React.ComponentProps<typeof FlatList>) => <Animated.FlatList {...(props as React.ComponentProps<typeof Animated.FlatList>)} itemLayoutAnimation={LIST_MOVE} />) as unknown as typeof FlatList;

export function Dot({ style }: { style: StyleProp<ViewStyle> }) {
  return <Animated.View exiting={FadeOut.duration(220).reduceMotion(SYS)} style={style} />;
}

const APress = Animated.createAnimatedComponent(Pressable);
export function Press({ style, onPressIn, onPressOut, ...p }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const s = useSharedValue(1);
  const reduced = useReducedMotion();
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }), [s]);
  return (
    <APress {...p} style={[style, anim]}
      onPressIn={(e) => { if (!reduced) s.set(withTiming(0.96, { duration: 100, easing: EASE_OUT })); onPressIn?.(e); }}
      onPressOut={(e) => { s.set(withTiming(1, { duration: 140, easing: EASE_OUT })); onPressOut?.(e); }} />
  );
}

export const haptic = {
  light: () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); },
  medium: () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); },
  success: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); },
};

const SWIPE_AT = 96;   // web ile aynı eşik (px)
export function SwipeRow({ enabled, canLeft, canRight, onCommit, background, children }: Kids & {
  enabled: boolean; canLeft: boolean; canRight: boolean; onCommit: (dir: 'left' | 'right') => void; background: (dir: 'left' | 'right') => React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(0);
  const commit = useCallback((dir: 'left' | 'right') => {
    if (dir === 'right') haptic.medium(); else haptic.light();   // silme "ağır", arşiv hafif
    onCommit(dir);
    // Liste satırı hemen düşürür; işlem düşerse satır geri gelsin diye kısa süre sonra yerine döner (söküldüyse etkisiz).
    setTimeout(() => x.set(0), 1500);
  }, [onCommit]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pan = usePanGesture({
    enabled,
    activeOffsetX: [-12, 12],
    failOffsetY: [-10, 10],
    onUpdate: (e) => {
      'worklet';
      const dx = e.translationX;
      // İzin olmayan yönde lastik direnci: az gider, geri yaylanır.
      x.set((dx < 0 && !canLeft) || (dx > 0 && !canRight) ? dx * 0.15 : dx);
    },
    onDeactivate: (e) => {
      'worklet';
      const dx = e.translationX, v = e.velocityX;
      const left = dx < 0 && canLeft && (dx < -SWIPE_AT || v < -800);
      const right = dx > 0 && canRight && (dx > SWIPE_AT || v > 800);
      if (left || right) x.set(withTiming(left ? -width : width, { duration: 200, easing: EASE_OUT, reduceMotion: SYS }, (ok) => { if (ok) scheduleOnRN(commit, left ? 'left' : 'right'); }));
      else x.set(withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: v }));
    },
  });
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }), [x]);
  const leftBg = useAnimatedStyle(() => ({ opacity: x.get() < 0 ? 1 : 0 }), [x]);
  const rightBg = useAnimatedStyle(() => ({ opacity: x.get() > 0 ? 1 : 0 }), [x]);
  const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;
  return (
    <View style={{ overflow: 'hidden' }}>
      {canLeft ? <Animated.View pointerEvents="none" style={[fill, leftBg]}>{background('left')}</Animated.View> : null}
      {canRight ? <Animated.View pointerEvents="none" style={[fill, rightBg]}>{background('right')}</Animated.View> : null}
      <GestureDetector gesture={pan}><Animated.View style={row}>{children}</Animated.View></GestureDetector>
    </View>
  );
}

// İki sürüm aynı arayüzü vermeli (motion.tsx).
const _ayni: typeof Flat = { MotionRoot, Push, Appear, List, Dot, Press, haptic, SwipeRow };
void _ayni;
