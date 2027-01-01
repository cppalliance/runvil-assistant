//! Verify headless `AddProject`, `/health`, authenticated `/internal/*`
//! control routes, and mid-turn WebSocket rehydration after window teardown.

use std::collections::BTreeMap;
use std::num::NonZeroU32;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use assistant_inference::Catalog;
use assistant_server::Server;
use axum::Router;
use axum::body::Bytes;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use futures_util::SinkExt as _;
use runvil_context::InferenceResponse;
use runvil_host::client::{
    GatewayConfig, InferWireEvent, InferWireRequest, ModelsListResponse, ROUTE_INFER, ROUTE_MODELS,
    encode_sse_event,
};
use runvil_types::{
    ModelCatalog, ModelControlSupport, ModelDescriptor, ModelId, ModelRole, ModelSelection,
    ModelWorkload, SecretString, ToolCall,
};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::time;
use tokio_tungstenite::tungstenite::Message;

use super::{Socket, authenticated_window, frame, get as http_get, rejoin, resumed, round_trip};

async fn post_raw(address: &str, path: &str, host: &str, extra_headers: &str) -> String {
    let mut tcp = TcpStream::connect(address).await.unwrap();
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: {host}\r\n{extra_headers}Content-Length: 0\r\nConnection: close\r\n\r\n"
    );
    tcp.write_all(req.as_bytes()).await.unwrap();
    let mut response = String::new();
    tcp.read_to_string(&mut response).await.unwrap();
    response
}

fn json_body(raw_http: &str) -> Value {
    let (_, body) = raw_http.split_once("\r\n\r\n").expect("HTTP response body");
    serde_json::from_str(body).expect("valid JSON response body")
}

#[tokio::test]
async fn add_project_works_purely_via_path_string_without_host_modal() {
    time::timeout(Duration::from_secs(10), async {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("HeadlessProject");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("hello.txt"), "hello").unwrap();

        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap().to_owned();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));
        let mut socket = authenticated_window(&address, &origin, &token).await;

        for bad in [
            String::new(),
            "relative/path".to_owned(),
            temp.path().join("missing").to_string_lossy().into_owned(),
        ] {
            let reply = round_trip(&mut socket, json!({"kind": "addProject", "path": bad})).await;
            assert_eq!(reply["kind"], "projectPicked");
            assert_eq!(reply["failed"], true);
            assert!(reply["project"].is_null());
        }

        let reply = round_trip(
            &mut socket,
            json!({"kind": "addProject", "path": folder.to_string_lossy()}),
        )
        .await;
        assert_eq!(reply["kind"], "projectPicked");
        assert_eq!(reply["failed"], false);
        assert_eq!(reply["project"]["name"], "HeadlessProject");
        assert!(reply["project"].get("path").is_none());

        let _ = stop.send(());
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn control_routes_enforce_bearer_token_and_shutdown_cleanly() {
    time::timeout(Duration::from_secs(10), async {
        let focus_hits = Arc::new(AtomicUsize::new(0));
        let shutdown_hits = Arc::new(AtomicUsize::new(0));
        let focus_counter = Arc::clone(&focus_hits);
        let shutdown_counter = Arc::clone(&shutdown_hits);

        let server = Server::bind()
            .await
            .unwrap()
            .on_focus(move || {
                focus_counter.fetch_add(1, Ordering::SeqCst);
            })
            .on_shutdown(move || {
                shutdown_counter.fetch_add(1, Ordering::SeqCst);
            });
        let origin = server.origin();
        let port = server.port();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap().to_owned();
        let (_stop, stopped) = oneshot::channel::<()>();
        let task = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));

        // GET /health reports live metadata without requiring authentication.
        let health_raw = http_get(&address, "/health", &address, "").await;
        assert!(health_raw.starts_with("HTTP/1.1 200"));
        let health = json_body(&health_raw);
        assert_eq!(health["status"], "ok");
        assert_eq!(health["pid"], u64::from(std::process::id()));
        assert_eq!(health["active_turns"], 0);
        assert_eq!(health["port"], u64::from(port));

        // Loopback Host and cross-origin protections still apply.
        let bad_host = post_raw(
            &address,
            "/internal/focus",
            "evil.example",
            &format!("Authorization: Bearer {token}\r\n"),
        )
        .await;
        assert!(bad_host.starts_with("HTTP/1.1 403"));
        let bad_origin = post_raw(
            &address,
            "/internal/focus",
            &address,
            &format!("Origin: http://evil.example\r\nAuthorization: Bearer {token}\r\n"),
        )
        .await;
        assert!(bad_origin.starts_with("HTTP/1.1 403"));

        // Missing or wrong bearer tokens get 401 and never trigger callbacks.
        for path in ["/internal/focus", "/internal/shutdown"] {
            let no_auth = post_raw(&address, path, &address, "").await;
            assert!(no_auth.starts_with("HTTP/1.1 401"), "{path}: {no_auth}");
            let wrong_auth =
                post_raw(&address, path, &address, "Authorization: Bearer wrong\r\n").await;
            assert!(
                wrong_auth.starts_with("HTTP/1.1 401"),
                "{path}: {wrong_auth}"
            );
        }
        assert_eq!(focus_hits.load(Ordering::SeqCst), 0);
        assert_eq!(shutdown_hits.load(Ordering::SeqCst), 0);

        // Authorized POST /internal/focus succeeds and fires callback.
        let auth_header = format!("Authorization: Bearer {token}\r\n");
        let focused = post_raw(&address, "/internal/focus", &address, &auth_header).await;
        assert!(focused.starts_with("HTTP/1.1 200"));
        assert_eq!(json_body(&focused)["status"], "ok");
        assert_eq!(focus_hits.load(Ordering::SeqCst), 1);

        // Authorized POST /internal/shutdown succeeds, fires callback, and drains server.
        let shutting_down = post_raw(&address, "/internal/shutdown", &address, &auth_header).await;
        assert!(shutting_down.starts_with("HTTP/1.1 200"));
        assert_eq!(json_body(&shutting_down)["status"], "shutting_down");
        assert_eq!(shutdown_hits.load(Ordering::SeqCst), 1);

        task.await.unwrap().unwrap();
        assert!(TcpStream::connect(&address).await.is_err());
    })
    .await
    .unwrap();
}

struct ToolGateway {
    url: String,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

async fn spawn_tool_approval_gateway(token: &str) -> ToolGateway {
    let expected_auth = format!("Bearer {token}");
    let turn_calls = Arc::new(AtomicUsize::new(0));
    let mut descriptor = ModelDescriptor::new(
        ModelId::new("openai", "gpt-5").unwrap(),
        "Lifecycle test model",
        NonZeroU32::new(128_000),
        None,
    )
    .with_kind(ModelWorkload::Chat)
    .with_provider("openai");
    descriptor.controls.tools = ModelControlSupport::Supported;

    let selection = ModelSelection {
        selected_model: Some(descriptor.id().clone()),
        role_models: BTreeMap::from([(ModelRole::Default, descriptor.id().clone())]),
    };

    let models_auth = expected_auth.clone();
    let infer_calls = Arc::clone(&turn_calls);

    let app = Router::new()
        .route(
            ROUTE_MODELS,
            get(move |headers: HeaderMap| {
                let auth = models_auth.clone();
                let desc = descriptor.clone();
                let sel = selection.clone();
                async move {
                    let got = headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok());
                    assert_eq!(got, Some(auth.as_str()));
                    let catalog = ModelCatalog::new([desc]).unwrap();
                    let body = serde_json::to_vec(
                        &ModelsListResponse::from_catalog(&catalog).with_selection(sel),
                    )
                    .unwrap();
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(axum::body::Body::from(body))
                        .unwrap()
                }
            }),
        )
        .route(
            ROUTE_INFER,
            post(move |headers: HeaderMap, body: Bytes| {
                let auth = expected_auth.clone();
                let calls = Arc::clone(&infer_calls);
                async move {
                    let got = headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok());
                    assert_eq!(got, Some(auth.as_str()));
                    let _wire: InferWireRequest = serde_json::from_slice(&body).unwrap();
                    let step = calls.fetch_add(1, Ordering::SeqCst);
                    let response = if step == 0 {
                        let call = ToolCall::from_parts(
                            "call-read-1",
                            "Read",
                            json!({"path": "/project/note.txt"}),
                        )
                        .unwrap();
                        InferenceResponse::tool_calls("gpt-5", vec![call]).unwrap()
                    } else {
                        InferenceResponse::text("gpt-5", "Rehydrated answer").unwrap()
                    };
                    let sse =
                        encode_sse_event(&InferWireEvent::Response(Box::new(response))).unwrap();
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "text/event-stream")
                        .body(axum::body::Body::from(sse))
                        .unwrap()
                        .into_response()
                }
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = stopped.await;
            })
            .await;
    });
    ToolGateway {
        url: format!("http://{addr}"),
        stop,
        task,
    }
}

async fn next_turn_event(socket: &mut Socket) -> Value {
    loop {
        let event = frame(socket).await;
        if event["kind"] == "turn" {
            return event;
        }
    }
}

async fn assert_active_turns(
    address: &str,
    handle: &assistant_server::ServerHandle,
    expected: usize,
) {
    assert_eq!(handle.active_turns().await, expected);
    let health = json_body(&http_get(address, "/health", address, "").await);
    assert_eq!(health["active_turns"], expected as u64);
}

async fn start_pending_approval_turn(socket: &mut Socket, project_dir: &std::path::Path) -> Value {
    let picked = round_trip(
        socket,
        json!({"kind": "addProject", "path": project_dir.to_string_lossy()}),
    )
    .await;
    assert_eq!(picked["failed"], false);
    let project_id = picked["project"]["id"].as_str().unwrap().to_owned();
    let key = json!({"thread": "tray-chat", "id": "turn-1"});
    socket
        .send(Message::text(
            json!({
                "kind": "ask",
                "thread": "tray-chat",
                "id": "turn-1",
                "project": project_id,
                "model": "openai/gpt-5",
                "prompt": "Read /project/note.txt",
            })
            .to_string(),
        ))
        .await
        .unwrap();
    loop {
        let ev = next_turn_event(socket).await;
        if ev["event"]["kind"] == "permission" {
            assert_eq!(ev["event"]["step"], 1);
            assert_eq!(ev["event"]["request"], 1);
            return key;
        }
        assert_ne!(ev["event"]["kind"], "failed", "unexpected failure: {ev}");
    }
}

#[tokio::test]
async fn health_reports_active_turns_and_reopened_window_rehydrates_live_approval() {
    time::timeout(Duration::from_secs(15), async {
        let gw_token = "lifecycle-gw-token";
        let gw = spawn_tool_approval_gateway(gw_token).await;

        let temp = tempfile::tempdir().unwrap();
        let project_dir = temp.path().join("Demo");
        std::fs::create_dir(&project_dir).unwrap();
        std::fs::write(project_dir.join("note.txt"), "Tray rehydration test").unwrap();

        let gateway_config = GatewayConfig::from_url(&gw.url)
            .unwrap()
            .with_token(SecretString::new(gw_token).unwrap());
        let server = Server::bind()
            .await
            .unwrap()
            .with_catalog(Catalog::with_gateway(gateway_config));
        let handle = server.handle();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap().to_owned();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move {
            let _ = stopped.await;
        }));

        let mut window_one = authenticated_window(&address, &origin, &token).await;
        let key = start_pending_approval_turn(&mut window_one, &project_dir).await;

        // Turn is active before and after destroying window 1 to tray.
        assert_active_turns(&address, &handle, 1).await;
        window_one.close(None).await.unwrap();
        drop(window_one);
        assert_active_turns(&address, &handle, 1).await;

        // Fresh window reopened from tray sends history=true with empty recover.
        let (mut window_two, ready) = rejoin(
            &address,
            &origin,
            json!({"token": token, "history": true, "recover": []}),
        )
        .await;
        assert_eq!(ready["active"], json!([key]));
        assert_eq!(frame(&mut window_two).await["kind"], "historyComplete");
        let restored = resumed(&mut window_two).await;
        assert_eq!(restored["key"], key);
        assert_eq!(
            restored["resume"]["approval"],
            json!({"step": 1, "request": 1})
        );
        assert_eq!(
            restored["restore"]["input"]["prompt"],
            "Read /project/note.txt"
        );

        while next_turn_event(&mut window_two).await["event"]["kind"] != "permission" {}

        window_two
            .send(Message::text(
                json!({
                    "kind": "decide",
                    "key": key,
                    "step": 1,
                    "request": 1,
                    "decision": "once",
                })
                .to_string(),
            ))
            .await
            .unwrap();

        let answer_text = loop {
            let ev = next_turn_event(&mut window_two).await;
            assert_ne!(ev["event"]["kind"], "failed", "unexpected failure: {ev}");
            if ev["event"]["kind"] == "answer" {
                break ev["event"]["text"].as_str().unwrap().to_owned();
            }
        };
        assert_eq!(answer_text, "Rehydrated answer");

        let deadline = time::Instant::now() + Duration::from_secs(3);
        while handle.active_turns().await != 0 && time::Instant::now() < deadline {
            time::sleep(Duration::from_millis(20)).await;
        }
        assert_active_turns(&address, &handle, 0).await;

        let _ = stop.send(());
        task.await.unwrap().unwrap();
        let _ = gw.stop.send(());
        gw.task.await.unwrap();
    })
    .await
    .unwrap();
}
