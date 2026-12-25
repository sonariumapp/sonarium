pub mod adblock;
pub mod bridge;
pub mod backup;
pub mod commands;
pub mod db;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod discord;
pub mod discord_presence;
pub mod history;
pub mod http;
pub mod http_api;
pub mod logging;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod media_controls;
pub mod monochrome_plugin;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod mpd;
pub mod net;
pub mod offline;
pub mod pagination;
pub mod profile;
pub mod registry_sign;
mod setup;
pub mod storage;
pub mod stream_server;
#[cfg(windows)]
mod win_mixer;
pub mod ytdlp;
pub mod ytdlp_setup;
pub mod ytdlp_verify;
pub mod youtube_plugin;

// Maximizes the window when running as a non-steam app in steam
#[cfg(target_os = "linux")]
fn maximize_for_gamescope(app: &tauri::App) {
    use tauri::Manager;

    let is_gamescope = std::env::var("GAMESCOPE_WAYLAND_DISPLAY").is_ok()
        || std::env::var("SteamDeck").map_or(false, |v| v == "1");

    if is_gamescope {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.maximize();
        }
    }
}

#[cfg(all(debug_assertions, not(any(target_os = "android", target_os = "ios"))))]
fn typescript_export_config() -> specta_typescript::Typescript {
    specta_typescript::Typescript::default().header("/* eslint-disable */")
}

macro_rules! specta_commands {
    ($($desktop:tt)*) => {
        tauri_specta::Builder::<tauri::Wry>::new().commands(
            tauri_specta::collect_commands![
                backup::backup_create,
                backup::backup_restore,
                commands::is_flatpak,
                commands::copy_dir_recursive,
                commands::extract_zip,
                commands::download_file,
                commands::cancel_download,
                commands::free_space,
                commands::sha256_file,
                http::http_fetch,
                offline::set_strict_offline,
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
                ytdlp_setup::ytdlp_ensure_installed,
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
                $($desktop)*
            ],
        )
    };
}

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
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        specta_commands!(
            mpd::mpd_start,
            mpd::mpd_stop,
            discord::discord_connect,
            discord::discord_disconnect,
            discord::discord_set_activity,
            discord::discord_clear_activity
        )
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        specta_commands!()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = fix_path_env::fix();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let profile = profile::parse_profile(std::env::args()).unwrap_or_else(|message| {
        eprintln!("{message}");
        std::process::exit(1);
    });
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let profile: Option<String> = None;

    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let default_identifier = context.config().identifier.clone();
    if let Some(name) = &profile {
        context.config_mut().identifier = profile::profile_identifier(&default_identifier, name);
    }

    let specta_builder = specta_builder();

    #[cfg(all(debug_assertions, not(any(target_os = "android", target_os = "ios"))))]
    specta_builder
        .export(
            typescript_export_config(),
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../src/services/tauri/bindings.ts"
            ),
        )
        .expect("failed to export typescript bindings");

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_upload::init())
        .plugin(navigation_guard_plugin())
        .plugin(youtube_plugin::init())
        .plugin(monochrome_plugin::init())
        .plugin(discord_presence::init())
        .plugin(setup::log_plugin());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(
                tauri_plugin_window_state::StateFlags::all()
                    .difference(tauri_plugin_window_state::StateFlags::VISIBLE),
            )
            .build(),
    );

    builder
        .invoke_handler(specta_builder.invoke_handler())
        .manage(profile::DefaultIdentifier(default_identifier))
        .manage(commands::DownloadRegistry::default())
        .setup(move |app| {
            use tauri::Manager;
            if let Some(name) = &profile {
                log::info!("Using profile {name}");
            }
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
            logging::mark_startup_complete();
            bridge::init_bridge(app.handle().clone());
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            media_controls::init_media_controls(app.handle().clone());
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            mpd::init_mpd(app.handle().clone());
            // Sonarium Jam is opt-in on every platform; the server only binds
            // when the user enables it in settings.
            http_api::init_http_api(app.handle().clone());
            stream_server::init_stream_server(app.handle().clone());
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            discord::init_discord(app.handle().clone());
            history::init_history(app.handle().clone());

            #[cfg(windows)]
            win_mixer::init_win_mixer(app.handle().clone());

            #[cfg(target_os = "linux")]
            maximize_for_gamescope(app);

            Ok(())
        })
        .run(context)
        .expect("error while running tauri application");
}
