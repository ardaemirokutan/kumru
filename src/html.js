// HTML e-mail helpers. Real isolation is the sandboxed iframe + CSP (see docs/API.md);
// this rewriting only keeps remote loads off by default and counts them.

const REMOTE = /^\s*(?:https?:)?\/\//i;
const TRACKER_URL = /(track|pixel|beacon|open\.|\/o\/|\/open|wf\/open|\/e\/o)/i;

const decodeEntities = (s) => s
  .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Attributes that load resources; quoted or unquoted values.
const ATTR_RE = /(\s)(src|srcset|background|poster|data|lowsrc|dynsrc)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const CSS_URL_RE = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
const IMG_TAG_RE = /<img\b[^>]*>/gi;

function attrValue(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'i').exec(tag);
  if (!m) return null;
  const v = m[1];
  return decodeEntities(v[0] === '"' || v[0] === "'" ? v.slice(1, -1) : v);
}

export function analyzeHtml(html) {
  if (!html) return { remote_images: 0, trackers: 0 };
  let remote = 0, trackers = 0;
  for (const tag of html.match(IMG_TAG_RE) || []) {
    const src = attrValue(tag, 'src') || '';
    if (!REMOTE.test(src)) continue;
    remote++;
    const w = Number(attrValue(tag, 'width')), h = Number(attrValue(tag, 'height'));
    const style = (attrValue(tag, 'style') || '').replace(/\s/g, '').toLowerCase();
    if ((w && w <= 2 && h && h <= 2) || /display:none|width:[01]px|height:[01]px|visibility:hidden/.test(style) || TRACKER_URL.test(src)) trackers++;
  }
  for (const m of html.matchAll(CSS_URL_RE)) if (REMOTE.test(decodeEntities(m[2]))) remote++;
  for (const m of html.matchAll(/\sbackground\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)) if (REMOTE.test(m[1].replace(/^['"]|['"]$/g, ''))) remote++;
  return { remote_images: remote, trackers };
}

/**
 * Returns a self-contained HTML document for <iframe sandbox srcdoc>.
 * opts.cid(cid) -> data: URL or null; opts.proxy(url) -> local proxy URL, or null to block.
 * opts.imgSrc: extra CSP img-src source (the proxy origin path) when proxying.
 */
export function renderHtml(html, { cid = () => null, proxy = null, imgSrc = '' } = {}) {
  const fixUrl = (raw) => {
    const url = decodeEntities(raw).trim();
    if (/^cid:/i.test(url)) return cid(url.slice(4).replace(/^<|>$/g, '')) || '';
    if (/^data:image\/(png|gif|jpe?g|webp);/i.test(url)) return url;
    if (REMOTE.test(url)) return proxy ? proxy(url.startsWith('//') ? 'https:' + url : url) : '';
    return ''; // javascript:, file:, relative paths: never load
  };
  let out = String(html)
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<(script|iframe|frame|frameset|object|embed|applet|base|link|svg|math)\b[^>]*>/gi, '')
    .replace(/<\/(iframe|frame|frameset|object|embed|applet|svg|math)\s*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '')
    .replace(/(\s)on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
    .replace(ATTR_RE, (all, sp, name, val) => {
      const raw = val[0] === '"' || val[0] === "'" ? val.slice(1, -1) : val;
      if (name.toLowerCase() === 'srcset') {
        const parts = raw.split(',').map((p) => p.trim().split(/\s+/)).map(([u, d]) => [fixUrl(u), d]).filter(([u]) => u);
        return parts.length ? `${sp}srcset="${escAttr(parts.map((p) => p.filter(Boolean).join(' ')).join(', '))}"` : sp;
      }
      const v = fixUrl(raw);
      return v ? `${sp}${name}="${escAttr(v)}"` : `${sp}data-kumru-blocked="${name}"`;
    })
    .replace(CSS_URL_RE, (all, q, u) => { const v = fixUrl(u); return v ? `url("${v.replace(/"/g, '%22')}")` : 'none'; })
    .replace(/@import[^;]*;?/gi, '')
    .replace(/(\s)href\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '$1');
  const csp = `default-src 'none'; img-src data: ${imgSrc}; style-src 'unsafe-inline'; font-src data:; form-action 'none'`.replace(/\s+;/g, ';');
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escAttr(csp)}">` +
    `<meta name="referrer" content="no-referrer"><meta name="color-scheme" content="light"><base target="_blank">`;
  return head + out;
}

// Plain text for AI input: drop hidden elements (white/zero-size text injection), then tags.
export function htmlToText(html) {
  if (!html) return '';
  let s = String(html)
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const HIDDEN = /<([a-z0-9]+)\b[^>]*style\s*=\s*("[^"]*"|'[^']*')[^>]*>[\s\S]*?<\/\1\s*>/gi;
  const isHidden = (style) => {
    const st = style.replace(/\s/g, '').toLowerCase();
    return /display:none|visibility:hidden|font-size:0|max-height:0|opacity:0|color:(#fff\b|#ffffff|white|transparent)|width:0[^.0-9]|height:0[^.0-9]/.test(st + ';');
  };
  for (let i = 0; i < 5; i++) {
    const next = s.replace(HIDDEN, (all, tag, style) => (isHidden(style) ? ' ' : all));
    if (next === s) break;
    s = next;
  }
  s = s.replace(/<[^>]*\shidden(\s|=|>)[^>]*>[\s\S]*?<\/[a-z0-9]+\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h[1-6])\s*>/gi, '\n').replace(/<[^>]+>/g, ' ');
  return decodeEntities(s).replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*/g, '\n\n').trim();
}
