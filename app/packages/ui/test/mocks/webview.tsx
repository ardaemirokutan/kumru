import React from 'react';
// Sınama: WebView'a verilen ayarları görünür kılar (JS kapalı mı, hangi html); son props, gezinme kararını sınamak için.
export const last: { props: any } = { props: null };
export function WebView(props: { source: { html: string }; javaScriptEnabled?: boolean }) {
  last.props = props;
  return <div data-testid="webview" data-js={String(props.javaScriptEnabled)} data-html={props.source.html} />;
}

// react-native-webview'in gezinme kararını birebir taklit eder (src/WebViewShared.tsx createOnShouldStartLoadWithRequest):
// originWhitelist'e uymayan URL onShouldStartLoadWithRequest'e HİÇ sorulmadan Linking ile dışarıda açılır.
export const opened: string[] = [];
const origin = (u: string) => /^[A-Za-z][A-Za-z0-9+\-.]+:(\/\/)?[^/]*/.exec(u)?.[0] ?? '';
const rx = (w: string) => new RegExp(`^${w.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&').replace(/-/g, '\\x2d').replace(/\\\*/g, '.*')}`);
export function navigate(req: { url: string; isTopFrame?: boolean; navigationType?: string }): boolean {
  const list = ['about:blank', ...(last.props.originWhitelist ?? ['http://*', 'https://*'])];
  if (!list.some((w: string) => rx(w).test(origin(req.url)))) { opened.push(req.url); return false; }
  return last.props.onShouldStartLoadWithRequest ? last.props.onShouldStartLoadWithRequest(req) : true;
}
