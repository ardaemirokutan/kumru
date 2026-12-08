// Yer tutucu motoru masaüstünde çalıştırır (tarayıcıyla elle bakmak için):
//   cargo run --example serve -- <veri klasörü> <web klasörü>
use std::path::Path;

fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let [_, data, web] = args.as_slice() else { panic!("kullanım: serve <veri klasörü> <web klasörü>") };
    let engine = kumru_ffi::placeholder::Engine::start(Path::new(data), Path::new(web))?;
    println!("http://127.0.0.1:{}/#key={}", engine.port(), engine.launch_key()?);
    loop {
        std::thread::park();
    }
}
