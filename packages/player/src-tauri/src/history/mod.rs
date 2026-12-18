pub mod commands;
pub mod fingerprint;
pub mod reads;
pub mod stats;
pub mod types;
pub mod writes;

use std::path::Path;

use sqlx::sqlite::SqlitePool;
use tauri::Manager;
use tokio::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};

pub struct HistoryDb {
    pool: RwLock<SqlitePool>,
}

impl HistoryDb {
    pub fn new(pool: SqlitePool) -> Self {
        Self {
            pool: RwLock::new(pool),
        }
    }

    pub async fn pool(&self) -> RwLockReadGuard<'_, SqlitePool> {
        self.pool.read().await
    }

    /// Held by backup restore while the database is closed, replaced and
    /// reopened, so no query can run against a closed or half-replaced file.
    pub(crate) async fn write_pool(&self) -> RwLockWriteGuard<'_, SqlitePool> {
        self.pool.write().await
    }
}

pub(crate) async fn open_and_migrate(path: &Path) -> Result<SqlitePool, String> {
    let pool = crate::db::open(path).await?;
    if let Err(err) = sqlx::migrate!("./migrations/history").run(&pool).await {
        pool.close().await;
        return Err(format!("Failed to run history migrations: {err}"));
    }
    Ok(pool)
}

const RETENTION_SETTING_KEY: &str = "core.history.retentionDays";
const MS_PER_DAY: i64 = 24 * 60 * 60 * 1000;

fn retention_amount_from_settings(path: &Path) -> Option<i64> {
    let contents = std::fs::read_to_string(path).ok()?;
    let json: serde_json::Value = serde_json::from_str(&contents).ok()?;
    let value = json.get(RETENTION_SETTING_KEY)?;
    let days = value
        .as_i64()
        .or_else(|| value.as_str()?.trim().parse::<i64>().ok())?;
    (days > 0).then_some(days)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn init_history(app_handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let data_dir = match app_handle.path().app_data_dir() {
            Ok(dir) => dir,
            Err(err) => {
                log::error!("Failed to resolve app data dir: {err}");
                return;
            }
        };

        let pool = match open_and_migrate(&data_dir.join("databases").join("history.db")).await {
            Ok(pool) => pool,
            Err(err) => {
                log::error!("Failed to open history database: {err}");
                return;
            }
        };

        let db = HistoryDb::new(pool);
        if let Some(days) = retention_amount_from_settings(&data_dir.join("settings.json")) {
            let cutoff = now_ms().saturating_sub(days.saturating_mul(MS_PER_DAY));
            match db.prune_before(cutoff).await {
                Ok(0) => {}
                Ok(pruned) => log::info!(
                    "Pruned {pruned} history {} older than {days} days",
                    if pruned == 1 { "play" } else { "plays" }
                ),
                Err(err) => log::warn!("History retention prune failed: {err}"),
            }
        }
        app_handle.manage(db);
        log::info!("History database initialized");
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_retention_days_from_persisted_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");

        std::fs::write(&path, r#"{"core.history.retentionDays":"90"}"#).unwrap();
        assert_eq!(retention_amount_from_settings(&path), Some(90));

        std::fs::write(&path, r#"{"core.history.retentionDays":30}"#).unwrap();
        assert_eq!(retention_amount_from_settings(&path), Some(30));

        std::fs::write(&path, r#"{"core.history.retentionDays":"0"}"#).unwrap();
        assert_eq!(retention_amount_from_settings(&path), None);

        std::fs::write(&path, r#"{"other":1}"#).unwrap();
        assert_eq!(retention_amount_from_settings(&path), None);

        std::fs::write(&path, "not json").unwrap();
        assert_eq!(retention_amount_from_settings(&path), None);
    }
}

#[cfg(test)]
pub mod fixtures;
