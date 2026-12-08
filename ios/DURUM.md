# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir).

- **CI denemesi:** 1 / 12 (itildi, sonuç bekleniyor)
- **Yerelde doğrulanan:** `kumru-ffi` sınaması (Docker `rust:1.100.1`, `cargo test`) geçti; yer tutucu motor masaüstü tarayıcıda (393x852) Kumru gelen kutusunu gösterdi.
- **Henüz doğrulanmayan:** Swift kabuğu, XcodeGen projesi, simülatör, XCUITest (Mac yok; yalnız CI'da görülecek).
- **Son hata:** yok
- **Sıradaki adım:** `gh run watch` ile ilk çalışmayı izle; kırmızıysa `gh run view --log-failed` ile günlüğü oku, düzelt, yeniden it.
