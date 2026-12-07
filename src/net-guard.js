// Outbound HTTP for the image proxy and one-click unsubscribe. Blocks private/loopback/link-local
// targets (SSRF), re-checks every redirect hop and pins the socket to the vetted address.
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

function v4ToInt(ip) { return ip.split('.').reduce((a, b) => a * 256 + Number(b), 0); }
const V4_BLOCK = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([b, n]) => [v4ToInt(b), n]);

export function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const x = v4ToInt(ip);
    return !V4_BLOCK.some(([base, bits]) => Math.floor(x / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    const mapped = /^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s) || /^::(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPublicAddress(mapped[1]);
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(s)) return false; // hex-form mapped v4: refuse
    if (s === '::' || s === '::1') return false;
    if (/^(fc|fd)/.test(s)) return false; // unique local
    if (/^fe[89ab]/.test(s)) return false; // link-local
    if (/^ff/.test(s)) return false; // multicast
    if (/^(64:ff9b|2001:db8|2001:0?:|2002:)/.test(s)) return false; // NAT64, docs, Teredo, 6to4
    return true;
  }
  return false;
}

export class BlockedError extends Error { constructor(msg) { super(msg); this.code = 'blocked_address'; } }

async function resolvePublic(hostname, isAllowed) {
  const host = hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true, verbatim: true });
  if (!addrs.length || addrs.some((a) => !isAllowed(a.address))) throw new BlockedError(`${hostname} özel/yerel bir adrese çıkıyor`);
  return addrs[0];
}

/**
 * safeRequest(url, {method, body, headers, maxBytes, timeoutMs, maxRedirects, isAllowed})
 * -> {status, headers, body:Buffer}. Throws BlockedError for private targets.
 */
export async function safeRequest(url, opts = {}) {
  const { method = 'GET', body = null, headers = {}, maxBytes = 5 * 1024 * 1024, timeoutMs = 10000, maxRedirects = 3, isAllowed = isPublicAddress } = opts;
  let current = new URL(url);
  for (let hop = 0; ; hop++) {
    if (!/^https?:$/.test(current.protocol)) throw new BlockedError('yalnız http/https');
    if (current.username || current.password) throw new BlockedError('URL içinde kimlik bilgisi var');
    const addr = await resolvePublic(current.hostname, isAllowed);
    const res = await new Promise((resolve, reject) => {
      const lib = current.protocol === 'https:' ? https : http;
      const req = lib.request(current, {
        method, headers: { 'user-agent': 'Mozilla/5.0', accept: '*/*', ...headers },
        lookup: (h, o, cb) => (o && o.all ? cb(null, [addr]) : cb(null, addr.address, addr.family)),
        timeout: timeoutMs,
      }, (r) => {
        const chunks = []; let n = 0;
        r.on('data', (c) => { n += c.length; if (n > maxBytes) { reject(new Error('yanıt çok büyük')); req.destroy(); return; } chunks.push(c); });
        r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
        r.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('zaman aşımı')));
      req.on('error', reject);
      req.end(body);
    });
    if (res.status >= 300 && res.status < 400 && res.headers.location && !opts.noRedirect) {
      if (hop >= maxRedirects) throw new BlockedError('çok fazla yönlendirme');
      current = new URL(res.headers.location, current);
      continue;
    }
    return res;
  }
}
