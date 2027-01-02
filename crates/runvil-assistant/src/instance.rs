//! Single-instance discovery (`assistant.json`), loopback CLI control
//! (`status`, `stop`, focus activation), CLI flag parsing, and idle auto-exit.

use std::ffi::OsStr;
use std::fmt::{self, Write as _};
use std::fs;
use std::io::{self, Write as _};
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::time;

const INSTANCE_FILE: &str = "assistant.json";
const APP_IDENTIFIER: &str = "com.runvil.assistant";
const MAX_RESPONSE_BYTES: usize = 64 * 1024;
const HTTP_TIMEOUT: Duration = Duration::from_secs(2);
const STOP_TIMEOUT: Duration = Duration::from_secs(5);
const STOP_POLL_INTERVAL: Duration = Duration::from_millis(50);

/// Loopback discovery payload persisted atomically to `<data_dir>/assistant.json`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct InstanceInfo {
    pub(crate) port: u16,
    pub(crate) pid: u32,
    #[serde(default)]
    pub(crate) process_start_time: Option<u64>,
    pub(crate) origin: String,
    pub(crate) token: String,
}

pub(crate) fn process_start_time(id: u32) -> Option<u64> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System};
    if id == 0 {
        return None;
    }
    let pid = Pid::from_u32(id);
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing(),
    );
    let process = system.process(pid)?;
    (process.status() != ProcessStatus::Zombie && process.start_time() > 0)
        .then(|| process.start_time())
}

impl InstanceInfo {
    fn is_current(&self) -> bool {
        self.process_start_time.is_some() && self.process_start_time == process_start_time(self.pid)
    }
}

impl fmt::Debug for InstanceInfo {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InstanceInfo")
            .field("port", &self.port)
            .field("pid", &self.pid)
            .field("process_start_time", &self.process_start_time)
            .field("origin", &self.origin)
            .field("token", &"[REDACTED]")
            .finish()
    }
}

/// Response body returned by `GET /health`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(crate) struct HealthStatus {
    pub(crate) status: String,
    pub(crate) pid: u32,
    pub(crate) active_turns: u64,
    pub(crate) port: u16,
}

/// RAII guard for `<data_dir>/assistant.json` with PID-guarded removal on drop.
pub(crate) struct InstanceFile {
    path: PathBuf,
    owner: InstanceInfo,
}

impl InstanceFile {
    /// Atomically write `<data_dir>/assistant.json` with owner-only Unix permissions.
    pub(crate) fn write(data_dir: &Path, info: &InstanceInfo) -> io::Result<Self> {
        fs::create_dir_all(data_dir)?;
        let mut temp = NamedTempFile::new_in(data_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            temp.as_file()
                .set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        serde_json::to_writer(&mut temp, info)?;
        temp.flush()?;
        temp.as_file().sync_all()?;
        let path = data_dir.join(INSTANCE_FILE);
        persist_atomic(temp, &path)?;
        Ok(Self {
            path,
            owner: info.clone(),
        })
    }
}

impl Drop for InstanceFile {
    fn drop(&mut self) {
        let _ = remove_if_owner(&self.path, &self.owner);
    }
}

fn persist_atomic(mut file: NamedTempFile, path: &Path) -> io::Result<()> {
    let mut delays = [20, 40, 80, 160].into_iter();
    loop {
        let Err(failure) = file.persist(path) else {
            return Ok(());
        };
        if !cfg!(windows) || !matches!(failure.error.raw_os_error(), Some(5 | 32 | 33)) {
            return Err(failure.error);
        }
        let Some(ms) = delays.next() else {
            return Err(failure.error);
        };
        file = failure.file;
        std::thread::sleep(Duration::from_millis(ms));
    }
}

/// Read and validate `<data_dir>/assistant.json` if present.
pub(crate) fn read_instance(data_dir: &Path) -> Option<InstanceInfo> {
    let bytes = fs::read(data_dir.join(INSTANCE_FILE)).ok()?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return None;
    }
    let info: InstanceInfo = serde_json::from_slice(&bytes).ok()?;
    let expected_origin = format!("http://127.0.0.1:{}", info.port);
    if info.port == 0 || info.token.is_empty() || info.origin != expected_origin {
        return None;
    }
    Some(info)
}

/// Remove an instance discovery file only if the original record still owns it.
pub(crate) fn remove_if_owner(path: &Path, expected: &InstanceInfo) -> io::Result<bool> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(err) => return Err(err),
    };
    let Ok(info) = serde_json::from_slice::<InstanceInfo>(&bytes) else {
        return Ok(false);
    };
    if &info != expected || !info.is_current() {
        return Ok(false);
    }
    match fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(err) => Err(err),
    }
}

/// Resolve the default platform app local data directory without booting Tauri.
pub(crate) fn default_data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .filter(|value| !value.is_empty())
            .map(|base| PathBuf::from(base).join(APP_IDENTIFIER))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME")
            .filter(|value| !value.is_empty())
            .map(|home| {
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support")
                    .join(APP_IDENTIFIER)
            })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|value| !value.is_empty())
                    .map(|home| PathBuf::from(home).join(".local").join("share"))
            })
            .map(|base| base.join(APP_IDENTIFIER))
    }
}

/// Resolve an explicit absolute override or fall back to the default profile location.
pub(crate) fn resolve_data_dir(
    requested: Option<PathBuf>,
    default: impl FnOnce() -> Option<PathBuf>,
) -> Option<PathBuf> {
    match requested {
        Some(dir) => dir.is_absolute().then_some(dir),
        None => default(),
    }
}

/// Parsed CLI command for `rv-assistant`.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CliAction {
    Launch {
        background: bool,
        idle_exit: Option<Duration>,
    },
    Status,
    Stop,
    Help,
    Version,
}

/// Parse `rv-assistant` CLI arguments and optional `RUNVIL_ASSISTANT_IDLE_EXIT_SECS`.
pub(crate) fn parse_cli(
    args: &[String],
    env_idle_exit: Option<&OsStr>,
) -> Result<CliAction, String> {
    if let Some(first) = args.first().map(String::as_str) {
        match first {
            "status" => {
                if args.len() > 1 {
                    return Err("`rv-assistant status` takes no additional arguments.".into());
                }
                return Ok(CliAction::Status);
            }
            "stop" => {
                if args.len() > 1 {
                    return Err("`rv-assistant stop` takes no additional arguments.".into());
                }
                return Ok(CliAction::Stop);
            }
            "-h" | "--help" => return Ok(CliAction::Help),
            "-V" | "--version" => return Ok(CliAction::Version),
            _ => {}
        }
    }

    let mut background = false;
    let mut cli_idle_exit: Option<Duration> = None;
    let mut index = 0;
    while index < args.len() {
        let arg = args[index].as_str();
        if arg == "--background" {
            background = true;
        } else if arg == "-h" || arg == "--help" {
            return Ok(CliAction::Help);
        } else if arg == "-V" || arg == "--version" {
            return Ok(CliAction::Version);
        } else if let Some(value) = arg.strip_prefix("--idle-exit-secs=") {
            cli_idle_exit = Some(parse_positive_secs(value, "--idle-exit-secs")?);
        } else if arg == "--idle-exit-secs" {
            index += 1;
            let Some(value) = args.get(index) else {
                return Err("Missing value for `--idle-exit-secs`.".into());
            };
            cli_idle_exit = Some(parse_positive_secs(value, "--idle-exit-secs")?);
        } else {
            return Err(format!(
                "Unknown argument `{arg}`. Run `rv-assistant --help` for usage."
            ));
        }
        index += 1;
    }

    let idle_exit = match cli_idle_exit {
        Some(duration) => Some(duration),
        None => parse_env_idle_exit(env_idle_exit)?,
    };

    Ok(CliAction::Launch {
        background,
        idle_exit,
    })
}

fn parse_env_idle_exit(value: Option<&OsStr>) -> Result<Option<Duration>, String> {
    let Some(raw) = value else {
        return Ok(None);
    };
    let text = raw
        .to_str()
        .ok_or_else(|| "RUNVIL_ASSISTANT_IDLE_EXIT_SECS must be valid UTF-8.".to_owned())?
        .trim();
    if text.is_empty() {
        return Ok(None);
    }
    parse_positive_secs(text, "RUNVIL_ASSISTANT_IDLE_EXIT_SECS").map(Some)
}

fn parse_positive_secs(raw: &str, name: &str) -> Result<Duration, String> {
    let secs = raw
        .parse::<u64>()
        .map_err(|_| format!("{name} must be a positive integer number of seconds."))?;
    if secs == 0 {
        return Err(format!("{name} must be at least 1 second."));
    }
    Ok(Duration::from_secs(secs))
}

pub(crate) fn usage_text() -> &'static str {
    "Usage: rv-assistant [OPTIONS] | rv-assistant <exec|status|stop>\n\n\
     Options:\n  \
       --background              Start in the system tray without opening a window\n  \
       --idle-exit-secs <SECS>   Exit automatically after SECS with no open windows or active turns\n  \
       -h, --help                Print help\n  \
       -V, --version             Print version\n\n\
     Subcommands:\n  \
       exec                      Run a headless non-interactive coding turn (see `rv-assistant exec --help`)\n  \
       status                    Show whether Runvil Assistant is running on this profile\n  \
       stop                      Request a clean shutdown of the running instance"
}

/// Pure state machine tracking continuous idle time with zero open windows and zero active turns.
#[derive(Debug)]
pub(crate) struct IdleExitTracker {
    grace: Duration,
    idle_since: Option<Instant>,
}

impl IdleExitTracker {
    pub(crate) fn new(grace: Duration) -> Self {
        Self {
            grace,
            idle_since: None,
        }
    }

    pub(crate) fn poll(&mut self, open_windows: usize, active_turns: usize, now: Instant) -> bool {
        if open_windows == 0 && active_turns == 0 {
            let since = *self.idle_since.get_or_insert(now);
            now.saturating_duration_since(since) >= self.grace
        } else {
            self.idle_since = None;
            false
        }
    }
}

async fn loopback_http(
    port: u16,
    method: &str,
    path: &str,
    bearer: Option<&str>,
) -> io::Result<(u16, String)> {
    time::timeout(HTTP_TIMEOUT, async {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await?;
        let mut request = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n");
        if let Some(token) = bearer {
            let _ = write!(request, "Authorization: Bearer {token}\r\n");
        }
        request.push_str("Content-Length: 0\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).await?;

        let mut buf = Vec::new();
        let mut limited = stream.take((MAX_RESPONSE_BYTES + 1) as u64);
        limited.read_to_end(&mut buf).await?;
        if buf.len() > MAX_RESPONSE_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Response exceeded size limit.",
            ));
        }
        let text = String::from_utf8(buf)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "Non-UTF-8 HTTP response."))?;
        let (head, raw_body) = text.split_once("\r\n\r\n").ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, "Malformed HTTP response.")
        })?;
        let status_line = head.lines().next().unwrap_or_default();
        let status = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|code| code.parse::<u16>().ok())
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Missing HTTP status."))?;
        let chunked = head.lines().skip(1).any(|line| {
            line.split_once(':').is_some_and(|(name, value)| {
                name.eq_ignore_ascii_case("transfer-encoding")
                    && value.to_ascii_lowercase().contains("chunked")
            })
        });
        let body = if chunked {
            decode_chunked(raw_body)?
        } else {
            raw_body.to_owned()
        };
        Ok((status, body))
    })
    .await
    .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "Control request timed out."))?
}

fn decode_chunked(mut input: &str) -> io::Result<String> {
    let mut out = String::new();
    loop {
        let Some((size_line, rest)) = input.split_once("\r\n") else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid chunked encoding.",
            ));
        };
        let size_hex = size_line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_hex, 16)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "Invalid chunk size."))?;
        if size == 0 {
            return Ok(out);
        }
        if rest.len() < size + 2 || !rest.is_char_boundary(size) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Truncated chunk body.",
            ));
        }
        out.push_str(&rest[..size]);
        input = &rest[size + 2..];
    }
}

/// Probe `GET /health` on a loopback port.
pub(crate) async fn probe_health(port: u16) -> Option<HealthStatus> {
    let (status, body) = loopback_http(port, "GET", "/health", None).await.ok()?;
    if status != 200 {
        return None;
    }
    let health: HealthStatus = serde_json::from_str(&body).ok()?;
    (health.status == "ok" && health.port == port).then_some(health)
}

/// Probe whether `<data_dir>/assistant.json` points to a healthy live instance with matching PID.
pub(crate) async fn probe_live(data_dir: &Path) -> Option<(InstanceInfo, HealthStatus)> {
    let info = read_instance(data_dir)?;
    if !info.is_current() {
        return None;
    }
    let health = probe_health(info.port).await?;
    (health.pid == info.pid && info.is_current()).then_some((info, health))
}

/// Ask a running instance to open or focus its desktop window.
pub(crate) async fn request_focus(info: &InstanceInfo) -> io::Result<()> {
    if !info.is_current() {
        return Err(io::Error::other("Assistant process identity changed"));
    }
    let (status, _) =
        loopback_http(info.port, "POST", "/internal/focus", Some(&info.token)).await?;
    if status == 200 {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "Focus request rejected with status {status}."
        )))
    }
}

/// Ask a running instance to shut down cleanly.
pub(crate) async fn request_shutdown(info: &InstanceInfo) -> io::Result<()> {
    if !info.is_current() {
        return Err(io::Error::other("Assistant process identity changed"));
    }
    let (status, _) =
        loopback_http(info.port, "POST", "/internal/shutdown", Some(&info.token)).await?;
    if status == 200 {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "Shutdown request rejected with status {status}."
        )))
    }
}

/// Execute `rv-assistant status`. Exits 0 when running, 1 when stopped.
pub(crate) async fn run_status(data_dir: &Path) -> ExitCode {
    if let Some((info, health)) = probe_live(data_dir).await {
        println!("Runvil Assistant is running");
        println!("pid: {}", health.pid);
        println!("origin: {}", info.origin);
        println!("active_turns: {}", health.active_turns);
        ExitCode::SUCCESS
    } else {
        println!("Runvil Assistant is not running");
        ExitCode::FAILURE
    }
}

/// Execute `rv-assistant stop`. Requests shutdown and waits for clean exit.
pub(crate) async fn run_stop(data_dir: &Path) -> ExitCode {
    let Some((info, _)) = probe_live(data_dir).await else {
        println!("Runvil Assistant is not running");
        return ExitCode::SUCCESS;
    };
    if let Err(error) = request_shutdown(&info).await {
        eprintln!("Could not stop Runvil Assistant: {error}");
        return ExitCode::FAILURE;
    }
    let deadline = Instant::now() + STOP_TIMEOUT;
    loop {
        let health_gone = probe_health(info.port)
            .await
            .is_none_or(|health| health.pid != info.pid);
        let file_gone = read_instance(data_dir).is_none_or(|current| current != info);
        if health_gone && file_gone {
            println!("Stopped Runvil Assistant (pid {})", info.pid);
            return ExitCode::SUCCESS;
        }
        if Instant::now() >= deadline {
            eprintln!(
                "Timed out waiting for Runvil Assistant (pid {}) to stop.",
                info.pid
            );
            return ExitCode::FAILURE;
        }
        time::sleep(STOP_POLL_INTERVAL).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn instance_json_atomic_round_trip_and_pid_guarded_removal() {
        let dir = tempfile::tempdir().unwrap();
        let info = InstanceInfo {
            port: 43210,
            pid: std::process::id(),
            process_start_time: process_start_time(std::process::id()),
            origin: "http://127.0.0.1:43210".into(),
            token: "secret-window-token".into(),
        };
        let guard = InstanceFile::write(dir.path(), &info).unwrap();
        let path = dir.path().join(INSTANCE_FILE);
        assert_eq!(read_instance(dir.path()), Some(info.clone()));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        // Another PID cannot remove this file.
        assert!(
            !remove_if_owner(
                &path,
                &InstanceInfo {
                    pid: 1234,
                    ..info.clone()
                }
            )
            .unwrap()
        );
        assert!(path.exists());

        // A replacement record is protected even when the PID is unchanged.
        let newer = InstanceInfo {
            port: 43211,
            pid: info.pid,
            process_start_time: info.process_start_time,
            origin: "http://127.0.0.1:43211".into(),
            token: "newer-token".into(),
        };
        let newer_guard = InstanceFile::write(dir.path(), &newer).unwrap();
        drop(guard);
        assert_eq!(read_instance(dir.path()), Some(newer));

        // Dropping the owning guard removes the file cleanly.
        drop(newer_guard);
        assert!(!path.exists());
    }

    #[test]
    fn instance_info_debug_redacts_token() {
        let info = InstanceInfo {
            port: 8191,
            pid: 42,
            process_start_time: process_start_time(42),
            origin: "http://127.0.0.1:8191".into(),
            token: "top-secret-bearer-token".into(),
        };
        let rendered = format!("{info:?}");
        assert!(rendered.contains("8191"));
        assert!(rendered.contains("42"));
        assert!(rendered.contains("[REDACTED]"));
        assert!(!rendered.contains("top-secret-bearer-token"));
    }

    #[test]
    fn cli_parses_launch_background_status_stop_and_idle_exit() {
        let args = |items: &[&str]| items.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();

        assert_eq!(
            parse_cli(&args(&[]), None).unwrap(),
            CliAction::Launch {
                background: false,
                idle_exit: None,
            }
        );
        assert_eq!(
            parse_cli(&args(&["--background"]), None).unwrap(),
            CliAction::Launch {
                background: true,
                idle_exit: None,
            }
        );
        assert_eq!(
            parse_cli(&args(&["--idle-exit-secs", "120"]), None).unwrap(),
            CliAction::Launch {
                background: false,
                idle_exit: Some(Duration::from_secs(120)),
            }
        );
        assert_eq!(
            parse_cli(&args(&["--background", "--idle-exit-secs=45"]), None).unwrap(),
            CliAction::Launch {
                background: true,
                idle_exit: Some(Duration::from_secs(45)),
            }
        );
        assert_eq!(
            parse_cli(&args(&[]), Some(OsStr::new("300"))).unwrap(),
            CliAction::Launch {
                background: false,
                idle_exit: Some(Duration::from_secs(300)),
            }
        );
        // Explicit CLI flag overrides environment variable.
        assert_eq!(
            parse_cli(&args(&["--idle-exit-secs", "15"]), Some(OsStr::new("300")),).unwrap(),
            CliAction::Launch {
                background: false,
                idle_exit: Some(Duration::from_secs(15)),
            }
        );
        assert_eq!(
            parse_cli(&args(&["status"]), None).unwrap(),
            CliAction::Status
        );
        assert_eq!(parse_cli(&args(&["stop"]), None).unwrap(), CliAction::Stop);
        assert_eq!(
            parse_cli(&args(&["--help"]), None).unwrap(),
            CliAction::Help
        );
        assert_eq!(parse_cli(&args(&["-V"]), None).unwrap(), CliAction::Version);

        for bad in [
            args(&["--idle-exit-secs", "0"]),
            args(&["--idle-exit-secs", "abc"]),
            args(&["--idle-exit-secs"]),
            args(&["status", "--background"]),
            args(&["stop", "extra"]),
            args(&["--unknown"]),
        ] {
            assert!(parse_cli(&bad, None).is_err(), "expected error for {bad:?}");
        }
        assert!(parse_cli(&args(&[]), Some(OsStr::new("0"))).is_err());
        assert!(parse_cli(&args(&[]), Some(OsStr::new("nope"))).is_err());
    }

    #[test]
    fn idle_exit_tracker_requires_continuous_idle_with_zero_windows_and_zero_turns() {
        let start = Instant::now();
        let mut tracker = IdleExitTracker::new(Duration::from_secs(60));

        // Window open -> never idle.
        assert!(!tracker.poll(1, 0, start));
        assert!(!tracker.poll(1, 0, start + Duration::from_secs(120)));

        // Both zero starts the timer.
        assert!(!tracker.poll(0, 0, start + Duration::from_secs(120)));
        assert!(!tracker.poll(0, 0, start + Duration::from_secs(179)));

        // Active turn resets the timer.
        assert!(!tracker.poll(0, 1, start + Duration::from_secs(179)));
        assert!(!tracker.poll(0, 0, start + Duration::from_secs(180)));
        assert!(!tracker.poll(0, 0, start + Duration::from_secs(239)));

        // Reopening a window resets the timer again.
        assert!(!tracker.poll(1, 0, start + Duration::from_secs(239)));
        assert!(!tracker.poll(0, 0, start + Duration::from_secs(240)));
        assert!(!tracker.poll(0, 0, start + Duration::from_secs(299)));

        // Continuous grace window reached -> triggers auto-exit.
        assert!(tracker.poll(0, 0, start + Duration::from_secs(300)));
    }

    #[tokio::test]
    async fn probe_live_focus_and_shutdown_coordinate_with_assistant_server() {
        let dir = tempfile::tempdir().unwrap();
        let focus_hits = Arc::new(AtomicUsize::new(0));
        let focus_counter = Arc::clone(&focus_hits);

        let server = assistant_server::Server::bind()
            .await
            .unwrap()
            .on_focus(move || {
                focus_counter.fetch_add(1, Ordering::SeqCst);
            });
        let info = InstanceInfo {
            port: server.port(),
            pid: std::process::id(),
            process_start_time: process_start_time(std::process::id()),
            origin: server.origin(),
            token: server.window_token(),
        };
        let guard = InstanceFile::write(dir.path(), &info).unwrap();
        let (_stop, stopped) = tokio::sync::oneshot::channel::<()>();
        let task = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));

        let (found, health) = probe_live(dir.path()).await.expect("live instance");
        assert_eq!(found, info);
        assert_eq!(health.status, "ok");
        assert_eq!(health.pid, std::process::id());
        let mut stale = info.clone();
        stale.process_start_time = Some(1);
        assert!(!stale.is_current());
        stale.process_start_time = None;
        assert!(!stale.is_current());
        assert_eq!(process_start_time(0), None);
        assert_eq!(health.active_turns, 0);
        assert_eq!(health.port, info.port);

        request_focus(&info).await.unwrap();
        assert_eq!(focus_hits.load(Ordering::SeqCst), 1);

        request_shutdown(&info).await.unwrap();
        task.await.unwrap().unwrap();
        drop(guard);

        assert!(probe_live(dir.path()).await.is_none());
    }
}
