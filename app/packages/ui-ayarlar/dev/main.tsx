// YALNIZ GELİŞTİRME: ?screen=wizard|settings|ai &page=... &mode=light|dark &style=sade|canli|keskin &lang=tr|en &fake=conn
import React from 'react';
import { createRoot } from 'react-dom/client';
import { View } from 'react-native';
import { AiToolsScreen, SettingsScreen, WizardScreen, makeTheme } from '../src';
import { D, setLang, t as webT } from '../../../../web/js/i18n.js';

const q = new URLSearchParams(location.search);
const lang = (q.get('lang') || 'tr') as 'tr' | 'en';
setLang(lang);
void D;

async function call(method: string, path: string, body?: any) {
  // fake=conn: hesap eklemede sunucu "bağlantı kurulamadı" dönmüş gibi davranır (hata gösterimini görmek için)
  if (q.get('fake') === 'conn' && method === 'POST' && path === '/api/accounts') {
    throw Object.assign(new Error('x'), { status: 422, code: 'connection_failed', body: { imap: { ok: false, code: 'auth_failed', message: 'Sunucu kullanıcı adını ya da şifreyi kabul etmedi.', detail: '[AUTHENTICATIONFAILED] Invalid credentials' }, smtp: { ok: true } } });
  }
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok) { const e = d?.error || {}; throw Object.assign(new Error(e.message || e.code), { status: r.status, code: e.code || 'internal', body: e }); }
  return d;
}
const api = { get: (p: string) => call('GET', p), post: (p: string, b: any = {}) => call('POST', p, b), patch: (p: string, b: any) => call('PATCH', p, b), del: (p: string) => call('DELETE', p) };

function App() {
  const [style, setStyle] = React.useState((q.get('style') || 'sade') as any);
  const theme = makeTheme((q.get('mode') || 'light') as any, style);
  const t = (k: string, v?: any) => webT(k, v);
  const screen = q.get('screen') || 'settings';
  const common = { api, theme, t, lang, onClose: () => {} };
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg, maxWidth: 480 }}>
      {screen === 'wizard' ? <WizardScreen {...common} first={q.get('first') === '1'} />
        : screen === 'ai' ? <AiToolsScreen {...common} initialTab={(q.get('tab') as any) || 'today'} />
          : <SettingsScreen {...common} style={style} onStyleChange={setStyle} initialPage={q.get('page') || 'root'} />}
    </View>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
