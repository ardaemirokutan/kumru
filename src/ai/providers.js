// AI sağlayıcıları. Hepsi tek arayüz sunar: complete({task, system, user, schema, input}) -> metin, test() -> {ok, error?}.
// Hiçbirinde araç (tool) yoktur; istek yalnız sistem + tek kullanıcı iletisinden oluşur.
import { HttpError } from '../http-error.js';
import { mockComplete } from './mock.js';

export const OPENROUTER = 'https://openrouter.ai/api/v1';
export const DEFAULT_MODEL = { anthropic: 'claude-haiku-5-5' };
const TIMEOUT_MS = 90000;

const aiError = (status, body) => {
  const msg = String(body?.error?.message || body?.error || '').slice(0, 300) || `HTTP ${status}`;
  const code = status === 401 || status === 403 ? 'ai_auth' : status === 404 ? 'ai_model_not_found' : status === 429 ? 'ai_rate_limited' : 'ai_provider_error';
  return new HttpError(502, code, msg);
};

async function call(fetchFn, url, init) {
  let res;
  try { res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch (e) {
    throw new HttpError(502, 'ai_unreachable', `AI sunucusuna ulaşılamadı (${e.cause?.code || e.name})`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw aiError(res.status, body);
  if (!body) throw new HttpError(502, 'ai_provider_error', 'AI sunucusu JSON döndürmedi');
  return body;
}
const post = (fetchFn, url, headers, body) => call(fetchFn, url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
function trimUrl(u) {
  let ok = false;
  try { ok = /^https?:$/.test(new URL(u).protocol); } catch { /* aşağıda */ }
  if (!ok) throw new HttpError(400, 'ai_config', 'AI sunucu adresi http(s) URL olmalı');
  return String(u).replace(/\/+$/, '');
}

function anthropic({ model, api_key }, fetchFn) {
  const headers = { 'x-api-key': api_key || '', 'anthropic-version': '2026-10-21' };
  const m = model || DEFAULT_MODEL.anthropic;
  return {
    local: false,
    // Messages API. Örnekleme parametresi (temperature vb.) gönderilmez: bu API sürümünde 400 döner.
    async complete({ system, user, schema }) {
      const body = { model: m, max_tokens: 8000, system, messages: [{ role: 'user', content: user }] };
      if (schema) body.output_config = { format: { type: 'json_schema', schema } };
      const r = await post(fetchFn, 'https://api.anthropic.com/v1/messages', headers, body);
      if (r.stop_reason === 'refusal') throw new HttpError(502, 'ai_refused', 'Model bu isteği yanıtlamayı reddetti');
      if (r.stop_reason === 'max_tokens') throw new HttpError(502, 'ai_truncated', 'Model yanıtı tamamlanmadan kesildi');
      return (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    },
    // Ücretsiz doğrulama: model bilgisini okumak hem anahtarı hem model adını sınar.
    async test() { await call(fetchFn, `https://api.anthropic.com/v1/models/${encodeURIComponent(m)}`, { headers }); return { ok: true }; },
  };
}

function openai({ model, api_key, base_url }, fetchFn) {
  if (!base_url || !model) throw new HttpError(400, 'ai_config', 'OpenAI uyumlu uç için base_url ve model gerekli');
  const base = trimUrl(base_url), headers = api_key ? { authorization: `Bearer ${api_key}` } : {};
  return {
    local: false,
    async complete({ system, user }) {
      const r = await post(fetchFn, `${base}/chat/completions`, headers, { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
      const text = r.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new HttpError(502, 'ai_provider_error', 'Yanıtta metin yok');
      return text;
    },
    async test() { await call(fetchFn, `${base}/models`, { headers }); return { ok: true }; },
  };
}

// OpenAI uyumlu uç, sabit adres. /models anahtarsız açık olduğundan sınama anahtarı gerçekten doğrulayan /key ucunu okur.
function openrouter({ model, api_key }, fetchFn) {
  if (!api_key) throw new HttpError(400, 'ai_config', 'OpenRouter için API anahtarı gerekli');
  return { ...openai({ model, api_key, base_url: OPENROUTER }, fetchFn),
    async test() { await call(fetchFn, `${OPENROUTER}/key`, { headers: { authorization: `Bearer ${api_key}` } }); return { ok: true }; } };
}

function ollama({ model, base_url }, fetchFn) {
  if (!model) throw new HttpError(400, 'ai_config', 'Ollama için model adı gerekli');
  const base = trimUrl(base_url || 'http://127.0.0.1:11434');
  return {
    local: true,
    async complete({ system, user, schema }) {
      const r = await post(fetchFn, `${base}/api/chat`, {}, { model, stream: false, ...(schema ? { format: schema } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
      const text = r.message?.content;
      if (typeof text !== 'string') throw new HttpError(502, 'ai_provider_error', 'Yanıtta metin yok');
      return text;
    },
    async test() {
      const r = await call(fetchFn, `${base}/api/tags`, {});
      const names = (r.models || []).map((x) => x.name);
      if (!names.some((n) => n === model || n === `${model}:latest`)) throw new HttpError(502, 'ai_model_not_found', `Ollama'da "${model}" modeli yok. Önce: ollama pull ${model}`);
      return { ok: true };
    },
  };
}

const mock = () => ({ local: false, complete: async (req) => mockComplete(req), test: async () => ({ ok: true }) });

export function makeProvider(cfg, fetchFn = globalThis.fetch) {
  const make = { anthropic, openai, openrouter, ollama, mock }[cfg.provider];
  if (!make) throw new HttpError(409, 'ai_not_configured', 'AI sağlayıcısı ayarlanmamış');
  if (cfg.provider === 'anthropic' && !cfg.api_key) throw new HttpError(400, 'ai_config', 'Anthropic için API anahtarı gerekli');
  return make(cfg, fetchFn);
}

/** Model listesi: openrouter anahtarsız; diğerleri yalnız anahtarla. [{id, name, context?, price_in?, price_out?}] (fiyat: USD / 1M token). */
export async function listModels({ provider, api_key, base_url }, fetchFn = globalThis.fetch) {
  const bearer = { authorization: `Bearer ${api_key}` };
  if (provider === 'openrouter') {
    const perM = (v) => { const n = Number(v) * 1e6; return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e4) / 1e4 : null; }; // "-1" = dinamik fiyat
    return ((await call(fetchFn, `${OPENROUTER}/models`, {})).data || []).filter((m) => typeof m.id === 'string')
      .map((m) => ({ id: m.id, name: String(m.name || m.id), context: m.context_length ?? null, price_in: perM(m.pricing?.prompt), price_out: perM(m.pricing?.completion) }));
  }
  if (!api_key) return null;
  const r = provider === 'anthropic' ? await call(fetchFn, 'https://api.anthropic.com/v1/models?limit=1000', { headers: { 'x-api-key': api_key, 'anthropic-version': '2026-10-21' } })
    : provider === 'openai' && base_url ? await call(fetchFn, `${trimUrl(base_url)}/models`, { headers: bearer }) : null;
  return r && (r.data || []).filter((m) => typeof m.id === 'string').map((m) => ({ id: m.id, name: String(m.display_name || m.id) }));
}
