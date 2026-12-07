// RFC 2369 List-Unsubscribe + RFC 8058 one-click.
export function parseListUnsubscribe(header, postHeader) {
  if (!header) return null;
  const uris = [...String(header).matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
  const https = uris.find((u) => /^https:\/\//i.test(u)) || null;
  const http = https || uris.find((u) => /^http:\/\//i.test(u)) || null;
  const mailtoUri = uris.find((u) => /^mailto:/i.test(u)) || null;
  let mailto = null;
  if (mailtoUri) {
    try {
      const u = new URL(mailtoUri);
      mailto = { to: decodeURIComponent(u.pathname), subject: u.searchParams.get('subject') || 'unsubscribe', body: u.searchParams.get('body') || '' };
      if (!/^[^@\s]+@[^@\s]+$/.test(mailto.to)) mailto = null;
    } catch { mailto = null; }
  }
  const oneClick = !!https && /List-Unsubscribe\s*=\s*One-Click/i.test(String(postHeader || ''));
  if (!http && !mailto) return null;
  return { one_click: oneClick, url: http, mailto };
}
