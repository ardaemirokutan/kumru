//! Kumru iOS köprüsü. Bu dosya yalnız C sınırıdır (`include/kumru.h`); `unsafe` yalnız burada bulunur.
//! Motorun kendisi `engine` takma adının gösterdiği modüldür: bugün yer tutucu, yarın `kumru-core`
//! (bkz. ios/README.md, "Gerçek motora geçiş").

pub mod placeholder;
use placeholder as engine;

use std::ffi::{c_char, CStr, CString};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

static ENGINE: Mutex<Option<engine::Engine>> = Mutex::new(None);

fn lock() -> MutexGuard<'static, Option<engine::Engine>> {
    ENGINE.lock().unwrap_or_else(|e| e.into_inner())
}

/// # Safety
/// `p` ya NULL ya da NUL sonlu geçerli bir C dizgisi olmalıdır.
unsafe fn arg<'a>(p: *const c_char) -> Option<&'a str> {
    if p.is_null() {
        return None;
    }
    // SAFETY: çağıran NUL sonlu geçerli bir dizgi verdiğini taahhüt eder (kumru.h).
    unsafe { CStr::from_ptr(p) }.to_str().ok()
}

/// # Safety
/// İki bağımsız değişken de NULL ya da NUL sonlu geçerli C dizgisi olmalıdır.
#[no_mangle]
pub unsafe extern "C" fn kumru_start(data_dir: *const c_char, web_dir: *const c_char) -> i32 {
    // SAFETY: koşul bu işlevin kendi sözleşmesinden gelir.
    let (Some(data), Some(web)) = (unsafe { arg(data_dir) }, unsafe { arg(web_dir) }) else { return -1 };
    let mut slot = lock();
    if let Some(e) = slot.as_ref() {
        return i32::from(e.port());
    }
    match engine::Engine::start(Path::new(data), Path::new(web)) {
        Ok(e) => {
            let port = i32::from(e.port());
            *slot = Some(e);
            port
        }
        Err(e) => {
            eprintln!("kumru: motor başlatılamadı: {e}");
            -2
        }
    }
}

#[no_mangle]
pub extern "C" fn kumru_launch_key() -> *mut c_char {
    let key = lock().as_ref().and_then(|e| e.launch_key().ok());
    // Anahtar onaltılık yazıdır, içinde NUL olamaz.
    key.and_then(|k| CString::new(k).ok()).map_or(std::ptr::null_mut(), CString::into_raw)
}

/// # Safety
/// `s` ya NULL ya da `kumru_launch_key`'in döndürdüğü ve henüz bırakılmamış bir işaretçi olmalıdır.
#[no_mangle]
pub unsafe extern "C" fn kumru_string_free(s: *mut c_char) {
    if !s.is_null() {
        // SAFETY: işaretçi CString::into_raw ile üretildi ve yalnız bir kez bırakılıyor (çağıranın taahhüdü).
        drop(unsafe { CString::from_raw(s) });
    }
}

#[no_mangle]
pub extern "C" fn kumru_stop() {
    let engine = lock().take();
    if let Some(e) = engine {
        e.stop();
    }
}
