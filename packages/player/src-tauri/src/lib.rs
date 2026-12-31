pub mod adblock;
pub mod backup;
pub mod bridge;
pub mod commands;
pub mod db;
pub mod discord_presence;
pub mod history;
pub mod http;
pub mod http_api;
pub mod logging;
pub mod monochrome_plugin;
pub mod net;
pub mod offline;
pub mod pagination;
pub mod privacy;
pub mod registry_sign;
mod setup;
pub mod storage;
pub mod stream_server;
pub mod ytdlp;
pub mod youtube_plugin;

fn is_allowed_app_navigation(url: &url::Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => {
            if url.host_str() == Some("tauri.localhost") {
                return true;
            }
            cfg!(debug_assertions)
                && url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost") | Some("127.0.0.1") | Some("10.0.2.2"))
                && url.port() == Some(5173)
        }
        "about" => url.as_str() == "about:blank",
        _ => false,
    }
}

fn navigation_guard_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("sonarium-navigation-guard")
        .on_navigation(|_webview, url| is_allowed_app_navigation(url))
        .build()
}

fn specta_builder() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new().commands(tauri_specta::collect_commands![
        backup::backup_create,
        backup::backup_restore,
        backup::backup_create_portable,
        backup::backup_restore_portable,
        backup::backup_snapshot_create,
        backup::backup_snapshot_restore_if_needed,
        backup::backup_snapshot_restore_last,
        commands::copy_dir_recursive,
        commands::extract_zip,
        commands::download_file,
        commands::cancel_download,
        commands::free_space,
        commands::sha256_file,
        http::http_fetch,
        offline::set_strict_offline,
        privacy::set_media_shield,
        registry_sign::verify_registry_signature,
        ytdlp::ytdlp_search,
        ytdlp::ytdlp_get_stream,
        ytdlp::ytdlp_get_playlist,
        logging::get_startup_logs,
        http_api::http_api_start,
        http_api::http_api_stop,
        http_api::http_api_clear_tokens,
        stream_server::stream_server_port,
        stream_server::stream_server_token,
        bridge::bridge_respond,
        bridge::bridge_notify,
        history::commands::history_record_event,
        history::commands::history_fetch,
        history::commands::history_delete_range,
        history::commands::history_hourly_listening_time,
        history::commands::history_daily_listening_time,
        history::commands::history_first_play_at,
        history::commands::history_top_artists,
        history::commands::history_top_albums,
        history::commands::history_top_tracks,
        history::commands::history_prune_before,
        history::commands::history_take_recovery_notice,
        storage::storage_breakdown,
        storage::storage_clear_cache,
    ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let specta_builder = specta_builder();

    tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(navigation_guard_plugin())
        .plugin(youtube_plugin::init())
        .plugin(monochrome_plugin::init())
        .plugin(discord_presence::init())
        .plugin(setup::log_plugin())
        .invoke_handler(specta_builder.invoke_handler())
        .manage(commands::DownloadRegistry::default())
        .setup(move |app| {
            use tauri::Manager;
            if let Ok(root) = app.path().app_data_dir() {
                let swept = storage::sweep_stale_temp_files(&root);
                if swept.removed_files > 0 {
                    log::info!(
                        "[storage] Swept {} stale temp files ({} bytes)",
                        swept.removed_files,
                        swept.removed_bytes
                    );
                }
            }
            offline::sync_from_settings(app.handle());
            privacy::sync_from_settings(app.handle());
            logging::mark_startup_complete();
            bridge::init_bridge(app.handle().clone());
            // Sonarium Jam is opt-in on every platform; the server only binds
            // when the user enables it in settings.
            http_api::init_http_api(app.handle().clone());
            stream_server::init_stream_server(app.handle().clone());
            history::init_history(app.handle().clone());
            Ok(())
        })
        .run(context)
        .expect("error while running tauri application");
}
