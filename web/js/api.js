// API istemcisi: docs/API.md tek sözleşme.
export class ApiError extends Error {
  constructor(status, code, message, body) { super(message || code); this.status = status; this.code = code; this.body = body || {}; }
}
export async function api(method, path, body, { raw, type } = {}) {
  const opt = { method, credentials: 'same-origin', headers: {} };
  if (raw) { opt.body = body; opt.headers['Content-Type'] = type || 'application/octet-stream'; }
  else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  let res;
  try { res = await fetch(path, opt); } catch { throw new ApiError(0, 'offline', ''); }
  let data = null;
  try { data = await res.json(); } catch { /* gövde yok */ }
  if (!res.ok) {
    const e = data?.error || {};
    if (res.status === 401 && e.code === 'unauthorized') window.dispatchEvent(new Event('kumru:unauth'));
    throw new ApiError(res.status, e.code || 'internal', e.message, e);
  }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const put = (p, b) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);
export const qs = (o) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v != null && v !== '') u.set(k, v); return u.toString(); };
