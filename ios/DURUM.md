# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir).

- **CI denemesi:** 2 / 12 (itildi, sonuç bekleniyor)
- **Deneme 1:** YEŞİL. https://github.com/ardaemirokutan/kumru/actions/runs/48042136664 (13 dk).
  Koşucu `macos-26` (imaj macos-26-arm64 20261130.0538, macOS 26.7.2), Xcode 26.6 (17F113), Rust 1.100.1,
  simülatör iPhone 17 Pro / iOS 26.5. XCUITest 1/1 geçti (46,9 sn).
  Ekran görüntülerinde iki kusur görüldü: (a) "2-gelen-kutusu" ilk çizimden önce alınmış, boş; (b) arama kutusuna
  odaklanınca iOS sayfayı büyütüp yana kaydırıyor (alan yazısı 16 px'ten küçük).
- **Deneme 2'de değişen:** görüntüden önce 2 sn bekleme; kabuk yakınlaştırmayı kapatan kullanıcı betiği ekliyor.
- **Son hata:** yok
- **Sıradaki adım:** deneme 2'nin ekran görüntülerine bak (2 dolu mu, 4'te sayfa yana kaymış mı).
