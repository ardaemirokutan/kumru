// E-posta gövdesi. Kurallar (API.md §7, CLAUDE.md): html_view yalnız burada, JS KAPALI bir WebView'da gösterilir;
// sunucunun yeniden yazdığı belge kendi CSP'sini taşır, uzak görseller varsayılan kapalıdır (images=1 ile vekilden gelir).
// Bağlantılar WebView içinde açılmaz, sistem tarayıcısına gider. Koyu temada da açık "kâğıt" üstünde gösterilir.
import React, { useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { t } from '../i18n';
import { useTheme } from '../theme';

const SHORT = 420, TALL = 1400;   // içerik yüksekliği ölçülemez (JS kapalı): sabit yükseklik + büyüt düğmesi, web ile aynı yaklaşım

// Yalnız İLK belge yüklenir (state.loaded). Sonrasında data:/about: gezinmesi yok; alt çerçeve istekleri yok sayılır;
// http(s)/mailto yalnız kullanıcı tıklamasında dışarıda açılır (iOS navigationType 'click'). Android bu bilgiyi vermez (undefined):
// orada yüklemeden sonraki üst çerçeve gezinmesi tıklama sayılır; meta refresh'i sunucu temizleyicisi siler (src/html.js).
export type NavReq = { url: string; isTopFrame?: boolean; navigationType?: string };
export function allowLoad(r: NavReq, openExternal: (u: string) => void, state: { loaded: boolean }): boolean {
  if (r.isTopFrame === false) return false;
  if (!state.loaded && (r.url === 'about:blank' || r.url.startsWith('about:srcdoc') || r.url.startsWith('data:'))) { state.loaded = true; return true; }
  if (state.loaded && /^(https?:|mailto:)/i.test(r.url) && (r.navigationType === 'click' || r.navigationType === undefined)) openExternal(r.url);
  return false;
}

export function MailBody({ html, text }: { html: string | null; text: string }) {
  const { c } = useTheme();
  const [tall, setTall] = useState(false);
  const nav = useRef({ loaded: false });
  if (!html) return <Text selectable style={{ fontSize: 15.5, lineHeight: 24, color: c.text }}>{text}</Text>;
  return (
    <View>
      <View style={{ height: tall ? TALL : SHORT, backgroundColor: c.paper, borderRadius: 8, overflow: 'hidden' }}>
        <WebView
          source={{ html, baseUrl: 'about:blank' }}
          originWhitelist={['about:*', 'data:*']}
          javaScriptEnabled={false}
          domStorageEnabled={false}
          incognito
          allowFileAccess={false}
          allowsLinkPreview={false}
          setSupportMultipleWindows={false}
          nestedScrollEnabled
          onShouldStartLoadWithRequest={(r) => allowLoad(r, (u) => { Linking.openURL(u).catch(() => {}); }, nav.current)}
          style={{ backgroundColor: c.paper }}
        />
      </View>
      <Pressable accessibilityRole="button" onPress={() => setTall(!tall)} hitSlop={8} style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
        <Text style={{ color: c.accent, fontSize: 14.5 }}>{t(tall ? 'thread.shrink' : 'thread.grow')}</Text>
      </Pressable>
    </View>
  );
}
