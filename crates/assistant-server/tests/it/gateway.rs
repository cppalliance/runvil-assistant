//! End-to-end WebSocket verification of `assistant-server` routing model
//! discovery (`GET /v1/models`) and streaming turns (`POST /runvil/v1/infer`)
//! through `GatewayBroker` with bearer-token authentication.

use std::collections::BTreeMap;
use std::num::NonZeroU32;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use assistant_inference::Catalog;
use assistant_server::Server;
use axum::Router;
use axum::body::Bytes;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use futures_util::{SinkExt as _, StreamExt as _};
use runvil_context::InferenceResponse;
use runvil_host::client::{
    GatewayConfig, InferWireEvent, InferWireRequest, ModelsListResponse, ROUTE_INFER, ROUTE_MODELS,
    encode_sse_event,
};
use runvil_types::{
    ModelCatalog, ModelControlSupport, ModelDescriptor, ModelId, ModelRole, ModelSelection,
    ModelWorkload, SecretString, StreamBlockPosition, StreamDelta, StreamEvent, ThinkingSupport,
};
use serde_json::Value;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::time;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest as _};

struct MockGateway {
    url: String,
    seen_paths: Arc<Mutex<Vec<String>>>,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

async fn spawn_mock_gateway(token: &str) -> MockGateway {
    let expected_auth = format!("Bearer {token}");
    let seen_paths = Arc::new(Mutex::new(Vec::<String>::new()));

    let mut descriptor = ModelDescriptor::new(
        ModelId::new("openai", "gpt-5").unwrap(),
        "Gateway test model",
        NonZeroU32::new(128_000),
        Some(ThinkingSupport::Switchable),
    )
    .with_kind(ModelWorkload::Chat)
    .with_provider("openai")
    .with_effort_levels(vec!["low".into(), "high".into()]);
    descriptor.controls.tools = ModelControlSupport::Supported;

    let selection = ModelSelection {
        selected_model: Some(descriptor.id().clone()),
        role_models: BTreeMap::from([(ModelRole::Default, descriptor.id().clone())]),
    };

    let models_auth = expected_auth.clone();
    let models_paths = Arc::clone(&seen_paths);
    let infer_paths = Arc::clone(&seen_paths);

    let app = Router::new()
        .route(
            ROUTE_MODELS,
            get(move |headers: HeaderMap| {
                let auth = models_auth.clone();
                let paths = Arc::clone(&models_paths);
                let desc = descriptor.clone();
                let sel = selection.clone();
                async move {
                    let got = headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok());
                    assert_eq!(got, Some(auth.as_str()));
                    paths.lock().unwrap().push(ROUTE_MODELS.to_owned());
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
                let paths = Arc::clone(&infer_paths);
                async move {
                    let got = headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok());
                    assert_eq!(got, Some(auth.as_str()));
                    paths.lock().unwrap().push(ROUTE_INFER.to_owned());
                    let wire: InferWireRequest = serde_json::from_slice(&body).unwrap();
                    assert!(wire.stream);
                    assert_eq!(wire.request.model().server(), "openai");
                    assert_eq!(wire.request.model().name(), "gpt-5");
                    gateway_sse_reply()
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
    MockGateway {
        url: format!("http://{addr}"),
        seen_paths,
        stop,
        task,
    }
}

fn gateway_sse_reply() -> Response {
    let pos = StreamBlockPosition {
        message: 0,
        block: 0,
    };
    let mut sse = String::new();
    for chunk in ["Gateway ", "answer"] {
        sse.push_str(
            &encode_sse_event(&InferWireEvent::Event(StreamEvent::BlockDelta {
                at: pos,
                piece: StreamDelta::Text(chunk.into()),
            }))
            .unwrap(),
        );
    }
    let final_reply = InferenceResponse::text("gpt-5", "Gateway answer").unwrap();
    sse.push_str(&encode_sse_event(&InferWireEvent::Response(Box::new(final_reply))).unwrap());
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .body(axum::body::Body::from(sse))
        .unwrap()
        .into_response()
}

#[tokio::test]
async fn server_discovers_models_and_streams_turn_via_gateway_broker() {
    let token = "server-gateway-token";
    let gw = spawn_mock_gateway(token).await;

    let gateway_config = GatewayConfig::from_url(&gw.url)
        .unwrap()
        .with_token(SecretString::new(token).unwrap());
    let server = Server::bind()
        .await
        .unwrap()
        .with_catalog(Catalog::with_gateway(gateway_config));
    let origin = server.origin();
    let window_token = server.window_token();
    let address = origin.strip_prefix("http://").unwrap().to_owned();
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(server.serve(async move {
        let _ = stopped.await;
    }));

    let mut request = format!("ws://{address}/socket")
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("origin", origin.parse().unwrap());
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    socket
        .send(Message::text(
            serde_json::json!({ "token": window_token }).to_string(),
        ))
        .await
        .unwrap();

    // 1. Ready event reports saved roles and providers from GET /v1/models.
    let ready = next_json(&mut socket).await;
    assert_eq!(ready["kind"], "ready");
    assert_eq!(ready["models"]["default"], "openai/gpt-5");
    assert_eq!(ready["providers"], serde_json::json!(["openai"]));

    // 2. Browse queries GET /v1/models?provider=openai&discover=true.
    socket
        .send(Message::text(
            r#"{"kind":"browse","id":"cat-1","provider":"openai"}"#,
        ))
        .await
        .unwrap();
    let catalog_event = loop {
        let parsed = next_json(&mut socket).await;
        if parsed["kind"] == "catalog" {
            break parsed;
        }
    };
    assert_eq!(catalog_event["id"], "cat-1");
    assert_eq!(catalog_event["models"]["openai/gpt-5"], 128_000);

    // 3. Ask streams through POST /runvil/v1/infer and delivers preview + answer.
    socket
        .send(Message::text(
            r#"{"kind":"ask","thread":"gw-chat","id":"turn-1","prompt":"Say hi","model":"openai/gpt-5","plugins":[]}"#,
        ))
        .await
        .unwrap();

    let mut previews = String::new();
    let mut final_text = None;
    let deadline = time::Instant::now() + Duration::from_secs(5);
    while time::Instant::now() < deadline {
        let parsed = next_json(&mut socket).await;
        if parsed["kind"] == "turn" {
            let ev = &parsed["event"];
            if ev["kind"] == "preview"
                && let Some(chunk) = ev["text"].as_str()
            {
                previews.push_str(chunk);
            }
            assert!(ev["kind"] != "failed", "unexpected turn failure: {ev}");
            if ev["kind"] == "answer" {
                final_text = ev["text"].as_str().map(str::to_owned);
                break;
            }
        }
    }
    assert_eq!(previews, "Gateway answer");
    assert_eq!(final_text.as_deref(), Some("Gateway answer"));

    let paths = gw.seen_paths.lock().unwrap().clone();
    assert!(paths.iter().any(|p| p == ROUTE_MODELS));
    assert!(paths.iter().any(|p| p == ROUTE_INFER));

    let _ = stop.send(());
    task.await.unwrap().unwrap();
    let _ = gw.stop.send(());
    gw.task.await.unwrap();
}

async fn next_json(socket: &mut crate::Socket) -> Value {
    loop {
        let frame = time::timeout(Duration::from_secs(5), socket.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        if let Message::Text(text) = frame {
            return serde_json::from_str(&text).unwrap();
        }
    }
}
