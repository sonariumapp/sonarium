use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool};

pub fn configure(options: SqliteConnectOptions) -> SqliteConnectOptions {
    options
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        // Concurrent history writes and VACUUM INTO snapshots serialize on the
        // SQLite write lock; wait for it instead of failing with SQLITE_BUSY.
        .busy_timeout(Duration::from_secs(5))
}

pub async fn open(path: &Path) -> Result<SqlitePool, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create database directory: {err}"))?;
    }

    let options = configure(
        SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true),
    );

    SqlitePool::connect_with(options)
        .await
        .map_err(|err| format!("Failed to open database: {err}"))
}
