use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{command, AppHandle, Manager};

/// Setting key written by the JS settings store.
pub const MEDIA_SHIELD_SETTING_KEY: &str = "core.privacy.mediaShield";

/// Privacy shield is on by default: secure and private by default, and the
/// user can turn it off to show track details on lock screen/car/bluetooth.
pub const MEDIA_SHIELD_DEFAULT: bool = true;

static MEDIA_SHIELD: AtomicBool = AtomicBool::new(MEDIA_SHIELD_DEFAULT);

pub fn is_media_shield_enabled() -> bool {
    MEDIA_SHIELD.load(Ordering::SeqCst)
}

pub fn set_media_shield_enabled(enabled: bool) {
    MEDIA_SHIELD.store(enabled, Ordering::SeqCst);
}

/// The Android media service reads the shield flag through JNI so it can hide
/// track metadata from media session/notification/widget/library surfaces.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_com_sonarium_app_SonariumNative_isMediaShield(
    _env: *mut std::ffi::c_void,
    _class: *mut std::ffi::c_void,
) -> u8 {
    u8::from(is_media_shield_enabled())
}

#[command]
#[specta::specta]
pub fn set_media_shield(enabled: bool) {
    set_media_shield_enabled(enabled);
    log::info!(
        "[privacy] media shield {}",
        if enabled { "enabled" } else { "disabled" }
    );
}

/// Read the persisted JS setting at startup so an app restart (including a
/// headless Android media service start) enforces the shield before the
/// frontend calls `set_media_shield`.
pub fn sync_from_settings(app_handle: &AppHandle) {
    let path = match app_handle.path().app_data_dir() {
        Ok(dir) => dir.join("settings.json"),
        Err(error) => {
            log::warn!("[privacy] Failed to resolve app data dir: {error}");
            set_media_shield_enabled(MEDIA_SHIELD_DEFAULT);
            return;
        }
    };

    let enabled = persisted_media_shield(&path).unwrap_or(MEDIA_SHIELD_DEFAULT);
    set_media_shield_enabled(enabled);
    log::info!(
        "[privacy] media shield {} from persisted settings",
        if enabled { "enabled" } else { "disabled" }
    );
}

fn persisted_media_shield(path: &Path) -> Option<bool> {
    let contents = std::fs::read_to_string(path).ok()?;
    let json: serde_json::Value = serde_json::from_str(&contents).ok()?;
    json.get(MEDIA_SHIELD_SETTING_KEY)
        .and_then(|value| value.as_bool())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_persisted_setting() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");

        std::fs::write(&path, r#"{"core.privacy.mediaShield":true,"other":1}"#).unwrap();
        assert_eq!(persisted_media_shield(&path), Some(true));

        std::fs::write(&path, r#"{"core.privacy.mediaShield":false}"#).unwrap();
        assert_eq!(persisted_media_shield(&path), Some(false));

        std::fs::write(&path, r#"{"other":1}"#).unwrap();
        assert_eq!(persisted_media_shield(&path), None);

        std::fs::write(&path, "not json").unwrap();
        assert_eq!(persisted_media_shield(&path), None);
    }

    #[test]
    fn defaults_to_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("missing.json");
        assert_eq!(persisted_media_shield(&path), None);
        assert!(MEDIA_SHIELD_DEFAULT);
    }

    #[test]
    fn process_flag_round_trips() {
        set_media_shield_enabled(false);
        assert!(!is_media_shield_enabled());
        set_media_shield_enabled(true);
        assert!(is_media_shield_enabled());
    }
}
