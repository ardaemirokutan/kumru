import XCTest

/// Simülatörde uçtan uca, gerçek motor (kumru-core) demo kipinde. Her sınama uygulamayı baştan açar; demo kutusu
/// bellekte olduğundan her açılış aynı uydurma postalarla başlar.
final class KumruUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        // Arayüz dili tarayıcı dilinden gelir: Türkçe etiketlerle sınanır.
        app.launchArguments = ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"]
        // Yalnız arka plan sınamasında: uygulama arka plana geçince motor durdurulur (bkz. Shell.swift).
        if name.contains("ArkaPlandanDonus") { app.launchArguments.append("-kumruTestStopInBackground") }
        app.launch()
        // Gelen kutusu satırı yalnız oturum çerezi alındıysa gelir (/api/threads çerezsiz 401 döner).
        XCTAssertTrue(any("Kapadokya gezisi planı").waitForExistence(timeout: 90), "gelen kutusu yüklenmedi:\n\(app.debugDescription)")
    }

    /// Ekran görüntüsünü hem sınama sonucuna ekler hem (EKRAN_KLASORU verilmişse) dosyaya yazar.
    private func shot(_ name: String) {
        sleep(2) // erişilebilirlik ağacı çizimden önce hazır olabiliyor; geçiş animasyonları da bitsin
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

    /// Etiketi verilen metni içeren ilk web öğesi.
    private func any(_ text: String) -> XCUIElement {
        app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    /// Etiketi koşula uyan öğelerden dokunulabilir olan ilkine dokunur (aynı etiket gizli kenar çubuğunda da bulunabilir).
    private func tap(_ format: String, _ text: String, _ type: XCUIElement.ElementType = .any, timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) {
        let matches = app.webViews.descendants(matching: type).matching(NSPredicate(format: format, text))
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            for i in 0..<min(matches.count, 8) {
                let e = matches.element(boundBy: i)
                if e.exists && e.isHittable { return e.tap() }
            }
            usleep(300_000)
        } while Date() < deadline
        XCTFail("dokunulabilir öğe yok: \(text)\n\(app.debugDescription)", file: file, line: line)
    }

    private func search(_ query: String) {
        let field = app.webViews.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText(query + "\n")
    }

    func test1GelenKutusuKonusmaOzet() {
        shot("1-gelen-kutusu")
        tap("label CONTAINS %@", "Cumartesi kahvaltı?")
        XCTAssertTrue(app.webViews.buttons["Özetle"].waitForExistence(timeout: 20), "konuşma açılmadı:\n\(app.debugDescription)")
        XCTAssertTrue(any("Saat 10 sana uyar mı?").exists, "posta gövdesi yok")
        shot("2-konusma")
        tap("label == %@", "Özetle", .button)
        shot("3-ozet")
    }

    func test2YazmaPenceresi() {
        tap("label == %@", "Yeni posta", .button)
        let body = app.webViews.textViews["Posta metni"]
        XCTAssertTrue(body.waitForExistence(timeout: 20), "yazma penceresi açılmadı:\n\(app.debugDescription)")
        // Pencere açılınca "Kime" alanı odaklanır ve klavye gelir. Klavye açıkken pencerenin tamamı klavyenin üstünde
        // görünmeli: başlık ve "Gönder" dokunulabilir, hepsi ekranın içinde.
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10), "klavye açılmadı")
        shot("4-yazma-acik")
        let title = app.webViews.staticTexts["Yeni posta"].firstMatch
        let send = app.webViews.buttons["Gönder"].firstMatch
        XCTAssertTrue(title.isHittable, "klavye açıkken pencere başlığı ekranda değil: \(title.frame)")
        XCTAssertTrue(send.isHittable, "klavye açıkken Gönder düğmesi ekranda değil: \(send.frame)")
        XCTAssertGreaterThanOrEqual(title.frame.minY, 0)
        XCTAssertLessThanOrEqual(send.frame.maxY, keyboard.frame.minY + 1, "Gönder klavyenin altında kalıyor")

        // Gövdeye dokun ve yaz. Web textarea'sına `element.tap()` çalışmıyor (deneme 1-2): başlık ile Gönder arasındaki
        // bölgenin alt yarısına, yani gövdeye, ekran koordinatıyla dokunulur.
        let y = (title.frame.maxY + send.frame.minY * 3) / 4
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.midX, dy: y)).tap()
        sleep(2)
        XCTAssertEqual(app.state, .runningForeground, "gövdeye dokununca uygulama kapandı")
        app.typeText("Merhaba, bu satir simulatorde yazildi.") // odaktaki alana yazar
        shot("4-yazma-klavye")

        // Yazılan metin gövdede ve gövde ekranda, başlığın altında ve klavyenin üstünde.
        let typed = app.webViews.textViews.matching(NSPredicate(format: "value CONTAINS %@", "simulatorde yazildi")).firstMatch
        XCTAssertTrue(typed.waitForExistence(timeout: 10), "yazılan metin gövdede yok:\n\(app.debugDescription)")
        XCTAssertGreaterThanOrEqual(typed.frame.minY, title.frame.maxY - 1, "gövde ekranın üstüne taşıyor: \(typed.frame)")
        XCTAssertLessThan(typed.frame.minY + 40, app.keyboards.firstMatch.frame.minY, "gövdenin başı klavyenin altında: \(typed.frame)")
        XCTAssertTrue(title.isHittable, "yazarken pencere başlığı ekrandan çıktı")
    }

    func test3Arama() {
        search("kapadokya")
        // Arama sonucu: Kapadokya konuşması kalır, ilgisiz konuşma listeden çıkar (FTS5 araması motorda çalışır).
        let other = any("Cumartesi kahvaltı?")
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: other)
        wait(for: [gone], timeout: 20)
        XCTAssertTrue(any("Kapadokya gezisi planı").exists)
        shot("5-arama")
    }

    func test4AyarlarGorunumStili() {
        tap("label == %@", "Klasörler", .button)
        tap("label == %@", "Ayarlar", .button)
        tap("label == %@", "Görünüm")
        XCTAssertTrue(any("Fuşya ve nane").waitForExistence(timeout: 10), "görünüm stilleri yok:\n\(app.debugDescription)")
        shot("6-ayarlar-gorunum")
        tap("label BEGINSWITH %@", "Canlı")
        shot("7-stil-canli")
    }

    func test5KoduKopyala() {
        tap("label BEGINSWITH %@", "Bildirim")
        tap("label == %@", "Kodu kopyala", .button)
        // Düğme sonucu kendisi yazar: "Kopyalandı" ya da "Kopyalanamadı".
        let ok = any("Kopyalandı").waitForExistence(timeout: 5)
        print("KUMRU-SINAMA pano: \(ok ? "Kopyalandı" : (any("Kopyalanamadı").exists ? "Kopyalanamadı" : "sonuç görülmedi"))")
        shot("8-kodu-kopyala")
        XCTAssertTrue(ok, "pano yazılamadı")
    }

    func test6EkIndirme() {
        search("masraf formu")
        tap("label CONTAINS %@", "Ekim masraf formu eksik")
        tap("label CONTAINS %@", "masraf-formu.pdf")
        // İndirme bitince kabuk sistem paylaşım sayfasını açar.
        let sheet = app.otherElements["ActivityListView"]
        let opened = sheet.waitForExistence(timeout: 20)
        shot("9-ek-indirme")
        XCTAssertTrue(opened, "paylaşım sayfası açılmadı:\n\(app.debugDescription)")
    }

    func test7DisBaglantiSafaride() {
        tap("label BEGINSWITH %@", "Fatura")
        tap("label CONTAINS %@", "Re: invoice 2291")
        tap("label CONTAINS %@", "evil.example.net")
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let opened = safari.wait(for: .runningForeground, timeout: 20)
        print("KUMRU-SINAMA Safari öne geldi: \(opened)")
        XCTAssertTrue(opened, "Safari öne gelmedi")
        // Safari öndeyken ekran görüntüsü isteği zaman aşımına uğruyor (deneme 1); görüntü Kumru'ya dönünce alınır.
        // Kumru yerinde kaldı mı: geri dönünce aynı konuşma duruyor olmalı.
        // Safari açılırken doğrudan activate() zaman aşımına uğradı (deneme 3): önce ana ekrana dönülür, sonra Kumru açılır.
        sleep(3)
        XCUIDevice.shared.press(.home)
        sleep(2)
        // Kumru yerinde kaldı mı: kullanıcının yapacağı gibi durum çubuğundaki "geri dön" bağlantısıyla dönülür.
        // (`app.activate()` Safari öndeyken CI simülatöründe "launch" zaman aşımına uğruyordu: deneme 3.)
        let crumb = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["breadcrumb"]
        XCTAssertTrue(crumb.waitForExistence(timeout: 15), "Safari'de Kumru'ya dönüş bağlantısı yok")
        crumb.tap()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30), "Kumru öne gelmedi")
        XCTAssertTrue(any("evil.example.net").waitForExistence(timeout: 20), "Kumru dış adrese gitmiş olabilir")
        shot("10-dis-baglantidan-donus")
    }

    func test8ArkaPlandanDonus() {
        // Aramayla listeyi değiştir; yeniden yükleme olursa arama sıfırlanır ve bu satır geri gelir.
        search("kapadokya")
        let other = any("Cumartesi kahvaltı?")
        wait(for: [expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: other)], timeout: 20)
        // Arka plan: sınama bayrağı motoru durdurur. Öne gelince kabuk yanıt alamaz, motoru yeniden başlatıp arayüzü yükler.
        XCUIDevice.shared.press(.home)
        sleep(3)
        app.activate()
        XCTAssertTrue(other.waitForExistence(timeout: 60), "motor yeniden başlamadı:\n\(app.debugDescription)")
        shot("11-arka-plandan-donus")
    }
}
