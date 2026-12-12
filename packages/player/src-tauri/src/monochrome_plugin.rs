//! Thin Rust bridge for the Android-only `sonarium-monochrome` plugin.
//!
//! The API and Turnstile session work lives in the Kotlin plugin
//! (`com.sonarium.app.SonariumMonochromePlugin`). Tauri routes plugin calls
//! through Rust, so this module only forwards the command payloads to the
//! Kotlin side and returns its JSON response unchanged.

use serde_json::Value;
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
pub struct Monochrome<R: Runtime>(PluginHandle<R>);

#[tauri::command]
async fn ensure_session<R: Runtime>(app: tauri::AppHandle<R>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Monochrome<R>>();
        plugin
            .0
            .run_mobile_plugin_async("ensureSession", serde_json::json!({}))
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("sonarium-monochrome is only available on Android".to_string())
    }
}

#[tauri::command]
async fn search<R: Runtime>(
    app: tauri::AppHandle<R>,
    query: String,
    max_results: Option<u32>,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Monochrome<R>>();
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
        Err("sonarium-monochrome is only available on Android".to_string())
    }
}

#[tauri::command]
async fn get_stream<R: Runtime>(
    app: tauri::AppHandle<R>,
    track_id: Option<String>,
    url: Option<String>,
    exclude: Option<Vec<String>>,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Monochrome<R>>();
        plugin
            .0
            .run_mobile_plugin_async(
                "getStream",
                serde_json::json!({
                    "trackId": track_id,
                    "url": url,
                    "exclude": exclude.unwrap_or_default(),
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, track_id, url, exclude);
        Err("sonarium-monochrome is only available on Android".to_string())
    }
}

#[tauri::command]
async fn report<R: Runtime>(
    app: tauri::AppHandle<R>,
    track_id: String,
    source: String,
    ok: bool,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        crate::offline::check_network()?;
        let plugin = app.state::<Monochrome<R>>();
        plugin
            .0
            .run_mobile_plugin_async(
                "report",
                serde_json::json!({
                    "trackId": track_id,
                    "source": source,
                    "ok": ok,
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, track_id, source, ok);
        Err("sonarium-monochrome is only available on Android".to_string())
    }
}

#[tauri::command]
async fn set_challenge_theme<R: Runtime>(
    app: tauri::AppHandle<R>,
    background: Option<String>,
    foreground: Option<String>,
    muted: Option<String>,
    border: Option<String>,
    button_background: Option<String>,
    button_foreground: Option<String>,
) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        let plugin = app.state::<Monochrome<R>>();
        plugin
            .0
            .run_mobile_plugin_async(
                "setChallengeTheme",
                serde_json::json!({
                    "background": background,
                    "foreground": foreground,
                    "muted": muted,
                    "border": border,
                    "buttonBackground": button_background,
                    "buttonForeground": button_foreground,
                }),
            )
            .await
            .map_err(|error| error.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (
            app,
            background,
            foreground,
            muted,
            border,
            button_background,
            button_foreground,
        );
        Err("sonarium-monochrome is only available on Android".to_string())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("sonarium-monochrome")
        .invoke_handler(tauri::generate_handler![
            ensure_session,
            set_challenge_theme,
            search,
            get_stream,
            report
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;

                let handle =
                    api.register_android_plugin("com.sonarium.app", "SonariumMonochromePlugin")?;
                app.manage(Monochrome(handle));
            }

            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }

            Ok(())
        })
        .build()
}
