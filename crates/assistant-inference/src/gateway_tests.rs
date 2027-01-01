//! Mock daemon and Runvil Gateway tests for model discovery, streaming
//! inference, bearer-token authentication, reconnection, and failure handling.

use std::collections::BTreeMap;
use std::num::NonZeroU32;
use std::sync::{Arc, Mutex};

use runvil_context::{Conversation, InferenceResponse, Record, SharedItem};
use runvil_host::client::{
    BaseUrl, Dialect, GatewayConfig, GatewayErrorResponse, InferWireEvent, InferWireRequest,
    ModelsListResponse, ROUTE_INFER, ROUTE_MODELS, encode_sse_event,
};
use runvil_host::daemon::{DaemonConfig, DaemonInfo, write_daemon_file};
use runvil_types::{
    Error, ErrorCode, ErrorFact, MessageBlock, MessageRole, ModelCatalog, ModelControlSupport,
    ModelDescriptor, ModelId, ModelRole, ModelSelection, ModelWorkload, ProviderReplayData,
    SecretString, StreamBlockPosition, StreamDelta, StreamEvent, ThinkingSupport, with_fact,
};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

use crate::Catalog;
use crate::gateway::{LOCAL_DAEMON_ENDPOINT_ID, config_from_env, is_stale_daemon_error};

#[derive(Clone, Debug)]
struct RecordedRequest {
    method: String,
    target: String,
    auth: Option<String>,
    accept: Option<String>,
    body: Vec<u8>,
}

#[derive(Clone)]
struct MockReply {
    status: u16,
    content_type: &'static str,
    body: Vec<u8>,
}

impl MockReply {
    fn json(status: u16, payload: &impl serde::Serialize) -> Self {
        Self {
            status,
            content_type: "application/json",
            body: serde_json::to_vec(payload).expect("serialize JSON reply"),
        }
    }

    fn sse(frames: &[InferWireEvent]) -> Self {
        let mut body = String::new();
        for frame in frames {
            body.push_str(&encode_sse_event(frame).expect("encode SSE frame"));
        }
        Self {
            status: 200,
            content_type: "text/event-stream",
            body: body.into_bytes(),
        }
    }
}

struct MockServer {
    port: u16,
    recorded: Arc<Mutex<Vec<RecordedRequest>>>,
    stop: Option<oneshot::Sender<()>>,
    task: Option<tokio::task::JoinHandle<()>>,
}

impl MockServer {
    async fn start(
        handler: impl Fn(&RecordedRequest) -> MockReply + Send + Sync + 'static,
    ) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock server");
        let port = listener.local_addr().expect("local addr").port();
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let recorded_srv = Arc::clone(&recorded);
        let handler = Arc::new(handler);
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
                let handler = Arc::clone(&handler);
                tokio::spawn(async move {
                    let Ok(req) = read_http_request(&mut stream).await else {
                        return;
                    };
                    let reply = handler(&req);
                    recorded_req.lock().unwrap().push(req);
                    let header = format!(
                        "HTTP/1.1 {} OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        reply.status,
                        reply.content_type,
                        reply.body.len()
                    );
                    let _ = stream.write_all(header.as_bytes()).await;
                    let _ = stream.write_all(&reply.body).await;
                    let _ = stream.shutdown().await;
                });
            }
        });
        Self {
            port,
            recorded,
            stop: Some(stop_tx),
            task: Some(task),
        }
    }

    fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn requests(&self) -> Vec<RecordedRequest> {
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

impl Drop for MockServer {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

async fn read_http_request(stream: &mut TcpStream) -> std::io::Result<RecordedRequest> {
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
    let mut accept = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim().to_owned();
        if name.eq_ignore_ascii_case("content-length") {
            content_length = value.parse().unwrap_or(0);
        } else if name.eq_ignore_ascii_case("authorization") {
            auth = Some(value);
        } else if name.eq_ignore_ascii_case("accept") {
            accept = Some(value);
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

    Ok(RecordedRequest {
        method,
        target,
        auth,
        accept,
        body,
    })
}

fn chat_descriptor(server: &str, name: &str, provider: &str, context: u32) -> ModelDescriptor {
    let mut info = ModelDescriptor::new(
        ModelId::new(server, name).unwrap(),
        format!("Model {server}/{name}"),
        NonZeroU32::new(context),
        Some(ThinkingSupport::Switchable),
    )
    .with_kind(ModelWorkload::Chat)
    .with_provider(provider)
    .with_effort_levels(vec!["low".into(), "high".into()]);
    info.controls.tools = ModelControlSupport::Supported;
    info
}

fn health_reply(pid: u32) -> MockReply {
    MockReply::json(
        200,
        &serde_json::json!({
            "status": "ok",
            "version": "99.0.0",
            "build_id": "test-build",
            "pid": pid,
            "active_jobs": 0,
            "uptime_secs": 1
        }),
    )
}

fn daemon_unauthorized_reply() -> MockReply {
    let err = with_fact(
        Error::new(
            ErrorCode::Unavailable,
            "missing or invalid bearer token",
            "Authentication with the local Runvil daemon failed.",
        ),
        ErrorFact::HttpStatus,
        401,
    );
    MockReply::json(401, &GatewayErrorResponse::new(err))
}

#[tokio::test]
async fn discovers_models_roles_and_providers_with_bearer_token() {
    let expected_auth = "Bearer gateway-secret-token";
    let sonnet = chat_descriptor("anthropic", "claude-sonnet-4-6", "anthropic", 200_000);
    let gpt = chat_descriptor("openai", "gpt-5", "openai", 128_000);
    let embed = ModelDescriptor::new(
        ModelId::new("anthropic", "embed-1").unwrap(),
        "Embedding model",
        None,
        None,
    )
    .with_kind(ModelWorkload::Embedding)
    .with_provider("anthropic");

    let selection = ModelSelection {
        selected_model: Some(sonnet.id().clone()),
        role_models: BTreeMap::from([
            (ModelRole::Default, sonnet.id().clone()),
            (ModelRole::Fast, gpt.id().clone()),
        ]),
    };

    let server = MockServer::start(move |req| {
        if req.auth.as_deref() != Some(expected_auth) {
            return daemon_unauthorized_reply();
        }
        assert_eq!(req.method, "GET");
        assert!(req.target.starts_with(ROUTE_MODELS), "{}", req.target);
        if req.target.contains("provider=anthropic") {
            let catalog = ModelCatalog::new([sonnet.clone(), embed.clone()]).unwrap();
            MockReply::json(200, &ModelsListResponse::from_catalog(&catalog))
        } else if req.target.contains("discover=false") {
            let catalog = ModelCatalog::new([sonnet.clone()]).unwrap();
            MockReply::json(
                200,
                &ModelsListResponse::from_catalog(&catalog).with_selection(selection.clone()),
            )
        } else {
            let catalog = ModelCatalog::new([sonnet.clone(), gpt.clone(), embed.clone()]).unwrap();
            MockReply::json(
                200,
                &ModelsListResponse::from_catalog(&catalog).with_selection(selection.clone()),
            )
        }
    })
    .await;

    let config = GatewayConfig::from_url(&server.base_url())
        .unwrap()
        .with_token(SecretString::new("gateway-secret-token").unwrap());
    let catalog = Catalog::with_gateway(config);

    let roles = catalog.saved_models().await;
    assert_eq!(
        roles.get("default").map(String::as_str),
        Some("anthropic/claude-sonnet-4-6")
    );
    assert_eq!(roles.get("fast").map(String::as_str), Some("openai/gpt-5"));

    let providers = catalog.providers().await;
    assert_eq!(providers, vec!["anthropic", "openai"]);

    let loaded = catalog.list_models("anthropic".into()).await.unwrap();
    let windows = catalog.update(loaded);
    assert_eq!(windows.len(), 1);
    assert_eq!(windows["anthropic/claude-sonnet-4-6"], Some(200_000));
    assert_eq!(
        catalog
            .effort_levels("anthropic/claude-sonnet-4-6".into())
            .await,
        vec!["low", "high"]
    );

    let requests = server.requests();
    assert!(requests.len() >= 3);
    assert!(
        requests
            .iter()
            .all(|req| req.auth.as_deref() == Some(expected_auth))
    );
    server.shutdown().await;
}

fn streaming_replay_reply(text: &str, replay: &ProviderReplayData) -> MockReply {
    let mut assistant_block = MessageBlock::text(text);
    assistant_block.replay = Some(replay.clone());
    let item = SharedItem::new(MessageRole::Assistant, vec![assistant_block]);
    let response = InferenceResponse::new(
        "claude-sonnet-4-6",
        vec![item],
        runvil_types::InferenceStopReason::Stop,
    )
    .unwrap();
    let pos = StreamBlockPosition {
        message: 0,
        block: 0,
    };
    MockReply::sse(&[
        InferWireEvent::Event(StreamEvent::BlockDelta {
            at: pos,
            piece: StreamDelta::Reasoning("internal thought".into()),
        }),
        InferWireEvent::Event(StreamEvent::BlockDelta {
            at: pos,
            piece: StreamDelta::Text("Hel".into()),
        }),
        InferWireEvent::Event(StreamEvent::BlockDelta {
            at: pos,
            piece: StreamDelta::Text("lo".into()),
        }),
        InferWireEvent::Response(Box::new(response)),
    ])
}

#[tokio::test]
async fn streams_inference_through_gateway_with_bearer_token_and_preserves_replay() {
    let expected_auth = "Bearer infer-token-42";
    let model_info = chat_descriptor("anthropic", "claude-sonnet-4-6", "anthropic", 200_000);
    let replay_token = ProviderReplayData {
        provider: "anthropic".into(),
        format: "thinking-v1".into(),
        payload: serde_json::json!({"signature": "sig-abc"}),
    };
    let replay_for_srv = replay_token.clone();

    let server = MockServer::start(move |req| {
        if req.auth.as_deref() != Some(expected_auth) {
            return daemon_unauthorized_reply();
        }
        if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
            let catalog = ModelCatalog::new([model_info.clone()]).unwrap();
            return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
        }
        assert_eq!(req.method, "POST");
        assert_eq!(req.target, ROUTE_INFER);
        assert_eq!(req.accept.as_deref(), Some("text/event-stream"));

        let wire: InferWireRequest = serde_json::from_slice(&req.body).unwrap();
        assert!(wire.stream);
        assert_eq!(wire.request.model().server(), "anthropic");
        assert_eq!(wire.request.model().name(), "claude-sonnet-4-6");

        let text = if wire.request.messages().len() == 1 {
            "First reply"
        } else {
            // Turn 2 must carry the Turn 1 private replay block intact.
            let has_replay = wire.request.messages().iter().any(|item| {
                item.blocks
                    .iter()
                    .any(|block| block.replay.as_ref() == Some(&replay_for_srv))
            });
            assert!(has_replay, "turn 2 must preserve private replay metadata");
            "Second reply"
        };
        streaming_replay_reply(text, &replay_for_srv)
    })
    .await;

    let config = GatewayConfig::from_url(&server.base_url())
        .unwrap()
        .with_token(SecretString::new("infer-token-42").unwrap());
    let catalog = Catalog::with_gateway(config);
    let session = catalog
        .settings("anthropic/claude-sonnet-4-6".into(), Some("high".into()))
        .open(true)
        .await
        .unwrap();

    assert_eq!(session.dialect(), Dialect::Anthropic);
    assert_eq!(session.endpoint_url(), server.base_url());
    assert_eq!(session.window(), Some(200_000));

    let mut history = Conversation::default();
    history.push(Record::user("Hello")).unwrap();
    let sent = history.project().unwrap();
    let previews = Arc::new(Mutex::new(Vec::new()));
    let previews_cb = Arc::clone(&previews);
    let reply1 = session
        .request(
            &sent,
            &[],
            Arc::new(move |chunk| previews_cb.lock().unwrap().push(chunk)),
        )
        .await
        .unwrap();

    assert_eq!(*previews.lock().unwrap(), vec!["Hel", "lo"]);
    assert_eq!(reply1.visible_text(), "First reply");
    assert_eq!(
        reply1.output()[0].blocks[0].replay.as_ref(),
        Some(&replay_token)
    );

    history.append_exchange(&reply1, Vec::new()).unwrap();
    history.push(Record::user("Follow up")).unwrap();
    let sent2 = history.project().unwrap();
    let reply2 = session
        .request(&sent2, &[], Arc::new(|_| {}))
        .await
        .unwrap();
    assert_eq!(reply2.visible_text(), "Second reply");
    server.shutdown().await;
}

#[tokio::test]
async fn ensure_running_connects_via_daemon_json_and_reconnects_after_restart() {
    let dir = TempDir::new().unwrap();
    let first_model = chat_descriptor("openai", "gpt-5", "openai", 128_000);
    let second_model = chat_descriptor("openai", "gpt-5-mini", "openai", 64_000);

    let pid_1 = 10_001;
    let tok_1 = "daemon-token-one";
    let first_model_srv = first_model.clone();
    let daemon_1 = MockServer::start(move |req| {
        if req.method == "GET" && req.target == "/health" {
            return health_reply(pid_1);
        }
        if req.auth.as_deref() != Some(&format!("Bearer {tok_1}")) {
            return daemon_unauthorized_reply();
        }
        if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
            let catalog = ModelCatalog::new([first_model_srv.clone()]).unwrap();
            return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
        }
        panic!("unexpected request to daemon_1: {req:?}");
    })
    .await;

    write_daemon_file(
        dir.path(),
        &DaemonInfo {
            port: daemon_1.port,
            pid: pid_1,
            token: tok_1.into(),
            version: "99.0.0".into(),
            build_id: "test-build".into(),
            started_at: "2026-12-31T00:00:00Z".into(),
        },
    )
    .unwrap();

    let catalog = Catalog::with_daemon(DaemonConfig {
        port: 0,
        run_dir: Some(dir.path().to_path_buf()),
        exe_path: Some(dir.path().join("missing-runvil")),
        ..DaemonConfig::default()
    });

    let loaded_1 = catalog.list_models("openai".into()).await.unwrap();
    let windows_1 = catalog.update(loaded_1);
    assert_eq!(windows_1.get("openai/gpt-5"), Some(&Some(128_000)));
    let session = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();

    // Stop daemon 1 and start daemon 2 on a brand-new port with a new token.
    daemon_1.shutdown().await;

    let pid_2 = 10_002;
    let tok_2 = "daemon-token-two";
    let second_model_srv = second_model.clone();
    let daemon_2 = MockServer::start(move |req| {
        if req.method == "GET" && req.target == "/health" {
            return health_reply(pid_2);
        }
        if req.auth.as_deref() != Some(&format!("Bearer {tok_2}")) {
            return daemon_unauthorized_reply();
        }
        if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
            let catalog = ModelCatalog::new([second_model_srv.clone()]).unwrap();
            return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
        }
        if req.method == "POST" && req.target == ROUTE_INFER {
            let response = InferenceResponse::text("gpt-5", "Recovered after restart").unwrap();
            return MockReply::sse(&[InferWireEvent::Response(Box::new(response))]);
        }
        panic!("unexpected request to daemon_2: {req:?}");
    })
    .await;

    write_daemon_file(
        dir.path(),
        &DaemonInfo {
            port: daemon_2.port,
            pid: pid_2,
            token: tok_2.into(),
            version: "99.0.0".into(),
            build_id: "test-build".into(),
            started_at: "2026-12-31T00:01:00Z".into(),
        },
    )
    .unwrap();

    // The already-opened ModelSession transparently reconnects to daemon 2.
    let mut history = Conversation::default();
    history.push(Record::user("After restart")).unwrap();
    let sent = history.project().unwrap();
    let reply = session.request(&sent, &[], Arc::new(|_| {})).await.unwrap();
    assert_eq!(reply.visible_text(), "Recovered after restart");

    // Subsequent catalog refresh also uses daemon 2 with its fresh bearer token.
    let loaded_2 = catalog.list_models("openai".into()).await.unwrap();
    let windows_2 = catalog.update(loaded_2);
    assert_eq!(windows_2.get("openai/gpt-5-mini"), Some(&Some(64_000)));
    assert!(
        daemon_2
            .requests()
            .iter()
            .filter(|req| req.target != "/health")
            .all(|req| req.auth.as_deref() == Some("Bearer daemon-token-two"))
    );

    daemon_2.shutdown().await;
}

#[tokio::test]
async fn reconnects_when_daemon_rotates_token_on_same_port() {
    let dir = TempDir::new().unwrap();
    let pid = 20_001;
    let active_token = Arc::new(Mutex::new(String::from("token-v1")));
    let active_token_srv = Arc::clone(&active_token);
    let model = chat_descriptor("openai", "gpt-5", "openai", 128_000);

    let daemon = MockServer::start(move |req| {
        if req.method == "GET" && req.target == "/health" {
            return health_reply(pid);
        }
        let expected = format!("Bearer {}", active_token_srv.lock().unwrap());
        if req.auth.as_deref() != Some(expected.as_str()) {
            return daemon_unauthorized_reply();
        }
        if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
            let catalog = ModelCatalog::new([model.clone()]).unwrap();
            return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
        }
        let response = InferenceResponse::text("gpt-5", "Rotated token ok").unwrap();
        MockReply::sse(&[InferWireEvent::Response(Box::new(response))])
    })
    .await;

    let write_token = |token: &str| {
        write_daemon_file(
            dir.path(),
            &DaemonInfo {
                port: daemon.port,
                pid,
                token: token.into(),
                version: "99.0.0".into(),
                build_id: "test-build".into(),
                started_at: "2026-12-31T00:00:00Z".into(),
            },
        )
        .unwrap();
    };
    write_token("token-v1");

    let catalog = Catalog::with_daemon(DaemonConfig {
        port: daemon.port,
        run_dir: Some(dir.path().to_path_buf()),
        exe_path: Some(dir.path().join("missing-runvil")),
        ..DaemonConfig::default()
    });
    let session = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();

    // Rotate the daemon token on the same port and update daemon.json.
    *active_token.lock().unwrap() = String::from("token-v2");
    write_token("token-v2");

    // Both catalog listing and inference transparently reconnect with token-v2.
    let refreshed = catalog.list_models("openai".into()).await.unwrap();
    assert_eq!(
        catalog.update(refreshed).get("openai/gpt-5"),
        Some(&Some(128_000))
    );

    let mut history = Conversation::default();
    history.push(Record::user("Ping")).unwrap();
    let sent = history.project().unwrap();
    let reply = session.request(&sent, &[], Arc::new(|_| {})).await.unwrap();
    assert_eq!(reply.visible_text(), "Rotated token ok");
    daemon.shutdown().await;
}

#[tokio::test]
async fn provider_rejection_401_does_not_retry_and_hides_upstream_body() {
    let dir = TempDir::new().unwrap();
    let pid = 30_001;
    let tok = "valid-daemon-token";
    let model = chat_descriptor("openai", "gpt-5", "openai", 128_000);

    let daemon = MockServer::start(move |req| {
        if req.method == "GET" && req.target == "/health" {
            return health_reply(pid);
        }
        if req.auth.as_deref() != Some(&format!("Bearer {tok}")) {
            return daemon_unauthorized_reply();
        }
        if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
            if req.target.contains("discover=true") {
                let err = with_fact(
                    with_fact(
                        Error::from_text(ErrorCode::Unavailable, "sk-secret-key-rejected"),
                        ErrorFact::Reason,
                        "provider_rejected_key",
                    ),
                    ErrorFact::HttpStatus,
                    401,
                );
                return MockReply::json(401, &GatewayErrorResponse::new(err));
            }
            let catalog = ModelCatalog::new([model.clone()]).unwrap();
            return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
        }
        let err = with_fact(
            with_fact(
                Error::from_text(ErrorCode::Unavailable, "sk-secret-key-rejected"),
                ErrorFact::Reason,
                "provider_rejected_key",
            ),
            ErrorFact::HttpStatus,
            401,
        );
        MockReply::json(401, &GatewayErrorResponse::new(err))
    })
    .await;

    write_daemon_file(
        dir.path(),
        &DaemonInfo {
            port: daemon.port,
            pid,
            token: tok.into(),
            version: "99.0.0".into(),
            build_id: "test-build".into(),
            started_at: "2026-12-31T00:00:00Z".into(),
        },
    )
    .unwrap();

    let catalog = Catalog::with_daemon(DaemonConfig {
        port: daemon.port,
        run_dir: Some(dir.path().to_path_buf()),
        exe_path: Some(dir.path().join("missing-runvil")),
        ..DaemonConfig::default()
    });
    let session = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();

    // Unchanged daemon identity means upstream 401 on /v1/models is not retried.
    assert!(catalog.list_models("openai".into()).await.is_err());
    let discover_calls = daemon
        .requests()
        .iter()
        .filter(|req| req.target.starts_with(ROUTE_MODELS) && req.target.contains("discover=true"))
        .count();
    assert_eq!(
        discover_calls, 1,
        "upstream 401 on unchanged daemon must not retry model listing"
    );

    let mut history = Conversation::default();
    history.push(Record::user("Hello")).unwrap();
    let sent = history.project().unwrap();
    let err = session
        .request(&sent, &[], Arc::new(|_| {}))
        .await
        .unwrap_err();
    assert!(err.contains("credentials"));
    assert!(!err.contains("sk-secret"));

    let infer_calls = daemon
        .requests()
        .iter()
        .filter(|req| req.target == ROUTE_INFER)
        .count();
    assert_eq!(
        infer_calls, 1,
        "provider rejection must not trigger a retry"
    );
    daemon.shutdown().await;
}

#[test]
fn stale_daemon_error_classifies_transport_and_401_forms() {
    let transport = Error::from_text(ErrorCode::Transport, "connection refused");
    assert!(is_stale_daemon_error(&transport));

    let daemon_401 = with_fact(
        Error::from_text(ErrorCode::Unavailable, "missing or invalid bearer token"),
        ErrorFact::HttpStatus,
        401,
    );
    assert!(is_stale_daemon_error(&daemon_401));

    let provider_401 = with_fact(
        with_fact(
            Error::from_text(ErrorCode::Unavailable, "unauthorized"),
            ErrorFact::Reason,
            "provider_rejected_key",
        ),
        ErrorFact::HttpStatus,
        401,
    );
    assert_eq!(provider_401.provider_rejection_status(), Some(401));
    assert!(is_stale_daemon_error(&provider_401));

    let provider_403 = with_fact(
        with_fact(
            Error::from_text(ErrorCode::Unavailable, "forbidden"),
            ErrorFact::Reason,
            "provider_rejected_key",
        ),
        ErrorFact::HttpStatus,
        403,
    );
    assert!(!is_stale_daemon_error(&provider_403));
    assert!(!is_stale_daemon_error(&Error::from_text(
        ErrorCode::RateLimited,
        "slow down"
    )));
}

#[tokio::test]
async fn missing_runvil_binary_surfaces_actionable_error_without_panicking() {
    let dir = TempDir::new().unwrap();
    let catalog = Catalog::with_daemon(DaemonConfig {
        port: 0,
        run_dir: Some(dir.path().to_path_buf()),
        exe_path: Some(dir.path().join("does-not-exist-runvil")),
        ..DaemonConfig::default()
    });

    assert!(catalog.saved_models().await.is_empty());
    assert_eq!(catalog.providers().await, Vec::<String>::new());

    let list_err = catalog
        .list_models("openai".into())
        .await
        .err()
        .expect("missing daemon must fail");
    assert!(list_err.contains("runvil"), "{list_err}");
    assert!(list_err.contains("RUNVIL_BIN"), "{list_err}");

    let open_err = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .err()
        .expect("missing daemon must fail");
    assert!(open_err.contains("runvil"), "{open_err}");
    assert!(open_err.contains("RUNVIL_BIN"), "{open_err}");
}

#[test]
fn config_from_env_validates_gateway_url_and_optional_token() {
    let ok = config_from_env("http://127.0.0.1:8190", None).unwrap();
    assert_eq!(ok.base_url().url(), "http://127.0.0.1:8190");
    assert!(!ok.has_token());

    let with_tok = config_from_env("http://127.0.0.1:8190/", Some("tok-123")).unwrap();
    assert_eq!(with_tok.base_url().url(), "http://127.0.0.1:8190");
    assert!(with_tok.has_token());

    let bad_url = config_from_env("ftp://invalid", None).unwrap_err();
    assert!(bad_url.contains("RUNVIL_GATEWAY_URL"), "{bad_url}");

    let bad_tok = config_from_env("http://127.0.0.1:8190", Some("bad\ntoken")).unwrap_err();
    assert!(bad_tok.contains("RUNVIL_GATEWAY_TOKEN"), "{bad_tok}");
}

#[tokio::test]
async fn model_session_survives_two_consecutive_daemon_restarts() {
    let dir = TempDir::new().unwrap();
    let model = chat_descriptor("openai", "gpt-5", "openai", 128_000);

    let spawn_daemon = |pid: u32, token: &'static str, reply_text: &'static str| {
        let model = model.clone();
        async move {
            MockServer::start(move |req| {
                if req.method == "GET" && req.target == "/health" {
                    return health_reply(pid);
                }
                if req.auth.as_deref() != Some(&format!("Bearer {token}")) {
                    return daemon_unauthorized_reply();
                }
                if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
                    let catalog = ModelCatalog::new([model.clone()]).unwrap();
                    return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
                }
                if req.method == "POST" && req.target == ROUTE_INFER {
                    let response = InferenceResponse::text("gpt-5", reply_text).unwrap();
                    return MockReply::sse(&[InferWireEvent::Response(Box::new(response))]);
                }
                panic!("unexpected request to daemon pid={pid}: {req:?}");
            })
            .await
        }
    };

    let write_info = |port: u16, pid: u32, token: &str| {
        write_daemon_file(
            dir.path(),
            &DaemonInfo {
                port,
                pid,
                token: token.into(),
                version: "99.0.0".into(),
                build_id: "test-build".into(),
                started_at: "2026-12-31T00:00:00Z".into(),
            },
        )
        .unwrap();
    };

    let daemon_1 = spawn_daemon(11_001, "restart-tok-1", "Reply from daemon 1").await;
    write_info(daemon_1.port, 11_001, "restart-tok-1");

    let catalog = Catalog::with_daemon(DaemonConfig {
        port: 0,
        run_dir: Some(dir.path().to_path_buf()),
        exe_path: Some(dir.path().join("missing-runvil")),
        ..DaemonConfig::default()
    });
    let session = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();

    // First restart: daemon 1 -> daemon 2.
    daemon_1.shutdown().await;
    let daemon_2 = spawn_daemon(11_002, "restart-tok-2", "Reply from daemon 2").await;
    write_info(daemon_2.port, 11_002, "restart-tok-2");

    let mut history = Conversation::default();
    history.push(Record::user("Turn 1")).unwrap();
    let sent_1 = history.project().unwrap();
    let reply_1 = session
        .request(&sent_1, &[], Arc::new(|_| {}))
        .await
        .unwrap();
    assert_eq!(reply_1.visible_text(), "Reply from daemon 2");
    assert!(daemon_2.requests().iter().any(
        |req| req.target == ROUTE_INFER && req.auth.as_deref() == Some("Bearer restart-tok-2")
    ));

    // Second consecutive restart on the same ModelSession: daemon 2 -> daemon 3.
    daemon_2.shutdown().await;
    let daemon_3 = spawn_daemon(11_003, "restart-tok-3", "Reply from daemon 3").await;
    write_info(daemon_3.port, 11_003, "restart-tok-3");

    history.append_exchange(&reply_1, Vec::new()).unwrap();
    history.push(Record::user("Turn 2")).unwrap();
    let sent_2 = history.project().unwrap();
    let reply_2 = session
        .request(&sent_2, &[], Arc::new(|_| {}))
        .await
        .unwrap();
    assert_eq!(reply_2.visible_text(), "Reply from daemon 3");
    assert!(daemon_3.requests().iter().any(
        |req| req.target == ROUTE_INFER && req.auth.as_deref() == Some("Bearer restart-tok-3")
    ));

    daemon_3.shutdown().await;
}

#[tokio::test]
async fn daemon_endpoint_url_stays_stable_across_restarts_on_different_ports() {
    let dir = TempDir::new().unwrap();
    let model = chat_descriptor("openai", "gpt-5", "openai", 128_000);

    let spawn_daemon = |pid: u32, token: &'static str| {
        let model = model.clone();
        async move {
            MockServer::start(move |req| {
                if req.method == "GET" && req.target == "/health" {
                    return health_reply(pid);
                }
                if req.auth.as_deref() != Some(&format!("Bearer {token}")) {
                    return daemon_unauthorized_reply();
                }
                if req.method == "GET" && req.target.starts_with(ROUTE_MODELS) {
                    let catalog = ModelCatalog::new([model.clone()]).unwrap();
                    return MockReply::json(200, &ModelsListResponse::from_catalog(&catalog));
                }
                panic!("unexpected request to daemon pid={pid}: {req:?}");
            })
            .await
        }
    };

    let write_info = |port: u16, pid: u32, token: &str| {
        write_daemon_file(
            dir.path(),
            &DaemonInfo {
                port,
                pid,
                token: token.into(),
                version: "99.0.0".into(),
                build_id: "test-build".into(),
                started_at: "2026-12-31T00:00:00Z".into(),
            },
        )
        .unwrap();
    };

    let daemon_1 = spawn_daemon(12_001, "ep-tok-1").await;
    let port_1 = daemon_1.port;
    write_info(port_1, 12_001, "ep-tok-1");

    let make_catalog = || {
        Catalog::with_daemon(DaemonConfig {
            port: 0,
            run_dir: Some(dir.path().to_path_buf()),
            exe_path: Some(dir.path().join("missing-runvil")),
            ..DaemonConfig::default()
        })
    };

    let catalog = make_catalog();
    let session_1 = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();
    assert_eq!(session_1.endpoint_url(), LOCAL_DAEMON_ENDPOINT_ID);
    assert_eq!(
        BaseUrl::new(session_1.endpoint_url()).unwrap().url(),
        LOCAL_DAEMON_ENDPOINT_ID
    );

    // Start daemon 2 while daemon 1 still holds port_1 so the ports strictly differ.
    let daemon_2 = spawn_daemon(12_002, "ep-tok-2").await;
    let port_2 = daemon_2.port;
    assert_ne!(port_1, port_2);
    daemon_1.shutdown().await;
    write_info(port_2, 12_002, "ep-tok-2");

    let session_2 = catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();
    assert_eq!(session_2.endpoint_url(), session_1.endpoint_url());

    // A fresh Catalog (e.g., after app restart) also gets the same stable identity.
    let fresh_catalog = make_catalog();
    let session_3 = fresh_catalog
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();
    assert_eq!(session_3.endpoint_url(), session_1.endpoint_url());

    // Explicit fixed gateways still keep their normalized base URL identity.
    let fixed_config = GatewayConfig::from_url(&daemon_2.base_url())
        .unwrap()
        .with_token(SecretString::new("ep-tok-2").unwrap());
    let fixed_session = Catalog::with_gateway(fixed_config)
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .unwrap();
    assert_eq!(fixed_session.endpoint_url(), daemon_2.base_url());
    assert_ne!(fixed_session.endpoint_url(), LOCAL_DAEMON_ENDPOINT_ID);

    daemon_2.shutdown().await;
}

#[tokio::test]
async fn open_maps_transport_errors_to_connection_guidance_and_setup_errors_to_credentials() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed_port = listener.local_addr().unwrap().port();
    drop(listener);

    let unreachable = Catalog::with_gateway(
        GatewayConfig::from_url(&format!("http://127.0.0.1:{closed_port}")).unwrap(),
    );
    let transport_err = unreachable
        .settings("openai/gpt-5".into(), None)
        .open(false)
        .await
        .err()
        .expect("unreachable gateway must fail");
    assert!(
        transport_err.contains("Could not reach the Runvil daemon"),
        "{transport_err}"
    );
    assert!(
        transport_err.contains("runvil service status"),
        "{transport_err}"
    );
    assert!(
        !transport_err.contains("credentials"),
        "transport error must not blame credentials: {transport_err}"
    );

    let server = MockServer::start(|_req| {
        let err = Error::from_text(ErrorCode::NotFound, "unknown provider");
        MockReply::json(404, &GatewayErrorResponse::new(err))
    })
    .await;
    let setup_catalog = Catalog::with_gateway(GatewayConfig::from_url(&server.base_url()).unwrap());
    let setup_err = setup_catalog
        .settings("openai/missing".into(), None)
        .open(false)
        .await
        .err()
        .expect("provider setup error must fail");
    assert!(setup_err.contains("model name"), "{setup_err}");
    assert!(setup_err.contains("credentials"), "{setup_err}");

    server.shutdown().await;
}
