# Kumru API sözleşmesi (v0.4)

## v0.7 motor (2026-12-15) - arayüz için özet
Node ve Rust motorunda aynı; hepsi ekleme, eski arayüz bozulmaz. Şema değişmedi (yeni ayar `settings` tablosunda).
- **Önemli göndericiler (VIP)** (§12, §6): ayar `vip_senders` (adres listesi); bu adreslerin postası Önemli'ye düşer (eskiler de), screener'a takılmaz, bildirimi her kapsamda (`off` hariç) gelir; yeni `notify_scope: "vip"` yalnız onları bildirir. Liste öğesinde `vip`, aramada `is:vip` (`is:önemli`).
- **Kişi kartı** (§9): `GET /api/contacts/:email`.
- **Takvim daveti** (§7): `calendar` içinde `attendee_list`, `uid`, `sequence`; davete yanıt `POST /api/calendar/respond`.
- **Listenin tamamını seç** (§8): `POST /api/actions` kimlik yerine `query` alabilir; yanıtta `more`.

## v0.6 motor (2026-12-10) - arayüz için özet
Node ve Rust motorunda aynı; hepsi ekleme, eski arayüz bozulmaz. Davranışı değişen yer **[DAVRANIŞ]** ile işaretli.
- **Arama** (§6): yeni `GET /api/search` (uygulanan süzgeçler + `sort=relevance`); `in:<klasör adı/yolu>`, `before:/after:` için `bugün`/`dün`/`hafta`; **[DAVRANIŞ]** tırnaklı ifade artık tam ifade (önek değil); Türkçe ı/İ ve büyük harf eşdeğerliği (`from:İREM` = `irem`, `isik` = `ışık`). Şema göçü 4 arama dizinini yeniden kurar.
- **Senkron** (§4): hesap durumu zaten vardı (`status.state`, `status.error.{code,message}`, `status.last_sync`; elle eşitleme `POST /api/accounts/:id/sync`). **[DAVRANIŞ]** sunucuda `\Deleted` işaretli (silinmiş ama EXPUNGE edilmemiş) posta artık silinmiş sayılır: inmez, yerelden kalkar.
- **Depolama** (§19): `GET /api/storage`, `POST /api/storage/clear`; ayar `attachment_keep_days`.
- **Okul** (§6, §12): yeni kategori/sekme `school`; ayar `school_domains`; hesap nesnesinde `school_suggestion`; konuşma ayrıntısında `auto_summary`.
- **Özet dayanakları** (§13): `POST /api/ai/summary` yanıtında `sources: [{point, message_id, quote, offset}]`.
- **Rozet ve bildirim kuralları** (§3, §5, §12, §18): `counts.badge` + `badge` olayı (simge/sekme rozetinin tek kaynağı, ayar `badge_scope`);
  ayarlar `notify_scope`, `quiet_hours`, `quiet_tz_offset`. **[DAVRANIŞ]** `new_mail` ve telefon push'u artık bu kurallara uyar (varsayılan eskisiyle aynı: yalnız Önemli); aynı konuşmadan 10 dk içinde art arda gelenler tek bildirim.
- **AI anahtarları** (§12, §13): `ai_enabled` (AI tamamen kapalı ana anahtarı), `ai_features.auto_summary`; `GET /api/ai/status` içinde `enabled`.

## OAuth (v0.3) - arayüz için özet

Sihirbazı yazmak için bu bölüm yeterlidir. Geriye dönük uyumu bozan değişiklik yok; şifreyle (uygulama şifresi) hesap ekleme aynen duruyor ve **varsayılan yoldur**. Hepsi oturum çerezi + Origin denetiminden geçer (tek istisna en alttaki geri çağırma adresi).

**Ne eklendi**
- Hesap nesnesinde `auth`: `"password"` | `"oauth"`.
- `GET /api/providers`: iki yeni ön ayar `outlook` (Outlook.com / Hotmail / Live) ve `microsoft365`; sağlayıcıda `oauth` (`"microsoft"` | `"google"` | yok) ve `oauth_only` (`true` ise şifre formu GÖSTERİLMEZ; `POST /api/accounts` bunlar için `400 oauth_only` döner). `gmail` artık `oauth: "google"` taşır ama şifre formu varsayılan kalır.
- Ayarlar (§12): `oauth_microsoft_client_id`, `oauth_google_client_id` (düz metin, geri okunur), `oauth_google_client_secret` (yalnız yazılır; `null` siler), salt okunur `oauth_google_has_secret`. Depoda gömülü istemci kimliği yoktur: kullanıcı kendi kaydını açıp buraya girer.
- Hazır Google istemcisi (v0.4): Ayarlar'da `oauth_google_client_id` boşsa motor kimliği ortamdan (`KUMRU_GOOGLE_CLIENT_ID`, isteğe bağlı `KUMRU_GOOGLE_CLIENT_SECRET`) ya da veri klasöründeki `oauth.json`'dan (`{"google": {"client_id": "...", "client_secret": "..."}}`) okur; değerler depoda yoktur, varsayılan boştur. O zaman `GET /api/oauth/status` içinde `google.available: true` olur ve kullanıcı kimlik girmeden "Google ile giriş" yapar. Hazır kimlik ve sır `GET /api/settings`'te görünmez (`oauth_google_client_id` boş kalır); Ayarlar'a girilen kimlik her zaman önce gelir.
- Google kapsamı (v0.4): `https://mail.google.com/ openid email https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly` (kişiler: profil resimleri, §"Profil resimleri"; `openid email`: mobil akışta adres). Her Google hesabı yetkilendirildiği istemci kimliğiyle yenilenir (sır yalnız o kimliğin bilinen sırrıysa gönderilir).

**1. Önce durumu sorun: `GET /api/oauth/status`**
```json
{"microsoft": {"available": false, "reason": "no_client_id", "message": "İstemci kimliği girilmemiş. Ayarlar > OAuth bölümüne kendi istemci kimliğinizi kaydedin.",
               "flow": "device_code", "providers": ["outlook", "microsoft365"],
               "setup": {"url": "https://learn.microsoft.com/...", "tr": ["entra.microsoft.com > Uygulama kayıtları > ...", "..."], "en": ["..."]}},
 "google":    {"available": false, "reason": "not_loopback", "message": "Google ile giriş yalnız Kumru bu bilgisayarda (127.0.0.1 / localhost) açıkken yapılabilir. ...",
               "flow": "redirect", "providers": ["gmail"], "setup": {"url": "...", "tr": ["..."], "en": ["..."]}}}
```
`reason`: `null` (kullanılabilir), `no_client_id` (ayarlara kimlik girilmemiş: `message` + `setup` adımlarını ve Ayarlar'a götüren bağlantıyı gösterin), `not_loopback` (yalnız Google: arayüz LAN adresi, alan adı ya da ters vekil üzerinden açılmış), `demo`. Yanıt **isteğin geldiği adrese göre** değişir; sihirbaz her açılışta yeniden sorsun.
- "Microsoft ile giriş yap" düğmesi: `outlook` / `microsoft365` seçilince her zaman görünür; `available: false` ise düğme yerine neden + `setup` adımları.
- "Google ile giriş yap" düğmesi: `gmail` formunda **yalnız `google.available === true` iken** görünür (ikincil seçenek; uygulama şifresi formu hep durur). `no_client_id` ya da `not_loopback` ise düğmeyi hiç göstermeyin (isterseniz küçük bir notla `message`).

**2. Microsoft: cihaz kodu ekranı**
`POST /api/oauth/microsoft/start` gövde `{"provider": "outlook" | "microsoft365", "email": "ad@outlook.com", "name": "Görünen Ad"}` (`provider` varsayılan `outlook`, `name` isteğe bağlı) →
```json
{"flow_id": "k3...", "state": "pending", "user_code": "ABCD-1234", "verification_uri": "https://login.microsoft.com/device", "expires_in": 900, "interval": 5, "email": "ad@outlook.com"}
```
Ekranda: `user_code` büyük ve kopyalanabilir, `verification_uri` yeni sekmede açılan bağlantı (`target="_blank" rel="noopener"`; masaüstü programı bunu sistem tarayıcısında açar), `expires_in` geri sayımı, "İptal". Sonra **2-3 saniyede bir** `GET /api/oauth/flows/:flow_id` sorun (Microsoft'u sunucu yoklar ve `interval` / `slow_down` sınırına kendisi uyar; arayüzün daha sık sorması sorun değildir):
```json
{"flow_id": "k3...", "kind": "microsoft", "state": "done", "expires_in": 640, "interval": 5, "error": null, "account": {"id": 3, "auth": "oauth", "...": "..."}, "reauthorized": false}
```
| `state` | Anlamı | Arayüz |
|---|---|---|
| `pending` | Kullanıcı henüz onaylamadı (ya da hesap sınanıyor) | Beklemeyi sürdür |
| `done` | Hesap oluşturuldu (`account`) ya da yeniden yetkilendirildi (`reauthorized: true`) | Sihirbazı kapat; `accounts` olayı da gelir |
| `expired` | Kodun süresi doldu | "Süre doldu, yeniden başlat" |
| `declined` | Kullanıcı izni reddetti | "İzin verilmedi" |
| `cancelled` | `DELETE` ile iptal edildi | - |
| `error` | `error: {code, message}` | `message` gösterilebilir. `account_mismatch` (tarayıcıda başka hesapla giriş yapılmış ya da IMAP kapalı; Outlook.com'da IMAP varsayılan KAPALIDIR, sağlayıcının `help` adımlarını gösterin), `smtp_auth_failed`, `no_refresh_token`, `account_exists`, `oauth_failed`, bağlantı kodları (§4) |

`DELETE /api/oauth/flows/:flow_id` → iptal (yanıt aynı biçim, `state: "cancelled"`). Sihirbaz kapanırken çağırın. Bilinmeyen/çoktan silinmiş akış `404`. Başlatma hataları: `409 oauth_unavailable` (`error.reason` yukarıdaki nedenlerden), `409 account_exists`, `400`, `502 oauth_failed` (Microsoft kimliği kabul etmedi ya da ulaşılamadı), `429 too_many_flows`.

**3. Google: yönlendirmeli giriş (yalnız `available` iken)**
`POST /api/oauth/google/start` gövde `{"email": "ad@gmail.com", "name": "..."}` →
```json
{"flow_id": "p9...", "state": "pending", "auth_url": "https://accounts.google.com/o/oauth2/v2/auth?client_id=...&redirect_uri=http%3A%2F%2F127.0.0.1%3A7878%2Foauth%2Fgoogle%2Fcallback&response_type=code&scope=https%3A%2F%2Fmail.google.com%2F&state=...&code_challenge=...&code_challenge_method=S256&login_hint=ad%40gmail.com&access_type=offline&prompt=consent", "expires_in": 600, "email": "ad@gmail.com"}
```
`auth_url`'i **yeni sekmede** açın (`window.open(auth_url, '_blank', 'noopener')`; iframe/gömülü pencere olmaz, Google reddeder; masaüstü programında bu çağrı sistem tarayıcısını açar). Kullanıcı onaylayınca Google o sekmeyi Kumru'nun geri çağırma adresine yollar; sekmede "Giriş tamamlandı, bu sekmeyi kapatın" yazar. Sihirbaz bu sırada aynı `GET /api/oauth/flows/:flow_id` ucunu 2 saniyede bir sorar; durumlar yukarıdaki tabloyla aynıdır (`kind: "google"`, `interval` yok). Süre 10 dakikadır.

**3b. Google: mobil uygulamadan tek tuş giriş (v0.4)**
Mobil uygulama Google'ın iOS istemcisiyle (sırrı yoktur) yetkilendirme kodunu sistem tarayıcısında (ASWebAuthenticationSession) PKCE S256 ile kendisi alır: `https://accounts.google.com/o/oauth2/v2/auth?client_id=<id>&redirect_uri=com.googleusercontent.apps.<id'nin .apps... öncesi>:/oauth2redirect&response_type=code&scope=<yukarıdaki kapsam>&code_challenge=...&code_challenge_method=S256` (`login_hint` isteğe bağlı). Sonra kodu motora verir:
`POST /api/oauth/google/exchange` gövde `{"code": "...", "code_verifier": "<43-128 karakter>", "redirect_uri": "com.googleusercontent.apps.123-abc:/oauth2redirect", "client_id": "123-abc.apps.googleusercontent.com"}` (yeniden giriş için ayrıca `"account_id": 3`) →
```json
{"flow_id": "x1...", "kind": "google", "state": "done", "expires_in": 600, "error": null, "account": {"id": 4, "auth": "oauth", "email": "ad@gmail.com", "...": "..."}, "reauthorized": false}
```
Motor kodu Google'ın sabit anahtar ucunda değiştirir, adresi `id_token`'dan okur (`aud` istemci kimliğine eşit olmalı), IMAP/SMTP'yi XOAUTH2 ile sınar ve hesabı ekler. Kullanıcı adres yazmaz. Yanıt yukarıdaki akış görünümüdür; `state: "error"` ise `error.message` gösterilir (tablodaki kodlar). Hatalar: `400 bad_request` (`client_id` Google biçiminde değil, `redirect_uri` o kimliğin tersine çevrilmiş şeması değil, `code`/`code_verifier` eksik), `502 oauth_failed` (Google kodu kabul etmedi ya da adres vermedi), `409 account_exists`, `409 account_mismatch` (yeniden girişte başka Google hesabı seçildi), `409 oauth_unavailable` (`reason: "demo"`). Bu uç Ayarlar'daki kimliğe bakmaz; masaüstü yönlendirmeli girişten (§3) bağımsızdır.

**4. Yeniden giriş (hesap silinmez, yerel posta/kural/taslak korunur)**
OAuth hesabında yenileme anahtarı reddedilirse (kullanıcı izni geri aldı, 90 gün kullanılmadı, Google "Testing" kipinde 7 gün) hesap `status.state: "auth_error"`, `status.error.code: "reauth_required"` olur (`auth_failed` da olabilir: sunucu geçerli anahtarı reddetti). `account.auth === "oauth"` ve `state === "auth_error"` ise "Şifreyi güncelle" yerine **"Yeniden giriş yap"** gösterin ve aynı başlatma ucunu `{"account_id": 3}` ile çağırın (`email`/`provider` verilmez; hangi uç: sağlayıcının `oauth` alanı). Akış aynı ekranlarla ilerler; `done` yanıtında `reauthorized: true`, `account.id` aynıdır ve bağlantı kendiliğinden yeniden kurulur. OAuth hesabında `PATCH /api/accounts/:id` ile `password` / `username` / `imap` / `smtp` gönderilemez (`400 oauth_account`); `name` ve `signature` değişir. Şifreli Gmail hesabı da `{"account_id"}` ile Google girişine geçirilebilir.

**Güvenlik notları (arayüzün uyması gerekenler)**
- Erişim/yenileme anahtarı, cihaz kodu, yetkilendirme kodu ve istemci sırrı hiçbir yanıtta dönmez; arayüz bunları ne ister ne saklar. `user_code` gizli değildir.
- `GET /oauth/google/callback?state=...&code=...` (dikkat: `/api` altında değil) **oturum çerezi ve Origin denetimi olmadan** çalışır, çünkü tarayıcı oraya Google'dan yönlendirilerek gelir (çerez `SameSite=Strict`). Yetki şunlardan gelir: (a) istek yalnız loopback soketinden, loopback `Host` adıyla ve vekil başlığı (`X-Forwarded-*`, `Forwarded`, `CF-Connecting-IP`) olmadan kabul edilir, yoksa `403 loopback_only`; (b) `state` 256 bit rastgele, tek kullanımlık (hatalı dönüşte de harcanır) ve 10 dakika ömürlüdür, yalnız oturumlu `start` çağrısına verilir; (c) PKCE S256 doğrulayıcısı sunucuda kalır. Yanıt, istekten hiçbir şey yansıtmayan sabit bir HTML sayfasıdır (200 tamam, 400 geçersiz/süresi dolmuş/reddedilmiş; `Cache-Control: no-store`). Arayüz bu adresi kendisi çağırmaz; servis çalışanı `/oauth/` altına dokunmaz (önbelleğe almaz).
- Yönlendirme adresi istekten değil sunucunun kendi dinlediği adresten kurulur (`http://127.0.0.1:<port>/oauth/google/callback`; yalnız `::1` dinleniyorsa `http://[::1]:<port>/...`). Yetkilendirme ve anahtar uçları kodda sabittir; ayarlardan adres girilmez.


## Profil resimleri (v0.4)

`GET /api/avatar?email=ad@firma.com` → görsel baytları (`Content-Type` `image/png|jpeg|gif|webp|x-icon|svg+xml`, `Cache-Control: private, max-age=86400`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`) ya da `404` (resim yok; arayüz baş harfi gösterir). Geçersiz adres `400`. Demo kipinde her zaman `404`, ağ yok. `<img src="/api/avatar?email=...">` ile kullanılır (oturum çerezi gider).

Sıra: (1) `avatar_contacts` açık ve bağlı Google OAuth hesabı varsa People API (`people/me/connections` + `otherContacts`, günde bir kez, sayfalı) e-posta → fotoğraf; fotoğraf yalnız `*.googleusercontent.com`'dan, Google'ın varsayılan baş harf resmi kullanılmaz. (2) `avatar_logos` açıksa gönderen alanının BIMI kaydı (DNS TXT `default._bimi.<alan>`, `l=` yalnız https SVG, en çok 32 KB, yalnız şekil öğeleri: betik, olay özniteliği, `href`, dış `url()`, DOCTYPE/ENTITY varsa reddedilir), yoksa `https://<alan>/apple-touch-icon.png`, sonra `/favicon.ico` (en çok 256 KB, tür baytlardan anlaşılır). Kişisel posta alanlarına (gmail.com, outlook.com, icloud.com, yahoo, proton vb.) ve toplu gönderim servislerine logo isteği atılmaz. Her görsel isteği: yalnız https, özel/yerel adrese çözülen sunucu reddedilir, en çok 3 yönlendirme (her adım yeniden denetlenir, https'den çıkan izlenmez), 8 sn. Sonuç veri klasöründe `avatars/` altında önbelleklenir (bulunan 7 gün, bulunamayan 1 gün).

## v0.2'de değişenler (arayüz için özet)

Geriye dönük uyumu **bozan** değişiklik yok: v0.1 arayüzü bu sunucuyla çalışmaya devam eder. Aşağıdakilerin hepsi eklemedir; ayrıntı ve örnek için parantezdeki bölüme bakın. Davranışı değişen üç yer **[DAVRANIŞ]** ile işaretli.

Yeni uçlar
- `GET /api/subscriptions`, `POST /api/subscriptions/archive` - abonelikler ekranı (§17.1)
- `GET /api/attachments` (liste; `GET /api/attachments/:id` indirme olarak duruyor) - ekler ekranı (§17.2)
- `POST /api/threads/mute` - konuşmayı sessize al (§17.3); `POST /api/senders/block` - gönderen engelle (§17.3)
- `GET/POST /api/templates`, `PATCH/DELETE /api/templates/:id` - hazır yanıtlar (§17.4)
- `GET/POST /api/searches`, `PATCH/DELETE /api/searches/:id` - kayıtlı aramalar / "Görünümler" (§17.5)
- `GET /api/reminders`, `DELETE /api/reminders/:id`, `POST /api/threads/remind/dismiss` - "yanıt gelmezse hatırlat" (§17.6)
- `GET /api/messages/:id/eml` - postayı .eml olarak indir (§17.7)
- `PATCH /api/rules/:id`, `PUT /api/rules/order` - kural düzenleme ve sıralama (§14)
- `PATCH /api/accounts/:id` artık `password`, `username`, `imap`, `smtp` de kabul eder (sınayarak; §4)
- `POST /api/demo/event` - yalnız demo kipinde olay tetiği (§17.8)
- `POST /api/ai/today`, `POST /api/ai/rewrite`, `POST /api/ai/translate` (§13)

Yeni SSE olayları (§3): `new_mail` (bildirim), `unread` (okunmamış sayacı), `reminder`, `attachment` (tembel ek indirme ilerlemesi). `sync` olayına `status` alanı eklendi.

Var olan yanıtlara eklenen alanlar
- Hesap: `status` `{state, error, last_sync}` (§4). Hesap satırında gösterin.
- `GET /api/folders` → `counts.unread` (gelen kutusundaki okunmamış konuşma; sekme başlığı / simge rozeti) (§5).
- Konuşma (liste ve ayrıntı): `otp` `{code, message_id, date}` ("Kodu kopyala"), `muted`, `reminded` (§6).
- Posta: `otp`, `warning` (sahtecilik uyarı şeridi), `calendar` (.ics özeti), `eml_url`; ek nesnesinde `state: "ready" | "remote"` (§7).
- Ayarlar: `attachment_lazy_bytes`, `notify`; `ai_features` içinde `today`, `rewrite`, `translate` (§12).
- Kural nesnesi: `match.to`, `actions` `{archive, mark_read, star}`, `position`, `enabled`; `category` artık isteğe bağlı (eylem varsa) (§14).
- `POST /api/send`: `remind_days` (§9). `POST /api/categorize` ve `POST /api/rules` yanıtında `undo_token` (§8, §14).

**[DAVRANIŞ]** değişiklikleri
1. `GET /api/attachments/:id` büyük eklerde (`state: "remote"`) yanıt vermeden önce eki posta sunucusundan indirir: yanıt saniyeler sürebilir ve `409 attachment_unavailable` / `502 attachment_download_failed` dönebilir. Arayüz `<a download>` yerine ilerleme gösterecekse `attachment` olayını dinlesin (§7).
2. Toplu işlem sınırı: `thread_ids` / `message_ids` en çok **1000** kimlik; fazlası `400 too_many_ids`. "Görünenlerin tümünü seç" için liste sayfalarını (en çok 200'er) birleştirip 1000'lik dilimlerle gönderin (§8).
3. Gmail hesaplarında "Tüm Postalar" klasörü (rolü `archive`) yalnız **başka klasörde olmayan** postaları gösterir; aynı posta listelerde, aramada ve sayaçlarda tek kez görünür. `folders[].total` buna göre küçülür (§5).

Sunucu içi (arayüzü etkilemez): veritabanı şeması `PRAGMA user_version` ile göç eder (v0.1 veritabanı açılışta kendiliğinden yükselir); özel klasörler SPECIAL-USE ile bulunur; Gmail'de gönderilen posta ikinci kez Gönderilenler'e yazılmaz.

Sunucu `node bin/kumru.js` ile açılır ve aynı kökten hem arayüzü (`web/` klasörü, statik) hem `/api/*` uçlarını sunar. Arayüz bu dosyadan başka bir şey okumadan yazılabilmelidir. Denemek için: `node bin/kumru.js --demo --no-open --port 7878` (ağ kullanmaz, diske yazmaz, her açılışta aynı uydurma kutu).

## 1. Genel kurallar

- Tüm gövdeler JSON (`Content-Type: application/json`), tüm zamanlar **epoch milisaniye** (sayı).
- Başarılı yanıt `200` + JSON. Gövdesi olmayan işlemler `{"ok": true}` döner.
- Hata biçimi her yerde aynıdır:
  ```json
  {"error": {"code": "bad_request", "message": "İnsan okuyabilir Türkçe açıklama"}}
  ```
  Arayüz dile göre metin göstermek için `code` alanını kullanmalı, `message` yalnız yedek metindir. Bazı hatalar ek alan taşır (ör. `connection_failed` içinde `imap` ve `smtp`).

  | HTTP | code | Anlamı |
  |---|---|---|
  | 400 | `bad_request`, `bad_json`, `bad_address`, `bad_rule`, `too_many_ids`, `password_required`, `insecure_not_allowed`, `no_unsubscribe`, `no_one_click`, `no_mailto`, `ai_config`, `ai_key_required` | İstek hatalı |
  | 401 | `unauthorized`, `bad_credentials` | Oturum yok / giriş bilgisi yanlış |
  | 403 | `bad_origin`, `bad_host`, `bad_signature`, `blocked_address`, `ai_feature_disabled` | Güvenlik reddi |
  | 404 | `not_found` | Kayıt ya da uç nokta yok |
  | 405 | `method_not_allowed` | Yol var, yöntem yanlış |
  | 409 | `account_exists`, `too_late`, `folder_missing`, `ai_not_configured`, `attachment_unavailable` | Durum uygun değil |
  | 413 | `too_large` | Gövde sınırı aşıldı (JSON 5 MB, yükleme 25 MB) |
  | 415 | `not_an_image` | Görsel vekili: yanıt görsel değil |
  | 422 | `connection_failed` | Posta sunucusuna bağlanılamadı (ayrıntı gövdede) |
  | 429 | `too_many_attempts` | 5 hatalı girişten sonra 1 dakika kilit |
  | 502 | `upstream_error`, `unsubscribe_failed`, `attachment_download_failed`, `eml_unavailable`, `ai_unreachable`, `ai_auth`, `ai_rate_limited`, `ai_model_not_found`, `ai_provider_error`, `ai_refused`, `ai_truncated`, `ai_bad_output` | Dış sunucu / model hatası |
  | 500 | `internal` | Beklenmeyen hata |

- Kimlik (id) alanları tam sayıdır. Adres nesnesi her yerde `{"name": "Elif Kaya", "email": "elif@example.net"}` biçimindedir.
- Kategoriler (bölünmüş gelen kutusu sekmeleri): `important` (Önemli), `other` (Diğer), `newsletter` (Bülten), `notification` (Bildirim), `invoice` (Fatura).
- Klasör rolleri: `inbox`, `drafts`, `sent`, `archive`, `spam`, `trash` ya da `null` (kullanıcı klasörü).

## 2. Kimlik doğrulama

Tek kullanıcılıdır. Her `/api/*` çağrısı (aşağıdaki üç oturum ucu dışında) oturum çerezi ister; yoksa `401 unauthorized`.

### Akış

1. Kumru açılırken terminale şunu yazar ve tarayıcıyı bu adresle açar:
   `http://127.0.0.1:7878/#key=<açılış anahtarı>`
   Anahtar **URL parçasındadır** (`#`), bu yüzden sunucuya, günlüklere ya da `Referer` başlığına gitmez. **Tek kullanımlıktır ve 5 dakika geçerlidir.**
2. Arayüz açılışta şunu yapmalıdır:
   - `location.hash` içinde `key` varsa: `POST /api/login {"key": "..."}` gönder, sonra `history.replaceState(null, '', '/')` ile anahtarı adres çubuğundan sil.
   - Ardından `GET /api/session` ile durumu oku. `authenticated: false` ise giriş ekranı göster: `password_login: true` ise parola kutusu; değilse "Kumru'yu yeniden başlatıp terminaldeki yeni bağlantıyı açın" açıklaması.
3. Başarılı giriş `Set-Cookie: kumru_session=...; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000` döner (30 gün; HTTPS vekili arkasında `Secure` eklenir). Çerezi JavaScript okuyamaz; `fetch` aynı kökene kendiliğinden gönderir.
   Çerez değeri `<exp>.<imza>`: `exp` milisaniye cinsinden bitiş anı, imza `HMAC-SHA256(cookieKey, "session:<exp>:<epoch>")` (base64url). `epoch`, ayarlar tablosundaki `session_epoch` anahtarının değeridir (düz tam sayı, yoksa 0). Doğrulamada imza güncel `epoch` ile yeniden hesaplanır; bu biçim Rust motoruyla ortaktır.
4. Oturum iptali: `POST /api/logout` (oturumlu istekte) ve parola belirleme/değiştirme (`kumru --set-password`) `session_epoch`'u 1 artırır; var olan **tüm** çerezler (tüm cihazlar) geçersiz olur. Barındırılan demonun açılışta `KUMRU_DEMO_PASSWORD`'tan parola yazması dönemi artırmaz.

Tarayıcı açılamayan ortamlar (`--no-open`, uzak sunucu): kullanıcı terminaldeki bağlantıyı 5 dakika içinde kendisi açar (uzak makinede SSH tüneliyle `ssh -L 7878:127.0.0.1:7878`), ya da `kumru --set-password` ile parola belirleyip parolayla girer. `--host 0.0.0.0` gibi ağa açık kipte açılış anahtarı **kapalıdır**, yalnız parola çalışır; parola yoksa sunucu açılmaz.

### `GET /api/session` (çerez istemez)
```json
{"authenticated": true, "password_login": false, "demo": true, "version": "0.3.0"}
```

### `POST /api/login` (çerez istemez)
İstek: `{"key": "<açılış anahtarı>"}` ya da `{"password": "<parola>"}`. Yanıt: `{"ok": true}` + çerez. Hata: `401 bad_credentials`, `429 too_many_attempts` (5 hatalı denemeden sonra 1 dakika; sınır, gövde okunduktan sonra parola doğrulamasıyla aynı adımda denetlenir, eşzamanlı isteklerle aşılmaz).

### `POST /api/logout`
Çerezi siler; istek oturumluysa tüm cihazlardaki oturumları da düşürür (`session_epoch` + 1). Oturumsuz istek yalnız çerezi siler. Yanıt: `{"ok": true}`. Arayüz çıkış düğmesinin yanında "tüm cihazlardan çıkış yapılır" bilgisini gösterir.

### Origin / Host denetimi (arayüzün bilmesi gereken)
- Değiştirici istekler (`POST`, `PUT`, `PATCH`, `DELETE`) **`Origin` başlığı taşımak zorundadır** ve bu, sayfanın kendi kökeni olmalıdır; tarayıcı `fetch` bunu kendiliğinden ekler. `curl` ile denerken `-H 'Origin: http://127.0.0.1:7878'` ekleyin. Aksi `403 bad_origin`.
- `Host` başlığı `127.0.0.1`, `localhost`, `[::1]` ya da `--allowed-host` ile verilen ad değilse `403 bad_host` (DNS rebinding koruması).
- Sandbox'lı e-posta iframe'inden API çağrılamaz (kökeni `null`); bu bilerek böyledir.

## 3. Canlı güncellemeler (SSE)

`GET /api/events` (`text/event-stream`). `new EventSource('/api/events')` yeterlidir. Olaylar yalnız "bir şey değişti" der; arayüz ilgili listeyi yeniden çeker.

| Olay | `data` | Ne zaman | Arayüz ne yapmalı |
|---|---|---|---|
| `hello` | `{}` | Bağlantı kurulunca | - |
| `mail` | `{"thread_ids": [12, 40]}` ya da `{}` | Posta geldi/değişti/taşındı, bayrak, kategori, screener kararı | Açık listeyi ve `/api/folders` sayılarını yenile; `thread_ids` varsa yalnız onları |
| `snooze` | `{"thread_ids": [7]}` | Ertelenen konuşma geri döndü | Gelen kutusunu yenile (konuşma `woke: true` ile başta) |
| `outbox` | `{"id": 3, "status": "queued" \| "sent" \| "failed" \| "cancelled", "error"?: "...", "rejected"?: ["yok@example.net"]}` | Gönderim kuyruğu değişti | "Gönderildi / Geri al" bildirimi, kuyruk rozetini yenile; `failed` ise nedeni gösterin (§9) |
| `sync` | `{"account_id": 1, "state": "syncing" \| "idle" \| "error", "status": {"state", "error", "last_sync"}, "error"?: {"code", "message"}}` | Hesap eşitleme durumu | Hesap satırını `status` ile güncelleyin (§4 "Hesap durumu"); `state` v0.1 uyumu için duruyor |
| `new_mail` (v0.2) | `{"message_id": 81, "thread_id": 64, "account_id": 1, "from": {"name": "Elif Kaya", "email": "elif@example.net"}, "subject": "Yarın?", "snippet": "Yarın buluşalım mı?", "date": 1796671690683, "category": "important"}` | Gelen kutusuna yeni, okunmamış, **Önemli** posta düştü (ilk eşitlemede, sessize alınmış konuşmada, kuralla arşivlenen/okunan postada ve `notify: false` iken yayılmaz) | İzin verilmişse tarayıcı/masaüstü bildirimi: başlık `from.name`, gövde `subject` (+ `snippet`); tıklanınca `thread_id` açılır. Metinler düz metindir |
| `unread` (v0.2) | `{"count": 12}` | Gelen kutusundaki okunmamış konuşma sayısı değişti | Kenar çubuğu sayısı (rozet için `badge` kullanın) |
| `badge` (v0.6) | `{"count": 3}` | Rozet sayısı (`counts.badge`) değişti; `badge_scope` değişince de | Sekme başlığı `(3) Kumru`, uygulama simgesi rozeti (`navigator.setAppBadge`) |
| `reminder` (v0.2) | `{"thread_ids": [64]}` | "Yanıt gelmezse hatırlat" süresi doldu, yanıt gelmedi | Gelen kutusunu yenile (konuşma `reminded: true` ile başta) |
| `attachment` (v0.2) | `{"id": 9, "state": "downloading", "received": 262144, "size": 5242880}` → `{"id": 9, "state": "ready", "size": 5242880}` ya da `{"id": 9, "state": "failed", "error": "attachment_gone"}` | Tembel ek posta sunucusundan indiriliyor (§7) | İlerleme çubuğu / hata; `ready` olunca ek `state: "ready"` olur |
| `accounts` | `{}` | Hesap eklendi/silindi/değişti | `/api/accounts` ve `/api/folders` yenile |
| `settings` | `{}` | Ayar değişti (başka sekmeden) | `/api/settings` yenile |

25 saniyede bir `: ping` yorum satırı gelir.

## 4. Hesaplar

### `GET /api/providers`
Kurulum ekranı için ön ayarlar ve uygulama şifresi adımları.
```json
{
  "providers": [
    {"id": "gmail", "name": "Gmail",
     "imap": {"host": "imap.gmail.com", "port": 993, "security": "tls"},
     "smtp": {"host": "smtp.gmail.com", "port": 465, "security": "tls"},
     "help_url": "https://support.google.com/accounts/answer/185833",
     "help": {"tr": ["Google hesabında 2 adımlı doğrulamayı açın.", "..."], "en": ["Turn on 2-Step Verification ...", "..."]}},
    {"id": "icloud", "...": "..."}, {"id": "fastmail", "...": "..."}, {"id": "yahoo", "...": "..."},
    {"id": "other", "name": "Diğer / Other", "imap": null, "smtp": null, "help_url": null, "help": {"tr": ["..."], "en": ["..."]}}
  ],
  "unsupported": {"tr": "Outlook.com ve Microsoft 365 yalnız \"Microsoft ile giriş\" (OAuth) ile eklenir; bunun için Ayarlar'da bir Microsoft istemci kimliği kayıtlı olmalıdır.", "en": "..."}
}
```
v0.3: listede ayrıca `outlook` ve `microsoft365` vardır (`"oauth": "microsoft", "oauth_only": true`; `imap` `outlook.office365.com:993 tls`, `smtp` `smtp-mail.outlook.com:587 starttls` / `smtp.office365.com:587 starttls`); `gmail` `"oauth": "google"` taşır. `oauth_only` sağlayıcılar şifreyle eklenemez (bkz. en baştaki "OAuth (v0.3)"). `unsupported` metni v0.3 sihirbazında gerekmez (yerini `GET /api/oauth/status` aldı); eski arayüz için duruyor.

`security`: `tls` (doğrudan TLS), `starttls`, `none` (yalnız `127.0.0.1`/`localhost` sunucuları için kabul edilir; ör. Proton Bridge).

### `POST /api/accounts/test` - kaydetmeden bağlantıyı sına
İstek (ön ayarlı sağlayıcı):
```json
{"provider": "gmail", "email": "ad@example.com", "password": "uygulama şifresi", "name": "Görünen Ad"}
```
İstek (`other`): ayrıca `"imap": {"host", "port", "security"}`, `"smtp": {...}` zorunlu; `"username"` isteğe bağlı (varsayılan e-posta adresi). `name` isteğe bağlıdır.

Yanıt (her zaman 200; sonuç gövdededir):
```json
{"ok": false, "is_gmail": false,
 "imap": {"ok": false, "code": "auth_failed", "message": "Sunucu kullanıcı adını ya da şifreyi kabul etmedi. Normal şifre yerine uygulama şifresi gerekebilir.", "detail": "sunucunun kendi yanıtı (kısaltılmış)"},
 "smtp": {"ok": true}}
```
Bağlantı hata kodları: `auth_failed`, `host_not_found`, `connect_failed`, `tls_error`, `timeout`, `unknown`. Arayüz koda göre yerelleştirilmiş neden + ne yapılacağını göstermelidir (`auth_failed` için sağlayıcının `help` adımlarına geri gönderin).

### `POST /api/accounts` - sına, kaydet, eşitlemeyi başlat
İstek gövdesi `test` ile aynı. Yanıt: `{"account": <hesap>}`. Hata: `422 connection_failed` (gövdede `imap` ve `smtp` nesneleri, yukarıdaki biçimde), `409 account_exists`. İlk eşitleme arka planda yürür; ilerleme `sync` ve `mail` olaylarıyla gelir.

Hesap nesnesi (şifre asla dönmez):
```json
{"id": 1, "name": "Deniz Yılmaz", "email": "deniz@example.com", "provider": "other", "username": "deniz@example.com",
 "auth": "password", "signature": "Deniz", "is_gmail": false,
 "imap": {"host": "imap.example.com", "port": 993, "security": "tls"},
 "smtp": {"host": "smtp.example.com", "port": 465, "security": "tls"}}
```

#### Hesap durumu (v0.2)
Her hesap nesnesi ayrıca `status` taşır; hesap satırında gösterin, `sync` olayı gelince güncelleyin:
```json
{"status": {"state": "auth_error", "error": {"code": "auth_failed", "message": "Sunucu kullanıcı adını ya da şifreyi kabul etmedi. Normal şifre yerine uygulama şifresi gerekebilir."}, "last_sync": 1796671690683}}
```
| `state` | Anlamı | Arayüz |
|---|---|---|
| `connecting` | Süreç yeni açıldı, ilk bağlantı kuruluyor | Nötr gösterge |
| `syncing` | Eşitleniyor | Dönen gösterge |
| `connected` | Bağlı, son eşitleme başarılı (`last_sync`) | Yeşil / "güncel" |
| `auth_error` | Sunucu şifreyi reddetti (`error.code: auth_failed`) | "Uygulama şifresini yenileyin" + sağlayıcının `help` adımları. Sunucu 15 dakikada bir yeniden dener |
| `auth_error` (v0.3, `auth: "oauth"` hesap) | Yenileme anahtarı reddedildi (`error.code: reauth_required`) ya da sunucu anahtarı kabul etmedi (`auth_failed`) | "Yeniden giriş yap" → OAuth akışı `{"account_id"}` ile (en baştaki "OAuth (v0.3)" §4) |
| `offline` | Sunucuya ulaşılamıyor (`host_not_found`, `connect_failed`, `timeout`, `tls_error`) | "Bağlantı yok, yeniden denenecek". 5 sn'den 5 dk'ya uzayan aralıklarla kendiliğinden yeniden bağlanır |
| `error` | Diğer hata; `error.code` ayrıca `over_quota` (sağlayıcı kotası) ya da `too_many_connections` (eşzamanlı bağlantı sınırı) olabilir | `error.message` gösterilebilir |

`error` yoksa `null`, hiç eşitlenmediyse `last_sync` `null` (ms; "son eşitleme" olarak gösterin). Elle eşitleme: `POST /api/accounts/:id/sync`.
v0.6: sunucuda `\Deleted` işaretli (başka istemcide silinmiş, henüz EXPUNGE edilmemiş) posta silinmiş sayılır: indirilmez, yerel kopyası kalkar; yerelde silinen (çöpe taşınan) posta önce sunucuda taşınır, sonra yerelde, eşitlemede gelen kutusuna geri dönmez.

Hesap nesnesinde v0.6 `school_suggestion`: hesap Microsoft 365 ya da `.edu`/`.k12` alanındaysa alan adı (ör. `"okul.example.com"`), değilse `null`. `school_domains` ayarında yoksa arayüz hesap eklendikten sonra "Bu okul hesabı mı? Postaları Okul sekmesine ayır" diye sorup onaylanırsa ayara ekler. Demo'da her zaman `connected`. Kumru hesap başına **tek** IMAP bağlantısı kullanır.

### `GET /api/accounts` → `{"accounts": [<hesap>, ...]}`
### `PATCH /api/accounts/:id` → `{"account": <hesap>}`
- `name`, `signature`: doğrudan değişir.
- **Bağlantı bilgisi (v0.2):** `password` (yeni uygulama şifresi), `username`, ve yalnız `provider: "other"` hesaplarda `imap` / `smtp` (`{"host", "port", "security"}`). Verilen alanlar var olan ayarlarla birleştirilip **önce sınanır**; başarılıysa saklanır (şifre diskte şifreli) ve bağlantı hemen yeniden kurulur (`status` → `syncing` → `connected`). Başarısızsa hiçbir şey değişmez ve `422 connection_failed` döner (gövdede `imap` ve `smtp`, `POST /api/accounts` ile aynı biçim). **`username`, `imap` ya da `smtp` gerçekten değişiyorsa `password` aynı istekte zorunludur** (`400 password_required`): kayıtlı şifre yalnız kaydedildiği sunucu ve kullanıcı adına gönderilir, istekte yazan başka bir sunucuya asla gitmez. Arayüz sunucu ayarı düzenleme formunda şifre kutusunu zorunlu tutmalıdır. Yerel postalar, kurallar, ertelemeler, taslaklar yerinde kalır: `status.state: "auth_error"` iken arayüz hesabı sildirmek yerine "Şifreyi güncelle" kutusuyla `{"password": "..."}` göndermelidir. Şifre hiçbir yanıtta dönmez. Diğer alanlar (`email`, `provider`) değiştirilemez (`400`).

İmza düz metindir; yazma penceresi açılırken arayüz gövdeye ekler (bkz. §8 `prefill.signature`).
### `DELETE /api/accounts/:id` - hesabı ve yerel postalarını siler (sunucudaki postalara dokunmaz) → `{"ok": true}`
### `POST /api/accounts/:id/sync` - şimdi eşitle → `{"ok": true}` (sonuç `sync` olayıyla)

## 5. Klasörler ve sayılar

### `GET /api/folders`
```json
{
  "folders": [
    {"id": 1, "account_id": 1, "path": "INBOX", "name": "Gelen Kutusu", "role": "inbox", "synced": true, "total": 32, "unread": 16}
  ],
  "counts": {
    "inbox": {"important": 7, "invoice": 4, "newsletter": 3, "notification": 5},
    "screener": 3, "snoozed": 1, "starred": 1, "outbox": 1, "drafts": 1, "unread": 19
  }
}
```
`counts.unread` (v0.2): gelen kutusundaki toplam okunmamış konuşma (değişince `unread` olayı gelir). `counts.badge` (v0.6): **simge ve sekme rozetinin tek kaynağı** (değişince `badge` olayı): gelen kutusundaki okunmamış konuşmalar, `badge_scope` `important` ise yalnız Önemli, `inbox` ise hepsi, `off` ise 0; spam, çöp, arşiv, ertelenmiş, onay bekleyen, engellenmiş ve sessize alınmış konuşma hiç sayılmaz. Gmail hesabında "Tüm Postalar" (`role: "archive"`) yalnız başka klasörde olmayan postaları sayar; etiket klasörleri `synced: false` gelir ve içerikleri indirilmez. `counts.inbox`: sekme başına **okunmamış konuşma** sayısı (olmayan sekme anahtarı 0 sayılır). `screener`: onay bekleyen gönderici sayısı. `outbox`: kuyruktaki + başarısız gönderimler. `name` sunucudaki addır; rolü olan klasörlerin adını arayüz kendi dilinde göstermelidir.

### `POST /api/folders/:id/older` - daha eski postaları indir
İstek: `{"count": 500}` (isteğe bağlı; varsayılan `sync_limit` ayarı). Yanıt: `{"loaded": 120}` (0 = daha eski posta yok). İlk eşitleme klasör başına son `sync_limit` (500) postayı alır; liste sonuna gelindiğinde "daha eskileri getir" düğmesi bunu çağırır.

## 6. Konuşma listesi ve arama

### `GET /api/threads`
| Parametre | Değer |
|---|---|
| `box` | `inbox` (varsayılan), `starred`, `snoozed`, `screener`, `all`, `sent`, `drafts`, `archive`, `trash`, `spam`, `folder` |
| `folder_id` | `box=folder` iken klasör id'si |
| `account_id` | Yoksa **birleşik** (tüm hesaplar) |
| `tab` | Yalnız `box=inbox` iken kategori süzgeci (`important` ...). Yoksa tüm sekmeler |
| `q` | Arama (aşağıda). Her kutuyla birleşir; "her yerde ara" için `box=all` |
| `limit` | 1-200, varsayılan 50 (kesirli değer aşağı yuvarlanır) |
| `cursor` | Önceki yanıtın `next_cursor` değeri |

Yanıt:
```json
{
  "threads": [
    {"id": 20, "account_id": 2, "subject": "Q4 raporu taslağı",
     "snippet": "Deniz, sunum perşembe sabahı. Yarın öğlene kadar son onayını verebilir misin? ...",
     "participants": [{"name": "Selin Aydın", "email": "selin@sirket.example.com"}, {"name": "Deniz Yılmaz", "email": "deniz.yilmaz@example.org"}],
     "count": 4, "unread": true, "flagged": false, "has_attachments": true,
     "date": 1796667497000, "sort_date": 1796667497000,
     "category": "important", "needs_reply": true,
     "snoozed_until": null, "woke": false, "folder_roles": ["inbox", "sent"],
     "muted": false, "reminded": false, "otp": null, "vip": false}
  ],
  "next_cursor": "1796401690000:19"
}
```
- Sıra: en yeni üstte (`sort_date`; ertelemeden dönenler dönüş anına göre başa gelir ve `woke: true` taşır).
- `next_cursor` `null` ise son sayfadır. Sonsuz kaydırmada aynı parametreler + `cursor` ile çağırın.
- `needs_reply`: "yanıt bekliyor" işareti: son gelen posta Önemli; bir kişiden (otomatik/no-reply/bülten başlıklı ya da rol adresi, ör. `satis@`, `destek@`, `bilgi@`, `siparis@` değil); kullanıcı **Kime**'de (yalnız Bilgi'de değil); takvim daveti değil (`Davet:`/`Invitation:` konusu ya da `.ics` eki); alıntı dışı metinde gerçek soru/istek var (bağlantılardaki `?` sayılmaz; "lütfen", "could you" gibi istekler sayılır); yanıtlanmamış ve konuşmada son postayı kullanıcı yazmamış. AI sınıflandırması bu işareti yalnız bu koşulları sağlayan postaya koyabilir; Bugün özetinde `kind: "waiting"` de yalnız böyle postada çıkar. `count`: konuşmadaki posta sayısı. `folder_roles`: konuşmanın postalarının bulunduğu klasör rolleri.
- v0.2 alanları: `otp` → `null` ya da `{"code": "482913", "message_id": 58, "date": 1796660890000}`: konuşmadaki en yeni doğrulama kodu (yerelde, AI'sız algılanır). Satırda "Kodu kopyala" düğmesi gösterin (`navigator.clipboard.writeText(code)`); eski kodu (ör. `date` 1 saatten eski) göstermemek arayüzün kararıdır. `muted`: konuşma sessize alınmış (§17.3). `reminded`: "yanıt gelmedi" hatırlatması doldu; konuşma gelen kutusunda en başta durur ("Yanıt gelmedi" rozeti; kapatmak için §17.6).
- `vip` (v0.7): konuşmada önemli göndericiden (`vip_senders`, §12) posta var. Satırda yıldız/rozet için.
- `box=inbox` ertelenmiş, onay bekleyen (screener) ve reddedilmiş göndericilerin postalarını **içermez**. `box=all` çöp ve spam dışındaki her şeydir.
- Yerel taslaklar ayrı uçtadır (`/api/drafts`); `box=drafts` yalnız sunucudaki Taslaklar klasörünü gösterir.

### Arama sözdizimi (`q`)
Boşlukla ayrılan her parça VE ile birleşir. Düz sözcükler gönderen, konu ve gövdede **önek** olarak aranır (SQLite FTS5; büyük/küçük harf ve aksan duyarsız). Tırnak içi ifade tek parça sayılır.

| Süzgeç | Anlamı |
|---|---|
| `from:elif`, `to:can`, `subject:fatura`, `subject:"q4 raporu"` | Alanda geçen metin |
| `has:attachment` (ya da `has:ek`) | Eki olanlar |
| `is:unread`, `is:read`, `is:starred` (Türkçe: `okunmamış`, `okunmuş`, `yıldızlı`) | Durum |
| `is:vip` (ya da `is:önemli`, v0.7) | Önemli göndericilerden (`vip_senders`) gelenler |
| `in:inbox` / `sent` / `drafts` / `archive` / `trash` / `spam` | Klasör rolü |
| `category:invoice` | Kategori |
| `after:2026-12-01`, `before:2026-12-31` | Tarih (yerel gün). v0.6: `bugün`/`today`, `dün`/`yesterday`, `hafta`/`week` (yerel gün başı; `hafta` = 7 gün önce). Örnek: `after:hafta`, `before:bugün` |
| `in:"Okul/Duyurular"`, `in:Duyurular` (v0.6) | Rol değilse klasör yolu ya da adı (tam eşleşme, büyük/küçük harf duyarsız) |

v0.6:
- **Tırnaklı ifade** (`"son ödeme"`) sözcük sırasıyla **tam** aranır (önek değil); tırnaksız sözcükler önek olarak.
- **Türkçe eşdeğerlik:** düz sözcüklerde ve `from:`/`to:`/`subject:`/`in:` değerlerinde `ı`=`i`=`I`=`İ`; `from:` vb. alanlarda `Ç/Ğ/Ö/Ş/Ü` büyük-küçük eşittir. FTS ayrıca aksan duyarsızdır (`cagri` = `Çağrı`).
- Yeni gelen posta eşitlemede yazıldığı anda arama dizinindedir (ayrı dizinleme adımı yok).
- `category:school` (Okul sekmesi) de geçerlidir.

Örnek: `GET /api/threads?box=all&q=from%3Asepetim%20has%3Aattachment%20fatura`

### `GET /api/search` (v0.6)
`/api/threads` ile aynı parametreler (varsayılan `box=all`) + `sort`: `date` (varsayılan, en yeni üstte) ya da `relevance` (bm25: konu ve gönderen eşleşmesi gövdeden ağır basar; metin parçası yoksa tarih sırası). Geçersiz `sort` → `400`.
```json
{"threads": [<liste öğesi>], "next_cursor": "r50", "sort": "relevance",
 "filters": [{"key": "from", "value": "elif"}, {"key": "after", "value": "hafta"}], "terms": ["kapora", "son ödeme"]}
```
- `filters`: uygulanan süzgeçler (yazıldığı gibi); tanınmayan ya da geçersiz süzgeç (`in:` hariç; ör. `after:yarın`) metin parçası sayılır ve `terms`'te görünür. Arayüz bunları "süzgeç çipi" olarak gösterebilir.
- `sort=relevance` iken `next_cursor` `r<sayı>` biçimindedir (kaydırma); aynı parametrelerle `cursor` olarak geri verin.

## 7. Konuşma ayrıntısı ve e-posta HTML'ini güvenli gösterme

### `GET /api/threads/:id`
Parametre: `images=1` → bu görüntülemede uzak görseller vekil üzerinden açılır (kullanıcı "Görselleri göster"e bastığında yeniden çağırın).

```json
{
  "thread": {"id": 19, "...": "liste öğesiyle aynı alanlar"},
  "auto_summary": false,
  "messages": [
    {"id": 25, "account_id": 1, "folder_id": 1, "folder_role": "inbox", "msgid": "<demo-foto@example.com>",
     "from": {"name": "Mehmet Öz", "email": "mehmet@example.net"},
     "to": [{"name": "Deniz Yılmaz", "email": "deniz@example.com"}], "cc": [], "reply_to": [],
     "subject": "Geçen haftaki fotoğraflar", "date": 1796401690000,
     "seen": true, "flagged": false, "answered": false,
     "text": "Fotoğraflar ekte, en güzeli ilki bence.",
     "html_view": "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'\">...",
     "remote_images": 0, "trackers": 0, "images_shown": false,
     "attachments": [
       {"id": 3, "filename": "kapak.png", "mime": "image/png", "size": 70, "inline": true, "url": "/api/attachments/3"},
       {"id": 4, "filename": "sahil-1.png", "mime": "image/png", "size": 70, "inline": false, "url": "/api/attachments/4", "state": "ready"}
     ],
     "otp": null, "warning": null, "calendar": null, "eml_url": "/api/messages/25/eml",
     "list_unsubscribe": null,
     "category": "important", "category_source": "rule", "needs_reply": false,
     "snoozed_until": null, "screen": null, "sender_status": "accepted"}
  ]
}
```
Postalar eskiden yeniye sıralıdır. Çöp/spam'deki postalar, konuşmanın başka klasörde postası varsa gösterilmez.

| Alan | Açıklama |
|---|---|
| `text` | Düz metin gövde (HTML'siz postada ya da yedek olarak) |
| `html_view` | Sunucunun **yeniden yazdığı**, kendi CSP'sini taşıyan tam HTML belgesi; posta HTML'siz ise `null`. Ham HTML API'den hiç dönmez |
| `remote_images` | Postadaki uzak görsel/kaynak sayısı (engellenmiş olanlar dahil) |
| `trackers` | Bunlardan izleme pikseli olduğu düşünülenler; "N izleyici engellendi" rozeti için |
| `images_shown` | Bu yanıtta uzak görseller açık mı (`images=1` ya da gönderici "hep göster") |
| `attachments[].inline` | `true` ise posta gövdesine gömülü görsel (cid); ek listesinde göstermeyin |
| `list_unsubscribe` | `null` ya da `{"one_click": true, "url": "https://...", "mailto": {"to", "subject", "body"} \| null}` (bkz. §11) |
| `category_source` | `rule` (kural tabanlı), `ai`, `user` (elle), `user_rule` (kullanıcı kuralı) |
| `screen` | `null`, `pending` (onay bekliyor) ya da `blocked` |
| `sender_status` | Göndericinin screener durumu: `accepted`, `blocked` ya da `null` |
| `attachments[].state` (v0.2) | `ready` (içerik yerelde) ya da `remote` (büyük ek henüz indirilmedi; `size` tahminidir). Bkz. aşağıda "Büyük ekler" |
| `otp` (v0.2) | Bu postadaki doğrulama kodu (`"482913"`) ya da `null` |
| `warning` (v0.2) | `null` ya da sahtecilik uyarısı; bkz. aşağıda "Güvenlik uyarısı" |
| `calendar` (v0.2) | `null` ya da postadaki ilk `.ics` ekinin özeti; bkz. aşağıda "Takvim daveti" |
| `eml_url` (v0.2) | Postayı `.eml` olarak indirme adresi (§17.7) |

#### Güvenlik uyarısı (`warning`, v0.2)
```json
{"level": "danger", "reasons": ["dmarc_fail", "brand_mismatch"], "claimed": "paypal"}
```
AI gerektirmez. `warning` doluysa konuşmada postanın üstünde açık bir uyarı şeridi gösterin; `level`: `danger` (kırmızı) ya da `warning` (sarı). `reasons` (arayüz yerelleştirir):

| Neden | Anlamı |
|---|---|
| `dmarc_fail` | Alıcı sunucu, postanın göründüğü alan adından gelmediğini saptadı (DMARC başarısız) |
| `spf_fail` / `dkim_fail` | DMARC sonucu yok; SPF ya da DKIM açıkça başarısız ve diğeri de geçmemiş |
| `brand_mismatch` | Görünen ad bilinen bir kurumla başlıyor (`claimed`), adres o kurumun alan adından değil |
| `name_address_mismatch` | Görünen adın içinde başka bir alan adına ait e-posta adresi yazıyor |

Kullanıcının kendi adresinden geliyormuş gibi görünen **gelen** postada da kimlik denetimi yapılır (`dmarc_fail` vb.); yalnız Gönderilenler/Taslaklar'daki postalarda `warning` hep `null`'dır. Sınırlar: yalnız postadaki **en üstteki** `Authentication-Results` başlığına güvenilir (onu alıcı posta sunucusu ekler; gönderenin eklediği sahte başlık altta kalır ve okunmaz). Sağlayıcı bu başlığı hiç eklemiyorsa kimlik denetimi uyarısı üretilemez. `softfail`, `neutral`, `none` uyarı değildir. Marka denetimi küçük bir yerleşik listeyle ve kayıtlı alan adına (son iki etiket; `com.tr`, `co.uk` gibi eklerde üç) bakarak yapılır. Uyarı yoksa "güvenli" rozeti **göstermeyin**: uyarının olmaması postanın güvenli olduğunu kanıtlamaz.

#### Takvim daveti (`calendar`, v0.2)
```json
{"summary": "Ürün yol haritası toplantısı", "location": "Toplantı odası 2 (3. kat)",
 "start": {"date": "2026-12-11", "time": "11:00", "all_day": false, "utc": true, "tzid": null, "epoch": 1796986800000},
 "end": {"date": "2026-12-11", "time": "12:00", "all_day": false, "utc": true, "tzid": null, "epoch": 1796990400000},
 "organizer": {"name": "Selin Aydın", "email": "selin@sirket.example.com"}, "attendees": 2,
 "attendee_list": [{"name": "Deniz", "email": "deniz@example.com", "status": "needs-action"}, {"name": "", "email": "can@example.net", "status": "accepted"}],
 "uid": "abc-123@takvim.example.com", "sequence": 0, "recurrence_id": null, "method": "REQUEST", "cancelled": false}
```
`start.utc: true` ise `epoch` kesin andır: kullanıcının saat dilimine çevirip gösterin. `utc: false` ise `date`/`time` etkinliğin kendi yerel saatidir (`tzid` doluysa yanına yazın, ör. "14:00 (Europe/Istanbul)"); sunucu saat dilimi çevirmez. Tüm gün etkinlikte yalnız `{"date", "all_day": true}` gelir. `end`, `location`, `organizer` `null` olabilir. `cancelled: true` ise "İptal edildi" yazın. v0.7: `attendee_list` katılımcılar (en çok 50; `attendees` toplam sayıdır), `status` davetteki yanıt durumu (`needs-action`, `accepted`, `tentative`, `declined`, küçük harf; davet gönderildiği andaki durumdur, sonradan güncellenmez). `uid` (yoksa `null`) ve `sequence` (yoksa 0) yanıt için. `recurrence_id` (v0.7): yinelenen toplantının tek örneğine davetse `{"value": "20261227T100000", "tzid": "Europe/Istanbul" | null, "value_type": "DATE" | "DATE-TIME" | null}`, değilse `null`; yanıt yalnız o örneğe gider ("bu örnek" diye gösterilebilir). Yinelenen etkinliklerde yalnız ilk tarih gelir.

##### `POST /api/calendar/respond` - davete yanıt (v0.7)
İstek: `{"message_id": 25, "response": "accepted" | "tentative" | "declined"}`. Yalnız kullanıcı düğmeye basınca çağrılır. Düğmeleri `calendar.method === "REQUEST"`, `cancelled: false`, `uid` ve `organizer.email` doluyken gösterin.
Yanıt: `{"ok": true, "response": "accepted", "outbox_id": 9, "to": "selin@sirket.example.com", "subject": "Kabul edildi: Ürün yol haritası toplantısı", "send_at": 1796671700683}`.
Düzenleyene (`organizer`) `METHOD:REPLY` içeren `invite.ics` ekli (`text/calendar; method=REPLY`; kuyruk/taslakta `attachment_files[].mime` da böyle görünür) bir posta, olağan geri alma süresiyle (§9 `undo_send_seconds`) kuyruğa girer; "Geri al" için `DELETE /api/outbox/:id` (taslağa döner). Konu `language` ayarı `en` ise İngilizce (`Accepted`/`Tentative`/`Declined`), değilse Türkçe (`Kabul edildi`/`Belki`/`Reddedildi`). Gidince asıl posta `answered` olur. Kullanıcının takvimine etkinlik eklenmez (Kumru takvim tutmaz). Hatalar: `400 bad_request` (`response` bu üç metinden biri değil), `404 not_found`, `400 no_invite` (postada yanıtlanabilir davet yok: `.ics` yok/indirilmemiş, `METHOD:REQUEST` değil, iptal edilmiş, `UID` ya da düzenleyen yok).

#### Büyük ekler (tembel indirme, v0.2)
`attachment_lazy_bytes` ayarından (varsayılan 1 MB) büyük ekler ilk eşitlemede indirilmez; ek nesnesi `state: "remote"` ile gelir. Kullanıcı eki açınca/indirince `GET /api/attachments/:id` eki posta sunucusundan çeker, yerelde saklar ve döndürür (sonraki isteklerde hazırdır). İndirme sürerken `attachment` olayları yayılır (§3). Hatalar: `409 attachment_unavailable` (posta az önce taşındı, eşitlemeden sonra yeniden deneyin), `502 attachment_download_failed` (sunucuya ulaşılamadı ya da ek sunucudan silinmiş). `state: "remote"` olan gömülü görseller (`inline: true`) `html_view` içinde gösterilmez. İletilen (`forward_attachment_ids`) uzak ekler gönderim sırasında kendiliğinden indirilir.

Konuşma açılınca okundu yapmak için arayüz `POST /api/actions {"action": "read", ...}` çağırmalıdır; sunucu kendiliğinden işaretlemez. Okundu bilgisi (read receipt) hiçbir zaman gönderilmez.

#### Otomatik özet (`auto_summary`, v0.6)
`true` ise arayüz konuşma açılınca `POST /api/ai/summary`'yi kendiliğinden çağırıp özeti açık gösterir. Koşul: AI ayarlı ve `ai_enabled`, `ai_features.summary` ve `ai_features.auto_summary` açık, konuşmanın sekmesi `school` ve en az bir postası 1500 karakterden uzun.

### E-posta HTML'i NASIL gösterilir (zorunlu kurallar)

```html
<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>
```
```js
frame.srcdoc = message.html_view;   // innerHTML, document.write ya da blob/URL ile ASLA değil
```
1. `sandbox` içinde **`allow-scripts` ve `allow-same-origin` asla bulunmaz**. Yukarıdaki iki değer yalnız bağlantıların yeni sekmede (sandbox'sız, normal sayfa olarak) açılmasını sağlar; `html_view` içinde `<base target="_blank">` hazırdır.
2. `html_view` başka hiçbir yere basılmaz (liste satırı, önizleme, `innerHTML`). Liste için `snippet`, düz gösterim için `text` kullanın ve bunları `textContent` ile basın.
3. `html_view` içinde sunucu şunları zaten yapmıştır: `<script>`, `<iframe>`, `<object>`, `<embed>`, `<link>`, `<svg>`, `<math>`, `<base>`, `on*` öznitelikleri, `javascript:` bağlantıları ve `meta refresh` silinir; uzak `src`/`srcset`/`background`/CSS `url()` kaldırılır (yerine `data-kumru-blocked` özniteliği kalır); `cid:` görseller `data:` olarak gömülür; belgeye `Content-Security-Policy: default-src 'none'; img-src data: [vekil]; style-src 'unsafe-inline'; font-src data:; form-action 'none'` eklenir. Asıl güvence sandbox + CSP'dir; yeniden yazma ek katmandır.
4. Uzak görseller **varsayılan kapalıdır**. `remote_images > 0 && !images_shown` ise "Görselleri göster" ve "Bu göndericiden hep göster" düğmeleri gösterin:
   - bir kerelik: `GET /api/threads/:id?images=1` → dönen `html_view` görselleri `http://<host>/img?u=...&s=...` vekil adresleriyle içerir;
   - kalıcı: `POST /api/senders/images` (§11).
5. iframe yüksekliği: sandbox yüzünden içerik ölçülemez (`contentDocument` erişilemez). Sabit/kaydırılabilir yükseklik ya da kullanıcı tarafından büyütülebilir alan kullanın.
6. Sunucu, arayüz sayfasına şu CSP'yi gönderir; arayüz buna uymalıdır (satır içi `<script>` ve `eval` yok, dış kaynak yok):
   `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
   (Bu düzen Chromium'da doğrulandı: `srcdoc` iframe'i stilleri ve vekil görsellerini gösteriyor.)
7. Koyu tema: `html_view` açık renk şemasıyla (`color-scheme: light`) gelir; koyu temada iframe'i açık zeminli bir "kâğıt" olarak gösterin.

### `GET /api/attachments/:id` - ek indir
Her zaman `Content-Disposition: attachment`, `Content-Type: application/octet-stream`, `X-Content-Type-Options: nosniff` ile döner; tarayıcıda açılmaz. `<a href="/api/attachments/4" download>` yeterlidir.

### `GET /img?u=<url>&s=<imza>` - görsel vekili
Yalnız `html_view` içindeki hazır adreslerle kullanılır; arayüz bu adresi kendisi kuramaz (imza sunucu anahtarıyla üretilir, çerez gerekmez). Vekil özel/yerel ağ adreslerine ve oraya yönlendirmelere gitmez (`403 blocked_address`), yalnız `image/png|jpeg|gif|webp|avif|bmp|x-icon` döndürür, SVG'yi reddeder (`415 not_an_image`). Demo modunda ağa çıkmadan yer tutucu görsel döner.

## 8. Eylemler ve geri alma

### `POST /api/actions`
```json
{"action": "archive", "thread_ids": [20, 49]}
```
`thread_ids` ve/veya `message_ids` verilir (konuşmanın tüm postaları ya da tek posta). **Toplu işlem (v0.2):** tek istekte birden çok konuşma verilir; yanıt tek `undo_token` taşır ve "Geri al" hepsini birlikte geri alır. Her dizi en çok **1000** kimlik içerebilir (`400 too_many_ids`); kimlikler tam sayı olmalıdır. Toplu erteleme `POST /api/snooze`, toplu kategori `POST /api/categorize`, toplu sessize alma `POST /api/threads/mute` ile aynı biçimde çalışır.

| `action` | Etki |
|---|---|
| `read` / `unread` | Okundu bayrağı (sunucuda da) |
| `star` / `unstar` | Yıldız (sunucuda da) |
| `archive` | Gelen kutusundakileri Arşiv'e taşır. Gmail'de: Gelen Kutusu etiketi kalkar, posta "Tüm Postalar"da kalır |
| `trash` | Çöp'e taşır (kalıcı silme yoktur). Gmail'de de Çöp klasörüne taşınır (30 gün sonra Gmail siler) |
| `spam` / `not_spam` | Spam'e taşır / gelen kutusuna geri alır |
| `inbox` | Gelen kutusuna taşır (arşivden çıkar) |
| `move` | `"folder_id": 7` klasörüne taşır (aynı hesabın klasörü olmalı) |

**Listenin tamamını seç (v0.7):** kimlik yerine `query` verilebilir: `{"action": "read", "query": {"box": "inbox", "tab": "newsletter"}}`. `query` alanları `GET /api/threads` parametreleriyle aynıdır (`box`, `tab`, `folder_id`, `account_id`, `q`); eşleşen konuşmalardan en çok 1000'i işlenir. Yanıt olağan yanıta ek olarak `"more": true | false` ve `"next_cursor": "..." | null` taşır; `more: true` ise kalanlar için aynı istek `"cursor": <next_cursor>` eklenerek yeniden gönderilir. İmleç liste sırasındaki konumdur: eylem konuşmaları listeden düşürse de (arşiv) düşürmese de (okundu, yıldız) kalanlara ilerler, aynı konuşmalar yeniden seçilmez. Her çağrı kendi `undo_token`'ını döner. `move` için hedef üst düzeyde `folder_id` ile verilir (`query.folder_id` kaynak klasördür): `{"action": "move", "query": {"box": "inbox", "tab": "newsletter"}, "folder_id": 7}`. Eşleşen yoksa `{"ok": true, "affected": 0, "undo_token": null, "more": false, "next_cursor": null}`. `query` ile `thread_ids`/`message_ids` birlikte verilirse, `query` nesne değilse, `cursor` metin değilse ya da `box` geçersizse `400`.

Yanıt:
```json
{"ok": true, "affected": 4, "undo_token": "Qm9ZcHhMa2Fz"}
```
İşlem önce posta sunucusunda, sonra yerelde uygulanır; sunucu hata verirse yerel durum değişmez ve hata döner. Ardından `mail` olayı yayılır.

### `POST /api/undo`
İstek: `{"token": "Qm9ZcHhMa2Fz"}` → `{"ok": true}`. Belirteç tek kullanımlıktır, 30 dakika (ve son 100 işlem) saklanır; yoksa `404 not_found`. **Her eylem ve erteleme yanıtı `undo_token` taşır**; arayüz her yıkıcı işlemden sonra "Geri al" bildirimi göstermeli ve `z` kısayolunu son belirtece bağlamalıdır.

### `POST /api/categorize` - sekmeyi elle değiştir
İstek: `{"thread_ids": [20], "category": "other"}` → `{"ok": true, "undo_token": "..."}` (v0.2: geri alınabilir; en çok 1000 konuşma). `category_source` `user` olur; AI ve kurallar bunu bir daha ezmez.

## 9. Yazma, taslak, ek, gönderim kuyruğu

### `GET /api/compose/prefill?mode=reply|reply_all|forward&message_id=25&tz=-180`
Yazma penceresini dolduracak alanları döner. `tz`: tarayıcının `new Date().getTimezoneOffset()` değeri (dakika; Türkiye için `-180`). Alıntı başlığındaki saat buna göre yazılır; **arayüz her çağrıda göndermelidir**. Verilmezse saat UTC'dir ve yanında `UTC` yazar.

```json
{"account_id": 1, "to": [{"name": "Elif Kaya", "email": "elif@example.net"}], "cc": [], "bcc": [],
 "subject": "Re: Cumartesi kahvaltı?",
 "text": "\n\n2026-12-07 17:34, Elif Kaya <elif@example.net>:\n> Selam Deniz,\n> ...",
 "reply_to_message_id": 62, "signature": "Deniz", "quoted_date": 1796664840000}
```
`quoted_date`: alıntılanan postanın tarihi (epoch ms; arayüz başlığı kendi biçimiyle yazmak isterse). `forward` kipinde `reply_to_message_id` yoktur; onun yerine `"forward_attachment_ids": [4, 5]` ve gösterim için `"forward_attachments": [{"id": 4, "filename": "sahil-1.png", "size": 70}]` gelir. `signature` gövdeye eklenmemiştir; arayüz alıntının üstüne yerleştirir. Yeni posta için prefill çağrılmaz.

### Yazma gövdesi (taslak ve gönderimde ortak)
```json
{"account_id": 1,
 "to": ["Elif Kaya <elif@example.net>", {"name": "", "email": "can@example.net"}],
 "cc": [], "bcc": [],
 "subject": "Re: Cumartesi kahvaltı?",
 "text": "Olur, 10 uygun.",
 "reply_to_message_id": 62,
 "attachments": [3],
 "forward_attachment_ids": [4, 5]}
```
Adresler metin (`"Ad <adres>"`, virgülle birden çok) ya da nesne olabilir. `attachments`: yükleme id'leri. `reply_to_message_id` verilirse `In-Reply-To`/`References` başlıklarını sunucu kurar ve posta gidince asıl posta `answered` olur. Gövde düz metindir (`text`); isteğe bağlı `html` alanı da kabul edilir ama v0.1 arayüzü düz metin yazmalıdır.

### Taslaklar (yalnız yerelde saklanır)
- `GET /api/drafts` → `{"drafts": [{"id": 1, "updated_at": 1796671690683, "account_id": 1, "to": [...], "subject": "Hediye fikri", "text": "..."}]}` (kaydedilen gövde aynen döner; ek olarak `"attachment_files": [{"id": 3, "filename": "rapor.pdf", "size": 48213, "mime": "application/pdf"}]` gelir: `attachments` içindeki yüklemelerin adı/boyutu/türü. Salt okunurdur; kaydederken gönderilmesi gerekmez, gönderilirse yok sayılır)
- `POST /api/drafts` (yazma gövdesi; her alan isteğe bağlı) → `{"id": 2}`
- `PUT /api/drafts/:id` (gövdenin tamamı) → `{"id": 2}`
- `DELETE /api/drafts/:id` → `{"ok": true}`

Kendiliğinden kayıt: arayüz yazarken ~2 saniyelik gecikmeyle `POST` (ilk kez) sonra `PUT` çağırmalıdır.

### Ek yükleme
- `POST /api/uploads?filename=rapor.pdf` - gövde **dosyanın ham baytları**, `Content-Type` dosyanın türü (multipart değil). En çok 25 MB.
  Yanıt: `{"id": 3, "filename": "rapor.pdf", "size": 48213, "mime": "application/pdf"}`
- `DELETE /api/uploads/:id` → `{"ok": true}` (ekten vazgeçilince)

Yükleme, onu kullanan son posta gönderilene kadar saklanır (aynı ek birden çok taslakta/kuyruk kaydında kullanılabilir).

### `POST /api/send` - kuyruğa al
İstek: yazma gövdesi + isteğe bağlı `"send_at": 1796736490498` (zamanla) ve `"draft_id": 2` (gönderilince silinecek taslak).
Yanıt:
```json
{"id": 5, "send_at": 1796671700683, "status": "queued"}
```
- `send_at` verilmezse posta `undo_send_seconds` (varsayılan 10) saniye yerel kuyrukta bekler: arayüz bu süre boyunca "Gönderiliyor... Geri al" bildirimi gösterir.
- `"remind_days": 3` (v0.2, 1-60): "3 gün içinde yanıt gelmezse hatırlat". Posta gidince hatırlatma kurulur; süre dolduğunda konuşmaya karşı taraftan posta gelmemişse konuşma gelen kutusunun başına döner (`reminded: true`, `reminder` olayı). Bkz. §17.6.
- `send_at` verilirse "sonra gönder"dir; o ana kadar kuyrukta kalır (süreç kapanıp açılsa da).
- En az bir alıcı gerekir; geçersiz adres `400 bad_address`.
- Gönderim sonucu `outbox` olayıyla gelir (`sent` ya da `failed`). Gönderilen posta Gönderilenler'e düşer (demo modunda yalnız yerel Gönderilenler'e). Gmail hesabında kopyayı Gmail kendisi koyar; Kumru ikinci kopya yazmaz, posta listede bir sonraki eşitlemeyle (saniyeler içinde, `mail` olayıyla) görünür.

### Gönderim kuyruğu
- `GET /api/outbox` → `{"outbox": [{"id": 1, "account_id": 2, "send_at": 1796736490498, "status": "queued", "error": null, "to": [{"name": "", "email": "burak@sirket.example.com"}], "subject": "Haftalık durum özeti", "attachment_files": []}]}`
  `status`: `queued`, `sending`, `failed`. `failed` iken `error` nedeni taşır; arayüz şu üç değeri tanıyıp açıklamalı, diğerlerini (SMTP sunucusunun hata metni) olduğu gibi göstermelidir:
  - `rejected: a@example.net, b@example.net` - **kısmi teslim**: posta diğer alıcılara gitti, sunucu bu adresleri reddetti. Kayıttaki `to` artık yalnız reddedilen alıcılardır; "yeniden dene" yalnız onlara gönderir, vazgeçmek için `DELETE` (taslağa döner).
  - `attachment_missing` - eklerden biri silinmiş; posta hiç gönderilmedi. `DELETE` ile taslağa alıp eki yeniden ekletin.
  - `interrupted` - süreç gönderim sırasında kapandı; posta gitmiş olabilir, yeniden denemeden önce kullanıcıya sorun.
- `DELETE /api/outbox/:id` - **gönderimi geri al / zamanlamayı iptal et**. Posta taslağa döner: `{"ok": true, "draft_id": 7}` (taslak `GET /api/drafts` içinde `attachment_files` ile birlikte gelir). Gönderilmiş ya da gönderilmekteyse `409 too_late`.
- `POST /api/outbox/:id/retry` - başarısız gönderimi yeniden dene → `{"ok": true}`

### `GET /api/contacts?q=eli&limit=8` - alıcı önerisi
Alıcı kutusuna yazarken öneri için. Önce kullanıcının kendisinin posta yazdığı adresler, ardından yalnız ona yazmış gerçek kişiler; her grupta sık ve yakın zamanda yazışılan önce. `q` ad ya da adreste geçen metin (büyük/küçük harf duyarsız; boşsa en sık yazışılanlar), `limit` 1-20 (varsayılan 8). Otomatik göndericiler (bülten, bildirim, fatura), onay bekleyen/reddedilmiş göndericiler, spam ve çöp klasöründeki postaların göndericileri ve kullanıcının kendi adresleri dönmez.
```json
{"contacts": [{"name": "Elif Kaya", "email": "elif@example.net"}]}
```

### `GET /api/contacts/:email` - kişi kartı (v0.7)
Adres URL kodlanır (`/api/contacts/elif%40example.net`); büyük/küçük harf duyarsız.
```json
{"contact": {"email": "elif@example.net", "name": "Elif Kaya", "vip": false, "sender_status": null, "images": false,
  "received": 12, "sent": 4, "first_date": 1790000000000, "last_received": 1796671690683, "last_sent": 1796600000000}}
```
`received`: bu adresten gelen posta (çöp/spam hariç; Gmail etiket kopyaları bir sayılır). `sent`: Gönderilenler'deki, Kime/Bilgi'de bu adres olan posta. `name`: en son postadaki görünen ad (yoksa `""`). `sender_status`: postadaki alanla aynı (`accepted`, `blocked` ya da `null`). `images`: "görselleri hep göster" (§11). `vip`: `vip_senders` içinde mi (değiştirmek için `PATCH /api/settings`). Tarihler yoksa `null`. Hiç postası ve kaydı olmayan adres `404 not_found`. Yazışmaların listesi için `GET /api/search?q=from:<adres>`.

## 10. Erteleme (snooze)

### `POST /api/snooze`
İstek: `{"thread_ids": [49], "until": 1796758090000}` → `{"ok": true, "undo_token": "..."}`. `until` gelecekte olmalıdır; `null` ertelemeyi kaldırır. Yalnız gelen kutusundaki postalar ertelenir, erteleme yereldir (sunucuya yazılmaz). Zamanı gelince konuşma gelen kutusunun başına döner, `woke: true` olur ve `snooze` olayı yayılır. Ertelenenler: `GET /api/threads?box=snoozed`.

## 11. Screener, görsel izni, abonelikten çıkma

### Screener (ilk kez yazan göndericiler)
`screener` ayarı açıkken daha önce yazışılmamış bir göndericinin postası gelen kutusuna girmez, "Onay bekleyenler"e düşer. Varsayılan **kapalıdır**; ilk kurulumda arayüz sorar ve `PATCH /api/settings {"screener": true|false, "screener_asked": true}` yazar (`screener_asked: false` ise sorulmamıştır). Açıldığı andan önceki postalar etkilenmez.

- `GET /api/screener` → gönderici başına bir satır:
  ```json
  {"senders": [{"email": "satis@firsat.example.net", "name": "Fırsat Dijital", "count": 1, "latest_date": 1796635690000, "latest_subject": "İşletmeniz için özel SEO teklifi"}],
   "blocked": ["spamci@example.org"]}
  ```
  Bu göndericilerin postaları: `GET /api/threads?box=screener`. `blocked`: reddedilmiş adresler (ayarlarda "reddedilenler" listesi için).
- `POST /api/screener` - İstek: `{"email": "satis@firsat.example.net", "decision": "accept" | "block" | "pending"}` → `{"ok": true}`.
  `accept`: bekleyen postaları gelen kutusuna girer, gönderici bundan sonra doğrudan gelir. `block`: bu göndericinin şimdiki ve gelecekteki postaları gelen kutusuna, `box=all` listesine ve aramaya hiç girmez (silinmez; yalnız `box=folder` klasör görünümünde durur). Karar göndericinin bütün postalarına uygulanır ve her zaman değiştirilebilir: `accept` ↔ `block` doğrudan geçer; **`pending` kararı geri alır** (gönderici yeniden "Onay bekleyenler"e düşer). "Geri al" bildirimi için karardan sonra aynı adresle `pending` gönderin.

Demo modunda screener açık gelir ve 3 gönderici onay bekler.

### `POST /api/senders/images` - "bu göndericiden görselleri hep göster"
İstek: `{"email": "bulten@teknoloji.example.org", "show_images": true}` → `{"ok": true}`. Sonraki `GET /api/threads/:id` yanıtlarında o göndericinin postaları `images_shown: true` gelir.

### `POST /api/unsubscribe` - abonelikten çık
Yalnız kullanıcı düğmeye basınca çağrılır; sunucu kendiliğinden istek atmaz. `message.list_unsubscribe` alanına göre:

| Durum | Arayüz |
|---|---|
| `one_click: true` | Onay sor → `{"message_id": 44, "method": "one_click"}`. Sunucu RFC 8058 POST'unu atar. Yanıt: `{"ok": true, "method": "one_click", "status": 200}` (`ok: false` ise liste sunucusu reddetti; `url`'i yeni sekmede açmayı önerin) |
| `mailto` var | Onay sor (alıcıyı gösterin) → `{"message_id": 44, "method": "mailto"}`. Yanıt: `{"ok": true, "method": "mailto", "outbox_id": 9, "to": "cik@liste.example.com", "subject": "unsubscribe", "send_at": 1796671700683}`. Posta olağan geri alma süresiyle kuyruğa girer; "Geri al" için `DELETE /api/outbox/9`. Gövde her zaman sabit `unsubscribe` metnidir; gönderenin önerdiği gövde kullanılmaz |
| yalnız `url` | Sunucuya çağrı yok; arayüz `url`'i kullanıcının tıklamasıyla yeni sekmede açar (`rel="noopener noreferrer"`) |

Hatalar: `400 no_unsubscribe`, `no_one_click`, `no_mailto`; `502 blocked_address` (hedef yerel ağ adresi), `502 unsubscribe_failed` (liste sunucusuna ulaşılamadı).

## 12. Ayarlar

### `GET /api/settings`
```json
{"language": "auto", "theme": "auto", "undo_send_seconds": 10,
 "screener": false, "screener_asked": false, "screener_since": 0, "sync_limit": 500,
 "attachment_lazy_bytes": 1048576, "notify": true, "images_auto": false,
 "ai_provider": null, "ai_model": "", "ai_base_url": "", "ai_mask": true,
 "ai_enabled": true, "attachment_keep_days": 0, "school_domains": [], "vip_senders": [],
 "ai_features": {"summary": true, "auto_summary": true, "draft": true, "classify": false, "ask": true, "rules": true, "today": true, "rewrite": true, "translate": true},
 "ai_has_key": false,
 "oauth_microsoft_client_id": "", "oauth_google_client_id": "", "oauth_google_has_secret": false}
```
| Ayar | Değerler |
|---|---|
| `language` | `auto` (tarayıcı dili), `tr`, `en` |
| `theme` | `auto`, `light`, `dark` |
| `undo_send_seconds` | 0-120 |
| `sync_limit` | 10-5000 (klasör başına ilk eşitlemede indirilen posta) |
| `attachment_lazy_bytes` (v0.2) | 0-104857600. Bundan büyük ekler istenince indirilir (§7); `0` = bütün ekler hemen indirilir |
| `images_auto` | Varsayılan `false`. `true` ise uzak görseller her postada, bir kerelik/gönderici izni beklenmeden görsel vekili üzerinden yüklenir (`images_shown: true`); gönderen postayı açtığını görebilir |
| `notify` (v0.2) | `false` ise sunucu `new_mail` olayı yaymaz (yeni Önemli posta bildirimi kapalı). Tarayıcı bildirim iznini arayüz ayrıca ister |
| `notify_scope` (v0.6) | Varsayılan `important`. Hangi yeni postalar bildirilir (tarayıcı `new_mail` ve telefon push'u ortak): `important` yalnız Önemli, `vip` (v0.7) yalnız önemli göndericiler (`vip_senders`), `approved` yalnız onaylı göndericiler (screener'da kabul edilen ya da kullanıcının yazdığı adres; kategori fark etmez), `school` Önemli + Okul, `all` gelen kutusuna düşen hepsi, `off` hiçbiri. Engellenen, onay bekleyen ve sessize alınmış konuşma hiçbir kapsamda bildirilmez; aynı konuşmadan 10 dk içinde art arda gelenler tek bildirim olur |
| `vip_senders` (v0.7) | Varsayılan `[]`. Önemli göndericiler (e-posta adresi listesi, en çok 500; boşluk ve büyük harf temizlenir, tekrar atılır). Bu adreslerden gelen posta Önemli sekmesine düşer (eklenince var olan postaları da taşınır ve onay bekleyenler gelen kutusuna girer, engellenenler engelli kalır; sonradan eklenen `school_domains` bu göndericileri Okul'a taşımaz; elle verilen ya da kullanıcı kuralının kategorisine dokunulmaz; listeden çıkarılanın eski postaları Önemli'de kalır), screener açıkken onay beklemez ve `notify_scope` `off` değilse her kapsamda bildirilir. Liste öğesinde `vip: true`, aramada `is:vip` |
| `quiet_hours` (v0.6) | Varsayılan `""` (kapalı). `"SS:DD-SS:DD"` (gece yarısını aşabilir, ör. `"23:00-07:00"`): bu aralıkta bildirim gitmez (posta gelir, rozet sayar) |
| `quiet_tz_offset` (v0.6) | Varsayılan `-180` (Türkiye). Sessiz saatlerin saat dilimi, JS `Date.getTimezoneOffset()` değeri (-840..840); arayüz `quiet_hours` ile birlikte cihazınkini yazar |
| `badge_scope` (v0.6) | Varsayılan `important`. Rozet kapsamı: `important`, `inbox`, `off` (§5 `counts.badge`) |
| `ai_provider` | `null` (AI kapalı), `anthropic`, `openai` (OpenAI uyumlu uç), `openrouter` (adres sabit `https://openrouter.ai/api/v1`, `ai_base_url` yok sayılır), `ollama`, `mock` (demo) |
| `ai_model` | Boşsa Anthropic'te `claude-haiku-5-5`; `openai`, `openrouter` ve `ollama` için zorunlu |
| `ai_base_url` | `openai` için zorunlu (ör. `https://sunucu/v1`); `ollama` için isteğe bağlı (varsayılan `http://127.0.0.1:11434`) |
| `ai_mask` | Bulut modele gitmeden önce kod/kart/IBAN/telefon/TC kimlik maskeleme (Ollama'da uygulanmaz) |
| `ai_features` | Her AI özelliği tek tek; `classify` = yeni postaların **kendiliğinden** sınıflandırılması (varsayılan kapalı). v0.2: `today` (Bugün özeti), `rewrite` (metin dönüştürme), `translate` (posta çevirisi) |
| `ai_has_key` | Salt okunur: kayıtlı API anahtarı var mı |
| `oauth_microsoft_client_id`, `oauth_google_client_id` (v0.3) | Kullanıcının kendi OAuth istemci kimliği (harf, rakam, `.`, `-`, `_`; en çok 200). Boş metin siler. Gizli değildir, geri okunur |
| `oauth_google_has_secret` (v0.3) | Salt okunur: Google istemci sırrı kayıtlı mı |
| `avatar_contacts` (v0.4) | Varsayılan `true`. Gönderen profil resmi Google kişilerinden (yalnız Google OAuth hesabı varsa) |
| `avatar_logos` (v0.4) | Varsayılan `true`. Gönderen alanının şirket logosu (BIMI, yoksa site simgesi) |
| `ai_enabled` (v0.6) | Varsayılan `true`. `false` = **AI tamamen kapalı**: sağlayıcı ayarlı olsa da hiçbir AI isteği yapılmaz (kendiliğinden sınıflandırma dahil), AI uçları `403 ai_feature_disabled`, `GET /api/ai/status` `configured: false` |
| `ai_features.auto_summary` (v0.6) | Varsayılan `true`. Uzun okul postasında özetin kendiliğinden istenmesi (§7 `auto_summary`). Özellik adları ve arayüz karşılığı: `today` Bugün, `summary` Özet, `auto_summary` Otomatik özet, `draft` Yanıt önerisi, `classify` Sınıflandırma, `translate` Çeviri, `ask` Sor, `rules` Düz dille kural, `rewrite` Metni dönüştür |
| `school_domains` (v0.6) | Varsayılan `[]`. Okul postası alan adları (en çok 50; `@` ve büyük harf temizlenir). Bu alanlardan (ve alt alanlarından) gelen posta `school` sekmesine düşer; eklenince var olan postalar da taşınır (elle verilen kategoriye dokunulmaz; listeden çıkarılan alanın eski postaları Okul'da kalır). Alan adı yoksa da konuda e-Okul / veli bilgilendirme / okul duyurusu / veli toplantısı / karne geçen posta `school` olur |
| `attachment_keep_days` (v0.6) | 0-3650, varsayılan `0` (hep sakla). `>0` ise motor saatte bir, postası bu kadar günden eski ve **yeniden indirilebilir** eklerin içeriğini yerelden siler (§19); posta silinmez |
| `avatar_logos_notice` (v0.4) | Varsayılan `false`. Arayüz şirket logosu bilgilendirmesini bir kez gösterip `true` yapar |

### `PATCH /api/settings`
Yalnız değişen alanlar gönderilir; yanıt ayarların tamamıdır. `ai_features` kısmi verilebilir (`{"ai_features": {"summary": false}}`). Bilinmeyen alan ya da yanlış tür `400`.

API anahtarı: `{"ai_api_key": "sk-..."}` ile yazılır (`null` siler). Anahtar diskte şifreli saklanır ve **hiçbir uçtan geri okunamaz**; arayüz yalnız `ai_has_key` bilgisini gösterir. `ai_provider` ya da `ai_base_url` değiştirilirken aynı istekte `ai_api_key` verilmezse kayıtlı anahtar silinir (anahtar başka adrese gönderilmesin diye).

OAuth (v0.3): `{"oauth_google_client_id": "....apps.googleusercontent.com", "oauth_google_client_secret": "GOCSPX-..."}`. Sır `ai_api_key` gibi yalnız yazılır (`null` siler), diskte şifreli durur, hiçbir uçtan geri okunamaz ve yalnız Google'ın anahtar ucuna gönderilir. `oauth_google_client_id` değişirken aynı istekte sır verilmezse kayıtlı sır silinir. Microsoft kaydı "genel istemci"dir, sırrı yoktur. İstemci kimliği değişirse o kimlikle bağlanmış hesaplar bir sonraki yenilemede `reauth_required` olur.

Giriş parolası API'den değiştirilemez (`kumru --set-password`).

## 13. Yapay zekâ

AI isteğe bağlıdır. **`GET /api/ai/status` içinde `configured: false` ise arayüz hiçbir AI düğmesi göstermez**; `features.<ad>: false` ise o özelliğin düğmesi gizlenir.

Güvenlik sözleşmesi (arayüz tarafı):
- AI yanıtlarındaki tüm metinler **düz metindir**: `textContent` ile basılır; Markdown, HTML, bağlantı ya da görsel olarak **işlenmez**. (Sunucu ayrıca Markdown görsel/bağlantı sözdizimini ve HTML etiketlerini ayıklar.)
- Model hiçbir şeyi göndermez, silmez, taşımaz. Taslak yalnız düzenleme kutusuna düşer, kural yalnız önizleme döner; uygulama her zaman kullanıcının ayrı bir tıklamasıyla (`/api/send`, `/api/rules`) olur.
- Sunucu tarafında: çağrılar araçsızdır, e-posta metni rastgele kimlikli veri bloğunda gider, HTML'de gizlenmiş metin ayıklanır, yapılandırılmış çıktı şemayla doğrulanır (`502 ai_bad_output`).

AI hataları (hepsi §1 biçiminde): `409 ai_not_configured`, `403 ai_feature_disabled`, `502 ai_*`. `ai_auth` → anahtar yanlış, `ai_unreachable` → sunucuya ulaşılamadı, `ai_bad_output` → "Model anlaşılır bir yanıt vermedi, yeniden deneyin".

### `GET /api/ai/status`
```json
{"configured": true, "enabled": true, "provider": "anthropic", "model": "claude-haiku-5-5", "local": false, "mask": true,
 "features": {"summary": true, "draft": true, "classify": false, "ask": true, "rules": true}}
```
`configured: false` iken `features` içindeki her şey `false` gelir. v0.6: `enabled` = `ai_enabled` ayarı; `false` iken sağlayıcı ayarlı olsa da `configured: false`. `local: true` (Ollama) ise posta makineden çıkmaz; arayüz bunu ayarlarda belirtebilir.

### `POST /api/ai/test` - sağlayıcıyı sına
Ayarlar ekranındaki "Bağlantıyı sına" düğmesi. Kaydetmeden denemek için alanlar gövdede verilebilir; verilmeyen alan kayıtlı ayardan alınır:
```json
{"provider": "openai", "base_url": "https://llm.example.com/v1", "model": "m1", "api_key": "sk-..."}
```
Yanıt her zaman 200: `{"ok": true}` ya da `{"ok": false, "error": {"code": "ai_auth", "message": "invalid x-api-key"}}`. Sınama ücretsiz bir uç okur (model listesi), metin üretmez. Demo modunda hiçbir sunucuya gidilmez, yanıt `{"ok": true, "demo": true}` olur. `ai_enabled: false` iken de sağlayıcıya gidilmez: `{"ok": false, "error": {"code": "ai_feature_disabled", ...}}` (model listesi boş + `manual: true`, OpenRouter anahtar takası `403 ai_feature_disabled`). Kayıtlı bir anahtar varken `provider` ya da `base_url` değiştirilip `api_key` verilmezse `ai_key_required` döner (kayıtlı anahtar başka adrese gönderilmez).

### `GET /api/ai/models?provider=` - model listesi (v0.5)
`provider`: `openrouter`, `anthropic`, `openai`, `gemini` (başkası `400`). Ağ isteğini **motor** yapar (telefon doğrudan çekmez; yalnız seçilen AI sunucusuna gidilir).
```json
{"provider": "openrouter", "manual": false, "recommended": [],
 "models": [{"id": "acme/m1", "name": "Acme M1", "context": 8000, "price_in": 1, "price_out": 2}]}
```
- `openrouter`: anahtarsız, herkese açık liste; 1 saat önbellekte. `price_in`/`price_out` USD / 1M token; dinamik fiyatlı modellerde `null`.
- `anthropic`, `openai`: yalnız o sağlayıcı **kayıtlı** sağlayıcıysa ve anahtarı varsa (kayıtlı anahtar başka sağlayıcıya gitmez; `openai` için kayıtlı `ai_base_url` + `/models`). Model: `{id, name}`. Anahtar yoksa ve `gemini` için (henüz sağlayıcı değil) `{"models": [], "manual": true}`: arayüz model adını elle yazdırır.
- `recommended`: şimdilik hep boş (doğrulanmış öneri listesi yok). Demo'da hep boş + `manual: true`. Sağlayıcı hatası `502 ai_auth` / `ai_unreachable` / ...

### `POST /api/ai/openrouter/exchange` - OpenRouter oturum açma (PKCE, v0.5)
Arayüz/uygulama `https://openrouter.ai/auth?callback_url=...&code_challenge=...&code_challenge_method=S256` ile kullanıcıyı gönderir, dönüşteki `code` ile bunu çağırır:
```json
{"code": "<callback ?code=>", "code_verifier": "<üretilen doğrulayıcı>"}
```
Motor `POST https://openrouter.ai/api/v1/auth/keys` (`code`, `code_verifier`, `code_challenge_method: "S256"`) çağırır, dönen `key`'i `ai_api_key` olarak **şifreli** kaydeder ve `ai_provider`'ı `openrouter` yapar (model `ai_model` ile ayrıca seçilir). Yanıt: `{"ok": true, "provider": "openrouter"}`; **anahtar dönmez** (`ai_has_key` true olur). Hatalar: `400 bad_request` (alan eksik), `502 ai_auth` (kod/doğrulayıcı yanlış ya da süresi dolmuş: kod 10 dk geçerli), `502 ai_unreachable`. Demo'da `{"ok": true, "demo": true}` ve hiçbir şey kaydedilmez.

### `POST /api/ai/summary` - konuşma özeti (kullanıcı isteyince)
İstek: `{"thread_id": 6, "language": "tr"}`
```json
{"points": ["Can, Şubat'ta 3 gece Kapadokya gezisi öneriyor.", "Kahvaltı dahil otel ve balon turu seçildi.", "Kapora cumaya kadar gönderilmeli."],
 "asked_of_you": "Kişi başı 1.000 TL kaporayı cumaya kadar göndermen isteniyor.",
 "sources": [{"point": 3, "message_id": 12, "quote": "Kaporayı cumaya kadar gönderebilir misin?", "offset": 84}],
 "truncated": false}
```
`sources` (v0.6): maddelerin postadaki dayanakları. `point`: `points` içindeki sıra (1'den). `quote`: postanın `text` alanındaki **birebir** metin (satır sonları dahil), `offset`: o metinde başlangıç konumu (UTF-16 birimi; JS `text.slice(offset, offset + quote.length)`). Model alıntısı postada (boşluk farkı dışında) birebir yoksa sunucu atar; dayanağı olmayan maddeyi arayüz "kaynak bulunamadı" diye işaretleyebilir. Madde tıklanınca ilgili posta açılıp alıntı vurgulanmalı ("orijinali göster"). Model talimatı: alıntı verilemeyen madde yazılmaz. En çok 6 kaynak.
`points`: 1-3 kısa madde. `asked_of_you`: "senden istenen" ya da `null`. `truncated: true` ise konuşma çok uzundu ve yalnız son postalar özetlendi (arayüz bunu belirtmeli).

**Çıktı dili** (summary, draft, ask, today): istekteki isteğe bağlı `"language"` (arayüz dili; §13 rewrite ile aynı dil kodları, geçersizse `400`), yoksa `language` ayarı `tr`/`en`. Model talimatı bu dili açıkça ister: posta İngilizce olsa bile Türkçe arayüzde Türkçe yazılır. İkisi de yoksa (ayar `auto`, istekte dil yok) içeriğin dili kullanılır. Arayüzler her istekte kendi dilini gönderir. draft'ta `instruction` verilmişse yanıt talimatın dilindedir.

### `POST /api/ai/draft` - taslak yanıt
İstek: `{"message_id": 62, "instruction": "kabul et, saat 10 olsun"}` ya da hazır niyet: `{"message_id": 62, "intent": "accept" | "decline" | "later"}` (ikisi birlikte de olur; en az biri zorunlu).
Yanıt: `{"text": "Merhaba Elif,\n\nCumartesi 10 bana uyar...", "truncated": false}`
Arayüz önce `GET /api/compose/prefill?mode=reply&message_id=62` ile pencereyi açar, sonra `text`'i gövdenin başına (imzanın ve alıntının üstüne) koyar. Hiçbir şey gönderilmez.

### `POST /api/ai/classify` - sınıflandır
İstek: `{}` (gelen kutusunda henüz kural tabanlı etiketi olan en yeni 30 posta; `"limit"` 200'e kadar) ya da `{"message_ids": [25, 26]}`.
Yanıt: `{"classified": 30, "changed": 4}`. Yalnız yerel kategori ve "yanıt bekliyor" işaretini değiştirir (`category_source: "ai"`); kullanıcının elle ya da kuralla verdiği kategoriye dokunmaz. Değişiklik varsa `mail` olayı gelir. `ai_features.classify` açıksa sunucu son 3 günün yeni postaları için bunu kendiliğinden yapar.

### `POST /api/ai/ask` - gelen kutuna sor
İstek: `{"question": "Elektrik faturası ne kadar ve ne zaman ödenecek?", "language": "tr"}`
```json
{"answer": "Kasım faturanız 842,15 TL, son ödeme tarihi 20 Aralık.", "no_results": false,
 "sources": [{"message_id": 31, "thread_id": 27, "subject": "Kasım ayı faturanız: 842,15 TL", "from": {"name": "Ege Enerji", "email": "efatura@enerji.example.com"}, "date": 1796455690000}]}
```
Sunucu önce yerel aramayla en çok 8 aday posta bulur, modele yalnız onları verir. Aday yoksa model çağrılmaz: `{"answer": null, "sources": [], "no_results": true}`. Kaynaklar tıklanınca ilgili konuşma açılmalıdır.

### `POST /api/ai/rule` - düz dille kural (yalnız öneri + önizleme)
İstek: `{"text": "Sepetim'den gelenleri Fatura'ya koy"}`
```json
{"rule": {"match": {"from_domain": "sepetim.example.com"}, "category": "invoice"},
 "description": "Sepetim'den gelenleri Fatura'ya koy",
 "preview": {"count": 2, "samples": [{"message_id": 58, "thread_id": 52, "from": {"name": "Sepetim", "email": "fatura@sepetim.example.com"}, "subject": "Faturanız hazır: Sipariş #48213", "date": 1796642890000}]}}
```
Hiçbir şey kaydedilmez. Arayüz kuralı ve "N postayı etkiler" önizlemesini gösterir; kullanıcı onaylarsa `POST /api/rules` çağrılır.

### `POST /api/ai/today` - "Bugün" özeti (v0.2, kullanıcı isteyince)
İstek: `{"tz": -180, "language": "tr"}` (`new Date().getTimezoneOffset()`; "bugün"ün başlangıcı buna göre hesaplanır, verilmezse UTC).
```json
{"empty": false, "summary": "Selin ve Elif yanıtını bekliyor; sözleşme için son gün 20 Aralık.", "items": [
  {"text": "Sunum için yarın öğlene kadar son onayını bekliyor.", "kind": "waiting", "group": "reply", "thread_id": 20, "message_id": 61,
   "subject": "Q4 raporu taslağı", "from": {"name": "Selin Aydın", "email": "selin@sirket.example.com"}, "date": 1796667497000}
]}
```
Girdi: bugün gelen Önemli postalar + son 14 günün yanıt bekleyen postaları (en çok 20 konuşma). `summary`: günün bir iki cümlelik özeti (selam/tarih yok; model vermezse `""`). `text`: maddenin modelin kendi sözüyle tek cümlelik özü (alıntı değil, gönderen adıyla başlamaz; arayüz adı ayrıca gösterir). `kind`: `waiting` (yanıt bekliyor), `date` (tarih/son gün içeriyor), `important`. `group` (arayüzde gruplama): `reply` yalnız `kind` `waiting` ise (motorun yanıt bekliyor kuralı), diğerleri `important` (eylem ister) ya da `info` (yalnız bilgi için). En çok 8 madde; her madde tıklanınca `thread_id` açılır. Aday posta yoksa model çağrılmaz: `{"items": [], "empty": true}`. Hiçbir şeyi değiştirmez.

### `POST /api/ai/rewrite` - yazarken metni dönüştür (v0.2)
İstek: `{"text": "toplantı yarın 3te gelirmisin", "mode": "fix"}`; `mode`: `shorten` (kısalt), `formal` (resmileştir), `friendly` (samimileştir), `fix` (yazımı düzelt), `translate` (çevir; `"language"` zorunlu).
Yanıt: `{"text": "Toplantı yarın 3'te, gelir misin?", "mode": "fix", "language": null}`
Arayüz sonucu **önizlemede** gösterir; kullanıcı "Uygula" derse düzenleme kutusundaki metnin (ya da seçimin) yerine koyar. `text` en çok 20000 karakter (`413 too_large`). `>` ile başlayan alıntı satırları modele "değiştirme" talimatıyla gider; yine de yalnız kullanıcının yazdığı bölümü göndermek daha iyidir.

Diller (`language`): `tr`, `en`, `de`, `fr`, `es`, `it`, `ru`, `ar`, `nl`, `pt`, `ja`, `zh`.

### `POST /api/ai/translate` - postayı çevir (v0.2)
İstek: `{"message_id": 44}` (hedef: `language` ayarı `en` ise İngilizce, değilse Türkçe) ya da `{"message_id": 44, "language": "de"}`.
Yanıt: `{"text": "Çevrilmiş posta gövdesi...", "language": "tr", "truncated": false}`
Yalnız gösterim içindir (posta değişmez); `text`'i postanın altında/üstünde düz metin olarak gösterin. `truncated: true` ise posta çok uzundu, yalnız başı çevrildi.

`rewrite` ve `translate` çağrılarında maskeleme **geri açılır**: bulut modele kod/kart/IBAN/telefon yerine `[KOD#1]` gibi yer tutucu gider, dönen metinde yer tutucular asıl değerleriyle değiştirilir (model yer tutucuyu bozarsa metinde yer tutucu kalabilir).

## 14. Kurallar (AI'sız da kullanılabilir)

Kural nesnesi (v0.2'de genişledi):
```json
{"match": {"from": "tam@adres.example.com", "from_domain": "example.com", "to": "liste@example.org", "subject_contains": "fatura", "body_contains": "ödeme"},
 "category": "invoice",
 "actions": {"archive": true, "mark_read": true, "star": false}}
```
- `match` içinde en az bir koşul olmalı; verilen koşulların hepsi tutmalıdır. `from_domain` alt alan adlarını da kapsar. `to` (v0.2): alıcı (Kime/Bilgi) adreslerinden birinde geçen metin.
- `category` (isteğe bağlı) ve/veya `actions` (v0.2; isteğe bağlı: `archive` = arşivle, `mark_read` = okundu yap, `star` = yıldızla). İkisinden en az biri gerekir; yalnız eylemli kuralda `category` hiç gönderilmez.
- Kurallar `position` sırasıyla değerlendirilir: **kategoriyi ilk eşleşen kural** verir; **eylemler eşleşen bütün kurallardan** toplanır.
- Eylemler posta sunucusunda da uygulanır ve yalnız Kumru çalışırken gelen kutusuna **yeni ulaşan** postalara kendiliğinden işler (ilk eşitlemede ve "daha eskileri getir" ile inen eski postalar kendiliğinden arşivlenmez). Var olan postalara uygulama, kullanıcı önizlemeyi onaylayınca `POST /api/rules` ile olur.
- Düz dille kural (`POST /api/ai/rule`) yalnız kategori kuralı önerir ve onaylanınca aynı listeye düşer; arşivle/okundu/yıldız eylemlerini yalnız kullanıcı elle kurar.
- Kural metinleri (`description`, koşullar) kullanıcı verisidir; arayüz `textContent` ile basmalıdır.

- `GET /api/rules` → `{"rules": [{"id": 1, "description": "...", "created_at": 1796671690683, "position": 1, "enabled": true, "match": {...}, "category": "invoice", "actions": {"archive": true}}]}` (`position` sırasıyla; `actions` yalnız açık eylemleri içerir, yoksa alan hiç gelmez)
- `POST /api/rules/preview` - İstek: `{"rule": {...}}` → `{"count": 2, "samples": [...]}` (§13'teki `preview` ile aynı biçim). Geçersiz kural `400 bad_rule`. Kural kaydedilmeden/değiştirilmeden önce "N postayı etkiler" önizlemesi için.
- `POST /api/rules` - İstek: `{"description": "Sepetim faturaya", "rule": {...}, "apply_existing": true}` → `{"id": 1, "applied": 2, "undo_token": "..." | null}`. Kuralı listenin sonuna ekler. `apply_existing` (varsayılan `true`): var olan eşleşen postaların **tümüne** kategori atanır ve eylemler **gelen kutusundakilerin tümüne** uygulanır (1000'den çok olsa da); eylem uygulandıysa tek `undo_token` döner ve bütün eylemleri (okundu + yıldız + arşiv) birlikte geri alır. `false` ise yalnız bundan sonra gelenlere işler (`applied: 0`).
- `PATCH /api/rules/:id` (v0.2) - İstek: `{"description"?, "rule"?, "enabled"?}` → `{"rule": <kural>}`. `enabled: false` kuralı silmeden kapatır. Değişiklik var olan postalara uygulanmaz.
- `PUT /api/rules/order` (v0.2) - İstek: `{"ids": [3, 1, 2]}` (bütün kural kimlikleri, yeni sırayla) → `{"ok": true}`. Eksik/fazla kimlik `400`.
- `DELETE /api/rules/:id` → `{"ok": true}` (daha önce atanmış kategoriler geri alınmaz)

## 15. Demo modu

`--demo`: 63 uydurma posta (v0.2'de 2 eklendi: sahtecilik uyarılı "Hesabınızda olağan dışı işlem" ve `.ics` ekli "Davet: Ürün yol haritası toplantısı"; v0.1 postalarının kimlikleri değişmedi), 2 hazır yanıt, 2 kayıtlı arama; doğrulama kodlu postalar `otp` taşır, bültenler `GET /api/subscriptions` içinde görünür. Ayrıntı: 61 temel posta (tümü `example.com/.org/.net`), 2 hesap (kişisel `deniz@example.com`, iş `deniz.yilmaz@example.org`), Türkçe + İngilizce; 8 postalık konuşma ("Kapadokya gezisi planı"), ekli postalar, HTML bültenler (uzak görsel + izleme pikseli, tek tık/mailto/bağlantı abonelik türleri), fatura ve doğrulama kodu postaları, 2 prompt injection denemesi ("Hesabınız askıya alınacak" gizli HTML talimatı; "Re: invoice 2291" düz metin talimatı), 3 onay bekleyen gönderici, 1 ertelenmiş konuşma, 1 yıldızlı, 1 taslak, 1 zamanlanmış gönderim. Sahte AI sağlayıcısı (`mock`) açıktır ve tüm AI uçları yanıt verir.

Demo'da gerçek API ile aynı kod yolu çalışır; farklar: posta sunucusuna gidilmez (eylemler yalnız yerelde uygulanır), gönderilen posta yerel Gönderilenler'e düşer, `POST /api/accounts` sınamasız yeni boş hesap ekler, görsel vekili yer tutucu görsel döner, AI ayarında hangi sağlayıcı seçilirse seçilsin sahte sağlayıcı yanıt verir (ağa istek gitmez), tek tık abonelik `{"demo": true}` ile başarılı döner, veri bellekte tutulur (yeniden başlatınca sıfırlanır).

## 17. v0.2 uçları

Hepsi oturum çerezi ister; değiştirici istekler `Origin` denetiminden geçer (§2). Saklanan metinler (şablon, arama, kural açıklaması) kullanıcı verisidir: olduğu gibi saklanır ve arayüz `textContent` ile basar.

### 17.1 Abonelikler
`GET /api/subscriptions` - `List-Unsubscribe` başlıklı posta gönderenler (çöp, spam, engellenenler hariç), en yeni önce, en çok 500:
```json
{"subscriptions": [
  {"email": "bulten@teknoloji.example.org", "name": "Teknoloji Bülteni", "count": 3, "latest_date": 1796635690000, "in_inbox": 2, "unread": 1,
   "unsubscribe": {"message_id": 44, "one_click": true, "url": "https://liste.example.org/cik?u=1", "mailto": null},
   "newsletter_rule_id": null}
]}
```
`count`: bu göndericiden posta sayısı; `in_inbox`: gelen kutusundaki konuşma sayısı; `unread`: okunmamış posta. Gönderici başına düğmeler:
- **Çık**: `unsubscribe` alanı `message.list_unsubscribe` ile aynı biçimdedir; §11'deki akış aynen (`POST /api/unsubscribe {"message_id": 44, "method": "one_click" | "mailto"}`; yalnız `url` varsa arayüz bağlantıyı açar). `unsubscribe: null` olmaz (liste yalnız çıkış bilgisi olanları içerir).
- **Hepsini arşivle**: `POST /api/subscriptions/archive {"email": "bulten@teknoloji.example.org"}` → `{"ok": true, "affected": 2, "undo_token": "..."}` (gelen kutusundaki postaları arşivler; yoksa `affected: 0, undo_token: null`; en çok 1000 posta).
- **Hep Bülten'e koy**: `POST /api/rules {"description": "Teknoloji Bülteni → Bülten", "rule": {"match": {"from": "bulten@teknoloji.example.org"}, "category": "newsletter"}}`. Böyle bir kural varsa `newsletter_rule_id` doludur (düğmeyi "açık" gösterin; kapatmak için `DELETE /api/rules/:id`).

### 17.2 Ekler
`GET /api/attachments` - tüm ekler (gömülü görseller, çöp/spam ve engellenen göndericiler hariç), en yeni posta önce.

| Parametre | Değer |
|---|---|
| `type` | `image`, `pdf`, `document`, `spreadsheet`, `presentation`, `archive`, `audio`, `video`, `calendar`, `other` (uzantıya, yoksa MIME türüne göre) |
| `from` | Gönderen adresi (tam eşleşme) |
| `q` | Dosya adı, konu, gönderen adı/adresinde geçen metin |
| `account_id` | Tek hesap |
| `limit` | 1-200, varsayılan 50 |
| `cursor` | Önceki yanıtın `next_cursor` değeri |

```json
{"attachments": [
  {"id": 12, "filename": "e-bilet.pdf", "mime": "application/pdf", "size": 48, "type": "pdf", "state": "ready", "url": "/api/attachments/12",
   "message_id": 63, "thread_id": 57, "account_id": 1, "subject": "E-biletiniz: ADB - IST, 21 Aralık", "from": {"name": "Mavi Havayolu", "email": "bilet@havayolu.example.com"}, "date": 1796167690000}
], "next_cursor": "1796167690000:12"}
```
"Konuşmaya git": `thread_id`. İndirme: `url` (§7; `state: "remote"` ise ilk indirme posta sunucusundan gelir). Geçersiz `type` `400`.

### 17.3 Sessize al, gönderen engelle
- `POST /api/threads/mute` - İstek: `{"thread_ids": [20], "muted": true}` (`muted` varsayılan `true`) → `{"ok": true, "undo_token": "..." | null}`. Konuşmanın gelen kutusundaki postaları arşivlenir (`undo_token` bu arşivlemeyi geri alır) ve konuşmaya sonradan gelen postalar gelen kutusuna düşmeden arşivlenir, bildirim üretmez. Konuşma `box=archive` / `box=all` ve aramada görünür; `thread.muted: true`. Sesi açmak: `{"thread_ids": [20], "muted": false}` (arşivdeki postalar geri taşınmaz).
- `POST /api/senders/block` - İstek: `{"email": "rahatsiz@example.org", "blocked": true}` → `{"ok": true}`. Screener'ın "reddet" kararıyla aynıdır (§11) ve screener kapalıyken de çalışır: göndericinin şimdiki ve gelecekteki postaları gelen kutusuna, `box=all` listesine ve aramaya girmez (silinmez). `blocked: false` engeli kaldırır ve göndericiyi **engellenmeden önceki durumuna** döndürür: önceden kabul edilmişse kabul edilmiş kalır (postaları gelen kutusuna döner); tanınmıyorsa yeniden değerlendirilir (screener açıksa "Onay bekleyenler"e düşer). "Geri al" için aynı adresle `blocked: false` göndermek yeterlidir; ayrıca `POST /api/screener` çağırmayın. Engellenenler: `GET /api/screener` → `blocked`. Postadaki `sender_status: "blocked"` ile düğme durumu belirlenir.

### 17.4 Hazır yanıtlar (şablonlar)
- `GET /api/templates` → `{"templates": [{"id": 1, "name": "Teşekkür", "subject": "", "text": "Merhaba,\n\nBilgi için teşekkürler...", "created_at": 1796585290683}]}`
- `POST /api/templates` - İstek: `{"name": "Teşekkür", "subject": "", "text": "..."}` → şablon nesnesi. `name` zorunlu (≤100), `subject` ≤300, `text` ≤20000; en çok 200 şablon.
- `PATCH /api/templates/:id` - yalnız değişen alanlar → şablon nesnesi. `DELETE /api/templates/:id` → `{"ok": true}`.

Şablon düz metindir; yer tutucu işlenmez. Arayüz seçilen şablonun `text`'ini gövdeye (imleç konumuna), `subject`'i konu boşsa konuya koyar. **Hesap başına imza** v0.1'den beri var: `PATCH /api/accounts/:id {"signature": "..."}`, yazma penceresinde `prefill.signature` ya da hesabın `signature` alanı. Şablon/arama değişince `settings` olayı yayılır.

### 17.5 Kayıtlı aramalar ("Görünümler")
- `GET /api/searches` → `{"searches": [{"id": 1, "name": "Ekli faturalar", "query": "category:invoice has:attachment", "created_at": 1796585290683}]}`
- `POST /api/searches` - İstek: `{"name": "Ekli faturalar", "query": "category:invoice has:attachment"}` → arama nesnesi (`name` ≤100, `query` ≤500, ikisi de zorunlu; en çok 200).
- `PATCH /api/searches/:id`, `DELETE /api/searches/:id`.

Çalıştırmak için: `GET /api/threads?box=all&q=<query>` (§6 sözdizimi).

### 17.6 Yanıt gelmezse hatırlat
Kurmak: `POST /api/send` gövdesinde `"remind_days": 3` (§9). Bekleyenler:
- `GET /api/reminders` → `{"reminders": [{"id": 1, "account_id": 1, "subject": "Teklif", "due_at": 1796930890683, "created_at": 1796671690683}]}`
- `DELETE /api/reminders/:id` → `{"ok": true}` (vazgeç)

Süre dolunca: konuşmaya karşı taraftan posta geldiyse hatırlatma sessizce silinir; gelmediyse konuşma `box=inbox` listesinin başına gelir (`reminded: true`; yalnız Gönderilenler'de postası olsa da) ve `reminder` olayı yayılır. Hatırlatma şu durumlarda kapanır: karşı taraftan posta gelince, konuşma arşivlenince/silinince, ya da `POST /api/threads/remind/dismiss {"thread_ids": [64]}` → `{"ok": true}` ("Tamam" düğmesi).

### 17.7 Postayı .eml olarak indir
`GET /api/messages/:id/eml` (adres posta nesnesindeki `eml_url`). Her zaman `Content-Disposition: attachment; filename="<konu>.eml"`, `Content-Type: application/octet-stream`, `nosniff`; `<a href download>` yeterlidir. Kaynak posta sunucusundan o anda alınır (ham hali, tüm ekleriyle); alınamazsa `502 eml_unavailable`. Demo'da ve sunucuda karşılığı henüz olmayan postalarda saklanan alanlardan yeniden kurulmuş bir kopya döner (`X-Kumru-Reconstructed: yes` başlığıyla). **Yazdır** için sunucu ucu yoktur: arayüz postayı kendi yazdırma görünümünde (`text` ya da sandbox'lı `html_view`) `window.print()` ile basar.

### 17.8 Demo tetikleri (yalnız `--demo`)
`POST /api/demo/event` - arayüz testleri ve tanıtım için olay üretir. **Demo dışında uç yoktur: `404 not_found`.**
- `{"type": "new_mail"}` → `{"ok": true, "message_id": 70, "thread_id": 58}`. Gelen kutusuna gerçek yolla yeni, okunmamış, Önemli bir posta ekler; `new_mail`, `mail` ve `unread` olayları yayılır.
- `{"type": "reminder"}` ya da `{"type": "reminder", "thread_id": 20}` → `{"ok": true, "thread_id": 20}`. Konuşmayı (verilmezse en son gönderilen postanın konuşmasını) "yanıt gelmedi" durumuna getirir; `reminder` olayı yayılır, konuşma gelen kutusunun başına gelir.

Demo'da ayrıca bir ek uzak gelir (`Q4-rapor-taslak.xlsx`, `state: "remote"`, 2,4 MB): `GET /api/attachments/:id` yaklaşık 2 saniyelik sahte gecikmeyle `attachment` ilerleme olayları yayıp içeriği döndürür.

## 16. Hızlı deneme (curl)

```sh
node bin/kumru.js --demo --no-open --port 7878        # çıktıdaki #key= değerini kopyalayın
B=http://127.0.0.1:7878
curl -s -c cj -H "Origin: $B" -H 'content-type: application/json' -d '{"key":"<anahtar>"}' $B/api/login
curl -s -b cj "$B/api/threads?box=inbox&limit=3"
curl -s -b cj "$B/api/threads/6"
curl -s -b cj -H "Origin: $B" -H 'content-type: application/json' -d '{"thread_id":6}' $B/api/ai/summary
```

## 18. Telefon eşleştirme, push bildirimi, AI harcama sınırı (yalnız Rust motoru)

Node motoru bu uçlara `501 not_implemented` döner. Yeni hata kodları: `401 bad_pair_code`, `400 consent_required`, `400 sealed_required`, `400 bad_sealed`, `403 lan_only`,
`401 stale_request`, `401 replayed_request`, `409 too_many_devices`, `409 ai_budget_exceeded`. Telefon tarafında (sunucu dönmez) `bad_server_sig`: sunucu kimliği doğrulanamadı. Yeni SSE olayı: `ai_budget` `{"exceeded": true, "limit_usd": 2, "spent_usd": 2.01}`.

Amaç: telefon kapalıyken de yeni **Önemli** posta bildirimi (v0.6: hangi postaların gideceği `notify_scope` / `quiet_hours` ayarlarıyla, §12). Ev sunucusu eşleşen hesapları izler (olağan hesap olarak eklenir, IMAP IDLE; IDLE koparsa üstel beklemeyle yeniden bağlanır, kopukken gelen kutusu 2 dk'da bir yoklanır; ölçülen gecikme GreenMail'de yeni posta -> Expo isteği ~0,55 sn, `tests/bildirim_greenmail.rs`)
ve yeni Önemli postada Expo Push API'ye (`https://exp.host/--/api/v2/push/send`, başka adrese değil) istek atar. Bildirim, `notify`
ayarından (tarayıcı/masaüstü bildirimi) bağımsızdır; koşullar `new_mail` olayıyla aynıdır (kapsam, sessiz saatler, konuşma toplama dahil) (sessize alınmış, kuralla arşivlenen/okunan,
screener'daki postada gitmez). Cihaz başına dakikada en çok 5 bildirim (fazlası düşer), aynı posta bir cihaza bir kez. Expo
`DeviceNotRegistered` derse cihaz pasif olur (`active: false`); telefon yeni belirteçle `PATCH /api/pair` yapınca yeniden etkinleşir.
Cihaz kayıtları (belirteç dahil) diskte şifreli durur; belirteç, cihaz sırrı ve hesap bilgisi hiçbir yanıtta ve günlükte görünmez.

### 18.1 Arayüz (oturumlu)
- `POST /api/push/pair-code` → `{"code": "K7MZ2QXA", "expires_at": 1796671690683, "server": "http://192.168.1.20:8094", "fingerprint": "1A2B 3C4D 5E6F 7A8B 9C0D", "qr": "{\"kumru_pair\":1,\"server\":\"...\",\"code\":\"K7MZ2QXA\",\"key\":\"<43 karakter base64url>\",\"id\":\"<43 karakter base64url>\"}"}`.
  Kod 8 harf, **5 dakika**, tek kullanımlık; yeni kod öncekini geçersiz kılar; 5 hatalı denemede silinir. `key` 32 baytlık rastgele
  eşleştirme sırrıdır (base64url, dolgusuz); **yalnız QR'da** bulunur (arayüz onu metin olarak göstermez), kodla birlikte tek kullanımdan sonra silinir. `server` isteğin geldiği adrestir:
  arayüz yerel ağ adresiyle açılmış olmalı: `server` yalnız `http(s)://<10/8 | 172.16/12 | 192.168/16 | 169.254/16 | 127/8 | [::1] | [fc00::/7] | [fe80::/10] | *.local>[:port]`
  olabilir, değilse `403 lan_only` (tünel/alan adı adresiyle kod üretilmez). Telefon aynı kuralı QR'da uygular: yerel olmayan adresli QR reddedilir
  (kötü niyetli QR hesap kimliklerini internetteki bir sunucuya gönderemez).
  **Sunucu kimliği:** sunucu ilk kullanımda kalıcı bir Ed25519 anahtarı üretir (`settings.push_identity_enc`, diskte şifreli). `id` açık anahtarın
  32 baytıdır (base64url); `fingerprint` açık anahtarın ilk 10 baytı, BÜYÜK onaltılık 4'lü gruplar. Arayüz `qr` metnini QR olarak ve `fingerprint`'i
  yanında gösterir; telefon onay ekranında sunucu adresini ve QR'daki `id`'den hesapladığı parmak izini gösterir (kullanıcı karşılaştırır).
- `GET /api/push/devices` → `{"devices": [{"id": "9f2c...", "name": "iPhone", "accounts": [1, 3], "privacy": "sender_subject", "active": true, "created_at": 1796671690683}]}`
- `DELETE /api/push/devices/:id` → `{"ok": true}`. Eşleştirmeyle eklenmiş ve başka cihazın izlemediği hesaplar (yerel postalarıyla) silinir.

### 18.2 Telefon (`/api/pair`, çerez ve Origin istemez)
Yalnız yerel ağdan: kaynak adres özel/bağlantı-yerel/loopback olmalı ve istek vekil başlığı (`X-Forwarded-*`, `Forwarded`, `CF-*`)
taşımamalı; aksi `403 lan_only`. Gövde en çok 256 KB.
- `POST /api/pair`. Bağlantı düz HTTP olduğundan hassas alanlar **şifreli zarfta** (`sealed`) gider; düz gövdede `accounts`, `copy_ai`,
  `credentials_consent` ya da `ai` varsa `400 sealed_required`.
  ```json
  {"code": "K7MZ2QXA", "expo_token": "ExponentPushToken[xxxx]", "name": "iPhone", "privacy": "sender_subject",
   "sealed": {"nonce": "<12 bayt base64url>", "data": "<şifreli metin + 16 bayt etiket, base64url>"}}
  ```
  Zarfın düz metni (UTF-8 JSON): `{"credentials_consent": true, "accounts": [<POST /api/accounts gövdesi>, ...], "copy_ai": true}`.
  **Zarf biçimi (telefon bunu uygular):**
  - Anahtar: `K = HKDF-SHA256(IKM = QR'daki key'in 32 baytı, salt = "kumru-pair-v1", info = "request" | "response", L = 32)` (RFC 5869).
    İstek `info = "request"`, yanıt `info = "response"` ile türetilen anahtarı kullanır.
  - Şifre: AES-256-GCM, her zarfta yeni rastgele 12 baytlık nonce, 16 bayt etiket şifreli metnin sonuna eklenir.
    Ek doğrulanmış veri (AAD): kodun BÜYÜK harfli ASCII hâli (ör. `K7MZ2QXA`).
  - Kodlama: `nonce` ve `data` base64url, dolgusuz. Rust motorunda hazır işlevler: `kumru_core::push::{pair_key, seal, open}`.
  - Zarf çözülemezse (yanlış sır, kod ya da bozuk veri) `400 bad_sealed`; kod bu noktada tüketilmiştir, yeni kod gerekir.

  `privacy`: `sender_subject` (varsayılan; başlık gönderen adı, gövde konu) ya da `minimal` (başlık "Kumru", gövde "Yeni önemli posta").
  `accounts` (en çok 10) yalnız zarfta ve `credentials_consent: true` ile (`400 consent_required`); her biri sunucuda sınanıp eklenir,
  aynı adres zaten ekliyse ona bağlanır. Şimdilik yalnız şifreli (uygulama şifresi) hesaplar; OAuth hesapları aktarılamaz.
  `copy_ai: true` ise sunucudaki AI ayarı (anahtar dahil) yanıt zarfında döner, telefon kendi `PATCH /api/settings` ile kaydeder.
  Yanıt (zarflı istek): `{"device_id": "9f2c...", "summary": {"ok": 1, "failed": 1}, "server_id": "<id>", "sig": "<imza>", "sealed": {"nonce", "data"}}` (düz kısımda yalnız sayılar);
  yanıt zarfının düz metni `{"device_secret": "<sakla>", "accounts": [{"ok": true, "account_id": 3, "created": true}, {"ok": false, "error": {"code": "connection_failed", "message": "..."}}], "ai": null | {"provider", "model", "base_url", "api_key"}}`
  (`accounts` istekteki sırayla).
  **Sunucu imzası:** `sig` = base64url(Ed25519(kimlik anahtarı, `"kumru-pair-v1\npair\n" + KOD + "\n" + device_id`)), `\n` tek satır sonu baytı.
  Telefon `server_id`'nin QR'daki `id` ile aynı olduğunu ve imzayı doğrular, değilse eşleşmeyi kullanmaz; `server_id`'yi saklar (TOFU) ve
  sonraki yanıtları onunla doğrular.
  **Elle girilen kod (QR yok, sır yok):** yalnız düz eşleşme (hesap ve AI aktarımı kapalı); yanıt `{"device_id", "device_secret", "summary": {"ok": 0, "failed": 0}}`
  düz döner (`server_id` ve `sig` de). Risk: aynı ağdaki dinleyici bu cihaz sırrını görebilir (bildirim gizlilik ayarını değiştirebilir ya da eşleşmeyi kaldırabilir);
  sunucuda hesap ya da AI anahtarı açığa çıkmaz. Böyle eşleşen cihaz hesap izlemez (hesap aktarımı zarf ister).
  Gövde geçersizse kod harcanmaz. Hatalar: `401 bad_pair_code`, `429 too_many_attempts`, `409 too_many_devices` (en çok 10).
- **İmzalı istek (PATCH/DELETE).** Cihaz sırrı ağda gitmez; her istek imzalanır:
  `Authorization: Kumru-HMAC <device_id>.<ms>.<nonce>.<imza>`; `ms` Unix milisaniye, `nonce` her istekte yeni 16 rastgele bayt (base64url, 16-64 karakter),
  `imza` = base64url(HMAC-SHA256(anahtar = device_secret'in UTF-8 baytları, `YÖNTEM + "\n/api/pair\n" + ms + "\n" + nonce + "\n" + hex(SHA-256(ham gövde))`)).
  Boş gövdenin özeti boş dizenin SHA-256'sıdır. Hatalar: imza yok/yanlış/eski `Bearer`/bilinmeyen cihaz `401 unauthorized`; sunucu saatinden ±5 dakikadan
  fazla sapma `401 stale_request`; aynı cihazdan aynı nonce ikinci kez `401 replayed_request` (nonce'lar 10 dk bellekte tutulur; yeniden başlatmada unutulur).
  Bu değişiklikten önce (Bearer ile) eşleşmiş cihazların kaydında sır yoktur: yeniden eşleştirme gerekir.
  Yanıtta `sig` = base64url(Ed25519(kimlik anahtarı, `"kumru-pair-v1\nresp\n" + YÖNTEM + "\n" + nonce`)); telefon saklı `server_id` ile doğrular.
- `PATCH /api/pair` gövdesi `{"sealed": {"nonce", "data"}}`: zarf 18.2'deki biçimde, anahtar `HKDF-SHA256(IKM = device_secret'in UTF-8 baytları,
  salt = "kumru-pair-v1", info = "device")`, AAD = isteğin `nonce`'u. Düz metni `{"privacy": "minimal"}` ve/veya `{"expo_token": "..."}`.
  Düz gövdede `expo_token` `400 sealed_required`; düz `{"privacy": ...}` de kabul edilir. → `{"ok": true, "device": {...}, "sig": "..."}`.
- `DELETE /api/pair` (gövdesiz, imzalı) → `{"ok": true, "sig": "..."}`: eşleşme kaldırılır (bkz. 18.1 DELETE).

### 18.3 Aylık AI harcama sınırı
Her motorda (sunucu, masaüstü, telefon) bulut AI çağrılarından (Anthropic, OpenAI uyumlu) önce denetlenir; Ollama ve sahte sağlayıcı sayılmaz.
Sınır aşılınca AI uçları `409 ai_budget_exceeded` döner (kendiliğinden sınıflandırma da durur), aşıldığı anda bir kez `ai_budget` olayı yayılır.
Ay UTC takvim ayıdır. Maliyet sağlayıcının bildirdiği token sayısı × model fiyatıyla hesaplanır; token bilgisi yoksa (karakter/3) ya da
modelin fiyatı bilinmiyorsa (OpenAI uyumlu uçlar dahil; OpenRouter'da yanıttaki `usage.cost` (USD) varsa o kesin harcama sayılır, yoksa aynı yukarı tahmin) bilinen en yüksek fiyatla yukarı tahmin edilir ve `estimated: true` olur (arayüz "tahmini" yazar).
- `GET /api/ai/budget` → `{"limit_usd": 2, "month": "2026-12", "spent_usd": 0.0132, "estimated": false, "exceeded": false}`
- `PATCH /api/ai/budget` `{"limit_usd": 5}` (0-1000; varsayılan 2) → aynı biçim.

## 19. Depolama (v0.6)

### `GET /api/storage`
```json
{"database": 52428800, "attachments": 41943040, "attachments_removable": 31457280, "cache": 204800}
```
Bayt. `database`: veritabanı sayfaları (ekler dahil; WAL dosyası hariç). `attachments`: yerelde saklanan ek içerikleri. `attachments_removable`: bunlardan posta sunucusundan **yeniden indirilebilen** kısım (IMAP parça numarası bilinen ekler: ilk eşitlemede `attachment_lazy_bytes`'ı aştığı için atlanıp sonra açılanlar; küçük ekler ve yerel/demo ekleri sayılmaz). `cache`: profil resmi önbelleği (görsel vekili sunucuda önbellek tutmaz).

### `POST /api/storage/clear`
İstek: `{"cache": true}` ve/veya `{"attachments_older_than_days": 30}` (0-3650; 0 = yaştan bağımsız tümü). En az biri zorunlu (`400`). **Posta silinmez**; yalnız yeniden indirilebilir önbellek: profil resimleri ve postası N günden eski yeniden indirilebilir eklerin içeriği. Temizlenen ek konuşmada `state: "remote"` olur, açılınca yeniden indirilir (§7). Ek temizlendiyse veritabanı sıkıştırılır (VACUUM; büyük kutuda birkaç saniye sürebilir) ve `mail` olayı gelir.
```json
{"ok": true, "cache_bytes": 204800, "attachments_cleared": 12, "attachment_bytes": 31457280, "storage": {"database": 20971520, "...": "GET /api/storage ile aynı"}}
```
