import UIKit
import WebKit

// Yaşam döngüsü UIKit ile (sahne temsilcisi): tek pencere, kökü WebViewController. SwiftUI kullanılmıyor.

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    /// Motoru başlatır ve web görünümünü tutar; uygulama boyunca yaşar.
    lazy var shell = Shell()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        true
    }

    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene, let app = UIApplication.shared.delegate as? AppDelegate else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = WebViewController(webView: app.shell.webView)
        window.makeKeyAndVisible()
        self.window = window
    }
}

/// Web görünümünü ekranı kaplayacak biçimde yerleştirir (çentik ve alt çubuk boşluğunu sayfa kendi yönetir:
/// viewport-fit=cover + env(safe-area-inset-*)). Klavye açılınca görünümün altı klavyenin üstüne çekilir, sayfa
/// (100dvh) ona göre küçülür; odaklanan alan ve alt çubuklar görünür kalır. Görünüm hiç küçülmeyince WKWebView
/// sayfayı yukarı kaydırıyor, yazma penceresinin üstü ekrandan çıkıyordu (ios/DURUM.md, tur 2 deneme 3).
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
            webView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])

        // GEÇİCİ TANI (tur 2 deneme 10): web içeriğindeki kaydırma görünümlerinde dokunuş geciktirmeyi kapat.
        if ProcessInfo.processInfo.arguments.contains("-kumruTaniGecikmesiz") {
            Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in
                guard let self else { return }
                var stack: [UIView] = [self.webView]
                while let v = stack.popLast() {
                    (v as? UIScrollView)?.delaysContentTouches = false
                    stack.append(contentsOf: v.subviews)
                }
            }
        }
    }
}
