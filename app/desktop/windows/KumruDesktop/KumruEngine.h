// Kumru motoru (Rust kumru.exe) alt süreç olarak: uygulama açılınca bir kez başlar, hazır satırını okur.
// Sözleşme core/README.md "Kabuktan başlatma sözleşmesi": stdout'a tek satır JSON {origin, port, key};
// stdin kapanınca motor düzgün kapanır. Yazma ucu yalnız bu süreçte açık durur: uygulama kapanınca (çökse de) Windows kapatır.
#pragma once

#include <ShlObj.h>
#include <future>
#include <regex>
#include <stdexcept>
#include <string>
#include <thread>

#include "NativeModules.h"

namespace kumru {

REACT_STRUCT(EngineInfo)
struct EngineInfo {
  REACT_FIELD(baseUrl)
  std::string baseUrl;
  REACT_FIELD(token)
  std::string token;
};

// Motor ikilisi: KUMRU_ENGINE ortam değişkeni, yoksa uygulamanın yanındaki kumru.exe.
// Veri: %LOCALAPPDATA%\Kumru; KUMRU_DEMO=1 ise uydurma posta kutusu (diske yazmaz).
inline std::wstring Env(wchar_t const *name) {
  wchar_t buf[MAX_PATH];
  DWORD n = GetEnvironmentVariableW(name, buf, MAX_PATH);
  return n && n < MAX_PATH ? std::wstring(buf, n) : std::wstring();
}

inline std::wstring EngineCommandLine() {
  wchar_t dir[MAX_PATH];
  GetModuleFileNameW(nullptr, dir, MAX_PATH);
  PathCchRemoveFileSpec(dir, MAX_PATH);
  std::wstring exe = Env(L"KUMRU_ENGINE");
  if (exe.empty()) exe = std::wstring(dir) + L"\\kumru.exe";
  std::wstring cmd = L"\"" + exe + L"\" --no-open --port 0 --print-ready --exit-on-stdin-close";
  if (Env(L"KUMRU_DEMO") == L"1") return cmd + L" --demo";
  PWSTR local = nullptr;
  winrt::check_hresult(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local));
  cmd += L" --data \"" + std::wstring(local) + L"\\Kumru\"";
  CoTaskMemFree(local);
  return cmd;
}

// Süreç ömrü boyunca çalışır: hazır satırını bildirir, sonra çıktıyı boşaltmayı sürdürür (dolan boru motoru kilitlemesin).
inline void RunEngine(std::promise<EngineInfo> &ready) {
  bool done = false;
  try {
    SECURITY_ATTRIBUTES sa{sizeof(sa), nullptr, TRUE};
    HANDLE outRead, outWrite, inRead, inWrite;
    winrt::check_bool(CreatePipe(&outRead, &outWrite, &sa, 0));
    winrt::check_bool(CreatePipe(&inRead, &inWrite, &sa, 0));
    SetHandleInformation(outRead, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(inWrite, HANDLE_FLAG_INHERIT, 0); // motor kendi stdin'inin yazma ucunu tutmasın
    STARTUPINFOW si{sizeof(si)};
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = inRead;
    si.hStdOutput = outWrite;
    si.hStdError = outWrite; // günlükler de aynı borudan: hata iletisi JS'e taşınır
    PROCESS_INFORMATION pi{};
    std::wstring cmd = EngineCommandLine();
    if (!CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi))
      throw std::runtime_error("Motor başlatılamadı (" + std::to_string(GetLastError()) + "): " + winrt::to_string(cmd));
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseHandle(outWrite);
    CloseHandle(inRead);
    (void)inWrite; // bilerek açık bırakılır: kapanması motora "kapan" demektir

    const std::regex line(R"re(\{"origin":"(http://127\.0\.0\.1:\d+)","port":\d+,"key":"([^"]+)"\})re");
    std::string out;
    char buf[4096];
    DWORD n = 0;
    while (ReadFile(outRead, buf, sizeof(buf), &n, nullptr) && n) {
      if (done) continue;
      out.append(buf, n);
      if (std::smatch m; std::regex_search(out, m, line)) {
        ready.set_value({m[1].str(), m[2].str()});
        done = true;
        out.clear();
      } else if (out.size() > 65536) {
        out.erase(0, out.size() - 4096);
      }
    }
    CloseHandle(outRead);
    if (!done) throw std::runtime_error("Motor hazır olmadan kapandı: " + out.substr(out.size() > 2000 ? out.size() - 2000 : 0));
  } catch (...) {
    if (!done) ready.set_exception(std::current_exception());
  }
}

inline std::shared_future<EngineInfo> Engine() {
  static std::shared_future<EngineInfo> engine = [] {
    auto ready = std::make_shared<std::promise<EngineInfo>>();
    auto f = ready->get_future().share();
    std::thread([ready] { RunEngine(*ready); }).detach();
    return f;
  }();
  return engine;
}

REACT_MODULE(KumruEngine)
struct KumruEngine {
  // start(): Promise<{baseUrl, token}>; token = tek kullanımlık açılış anahtarı (POST /api/login {key}).
  REACT_METHOD(Start, L"start")
  void Start(winrt::Microsoft::ReactNative::ReactPromise<EngineInfo> promise) noexcept {
    std::thread([promise] {
      auto engine = Engine();
      if (engine.wait_for(std::chrono::seconds(20)) != std::future_status::ready)
        return promise.Reject("Motor 20 saniyede hazır olmadı");
      try {
        promise.Resolve(engine.get());
      } catch (std::exception const &e) {
        promise.Reject(e.what());
      }
    }).detach();
  }
};

} // namespace kumru
