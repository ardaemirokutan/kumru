// Kumru başlatıcı: kumru-core kitaplığının ince sarmalayıcısı. Seçenekler Node'daki bin/kumru.js ile aynıdır (+ --web).
#![forbid(unsafe_code)]
use kumru_core::app::{App, AppOptions};
use kumru_core::netguard::is_loopback_host;
use kumru_core::secret::hash_password;
use kumru_core::server::{serve, ServerOptions};
use kumru_core::settings::{password_hash, set_password_hash};
use std::path::PathBuf;

const HELP: &str = "Kumru - kendi makinende çalışan e-posta istemcisi

Kullanım: kumru [seçenekler]
  --demo               Uydurma posta kutusuyla aç (ağ kullanmaz, diske yazmaz)
  --port <n>           Dinlenecek port (varsayılan 7878)
  --host <adres>       Dinlenecek adres (varsayılan 127.0.0.1). Ağa açmak için önce --set-password
  --allowed-host <ad>  Ek olarak kabul edilecek alan adı (ters vekil arkasında; yinelenebilir)
  --data <klasör>      Veri klasörü (varsayılan ~/.kumru)
  --web <klasör>       Arayüz dosyaları (varsayılan: ikilinin yanındaki ya da üst klasörlerindeki web/)
  --no-open            Tarayıcıyı kendiliğinden açma
  --exit-on-stdin-close  Standart girdi kapanınca düzgün kapan (masaüstü kabuğu için;
                       Windows'ta sinyal yok, kabuk çökerse de motor sahipsiz kalmaz)
  --print-ready        Hazır olunca stdout'a yalnız tek satır JSON yaz: {origin, port, key}
                       (key: tek kullanımlık açılış anahtarı, yalnız 127.0.0.1'de; değilse null). Kabuklar için
  --set-password       Ağdan giriş parolasını belirle ve çık
                       (demo bellekte çalışır; ağdan açılan demoda parola KUMRU_DEMO_PASSWORD ortam değişkeninden okunur)
  --help               Bu yardım";

fn die(msg: &str) -> ! {
    eprintln!("{msg}");
    std::process::exit(1)
}

/// Arayüz klasörü: ikilinin bulunduğu yerden yukarı doğru ilk "web/index.html".
fn find_web() -> PathBuf {
    let exe = std::env::current_exe().ok();
    exe.as_deref().into_iter().flat_map(|p| p.ancestors().skip(1)).map(|d| d.join("web")).find(|w| w.join("index.html").is_file()).unwrap_or_else(|| PathBuf::from("web"))
}

#[tokio::main]
async fn main() {
    let (mut demo, mut no_open, mut set_pw, mut stdin_exit, mut ready_json) = (false, false, false, false, false);
    let (mut port, mut host, mut allowed, mut web) = ("7878".to_string(), "127.0.0.1".to_string(), Vec::new(), None);
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default();
    let mut data = home.join(".kumru");
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let (name, inline) = match a.split_once('=') {
            Some((n, v)) => (n.to_string(), Some(v.to_string())),
            None => (a.clone(), None),
        };
        let mut val = || inline.clone().or_else(|| args.next()).unwrap_or_else(|| die(&format!("{name} bir değer ister\n\n{HELP}")));
        match name.as_str() {
            "--demo" => demo = true,
            "--no-open" => no_open = true,
            "--set-password" => set_pw = true,
            "--exit-on-stdin-close" => stdin_exit = true,
            "--print-ready" => ready_json = true,
            "--help" => {
                println!("{HELP}");
                return;
            }
            "--port" => port = val(),
            "--host" => host = val(),
            "--data" => data = PathBuf::from(val()),
            "--web" => web = Some(PathBuf::from(val())),
            "--allowed-host" => allowed.push(val()),
            _ => die(&format!("Bilinmeyen seçenek: {a}\n\n{HELP}")),
        }
    }
    let port: u16 = port.parse().unwrap_or_else(|_| die("--port 0-65535 arasında olmalı"));

    let app = App::create(AppOptions { data_dir: if demo { None } else { Some(data) }, demo, ..Default::default() }).unwrap_or_else(|e| die(&format!("Kumru başlatılamadı: {e}")));

    if set_pw {
        eprint!("Yeni parola (en az 10 karakter): ");
        let mut pw = String::new();
        let _ = std::io::stdin().read_line(&mut pw);
        let pw = pw.trim();
        if pw.chars().count() < 10 {
            die("Parola en az 10 karakter olmalı.");
        }
        if set_password_hash(&app.db(), &hash_password(pw), true).is_err() {
            die("Parola kaydedilemedi.");
        }
        eprintln!("Parola kaydedildi.");
        app.close();
        return;
    }
    // Demo bellekte çalıştığı için --set-password kalıcı olmaz; barındırılan demo parolasını ortamdan alır.
    if let (true, Ok(pw)) = (demo, std::env::var("KUMRU_DEMO_PASSWORD")) {
        if !pw.is_empty() {
            let _ = set_password_hash(&app.db(), &hash_password(&pw), false);
        }
    }
    let local = is_loopback_host(&host);
    if !local && !matches!(password_hash(&app.db()), Ok(Some(_))) {
        die("Güvenlik: 127.0.0.1 dışında dinlemek için önce parola belirleyin: kumru --set-password");
    }

    let srv = match serve(app.clone(), ServerOptions { host, port, allowed_hosts: allowed, web_dir: web.unwrap_or_else(find_web), ..Default::default() }).await {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => die(&format!("Port {port} kullanımda. Başka bir port deneyin: --port 7879")),
        Err(e) => die(&format!("Sunucu açılamadı: {e}")),
    };
    app.start();

    // Açılış anahtarı yalnız yerel kipte ve yalnız URL parçasında (#key=) verilir: sunucuya gitmez, günlüklere düşmez.
    let url = if local { format!("{}/#key={}", srv.origin(), srv.launch_key) } else { format!("{}/", srv.origin()) };
    if ready_json {
        let q = |s: &str| format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""));
        let key = if local { q(&srv.launch_key) } else { "null".into() };
        println!("{{\"origin\":{},\"port\":{},\"key\":{}}}", q(&srv.origin()), srv.addr.port(), key);
    } else {
        println!("Kumru {}çalışıyor: {url}", if demo { "(demo) " } else { "" });
        if local {
            println!("Bu giriş bağlantısı tek kullanımlıktır ve 5 dakika geçerlidir. Süresi dolarsa Kumru'yu yeniden başlatın ya da \"kumru --set-password\" ile parola belirleyin.");
        } else {
            println!("Ağdan erişim açık: giriş parola ile yapılır.");
        }
    }
    if !no_open && local {
        let mut cmd = if cfg!(target_os = "macos") {
            std::process::Command::new("open")
        } else if cfg!(windows) {
            let mut c = std::process::Command::new("cmd");
            c.args(["/c", "start", ""]);
            c
        } else {
            std::process::Command::new("xdg-open")
        };
        let _ = cmd.arg(&url).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn(); // açılamazsa bağlantı yukarıda yazılı
    }

    // Girdi ayrı, beklenmeyen bir iş parçacığında okunur: tokio'nun stdin'i iptal edilemez, sinyalle kapanışta süreci bekletirdi.
    let (eof_tx, eof_rx) = tokio::sync::oneshot::channel::<()>();
    if stdin_exit {
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink());
            let _ = eof_tx.send(());
        });
    } else {
        std::mem::forget(eof_tx); // hiç tamamlanmaz
    }
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("SIGTERM dinlenemedi");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {}, _ = eof_rx => {} }
    }
    #[cfg(not(unix))]
    tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = eof_rx => {} }
    srv.close();
    app.shutdown().await;
}
