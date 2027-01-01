//! Headless non-interactive `rv-assistant exec` and `exec resume` dispatcher.

mod cli;
mod client;
mod discovery;
mod events;

use std::ffi::OsString;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use assistant_server::Server;
use tokio::sync::oneshot;

use self::cli::{Action, ExecRequest, ThreadTarget, help_text, parse_exec_args, resolve_prompt};
use self::client::{TurnOutcome, TurnSpec, connect_and_handshake, drive_turn, resolve_model};
use self::discovery::{
    ensure_project_registered_in_profile, find_registered_project_id, read_discovery,
    validate_project_dir,
};
use self::events::{OutputMode, OutputSink, write_last_message_atomic};

const APP_IDENTIFIER: &str = "com.runvil.assistant";
const DATA_DIR_ENV: &str = "RUNVIL_ASSISTANT_DATA_DIR";
const SERVER_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(5);
const EXIT_USAGE: u8 = 2;
const EXIT_INTERRUPTED: u8 = 130;

/// Inspect leading CLI arguments and handle `rv-assistant exec ...` before
/// booting Tauri or the desktop webview. Returns `None` for non-`exec` invocations.
pub(crate) fn try_run(args: impl IntoIterator<Item = OsString>) -> Option<ExitCode> {
    let mut iter = args.into_iter();
    let first = iter.next()?;
    if first.to_str() != Some("exec") {
        return None;
    }
    Some(run_exec(iter))
}

fn run_exec(args: impl IntoIterator<Item = OsString>) -> ExitCode {
    let action = match parse_exec_args(args) {
        Ok(action) => action,
        Err(err) => {
            write_stderr(&format!(
                "error: {err}\nRun `rv-assistant exec --help` for usage."
            ));
            return ExitCode::from(EXIT_USAGE);
        }
    };

    match action {
        Action::Help(topic) => {
            let mut stdout = io::stdout().lock();
            if stdout.write_all(help_text(topic).as_bytes()).is_err() || stdout.flush().is_err() {
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Action::Run(request) => execute_request(request),
    }
}

fn execute_request(request: ExecRequest) -> ExitCode {
    let mode = if request.json {
        OutputMode::Jsonl
    } else {
        OutputMode::Plain
    };
    let mut stdout = io::stdout().lock();
    let mut stderr = io::stderr().lock();
    let mut sink = OutputSink::new(mode, &mut stdout, &mut stderr);

    let prompt = match resolve_prompt(request.prompt) {
        Ok(text) => text,
        Err(err) => {
            sink.emit_error(&err.to_string());
            return ExitCode::from(EXIT_USAGE);
        }
    };

    let canonical_cd = match request.cd.as_deref().map(validate_project_dir).transpose() {
        Ok(path) => path,
        Err(err) => {
            sink.emit_error(&format!("invalid --cd directory: {err}"));
            return ExitCode::from(EXIT_USAGE);
        }
    };

    let data_dir = match resolve_data_dir(std::env::var_os(DATA_DIR_ENV).map(PathBuf::from)) {
        Ok(dir) => dir,
        Err(msg) => {
            sink.emit_error(&msg);
            return ExitCode::from(EXIT_USAGE);
        }
    };

    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(err) => {
            sink.emit_error(&format!("could not start async runtime: {err}"));
            return ExitCode::FAILURE;
        }
    };

    runtime.block_on(run_turn_async(
        &data_dir,
        &request.target,
        canonical_cd.as_deref(),
        request.model.as_deref(),
        request.output_last_message.as_deref(),
        &prompt,
        &mut sink,
    ))
}

struct InProcessServer {
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<io::Result<()>>,
}

impl InProcessServer {
    async fn shutdown(self) -> Result<(), String> {
        let _ = self.stop.send(());
        let joined = tokio::time::timeout(SERVER_SHUTDOWN_TIMEOUT, self.task)
            .await
            .map_err(|_| "timed out shutting down in-process assistant server".to_owned())?
            .map_err(|err| format!("in-process assistant server task failed: {err}"))?;
        joined.map_err(|err| format!("in-process assistant server shutdown failed: {err}"))
    }
}

async fn run_turn_async(
    data_dir: &Path,
    target: &ThreadTarget,
    canonical_cd: Option<&Path>,
    explicit_model: Option<&str>,
    output_last_message: Option<&Path>,
    prompt: &str,
    sink: &mut OutputSink<'_>,
) -> ExitCode {
    let need_history = !matches!(target, ThreadTarget::New);
    // Capture journal modification times before opening an in-process server so
    // cold recovery reads cannot skew `--last` recency ordering.
    let pre_open_mtimes = if matches!(target, ThreadTarget::ResumeLast) {
        client::snapshot_thread_mtimes(data_dir)
    } else {
        std::collections::HashMap::new()
    };

    // 1. Prefer attaching to a live `rv-assistant` loopback server if present.
    let mut attached_live = false;
    let mut in_process: Option<InProcessServer> = None;
    let mut session = None;

    if let Some(live) = read_discovery(data_dir)
        && let Ok(connected) = connect_and_handshake(&live.origin, &live.token, need_history).await
    {
        attached_live = true;
        session = Some(connected);
    }

    // 2. Otherwise start `assistant-server` in-process for this turn.
    let pre_registered_project = if attached_live {
        None
    } else if let Some(cd) = canonical_cd {
        match ensure_project_registered_in_profile(data_dir, cd) {
            Ok(id) => Some(id),
            Err(err) => {
                sink.emit_error(&format!("could not register project directory: {err}"));
                return ExitCode::FAILURE;
            }
        }
    } else {
        None
    };

    let mut session = if let Some(connected) = session {
        connected
    } else {
        let server = match Server::open(data_dir).await {
            Ok(server) => server,
            Err(err) => {
                sink.emit_error(&format!("could not open Runvil Assistant profile: {err}"));
                return ExitCode::FAILURE;
            }
        };
        let origin = server.origin();
        let token = server.window_token();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));
        let spawned = InProcessServer { stop, task };
        match connect_and_handshake(&origin, &token, need_history).await {
            Ok(connected) => {
                in_process = Some(spawned);
                connected
            }
            Err(err) => {
                let _ = spawned.shutdown().await;
                sink.emit_error(&err);
                return ExitCode::FAILURE;
            }
        }
    };

    let code = execute_connected_turn(
        data_dir,
        target,
        &pre_open_mtimes,
        canonical_cd,
        pre_registered_project.as_deref(),
        attached_live,
        explicit_model,
        output_last_message,
        prompt,
        &mut session,
        sink,
    )
    .await;

    if let Some(server) = in_process
        && let Err(err) = server.shutdown().await
    {
        sink.emit_error(&err);
        if code == ExitCode::SUCCESS {
            return ExitCode::FAILURE;
        }
    }

    code
}

#[expect(
    clippy::too_many_arguments,
    reason = "keeps live-attach and in-process turn execution unified in one helper"
)]
async fn execute_connected_turn(
    data_dir: &Path,
    target: &ThreadTarget,
    pre_open_mtimes: &std::collections::HashMap<String, std::time::SystemTime>,
    canonical_cd: Option<&Path>,
    pre_registered_project: Option<&str>,
    attached_live: bool,
    explicit_model: Option<&str>,
    output_last_message: Option<&Path>,
    prompt: &str,
    session: &mut client::ConnectedSession,
    sink: &mut OutputSink<'_>,
) -> ExitCode {
    let (thread_id, resumed, inherited) =
        match client::resolve_target_thread(target, session, data_dir, pre_open_mtimes) {
            Ok(resolved) => resolved,
            Err(err) => {
                sink.emit_error(&err);
                return ExitCode::FAILURE;
            }
        };

    let model = match resolve_model(
        explicit_model,
        inherited.model.as_deref(),
        &session.saved_models,
    ) {
        Ok(model) => model,
        Err(err) => {
            sink.emit_error(&err);
            return ExitCode::FAILURE;
        }
    };

    let project = match resolve_project_id(
        data_dir,
        canonical_cd,
        pre_registered_project,
        inherited.project.as_deref(),
        attached_live,
        session,
    ) {
        Ok(project) => project,
        Err(err) => {
            sink.emit_error(&err);
            return ExitCode::FAILURE;
        }
    };

    let spec = TurnSpec {
        thread_id: &thread_id,
        resumed,
        model: &model,
        project: project.as_deref(),
        prompt,
    };

    match drive_turn(&mut session.socket, &spec, sink).await {
        TurnOutcome::Completed(answer) => {
            if let Some(path) = output_last_message
                && let Err(err) = write_last_message_atomic(path, &answer)
            {
                sink.emit_error(&format!(
                    "could not write --output-last-message file: {err}"
                ));
                return ExitCode::FAILURE;
            }
            if let Err(err) = sink.emit_final_plain(&answer) {
                sink.stderr_line(&format!("error: could not write stdout: {err}"));
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        TurnOutcome::Failed(message) => {
            sink.emit_error(&message);
            ExitCode::FAILURE
        }
        TurnOutcome::Interrupted => {
            sink.emit_error("turn interrupted");
            ExitCode::from(EXIT_INTERRUPTED)
        }
    }
}

fn resolve_project_id(
    data_dir: &Path,
    canonical_cd: Option<&Path>,
    pre_registered_project: Option<&str>,
    inherited_project: Option<&str>,
    attached_live: bool,
    session: &client::ConnectedSession,
) -> Result<Option<String>, String> {
    if let Some(id) = pre_registered_project {
        if session.projects.contains(id) {
            return Ok(Some(id.to_owned()));
        }
        return Err("Registered project directory was not available on the server.".to_owned());
    }
    if let Some(cd) = canonical_cd {
        if let Some(id) = find_registered_project_id(data_dir, cd)
            && session.projects.contains(&id)
        {
            return Ok(Some(id));
        }
        if attached_live {
            return Err(
                "The requested --cd directory is not registered in the running Runvil Assistant instance. Add the folder in Runvil Assistant or run against an isolated profile."
                    .to_owned(),
            );
        }
        return Err("Could not resolve project directory on the server.".to_owned());
    }
    if let Some(id) = inherited_project
        && session.projects.contains(id)
    {
        return Ok(Some(id.to_owned()));
    }
    Ok(None)
}

/// Resolve profile directory using `RUNVIL_ASSISTANT_DATA_DIR` (requiring an
/// absolute path when set) or the platform local data directory without
/// booting Tauri.
fn resolve_data_dir(requested: Option<PathBuf>) -> Result<PathBuf, String> {
    match requested {
        Some(dir) if dir.is_absolute() => Ok(dir),
        Some(_) => Err(format!(
            "{DATA_DIR_ENV} must be an absolute directory path."
        )),
        None => default_local_data_dir().ok_or_else(|| {
            "Application storage path is unavailable. Set RUNVIL_ASSISTANT_DATA_DIR to an absolute path."
                .to_owned()
        }),
    }
}

fn default_local_data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            return Some(local.join(APP_IDENTIFIER));
        }
        std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|home| home.join("AppData").join("Local").join(APP_IDENTIFIER))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|home| {
                home.join("Library")
                    .join("Application Support")
                    .join(APP_IDENTIFIER)
            })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            return Some(xdg.join(APP_IDENTIFIER));
        }
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|home| home.join(".local").join("share").join(APP_IDENTIFIER))
    }
}

fn write_stderr(message: &str) {
    let mut stderr = io::stderr().lock();
    let _ = writeln!(stderr, "{message}");
    let _ = stderr.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn try_run_ignores_non_exec_invocations() {
        assert!(try_run(Vec::<OsString>::new()).is_none());
        assert!(try_run([OsString::from("--background")]).is_none());
        assert!(try_run([OsString::from("status")]).is_none());
        assert!(try_run([OsString::from("stop")]).is_none());
    }

    #[test]
    fn resolve_data_dir_rejects_relative_and_empty_overrides() {
        let abs = std::env::current_dir().unwrap().join("profile");
        assert_eq!(resolve_data_dir(Some(abs.clone())).unwrap(), abs);
        for bad in ["", "relative", "./profile", "../profile"] {
            assert!(
                resolve_data_dir(Some(PathBuf::from(bad))).is_err(),
                "expected rejection for {bad:?}"
            );
        }
    }
}
