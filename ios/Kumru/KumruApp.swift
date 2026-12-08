import SwiftUI
import WebKit

@main
struct KumruApp: App {
    private let shell = Shell()

    var body: some Scene {
        WindowGroup {
            // Sayfa güvenli alanı kendi yönetir (viewport-fit=cover + env(safe-area-inset-*)); klavyede görünümü
            // SwiftUI küçültmez, odaklanan alanı WKWebView kendisi görünür kılar.
            WebView(webView: shell.webView).ignoresSafeArea()
        }
    }
}

private struct WebView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
