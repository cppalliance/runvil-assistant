//! End-to-end integration tests for `rv-assistant exec` and `exec resume`.

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead as _, BufReader, Write as _};
use std::num::NonZeroU32;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use assistant_server::Server;
use futures_util::{SinkExt as _, StreamExt as _};
use runvil_context::InferenceResponse;
use runvil_host::client::{
    InferWireEvent, InferWireRequest, ModelsListResponse, ROUTE_INFER, ROUTE_MODELS,
    encode_sse_event,
};
use runvil_types::{
    BlockContent, MessageRole, ModelCatalog, ModelControlSupport, ModelDescriptor, ModelId,
    ModelRole, ModelSelection, ModelWorkload, StreamBlockPosition, StreamDelta, StreamEvent,
    ThinkingSupport,
};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::time;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest as _};

const BIN: &str = env!("CARGO_BIN_EXE_rv-assistant");
const GATEWAY_TOKEN: &str = "exec-it-gateway-token";

#[derive(Clone, Debug)]
struct RecordedInfer {
    model: String,
    user_messages: Vec<String>,
}

struct MockGateway {
    url: String,
    recorded: Arc<Mutex<Vec<RecordedInfer>>>,
    stop: Option<oneshot::Sender<()>>,
    task: Option<tokio::task::JoinHandle<()>>,
}

impl MockGateway {
    async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock gateway");
        let addr = listener.local_addr().expect("gateway local addr");
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let recorded_srv = Arc::clone(&recorded);
        let (stop_tx, mut stop_rx) = oneshot::channel();

        let task = tokio::spawn(async move {
            loop {
                let accepted = tokio::select! {
                    res = listener.accept() => res,
                    _ = &mut stop_rx => break,
                };
                let Ok((mut stream, _)) = accepted else {
                    break;
                };
                let recorded_req = Arc::clone(&recorded_srv);
                tokio::spawn(async move {
                    let Ok((method, target, auth, body)) = read_http_request(&mut stream).await
                    else {
                        return;
                    };
                    let expected_auth = format!("Bearer {GATEWAY_TOKEN}");
                    if auth.as_deref() != Some(expected_auth.as_str()) {
                        write_http_reply(&mut stream, 401, "application/json", b"{}").await;
                        return;
                    }
                    if method == "GET" && target.starts_with(ROUTE_MODELS) {
                        let reply = models_response(&target);
                        write_http_reply(&mut stream, 200, "application/json", &reply).await;
                        return;
                    }
                    if method == "POST" && target == ROUTE_INFER {
                        let wire: InferWireRequest =
                            serde_json::from_slice(&body).expect("valid InferWireRequest");
                        let model = format!(
                            "{}/{}",
                            wire.request.model().server(),
                            wire.request.model().name()
                        );
                        let user_messages: Vec<String> = wire
                            .request
                            .messages()
                            .iter()
                            .filter(|item| item.role == MessageRole::User)
                            .map(|item| {
                                item.blocks
                                    .iter()
                                    .filter_map(|block| match &block.kind {
                                        BlockContent::Text { text, .. } => Some(text.as_str()),
                                        _ => None,
                                    })
                                    .collect::<String>()
                            })
                            .filter(|text| !text.starts_with("Workspace for this turn."))
                            .collect();
                        let turn_num = user_messages.len();
                        let last_prompt = user_messages
                            .last()
                            .map_or("", String::as_str)
                            .trim()
                            .to_owned();
                        recorded_req.lock().unwrap().push(RecordedInfer {
                            model: model.clone(),
                            user_messages,
                        });
                        let reply_text =
                            format!("Reply #{turn_num}: {last_prompt} [model={model}]");
                        let sse = build_sse_reply(wire.request.model().name(), &reply_text);
                        write_http_reply(&mut stream, 200, "text/event-stream", sse.as_bytes())
                            .await;
                        return;
                    }
                    write_http_reply(&mut stream, 404, "text/plain", b"not found").await;
                });
            }
        });

        Self {
            url: format!("http://{addr}"),
            recorded,
            stop: Some(stop_tx),
            task: Some(task),
        }
    }

    fn requests(&self) -> Vec<RecordedInfer> {
        self.recorded.lock().unwrap().clone()
    }

    async fn shutdown(mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(task) = self.task.take() {
            let _ = task.await;
        }
    }
}

impl Drop for MockGateway {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

fn chat_descriptor(server: &str, name: &str, provider: &str, context: u32) -> ModelDescriptor {
    let mut info = ModelDescriptor::new(
        ModelId::new(server, name).unwrap(),
        format!("Test {server}/{name}"),
        NonZeroU32::new(context),
        Some(ThinkingSupport::Switchable),
    )
    .with_kind(ModelWorkload::Chat)
    .with_provider(provider)
    .with_effort_levels(vec!["low".into(), "high".into()]);
    info.controls.tools = ModelControlSupport::Supported;
    info
}

fn models_response(target: &str) -> Vec<u8> {
    let gpt = chat_descriptor("openai", "gpt-5", "openai", 128_000);
    let claude = chat_descriptor("anthropic", "claude-sonnet-4-6", "anthropic", 200_000);
    let selection = ModelSelection {
        selected_model: Some(gpt.id().clone()),
        role_models: BTreeMap::from([(ModelRole::Default, gpt.id().clone())]),
    };
    let descriptors = if target.contains("provider=anthropic") {
        vec![claude]
    } else if target.contains("provider=openai") {
        vec![gpt]
    } else {
        vec![gpt, claude]
    };
    let catalog = ModelCatalog::new(descriptors).unwrap();
    serde_json::to_vec(&ModelsListResponse::from_catalog(&catalog).with_selection(selection))
        .unwrap()
}

fn build_sse_reply(model_name: &str, text: &str) -> String {
    let pos = StreamBlockPosition {
        message: 0,
        block: 0,
    };
    let mid = text.len() / 2;
    let split = text
        .char_indices()
        .map(|(i, _)| i)
        .find(|&i| i >= mid)
        .unwrap_or(text.len());
    let (first, second) = text.split_at(split);
    let mut sse = String::new();
    for chunk in [first, second] {
        if !chunk.is_empty() {
            sse.push_str(
                &encode_sse_event(&InferWireEvent::Event(StreamEvent::BlockDelta {
                    at: pos,
                    piece: StreamDelta::Text(chunk.to_owned()),
                }))
                .unwrap(),
            );
        }
    }
    let response = InferenceResponse::text(model_name, text).unwrap();
    sse.push_str(&encode_sse_event(&InferWireEvent::Response(Box::new(response))).unwrap());
    sse
}

async fn read_http_request(
    stream: &mut TcpStream,
) -> std::io::Result<(String, String, Option<String>, Vec<u8>)> {
    let mut raw = Vec::new();
    let mut buf = [0_u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            return Err(std::io::Error::from(std::io::ErrorKind::UnexpectedEof));
        }
        raw.extend_from_slice(&buf[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
    }
    let header_text = String::from_utf8_lossy(&raw[..header_end]);
    let mut lines = header_text.lines();
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_owned();
    let target = parts.next().unwrap_or("").to_owned();

    let mut content_length = 0_usize;
    let mut auth = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim().to_owned();
        if name.eq_ignore_ascii_case("content-length") {
            content_length = value.parse().unwrap_or(0);
        } else if name.eq_ignore_ascii_case("authorization") {
            auth = Some(value);
        }
    }

    let mut body = raw[header_end..].to_vec();
    while body.len() < content_length {
        let n = stream.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&buf[..n]);
    }
    body.truncate(content_length);
    Ok((method, target, auth, body))
}

async fn write_http_reply(stream: &mut TcpStream, status: u16, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status} OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(body).await;
    let _ = stream.shutdown().await;
}

async fn run_cli(
    data_dir: &Path,
    gateway_url: &str,
    args: &[&str],
    stdin_bytes: Option<&[u8]>,
) -> Output {
    let data_dir = data_dir.to_path_buf();
    let gateway_url = gateway_url.to_owned();
    let args: Vec<String> = args.iter().map(|s| (*s).to_owned()).collect();
    let stdin_bytes = stdin_bytes.map(<[u8]>::to_vec);
    tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(BIN);
        cmd.args(&args)
            .env("RUNVIL_ASSISTANT_DATA_DIR", &data_dir)
            .env("RUNVIL_GATEWAY_URL", &gateway_url)
            .env("RUNVIL_GATEWAY_TOKEN", GATEWAY_TOKEN)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if stdin_bytes.is_some() {
            cmd.stdin(Stdio::piped());
        } else {
            cmd.stdin(Stdio::null());
        }
        let mut child = cmd.spawn().expect("spawn rv-assistant");
        if let Some(bytes) = stdin_bytes {
            child
                .stdin
                .take()
                .expect("piped stdin")
                .write_all(&bytes)
                .expect("write stdin");
        }
        child.wait_with_output().expect("wait rv-assistant")
    })
    .await
    .expect("join subprocess")
}

#[tokio::test]
async fn in_process_exec_emits_strict_stdout_writes_output_file_and_persists_thread() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();
    let out_dir = TempDir::new().unwrap();
    let out_file = out_dir.path().join("last.txt");

    let output = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "-o", out_file.to_str().unwrap(), "Hello"],
        None,
    )
    .await;

    let stdout = String::from_utf8(output.stdout).unwrap();
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "stderr: {stderr}");
    let expected = "Reply #1: Hello [model=openai/gpt-5]";
    assert_eq!(stdout, format!("{expected}\n"));
    assert_eq!(fs::read_to_string(&out_file).unwrap(), expected);
    assert!(stderr.contains("[exec] thread "), "stderr: {stderr}");

    // Thread journal must be persisted under `<data_dir>/chats/<uuid>/journal.sqlite`.
    let chats: Vec<_> = fs::read_dir(profile.path().join("chats"))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.path().join("journal.sqlite").is_file())
        .collect();
    assert_eq!(chats.len(), 1);
    gw.shutdown().await;
}

#[tokio::test]
async fn piped_stdin_with_json_emits_valid_jsonl_stream() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();

    let output = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "-", "--json", "-m", "anthropic/claude-sonnet-4-6"],
        Some(b"Piped prompt\n"),
    )
    .await;

    let stdout = String::from_utf8(output.stdout).unwrap();
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "stderr: {stderr}");

    let events: Vec<Value> = stdout
        .lines()
        .map(|line| serde_json::from_str(line).expect("every stdout line must be valid JSON"))
        .collect();
    assert!(events.len() >= 4, "events: {events:?}");
    assert_eq!(events[0]["type"], "thread.started");
    assert_eq!(events[0]["resumed"], false);
    assert_eq!(events[1]["type"], "turn.started");
    assert_eq!(events[1]["model"], "anthropic/claude-sonnet-4-6");

    let deltas: String = events
        .iter()
        .filter(|ev| ev["type"] == "item.delta")
        .filter_map(|ev| ev["text"].as_str())
        .collect();
    let expected = "Reply #1: Piped prompt [model=anthropic/claude-sonnet-4-6]";
    assert_eq!(deltas, expected);

    let completed = events
        .iter()
        .find(|ev| ev["type"] == "item.completed" && ev["item_type"] == "agent_message")
        .expect("agent_message item.completed");
    assert_eq!(completed["text"], expected);

    let turn_done = events.last().unwrap();
    assert_eq!(turn_done["type"], "turn.completed");
    assert_eq!(turn_done["partial"], false);
    assert_eq!(turn_done["thread_id"], events[0]["thread_id"]);
    gw.shutdown().await;
}

#[tokio::test]
async fn exec_cd_registers_project_and_rejects_missing_directory() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();
    let workspace = TempDir::new().unwrap();
    let repo = workspace.path().join("sample-project");
    fs::create_dir(&repo).unwrap();

    let ok = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "-C", repo.to_str().unwrap(), "Inspect repo"],
        None,
    )
    .await;
    let stderr = String::from_utf8(ok.stderr).unwrap();
    assert!(ok.status.success(), "stderr: {stderr}");
    assert_eq!(
        String::from_utf8(ok.stdout).unwrap(),
        "Reply #1: Inspect repo [model=openai/gpt-5]\n"
    );

    let drafts: Value =
        serde_json::from_slice(&fs::read(profile.path().join("drafts.json")).unwrap()).unwrap();
    let canonical = fs::canonicalize(&repo).unwrap();
    let projects = drafts["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(
        Path::new(projects[0]["path"].as_str().unwrap()),
        canonical.as_path()
    );

    let missing = workspace.path().join("does-not-exist");
    let bad = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "-C", missing.to_str().unwrap(), "Hi"],
        None,
    )
    .await;
    assert_eq!(bad.status.code(), Some(2));
    assert_eq!(bad.stdout, [] as [u8; 0]);
    gw.shutdown().await;
}

#[tokio::test]
async fn resume_last_and_explicit_thread_id_continue_persisted_conversation_history() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();

    // Create thread A.
    let first_a = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "--json", "First on A"],
        None,
    )
    .await;
    assert!(
        first_a.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&first_a.stderr)
    );
    let a_events: Vec<Value> = String::from_utf8(first_a.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let thread_a = a_events[0]["thread_id"].as_str().unwrap().to_owned();

    // Wait briefly so thread B's journal mtime is strictly newer than thread A's.
    time::sleep(Duration::from_millis(60)).await;

    // Create thread B.
    let first_b = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "--json", "First on B"],
        None,
    )
    .await;
    assert!(
        first_b.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&first_b.stderr)
    );
    let b_events: Vec<Value> = String::from_utf8(first_b.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let thread_b = b_events[0]["thread_id"].as_str().unwrap().to_owned();
    assert_ne!(thread_a, thread_b);

    // `resume --last` must continue thread B and preserve its Turn 1 history.
    let second_b = run_cli(
        profile.path(),
        &gw.url,
        &["exec", "resume", "--last", "Follow up"],
        None,
    )
    .await;
    assert!(
        second_b.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&second_b.stderr)
    );
    assert_eq!(
        String::from_utf8(second_b.stdout).unwrap(),
        "Reply #2: Follow up [model=openai/gpt-5]\n"
    );

    // `resume <THREAD_ID>` must target thread A specifically and support `-m`.
    let second_a = run_cli(
        profile.path(),
        &gw.url,
        &[
            "exec",
            "resume",
            &thread_a,
            "-m",
            "anthropic/claude-sonnet-4-6",
            "Third turn",
        ],
        None,
    )
    .await;
    assert!(
        second_a.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&second_a.stderr)
    );
    assert_eq!(
        String::from_utf8(second_a.stdout).unwrap(),
        "Reply #2: Third turn [model=anthropic/claude-sonnet-4-6]\n"
    );

    let recorded = gw.requests();
    assert_eq!(recorded.len(), 4);
    assert_eq!(recorded[2].user_messages, vec!["First on B", "Follow up"]);
    assert_eq!(recorded[3].user_messages, vec!["First on A", "Third turn"]);
    assert_eq!(recorded[3].model, "anthropic/claude-sonnet-4-6");
    gw.shutdown().await;
}

#[tokio::test]
async fn attaches_to_live_server_via_assistant_json_and_leaves_it_running() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();

    // Start a real `assistant-server` process holding `drafts.lock` and writing `assistant.json`.
    let exe = std::env::current_exe().expect("test binary path");
    let mut fixture = Command::new(exe)
        .args(["--exact", "live_server_fixture", "--ignored", "--nocapture"])
        .env("RV_EXEC_TEST_LIVE_SERVER_DIR", profile.path())
        .env("RUNVIL_GATEWAY_URL", &gw.url)
        .env("RUNVIL_GATEWAY_TOKEN", GATEWAY_TOKEN)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .expect("spawn live server fixture");

    let fixture_stdout = fixture.stdout.take().expect("fixture stdout");
    let ready_reader = tokio::task::spawn_blocking(move || {
        let mut reader = BufReader::new(fixture_stdout);
        let mut line = String::new();
        loop {
            line.clear();
            let n = reader.read_line(&mut line).expect("read fixture line");
            assert!(n > 0, "live server fixture exited before READY");
            if line.trim() == "READY" {
                return reader;
            }
        }
    });
    let fixture_reader = time::timeout(Duration::from_secs(10), ready_reader)
        .await
        .expect("timed out waiting for live server fixture")
        .unwrap();

    // Run `rv-assistant exec`: must attach via `assistant.json` rather than
    // failing on `drafts.lock` with WouldBlock.
    let output = run_cli(profile.path(), &gw.url, &["exec", "Via live server"], None).await;
    let stdout = String::from_utf8(output.stdout).unwrap();
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "stderr: {stderr}");
    assert_eq!(stdout, "Reply #1: Via live server [model=openai/gpt-5]\n");

    // Live server must still be running and serving WebSocket connections.
    assert!(
        fixture.try_wait().unwrap().is_none(),
        "exec must never stop the live server"
    );
    let discovery: Value =
        serde_json::from_slice(&fs::read(profile.path().join("assistant.json")).unwrap()).unwrap();
    let port = discovery["port"].as_u64().unwrap();
    let origin = discovery["origin"].as_str().unwrap();
    let token = discovery["token"].as_str().unwrap();

    let mut req = format!("ws://127.0.0.1:{port}/socket")
        .into_client_request()
        .unwrap();
    req.headers_mut().insert("origin", origin.parse().unwrap());
    let (mut socket, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    socket
        .send(Message::text(
            json!({ "token": token, "history": true, "recover": [] }).to_string(),
        ))
        .await
        .unwrap();

    let mut saw_ready = false;
    let mut saw_prompt_in_history = false;
    let deadline = time::Instant::now() + Duration::from_secs(5);
    while time::Instant::now() < deadline {
        let frame = time::timeout(Duration::from_secs(5), socket.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        if let Message::Text(text) = frame {
            let val: Value = serde_json::from_str(&text).unwrap();
            match val["kind"].as_str() {
                Some("ready") => saw_ready = true,
                Some("history") => {
                    if val["turn"]["input"]["prompt"] == "Via live server" {
                        saw_prompt_in_history = true;
                    }
                }
                Some("historyComplete") => break,
                _ => {}
            }
        }
    }
    assert!(saw_ready, "live server must still respond with Ready");
    assert!(
        saw_prompt_in_history,
        "turn executed via live server must appear in live server history"
    );
    let _ = socket.close(None).await;

    // Shut down the live server fixture cleanly by closing its stdin.
    drop(fixture.stdin.take());
    let status = tokio::task::spawn_blocking(move || {
        let mut drain = String::new();
        let _ = std::io::Read::read_to_string(&mut { fixture_reader }, &mut drain);
        fixture.wait().unwrap()
    })
    .await
    .unwrap();
    assert!(status.success(), "fixture exited with {status}");
    gw.shutdown().await;
}

#[tokio::test]
#[ignore = "subprocess fixture spawned by live-server attachment test"]
async fn live_server_fixture() {
    let Some(dir) = std::env::var_os("RV_EXEC_TEST_LIVE_SERVER_DIR") else {
        return;
    };
    let dir = std::path::PathBuf::from(dir);
    let server = Server::open(&dir).await.expect("open live server profile");
    let origin = server.origin();
    let token = server.window_token();
    let port: u16 = origin
        .strip_prefix("http://127.0.0.1:")
        .expect("loopback origin")
        .parse()
        .expect("port number");
    let pid = sysinfo::Pid::from_u32(std::process::id());
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
    let discovery = json!({
        "port": port,
        "pid": std::process::id(),
        "process_start_time": system.process(pid).unwrap().start_time(),
        "origin": origin,
        "token": token,
    });
    fs::write(
        dir.join("assistant.json"),
        serde_json::to_vec(&discovery).unwrap(),
    )
    .expect("write assistant.json");

    let (stop, stopped) = oneshot::channel();
    let serving = tokio::spawn(server.serve(async move {
        let _ = stopped.await;
    }));

    // Notify the parent test that the listener and `assistant.json` are live.
    let mut out = std::io::stdout().lock();
    out.write_all(b"READY\n").unwrap();
    out.flush().unwrap();
    drop(out);

    // Wait for the parent test to close stdin before shutting down gracefully.
    let _ = tokio::task::spawn_blocking(|| {
        let mut buf = Vec::new();
        let _ = std::io::Read::read_to_end(&mut std::io::stdin(), &mut buf);
    })
    .await;

    let _ = stop.send(());
    serving.await.unwrap().unwrap();
}

#[tokio::test]
async fn stale_assistant_json_falls_back_to_in_process_server() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();

    // Reserve an unused port and immediately close it so connection is refused.
    let dead_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let dead_port = dead_listener.local_addr().unwrap().port();
    drop(dead_listener);

    fs::write(
        profile.path().join("assistant.json"),
        json!({
            "port": dead_port,
            "pid": 999_999,
            "origin": format!("http://127.0.0.1:{dead_port}"),
            "token": "stale-token",
        })
        .to_string(),
    )
    .unwrap();

    let output = run_cli(profile.path(), &gw.url, &["exec", "Fallback works"], None).await;
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "stderr: {stderr}");
    assert_eq!(
        String::from_utf8(output.stdout).unwrap(),
        "Reply #1: Fallback works [model=openai/gpt-5]\n"
    );
    gw.shutdown().await;
}

#[tokio::test]
async fn cli_help_errors_and_json_error_follow_exit_and_stream_contract() {
    let gw = MockGateway::start().await;
    let profile = TempDir::new().unwrap();

    let help = run_cli(profile.path(), &gw.url, &["exec", "--help"], None).await;
    assert!(help.status.success());
    assert!(String::from_utf8(help.stdout).unwrap().contains("Usage:"));
    assert_eq!(help.stderr, [] as [u8; 0]);

    let resume_help = run_cli(profile.path(), &gw.url, &["exec", "resume", "--help"], None).await;
    assert!(resume_help.status.success());
    assert!(
        String::from_utf8(resume_help.stdout)
            .unwrap()
            .contains("exec resume")
    );
    assert_eq!(resume_help.stderr, [] as [u8; 0]);

    for bad_args in [
        &["exec", "--unknown", "hi"][..],
        &["exec", ""][..],
        &["exec", "resume", "--last", "id-1", "hi"][..],
        &["exec", "-o", "", "hi"][..],
    ] {
        let out = run_cli(profile.path(), &gw.url, bad_args, None).await;
        assert_eq!(out.status.code(), Some(2), "args: {bad_args:?}");
        assert!(out.stdout.is_empty(), "args: {bad_args:?}");
        assert!(!out.stderr.is_empty(), "args: {bad_args:?}");
    }

    // Relative `RUNVIL_ASSISTANT_DATA_DIR` must fail with exit code 2 and empty stdout.
    let bad_env = tokio::task::spawn_blocking(|| {
        Command::new(BIN)
            .args(["exec", "hi"])
            .env("RUNVIL_ASSISTANT_DATA_DIR", "relative/path")
            .stdin(Stdio::null())
            .output()
            .unwrap()
    })
    .await
    .unwrap();
    assert_eq!(bad_env.status.code(), Some(2));
    assert_eq!(bad_env.stdout, [] as [u8; 0]);

    // `--json` mode runtime error emits a valid JSONL `error` event and exits non-zero.
    let missing = run_cli(
        profile.path(),
        &gw.url,
        &[
            "exec",
            "--json",
            "resume",
            "00000000-0000-4000-8000-000000000000",
            "hi",
        ],
        None,
    )
    .await;
    assert_eq!(missing.status.code(), Some(1));
    let json_stdout = String::from_utf8(missing.stdout).unwrap();
    let line = json_stdout.lines().next().expect("JSONL error line");
    let parsed: Value = serde_json::from_str(line).unwrap();
    assert_eq!(parsed["type"], "error");
    assert!(
        parsed["message"]
            .as_str()
            .unwrap()
            .contains("was not found")
    );
    gw.shutdown().await;
}
