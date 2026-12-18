// YALNIZ GELİŞTİRME: react-native-webview tarayıcıda yok. Web arayüzünün kuralıyla aynı: sandbox (allow-scripts YOK) + srcdoc.
import React from 'react';

export function WebView({ source, style }: { source: { html: string }; style?: unknown }) {
  return React.createElement('iframe', {
    sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerPolicy: 'no-referrer', srcDoc: source.html, title: 'mail',
    style: { border: 0, width: '100%', height: '100%', background: '#fff', colorScheme: 'light', ...(style as object) },
  });
}
export default WebView;
