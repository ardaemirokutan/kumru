import SwiftUI
import WebKit

@main
struct KumruApp: App {
    private let shell = Shell()

    var body: some Scene {
        WindowGroup {
            // SwiftUI hiçbir güvenli alanı (klavye dahil) uygulamaz: çentik ve alt çubuk boşluğunu sayfa kendi yönetir
            // (viewport-fit=cover + env(safe-area-inset-*)), klavyeyi WebViewController yönetir.
            WebViewHost(webView: shell.webView).ignoresSafeArea()
        }
    }
}

private struct WebViewHost: UIViewControllerRepresentable {
    let webView: WKWebView
    func makeUIViewController(context: Context) -> WebViewController { WebViewController(webView: webView) }
    func updateUIViewController(_ controller: WebViewController, context: Context) {}
}

/// Web görünümünü ekranı kaplayacak biçimde yerleştirir; klavye açılınca görünümün altı klavyenin üstüne çekilir,
/// sayfa (100dvh) ona göre küçülür ve odaklanan alan ile alt çubuklar görünür kalır.
/// Geçmiş: (1) görünüm hiç küçülmeyince WKWebView sayfayı yukarı kaydırıyor, yazma penceresinin üstü ekrandan
/// çıkıyordu; (2) küçültmeyi SwiftUI'ye bırakınca (`ignoresSafeArea(.container)`) simülatörde posta gövdesine
/// dokunuş UIKit içinde çöküyordu (ios/DURUM.md, tur 2 deneme 4 ve 6).
final class WebViewController: UIViewController {
    private let webView: WKWebView

    init(webView: WKWebView) {
        self.webView = webView
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("yalnız kodla kurulur") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        // Klavye kapalıyken kılavuz ekranın en altında dursun (web görünümü alt çubuğun altına kadar uzansın).
        if #available(iOS 17.0, *) { view.keyboardLayoutGuide.usesBottomSafeArea = false }
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // GEÇİCİ TANI (tur 2 deneme 8): "-kumruTestKlavyePin" ile görünüm küçülmez, kaydırma sıfırda tutulur.
            webView.bottomAnchor.constraint(equalTo: pin ? view.bottomAnchor : view.keyboardLayoutGuide.topAnchor),
        ])
        if pin { webView.scrollView.delegate = self }
    }

    private let pin = ProcessInfo.processInfo.arguments.contains("-kumruTestKlavyePin")
}

extension WebViewController: UIScrollViewDelegate {
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        if scrollView.contentOffset != .zero { scrollView.contentOffset = .zero }
    }
}
