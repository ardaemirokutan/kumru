// Sırlar: Node'un src/secret.js biçimleriyle birebir uyumlu.
//   şifreli veri : "v1:<iv b64>:<etiket b64>:<veri b64>"  (AES-256-GCM, 12 bayt IV, 16 bayt etiket)
//   anahtar      : <veri klasörü>/key, 32 bayt, base64, 0600
//   parola özeti : "scrypt:<tuz b64>:<özet b64>"  (Node scryptSync varsayılanları: N=16384, r=8, p=1; 32 bayt)
use crate::util::{b64, b64_decode, ct_eq, random};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::Aes256Gcm;
use std::path::Path;

pub fn load_key(data_dir: Option<&Path>) -> Result<[u8; 32], String> {
    let Some(dir) = data_dir else { return Ok(random(32).try_into().expect("32")) }; // demo / bellek içi
    let file = dir.join("key");
    if file.exists() {
        let raw = std::fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
        return b64_decode(&raw).and_then(|k| <[u8; 32]>::try_from(k).ok()).ok_or_else(|| format!("{} bozuk (32 bayt bekleniyordu)", file.display()));
    }
    let key: [u8; 32] = random(32).try_into().expect("32");
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    use std::io::Write;
    o.open(&file).and_then(|mut f| f.write_all(b64(&key).as_bytes())).map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(key)
}

pub fn encrypt(key: &[u8; 32], plain: &str) -> String {
    let iv: [u8; 12] = random(12).try_into().expect("12");
    let c = Aes256Gcm::new(key.into());
    let mut data = c.encrypt((&iv).into(), plain.as_bytes()).expect("AES-GCM şifreleme");
    let tag = data.split_off(data.len() - 16);
    format!("v1:{}:{}:{}", b64(&iv), b64(&tag), b64(&data))
}

pub fn decrypt(key: &[u8; 32], blob: &str) -> Result<String, String> {
    let p: Vec<&str> = blob.split(':').collect();
    if p.len() != 4 || p[0] != "v1" {
        return Err("bilinmeyen şifreli veri biçimi".into());
    }
    let bozuk = || "şifreli veri bozuk".to_string();
    let iv: [u8; 12] = b64_decode(p[1]).and_then(|v| v.try_into().ok()).ok_or_else(bozuk)?;
    let tag = b64_decode(p[2]).filter(|t| t.len() == 16).ok_or_else(bozuk)?;
    let mut data = b64_decode(p[3]).ok_or_else(bozuk)?;
    data.extend_from_slice(&tag);
    let plain = Aes256Gcm::new(key.into()).decrypt((&iv).into(), data.as_slice()).map_err(|_| "şifre çözülemedi (anahtar ya da veri uyuşmuyor)".to_string())?;
    String::from_utf8(plain).map_err(|_| bozuk())
}

fn scrypt32(password: &str, salt: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    let params = scrypt::Params::new(14, 8, 1).expect("scrypt parametreleri");
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut out).expect("scrypt");
    out
}

pub fn hash_password(password: &str) -> String {
    let salt = random(16);
    format!("scrypt:{}:{}", b64(&salt), b64(&scrypt32(password, &salt)))
}

pub fn check_password(password: &str, stored: Option<&str>) -> bool {
    let p: Vec<&str> = stored.unwrap_or("").split(':').collect();
    if p.len() < 3 || p[0] != "scrypt" {
        return false;
    }
    let (Some(salt), Some(want)) = (b64_decode(p[1]), b64_decode(p[2])) else { return false };
    ct_eq(&scrypt32(password, &salt), &want)
}

pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> Vec<u8> {
    use hmac::{Hmac, Mac};
    let mut m = <Hmac<sha2::Sha256> as KeyInit>::new_from_slice(key).expect("HMAC her uzunlukta anahtar alır");
    m.update(msg);
    m.finalize().into_bytes().to_vec()
}
