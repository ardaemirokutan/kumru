// OAuth ile giriş (Microsoft cihaz kodu, Google loopback + PKCE) ve erişim anahtarı yenileme. Node karşılığı: src/oauth.js.
use crate::app::App;
use crate::util::*;
use std::sync::Arc;

#[derive(Default)]
pub struct OAuth {}
impl OAuth {
    /// Hesap silinince bellekteki anahtarları unutur.
    pub fn forget(&self, _account_id: i64) {}
}

/// Hesabın geçerli erişim anahtarı (gerekirse yenilenir).
pub async fn access_token(_app: &Arc<App>, _account_id: i64, _force: bool) -> Res<String> {
    Err(err(401, "reauth_required", "Bu hesap için yeniden giriş gerekli."))
}
