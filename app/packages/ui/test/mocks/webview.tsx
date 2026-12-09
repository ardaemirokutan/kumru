import React from 'react';
// Sınama: WebView'a verilen ayarları görünür kılar (JS kapalı mı, hangi html); son props, gezinme kararını sınamak için.
export const last: { props: any } = { props: null };
export function WebView(props: { source: { html: string }; javaScriptEnabled?: boolean }) {
  last.props = props;
  return <div data-testid="webview" data-js={String(props.javaScriptEnabled)} data-html={props.source.html} />;
}
