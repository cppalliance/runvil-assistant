//! Prepare desktop resources for the system webview.

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "save_text_copy",
            "pick_project_folder",
            "quit_assistant",
        ]),
    ))
    .expect("prepare desktop resources and command permissions");
}
