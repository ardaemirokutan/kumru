//! kumru-core uyarlayıcısı: motoru kendi tokio çalışma zamanında 127.0.0.1'de çalıştırır.
//! `core/kumru/src/main.rs` ile aynı çağrılar (App::create, serve, App::start); fark: port 0 + port dosyası, sinyal yok.

use kumru_core::app::{App, AppOptions};
use kumru_core::server::{serve, Server, ServerOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::runtime::Runtime;

pub struct Engine {
    rt: Runtime,
    app: Arc<App>,
    srv: Server,
    web: PathBuf,
    /// Sunucunun açılış anahtarı henüz kimseye verilmedi mi.
    key_fresh: bool,
}

async fn listen(app: &Arc<App>, web: &Path, port: u16) -> io::Result<Server> {
    serve(app.clone(), ServerOptions { port, web_dir: web.to_path_buf(), ..Default::default() }).await
}

impl Engine {
    /// `KUMRU_DEMO=1` ortam değişkeni varsa uydurma posta kutusuyla (bellekte) açılır; yoksa veri klasöründeki gerçek kutuyla.
    pub fn start(data_dir: &Path, web_dir: &Path) -> io::Result<Engine> {
        std::fs::create_dir_all(data_dir)?;
        if !web_dir.join("index.html").is_file() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "web klasöründe index.html yok"));
        }
        let demo = std::env::var_os("KUMRU_DEMO").is_some_and(|v| v == "1");
        let app = App::create(AppOptions { data_dir: Some(data_dir.to_path_buf()), demo, ..Default::default() }).map_err(io::Error::other)?;
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).thread_name("kumru").enable_all().build()?;

        // Aynı port = aynı köken: arayüzün yerel depolaması (tema, dil) açılışlar arasında korunur. Doluysa rastgele boş port.
        let port_file = data_dir.join("port");
        let last: u16 = std::fs::read_to_string(&port_file).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
        let srv = rt.block_on(async {
            let srv = match listen(&app, web_dir, last).await {
                Err(_) if last != 0 => listen(&app, web_dir, 0).await,
                r => r,
            }?;
            app.start(); // saniyelik zamanlayıcı: çalışma zamanı içinde başlatılır
            io::Result::Ok(srv)
        })?;
        std::fs::write(&port_file, srv.addr.port().to_string())?;
        Ok(Engine { rt, app, srv, web: web_dir.to_path_buf(), key_fresh: true })
    }

    pub fn port(&self) -> u16 {
        self.srv.addr.port()
    }

    /// Yeni, tek kullanımlık açılış anahtarı.
    pub fn launch_key(&mut self) -> io::Result<String> {
        if !std::mem::replace(&mut self.key_fresh, false) {
            // kumru-core sunucu başına tek anahtar üretir: yenisi için sunucu aynı portta, aynı uygulama (App) üzerinde
            // yeniden açılır. Posta durumu ve oturum çerezleri korunur; açık bağlantılar (SSE) etkilenmez.
            let port = self.port();
            self.srv.close();
            let (app, web) = (&self.app, &self.web);
            self.srv = self.rt.block_on(async {
                // Eski dinleyici, görevi iptal edilince kapanır; port o ana kadar dolu görünebilir.
                for _ in 0..100 {
                    match listen(app, web, port).await {
                        Err(e) if e.kind() == io::ErrorKind::AddrInUse => tokio::time::sleep(Duration::from_millis(10)).await,
                        r => return r,
                    }
                }
                Err(io::ErrorKind::AddrInUse.into())
            })?;
        }
        Ok(self.srv.launch_key.clone())
    }

    pub fn stop(self) {
        self.srv.close();
        self.app.close();
        // Çalışma zamanı kapanınca bütün görevler (dinleyici, açık bağlantılar, zamanlayıcı) düşer ve port boşalır.
        self.rt.shutdown_timeout(Duration::from_secs(2));
    }
}
