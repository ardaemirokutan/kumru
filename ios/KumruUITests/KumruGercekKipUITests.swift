import XCTest

/// Gerçek kip (Release yapılandırması, KUMRU_DEMO yok): boş veri klasörüyle ilk açılışta hesap ekleme sihirbazı gelir.
/// Yalnız Release derlemesine karşı çalıştırılır (ios.yml); demo sınamaları bu sınıfı atlar.
final class KumruGercekKipUITests: XCTestCase {
    func testIlkAcilisSihirbaz() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"]
        app.launch()
        let label = { (text: String) in
            app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        }
        XCTAssertTrue(label("hoş geldiniz").waitForExistence(timeout: 90), "sihirbaz gelmedi:\n\(app.debugDescription)")
        XCTAssertTrue(label("Gmail").waitForExistence(timeout: 10), "sağlayıcı listesi yok:\n\(app.debugDescription)")
        XCTAssertFalse(label("Kapadokya gezisi planı").exists, "gerçek kipte demo postası görünüyor")
        sleep(2)
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = "13-gercek-kip-sihirbaz"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["EKRAN_KLASORU"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("13-gercek-kip-sihirbaz.png"))
        }
    }
}
