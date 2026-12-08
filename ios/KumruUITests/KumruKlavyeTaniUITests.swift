import XCTest

/// GEÇİCİ TANI (tur 2 deneme 10). Bilinen (deneme 8-9): klavye açıkken web görünümünde odağı değiştiren bir dokunuş
/// (başka metin alanı, liste satırı) uygulamayı UIKit içinde çökertiyor; başlığa dokunuş, klavyeyi önce kapatmak ve
/// araç çubuğundaki "Sonraki" çökertmiyor. Kabuğun görünüm ayarları, dil ve dokunuş türü etkisiz.
/// Bu denemede ölçülen: SwiftUI kaldırıldıktan sonra (UIKit yaşam döngüsü) çökme sürüyor mu; sürüyorsa kaydırma
/// görünümlerinde dokunuş geciktirmeyi kapatmak ("-kumruTaniGecikmesiz") kaldırıyor mu. Karar verilince dosya silinir.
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

    private func launch(_ extra: [String]) {
        continueAfterFailure = false
        app.launchArguments = ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"] + extra
        app.launch()
    }

    private func finish(_ name: String, type: Bool) {
        let died = app.wait(for: .notRunning, timeout: 4)
        print("KUMRU-TANI \(name) SONUÇ=\(died ? "ÇÖKTÜ" : "yaşıyor")")
        XCTAssertFalse(died, "\(name): uygulama kapandı")
        if type { app.typeText("abc") }
        shot("tani-\(name)")
    }

    /// Yazma penceresi: klavye açıkken (Kime odakta) Konu alanına öğe dokunuşu.
    private func subject(_ name: String, _ extra: [String]) {
        launch(extra)
        let compose = app.webViews.buttons.matching(NSPredicate(format: "label == %@", "Yeni posta"))
        XCTAssertTrue(compose.firstMatch.waitForExistence(timeout: 90))
        for i in 0..<compose.count where compose.element(boundBy: i).isHittable { compose.element(boundBy: i).tap(); break }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "klavye açılmadı")
        sleep(2)
        let label = app.webViews.staticTexts["Konu"].firstMatch
        let fields = app.webViews.textFields.allElementsBoundByIndex
        guard let field = fields.min(by: { abs($0.frame.midY - label.frame.midY) < abs($1.frame.midY - label.frame.midY) }) else { return XCTFail("metin alanı yok") }
        field.tap()
        finish(name, type: true)
    }

    /// Gelen kutusu: arama kutusu odaktayken (klavye açık) liste satırına dokunuş.
    private func row(_ name: String, _ extra: [String]) {
        launch(extra)
        let field = app.webViews.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 90))
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "klavye açılmadı")
        sleep(2)
        let target = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Cumartesi kahvaltı?")).firstMatch
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: target.frame.midX, dy: target.frame.midY)).tap()
        finish(name, type: false)
    }

    func testA_UIKitKonu() { subject("uikit-konu", []) }
    func testB_UIKitSatir() { row("uikit-satir", []) }
    func testC_GecikmesizKonu() { subject("gecikmesiz-konu", ["-kumruTaniGecikmesiz"]) }
    func testD_GecikmesizSatir() { row("gecikmesiz-satir", ["-kumruTaniGecikmesiz"]) }
}
