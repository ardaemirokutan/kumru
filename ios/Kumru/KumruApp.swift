import SwiftUI
import WebKit

@main
struct KumruApp: App {
    private let shell = Shell()

    var body: some Scene {
        WindowGroup {
            // Sayfa çentik ve alt çubuk boşluğunu kendi yönetir (viewport-fit=cover + env(safe-area-inset-*)).
            // Klavye alanı ise yok sayılmaz: SwiftUI görünümü klavyenin üstüne kadar küçültür, sayfa da (100dvh) ona uyar.
            // Tümü yok sayılınca WKWebView sayfayı yukarı kaydırıyor, yazma penceresinin üstü ekrandan çıkıyordu.
            WebView(webView: shell.webView).ignoresSafeArea(.container)
        }
    }
}

private struct WebView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
