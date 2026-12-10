//! Thin Rust bridge for the Android-only `sonarium-youtube` plugin.
//!
//! The real extraction work lives in the Kotlin plugin
//! (`com.sonarium.app.SonariumYoutubePlugin`). Tauri routes plugin calls through
//! Rust, so this module only forwards the command payloads to the Kotlin side
//! and returns its JSON response unchanged.

use serde_json::Value;
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
pub struct Youtube<R: Runtime>(PluginHandle<R>);

#[tauri::command]
pub async fn search<R: Runtime>(
    app: tauri::AppHandle<R>,
    query: String,
    max_results: Option<u32>,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Youtube<R>>();
        plugin
            .0
            .run_mobile_plugin_async(
                "search",
                serde_json::json!({
                    "query": query,
                    "maxResults": max_results.unwrap_or(10),
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, query, max_results);
        Err("sonarium-youtube is only available on Android".to_string())
    }
}

#[tauri::command]
pub async fn get_stream<R: Runtime>(
    app: tauri::AppHandle<R>,
    url: Option<String>,
    video_id: Option<String>,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Youtube<R>>();
        plugin
            .0
            .run_mobile_plugin_async(
                "getStream",
                serde_json::json!({
                    "url": url,
                    "videoId": video_id,
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, url, video_id);
        Err("sonarium-youtube is only available on Android".to_string())
    }
}

#[tauri::command]
pub async fn get_playlist<R: Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Youtube<R>>();
        plugin
            .0
            .run_mobile_plugin_async(
                "getPlaylist",
                serde_json::json!({
                    "url": url,
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, url);
        Err("sonarium-youtube is only available on Android".to_string())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("sonarium-youtube")
        .invoke_handler(tauri::generate_handler![search, get_stream, get_playlist])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;

                let handle = api
                    .register_android_plugin("com.sonarium.app", "SonariumYoutubePlugin")?;
                app.manage(Youtube(handle));
            }

            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }

            Ok(())
        })
        .build()
}
