# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir).

- **Durum:** hat yer tutucu motorla uçtan uca YEŞİL. CI denemesi: 2 / 12 (ikisi de yeşil).
- **Son çalışma (deneme 2):** https://github.com/ardaemirokutan/kumru/actions/runs/48044733706 (commit cfa7ff5, 9 dk).
  Koşucu `macos-26` (imaj macos-26-arm64 20261130.0538, macOS 26.7.2, arm64), Xcode 26.6 (17F113),
  Rust 1.100.1, XcodeGen 2.49.0, simülatör iPhone 17 Pro / iOS 26.5. XCUITest 1/1 geçti (90 sn).
  Süreler: Rust hedefleri 5 sn, motor sınaması 5 sn, kitaplık+web+simge 3 sn, XcodeGen 1 sn, simülatör açılışı 95 sn,
  simülatör derlemesi 156 sn, XCUITest 163 sn, simctl doğrulaması 36 sn, cihaz derleme denetimi 46 sn.
- **Ekran görüntülerinde görülen:** gelen kutusu "1. başlatma"; arka plandan dönüşte "2. başlatma"; arama kutusuna
  odaklanınca klavye açık ve sayfa yerinde; simctl ile ayrı açılışta yine gelen kutusu.
- **Deneme 1** (https://github.com/ardaemirokutan/kumru/actions/runs/48042136664) de yeşildi ama iki kusur gösterdi:
  "2-gelen-kutusu" ilk çizimden önce alınmıştı (boş), arama kutusuna odaklanınca iOS sayfayı büyütüp yana kaydırıyordu.
  Deneme 2'de düzeltildi (2 sn bekleme; kabuk yakınlaştırmayı kapatıyor).
- **Son hata:** yok
- **Sıradaki adım:** `kumru-core` hazır olunca `ios/README.md` "Gerçek motora geçiş" adımları. İlk iş, motorun C
  bağımlılıklarının (TLS, SQLite) `aarch64-apple-ios-sim` ve `aarch64-apple-ios` için derlendiğini bu hatta görmek.
