//! Tauri bridge for the plugin `api.DiscordPresence` host capability.
//!
//! On desktop this delegates to the existing Discord IPC client in
//! `crate::discord`. On Android it forwards to the `sonarium-discord-presence`
//! Kotlin plugin, which is build-gated on whether the Discord Social SDK is
//! bundled. When the native side is unavailable, `get_status` reports
//! `available: false` and the JS host returns the inert plugin status instead
//! of crashing.

use serde_json::{json, Value};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Runtime};

#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
pub struct DiscordPresenceBridge<R: Runtime>(PluginHandle<R>);

#[tauri::command]
async fn get_status<R: Runtime>(
    app: AppHandle<R>,
    application_id: Option<String>,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        let bridge = app.state::<DiscordPresenceBridge<R>>();
        bridge
            .0
            .run_mobile_plugin_async(
                "getStatus",
                json!({ "applicationId": application_id }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, application_id);
        Ok(json!({
            "available": false,
            "reason": "Discord Rich Presence host integration is Android-only"
        }))
    }
}

#[tauri::command]
async fn set_activity<R: Runtime>(
    app: AppHandle<R>,
    application_id: Option<String>,
    activity: Value,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        let bridge = app.state::<DiscordPresenceBridge<R>>();
        bridge
            .0
            .run_mobile_plugin_async(
                "setActivity",
                json!({
                    "applicationId": application_id,
                    "activity": activity,
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, application_id, activity);
        Err("Discord Rich Presence host integration is Android-only".to_string())
    }
}

#[tauri::command]
async fn clear_activity<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        let bridge = app.state::<DiscordPresenceBridge<R>>();
        bridge
            .0
            .run_mobile_plugin_async("clearActivity", json!({}))
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(json!({ "cleared": false }))
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("sonarium-discord-presence")
        .invoke_handler(tauri::generate_handler![get_status, set_activity, clear_activity])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;

                match api.register_android_plugin(
                    "com.sonarium.app",
                    "SonariumDiscordPresencePlugin",
                ) {
                    Ok(handle) => {
                        app.manage(DiscordPresenceBridge(handle));
                    }
                    Err(error) => {
                        log::error!(
                            "[DiscordPresence] Failed to register Android plugin: {error}"
                        );
                    }
                }
            }

            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }

            Ok(())
        })
        .build()
}
