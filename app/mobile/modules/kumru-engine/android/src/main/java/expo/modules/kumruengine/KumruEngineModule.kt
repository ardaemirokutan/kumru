package expo.modules.kumruengine

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// Gömülü Rust motoru (ios/kumru-ffi, C arayüzü kumru.h); JNI köprüsü src/main/cpp/kumru_jni.c.
// iOS modülüyle aynı sözleşme: start(demo) -> { baseUrl, token }, token = tek kullanımlık açılış anahtarı.
private object Native {
  init { System.loadLibrary("kumru_engine") }
  external fun start(dataDir: String, webDir: String, demo: Boolean): Int
  external fun launchKey(): String?
  external fun stop()
}

class MotorBaslamadi(code: Int) : CodedException("motor başlatılamadı (kod $code)")

class KumruEngineModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KumruEngine")

    AsyncFunction("start") { demo: Boolean ->
      val context = appContext.reactContext ?: throw MotorBaslamadi(0)
      val root = File(context.filesDir, "motor")
      val data = File(root, "veri").apply { mkdirs() }
      // Motor açılışta web klasöründe index.html arar; yerel arayüz web/ dosyalarını kullanmaz, boş sayfa yeter.
      val web = File(root, "web").apply { mkdirs() }
      File(web, "index.html").takeUnless { it.exists() }?.writeText("<!doctype html><meta charset=utf-8>")
      val port = Native.start(data.absolutePath, web.absolutePath, demo)
      if (port <= 0) throw MotorBaslamadi(port)
      val key = Native.launchKey() ?: throw MotorBaslamadi(0)
      mapOf("baseUrl" to "http://127.0.0.1:$port", "token" to key)
    }

    AsyncFunction("stop") { Native.stop() }
  }
}
