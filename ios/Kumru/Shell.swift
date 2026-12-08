import UIKit
import WebKit

/// Kabuk: motoru (kumru.h) 127.0.0.1'de başlatır, tam ekran WKWebView'u ona açar ve pencereyi kendi kökeninde tutar.
/// Masaüstündeki desktop/main.js ile aynı desen.
final class Shell: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    private var port: Int32 = 0
    private var loads = 0
    private var observers: [NSObjectProtocol] = []
    private var downloads: [ObjectIdentifier: (dir: URL, file: URL)] = [:] // süren indirme -> (kendi geçici klasörü, dosya)

    override init() {
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        // GEÇİCİ TANI (tur 2 deneme 9): "-kumruTaniSade" ile bu dört görünüm ayarı atlanır.
        if !ProcessInfo.processInfo.arguments.contains("-kumruTaniSade") {
        webView.scrollView.contentInsetAdjustmentBehavior = .never // güvenli alan boşluklarını sayfanın CSS'i verir
        webView.scrollView.bounces = false                         // uygulama kabuğu lastik gibi esnemesin; listeler kendi içinde kayar
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground                // sayfa gelene kadar beyaz parlama olmasın
        }

        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.checkEngine()
        })
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            // Yalnız arayüz sınaması için: iOS'un askıdaki uygulamanın dinleme soketini geri almasını taklit eder.
            if ProcessInfo.processInfo.arguments.contains("-kumruTestStopInBackground") { kumru_stop() }
        })
        startEngine()
    }

    /// Motoru (gerekirse yeniden) başlatır ve arayüzü yükler.
    private func startEngine() {
        kumru_stop()
        #if KUMRU_DEMO
        // Demo kipi: uydurma posta kutusu, bellekte. Yalnız KUMRU_DEMO derleme koşuluyla (project.yml: Debug) açılır.
        setenv("KUMRU_DEMO", "1", 1)
        #endif
        let files = FileManager.default
        guard let support = try? files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true),
              let web = Bundle.main.resourceURL?.appendingPathComponent("web") else { return showError("klasörler bulunamadı") }
        port = kumru_start(support.appendingPathComponent("Kumru").path, web.path)
        guard port > 0 else { return showError("motor başlatılamadı (kod \(port))") }
        loadUI()
    }

    /// Arayüzü yeni bir açılış anahtarıyla baştan yükler (docs/API.md: anahtar `#key=` ile verilir, sayfa onu /api/login'e gönderir).
    private func loadUI() {
        guard let key = kumru_launch_key() else { return showError("açılış anahtarı alınamadı") }
        defer { kumru_string_free(key) }
        // Sorgu her yüklemede değişir: yalnız `#...` değişseydi WKWebView sayfayı yeniden yüklemezdi.
        loads += 1
        webView.load(URLRequest(url: URL(string: "http://127.0.0.1:\(port)/?y=\(loads)#key=\(String(cString: key))")!))
    }

    /// Öne gelince: iOS askıdayken dinleme soketini geri almış olabilir (Apple TN2277). Motor yanıt vermiyorsa yeniden başlat.
    private func checkEngine() {
        guard port > 0, let url = URL(string: "http://127.0.0.1:\(port)/api/session") else { return startEngine() }
        var request = URLRequest(url: url)
        request.timeoutInterval = 2
        URLSession(configuration: .ephemeral).dataTask(with: request) { [weak self] _, response, _ in
            if (response as? HTTPURLResponse)?.statusCode != 200 {
                DispatchQueue.main.async { self?.startEngine() }
            }
        }.resume()
    }

    private func showError(_ text: String) {
        webView.loadHTMLString("<meta name=viewport content='width=device-width'><body style='font:17px -apple-system;padding:80px 24px'><h1>Kumru açılamadı</h1><p>\(text)</p>", baseURL: nil)
    }

    private func isOwn(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == "127.0.0.1" && url.port == Int(port)
    }

    private func openExternally(_ url: URL) {
        if ["http", "https", "mailto"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
    }

    // MARK: Gezinme: web görünümü kendi kökeni dışına gitmez; dış bağlantılar Safari'de (mailto: Mail'de) açılır.

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        // `download` öznitelikli bağlantı: doğrudan ek (kendi kökenimiz) ya da arayüzün bellekte hazırladığı ek (blob:).
        if action.shouldPerformDownload, isOwn(url) || url.scheme == "blob" { return decisionHandler(.download) }
        let blank = ["about:blank", "about:srcdoc"].contains(url.absoluteString) // hata sayfası ve e-posta iframe'i (srcdoc)
        if isOwn(url) || blank { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        // Hedef çerçeve yoksa yeni pencere isteğidir (target=_blank; e-posta içindeki bağlantılar da böyle gelir).
        // E-posta iframe'inin kendi içinde başka yere gitmesi ise sessizce engellenir.
        if action.targetFrame?.isMainFrame ?? true { openExternally(url) }
    }

    // window.open(): yeni pencere açılmaz; dış adres sistemde açılır.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, !isOwn(url) { openExternally(url) }
        return nil
    }

    // `Content-Disposition: attachment` yanıtları (ek, .eml) ve gösterilemeyen türler indirilir.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        decisionHandler(disposition.lowercased().hasPrefix("attachment") || !response.canShowMIMEType ? .download : .allow)
    }

    // iOS bellek baskısında web içerik sürecini öldürebilir: boş sayfa kalmasın.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadUI()
    }

    // MARK: İndirme: dosya geçici klasöre iner, sonra paylaşım sayfası açılır (Dosyalar'a kaydet, başka uygulamada aç).

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        // Her indirme kendi boş klasörüne iner; temizlikte tam olarak o klasör silinir.
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true).standardizedFileURL
        guard (try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)) != nil else { return completionHandler(nil) }
        // Önerilen ad sunucudan (e-posta ekinden) gelir: yalnız son parçası alınır; boş, ".", ".." ya da gizli ad yerine sabit ad.
        var name = (suggestedFilename as NSString).lastPathComponent
        if name.isEmpty || name.hasPrefix(".") || name.contains("/") { name = "ek" }
        let file = dir.appendingPathComponent(name, isDirectory: false).standardizedFileURL
        guard file.deletingLastPathComponent().path == dir.path else {
            try? FileManager.default.removeItem(at: dir)
            return completionHandler(nil) // klasörün dışına çıkan yol: indirme iptal
        }
        downloads[ObjectIdentifier(download)] = (dir, file)
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let (dir, file) = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = webView
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: dir) }
        webView.window?.rootViewController?.present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let (dir, _) = downloads.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: dir) }
    }
}
