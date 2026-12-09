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
// Tehlikeli etiketler: önce tırnağa duyarlı (içinde '>' olan öznitelik), sonra ilk '>'a kadar (dengesiz tırnak);
// silme yeni bir etiket birleştirebileceği için ("<me<meta>ta") çıktı değişmeyene dek tekrarlanır.
const DANGER = 'script|iframe|frame|frameset|object|embed|applet|base|link|svg|math|meta';
const TAG_QUOTED = new RegExp(`<(${DANGER})\\b(?:"[^"]*"|'[^']*'|[^'">])*>`, 'gi');
const TAG_LOOSE = new RegExp(`<(${DANGER})\\b[^>]*>`, 'gi');
function stripTags(s) {
  for (let prev = null; prev !== s;) {
    prev = s;
    s = s.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(TAG_QUOTED, '').replace(TAG_LOOSE, '');
  }
  return s;
}

export function renderHtml(html, { cid = () => null, proxy = null, imgSrc = '' } = {}) {
  const fixUrl = (raw) => {
    const url = decodeEntities(raw).trim();
    if (/^cid:/i.test(url)) return cid(url.slice(4).replace(/^<|>$/g, '')) || '';
    if (/^data:image\/(png|gif|jpe?g|webp);/i.test(url)) return url;
    if (REMOTE.test(url)) return proxy ? proxy(url.startsWith('//') ? 'https:' + url : url) : '';
    return ''; // javascript:, file:, relative paths: never load
  };
  let out = stripTags(String(html))
    .replace(/<\/(iframe|frame|frameset|object|embed|applet|svg|math)\s*>/gi, '')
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

// Düz metin (arama, özet ve AI girdisi için). Gizlenmiş öğelerin (display:none, sıfır punto, beyaz yazı,
// hidden) içeriği atılır; e-postaya gizlice yazılmış "model talimatları" böylece modele gitmez.
// shortcut: stil sayfasındaki sınıflarla ya da arka planla aynı renkle gizleme yakalanmaz; gerçek HTML ayrıştırıcıya geçilirse eklenir.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const BLOCK = /^(p|div|tr|li|h[1-6]|table|blockquote|section|article|ul|ol)$/;
const HIDDEN_STYLE = /display:none|visibility:hidden|font-size:0(?![.\d]*[1-9])|max-height:0(?![.\d])|opacity:0(?![.\d]*[1-9])|(?:^|;)color:(#fff\b|#ffffff|white|transparent|rgba?\(255,255,255)|(?:^|;)(?:width|height):0(?![.\d])|(?:left|top|text-indent):-\d{3,}/;
function hiddenAttrs(attrs) {
  if (/(?:^|\s)hidden(?=\s|=|$)/i.test(attrs.replace(/"[^"]*"|'[^']*'/g, '""'))) return true;
  const st = /\sstyle\s*=\s*("[^"]*"|'[^']*')/i.exec(attrs);
  return !!st && HIDDEN_STYLE.test(decodeEntities(st[1].slice(1, -1)).replace(/\s/g, '').toLowerCase());
}

export function htmlToText(html) {
  if (!html) return '';
  const s = String(html).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|head|title|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const stack = []; // açık öğeler: [ad, gizli mi]
  let out = '', last = 0, hide = 0;
  for (const m of s.matchAll(/<(\/?)([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (!hide) out += s.slice(last, m.index);
    last = m.index + m[0].length;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const i = stack.findLastIndex((e) => e[0] === tag);
      if (i >= 0) for (const e of stack.splice(i)) if (e[1]) hide--;
      if (!hide && BLOCK.test(tag)) out += '\n';
    } else {
      if (tag === 'br' && !hide) out += '\n';
      if (VOID.has(tag) || /\/\s*$/.test(m[3])) continue;
      const hidden = hiddenAttrs(' ' + m[3]);
      stack.push([tag, hidden]);
      if (hidden) hide++;
    }
  }
  if (!hide) out += s.slice(last);
  return decodeEntities(out.replace(/<[^>]*>/g, ' ')).replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n\n').trim();
}
