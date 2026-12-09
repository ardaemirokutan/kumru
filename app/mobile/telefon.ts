// Telefon yetenekleri (@kumru/ui PhoneKit): Google ile giriş, OpenRouter ile bağlan, ev sunucusuyla eşleştirme.
// Yerel modüller (expo-crypto, expo-web-browser, expo-camera) yalnız yeni derlemede var: yoksa ilgili yetenek verilmez
// ve arayüz o düğmeleri göstermez (eski kurulu sürüme OTA ile gelen JS çökmesin; bkz. README "Hızlı güncelleme").
import { createElement, useRef } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { openRouterCallback, type PairCrypto, type Pairing, type PhoneKit } from '@kumru/ui';
// Saf JS Ed25519 (yerel modül değil; OTA ile gidebilir). SHA-512 expo-crypto'dan (Hermes'te crypto.subtle yok).
import * as ed from '@noble/ed25519';

const has = (...m: string[]) => m.every((x) => requireOptionalNativeModule(x));
const web = has('ExpoWebBrowser', 'ExpoCrypto');
const pairOk = has('ExpoCrypto', 'ExpoCryptoAES', 'ExpoCamera', 'ExpoSecureStore', 'ExpoBadgeModule');
const Crypto: typeof import('expo-crypto') | null = web || pairOk ? require('expo-crypto') : null;
const Browser: typeof import('expo-web-browser') | null = web ? require('expo-web-browser') : null;
const Auth: typeof import('expo-auth-session') | null = web ? require('expo-auth-session') : null;
const Cam: typeof import('expo-camera') | null = pairOk ? require('expo-camera') : null;
const Notif: typeof import('expo-notifications') | null = pairOk ? require('expo-notifications') : null;
const Store: typeof import('expo-secure-store') | null = pairOk ? require('expo-secure-store') : null;

const extra = Constants.expoConfig?.extra ?? {};
const SCOPE = 'https://mail.google.com/ openid email https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly';
const b64u = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };

// docs/API.md OAuth §3b: iOS istemcisi (sırsız), dönüş şeması istemci kimliğinin tersi. Kod motorda değiştirilir.
async function googleSignIn() {
  const clientId: string = extra.googleIosClientId;
  const redirectUri = `com.googleusercontent.apps.${clientId.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauth2redirect`;
  const req = new Auth!.AuthRequest({ clientId, redirectUri, scopes: SCOPE.split(' '), responseType: Auth!.ResponseType.Code, usePKCE: true, codeChallengeMethod: Auth!.CodeChallengeMethod.S256 });
  const r = await req.promptAsync({ authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth' });
  if (r.type !== 'success' || !r.params.code || !req.codeVerifier) return null;
  return { code: r.params.code, code_verifier: req.codeVerifier, redirect_uri: redirectUri, client_id: clientId };
}

// OpenRouter PKCE (S256): https://openrouter.ai/auth?callback_url=...&code_challenge=...; dönüşte ?code=...
async function openRouterSignIn() {
  const verifier = b64u(Crypto!.getRandomBytes(32));
  const challenge = b64u(new Uint8Array(await Crypto!.digest(Crypto!.CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(verifier))));
  const cb = openRouterCallback(Constants.expoConfig?.scheme);
  const r = await Browser!.openAuthSessionAsync(`https://openrouter.ai/auth?callback_url=${encodeURIComponent(cb)}&code_challenge=${challenge}&code_challenge_method=S256`, cb);
  const code = r.type === 'success' ? new URL(r.url).searchParams.get('code') : null;
  return code ? { code, code_verifier: verifier } : null;
}

const crypto: PairCrypto = {
  sha256: async (b) => new Uint8Array(await Crypto!.digest(Crypto!.CryptoDigestAlgorithm.SHA256, b as Uint8Array<ArrayBuffer>)),
  random: (n) => Crypto!.getRandomBytes(n),
  gcmSeal: async (key, nonce, plain, aad) => {
    const s = await Crypto!.aesEncryptAsync(plain, await Crypto!.AESEncryptionKey.import(key), { nonce: { bytes: nonce }, additionalData: aad });
    return s.ciphertext({ includeTag: true });
  },
  gcmOpen: async (key, nonce, data, aad) =>
    Crypto!.aesDecryptAsync(Crypto!.AESSealedData.fromParts(nonce, data, 16), await Crypto!.AESEncryptionKey.import(key), { additionalData: aad }),
  ed25519Verify: (pub, msg, sig) => {
    ed.hashes.sha512Async = async (m) => new Uint8Array(await Crypto!.digest(Crypto!.CryptoDigestAlgorithm.SHA512, m as Uint8Array<ArrayBuffer>));
    return ed.verifyAsync(sig, msg, pub);
  },
};

const KEY = 'kumru.eslesme';   // {server, device_id, device_secret, privacy}; cihaz sırrı yalnız güvenli depoda
function Scanner({ onScan }: { onScan: (d: string) => void }) {
  const done = useRef(false);   // kamera aynı kodu art arda bildirir
  return createElement(Cam!.CameraView, { style: StyleSheet.absoluteFill, facing: 'back', barcodeScannerSettings: { barcodeTypes: ['qr'] },
    onBarcodeScanned: (r: { data: string }) => { if (!done.current) { done.current = true; onScan(r.data); } } });
}
async function pushToken() {
  const p = await Notif!.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: true } });
  if (!p.granted) return null;
  return (await Notif!.getExpoPushTokenAsync({ projectId: extra.eas?.projectId })).data;
}

export const phone: PhoneKit | undefined = web || pairOk ? {
  name: Constants.deviceName || (Platform.OS === 'ios' ? 'iPhone' : 'Android'),
  googleSignIn: web && extra.googleIosClientId && Platform.OS === 'ios' ? googleSignIn : undefined,
  openRouterSignIn: web ? openRouterSignIn : undefined,
  pair: pairOk ? {
    Scanner, crypto, pushToken,
    camera: async () => (await Cam!.Camera.requestCameraPermissionsAsync()).granted,
    load: () => { try { return JSON.parse(Store!.getItem(KEY) || 'null') as Pairing | null; } catch { return null; } },
    save: (p) => { if (p) Store!.setItem(KEY, JSON.stringify(p)); else Store!.deleteItemAsync(KEY).catch(() => {}); },
  } : undefined,
} : undefined;
