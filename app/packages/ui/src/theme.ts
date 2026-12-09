// Tasarım tokenları: web/css/tokens.css "Sade" stilinin (A yönü) değerleri, açık + koyu.
// RN'de backdrop-filter yok: yarı saydam malzemeler yerine tokens.css'teki "saydamlığı azalt" opak değerleri kullanılır.
import { createContext, useContext } from 'react';
import { StyleSheet } from 'react-native';

const light = {
  base: '#ffffff', bg: '#f2f2f7', surface: '#ffffff', raised: '#ffffff',
  side: '#f2f2f7', bar: '#ffffff', barBg: '#f2f2f7', glass: '#ffffff',
  surface2: 'rgba(118, 118, 128, .12)', fill2: 'rgba(118, 118, 128, .2)',
  line: 'rgba(60, 60, 67, .16)', lineStrong: 'rgba(60, 60, 67, .3)',
  text: '#0a0a0c', text2: '#45454d', text3: '#68686e',
  accent: '#0060df', accentFill: '#0060df', accentSoft: 'rgba(0, 96, 223, .12)', onAccent: '#ffffff',
  ok: '#17753a', okFill: '#30b955', warn: '#9a5200', warnSoft: 'rgba(255, 149, 0, .16)',
  danger: '#d1001f', dangerFill: '#d1001f', dangerSoft: 'rgba(255, 59, 48, .12)',
  swSnooze: '#ff9f0a', swArchive: '#0060df', swArchiveInk: '#ffffff',
  invBg: '#26262a', invText: '#ffffff', invAccent: '#7dbbff',
  paper: '#ffffff', scrim: 'rgba(0, 0, 0, .28)', avInk: '#ffffff',
  selBg: '#0060df', selInk: '#ffffff',
};
export type Colors = typeof light;
const dark: Colors = {
  base: '#000000', bg: '#000000', surface: '#1c1c1e', raised: '#242426',
  side: '#161618', bar: '#000000', barBg: '#000000', glass: '#2c2c30',
  surface2: 'rgba(120, 120, 128, .24)', fill2: 'rgba(120, 120, 128, .36)',
  line: 'rgba(84, 84, 88, .55)', lineStrong: 'rgba(110, 110, 116, .7)',
  text: '#ffffff', text2: '#d0d0d6', text3: '#9c9ca4',
  accent: '#4aa3ff', accentFill: '#0a6af0', accentSoft: 'rgba(10, 132, 255, .22)', onAccent: '#ffffff',
  ok: '#3ddc6c', okFill: '#30d158', warn: '#ffb648', warnSoft: 'rgba(255, 159, 10, .2)',
  danger: '#ff6b63', dangerFill: '#d9202b', dangerSoft: 'rgba(255, 69, 58, .2)',
  swSnooze: '#ff9f0a', swArchive: '#0a6af0', swArchiveInk: '#ffffff',
  invBg: '#3e3e42', invText: '#ffffff', invAccent: '#7dbbff',
  paper: '#ffffff', scrim: 'rgba(0, 0, 0, .52)', avInk: '#ffffff',
  selBg: '#0a6af0', selInk: '#ffffff',
};
export const colors = { light, dark };

// İnce çizgi: cihazın en ince çizgisi (0.5 sabit değeri bazı ekranlarda yuvarlanıp kayboluyordu).
export const hair = StyleSheet.hairlineWidth;
export const size = { sideW: 264 };   // tokens.css --side-w
// Avatar renkleri (web/js/store.js HUES) ve hesap noktası renkleri (app.css .acc-dot a0..a3).
export const HUES = ['#0064e6', '#c2410c', '#15803d', '#be185d', '#0e7490', '#b45309', '#4f46e5', '#b91c1c', '#0f766e', '#6d28d9'];
export const accDot = (c: Colors, i: number) => [c.swSnooze, c.okFill, '#ff375f', c.text3][i % 4];

export type Theme = { c: Colors; dark: boolean };
export const ThemeContext = createContext<Theme>({ c: light, dark: false });
export const useTheme = () => useContext(ThemeContext);
