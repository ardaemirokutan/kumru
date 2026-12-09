import React from 'react';
// Sınama: WebView'a verilen ayarları görünür kılar (JS kapalı mı, hangi html).
export function WebView(props: { source: { html: string }; javaScriptEnabled?: boolean }) {
  return <div data-testid="webview" data-js={String(props.javaScriptEnabled)} data-html={props.source.html} />;
}
