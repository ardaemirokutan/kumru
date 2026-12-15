// Text / TextInput: react-native'inkiyle aynı, yalnız fontWeight'i Plus Jakarta Sans'ın o ağırlıktaki ailesine çevirir
// (theme.ts fonts). Ekranlar 'react-native' yerine buradan alır; özel aile verilmişse (ör. monospace) dokunulmaz.
import React, { forwardRef } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps, type TextStyle } from 'react-native';
import { fonts } from './theme';

export function withFont(style: TextProps['style']): TextProps['style'] {
  const f = (StyleSheet.flatten(style) || {}) as TextStyle;
  if (f.fontFamily) return style;
  const { fontWeight, ...rest } = f;
  return { ...rest, fontFamily: fonts[String(fontWeight ?? '400')] ?? fonts['400'] };
}

export const Text = forwardRef<React.ComponentRef<typeof RNText>, TextProps>(function Text({ style, ...p }, ref) {
  return <RNText ref={ref} {...p} style={withFont(style)} />;
});
export const TextInput = forwardRef<React.ComponentRef<typeof RNTextInput>, TextInputProps>(function TextInput({ style, ...p }, ref) {
  return <RNTextInput ref={ref} {...p} style={withFont(style) as TextInputProps['style']} />;
});
