// E-posta gövdesi. Kurallar (API.md §7, CLAUDE.md): html_view yalnız burada, JS KAPALI bir WebView'da gösterilir;
// sunucunun yeniden yazdığı belge kendi CSP'sini taşır, uzak görseller varsayılan kapalıdır (images=1 ile vekilden gelir).
// Bağlantılar WebView içinde açılmaz, sistem tarayıcısına gider. Koyu temada da açık "kâğıt" üstünde gösterilir.
import React, { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { t } from '../i18n';
import { useTheme } from '../theme';

const SHORT = 420, TALL = 1400;   // içerik yüksekliği ölçülemez (JS kapalı): sabit yükseklik + büyüt düğmesi, web ile aynı yaklaşım

// Yalnız ilk belge yüklenir; kullanıcının dokunduğu http(s)/mailto bağlantıları dışarıda açılır, gerisi engellenir.
export function allowLoad(url: string, openExternal: (u: string) => void): boolean {
  if (url === 'about:blank' || url.startsWith('about:srcdoc') || url.startsWith('data:')) return true;
  if (/^(https?:|mailto:)/i.test(url)) openExternal(url);
  return false;
}

export function MailBody({ html, text }: { html: string | null; text: string }) {
  const { c } = useTheme();
  const [tall, setTall] = useState(false);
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
          onShouldStartLoadWithRequest={(r) => allowLoad(r.url, (u) => { Linking.openURL(u).catch(() => {}); })}
          style={{ backgroundColor: c.paper }}
        />
      </View>
      <Pressable accessibilityRole="button" onPress={() => setTall(!tall)} hitSlop={8} style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
        <Text style={{ color: c.accent, fontSize: 14.5 }}>{t(tall ? 'thread.shrink' : 'thread.grow')}</Text>
      </Pressable>
    </View>
  );
}
