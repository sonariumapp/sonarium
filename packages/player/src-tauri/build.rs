fn main() {
    let attributes = tauri_build::Attributes::new()
        .plugin(
            "sonarium-youtube",
            tauri_build::InlinedPlugin::new()
                .commands(&["search", "get_stream", "get_playlist"])
                .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
        )
        .plugin(
            "sonarium-monochrome",
            tauri_build::InlinedPlugin::new()
                .commands(&["ensure_session", "set_challenge_theme", "search", "get_stream", "report"])
                .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
        );
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
