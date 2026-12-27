//! Open the local chat window and stop the embedded server on exit.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::error::Error;
use std::process::ExitCode;
use std::time::Duration;

use assistant_server::Server;
use tauri::{WebviewUrl, WebviewWindowBuilder, async_runtime};
use tokio::sync::oneshot;

fn main() -> ExitCode {
    if let Err(error) = launch() {
        rfd::MessageDialog::new()
            .set_title("Runvil Assistant")
            .set_level(rfd::MessageLevel::Error)
            .set_description(format!("Could not open Runvil Assistant.\n\n{error}\n\nClose this message and try launching again."))
            .show();
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

fn launch() -> Result<(), Box<dyn Error>> {
    let server = async_runtime::block_on(Server::bind())?;
    let url = tauri::Url::parse(&server.origin())?;
    let (stop, stopped) = oneshot::channel();
    let serving = async_runtime::spawn(server.serve(async move {
        let _ = stopped.await;
    }));

    let app = tauri::Builder::default().build(tauri::generate_context!())?;
    let window = WebviewWindowBuilder::new(&app, "main", WebviewUrl::External(url.clone()))
        .title("Runvil Assistant")
        .inner_size(1160.0, 800.0)
        .min_inner_size(380.0, 360.0)
        .on_navigation(move |target| target.origin() == url.origin())
        .build();

    if window.is_ok() {
        app.run_return(|_, _| {});
    }
    let _ = stop.send(());
    async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(3), serving).await
    })???;
    window?;
    Ok(())
}
