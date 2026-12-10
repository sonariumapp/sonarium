fn main() {
    let attributes = tauri_build::Attributes::new().plugin(
        "sonarium-youtube",
        tauri_build::InlinedPlugin::new()
            .commands(&["search", "get_stream"])
            .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
    );
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
