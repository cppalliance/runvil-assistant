//! Shared WebSocket turn driver for both live-server attachment and in-process execution.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use futures_util::{SinkExt as _, StreamExt as _};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio::time;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest as _};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use super::cli::ThreadTarget;
use super::events::{ExecEvent, OutputSink};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const CANCEL_GRACE: Duration = Duration::from_secs(2);
const CLOSE_TIMEOUT: Duration = Duration::from_millis(500);

pub(crate) type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Historical defaults captured for one existing thread during `Hello` catch-up.
#[derive(Debug, Clone, Default)]
pub(crate) struct ThreadHistory {
    pub(crate) model: Option<String>,
    pub(crate) project: Option<String>,
}

/// Authenticated WebSocket session ready to submit a turn.
pub(crate) struct ConnectedSession {
    pub(crate) socket: Socket,
    pub(crate) saved_models: BTreeMap<String, String>,
    pub(crate) projects: HashSet<String>,
    pub(crate) active_threads: HashSet<String>,
    pub(crate) archived_threads: HashSet<String>,
    pub(crate) read_threads: HashSet<String>,
    pub(crate) history: BTreeMap<String, ThreadHistory>,
}

/// Parameters for driving one turn over an authenticated session.
pub(crate) struct TurnSpec<'a> {
    pub(crate) thread_id: &'a str,
    pub(crate) resumed: bool,
    pub(crate) model: &'a str,
    pub(crate) project: Option<&'a str>,
    pub(crate) prompt: &'a str,
}

/// Terminal outcome of one headless turn.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum TurnOutcome {
    Completed(String),
    Failed(String),
    Interrupted,
}

/// Connect to `origin`'s `/socket` endpoint, authenticate with `token`, and
/// optionally collect full `History` through `HistoryComplete`.
///
/// # Errors
/// Returns a safe user-facing error if the connection, handshake, or history
/// catch-up fails or times out.
pub(crate) async fn connect_and_handshake(
    origin: &str,
    token: &str,
    need_history: bool,
) -> Result<ConnectedSession, String> {
    let address = origin
        .strip_prefix("http://")
        .ok_or_else(|| "invalid loopback server origin".to_owned())?;
    let ws_url = format!("ws://{address}/socket");
    let mut request = ws_url
        .into_client_request()
        .map_err(|err| format!("invalid websocket request: {err}"))?;
    let origin_header = origin
        .parse()
        .map_err(|_| "invalid Origin header value".to_owned())?;
    request.headers_mut().insert("origin", origin_header);

    let (mut socket, _) = time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(request))
        .await
        .map_err(|_| "timed out connecting to Runvil Assistant server".to_owned())?
        .map_err(|err| format!("could not connect to Runvil Assistant server: {err}"))?;

    let hello = json!({
        "token": token,
        "history": need_history,
        "recover": [],
    });
    time::timeout(
        CONNECT_TIMEOUT,
        socket.send(Message::text(hello.to_string())),
    )
    .await
    .map_err(|_| "timed out sending Hello handshake".to_owned())?
    .map_err(|err| format!("could not send Hello handshake: {err}"))?;

    let ready = read_ready(&mut socket).await?;
    let saved_models = parse_string_map(&ready["models"]);
    let projects = parse_project_ids(&ready["projects"]);
    let active_threads = parse_active_threads(&ready["active"]);
    let archived_threads = parse_string_set(&ready["archivedThreads"]);
    let read_threads = parse_read_threads(&ready["readStates"]);

    let mut history = BTreeMap::new();
    if need_history {
        collect_history(&mut socket, &mut history).await?;
    }

    Ok(ConnectedSession {
        socket,
        saved_models,
        projects,
        active_threads,
        archived_threads,
        read_threads,
        history,
    })
}

pub(crate) fn snapshot_thread_mtimes(data_dir: &Path) -> HashMap<String, SystemTime> {
    let chats = data_dir.join("chats");
    let Ok(entries) = fs::read_dir(chats) else {
        return HashMap::new();
    };
    let mut mtimes = HashMap::new();
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if let Some(mtime) = thread_last_modified(data_dir, &name) {
            mtimes.insert(name, mtime);
        }
    }
    mtimes
}

/// Resolve the target thread ID and inherited defaults for `new` or `resume`.
///
/// # Errors
/// Returns a user-facing explanation when `--last` finds no resumable thread
/// or `<THREAD_ID>` is missing, archived, or currently busy.
pub(crate) fn resolve_target_thread(
    target: &ThreadTarget,
    session: &ConnectedSession,
    data_dir: &Path,
    mtimes: &HashMap<String, SystemTime>,
) -> Result<(String, bool, ThreadHistory), String> {
    match target {
        ThreadTarget::New => Ok((
            uuid::Uuid::new_v4().to_string(),
            false,
            ThreadHistory::default(),
        )),
        ThreadTarget::ResumeLast => {
            let candidates: Vec<&String> = session
                .history
                .keys()
                .chain(session.read_threads.iter())
                .filter(|id| {
                    !session.archived_threads.contains(*id) && !session.active_threads.contains(*id)
                })
                .collect();
            if candidates.is_empty() {
                if !session.active_threads.is_empty() {
                    return Err(
                        "The only available conversation already has an active turn running."
                            .to_owned(),
                    );
                }
                if !session.archived_threads.is_empty() {
                    return Err(
                        "All saved conversations are archived. Restore a conversation before resuming."
                            .to_owned(),
                    );
                }
                return Err("No previous conversation found to resume.".to_owned());
            }
            let chosen = select_most_recent_thread(data_dir, mtimes, &candidates)
                .ok_or_else(|| "No previous conversation found to resume.".to_owned())?;
            let inherited = session.history.get(&chosen).cloned().unwrap_or_default();
            Ok((chosen, true, inherited))
        }
        ThreadTarget::ResumeId(id) => {
            let known = session.history.contains_key(id)
                || session.read_threads.contains(id)
                || session.active_threads.contains(id);
            if !known {
                return Err(format!("Conversation '{id}' was not found."));
            }
            if session.archived_threads.contains(id) {
                return Err(format!(
                    "Conversation '{id}' is archived. Restore it before resuming."
                ));
            }
            if session.active_threads.contains(id) {
                return Err(format!(
                    "Conversation '{id}' already has an active turn running."
                ));
            }
            let inherited = session.history.get(id).cloned().unwrap_or_default();
            Ok((id.clone(), true, inherited))
        }
    }
}

/// Select the model for the turn: explicit CLI flag, then resumed thread's
/// prior model, then the daemon's saved `default` model.
///
/// # Errors
/// Returns a user-facing error if no model is configured anywhere.
pub(crate) fn resolve_model(
    explicit: Option<&str>,
    inherited: Option<&str>,
    saved_models: &BTreeMap<String, String>,
) -> Result<String, String> {
    if let Some(model) = explicit.map(str::trim).filter(|m| !m.is_empty()) {
        return Ok(model.to_owned());
    }
    if let Some(model) = inherited.map(str::trim).filter(|m| !m.is_empty()) {
        return Ok(model.to_owned());
    }
    if let Some(model) = saved_models
        .get("default")
        .map(String::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty())
    {
        return Ok(model.to_owned());
    }
    Err(
        "No default model is configured. Pass -m <provider>/<model> or configure a default model in Runvil."
            .to_owned(),
    )
}

/// Drive a single turn over `socket` until `Answer`, `Failed`, `Stopped`, or `Ctrl+C`.
pub(crate) async fn drive_turn(
    socket: &mut Socket,
    spec: &TurnSpec<'_>,
    sink: &mut OutputSink<'_>,
) -> TurnOutcome {
    let turn_id = uuid::Uuid::new_v4().to_string();

    if let Err(err) = sink.emit_json(&ExecEvent::ThreadStarted {
        thread_id: spec.thread_id.to_owned(),
        resumed: spec.resumed,
    }) {
        return TurnOutcome::Failed(format!("could not write output: {err}"));
    }
    if let Err(err) = sink.emit_json(&ExecEvent::TurnStarted {
        thread_id: spec.thread_id.to_owned(),
        turn_id: turn_id.clone(),
        model: spec.model.to_owned(),
    }) {
        return TurnOutcome::Failed(format!("could not write output: {err}"));
    }
    sink.stderr_line(&format!(
        "[exec] thread {} model {}",
        spec.thread_id, spec.model
    ));

    let ask = build_ask_command(spec, &turn_id);
    if let Err(err) = socket.send(Message::text(ask.to_string())).await {
        return TurnOutcome::Failed(format!("could not submit turn: {err}"));
    }

    let mut pending_permissions: HashMap<(u32, u32), (String, String, bool)> = HashMap::new();
    let mut canceling = false;
    let cancel_deadline = time::sleep(CANCEL_GRACE);
    tokio::pin!(cancel_deadline);
    let ctrl_c = tokio::signal::ctrl_c();
    tokio::pin!(ctrl_c);

    let outcome = loop {
        tokio::select! {
            biased;
            _ = &mut ctrl_c, if !canceling => {
                canceling = true;
                sink.stderr_line("[exec] interrupt received, stopping turn...");
                let stop = build_stop_command(spec.thread_id, &turn_id);
                let _ = socket.send(Message::text(stop.to_string())).await;
                cancel_deadline.as_mut().reset(time::Instant::now() + CANCEL_GRACE);
            }
            () = &mut cancel_deadline, if canceling => {
                break TurnOutcome::Interrupted;
            }
            frame = socket.next() => {
                let Some(frame) = frame else {
                    break if canceling {
                        TurnOutcome::Interrupted
                    } else {
                        TurnOutcome::Failed("connection closed before turn completed".to_owned())
                    };
                };
                let message = match frame {
                    Ok(msg) => msg,
                    Err(err) => {
                        break if canceling {
                            TurnOutcome::Interrupted
                        } else {
                            TurnOutcome::Failed(format!("websocket error: {err}"))
                        };
                    }
                };
                match message {
                    Message::Text(text) => {
                        let Ok(value) = serde_json::from_str::<Value>(&text) else {
                            continue;
                        };
                        if let Some(done) = handle_server_frame(
                            socket,
                            spec.thread_id,
                            &turn_id,
                            &value,
                            &mut pending_permissions,
                            sink,
                        )
                        .await
                        {
                            break done;
                        }
                    }
                    Message::Close(_) => {
                        break if canceling {
                            TurnOutcome::Interrupted
                        } else {
                            TurnOutcome::Failed("server closed connection before turn completed".to_owned())
                        };
                    }
                    Message::Ping(_) | Message::Pong(_) | Message::Binary(_) | Message::Frame(_) => {}
                }
            }
        }
    };

    let _ = time::timeout(CLOSE_TIMEOUT, socket.close(None)).await;
    outcome
}

fn build_ask_command(spec: &TurnSpec<'_>, turn_id: &str) -> Value {
    json!({
        "kind": "ask",
        "thread": spec.thread_id,
        "id": turn_id,
        "project": spec.project,
        "model": spec.model,
        "prompt": spec.prompt,
    })
}

fn build_stop_command(thread_id: &str, turn_id: &str) -> Value {
    json!({
        "kind": "stop",
        "key": {
            "thread": thread_id,
            "id": turn_id,
        }
    })
}

fn build_deny_command(thread_id: &str, turn_id: &str, step: u32, request: u32) -> Value {
    json!({
        "kind": "decide",
        "key": {
            "thread": thread_id,
            "id": turn_id,
        },
        "step": step,
        "request": request,
        "decision": "deny",
    })
}

async fn handle_server_frame(
    socket: &mut Socket,
    thread_id: &str,
    turn_id: &str,
    value: &Value,
    pending_permissions: &mut HashMap<(u32, u32), (String, String, bool)>,
    sink: &mut OutputSink<'_>,
) -> Option<TurnOutcome> {
    if value.get("kind").and_then(Value::as_str) != Some("turn") {
        return None;
    }
    let key = value.get("key")?;
    if key.get("thread").and_then(Value::as_str) != Some(thread_id)
        || key.get("id").and_then(Value::as_str) != Some(turn_id)
    {
        return None;
    }
    let event = value.get("event")?;
    let kind = event.get("kind").and_then(Value::as_str)?;

    match kind {
        "preview" => event.get("text").and_then(Value::as_str).and_then(|text| {
            emit_or_fail(
                sink,
                &ExecEvent::ItemDelta {
                    turn_id: turn_id.to_owned(),
                    text: text.to_owned(),
                },
            )
        }),
        "update" => event.get("text").and_then(Value::as_str).and_then(|text| {
            emit_or_fail(
                sink,
                &ExecEvent::ItemCompleted {
                    turn_id: turn_id.to_owned(),
                    item_type: "intermediate_message",
                    text: text.to_owned(),
                    partial: None,
                },
            )
        }),
        "toolStarted" | "toolProgress" | "blocked" | "output" => {
            handle_tool_event(kind, turn_id, event, sink)
        }
        "permission" => {
            handle_permission_request(socket, thread_id, turn_id, event, pending_permissions, sink)
                .await
        }
        "permissionResolved" => {
            handle_permission_resolved(turn_id, event, pending_permissions, sink)
        }
        "answer" => Some(handle_answer_event(thread_id, turn_id, event, sink)),
        "failed" => Some(TurnOutcome::Failed(
            event
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("turn failed")
                .to_owned(),
        )),
        "stopped" => Some(TurnOutcome::Interrupted),
        _ => None,
    }
}

fn handle_tool_event(
    kind: &str,
    turn_id: &str,
    event: &Value,
    sink: &mut OutputSink<'_>,
) -> Option<TurnOutcome> {
    let step = json_u32(event, "step");
    match kind {
        "toolStarted" => {
            let name = json_str(event, "name").to_owned();
            sink.stderr_line(&format!("[tool #{step}] {name}"));
            emit_or_fail(
                sink,
                &ExecEvent::ToolStarted {
                    turn_id: turn_id.to_owned(),
                    step,
                    name,
                },
            )
        }
        "toolProgress" => emit_or_fail(
            sink,
            &ExecEvent::ToolProgress {
                turn_id: turn_id.to_owned(),
                step,
                text: json_str(event, "text").to_owned(),
            },
        ),
        "blocked" => {
            let reason = json_str(event, "reason").to_owned();
            sink.stderr_line(&format!("[tool #{step}] blocked: {reason}"));
            emit_or_fail(
                sink,
                &ExecEvent::ToolCompleted {
                    turn_id: turn_id.to_owned(),
                    step,
                    outcome: "blocked".to_owned(),
                    duration_ms: None,
                    text: reason,
                },
            )
        }
        "output" => {
            let outcome = json_str(event, "outcome").to_owned();
            let duration_ms = event
                .get("durationMs")
                .and_then(Value::as_u64)
                .and_then(|v| u32::try_from(v).ok());
            let text = json_str(event, "text").to_owned();
            sink.stderr_line(&format!("[tool #{step}] {outcome}"));
            emit_or_fail(
                sink,
                &ExecEvent::ToolCompleted {
                    turn_id: turn_id.to_owned(),
                    step,
                    outcome,
                    duration_ms,
                    text,
                },
            )
        }
        _ => None,
    }
}

fn emit_or_fail(sink: &mut OutputSink<'_>, event: &ExecEvent) -> Option<TurnOutcome> {
    sink.emit_json(event)
        .err()
        .map(|err| TurnOutcome::Failed(format!("could not write output: {err}")))
}

async fn handle_permission_request(
    socket: &mut Socket,
    thread_id: &str,
    turn_id: &str,
    event: &Value,
    pending_permissions: &mut HashMap<(u32, u32), (String, String, bool)>,
    sink: &mut OutputSink<'_>,
) -> Option<TurnOutcome> {
    let step = json_u32(event, "step");
    let request = json_u32(event, "request");
    let action = json_str(event, "action").to_owned();
    let target = json_str(event, "target").to_owned();
    let automatic = event
        .get("automatic")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    pending_permissions.insert((step, request), (action.clone(), target.clone(), automatic));
    if !automatic {
        sink.stderr_line(&format!(
            "[permission] denied {action} on {target} (non-interactive exec)"
        ));
        let deny = build_deny_command(thread_id, turn_id, step, request);
        if let Err(err) = socket.send(Message::text(deny.to_string())).await {
            return Some(TurnOutcome::Failed(format!(
                "could not send non-interactive permission denial: {err}"
            )));
        }
    }
    None
}

fn handle_permission_resolved(
    turn_id: &str,
    event: &Value,
    pending_permissions: &mut HashMap<(u32, u32), (String, String, bool)>,
    sink: &mut OutputSink<'_>,
) -> Option<TurnOutcome> {
    let step = json_u32(event, "step");
    let request = json_u32(event, "request");
    let approved = event
        .get("approved")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let (action, target, automatic) = pending_permissions
        .remove(&(step, request))
        .unwrap_or_else(|| (String::new(), String::new(), false));
    emit_or_fail(
        sink,
        &ExecEvent::ToolPermission {
            turn_id: turn_id.to_owned(),
            step,
            request,
            action,
            target,
            approved,
            automatic,
        },
    )
}

fn handle_answer_event(
    thread_id: &str,
    turn_id: &str,
    event: &Value,
    sink: &mut OutputSink<'_>,
) -> TurnOutcome {
    let text = json_str(event, "text").to_owned();
    let partial = event
        .get("partial")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let incomplete_reason = event
        .get("incompleteReason")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let elapsed_ms = json_u32(event, "elapsedMs");
    let tokens = event
        .get("tokens")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok());
    let window = event
        .get("window")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok());
    if let Some(failed) = emit_or_fail(
        sink,
        &ExecEvent::ItemCompleted {
            turn_id: turn_id.to_owned(),
            item_type: "agent_message",
            text: text.clone(),
            partial: Some(partial),
        },
    ) {
        return failed;
    }
    if let Some(failed) = emit_or_fail(
        sink,
        &ExecEvent::TurnCompleted {
            thread_id: thread_id.to_owned(),
            turn_id: turn_id.to_owned(),
            elapsed_ms,
            partial,
            incomplete_reason,
            tokens,
            window,
        },
    ) {
        return failed;
    }
    TurnOutcome::Completed(text)
}

async fn read_ready(socket: &mut Socket) -> Result<Value, String> {
    let deadline = time::Instant::now() + HANDSHAKE_TIMEOUT;
    loop {
        let remaining = deadline.saturating_duration_since(time::Instant::now());
        if remaining.is_zero() {
            return Err("timed out waiting for server Ready handshake".to_owned());
        }
        let frame = time::timeout(remaining, socket.next())
            .await
            .map_err(|_| "timed out waiting for server Ready handshake".to_owned())?
            .ok_or_else(|| "server closed connection during handshake".to_owned())?
            .map_err(|err| format!("handshake error: {err}"))?;
        match frame {
            Message::Text(text) => {
                let value: Value = serde_json::from_str(&text)
                    .map_err(|err| format!("invalid Ready payload: {err}"))?;
                if value.get("kind").and_then(Value::as_str) == Some("ready") {
                    return Ok(value);
                }
            }
            Message::Close(_) => {
                return Err("server rejected authentication token".to_owned());
            }
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) | Message::Frame(_) => {}
        }
    }
}

async fn collect_history(
    socket: &mut Socket,
    history: &mut BTreeMap<String, ThreadHistory>,
) -> Result<(), String> {
    let deadline = time::Instant::now() + HANDSHAKE_TIMEOUT;
    loop {
        let remaining = deadline.saturating_duration_since(time::Instant::now());
        if remaining.is_zero() {
            return Err("timed out reading saved conversation history".to_owned());
        }
        let frame = time::timeout(remaining, socket.next())
            .await
            .map_err(|_| "timed out reading saved conversation history".to_owned())?
            .ok_or_else(|| "connection closed while loading conversation history".to_owned())?
            .map_err(|err| format!("history read error: {err}"))?;
        match frame {
            Message::Text(text) => {
                let Ok(value) = serde_json::from_str::<Value>(&text) else {
                    continue;
                };
                match value.get("kind").and_then(Value::as_str) {
                    Some("history") => {
                        if let Some(input) = value.get("turn").and_then(|t| t.get("input"))
                            && let Some(thread) = input.get("thread").and_then(Value::as_str)
                        {
                            let entry = history.entry(thread.to_owned()).or_default();
                            if let Some(model) = input
                                .get("model")
                                .and_then(Value::as_str)
                                .map(str::trim)
                                .filter(|m| !m.is_empty())
                            {
                                entry.model = Some(model.to_owned());
                            }
                            entry.project = input
                                .get("project")
                                .and_then(Value::as_str)
                                .map(str::to_owned);
                        }
                    }
                    Some("historyComplete") => return Ok(()),
                    Some("historyError") => {
                        let msg = value
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("could not load saved conversation history");
                        return Err(msg.to_owned());
                    }
                    _ => {}
                }
            }
            Message::Close(_) => {
                return Err("connection closed before history completed".to_owned());
            }
            Message::Ping(_) | Message::Pong(_) | Message::Binary(_) | Message::Frame(_) => {}
        }
    }
}

fn select_most_recent_thread(
    data_dir: &Path,
    mtimes: &HashMap<String, SystemTime>,
    candidates: &[&String],
) -> Option<String> {
    let mut unique: Vec<&str> = candidates.iter().map(|s| s.as_str()).collect();
    unique.sort_unstable();
    unique.dedup();
    unique
        .into_iter()
        .max_by(|a, b| {
            let ta = mtimes
                .get(*a)
                .copied()
                .or_else(|| thread_last_modified(data_dir, a));
            let tb = mtimes
                .get(*b)
                .copied()
                .or_else(|| thread_last_modified(data_dir, b));
            ta.cmp(&tb).then_with(|| a.cmp(b))
        })
        .map(str::to_owned)
}

fn thread_last_modified(data_dir: &Path, thread_id: &str) -> Option<SystemTime> {
    let chat_dir = data_dir.join("chats").join(thread_id);
    let main_mtime = fs::metadata(chat_dir.join("journal.sqlite"))
        .ok()
        .and_then(|meta| meta.modified().ok());
    // Only consider a non-empty WAL file; opening an existing journal can create
    // a fresh 0-byte WAL without writing any new conversation records.
    let wal_mtime = fs::metadata(chat_dir.join("journal.sqlite-wal"))
        .ok()
        .filter(|meta| meta.len() > 0)
        .and_then(|meta| meta.modified().ok());
    [main_mtime, wal_mtime].into_iter().flatten().max()
}

fn parse_string_map(value: &Value) -> BTreeMap<String, String> {
    value
        .as_object()
        .map(|map| {
            map.iter()
                .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
                .collect()
        })
        .unwrap_or_default()
}

fn parse_project_ids(value: &Value) -> HashSet<String> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("id")?.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn parse_active_threads(value: &Value) -> HashSet<String> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("thread")?.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn parse_string_set(value: &Value) -> HashSet<String> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn parse_read_threads(value: &Value) -> HashSet<String> {
    value
        .get("states")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("thread")?.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn json_str<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("")
}

fn json_u32(value: &Value, key: &str) -> u32 {
    value
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_resolution_prefers_explicit_then_inherited_then_saved_default() {
        let saved = BTreeMap::from([
            ("default".to_owned(), "openai/gpt-5".to_owned()),
            ("fast".to_owned(), "openai/gpt-5-mini".to_owned()),
        ]);
        assert_eq!(
            resolve_model(Some("anthropic/claude-sonnet-4-6"), Some("old/m"), &saved).unwrap(),
            "anthropic/claude-sonnet-4-6"
        );
        assert_eq!(
            resolve_model(None, Some("resumed/model"), &saved).unwrap(),
            "resumed/model"
        );
        assert_eq!(resolve_model(None, None, &saved).unwrap(), "openai/gpt-5");
        assert!(resolve_model(None, None, &BTreeMap::new()).is_err());
    }

    #[test]
    fn deny_and_stop_commands_match_assistant_protocol_wire_contract() {
        assert_eq!(
            build_deny_command("thread-1", "turn-1", 2, 1),
            json!({
                "kind": "decide",
                "key": { "thread": "thread-1", "id": "turn-1" },
                "step": 2,
                "request": 1,
                "decision": "deny",
            })
        );
        assert_eq!(
            build_stop_command("thread-1", "turn-1"),
            json!({
                "kind": "stop",
                "key": { "thread": "thread-1", "id": "turn-1" },
            })
        );
    }
}
