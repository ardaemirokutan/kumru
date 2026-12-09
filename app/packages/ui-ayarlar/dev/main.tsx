// YALNIZ GELİŞTİRME: ?screen=wizard|settings|ai &page=... &mode=light|dark &style=sade|canli|keskin &lang=tr|en &fake=conn &phone=1 (sahte telefon yetenekleri)
import React from 'react';
import { createRoot } from 'react-dom/client';
import { View } from 'react-native';
import { AiToolsScreen, SettingsScreen, WizardScreen, makeTheme } from '../src';
import { setLang, t as webT } from '@kumru/ui/src/i18n';

const q = new URLSearchParams(location.search);
const lang = (q.get('lang') || 'tr') as 'tr' | 'en';
setLang(lang);

async function call(method: string, path: string, body?: any) {
  // fake=conn: hesap eklemede sunucu "bağlantı kurulamadı" dönmüş gibi davranır (hata gösterimini görmek için)
  if (q.get('fake') === 'conn' && method === 'POST' && path === '/api/accounts') {
    throw Object.assign(new Error('x'), { status: 422, code: 'connection_failed', body: { imap: { ok: false, code: 'auth_failed', message: 'Sunucu kullanıcı adını ya da şifreyi kabul etmedi.', detail: '[AUTHENTICATIONFAILED] Invalid credentials' }, smtp: { ok: true } } });
  }
  // phone=1: motorda olmayan / demo'da boş dönen uçlar için örnek veri (yalnız ekran görüntüsü)
  if (q.get('phone') === '1') {
    if (path.startsWith('/api/ai/models')) return { provider: 'openrouter', manual: false, recommended: [], models: [
      { id: 'acme/hizli-1', name: 'Acme Hızlı 1', context: 128000, price_in: 0.1, price_out: 0.4 }, { id: 'ornek/genel-2', name: 'Örnek Genel 2', context: 1000000, price_in: 1.25, price_out: 10 },
      { id: 'ornek/mini', name: 'Örnek Mini', context: 32000, price_in: 0.05, price_out: 0.2 }] };
    if (path === '/api/ai/budget') return { limit_usd: 2, month: '2026-12', spent_usd: 0.42, estimated: true, exceeded: false };
    if (path === '/api/ai/status') return { configured: true, provider: 'openrouter', model: 'acme/hizli-1', local: false, mask: true, features: {} };
    if (path === '/api/settings' && method === 'GET') { const r = await (await fetch(path)).json(); return { ...r, ai_provider: 'openrouter', ai_model: 'acme/hizli-1', ai_has_key: true }; }
  }
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok) { const e = d?.error || {}; throw Object.assign(new Error(e.message || e.code), { status: r.status, code: e.code || 'internal', body: e }); }
  return d;
}
const api = { get: (p: string) => call('GET', p), post: (p: string, b: any = {}) => call('POST', p, b), patch: (p: string, b: any) => call('PATCH', p, b), del: (p: string) => call('DELETE', p) };

// Sahte telefon: QR okutunca örnek kod, izinler verilmiş, Google/OpenRouter iptal edilmiş gibi.
const fakeQr = JSON.stringify({ kumru_pair: 1, server: 'http://192.168.1.20:8094', code: 'K7MZ2QXA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' });
const phone = q.get('phone') === '1' ? {
  name: 'iPhone', googleSignIn: async () => null, openRouterSignIn: async () => null,
  pair: { Scanner: ({ onScan }: any) => { React.useEffect(() => { const x = setTimeout(() => onScan(fakeQr), q.get('scan') === 'stay' ? 1e9 : 50); return () => clearTimeout(x); }, []); return <View style={{ flex: 1, backgroundColor: '#222' }} />; },
    camera: async () => true, pushToken: async () => 'ExponentPushToken[dev]', load: () => (q.get('paired') === '1' ? { server: 'http://192.168.1.20:8094', device_id: 'd', device_secret: 's', privacy: 'sender_subject' as const } : null), save: () => {},
    crypto: null as any },
} : undefined;

function App() {
  const [look, setLook] = React.useState({ style: (q.get('style') || 'sade') as any, accent: 'auto' as any, density: 'rahat' as any });
  const theme = makeTheme((q.get('mode') || 'light') as any, look.style, look.accent);
  const t = (k: string, v?: any) => webT(k, v);
  const screen = q.get('screen') || 'settings';
  const common = { api, theme, t, lang, onClose: () => {} };
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg, maxWidth: 480 }}>
      {screen === 'wizard' ? <WizardScreen {...common} first={q.get('first') === '1'} phone={phone} />
        : screen === 'ai' ? <AiToolsScreen {...common} initialTab={(q.get('tab') as any) || 'today'} />
          : <SettingsScreen {...common} look={look} onLookChange={setLook} initialPage={q.get('page') || 'root'} phone={phone} />}
    </View>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
