// Aylık AI harcama sınırı (bulut sağlayıcıları; Ollama ve sahte sağlayıcı ücretsiz sayılır). Sözleşme: docs/API.md §18.3.
// Sınır aşılınca AI çağrıları 409 ai_budget_exceeded döner ve bir kez "ai_budget" SSE olayı yayılır. Ay UTC takvim ayıdır.
// Kullanım verisi (usage) yoksa ya da modelin fiyatı bilinmiyorsa kaba ama yukarı yuvarlanmış tahmin yapılır ve "estimated" işaretlenir.
use crate::app::App;
use crate::db::{exec, row};
use crate::util::*;
use rusqlite::Connection;
use serde_json::json;

pub const DEFAULT_LIMIT_USD: f64 = 2.0;
// USD / 1M token (girdi, çıktı). Kaynak: Anthropic API fiyat listesi (claude-api becerisi önbelleği, 2026-11-03).
const PRICES: [(&str, f64, f64); 13] = [
    ("claude-haiku-5-5", 0.10, 0.50), ("claude-haiku-4-5", 1.0, 5.0), ("claude-sonnet-5-5", 2.0, 10.0), ("claude-sonnet-5", 2.0, 10.0),
    ("claude-sonnet-4-6", 3.0, 15.0), ("claude-opus-5-5", 4.0, 20.0), ("claude-opus-5", 5.0, 25.0), ("claude-opus-4-8", 5.0, 25.0),
    ("claude-opus-4-7", 5.0, 25.0), ("claude-opus-4-6", 5.0, 25.0), ("claude-fable-5-2", 8.0, 40.0), ("claude-fable-5-1", 10.0, 50.0), ("claude-fable-5", 10.0, 50.0),
];
/// Bilinmeyen model ya da OpenAI uyumlu uç: listedeki en yüksek fiyat (güvenli tarafta kalan tahmin).
const UNKNOWN: (f64, f64) = (10.0, 50.0);

/// (usd, tahmini mi). tokens: sağlayıcının bildirdiği (girdi, çıktı) ya da None; chars: istek ve yanıt metninin karakter sayısı.
pub fn cost(model: Option<&str>, tokens: Option<(u64, u64)>, chars: (usize, usize)) -> (f64, bool) {
    // Karakter başına 1/3 token: çoğu metinde gerçek orandan yüksek (Türkçe dahil), yani tahmin yukarı yuvarlanır.
    let (input, output) = tokens.unwrap_or(((chars.0 / 3 + 1) as u64, (chars.1 / 3 + 1) as u64));
    let known = model.and_then(|m| PRICES.iter().find(|(id, _, _)| *id == m));
    let (pi, po) = match known {
        Some(("claude-haiku-5-5", _, _)) if input > 100_000 => (0.50, 2.50), // 100K üstü istem
        Some((_, i, o)) => (*i, *o),
        None => UNKNOWN,
    };
    ((input as f64 * pi + output as f64 * po) / 1_000_000.0, tokens.is_none() || known.is_none())
}

fn month(app: &App) -> String {
    chrono::DateTime::from_timestamp_millis(app.now()).map(|d| d.format("%Y-%m").to_string()).unwrap_or_default()
}
fn read(db: &Connection, k: &str) -> Res<Option<J>> {
    Ok(row(db, "SELECT value FROM settings WHERE key = ?", [k])?.and_then(|r| serde_json::from_str(gs(&r, "value")).ok()))
}
fn write(db: &Connection, k: &str, v: &J) -> Res<()> {
    exec(db, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, v.to_string().as_str()]).map(|_| ())
}
fn limit(db: &Connection) -> Res<f64> {
    Ok(read(db, "ai_budget_usd")?.and_then(|v| v.as_f64()).unwrap_or(DEFAULT_LIMIT_USD))
}
/// Bu ayın (harcama, tahmini mi); ay değiştiyse sıfır.
fn spent(app: &App, db: &Connection) -> Res<(f64, bool)> {
    Ok(match read(db, "ai_spend")? {
        Some(v) if v["month"] == month(app) => (v["usd"].as_f64().unwrap_or(0.0), v["estimated"] == true),
        _ => (0.0, false),
    })
}

/// GET /api/ai/budget
pub fn status(app: &App, db: &Connection) -> Res<J> {
    let (l, (s, est)) = (limit(db)?, spent(app, db)?);
    Ok(json!({ "limit_usd": l, "month": month(app), "spent_usd": s, "estimated": est, "exceeded": s >= l }))
}
/// PATCH /api/ai/budget {"limit_usd": 0-1000}
pub fn set_limit(app: &App, db: &Connection, b: &Obj) -> Res<J> {
    let l = g(b, "limit_usd").as_f64().filter(|l| l.is_finite() && (0.0..=1000.0).contains(l)).ok_or_else(|| bad("limit_usd 0-1000 arası sayı olmalı"))?;
    write(db, "ai_budget_usd", &json!(l))?;
    status(app, db)
}
/// Bulut çağrısından önce: sınır aşıldıysa çağrı yapılmaz.
pub fn check(app: &App) -> Res<()> {
    let db = app.db();
    if spent(app, &db)?.0 >= limit(&db)? {
        return Err(err(409, "ai_budget_exceeded", "Bu ayın AI harcama sınırına ulaşıldı; sınırı ayarlardan yükseltin ya da gelecek ayı bekleyin"));
    }
    Ok(())
}
/// Bulut çağrısından sonra harcamayı ekler; sınır bu çağrıyla aşıldıysa arayüze "ai_budget" olayı gider.
pub fn record(app: &App, (usd, estimated): (f64, bool)) {
    let db = app.db();
    let (Ok((before, est)), Ok(l)) = (spent(app, &db), limit(&db)) else { return };
    let now = before + usd;
    if write(&db, "ai_spend", &json!({ "month": month(app), "usd": now, "estimated": est || estimated })).is_err() {
        return;
    }
    if before < l && now >= l {
        app.emit(&db, "ai_budget", json!({ "exceeded": true, "limit_usd": l, "spent_usd": now }));
    }
}
