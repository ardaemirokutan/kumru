import UIKit
import WebKit

/// Kabuk: motoru (kumru.h) 127.0.0.1'de başlatır, tam ekran WKWebView'u ona açar ve pencereyi kendi kökeninde tutar.
/// Masaüstündeki desktop/main.js ile aynı desen.
final class Shell: NSObject, WKNavigationDelegate {
    let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
    private var port: Int32 = 0
    private var loads = 0
    private var observers: [NSObjectProtocol] = []

    override init() {
        super.init()
        webView.navigationDelegate = self
        // Yakınlaştırma kapalı: yoksa iOS, yazı boyutu 16 px'ten küçük bir alana odaklanınca sayfayı büyütüp yana kaydırır.
        // shortcut: görme güçlüğü olanlar için iki parmakla büyütme de kapanır; web/ alanları 16 px olunca bu betik kaldırılabilir.
        webView.configuration.userContentController.addUserScript(WKUserScript(
            source: "document.querySelector('meta[name=viewport]').content += ', maximum-scale=1, user-scalable=no'",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        webView.scrollView.contentInsetAdjustmentBehavior = .never // güvenli alan boşluklarını sayfanın CSS'i verir
        webView.scrollView.bounces = false                         // uygulama kabuğu lastik gibi esnemesin; listeler kendi içinde kayar
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground                // sayfa gelene kadar beyaz parlama olmasın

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

    // Web görünümü kendi kökeni dışına gezinmez: dış bağlantılar Safari'de (mailto: Mail'de) açılır.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let mainFrame = action.targetFrame?.isMainFrame ?? true // hedef çerçeve yoksa yeni pencere isteğidir (target=_blank)
        let blank = ["about:blank", "about:srcdoc"].contains(url.absoluteString) // hata sayfası ve e-posta iframe'i (srcdoc)
        if isOwn(url) || blank { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        // Alt çerçeve (e-posta içeriği) kendi kendine tarayıcı açamaz.
        if mainFrame, ["http", "https", "mailto"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
    }

    // iOS bellek baskısında web içerik sürecini öldürebilir: boş sayfa kalmasın.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadUI()
    }
}
