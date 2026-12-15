// OAuth giriş akışı (docs/API.md "OAuth (v0.3)"): Microsoft cihaz kodu + Google yönlendirmeli giriş.
// Sunucudan gelen her metin düz Text olarak basılır; anahtar/sır arayüze hiç gelmez.
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { type } from '@kumru/ui/src/theme';
import { Btn, Loading, Note, Steps, errText, openUrl, useK } from './kit';

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const https = (u?: string) => (/^https:\/\//.test(String(u || '')) ? u : undefined);
export const tOr = (t: (k: string) => string, k: string, fb: string) => { const s = t(k); return s !== k ? s : fb; };

type Phase = { s: 'starting' } | { s: 'pending'; f: any } | { s: 'failed'; title: string; text: string; code?: string };

export function OAuthFlow({ kind, payload, help = [], helpUrl, onDone, onBack }: {
  kind: 'microsoft' | 'google'; payload: any; help?: string[]; helpUrl?: string | null; onDone: (f: any) => void; onBack: () => void;
}) {
  const { api, t, theme: th } = useK();
  const [ph, setPh] = useState<Phase>({ s: 'starting' });
  const [left, setLeft] = useState(0);
  const [run, setRun] = useState(0);
  const live = useRef({ id: '' as string, dead: false });

  useEffect(() => {
    const L = { id: '', dead: false }; live.current = L;
    let poll: any, tick: any, deadline = 0;
    const fail = (title: string, text: string, code?: string) => { clearTimeout(poll); clearInterval(tick); setPh({ s: 'failed', title, text, code }); };
    const failFlow = (f: any) => { const code = f.error?.code || 'oauth_failed'; fail(t('oauth.failed'), tOr(t, `oauth.err.${code}`, f.error?.message || t('oauth.err.oauth_failed')), code); };
    const check = async () => {
      let f: any;
      try { f = await api.get(`/api/oauth/flows/${L.id}`); }
      catch (e: any) { if (L.dead) return; if (e?.status === 404) return fail(t('oauth.expired.t'), t('oauth.expired.d')); poll = setTimeout(check, 2500); return; }
      if (L.dead) return;
      if (f.state === 'pending') { if (f.expires_in != null) deadline = Date.now() + f.expires_in * 1000; poll = setTimeout(check, 2500); return; }
      clearInterval(tick);
      if (f.state === 'done') { L.dead = true; onDone(f); return; }
      if (f.state === 'expired') return fail(t('oauth.expired.t'), t('oauth.expired.d'));
      if (f.state === 'declined') return fail(t('oauth.declined.t'), t('oauth.declined.d'));
      if (f.state === 'cancelled') { L.dead = true; onBack(); return; }
      failFlow(f);
    };
    (async () => {
      let f: any;
      try { f = await api.post(`/api/oauth/${kind}/start`, payload); }
      catch (e: any) { if (!L.dead) fail(t('oauth.failed'), tOr(t, `oauth.err.${e?.code}`, errText(t, e)), e?.code); return; }
      L.id = f.flow_id;
      if (L.dead) { api.del(`/api/oauth/flows/${L.id}`).catch(() => {}); return; }   // başlarken ekran kapandı
      deadline = Date.now() + (f.expires_in || 600) * 1000;
      setPh({ s: 'pending', f });
      const paint = () => setLeft(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
      paint(); tick = setInterval(paint, 1000); poll = setTimeout(check, 2500);
      // Google: tarayıcıyı kendiliğinden aç; düğme her zaman durur.
      if (kind === 'google') openUrl(https(f.auth_url));
    })();
    return () => { clearTimeout(poll); clearInterval(tick); const was = !L.dead; L.dead = true; if (was && L.id) api.del(`/api/oauth/flows/${L.id}`).catch(() => {}); };
  }, [run]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (ph.s === 'starting') return <View style={{ gap: 12 }}><Loading /><Text style={{ color: th.colors.text3, textAlign: 'center' }}>{t('oauth.starting')}</Text></View>;
  if (ph.s === 'failed') {
    return (
      <View style={{ gap: 12 }}>
        <Note kind="bad" title={ph.title}>{ph.text}</Note>
        {ph.code === 'account_mismatch' && help.length ? <View style={{ gap: 8 }}><Steps items={help} />{https(helpUrl || undefined) ? <Btn small label={t('wiz.help.link')} onPress={() => openUrl(helpUrl)} /> : null}</View> : null}
        <View style={{ flexDirection: 'row', gap: 8 }}><Btn label={t('back')} onPress={onBack} /><Btn kind="primary" label={t('oauth.restart')} onPress={() => { setPh({ s: 'starting' }); setRun((x) => x + 1); }} /></View>
      </View>
    );
  }
  const f = ph.f;
  const wait = (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Text style={{ ...type.body, color: th.colors.text2, flex: 1,  }}>{t('oauth.waiting')}</Text>
      <Text style={{ ...type.body, color: th.colors.text3,  }}>{t('oauth.left', { time: mmss(left) })}</Text>
    </View>
  );
  return kind === 'microsoft' ? (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={{ ...type.title2, color: th.colors.text, fontWeight: '700' }}>{t('oauth.ms.t')}</Text>
      <Steps items={[t('oauth.ms.s1'), t('oauth.ms.s2'), t('oauth.ms.s3', { email: f.email || payload.email || '' })]} />
      <View style={{ backgroundColor: th.colors.surface, borderRadius: th.radius.row, padding: 16, alignItems: 'center', gap: 4 }}>
        <Text style={{ ...type.foot, color: th.colors.text3,  }}>{t('oauth.code')}</Text>
        <Text selectable accessibilityLabel={t('oauth.code')} style={{ ...type.large, color: th.colors.text, fontWeight: '700', letterSpacing: 3 }}>{f.user_code || ''}</Text>
      </View>
      {https(f.verification_uri) ? <Btn kind="primary" label={t('oauth.ms.open')} onPress={() => openUrl(f.verification_uri)} /> : null}
      {https(f.verification_uri) ? <Text selectable style={{ ...type.foot, color: th.colors.text3,  }}>{f.verification_uri}</Text> : null}
      {wait}
      <Btn label={t('cancel')} onPress={onBack} />
    </View>
  ) : (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={{ ...type.title2, color: th.colors.text, fontWeight: '700' }}>{t('oauth.g.t')}</Text>
      <Text style={{ ...type.body, color: th.colors.text,  }}>{t('oauth.g.d')}</Text>
      {https(f.auth_url) ? <Btn kind="primary" label={t('oauth.g.open')} onPress={() => openUrl(f.auth_url)} /> : null}
      {wait}
      <Btn label={t('cancel')} onPress={onBack} />
    </View>
  );
}
