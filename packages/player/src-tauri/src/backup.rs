use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use tauri::Manager;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

const MAGIC: &[u8; 5] = b"SNRB1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;
const ALLOWED_EXTENSIONS: &[&str] = &["json", "db", "sqlite", "css"];

#[derive(Debug, Serialize, specta::Type)]
pub struct BackupInfo {
    pub files: usize,
    pub bytes: usize,
}

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; KEY_LEN], String> {
    let params = Params::new(64 * 1024, 3, 1, Some(KEY_LEN))
        .map_err(|error| format!("argon2 params: {error}"))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; KEY_LEN];
    argon
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|error| format!("derive key: {error}"))?;
    Ok(key)
}

pub fn encrypt(passphrase: &str, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut salt);
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut nonce);

    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|error| error.to_string())?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce), plaintext)
        .map_err(|_| "encryption failed".to_string())?;

    let mut out = Vec::with_capacity(MAGIC.len() + SALT_LEN + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt(passphrase: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() <= MAGIC.len() + SALT_LEN + NONCE_LEN || &data[..MAGIC.len()] != MAGIC {
        return Err("not a sonarium backup".to_string());
    }
    let salt = &data[MAGIC.len()..MAGIC.len() + SALT_LEN];
    let nonce = &data[MAGIC.len() + SALT_LEN..MAGIC.len() + SALT_LEN + NONCE_LEN];
    let ciphertext = &data[MAGIC.len() + SALT_LEN + NONCE_LEN..];

    let key = derive_key(passphrase, salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|error| error.to_string())?;
    cipher
        .decrypt(Nonce::from_slice(nonce), ciphertext)
        .map_err(|_| "wrong passphrase or corrupt backup".to_string())
}

fn is_backup_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ALLOWED_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn is_skipped_dir(name: &str) -> bool {
    matches!(name, "plugins" | "downloads" | "backups" | "node_modules")
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|error| format!("read {}: {error}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let file_type = entry.file_type().map_err(|error| error.to_string())?;
        if file_type.is_dir() {
            if is_skipped_dir(&name) {
                continue;
            }
            collect_files(root, &path, out)?;
        } else if file_type.is_file() && is_backup_file(&path) {
            let relative = path
                .strip_prefix(root)
                .map_err(|error| error.to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            let bytes = fs::read(&path).map_err(|error| format!("read {}: {error}", path.display()))?;
            out.push((relative, bytes));
        }
    }
    Ok(())
}

pub fn create_archive(root: &Path) -> Result<(Vec<u8>, BackupInfo), String> {
    let mut files = Vec::new();
    collect_files(root, root, &mut files)?;
    files.sort_by(|a, b| a.0.cmp(&b.0));

    let mut buffer = std::io::Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buffer);
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (path, bytes) in &files {
            zip.start_file(path, options)
                .map_err(|error| format!("zip {path}: {error}"))?;
            zip.write_all(bytes).map_err(|error| error.to_string())?;
        }
        zip.finish().map_err(|error| error.to_string())?;
    }

    let bytes = files.iter().map(|(_, bytes)| bytes.len()).sum();
    Ok((
        buffer.into_inner(),
        BackupInfo {
            files: files.len(),
            bytes,
        },
    ))
}

fn safe_relative(path: &str) -> Option<PathBuf> {
    let candidate = Path::new(path);
    if candidate.is_absolute() {
        return None;
    }
    let mut clean = PathBuf::new();
    for component in candidate.components() {
        match component {
            std::path::Component::Normal(value) => clean.push(value),
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() || !is_backup_file(&clean) {
        return None;
    }
    Some(clean)
}

pub fn restore_archive(root: &Path, zip_bytes: &[u8]) -> Result<BackupInfo, String> {
    let mut archive = ZipArchive::new(std::io::Cursor::new(zip_bytes))
        .map_err(|error| format!("open archive: {error}"))?;
    let mut files = 0usize;
    let mut bytes = 0usize;

    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
        let name = entry.name().to_string();
        let Some(relative) = safe_relative(&name) else {
            continue;
        };
        let target = root.join(&relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let mut contents = Vec::new();
        entry.read_to_end(&mut contents).map_err(|error| error.to_string())?;
        fs::write(&target, &contents).map_err(|error| format!("write {}: {error}", target.display()))?;
        files += 1;
        bytes += contents.len();
    }

    Ok(BackupInfo { files, bytes })
}

fn app_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("app data dir: {error}"))
}

#[tauri::command]
#[specta::specta]
pub fn backup_create(app: tauri::AppHandle, passphrase: String) -> Result<String, String> {
    if passphrase.len() < 8 {
        return Err("passphrase must be at least 8 characters".to_string());
    }
    let root = app_data_dir(&app)?;
    let (archive, _) = create_archive(&root)?;
    let encrypted = encrypt(&passphrase, &archive)?;
    Ok(BASE64.encode(encrypted))
}

#[tauri::command]
#[specta::specta]
pub fn backup_restore(
    app: tauri::AppHandle,
    passphrase: String,
    data: String,
) -> Result<BackupInfo, String> {
    let encrypted = BASE64
        .decode(data)
        .map_err(|error| format!("invalid backup data: {error}"))?;
    let archive = decrypt(&passphrase, &encrypted)?;
    let root = app_data_dir(&app)?;
    restore_archive(&root, &archive)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_and_decrypts_a_round_trip() {
        let plaintext = b"sonarium backup";
        let encrypted = encrypt("correct horse battery", plaintext).unwrap();
        assert_ne!(&encrypted[..], plaintext);
        let decrypted = decrypt("correct horse battery", &encrypted).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn rejects_a_wrong_passphrase() {
        let encrypted = encrypt("correct horse battery", b"data").unwrap();
        assert!(decrypt("wrong passphrase", &encrypted).is_err());
    }

    #[test]
    fn creates_and_restores_an_archive() {
        let source = std::env::temp_dir().join(format!("sonarium-backup-{}", uuid::Uuid::new_v4()));
        let target = std::env::temp_dir().join(format!("sonarium-restore-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(source.join("playlists")).unwrap();
        fs::create_dir_all(source.join("downloads")).unwrap();
        fs::write(source.join("settings.json"), b"{\"a\":1}").unwrap();
        fs::write(source.join("playlists/index.json"), b"{\"p\":1}").unwrap();
        fs::write(source.join("downloads/track.mp3"), b"audio").unwrap();
        fs::create_dir_all(&target).unwrap();

        let (archive, info) = create_archive(&source).unwrap();
        assert_eq!(info.files, 2);
        restore_archive(&target, &archive).unwrap();

        assert_eq!(fs::read(target.join("settings.json")).unwrap(), b"{\"a\":1}");
        assert_eq!(fs::read(target.join("playlists/index.json")).unwrap(), b"{\"p\":1}");
        assert!(!target.join("downloads/track.mp3").exists());

        fs::remove_dir_all(source).ok();
        fs::remove_dir_all(target).ok();
    }

    #[test]
    fn refuses_path_traversal_entries() {
        assert!(safe_relative("../escape.json").is_none());
        assert!(safe_relative("/etc/passwd").is_none());
        assert!(safe_relative("ok/settings.json").is_some());
    }
}
