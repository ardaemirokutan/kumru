import XCTest

/// GEÇİCİ TANI (tur 2 deneme 8): klavye açıkken yazma penceresinde dokunuş hangi kipte, nereye dokununca çöküyor?
/// Kipler: "kucult" (web görünümü klavyenin üstüne küçülür) ve "pin" (küçülmez, kaydırma sıfırda tutulur).
/// Karar verilince bu dosya ve KumruApp.swift'teki "-kumruTestKlavyePin" anahtarı silinir.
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

    private func run(pin: Bool, target: String) {
        continueAfterFailure = false
        let mode = pin ? "pin" : "kucult"
        app.launchArguments = ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"] + (pin ? ["-kumruTestKlavyePin"] : [])
        app.launch()
        let compose = app.webViews.buttons.matching(NSPredicate(format: "label == %@", "Yeni posta"))
        XCTAssertTrue(compose.firstMatch.waitForExistence(timeout: 90))
        for i in 0..<compose.count where compose.element(boundBy: i).isHittable { compose.element(boundBy: i).tap(); break }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "klavye açılmadı")
        let title = app.webViews.staticTexts["Yeni posta"].firstMatch
        let send = app.webViews.buttons["Gönder"].firstMatch
        let subject = app.webViews.staticTexts["Konu"].firstMatch
        let keyboard = app.keyboards.firstMatch.frame
        print("KUMRU-TANI \(mode) başlık=\(title.frame) hittable=\(title.isHittable) konu=\(subject.frame) gönder=\(send.frame) hittable=\(send.isHittable) klavye=\(keyboard)")
        shot("tani-\(mode)-\(target)-0")
        let point: CGPoint
        switch target {
        case "baslik": point = CGPoint(x: title.frame.midX, y: title.frame.midY)
        case "konu": point = CGPoint(x: app.frame.midX, y: subject.frame.midY)
        default: point = CGPoint(x: app.frame.midX, y: (subject.frame.maxY + send.frame.minY) / 2)
        }
        print("KUMRU-TANI \(mode) \(target) dokunuş=\(point)")
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point.x, dy: point.y)).tap()
        sleep(2)
        print("KUMRU-TANI \(mode) \(target) dokunuştan sonra çalışıyor=\(app.state == .runningForeground)")
        XCTAssertEqual(app.state, .runningForeground, "\(mode)/\(target): dokunuşta uygulama kapandı")
        app.typeText("abc")
        shot("tani-\(mode)-\(target)-1")
    }

    func testKucultBaslik() { run(pin: false, target: "baslik") }
    func testKucultKonu() { run(pin: false, target: "konu") }
    func testKucultGovde() { run(pin: false, target: "govde") }
    func testPinBaslik() { run(pin: true, target: "baslik") }
    func testPinKonu() { run(pin: true, target: "konu") }
    func testPinGovde() { run(pin: true, target: "govde") }
}
