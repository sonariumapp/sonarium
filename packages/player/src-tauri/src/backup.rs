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

    // Decode and validate every entry before touching the target directory so a
    // corrupt or tampered archive cannot leave a partial restore behind.
    let mut staged = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_string();
        let relative =
            safe_relative(&name).ok_or_else(|| format!("unsafe path in archive: {name}"))?;
        let mut contents = Vec::new();
        entry
            .read_to_end(&mut contents)
            .map_err(|error| format!("read {name}: {error}"))?;
        staged.push((relative, contents));
    }

    if staged.is_empty() {
        // The format has no manifest: the invariant is that at least one
        // restorable settings/playlist/database file must be present.
        return Err("backup archive contains no files".to_string());
    }

    let mut bytes = 0usize;
    for (relative, contents) in &staged {
        let target = root.join(relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        fs::write(&target, contents)
            .map_err(|error| format!("write {}: {error}", target.display()))?;
        bytes += contents.len();
    }

    Ok(BackupInfo {
        files: staged.len(),
        bytes,
    })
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

    fn zip_from(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buffer = std::io::Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buffer);
            let options =
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            for (name, contents) in entries {
                zip.start_file(*name, options).unwrap();
                zip.write_all(contents).unwrap();
            }
            zip.finish().unwrap();
        }
        buffer.into_inner()
    }

    #[test]
    fn rejects_truncated_ciphertext() {
        let encrypted = encrypt("correct horse battery", b"data").unwrap();
        let header = MAGIC.len() + SALT_LEN + NONCE_LEN;
        for length in [0, MAGIC.len(), header, header + 1, encrypted.len() - 1] {
            assert!(
                decrypt("correct horse battery", &encrypted[..length]).is_err(),
                "accepted ciphertext truncated to {length} bytes"
            );
        }
    }

    #[test]
    fn rejects_tampered_ciphertext_and_auth_tag() {
        let encrypted = encrypt("correct horse battery", b"plain data").unwrap();
        let header = MAGIC.len() + SALT_LEN + NONCE_LEN;

        let mut ciphertext = encrypted.clone();
        ciphertext[header] ^= 0x01;
        assert!(decrypt("correct horse battery", &ciphertext).is_err());

        let mut tag = encrypted.clone();
        let last = tag.len() - 1;
        tag[last] ^= 0x01;
        assert!(decrypt("correct horse battery", &tag).is_err());
    }

    #[test]
    fn rejects_files_with_foreign_magic() {
        let mut data = encrypt("correct horse battery", b"data").unwrap();
        data[0] = b'X';
        let error = decrypt("correct horse battery", &data).unwrap_err();
        assert_eq!(error, "not a sonarium backup");
    }

    #[test]
    fn restore_rejects_a_truncated_archive_without_writing() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("settings.json"), b"existing").unwrap();

        let archive = zip_from(&[("a.json", b"alpha"), ("b.json", b"bravo")]);
        let truncated = &archive[..archive.len() / 2];

        assert!(restore_archive(root.path(), truncated).is_err());
        assert_eq!(
            fs::read(root.path().join("settings.json")).unwrap(),
            b"existing"
        );
        assert!(!root.path().join("a.json").exists());
    }

    #[test]
    fn restore_rejects_a_corrupt_entry_without_partial_state() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("settings.json"), b"existing").unwrap();

        // "a.json" decodes fine; "b.json" has a flipped byte and must fail its
        // CRC check. Nothing may be written if any entry is corrupt.
        let mut archive = zip_from(&[("a.json", b"alpha"), ("b.json", b"bravo")]);
        let needle = b"bravo";
        let position = archive
            .windows(needle.len())
            .position(|window| window == &needle[..])
            .expect("stored payload not found");
        archive[position] ^= 0xff;

        assert!(restore_archive(root.path(), &archive).is_err());
        assert_eq!(
            fs::read(root.path().join("settings.json")).unwrap(),
            b"existing"
        );
        assert!(!root.path().join("a.json").exists());
        assert!(!root.path().join("b.json").exists());
    }

    #[test]
    fn restore_rejects_path_traversal_entries_without_writing() {
        let base = tempfile::tempdir().unwrap();
        let root = base.path().join("app");
        fs::create_dir_all(&root).unwrap();

        let archive = zip_from(&[("settings.json", b"ok"), ("../escape.json", b"pwned")]);

        assert!(restore_archive(&root, &archive).is_err());
        assert!(!root.join("settings.json").exists());
        assert!(!base.path().join("escape.json").exists());
    }

    #[test]
    fn restore_rejects_an_empty_archive() {
        let root = tempfile::tempdir().unwrap();
        let archive = zip_from(&[]);

        let error = restore_archive(root.path(), &archive).unwrap_err();
        assert_eq!(error, "backup archive contains no files");
    }

    #[test]
    fn restore_rejects_an_archive_without_restorable_files() {
        // The format has no manifest. The guard is that at least one allowed
        // settings/playlist/database file has to be present.
        let root = tempfile::tempdir().unwrap();
        let archive = zip_from(&[("README.txt", b"not a backup")]);

        assert!(restore_archive(root.path(), &archive).is_err());
        assert!(!root.path().join("README.txt").exists());
    }

    #[test]
    fn restore_ignores_explicit_directory_entries() {
        let root = tempfile::tempdir().unwrap();
        let archive = zip_from(&[("playlists/", b""), ("playlists/index.json", b"{\"p\":1}")]);

        let info = restore_archive(root.path(), &archive).unwrap();

        assert_eq!(info.files, 1);
        assert_eq!(
            fs::read(root.path().join("playlists/index.json")).unwrap(),
            b"{\"p\":1}"
        );
    }
}
