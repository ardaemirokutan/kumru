import XCTest

/// Simülatörde uçtan uca: uygulama açılır, gömülü motor arayüzü sunar, giriş akışı (anahtar -> çerez) çalışır,
/// arka plandan dönüşte ölmüş motor yeniden başlatılır.
final class KumruUITests: XCTestCase {
    private let app = XCUIApplication()

    /// Ekran görüntüsünü hem sınama sonucuna ekler hem (EKRAN_KLASORU verilmişse) dosyaya yazar.
    private func shot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["EKRAN_KLASORU"] {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
        }
    }

    private func element(containing text: String) -> XCUIElement {
        app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    func testArayuzYuklenirVeMotorYenidenBaslar() {
        continueAfterFailure = false
        app.launchArguments = ["-kumruTestStopInBackground"]
        app.launch()
        shot("1-acilis")

        // Gelen kutusu satırı yalnız oturum çerezi alındıysa gelir (/api/threads çerezsiz 401 döner).
        XCTAssertTrue(element(containing: "Yer tutucu motor: 1. başlatma").waitForExistence(timeout: 90), "arayüz yüklenmedi:\n\(app.debugDescription)")
        sleep(2) // erişilebilirlik ağacı ilk çizimden önce hazır olabiliyor; görüntü boş çıkmasın
        shot("2-gelen-kutusu")

        // Arka plan: sınama bayrağı motoru durdurur. Öne gelince kabuk yanıt alamaz, motoru yeniden başlatıp arayüzü yükler.
        XCUIDevice.shared.press(.home)
        sleep(3)
        app.activate()
        XCTAssertTrue(element(containing: "Yer tutucu motor: 2. başlatma").waitForExistence(timeout: 60), "motor yeniden başlamadı:\n\(app.debugDescription)")
        shot("3-arka-plandan-donus")

        // Klavye: arama kutusuna dokun. Simülatörde yazılım klavyesi kapalı olabilir; bu yüzden yalnız görüntü alınır, koşul aranmaz.
        let search = app.webViews.searchFields.firstMatch
        if search.waitForExistence(timeout: 5) {
            search.tap()
            sleep(2)
            print("KUMRU-SINAMA klavye görünür: \(app.keyboards.count > 0)")
            shot("4-klavye")
        } else {
            print("KUMRU-SINAMA arama kutusu bulunamadı")
        }
    }
}
