// Ayarlar > Bildirimler > Ev sunucusu: telefonu ev sunucusuyla eşleştir (docs/API.md §18). Yalnız telefonda (phone.pair).
import React, { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { type } from '@kumru/ui/src/theme';
import { Btn, Field, Note, P, Row, Screen, Section, Seg, Toggle, errText, useConfirm, useK, useLoad } from './kit';
import { accountBody, fingerprint, pairRequest, pairWithServer, parseQr, type Pairing, type PhoneKit, type Privacy, type Qr } from './phone';

type Kit = NonNullable<PhoneKit['pair']>;
type Res = { email: string; ok: boolean; text?: string };

export function PairPane({ back, kit, name }: { back: () => void; kit: Kit; name: string }) {
  const { api, t, theme: th } = useK();
  const { ask, node } = useConfirm();
  const [cur, setCur] = useState<Pairing | null>(() => kit.load());
  const [scan, setScan] = useState(false);
  const [qr, setQr] = useState<Qr | null>(null);
  const [privacy, setPrivacy] = useState<Privacy>(cur?.privacy || 'sender_subject');
  const [pick, setPick] = useState<Record<number, string>>({});   // hesap id -> yeniden girilen şifre
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);
  const [res, setRes] = useState<Res[] | null>(null);
  const acc = useLoad(() => api.get('/api/accounts'));
  const err = (e: any) => setMsg({ ok: false, text: e?.code === 'unreachable' ? t('pair.err.unreachable') : e?.code === 'too_many_attempts' ? t('err.bad_pair_code') : errText(t, e) });
  const privOpts: [Privacy, string][] = [['sender_subject', t('pair.priv.full')], ['minimal', t('pair.priv.min')]];
  const privSeg = (onChange: (v: Privacy) => void) => (
    <Section title={t('pair.priv')} hint={t(privacy === 'minimal' ? 'pair.priv.min.h' : 'pair.priv.full.h')}>
      <View style={{ padding: 12 }}><Seg label={t('pair.priv')} value={privacy} options={privOpts} onChange={onChange} /></View>
    </Section>);

  if (scan) {
    const S = kit.Scanner;
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <S onScan={(d) => { const q = parseQr(d); setScan(false); if (q) { setQr(q); setMsg(null); } else setMsg({ ok: false, text: t('pair.badqr') }); }} />
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: 40, gap: 12 }}>
          <Text style={{ ...type.body, color: '#fff', textAlign: 'center' }}>{t('pair.scan.h')}</Text>
          <Btn label={t('cancel')} onPress={() => setScan(false)} />
        </View>
      </View>);
  }

  if (cur) {
    return (
      <View style={{ flex: 1 }}>
        <Screen title={t('pair.t')} onBack={back} backLabel={t('set.advanced')}>
          <Note title={t('pair.on')}>{t('pair.on.d', { server: cur.server })}</Note>
          {privSeg(async (v) => {
            const old = privacy; setPrivacy(v);
            try { await pairRequest(kit.crypto, cur, 'PATCH', { privacy: v }); const n = { ...cur, privacy: v }; kit.save(n); setCur(n); setMsg(null); } catch (e) { setPrivacy(old); err(e); }
          })}
          {msg ? <Text accessibilityLiveRegion="polite" style={{ ...type.body, color: msg.ok ? th.colors.ok : th.colors.danger,  }}>{msg.text}</Text> : null}
          {res ? <Section title={t('pair.res')}>{res.map((r) => <Row key={r.email} label={r.email} sub={r.ok ? t('pair.res.ok') : r.text} />)}</Section> : null}
          <Btn kind="danger" label={t('pair.remove')} busy={busy} onPress={async () => {
            if (!await ask({ title: t('pair.remove'), text: t('pair.remove.q'), ok: t('pair.remove'), danger: true })) return;
            setBusy(true);
            try { await pairRequest(kit.crypto, cur, 'DELETE'); }
            catch (e: any) {
              // Sunucuya ulaşılamazsa yerel kayıt yine silinsin mi? Kullanıcıya sorulur; sunucuda cihaz kalırsa oradan kaldırılır.
              if (!(e?.code === 'unauthorized' || await ask({ title: t('pair.remove'), text: t('pair.remove.offline'), ok: t('pair.remove.local'), danger: true }))) { setBusy(false); return err(e); }
            }
            kit.save(null); setCur(null); setRes(null); setMsg(null); setBusy(false);
          }} />
        </Screen>
        {node}
      </View>);
  }

  const accounts: any[] = acc.data?.accounts || [];
  const chosen = accounts.filter((a) => pick[a.id] !== undefined);
  const needConsent = chosen.length > 0;
  const ready = !!qr && (!needConsent || (consent && chosen.every((a) => pick[a.id])));
  const go = async () => {
    if (!qr) return;
    setBusy(true); setMsg(null);
    try {
      const token = await kit.pushToken();
      if (!token) { setBusy(false); return setMsg({ ok: false, text: t('pair.err.notif') }); }
      const r = await pairWithServer({ qr, crypto: kit.crypto, expoToken: token, name, privacy, accounts: chosen.map((a) => accountBody(a, pick[a.id])) });
      kit.save(r.pairing); setCur(r.pairing); setQr(null); setPick({}); setConsent(false);
      setRes(chosen.map((a, i) => ({ email: a.email, ok: !!r.accounts[i]?.ok, text: r.accounts[i]?.error?.message })));
    } catch (e: any) {
      // Kod tek kullanımlıktır: zarf/kod hatasında yeni QR gerekir.
      if (['bad_pair_code', 'too_many_attempts', 'bad_sealed', 'bad_server_sig'].includes(e?.code)) setQr(null);
      err(e);
    }
    setBusy(false);
  };
  return (
    <Screen title={t('pair.t')} onBack={back} backLabel={t('set.advanced')}>
      <P dim size={14}>{t('pair.intro')}</P>
      {!qr ? (
        <>
          <Note>{t('pair.how')}</Note>
          <Btn kind="primary" label={t('pair.scan')} onPress={async () => { if (await kit.camera()) setScan(true); else setMsg({ ok: false, text: t('pair.err.camera') }); }} />
        </>
      ) : (
        <>
          <Note title={t('pair.found')}>{t('pair.found.d', { server: qr.server, fp: fingerprint(qr.id) })}</Note>
          {privSeg(setPrivacy)}
          <Section title={t('pair.acc')} hint={t('pair.acc.h')}>
            {accounts.map((a) => a.auth === 'oauth'
              ? <Row key={a.id} label={a.email} sub={t('pair.acc.oauth')} disabled />
              : <Toggle key={a.id} label={a.email} value={pick[a.id] !== undefined} onChange={(v) => setPick((p) => { const n = { ...p }; if (v) n[a.id] = ''; else delete n[a.id]; return n; })} />)}
          </Section>
          {chosen.map((a) => <Field key={a.id} label={t('pair.pw', { email: a.email })} hint={t('pair.pw.h')} value={pick[a.id]} onChange={(v) => setPick((p) => ({ ...p, [a.id]: v }))} secure />)}
          {needConsent ? <Section hint={t('pair.consent.h')}><Toggle label={t('pair.consent')} value={consent} onChange={setConsent} /></Section> : null}
          <Btn kind="primary" label={t('pair.go')} busy={busy} disabled={!ready} onPress={go} />
          <Btn label={t('pair.rescan')} onPress={() => { setQr(null); setMsg(null); }} />
        </>
      )}
      {msg ? <Text accessibilityLiveRegion="polite" style={{ ...type.body, color: msg.ok ? th.colors.ok : th.colors.danger,  }}>{msg.text}</Text> : null}
    </Screen>
  );
}
