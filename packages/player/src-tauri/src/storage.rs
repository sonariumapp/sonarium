use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{command, AppHandle, Manager};

const MAX_SWEEP_DEPTH: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StorageBreakdown {
    pub cache_bytes: u64,
    pub downloads_bytes: u64,
    pub history_bytes: u64,
    pub plugins_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StorageClearResult {
    pub removed_bytes: u64,
    pub removed_files: usize,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct SweepSummary {
    pub removed_bytes: u64,
    pub removed_files: usize,
}

impl SweepSummary {
    fn add(&mut self, other: SweepSummary) {
        self.removed_bytes = self.removed_bytes.saturating_add(other.removed_bytes);
        self.removed_files = self.removed_files.saturating_add(other.removed_files);
    }
}

pub fn dir_stats(path: &Path) -> (u64, usize) {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return (0, 0);
    };
    if metadata.is_file() {
        return (metadata.len(), 1);
    }
    if !metadata.is_dir() {
        return (0, 0);
    }
    let mut bytes = 0u64;
    let mut files = 0usize;
    let Ok(entries) = fs::read_dir(path) else {
        return (0, 0);
    };
    for entry in entries.flatten() {
        let (child_bytes, child_files) = dir_stats(&entry.path());
        bytes = bytes.saturating_add(child_bytes);
        files = files.saturating_add(child_files);
    }
    (bytes, files)
}

pub fn dir_size(path: &Path) -> u64 {
    dir_stats(path).0
}

fn file_group_size(paths: &[PathBuf]) -> u64 {
    paths
        .iter()
        .map(|path| {
            fs::symlink_metadata(path)
                .map(|meta| meta.len())
                .unwrap_or(0)
        })
        .sum()
}

pub fn breakdown_for(root: &Path, cache_dir: Option<&Path>) -> StorageBreakdown {
    let database_dir = root.join("databases");
    let history_paths = [
        database_dir.join("history.db"),
        database_dir.join("history.db-wal"),
        database_dir.join("history.db-shm"),
    ];
    let cache_path = cache_dir
        .map(Path::to_path_buf)
        .unwrap_or_else(|| root.join("cache"));
    StorageBreakdown {
        cache_bytes: dir_size(&cache_path),
        downloads_bytes: dir_size(&root.join("downloads")),
        history_bytes: file_group_size(&history_paths),
        plugins_bytes: dir_size(&root.join("plugins")),
    }
}

fn is_restore_temp_name(name: &str) -> bool {
    name.starts_with('.')
        && name.contains(".restore-")
        && (name.ends_with(".tmp") || name.ends_with(".old"))
}

fn is_backup_snapshot_name(name: &str) -> bool {
    name.starts_with(".backup-")
        && (name.ends_with(".db") || name.ends_with(".db-wal") || name.ends_with(".db-shm"))
}

fn is_restore_validate_name(name: &str) -> bool {
    name.starts_with(".restore-validate-")
}

fn remove_entry(path: &Path) -> SweepSummary {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return SweepSummary::default();
    };
    if metadata.file_type().is_symlink() {
        // Remove the link itself; never follow it into user data.
        let removed = fs::remove_file(path).is_ok();
        return SweepSummary {
            removed_bytes: 0,
            removed_files: usize::from(removed),
        };
    }
    let (bytes, files) = if metadata.is_dir() {
        dir_stats(path)
    } else {
        (metadata.len(), 1)
    };
    let removed = if metadata.is_dir() {
        fs::remove_dir_all(path).is_ok()
    } else {
        fs::remove_file(path).is_ok()
    };
    if removed {
        SweepSummary {
            removed_bytes: bytes,
            removed_files: files,
        }
    } else {
        SweepSummary::default()
    }
}

fn sweep_entries(dir: &Path, depth: usize, summary: &mut SweepSummary) {
    if depth > MAX_SWEEP_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if is_restore_temp_name(&name) {
            summary.add(remove_entry(&path));
            continue;
        }
        if !file_type.is_dir() {
            continue;
        }
        match name.as_str() {
            "downloads" => sweep_partial_downloads(&path, summary),
            "plugins" => {
                let downloads_temp = path.join(".downloads");
                if downloads_temp.exists() {
                    summary.add(remove_entry(&downloads_temp));
                }
            }
            "backups" => sweep_backup_temps(&path, summary),
            "databases" => sweep_database_temps(&path, summary),
            _ => sweep_entries(&path, depth + 1, summary),
        }
    }
}

fn sweep_partial_downloads(dir: &Path, summary: &mut SweepSummary) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".part") {
            continue;
        }
        if entry
            .file_type()
            .map(|kind| kind.is_file())
            .unwrap_or(false)
        {
            summary.add(remove_entry(&entry.path()));
        }
    }
}

fn sweep_backup_temps(dir: &Path, summary: &mut SweepSummary) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_restore_validate_name(&name) || is_restore_temp_name(&name) {
            summary.add(remove_entry(&entry.path()));
        }
    }
}

fn sweep_database_temps(dir: &Path, summary: &mut SweepSummary) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_backup_snapshot_name(&name) || is_restore_temp_name(&name) {
            summary.add(remove_entry(&entry.path()));
        }
    }
}

/// Remove leftovers from interrupted backup, restore, download and plugin
/// operations. Never touches user downloads, playlists, settings, history
/// databases or installed plugin code.
pub fn sweep_stale_temp_files(root: &Path) -> SweepSummary {
    let mut summary = SweepSummary::default();
    sweep_entries(root, 0, &mut summary);
    summary
}

fn has_symlink_between(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    let mut current = root.to_path_buf();
    for component in relative.components() {
        current.push(component.as_os_str());
        if fs::symlink_metadata(&current)
            .map(|metadata| metadata.file_type().is_symlink())
            .unwrap_or(false)
        {
            return true;
        }
    }
    false
}

fn is_safe_cache_dir(cache_dir: &Path, root: &Path) -> bool {
    if !cache_dir.is_absolute() || !root.is_absolute() || cache_dir.as_os_str().is_empty() {
        return false;
    }
    let protected = ["downloads", "plugins", "databases"];
    if cache_dir == root
        || root.starts_with(cache_dir)
        || has_symlink_between(root, cache_dir)
        || protected
            .iter()
            .any(|name| cache_dir.starts_with(root.join(name)))
    {
        return false;
    }
    match fs::symlink_metadata(cache_dir) {
        Ok(metadata) => {
            if metadata.file_type().is_symlink() || !metadata.is_dir() {
                return false;
            }
        }
        // A missing cache directory has nothing to remove; let the caller
        // continue with the stale temp sweep.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return true,
        Err(_) => return false,
    }
    let Ok(cache_canon) = fs::canonicalize(cache_dir) else {
        return false;
    };
    let root_canon = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    if cache_canon == root_canon || root_canon.starts_with(&cache_canon) {
        return false;
    }
    !protected
        .iter()
        .any(|name| cache_canon.starts_with(root_canon.join(name)))
}

pub fn clear_cache_dir(cache_dir: &Path, root: &Path) -> StorageClearResult {
    let mut result = StorageClearResult {
        removed_bytes: 0,
        removed_files: 0,
    };
    if !is_safe_cache_dir(cache_dir, root) {
        log::warn!(
            "[storage] Refusing to clear unsafe cache path {}",
            cache_dir.display()
        );
        return result;
    }
    if let Ok(entries) = fs::read_dir(cache_dir) {
        for entry in entries.flatten() {
            let removed = remove_entry(&entry.path());
            result.removed_bytes = result.removed_bytes.saturating_add(removed.removed_bytes);
            result.removed_files = result.removed_files.saturating_add(removed.removed_files);
        }
    }
    let swept = sweep_stale_temp_files(root);
    result.removed_bytes = result.removed_bytes.saturating_add(swept.removed_bytes);
    result.removed_files = result.removed_files.saturating_add(swept.removed_files);
    result
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("app data dir: {error}"))
}

#[command]
#[specta::specta]
pub fn storage_breakdown(app: AppHandle) -> Result<StorageBreakdown, String> {
    let root = app_data_dir(&app)?;
    let cache_dir = app.path().app_cache_dir().ok();
    Ok(breakdown_for(&root, cache_dir.as_deref()))
}

#[command]
#[specta::specta]
pub fn storage_clear_cache(app: AppHandle) -> Result<StorageClearResult, String> {
    let root = app_data_dir(&app)?;
    let cache_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| root.join("cache"));
    Ok(clear_cache_dir(&cache_dir, &root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn breakdown_counts_only_the_reported_categories() {
        let root = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("downloads")).unwrap();
        fs::create_dir_all(root.path().join("plugins/pkg")).unwrap();
        fs::create_dir_all(root.path().join("databases")).unwrap();
        fs::write(root.path().join("downloads/track.m4a"), b"12345").unwrap();
        fs::write(root.path().join("plugins/pkg/index.js"), b"123").unwrap();
        fs::write(root.path().join("databases/history.db"), b"1234567").unwrap();
        fs::write(root.path().join("databases/history.db-wal"), b"12").unwrap();
        fs::write(root.path().join("settings.json"), b"{}").unwrap();
        fs::write(cache.path().join("art.img"), b"1234").unwrap();

        let breakdown = breakdown_for(root.path(), Some(cache.path()));
        assert_eq!(breakdown.downloads_bytes, 5);
        assert_eq!(breakdown.plugins_bytes, 3);
        assert_eq!(breakdown.history_bytes, 9);
        assert_eq!(breakdown.cache_bytes, 4);
    }

    #[test]
    fn sweep_removes_interrupted_temp_files_and_keeps_user_data() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("downloads")).unwrap();
        fs::create_dir_all(root.path().join("plugins/installed")).unwrap();
        fs::create_dir_all(root.path().join("plugins/.downloads/pkg")).unwrap();
        fs::create_dir_all(root.path().join("databases")).unwrap();
        fs::create_dir_all(root.path().join("backups")).unwrap();
        fs::create_dir_all(root.path().join("playlists")).unwrap();

        fs::write(root.path().join("downloads/keep.m4a"), b"audio").unwrap();
        fs::write(root.path().join("downloads/keep.part"), b"partial").unwrap();
        fs::write(root.path().join("plugins/installed/index.js"), b"plugin").unwrap();
        fs::write(root.path().join("plugins/.downloads/pkg.zip"), b"zip").unwrap();
        fs::write(root.path().join("plugins/.downloads/pkg/index.js"), b"tmp").unwrap();
        fs::write(root.path().join("databases/history.db"), b"db").unwrap();
        fs::write(root.path().join("databases/.backup-abc.db"), b"tmp").unwrap();
        fs::write(root.path().join("databases/.backup-abc.db-wal"), b"tmp").unwrap();
        fs::write(root.path().join("backups/keep.snb"), b"backup").unwrap();
        fs::write(root.path().join("backups/.restore-validate-abc.db"), b"tmp").unwrap();
        fs::write(
            root.path().join("backups/.restore-validate-abc.db-shm"),
            b"tmp",
        )
        .unwrap();
        fs::write(root.path().join("playlists/index.json"), b"user").unwrap();
        fs::write(
            root.path().join("playlists/.index.json.restore-abc.tmp"),
            b"tmp",
        )
        .unwrap();
        fs::write(root.path().join(".settings.json.restore-abc.old"), b"old").unwrap();
        fs::write(root.path().join("settings.json"), b"{}").unwrap();

        let summary = sweep_stale_temp_files(root.path());
        assert_eq!(summary.removed_files, 9);
        assert!(root.path().join("downloads/keep.m4a").exists());
        assert!(!root.path().join("downloads/keep.part").exists());
        assert!(root.path().join("plugins/installed/index.js").exists());
        assert!(!root.path().join("plugins/.downloads").exists());
        assert!(root.path().join("databases/history.db").exists());
        assert!(!root.path().join("databases/.backup-abc.db").exists());
        assert!(!root.path().join("databases/.backup-abc.db-wal").exists());
        assert!(root.path().join("backups/keep.snb").exists());
        assert!(!root
            .path()
            .join("backups/.restore-validate-abc.db")
            .exists());
        assert!(!root
            .path()
            .join("backups/.restore-validate-abc.db-shm")
            .exists());
        assert!(root.path().join("playlists/index.json").exists());
        assert!(!root
            .path()
            .join("playlists/.index.json.restore-abc.tmp")
            .exists());
        assert!(!root.path().join(".settings.json.restore-abc.old").exists());
        assert!(root.path().join("settings.json").exists());
    }

    #[test]
    fn clear_cache_removes_cache_and_temps_but_keeps_user_storage() {
        let root = tempfile::tempdir().unwrap();
        let cache = root.path().join("cache");
        fs::create_dir_all(cache.join("http")).unwrap();
        fs::create_dir_all(root.path().join("downloads")).unwrap();
        fs::create_dir_all(root.path().join("plugins")).unwrap();
        fs::create_dir_all(root.path().join("databases")).unwrap();
        fs::create_dir_all(root.path().join("backups")).unwrap();
        fs::write(cache.join("http/cover.jpg"), b"12345").unwrap();
        fs::write(root.path().join("downloads/track.m4a"), b"user").unwrap();
        fs::write(root.path().join("plugins/index.js"), b"plugin").unwrap();
        fs::write(root.path().join("databases/history.db"), b"history").unwrap();
        fs::write(root.path().join("backups/user.snb"), b"backup").unwrap();
        fs::write(root.path().join("downloads/x.part"), b"part").unwrap();

        let result = clear_cache_dir(&cache, root.path());
        assert_eq!(result.removed_bytes, 9);
        assert_eq!(result.removed_files, 2);
        assert!(!cache.join("http/cover.jpg").exists());
        assert!(root.path().join("downloads/track.m4a").exists());
        assert!(root.path().join("plugins/index.js").exists());
        assert!(root.path().join("databases/history.db").exists());
        assert!(root.path().join("backups/user.snb").exists());
        assert!(!root.path().join("downloads/x.part").exists());
    }

    #[test]
    fn clear_cache_refuses_root_or_user_data_paths() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("downloads")).unwrap();
        fs::write(root.path().join("downloads/track.m4a"), b"user").unwrap();

        let result = clear_cache_dir(root.path(), root.path());
        assert_eq!(result.removed_files, 0);
        assert!(root.path().join("downloads/track.m4a").exists());

        let result = clear_cache_dir(&root.path().join("downloads"), root.path());
        assert_eq!(result.removed_files, 0);
        assert!(root.path().join("downloads/track.m4a").exists());
    }

    #[cfg(unix)]
    #[test]
    fn clear_cache_removes_symlinks_without_touching_their_targets() {
        use std::os::unix::fs::symlink;

        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let cache = root.path().join("cache");
        fs::create_dir_all(&cache).unwrap();
        fs::write(cache.join("cover.jpg"), b"1234").unwrap();
        fs::write(outside.path().join("keep.txt"), b"user data").unwrap();
        symlink(outside.path(), cache.join("outside-dir")).unwrap();
        symlink(outside.path().join("keep.txt"), cache.join("outside-file")).unwrap();

        let result = clear_cache_dir(&cache, root.path());
        assert_eq!(result.removed_bytes, 4);
        assert_eq!(result.removed_files, 3);
        assert!(outside.path().join("keep.txt").exists());
        assert!(fs::symlink_metadata(cache.join("outside-dir")).is_err());
        assert!(fs::symlink_metadata(cache.join("outside-file")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn clear_cache_refuses_a_symlinked_cache_path() {
        use std::os::unix::fs::symlink;

        let base = tempfile::tempdir().unwrap();
        let root = base.path().join("data");
        fs::create_dir_all(&root).unwrap();
        let outside = base.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.txt"), b"user data").unwrap();
        let cache = root.join("cache");
        symlink(&outside, &cache).unwrap();

        let result = clear_cache_dir(&cache, &root);
        assert_eq!(result.removed_bytes, 0);
        assert_eq!(result.removed_files, 0);
        assert!(outside.join("keep.txt").exists());
    }

    #[cfg(unix)]
    #[test]
    fn clear_cache_refuses_symlinked_parent_inside_root() {
        use std::os::unix::fs::symlink;

        let base = tempfile::tempdir().unwrap();
        let root = base.path().join("data");
        fs::create_dir_all(&root).unwrap();
        let outside = base.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.txt"), b"user data").unwrap();
        symlink(&outside, root.join("cache")).unwrap();

        let result = clear_cache_dir(&root.join("cache/sub"), &root);
        assert_eq!(result.removed_bytes, 0);
        assert_eq!(result.removed_files, 0);
        assert!(outside.join("keep.txt").exists());
    }
}
