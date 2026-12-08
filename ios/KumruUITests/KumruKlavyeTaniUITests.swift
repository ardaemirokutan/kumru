import XCTest

/// GEÇİCİ TANI (tur 2 deneme 9). Bilinen: yazma penceresinde klavye açıkken ("Kime" odakta) BAŞKA bir metin alanına
/// (Konu, gövde) dokununca uygulama UIKit içinde çöküyor; başlığa dokunmak çökertmiyor (deneme 8).
/// Bu sınamalar tek değişkeni değiştirerek hangisinin çökmeyi kaldırdığını ölçer. Karar verilince dosya silinir.
final class KumruKlavyeTaniUITests: XCTestCase {
    private let app = XCUIApplication()

    private func shot(_ name: String) {
        sleep(2)
        let screenshot = XCUIScreen.main.screenshot()
        if let dir = ProcessInfo.processInfo.environment["EKRAN_KLASORU"] {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
        }
    }

    /// Yazma penceresini açar, klavyeyi bekler; "Konu" etiketinin çerçevesini döner.
    private func openCompose(_ name: String, turkish: Bool = true, extra: [String] = []) -> CGRect {
        continueAfterFailure = false
        app.launchArguments = (turkish ? ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"] : []) + extra
        app.launch()
        let compose = app.webViews.buttons.matching(NSPredicate(format: "label == %@", turkish ? "Yeni posta" : "New mail"))
        XCTAssertTrue(compose.firstMatch.waitForExistence(timeout: 90))
        for i in 0..<compose.count where compose.element(boundBy: i).isHittable { compose.element(boundBy: i).tap(); break }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "klavye açılmadı")
        let subject = app.webViews.staticTexts[turkish ? "Konu" : "Subject"].firstMatch
        XCTAssertTrue(subject.waitForExistence(timeout: 10))
        sleep(2) // klavye ve pencere animasyonu bitsin
        let bars = app.toolbars.buttons.allElementsBoundByIndex.map { "\($0.label)|\($0.identifier)" }
        let keys = app.keyboards.buttons.allElementsBoundByIndex.map { "\($0.label)|\($0.identifier)" }
        print("KUMRU-TANI \(name) konu=\(subject.frame) klavye=\(app.keyboards.firstMatch.frame) araççubuğu=\(bars) klavyeDüğmeleri=\(keys.suffix(8))")
        return subject.frame
    }

    /// Eylemden sonra uygulama yaşıyor mu; yaşıyorsa yazı yazar ve görüntü alır.
    private func finish(_ name: String) {
        let died = app.wait(for: .notRunning, timeout: 4)
        print("KUMRU-TANI \(name) SONUÇ=\(died ? "ÇÖKTÜ" : "yaşıyor")")
        XCTAssertFalse(died, "\(name): uygulama kapandı")
        app.typeText("abc")
        shot("tani-\(name)")
    }

    private func tapAt(_ x: CGFloat, _ y: CGFloat) {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)).tap()
    }

    /// Kabuğun dört görünüm ayarı (bounces, isOpaque, arka plan, contentInsetAdjustment) olmadan.
    func testA_SadeKabukKonu() {
        let s = openCompose("sade", extra: ["-kumruTaniSade"])
        tapAt(app.frame.midX, s.midY)
        finish("sade")
    }

    /// İngilizce arayüz ve klavye (dil bağımsız değişkenleri olmadan).
    func testB_IngilizceKonu() {
        let s = openCompose("ingilizce", turkish: false)
        tapAt(app.frame.midX, s.midY)
        finish("ingilizce")
    }

    /// Koordinat yerine öğe dokunuşu: Konu satırındaki metin alanı.
    func testC_OgeDokunusuKonu() {
        let s = openCompose("oge")
        let fields = app.webViews.textFields.allElementsBoundByIndex
        print("KUMRU-TANI oge alanlar=\(fields.map { "\($0.frame)" })")
        guard let field = fields.min(by: { abs($0.frame.midY - s.midY) < abs($1.frame.midY - s.midY) }) else { return XCTFail("metin alanı yok") }
        field.tap()
        finish("oge")
    }

    /// Zaten odakta olan alana (Kime) dokunuş: odak değişmez.
    func testD_AyniAlanKime() {
        let s = openCompose("ayni")
        let to = app.webViews.staticTexts["Kime"].firstMatch
        tapAt(app.frame.midX, to.exists ? to.frame.midY : s.midY - 45)
        finish("ayni")
    }

    /// Önce klavyeyi kapat (araç çubuğundaki onay düğmesi), sonra Konu'ya dokun: klavye kapalıyken odaklanma.
    func testE_KlavyeKapaliKonu() {
        let s = openCompose("kapali")
        let done = app.toolbars.buttons.matching(NSPredicate(format: "label IN %@ OR identifier IN %@", ["Bitti", "Done", "Tamam"], ["Done", "done"])).firstMatch
        guard done.exists else { return XCTFail("klavyeyi kapatma düğmesi bulunamadı (günlükte araççubuğu listesi)") }
        done.tap()
        sleep(2)
        print("KUMRU-TANI kapali klavye kapandı=\(!app.keyboards.firstMatch.exists)")
        let subject = app.webViews.staticTexts["Konu"].firstMatch
        tapAt(app.frame.midX, subject.exists ? subject.frame.midY : s.midY)
        finish("kapali")
    }

    /// Web görünümüne dokunmadan odak değiştir: araç çubuğundaki "sonraki alan" düğmesi.
    func testF_SonrakiAlanDugmesi() {
        _ = openCompose("sonraki")
        let next = app.toolbars.buttons.matching(NSPredicate(format: "label IN %@ OR identifier IN %@", ["Sonraki", "Next", "İleri"], ["Next", "next"])).firstMatch
        guard next.exists else { return XCTFail("sonraki alan düğmesi bulunamadı (günlükte araççubuğu listesi)") }
        next.tap()
        finish("sonraki")
    }

    /// Yazma penceresi dışında: arama kutusu odaktayken (klavye açık) listedeki bir konuşmaya dokunuş ve geri dönüp
    /// yeniden arama kutusuna dokunuş. Metin alanları arası geçiş değil; karşılaştırma için.
    func testG_AramaSonraSatir() {
        continueAfterFailure = false
        app.launchArguments = ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"]
        app.launch()
        let field = app.webViews.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 90))
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20))
        sleep(2)
        let row = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Cumartesi kahvaltı?")).firstMatch
        tapAt(row.frame.midX, row.frame.midY)
        let died = app.wait(for: .notRunning, timeout: 4)
        print("KUMRU-TANI arama-satir SONUÇ=\(died ? "ÇÖKTÜ" : "yaşıyor")")
        XCTAssertFalse(died)
        shot("tani-arama-satir")
    }
}
