import ExpoModulesCore
// Yalnız bu modülün içinde: uygulama hedefi KumruFFI modül haritasını görmeden KumruEngine'i içe aktarabilsin.
@_implementationOnly import KumruFFI

// Gömülü Rust motoru (ios/kumru-ffi, C arayüzü kumru.h). Eski Swift kabuğundaki (ios/Kumru/Shell.swift) düzenin aynısı:
// motor 127.0.0.1'de başlar, arayüz HTTP API'ye bağlanır; açılış anahtarı token olarak verilir (POST /api/login {key}).
public class KumruEngineModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KumruEngine")

    // Motoru başlatır (çalışıyorsa aynı portu döner) ve tek kullanımlık yeni bir açılış anahtarı üretir.
    AsyncFunction("start") { (demo: Bool) -> [String: String] in
      if demo { setenv("KUMRU_DEMO", "1", 1) } else { unsetenv("KUMRU_DEMO") }
      let dirs = try MotorKlasorleri.hazirla(
        FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
      let port = kumru_start(dirs.data.path, dirs.web.path)
      guard port > 0 else { throw MotorBaslamadi(port) }
      guard let key = kumru_launch_key() else { throw MotorBaslamadi(0) }
      defer { kumru_string_free(key) }
      return ["baseUrl": "http://127.0.0.1:\(port)", "token": String(cString: key)]
    }

    // Motoru durdurur, portu bırakır (çalışmıyorsa bir şey yapmaz).
    AsyncFunction("stop") { kumru_stop() }
  }
}

enum MotorKlasorleri {
  /// Veri klasörü ve motorun zorunlu tuttuğu web klasörü. Yerel arayüz web/ dosyalarını kullanmaz; motor açılışta
  /// web klasöründe index.html arar (kumru-ffi engine.rs), o yüzden boş bir sayfa yazılır.
  static func hazirla(_ support: URL) throws -> (data: URL, web: URL) {
    let root = support.appendingPathComponent("motor", isDirectory: true)
    let data = root.appendingPathComponent("veri", isDirectory: true)
    let web = root.appendingPathComponent("web", isDirectory: true)
    let fm = FileManager.default
    try fm.createDirectory(at: data, withIntermediateDirectories: true)
    try fm.createDirectory(at: web, withIntermediateDirectories: true)
    let index = web.appendingPathComponent("index.html")
    if !fm.fileExists(atPath: index.path) { try Data("<!doctype html><meta charset=utf-8>".utf8).write(to: index) }
    return (data, web)
  }
}

final class MotorBaslamadi: GenericException<Int32>, @unchecked Sendable {
  override var reason: String { "motor başlatılamadı (kod \(param))" }
}
