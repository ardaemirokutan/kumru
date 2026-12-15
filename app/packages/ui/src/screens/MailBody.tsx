// E-posta gövdesi. Kurallar (API.md §7, CLAUDE.md): html_view yalnız burada, JS KAPALI bir WebView'da gösterilir;
// sunucunun yeniden yazdığı belge kendi CSP'sini taşır, uzak görseller varsayılan kapalıdır (images=1 ile vekilden gelir).
// Bağlantılar WebView içinde açılmaz, sistem tarayıcısına gider. Koyu temada da açık "kâğıt" üstünde gösterilir.
import React, { useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Text } from '../text';
import { WebView } from 'react-native-webview';
import { t } from '../i18n';
import { radius, space, type, useTheme } from '../theme';

const SHORT = 420, TALL = 1400;   // içerik yüksekliği ölçülemez (JS kapalı): sabit yükseklik + büyüt düğmesi, web ile aynı yaklaşım

// Yalnız İLK belge yüklenir (state.loaded). Sonrasında data:/about: gezinmesi yok; alt çerçeve istekleri yok sayılır;
// http(s)/mailto yalnız kullanıcı dokunuşuyla dışarıda açılır: iOS navigationType 'click'; Android bu bilgiyi vermez (undefined),
// orada isteğin son dokunuştan en çok 1 sn sonra gelmesi şart (state.touchAt, WebView sarmalayıcısındaki onTouchStart/End).
// Dokunuş görülmezse bağlantı açılmaz (güvenli yönde başarısız). Aygıtta doğrulanmadı.
export type NavReq = { url: string; isTopFrame?: boolean; navigationType?: string };
export type NavState = { loaded: boolean; touchAt: number };
export function allowLoad(r: NavReq, openExternal: (u: string) => void, state: NavState, now = Date.now()): boolean {
  if (r.isTopFrame === false) return false;
  if (!state.loaded && (r.url === 'about:blank' || r.url.startsWith('about:srcdoc') || r.url.startsWith('data:'))) { state.loaded = true; return true; }
  const tapped = r.navigationType === 'click' || (r.navigationType === undefined && now - state.touchAt <= 1000);
  if (state.loaded && tapped && /^(https?:|mailto:)/i.test(r.url)) openExternal(r.url);
  return false;
}

export function MailBody({ html, text }: { html: string | null; text: string }) {
  const { c } = useTheme();
  const [tall, setTall] = useState(false);
  const nav = useRef<NavState>({ loaded: false, touchAt: -1e9 });
  // "Yalnız ilk belge" belge başınadır: görseller açılınca gelen yeni HTML de bir kez yüklenebilmeli.
  const shown = useRef(html);
  if (shown.current !== html) { shown.current = html; nav.current.loaded = false; }
  const touch = () => { nav.current.touchAt = Date.now(); };
  if (!html) return <Text selectable style={{ ...type.read, color: c.text }}>{text}</Text>;
  return (
    <View>
      <View onTouchStart={touch} onTouchEnd={touch} style={{ height: tall ? TALL : SHORT, backgroundColor: c.paper, borderRadius: radius.chip, overflow: 'hidden' }}>
        <WebView
          source={{ html, baseUrl: 'about:blank' }}
          // '*': kütüphane listeye uymayan URL'yi bize sormadan Linking ile açar; her karar allowLoad'da verilsin.
          originWhitelist={['*']}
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
      <Pressable accessibilityRole="button" onPress={() => setTall(!tall)} hitSlop={space.s} style={{ alignSelf: 'flex-start', paddingVertical: space.s }}>
        <Text style={{ ...type.sub, fontWeight: '600', color: c.accent }}>{t(tall ? 'thread.shrink' : 'thread.grow')}</Text>
      </Pressable>
    </View>
  );
}
