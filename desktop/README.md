# Kumru masaüstü

Kumru'nun çift tıklanan hâli (Electron). Sunucu programın içinde çalışır; tarayıcıya adres ya da parola yazılmaz.
Sunucu kodu kopyalanmaz: kök depodaki `src/` ve `web/` doğrudan kullanılır.

## Geliştirme

```sh
npm ci                      # depo kökünde: sunucu bağımlılıkları
cd desktop && npm install
npm start                   # gerçek veriyle (~/.kumru)
npm run demo                # uydurma posta kutusu, ağ yok
npm test                    # öz-denetim (aşağıda)
```

Seçenekler: `--demo`, `--data <klasör>`, `--self-test`.

## Derleme

```sh
cd desktop
npm run dist        # bu işletim sisteminin kurulum dosyası -> desktop/dist/
npm run dist:dir    # yalnız açık klasör (hızlı deneme)
```

`npm run dist` önce kökte `npm ci --omit=dev` çalıştırır (pakete yalnız üretim bağımlılıkları girsin diye).
Çıktılar: Windows `Kumru-<sürüm>-win-x64.exe` (NSIS kurulum), macOS `.dmg` (arm64 ve x64), Linux `.AppImage`.
Her işletim sisteminin paketi kendi üzerinde derlenir; `v*` etiketi itilince `.github/workflows/release.yml` üçünü
derler, paketlenmiş uygulamada öz-denetimi çalıştırır ve dosyaları GitHub sürümüne ekler. Simge
`web/icons/kumru-512.png` dosyasından electron-builder tarafından üretilir.

Durum: Linux AppImage derlendi ve paketlenmiş hâli öz-denetimden geçti (Electron 45.6.1, gömülü Node 24.23.0).
Windows ve macOS paketleri henüz hiçbir makinede derlenmedi ve denenmedi; ilk etiket itildiğinde iş akışında sınanacak.

## Veri klasörü

- Posta veritabanı ve anahtar: `~/.kumru` (Windows'ta `C:\Users\<ad>\.kumru`). `--data <klasör>` ile değişir.
  Komut satırındaki `kumru` ile aynı klasördür; ikisini aynı anda aynı klasörle çalıştırmayın.
- Pencere konumu, "kapatınca tepsiye küçült" ayarı ve tarayıcı profili (çerez, tema): `<veri klasörü>/masaustu`.
- `--demo`: posta bellekte kalır; tarayıcı profili sistemin geçici klasöründe `kumru-demo-profil`.

## Güvenlik modeli

- Sunucu yalnız `127.0.0.1`'de, boş bir portta dinler (aynı port sonraki açılışta yeniden denenir; doluysa başka port).
- Tek kullanımlık açılış anahtarını ana süreç kendisi kullanır ve oturum çerezini pencereye verir.
- Pencere: `sandbox`, `contextIsolation` açık, `nodeIntegration` kapalı, preload yok. Sayfa Node'a erişemez.
- Pencere kendi kökeni dışına gitmez; dış bağlantılar (http, https, mailto) varsayılan tarayıcıda açılır, yeni pencere açılmaz.
- Bildirim dışındaki bütün izin istekleri (kamera, mikrofon, konum...) reddedilir.
- Telemetri, çökme raporu, otomatik güncelleme yok.

## Öz-denetim

`npm test` programı iki kez (demo ve geçici veri klasörü) pencere göstermeden başlatır ve şunları sınar:
`node:sqlite` + FTS5, sunucunun yalnız 127.0.0.1'de olması, oturum (ana süreç ve pencere), `/api/threads`,
statik arayüz, yalıtım ayarları, dış adrese gezinmenin engellenmesi, izinler.
Paketlenmiş ikiliyi sınamak için: `node self-test.js dist/Kumru-0.1.0-linux-x86_64.AppImage`.
Linux'ta ekran yoksa `xvfb-run` gerekir.

## Bilinen sınırlar

- İmzasız. Windows'ta SmartScreen "Windows kişisel bilgisayarınızı korudu" uyarısı gösterir:
  "Ek bilgi" > "Yine de çalıştır". macOS paketi Apple geliştirici sertifikasıyla değil yalnız yerel (ad-hoc)
  imzalıdır; Gatekeeper engeller: Sistem Ayarları > Gizlilik ve Güvenlik > "Yine de Aç". (Bu adımlar işletim
  sistemlerinin bilinen davranışıdır; Kumru paketleriyle henüz denenmedi.)
- Otomatik güncelleme yok: yeni sürüm elle indirilip kurulur.
- Okunmamış sayısı: macOS dock'ta ve tepsi ipucunda sayı; Windows görev çubuğunda yalnız kırmızı nokta;
  Linux'ta masaüstü ortamı destekliyorsa. Yalnız Linux'ta (ekransız) çalıştırıldı, görsel olarak doğrulanmadı.
- Sistem tepsisi olmayan Linux masaüstlerinde "kapatınca tepsiye küçült" etkisizdir (kapatınca çıkar).
- Menü, tepsi, bildirim ve pencere görünümü gerçek bir ekranda henüz gözle denenmedi.

---

## English (short)

Electron shell for Kumru. It starts the Kumru server in-process on `127.0.0.1` (free port), signs the window in
with the one-time launch key, and keeps data in `~/.kumru` (`--data <dir>` to change, `--demo` for a fake mailbox).

```sh
npm ci && cd desktop && npm install
npm start          # or: npm run demo
npm test           # headless self-test (needs xvfb-run on a display-less Linux)
npm run dist       # installer for the current OS in desktop/dist/
```

Security: sandboxed renderer, no preload, no Node integration; the window never leaves its own origin and
external links open in the default browser; every permission except notifications is denied; no telemetry,
no auto-update. Builds are unsigned (macOS: ad-hoc only), so Windows SmartScreen ("More info" > "Run anyway")
and macOS Gatekeeper (System Settings > Privacy & Security > "Open Anyway") will warn.
Only the Linux AppImage has been built and tested so far; Windows and macOS builds come from the release workflow
and are untested.
