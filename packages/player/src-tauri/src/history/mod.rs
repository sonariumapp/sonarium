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

        app_handle.manage(HistoryDb::new(pool));
        log::info!("History database initialized");
    });
}

#[cfg(test)]
pub mod fixtures;
