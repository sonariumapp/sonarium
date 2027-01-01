use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{command, AppHandle, Emitter, Manager, State};
use tokio_util::sync::CancellationToken;
use zip::ZipArchive;

fn confine_to_app_data(app: &AppHandle, path: &Path) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to resolve app data directory: {error}"))?;
    fs::create_dir_all(&root)
        .map_err(|error| format!("Failed to create app data directory: {error}"))?;
    let root_canon = fs::canonicalize(&root).map_err(|error| error.to_string())?;
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        root_canon.join(path)
    };
    let mut clean = PathBuf::new();
    for component in absolute.components() {
        match component {
            std::path::Component::Prefix(prefix) => clean.push(prefix.as_os_str()),
            std::path::Component::RootDir => clean.push(std::path::Component::RootDir.as_os_str()),
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                if !clean.pop() {
                    return Err("Path escapes app data directory".to_string());
                }
            }
            std::path::Component::Normal(value) => clean.push(value),
        }
    }
    let mut existing = clean.as_path();
    let mut suffix = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name() else {
            return Err("Path escapes app data directory".to_string());
        };
        suffix.push(name.to_os_string());
        existing = existing
            .parent()
            .ok_or_else(|| "Path escapes app data directory".to_string())?;
    }
    let mut resolved = fs::canonicalize(existing).map_err(|error| error.to_string())?;
    for part in suffix.iter().rev() {
        resolved.push(part);
    }
    if !resolved.starts_with(&root_canon) {
        return Err("Path is outside the app data directory".to_string());
    }
    Ok(resolved)
}

fn copy_dir_recursive_impl(from: &Path, to: &Path) -> Result<(), std::io::Error> {
    let source_root = fs::canonicalize(from)?;
    if !source_root.is_dir() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Source path is not a directory",
        ));
    }
    let destination = if to.exists() {
        fs::canonicalize(to)?
    } else {
        let parent = to.parent().ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "Invalid destination")
        })?;
        let resolved_parent = if parent.exists() {
            fs::canonicalize(parent)?
        } else {
            parent.to_path_buf()
        };
        match to.file_name() {
            Some(name) => resolved_parent.join(name),
            None => resolved_parent,
        }
    };
    if destination.starts_with(&source_root) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Destination is inside the source directory",
        ));
    }

    fn inner(
        from: &Path,
        to: &Path,
        source_root: &Path,
        stack: &mut Vec<PathBuf>,
    ) -> Result<(), std::io::Error> {
        let canonical = fs::canonicalize(from)?;
        if !canonical.starts_with(source_root) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "Source path escapes the confined directory",
            ));
        }
        if stack.contains(&canonical) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Symlink cycle detected while copying directory",
            ));
        }
        stack.push(canonical);
        let result = (|| -> Result<(), std::io::Error> {
            fs::create_dir_all(to)?;
            for entry in fs::read_dir(from)? {
                let entry = entry?;
                let file_type = entry.file_type()?;
                let from_path = entry.path();
                let to_path: PathBuf = to.join(entry.file_name());
                if file_type.is_dir() {
                    inner(&from_path, &to_path, source_root, stack)?;
                } else if file_type.is_file() {
                    if let Some(parent) = to_path.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    fs::copy(&from_path, &to_path)?;
                } else if file_type.is_symlink() {
                    let target = fs::read_link(&from_path)?;
                    let target_abs = if target.is_absolute() {
                        target
                    } else {
                        from_path.parent().unwrap_or(from).join(target)
                    };
                    let target_canon = fs::canonicalize(&target_abs)?;
                    if target_canon.starts_with(source_root) {
                        if target_canon.is_dir() {
                            inner(&target_canon, &to_path, source_root, stack)?;
                        } else if target_canon.is_file() {
                            if let Some(parent) = to_path.parent() {
                                fs::create_dir_all(parent)?;
                            }
                            fs::copy(&target_canon, &to_path)?;
                        }
                    } else {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::PermissionDenied,
                            "Symlink target escapes the confined directory",
                        ));
                    }
                }
            }
            Ok(())
        })();
        stack.pop();
        result
    }

    inner(&source_root, to, &source_root, &mut Vec::new())
}

#[command]
#[specta::specta]
pub fn copy_dir_recursive(app: AppHandle, from: PathBuf, to: PathBuf) -> Result<(), String> {
    let from = confine_to_app_data(&app, &from)?;
    let to = confine_to_app_data(&app, &to)?;
    copy_dir_recursive_impl(&from, &to).map_err(|e| {
        log::error!("copy_dir_recursive failed: {}", e);
        e.to_string()
    })
}

#[command]
#[specta::specta]
pub fn extract_zip(app: AppHandle, zip_path: PathBuf, dest_path: PathBuf) -> Result<(), String> {
    let zip_path = confine_to_app_data(&app, &zip_path)?;
    let dest_path = confine_to_app_data(&app, &dest_path)?;
    extract_zip_impl(&zip_path, &dest_path)
}

const MAX_ZIP_ENTRIES: usize = 4096;
const MAX_ZIP_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES: u64 = 256 * 1024 * 1024;

fn ensure_confined_extract_parent(parent: &Path, dest_root: &Path) -> Result<(), String> {
    let relative = parent
        .strip_prefix(dest_root)
        .map_err(|_| "Zip entry path escapes the destination directory".to_string())?;
    let mut current = dest_root.to_path_buf();
    for component in relative.components() {
        current.push(component.as_os_str());
        match fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() {
                    return Err("Zip entry would write through a symlink".to_string());
                }
                if !metadata.is_dir() {
                    return Err("Zip entry parent is not a directory".to_string());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&current).map_err(|e| e.to_string())?;
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

fn extract_zip_with_limits(
    zip_path: &Path,
    dest_path: &Path,
    max_entries: usize,
    max_entry_bytes: u64,
    max_total_bytes: u64,
) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(|e| e.to_string())?;
    if archive.len() > max_entries {
        return Err(format!(
            "Zip archive has too many entries (limit {max_entries})"
        ));
    }
    fs::create_dir_all(dest_path).map_err(|e| e.to_string())?;
    let dest_root = fs::canonicalize(dest_path).map_err(|e| e.to_string())?;
    let mut total_bytes = 0u64;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let raw_name = entry.name().to_string();
        if raw_name.starts_with('/') || raw_name.starts_with('\\') {
            return Err(format!("Zip entry uses an absolute path: {raw_name}"));
        }
        if raw_name.split(['/', '\\']).any(|part| part == "..") {
            return Err(format!("Zip entry contains path traversal: {raw_name}"));
        }
        let relative = entry
            .enclosed_name()
            .filter(|path| !path.as_os_str().is_empty())
            .ok_or_else(|| format!("Unsafe path in zip entry: {raw_name}"))?;
        let out_path = dest_root.join(&relative);
        if !out_path.starts_with(&dest_root) {
            return Err(format!("Zip entry escapes the destination: {raw_name}"));
        }
        if let Some(parent) = out_path.parent() {
            ensure_confined_extract_parent(parent, &dest_root)?;
        }

        if entry.is_dir() {
            match fs::symlink_metadata(&out_path) {
                Ok(metadata) => {
                    if metadata.file_type().is_symlink() {
                        return Err(format!(
                            "Zip directory entry conflicts with a symlink: {raw_name}"
                        ));
                    }
                    if !metadata.is_dir() {
                        return Err(format!(
                            "Zip directory entry conflicts with a file: {raw_name}"
                        ));
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    fs::create_dir(&out_path).map_err(|e| e.to_string())?;
                }
                Err(error) => return Err(error.to_string()),
            }
        } else {
            #[cfg(unix)]
            if entry
                .unix_mode()
                .is_some_and(|mode| mode & 0o170000 == 0o120000)
            {
                return Err(format!("Zip entry is a symbolic link: {raw_name}"));
            }
            match fs::symlink_metadata(&out_path) {
                Ok(metadata) => {
                    if metadata.file_type().is_symlink() {
                        return Err(format!("Zip entry would overwrite a symlink: {raw_name}"));
                    }
                    if metadata.is_dir() {
                        return Err(format!(
                            "Zip file entry conflicts with a directory: {raw_name}"
                        ));
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
            let declared_size = entry.size();
            if declared_size > max_entry_bytes
                || total_bytes.saturating_add(declared_size) > max_total_bytes
            {
                return Err(format!("Zip entry is too large: {raw_name}"));
            }
            let remaining = max_total_bytes
                .saturating_sub(total_bytes)
                .min(max_entry_bytes);
            let mut out_file = File::create(&out_path).map_err(|e| e.to_string())?;
            let copied = {
                let mut limited = (&mut entry).take(remaining.saturating_add(1));
                std::io::copy(&mut limited, &mut out_file).map_err(|e| e.to_string())?
            };
            if copied > remaining {
                drop(out_file);
                let _ = fs::remove_file(&out_path);
                return Err(format!(
                    "Zip archive exceeds maximum extracted size (limit {max_total_bytes} bytes)"
                ));
            }
            total_bytes = total_bytes.saturating_add(copied);

            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                // Entries with no usable permission bits (mode 0) would
                // become unreadable; keep the default file mode instead.
                if mode & 0o777 != 0 {
                    fs::set_permissions(&out_path, fs::Permissions::from_mode(mode & 0o777)).ok();
                }
            }
        }
    }
    Ok(())
}

fn extract_zip_impl(zip_path: &Path, dest_path: &Path) -> Result<(), String> {
    extract_zip_with_limits(
        zip_path,
        dest_path,
        MAX_ZIP_ENTRIES,
        MAX_ZIP_ENTRY_BYTES,
        MAX_ZIP_TOTAL_BYTES,
    )
    .map_err(|e| {
        log::error!("extract_zip failed for {:?}: {}", zip_path, e);
        e
    })?;

    log::info!("Extracted {:?} to {:?}", zip_path, dest_path);
    Ok(())
}

#[command]
#[specta::specta]
pub fn sha256_file(app: AppHandle, path: PathBuf) -> Result<String, String> {
    let path = confine_to_app_data(&app, &path)?;
    fn inner(path: &Path) -> Result<String, Box<dyn std::error::Error>> {
        let mut file = File::open(path)?;
        let mut hasher = Sha256::new();
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        Ok(hasher
            .finalize()
            .iter()
            .map(|byte| format!("{:02x}", byte))
            .collect())
    }

    inner(&path).map_err(|e| {
        log::error!("sha256_file failed for {:?}: {}", path, e);
        e.to_string()
    })
}

#[command]
#[specta::specta]
pub fn free_space(app: AppHandle) -> Result<u64, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to resolve app data directory: {error}"))?;
    fs::create_dir_all(&root)
        .map_err(|error| format!("Failed to create app data directory: {error}"))?;
    free_space_for_path(&root)
}

#[cfg(unix)]
fn free_space_for_path(path: &Path) -> Result<u64, String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let path_c = CString::new(path.as_os_str().as_bytes())
        .map_err(|error| format!("Invalid app data path: {error}"))?;
    // SAFETY: statvfs only writes into the zeroed struct and reads path_c.
    let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
    let result = unsafe { libc::statvfs(path_c.as_ptr(), &mut stats) };
    if result != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok((stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64))
}

#[cfg(not(unix))]
fn free_space_for_path(_path: &Path) -> Result<u64, String> {
    Err("Free space checks are not available on this platform".to_string())
}

#[cfg(all(test, unix))]
mod free_space_tests {
    use super::free_space_for_path;

    #[test]
    fn reports_space_for_existing_directory() {
        let temp = tempfile::tempdir().unwrap();
        let free = free_space_for_path(temp.path()).unwrap();
        assert!(free > 0);
    }

    #[test]
    fn errors_for_missing_path() {
        let temp = tempfile::tempdir().unwrap();
        let missing = temp.path().join("missing");
        assert!(free_space_for_path(&missing).is_err());
    }
}

/// Parse a `Content-Range: bytes start-end/total` header. Returns
/// `(start, end, total)` where total is None for `*`.
fn parse_content_range(header_val: &str) -> Option<(u64, u64, Option<u64>)> {
    let (unit, range) = header_val.trim().split_once(' ')?;
    if !unit.eq_ignore_ascii_case("bytes") {
        return None;
    }
    let (span, total_str) = range.split_once('/')?;
    let (start_str, end_str) = span.split_once('-')?;
    let start = start_str.trim().parse::<u64>().ok()?;
    let end = end_str.trim().parse::<u64>().ok()?;
    if start > end {
        return None;
    }
    end.checked_sub(start)?.checked_add(1)?;
    let total = if total_str.trim() == "*" {
        None
    } else {
        Some(total_str.trim().parse::<u64>().ok()?)
    };
    if total.is_some_and(|total| end >= total) {
        return None;
    }
    Some((start, end, total))
}

fn enforce_download_size(total: Option<u64>, max_bytes: u64) -> Result<(), String> {
    if total.is_some_and(|total| total > max_bytes) {
        return Err(format!(
            "Download exceeds maximum size (limit {max_bytes} bytes)"
        ));
    }
    Ok(())
}

fn checked_downloaded(downloaded: u64, chunk_len: usize, max_bytes: u64) -> Result<u64, String> {
    let next = downloaded.saturating_add(chunk_len as u64);
    if next > max_bytes {
        return Err(format!(
            "Download exceeds maximum size (limit {max_bytes} bytes)"
        ));
    }
    Ok(next)
}

#[derive(Default)]
pub struct DownloadRegistry {
    tokens: Mutex<HashMap<String, CancellationToken>>,
}

impl DownloadRegistry {
    fn register(&self, id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        self.tokens
            .lock()
            .expect("download registry poisoned")
            .insert(id.to_string(), token.clone());
        token
    }

    fn finish(&self, id: &str) {
        self.tokens
            .lock()
            .expect("download registry poisoned")
            .remove(id);
    }

    fn cancel(&self, id: &str) -> bool {
        let token = self
            .tokens
            .lock()
            .expect("download registry poisoned")
            .get(id)
            .cloned();
        if let Some(token) = token {
            token.cancel();
            true
        } else {
            false
        }
    }
}

#[derive(Clone, serde::Serialize)]
struct DownloadProgress {
    id: String,
    downloaded: u64,
    total: Option<u64>,
}

fn emit_download_progress(
    app: &AppHandle,
    id: &Option<String>,
    downloaded: u64,
    total: Option<u64>,
) {
    let Some(id) = id else {
        return;
    };
    let _ = app.emit(
        "download:progress",
        DownloadProgress {
            id: id.clone(),
            downloaded,
            total,
        },
    );
}

/// Downloads are a network boundary of their own: the frontend passes the URL
/// straight through, so strict offline has to reject remote hosts here too.
/// Loopback stays usable for the local stream server.
fn check_download_url(url: &str, strict_offline: bool) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("Invalid URL: {e}"))?;
    crate::offline::check_url_with(&parsed, strict_offline)?;
    crate::net::validate_http_url(&parsed, true)?;
    Ok(parsed)
}

fn sanitize_reqwest_error(error: reqwest::Error) -> reqwest::Error {
    error.without_url()
}

const DOWNLOAD_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

static DOWNLOAD_RANGE_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
static DOWNLOAD_STREAM_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn download_range_client() -> Result<&'static reqwest::Client, String> {
    DOWNLOAD_RANGE_CLIENT
        .get_or_init(|| {
            crate::net::http_client_builder()
                .user_agent(DOWNLOAD_USER_AGENT)
                .timeout(std::time::Duration::from_secs(120))
                .connect_timeout(std::time::Duration::from_secs(20))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| e.clone())
}

fn download_stream_client() -> Result<&'static reqwest::Client, String> {
    DOWNLOAD_STREAM_CLIENT
        .get_or_init(|| {
            crate::net::http_client_builder()
                .user_agent(DOWNLOAD_USER_AGENT)
                .connect_timeout(std::time::Duration::from_secs(20))
                .read_timeout(std::time::Duration::from_secs(300))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| e.clone())
}

/// Keep only the origin before a URL reaches the log. Signed media URLs put
/// credentials in the query or the path, and the path can also carry the
/// caller IP. The host is enough to diagnose a download failure.
fn log_url(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|parsed| {
            parsed
                .host_str()
                .map(|host| format!("{}://{}", parsed.scheme(), host))
        })
        .unwrap_or_else(|| "<invalid url>".to_string())
}

#[command]
#[specta::specta]
pub async fn download_file(
    app: AppHandle,
    registry: State<'_, DownloadRegistry>,
    url: String,
    dest_path: PathBuf,
    download_id: Option<String>,
) -> Result<(), String> {
    use futures::StreamExt;
    use reqwest::header::RANGE;
    use reqwest::StatusCode;
    use std::time::{Duration, Instant};
    use tokio::io::AsyncWriteExt;

    const CHUNK_SIZE: u64 = 4 * 1024 * 1024;
    // A range response should never be much larger than the requested chunk.
    const MAX_RANGE_BODY_BYTES: usize = (CHUNK_SIZE as usize) * 2;
    const MAX_DOWNLOAD_BYTES: u64 = 4 * 1024 * 1024 * 1024;

    check_download_url(&url, crate::offline::is_strict_offline())?;

    async fn stream_body_to_file(
        app: &AppHandle,
        download_id: &Option<String>,
        cancel: Option<&CancellationToken>,
        response: reqwest::Response,
        file: &mut tokio::fs::File,
        total: Option<u64>,
        max_bytes: u64,
    ) -> Result<(), Box<dyn std::error::Error>> {
        enforce_download_size(total, max_bytes)?;
        let mut stream = response.bytes_stream();
        let mut downloaded = 0u64;
        let mut last_emit = Instant::now();
        while let Some(chunk) = stream.next().await {
            if cancel.is_some_and(|token| token.is_cancelled()) {
                return Err("download cancelled".into());
            }
            let chunk = chunk.map_err(sanitize_reqwest_error)?;
            downloaded = checked_downloaded(downloaded, chunk.len(), max_bytes)?;
            file.write_all(&chunk).await?;
            if last_emit.elapsed() >= Duration::from_millis(250) {
                emit_download_progress(app, download_id, downloaded, total);
                last_emit = Instant::now();
            }
        }
        emit_download_progress(app, download_id, downloaded, total);
        Ok(())
    }

    async fn read_limited_bytes(
        response: reqwest::Response,
        limit: usize,
    ) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
        use futures::StreamExt;
        if let Some(length) = response.content_length() {
            if length > limit as u64 {
                return Err(format!("Response body too large for range request").into());
            }
        }
        let mut stream = response.bytes_stream();
        let mut bytes = Vec::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(sanitize_reqwest_error)?;
            if bytes.len().saturating_add(chunk.len()) > limit {
                return Err(format!("Response body too large for range request").into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    async fn inner(
        app: &AppHandle,
        download_id: &Option<String>,
        cancel: Option<&CancellationToken>,
        url: &str,
        raw_dest_path: &Path,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let raw_str = raw_dest_path.to_string_lossy();
        let (dest_str, export_name) = match raw_str.split_once('|') {
            Some((d, e)) => (d.to_string(), Some(e.to_string())),
            None => (raw_str.to_string(), None),
        };
        let confined_dest = confine_to_app_data(app, Path::new(&dest_str))
            .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidInput, message))?;
        let dest_path = confined_dest.as_path();

        if cancel.is_some_and(|token| token.is_cancelled()) {
            return Err("download cancelled".into());
        }

        log::info!("Downloading {} to {:?}", log_url(&url), dest_path);

        let client = download_range_client()?;
        let stream_client = download_stream_client()?;

        if let Some(parent) = dest_path.parent() {
            fs::create_dir_all(parent)?;
        }

        let tmp_path = dest_path.with_extension("part");
        let download_result: Result<(), Box<dyn std::error::Error>> = async {
            let mut file = tokio::fs::File::create(&tmp_path).await?;

            // Use Range-chunked requests first: avoids YouTube googlevideo.com non-Range throttling/stalls
            let first_range = format!("bytes=0-{}", CHUNK_SIZE - 1);
            let first_resp = client
                .get(url)
                .header(RANGE, &first_range)
                .send()
                .await
                .map_err(sanitize_reqwest_error)?;
            let status = first_resp.status();

            if status == StatusCode::PARTIAL_CONTENT {
                let Some((start, end, total_len)) = first_resp
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .and_then(parse_content_range)
                else {
                    return Err("Range response is missing a valid Content-Range header".into());
                };
                if start != 0 {
                    return Err("Range response started at an unexpected offset".into());
                }
                enforce_download_size(total_len, MAX_DOWNLOAD_BYTES)
                    .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidData, message))?;
                checked_downloaded(0, (end - start + 1) as usize, MAX_DOWNLOAD_BYTES)
                    .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidData, message))?;

                let first_bytes = read_limited_bytes(first_resp, MAX_RANGE_BODY_BYTES).await?;
                if first_bytes.len() as u64 != end - start + 1 {
                    return Err("Range response length did not match Content-Range".into());
                }
                let mut offset = checked_downloaded(0, first_bytes.len(), MAX_DOWNLOAD_BYTES)
                    .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidData, message))?;
                file.write_all(&first_bytes).await?;
                emit_download_progress(app, download_id, offset, total_len);

                if !first_bytes.is_empty() {
                    while total_len.map_or(true, |t| offset < t) {
                        if cancel.is_some_and(|token| token.is_cancelled()) {
                            return Err("download cancelled".into());
                        }
                        let range_end = total_len
                            .map(|t| offset.saturating_add(CHUNK_SIZE - 1).min(t - 1))
                            .unwrap_or(offset.saturating_add(CHUNK_SIZE - 1));
                        let range_hdr = format!("bytes={offset}-{range_end}");

                        let mut chunk_data = None;
                        let mut reached_eof = false;
                        let mut last_err: Option<String> = None;

                        for _attempt in 0..3 {
                            check_download_url(url, crate::offline::is_strict_offline())
                                .map_err(|message| std::io::Error::new(std::io::ErrorKind::PermissionDenied, message))?;
                            match client.get(url).header(RANGE, &range_hdr).send().await {
                                Ok(resp) => {
                                    let st = resp.status();
                                    if st == StatusCode::RANGE_NOT_SATISFIABLE {
                                        if total_len.is_none() {
                                            reached_eof = true;
                                            break;
                                        }
                                        last_err = Some(format!("HTTP error: {st}"));
                                        continue;
                                    }
                                    if st != StatusCode::PARTIAL_CONTENT {
                                        last_err = Some(format!("HTTP error: {st}"));
                                        continue;
                                    }
                                    let Some((chunk_start, chunk_end, chunk_total)) = resp
                                        .headers()
                                        .get(reqwest::header::CONTENT_RANGE)
                                        .and_then(|v| v.to_str().ok())
                                        .and_then(parse_content_range)
                                    else {
                                        last_err = Some(
                                            "Range response is missing a valid Content-Range header"
                                                .to_string(),
                                        );
                                        continue;
                                    };
                                    if chunk_start != offset {
                                        last_err = Some(format!(
                                            "Range response started at {chunk_start} instead of {offset}"
                                        ));
                                        continue;
                                    }
                                    if total_len.is_some_and(|expected| {
                                        chunk_total != Some(expected)
                                    }) {
                                        last_err =
                                            Some("Range response total length changed".to_string());
                                        continue;
                                    }
                                    match read_limited_bytes(resp, MAX_RANGE_BODY_BYTES).await {
                                        Ok(b) => {
                                            if b.len() as u64 != chunk_end - chunk_start + 1 {
                                                last_err = Some(
                                                    "Range response length did not match Content-Range"
                                                        .to_string(),
                                                );
                                                continue;
                                            }
                                            if total_len.is_some_and(|total| {
                                                offset.saturating_add(b.len() as u64) > total
                                            }) {
                                                last_err = Some(
                                                    "Range response exceeded the expected file length"
                                                        .to_string(),
                                                );
                                                continue;
                                            }
                                            chunk_data = Some(b);
                                            break;
                                        }
                                        Err(e) => {
                                            last_err = Some(e.to_string());
                                        }
                                    }
                                }
                                Err(e) => {
                                    last_err = Some(sanitize_reqwest_error(e).to_string());
                                }
                            }
                        }

                        if reached_eof {
                            break;
                        }
                        let Some(bytes) = chunk_data else {
                            return Err(last_err
                                .unwrap_or_else(|| "Chunk download failed".to_string())
                                .into());
                        };
                        if bytes.is_empty() {
                            return Err("Range response returned no data".into());
                        }
                        if cancel.is_some_and(|token| token.is_cancelled()) {
                            return Err("download cancelled".into());
                        }
                        offset = checked_downloaded(offset, bytes.len(), MAX_DOWNLOAD_BYTES)
                            .map_err(|message| {
                                std::io::Error::new(std::io::ErrorKind::InvalidData, message)
                            })?;
                        file.write_all(&bytes).await?;
                        emit_download_progress(app, download_id, offset, total_len);
                    }
                }
                if let Some(total) = total_len {
                    if offset != total {
                        return Err(format!(
                            "Download ended early: expected {total} bytes, got {offset}"
                        )
                        .into());
                    }
                }
            } else if status.is_success() {
                // Non-range server (200 OK): stream with a client that has no total timeout
                drop(first_resp);
                check_download_url(url, crate::offline::is_strict_offline())
                    .map_err(|message| std::io::Error::new(std::io::ErrorKind::PermissionDenied, message))?;
                let resp = stream_client
                    .get(url)
                    .send()
                    .await
                    .map_err(sanitize_reqwest_error)?;
                if !resp.status().is_success() {
                    return Err(format!("HTTP error: {}", resp.status()).into());
                }
                let total = resp.content_length();
                stream_body_to_file(
                    app,
                    download_id,
                    cancel,
                    resp,
                    &mut file,
                    total,
                    MAX_DOWNLOAD_BYTES,
                )
                .await?;
            } else if status == StatusCode::RANGE_NOT_SATISFIABLE {
                check_download_url(url, crate::offline::is_strict_offline())
                    .map_err(|message| std::io::Error::new(std::io::ErrorKind::PermissionDenied, message))?;
                let resp = stream_client
                    .get(url)
                    .send()
                    .await
                    .map_err(sanitize_reqwest_error)?;
                if !resp.status().is_success() {
                    return Err(format!("HTTP error: {}", resp.status()).into());
                }
                let total = resp.content_length();
                stream_body_to_file(
                    app,
                    download_id,
                    cancel,
                    resp,
                    &mut file,
                    total,
                    MAX_DOWNLOAD_BYTES,
                )
                .await?;
            } else {
                return Err(format!("HTTP error: {status}").into());
            }

            if cancel.is_some_and(|token| token.is_cancelled()) {
                return Err("download cancelled".into());
            }

            file.flush().await?;
            drop(file);
            Ok(())
        }
        .await;

        if let Err(err) = download_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }

        fs::rename(&tmp_path, dest_path)?;

        // On desktop, also save a copy to ~/Downloads/Sonarium if export_name is provided;
        // on Android, SonariumAndroid.exportToPublicDownloads writes via MediaStore.Downloads.
        #[cfg(not(target_os = "android"))]
        if let Some(nice_name) = export_name {
            let safe_name: String = nice_name
                .chars()
                .map(|c| match c {
                    '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
                    _ => c,
                })
                .collect();

            let public_dir = std::env::var("HOME")
                .or_else(|_| std::env::var("USERPROFILE"))
                .map(|h| PathBuf::from(h).join("Downloads").join("Sonarium"))
                .unwrap_or_else(|_| std::env::temp_dir().join("Sonarium"));

            if fs::create_dir_all(&public_dir).is_ok() {
                let public_file = public_dir.join(safe_name);
                let _ = fs::copy(dest_path, &public_file);
            }
        }
        #[cfg(target_os = "android")]
        let _ = export_name;

        log::info!("Download complete: {:?}", dest_path);
        Ok(())
    }

    let cancel_token = download_id.as_ref().map(|id| registry.register(id));
    let result = inner(&app, &download_id, cancel_token.as_ref(), &url, &dest_path).await;

    if let Some(id) = download_id.as_ref() {
        registry.finish(id);
    }

    result.map_err(|e| {
        log::error!("download_file failed for {}: {}", log_url(&url), e);
        e.to_string()
    })
}

#[command]
#[specta::specta]
pub fn cancel_download(registry: State<'_, DownloadRegistry>, download_id: String) -> bool {
    registry.cancel(&download_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::FileOptions;
    use zip::ZipWriter;

    fn create_test_zip(path: &Path, files: &[(&str, &[u8])]) {
        let file = File::create(path).unwrap();
        let mut zip = ZipWriter::new(file);
        let options: FileOptions<'_, ()> = FileOptions::default();

        for (name, content) in files {
            zip.start_file(*name, options).unwrap();
            zip.write_all(content).unwrap();
        }
        zip.finish().unwrap();
    }

    mod extract_zip {
        use super::*;
        use tempfile::tempdir;

        #[test]
        fn extracts_files() {
            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("test.zip");
            let dest_path = temp.path().join("output");

            create_test_zip(
                &zip_path,
                &[
                    ("file1.txt", b"Content 1"),
                    ("file2.txt", b"Content 2"),
                    ("file3.txt", b"Content 3"),
                ],
            );

            extract_zip_impl(&zip_path, &dest_path).unwrap();

            assert_eq!(
                fs::read_to_string(dest_path.join("file1.txt")).unwrap(),
                "Content 1"
            );
            assert_eq!(
                fs::read_to_string(dest_path.join("file2.txt")).unwrap(),
                "Content 2"
            );
            assert_eq!(
                fs::read_to_string(dest_path.join("file3.txt")).unwrap(),
                "Content 3"
            );
        }

        #[test]
        fn extracts_nested_directories() {
            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("test.zip");
            let dest_path = temp.path().join("output");

            create_test_zip(
                &zip_path,
                &[
                    ("root.txt", b"root"),
                    ("sub/nested.txt", b"nested"),
                    ("sub/deep/file.txt", b"deep"),
                ],
            );

            extract_zip_impl(&zip_path, &dest_path).unwrap();

            assert_eq!(
                fs::read_to_string(dest_path.join("root.txt")).unwrap(),
                "root"
            );
            assert_eq!(
                fs::read_to_string(dest_path.join("sub/nested.txt")).unwrap(),
                "nested"
            );
            assert_eq!(
                fs::read_to_string(dest_path.join("sub/deep/file.txt")).unwrap(),
                "deep"
            );
        }

        #[test]
        fn creates_destination_directory() {
            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("test.zip");
            let dest_path = temp.path().join("new/nested/output");

            create_test_zip(&zip_path, &[("file.txt", b"content")]);

            assert!(!dest_path.exists());
            extract_zip_impl(&zip_path, &dest_path).unwrap();
            assert!(dest_path.exists());
        }

        #[test]
        fn returns_error_for_nonexistent_zip() {
            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("nonexistent.zip");
            let dest_path = temp.path().join("output");

            let result = extract_zip_impl(&zip_path, &dest_path);

            assert!(result.is_err());
        }

        #[test]
        fn returns_error_for_invalid_zip() {
            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("invalid.zip");
            let dest_path = temp.path().join("output");

            fs::write(&zip_path, b"not a zip file").unwrap();

            let result = extract_zip_impl(&zip_path, &dest_path);

            assert!(result.is_err());
        }

        #[test]
        fn rejects_absolute_and_traversal_paths() {
            let temp = tempdir().unwrap();
            for (name, payload) in [
                ("../escape.txt", "escape"),
                ("/absolute.txt", "absolute"),
                ("sub/../../escape2.txt", "escape2"),
            ] {
                let zip_path = temp.path().join("bad.zip");
                let dest_path = temp.path().join("output");
                create_test_zip(&zip_path, &[(name, payload.as_bytes())]);

                let error = extract_zip_impl(&zip_path, &dest_path).unwrap_err();
                assert!(
                    error.contains("traversal")
                        || error.contains("absolute")
                        || error.contains("Unsafe"),
                    "{name}: {error}"
                );
                assert!(!temp.path().join("escape.txt").exists());
                assert!(!temp.path().join("absolute.txt").exists());
                assert!(!temp.path().join("escape2.txt").exists());
            }
        }

        #[test]
        fn enforces_entry_count_and_size_limits() {
            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("limits.zip");
            let dest_path = temp.path().join("output");
            create_test_zip(&zip_path, &[("a.txt", b"1234"), ("b.txt", b"5678")]);

            let entries = extract_zip_with_limits(&zip_path, &dest_path, 1, 1024, 1024)
                .expect_err("entry count limit");
            assert!(entries.contains("too many entries"), "{entries}");

            let entry_size = extract_zip_with_limits(&zip_path, &dest_path, 10, 3, 1024)
                .expect_err("entry size limit");
            assert!(entry_size.contains("too large"), "{entry_size}");

            let total_size = extract_zip_with_limits(&zip_path, &dest_path, 10, 1024, 7)
                .expect_err("total size limit");
            assert!(total_size.contains("too large"), "{total_size}");
        }

        #[cfg(unix)]
        #[test]
        fn rejects_writes_through_existing_symlinks() {
            use std::os::unix::fs::symlink;

            let temp = tempdir().unwrap();
            let zip_path = temp.path().join("symlink.zip");
            let dest_path = temp.path().join("output");
            let outside = tempdir().unwrap();
            fs::create_dir_all(&dest_path).unwrap();
            symlink(outside.path(), dest_path.join("sub")).unwrap();
            create_test_zip(&zip_path, &[("sub/evil.txt", b"evil")]);

            let error = extract_zip_impl(&zip_path, &dest_path).unwrap_err();
            assert!(error.contains("symlink"), "{error}");
            assert!(!outside.path().join("evil.txt").exists());
        }
    }

    mod copy_dir_recursive {
        use super::*;

        #[test]
        fn copies_nested_files() {
            let temp = tempfile::tempdir().unwrap();
            let from = temp.path().join("from");
            let to = temp.path().join("to");
            fs::create_dir_all(from.join("sub")).unwrap();
            fs::write(from.join("root.txt"), b"root").unwrap();
            fs::write(from.join("sub/nested.txt"), b"nested").unwrap();

            copy_dir_recursive_impl(&from, &to).unwrap();

            assert_eq!(fs::read_to_string(to.join("root.txt")).unwrap(), "root");
            assert_eq!(
                fs::read_to_string(to.join("sub/nested.txt")).unwrap(),
                "nested"
            );
        }

        #[cfg(unix)]
        #[test]
        fn rejects_symlinks_that_escape_the_source() {
            use std::os::unix::fs::symlink;

            let temp = tempfile::tempdir().unwrap();
            let from = temp.path().join("from");
            let to = temp.path().join("to");
            let outside = temp.path().join("outside.txt");
            fs::create_dir_all(&from).unwrap();
            fs::write(&outside, b"secret").unwrap();
            symlink(&outside, from.join("link.txt")).unwrap();

            let error = copy_dir_recursive_impl(&from, &to).unwrap_err();
            assert!(error.to_string().contains("escapes"), "{error}");
            assert!(!to.join("link.txt").exists());
        }

        #[cfg(unix)]
        #[test]
        fn rejects_symlink_cycles() {
            use std::os::unix::fs::symlink;

            let temp = tempfile::tempdir().unwrap();
            let from = temp.path().join("from");
            let to = temp.path().join("to");
            fs::create_dir_all(&from).unwrap();
            fs::write(from.join("file.txt"), b"data").unwrap();
            symlink(&from, from.join("loop")).unwrap();

            let error = copy_dir_recursive_impl(&from, &to).unwrap_err();
            assert!(error.to_string().contains("cycle"), "{error}");
        }

        #[test]
        fn rejects_destination_inside_source() {
            let temp = tempfile::tempdir().unwrap();
            let from = temp.path().join("from");
            fs::create_dir_all(&from).unwrap();
            fs::write(from.join("file.txt"), b"data").unwrap();

            let error = copy_dir_recursive_impl(&from, &from.join("nested")).unwrap_err();
            assert!(error.to_string().contains("inside"), "{error}");
        }
    }

    mod download_file {
        use super::*;

        #[test]
        fn blocks_remote_downloads_when_strict_offline() {
            let error = check_download_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ", true)
                .expect_err("remote download must be blocked");
            assert!(error.contains("strict offline mode"));
            assert!(error.contains("www.youtube.com"));
        }

        #[test]
        fn allows_loopback_downloads_when_strict_offline() {
            assert!(check_download_url("http://127.0.0.1:9100/stream/x", true).is_ok());
            assert!(check_download_url("http://localhost:9100/local/x", true).is_ok());
            assert!(check_download_url("http://[::1]:9100/local/x", true).is_ok());
        }

        #[test]
        fn allows_remote_downloads_when_offline_mode_is_off() {
            assert!(
                check_download_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ", false).is_ok()
            );
        }

        #[test]
        fn rejects_unparseable_urls() {
            assert!(check_download_url("not a url", false).is_err());
        }

        #[test]
        fn rejects_private_scheme_and_cleartext_remote_downloads() {
            for target in [
                "file:///etc/passwd",
                "ftp://example.com/a.mp3",
                "http://example.com/a.mp3",
                "https://192.168.1.1/a.mp3",
                "https://10.0.0.1/a.mp3",
                "https://[fc00::1]/a.mp3",
                "https://[::ffff:127.0.0.1]/a.mp3",
                "https://[64:ff9b::192.168.1.1]/a.mp3",
            ] {
                assert!(
                    check_download_url(target, false).is_err(),
                    "{target} must be rejected"
                );
            }
            assert!(check_download_url("https://example.com/a.mp3", false).is_ok());
            assert!(
                check_download_url("https://[::ffff:127.0.0.1]/a.mp3", true).is_err(),
                "mapped loopback is not on the loopback allowlist"
            );
        }

        #[test]
        fn parses_content_range_responses() {
            assert_eq!(
                parse_content_range("bytes 0-99/1000"),
                Some((0, 99, Some(1000)))
            );
            assert_eq!(
                parse_content_range("BYTES 100-199/*"),
                Some((100, 199, None))
            );
            assert_eq!(parse_content_range("bytes 5-4/10"), None);
            assert_eq!(parse_content_range("bytes 0-100/100"), None);
            assert_eq!(parse_content_range("items 0-1/2"), None);
            assert_eq!(parse_content_range("bytes 0-1"), None);
            assert_eq!(parse_content_range("bytes 0-18446744073709551615/*"), None);
        }

        #[test]
        fn log_url_drops_signed_query_parameters() {
            assert_eq!(
                log_url("https://rr1.googlevideo.com/videoplayback?expire=1&sig=secret&ip=1.2.3.4"),
                "https://rr1.googlevideo.com"
            );
            assert_eq!(
                log_url("https://apiv2.monochrome.st/stream/x:secret"),
                "https://apiv2.monochrome.st"
            );
            assert_eq!(log_url("not a url"), "<invalid url>");
        }

        #[test]
        fn enforces_download_size_limits_for_known_and_unknown_totals() {
            assert!(enforce_download_size(Some(100), 100).is_ok());
            assert!(enforce_download_size(None, 100).is_ok());
            let error = enforce_download_size(Some(101), 100).unwrap_err();
            assert!(error.contains("maximum size"), "{error}");

            assert_eq!(checked_downloaded(90, 10, 100).unwrap(), 100);
            let error = checked_downloaded(90, 11, 100).unwrap_err();
            assert!(error.contains("maximum size"), "{error}");
            let error = checked_downloaded(u64::MAX, 1, 100).unwrap_err();
            assert!(error.contains("maximum size"), "{error}");
        }
    }
}
