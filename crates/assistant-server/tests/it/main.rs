//! Verify the same loopback server, resources and socket as the desktop.

mod approval_mode;
mod archiving;
mod chat_instructions;
mod chat_settings;
mod gateway;
mod idle_drafts;
mod images;
mod independent;
mod interrupted;
mod lifecycle;
mod persistence;
mod plugin_details;
mod plugins;
mod queued_drafts;
mod read_state;
mod tool_limit;
mod tool_limit_queue;

use std::time::Duration;

use assistant_server::Server;
use futures_util::{SinkExt as _, StreamExt as _};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::sync::oneshot;
use tokio::time;
use tokio_tungstenite::tungstenite::{Error, Message, client::IntoClientRequest as _};

// Persistence/replay tests need Ready without consulting the developer's daemon.
// Each listener gets a fresh catalog; the guard also cleans up after test failure.
struct EmptyCatalog {
    url: String,
    task: tokio::task::JoinHandle<()>,
}

impl EmptyCatalog {
    async fn start() -> Self {
        let app = axum::Router::new().route(
            runvil_host::client::ROUTE_MODELS,
            axum::routing::get(|| async {
                let models = runvil_types::ModelCatalog::new([]).unwrap();
                axum::Json(runvil_host::client::ModelsListResponse::from_catalog(
                    &models,
                ))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Self { url, task }
    }

    fn catalog(&self) -> assistant_inference::Catalog {
        assistant_inference::Catalog::with_gateway(
            runvil_host::client::GatewayConfig::from_url(&self.url).unwrap(),
        )
    }

    async fn open_server(&self, path: &std::path::Path) -> Server {
        Server::open(path)
            .await
            .unwrap()
            .with_catalog(self.catalog())
    }
}

impl Drop for EmptyCatalog {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn get(address: &str, path: &str, host: &str, extra: &str) -> String {
    let mut tcp = TcpStream::connect(address).await.unwrap();
    let req = format!("GET {path} HTTP/1.1\r\nHost: {host}\r\n{extra}Connection: close\r\n\r\n");
    tcp.write_all(req.as_bytes()).await.unwrap();
    let mut result = String::new();
    tcp.read_to_string(&mut result).await.unwrap();
    result
}

#[tokio::test]
async fn launch_serve_and_close() {
    time::timeout(Duration::from_secs(10), exercise_session())
        .await
        .unwrap();
}

#[tokio::test]
async fn csp_connect_src_allows_windows_and_unix_tauri_ipc_origins() {
    let server = Server::bind().await.unwrap();
    let origin = server.origin();
    let address = origin.strip_prefix("http://").unwrap();
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(server.serve(async move {
        let _ = stopped.await;
    }));

    let response = get(address, "/", address, "").await;
    assert!(response.starts_with("HTTP/1.1 200"));
    let (head, _) = response.split_once("\r\n\r\n").expect("HTTP response head");
    let csp = head
        .lines()
        .skip(1)
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.trim()
                .eq_ignore_ascii_case("content-security-policy")
                .then(|| value.trim())
        })
        .expect("Content-Security-Policy header must be present");
    let connect_src = csp
        .split(';')
        .map(str::trim)
        .find(|directive| directive.starts_with("connect-src "))
        .expect("CSP must include a connect-src directive");
    let sources: Vec<&str> = connect_src.split_whitespace().skip(1).collect();
    assert!(
        sources.contains(&"http://ipc.localhost"),
        "connect-src must allow http://ipc.localhost, got: {connect_src}"
    );
    assert!(
        sources.contains(&"ipc://localhost"),
        "connect-src must allow ipc://localhost, got: {connect_src}"
    );

    let _ = stop.send(());
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn close_with_a_partly_loaded_window() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::open(dir.path()).await.unwrap();
    let origin = server.origin();
    let address = origin.strip_prefix("http://").unwrap();
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(server.serve(async move {
        stopped.await.unwrap();
    }));
    let mut loading = TcpStream::connect(address).await.unwrap();
    loading
        .write_all(b"GET /app.js HTTP/1.1\r\nHost: ")
        .await
        .unwrap();
    assert!(
        get(address, "/", address, "")
            .await
            .starts_with("HTTP/1.1 200")
    );
    stop.send(()).unwrap();
    time::timeout(Duration::from_secs(2), task)
        .await
        .expect("close must not wait on the browser")
        .unwrap()
        .unwrap();
    assert!(TcpStream::connect(address).await.is_err());
}

async fn exercise_session() {
    let root = tempfile::tempdir().unwrap();
    let paths = project_paths(root.path());
    let server = Server::bind().await.unwrap();
    let origin = server.origin();
    let token = server.window_token();
    let address = origin.strip_prefix("http://").unwrap();
    assert!(address.starts_with("127.0.0.1:"));
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(server.serve(async move {
        stopped.await.unwrap();
    }));
    for (path, mime, content) in [
        ("/", "text/html", "id=\"prompt\""),
        ("/app.js", "text/javascript", "/socket"),
        ("/find-regex-worker.js", "text/javascript", "postMessage"),
        ("/app.css", "text/css", ".composer"),
    ] {
        let response = get(address, path, address, "").await;
        assert!(response.starts_with("HTTP/1.1 200"));
        assert!(response.contains(mime));
        assert!(response.contains(content));
        assert!(!response.contains(&token));
    }

    for (path, host, header, status) in [
        ("/", "example.org", "", 403),
        ("/find-regex-worker.js", "example.org", "", 403),
        (
            "/find-regex-worker.js",
            address,
            "Sec-Fetch-Site: cross-site\r\n",
            403,
        ),
        ("/", address, "Sec-Fetch-Site: cross-site\r\n", 403),
        ("/%2e%2e/Cargo.toml", address, "", 404),
        ("/missing.js", address, "", 404),
    ] {
        assert!(
            get(address, path, host, header)
                .await
                .starts_with(&format!("HTTP/1.1 {status}"))
        );
    }

    let mut socket = authenticated_window(address, &origin, &token).await;
    exercise_picker(&mut socket, &paths).await;

    for command in [
        r#"{"kind":"stop","key":{"thread":"thread","id":"late"}}"#,
        r#"{"kind":"decide","key":{"thread":"other","id":"late"},"step":1,"request":1,"decision":"once"}"#,
        r#"{"kind":"ask","thread":"thread","id":"test","prompt":"hello","model":" "}"#,
    ] {
        socket.send(Message::text(command)).await.unwrap();
    }
    let event = frame(&mut socket).await;
    assert_eq!(event["kind"], "turn");
    assert_eq!(event["event"]["kind"], "failed");
    assert_eq!(event["key"], json!({"thread":"thread","id":"test"}));
    assert_eq!(event["event"]["id"], "test");
    socket.send(Message::text(
        r#"{"kind":"ask","thread":"thread","id":"unknown","project":"C:/unregistered","prompt":"hello","model":" "}"#
    )).await.unwrap();
    let event = frame(&mut socket).await;
    let refusal = event.to_string();
    assert_eq!(event["key"], json!({"thread":"thread","id":"unknown"}));
    assert_eq!(event["event"]["id"], "unknown");
    assert_eq!(event["kind"], "turn");
    assert_eq!(event["event"]["kind"], "failed");
    assert!(refusal.contains("Project unavailable"));
    assert!(!refusal.contains("unregistered"));
    for _ in 0..2 {
        socket
            .send(Message::text(r#"{"kind":"delete","thread":"thread"}"#))
            .await
            .unwrap();
        let removed = frame(&mut socket).await;
        assert_eq!(
            removed,
            serde_json::json!({
                "kind": "deletion", "thread": "thread", "removed": true,
            })
        );
    }
    stop.send(()).unwrap();
    task.await.unwrap().unwrap();
    loop {
        match socket.next().await {
            Some(Ok(Message::Close(_))) => break,
            Some(Ok(Message::Text(text))) => assert_eq!(
                serde_json::from_str::<Value>(&text).unwrap()["kind"],
                "readStates"
            ),
            other => panic!("expected close, got {other:?}"),
        }
    }
    assert!(TcpStream::connect(address).await.is_err());
}

fn project_paths(root: &std::path::Path) -> Vec<String> {
    let project = root.join("Runvil");
    let other = root.join("second").join("Runvil");
    let unsafe_name = root.join("demo\u{202e}");
    let multilingual = root.join("مشروع-שלום");
    std::fs::create_dir(&unsafe_name).unwrap();
    std::fs::create_dir(&multilingual).unwrap();
    std::fs::create_dir(&project).unwrap();
    std::fs::write(project.join("main.rs"), "unsent source").unwrap();
    std::fs::create_dir_all(&other).unwrap();
    [
        String::new(),
        root.join("missing").to_string_lossy().into_owned(),
        project.to_string_lossy().into_owned(),
        project.to_string_lossy().into_owned(),
        other.to_string_lossy().into_owned(),
        unsafe_name.to_string_lossy().into_owned(),
        multilingual.to_string_lossy().into_owned(),
    ]
    .into_iter()
    .collect()
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

async fn round_trip(socket: &mut Socket, command: Value) -> Value {
    socket
        .send(Message::text(command.to_string()))
        .await
        .unwrap();
    frame(socket).await
}

async fn rejoin(address: &str, origin: &str, hello: Value) -> (Socket, Value) {
    let mut request = format!("ws://{address}/socket")
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("origin", origin.parse().unwrap());
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let ready = round_trip(&mut socket, hello).await;
    assert_eq!(ready["kind"], "ready");
    (socket, ready)
}

#[tokio::test]
async fn queued_submission_alone_preserves_the_remaining_draft_and_order() {
    time::timeout(Duration::from_secs(10), async {
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let mut socket = authenticated_window(address, &origin, &token).await;
        let key = json!({"thread":"chat","id":"queued"});
        let input = json!({"thread":"chat","id":"queued","prompt":"Repeat","model":" "});
        let queue = json!([{"id":"second","text":"Repeat","plugins":null},{"id":"third","text":"  Last\n","plugins":null}]);
        let mut ask = json!({"kind":"askQueued","input":input,
            "remaining":{"text":"  Unsent\n","queue":queue}});

        // Reject a corrupt queue before accepting the turn ID.
        ask["remaining"]["queue"][1]["id"] = "second".into();
        let rejected = round_trip(&mut socket, ask.clone()).await;
        assert_eq!(rejected["kind"], "turn");
        assert_eq!(rejected["event"]["kind"], "failed");
        assert!(!rejected.to_string().contains("Unsent"));
        ask["remaining"]["queue"] = queue.clone();
        // Blank selector fails locally. The submission is the only write
        // before disconnect, so no later draft update can repair the state.
        let result = round_trip(&mut socket, ask).await;
        assert_eq!(result["kind"], "turn");
        assert_eq!(result["event"]["kind"], "failed");
        socket.close(None).await.unwrap();
        let (mut socket, ready) = rejoin(
            address,
            &origin,
            json!({
                "token":token,"recover":[{"key":key,"seen":0,"restore":true}]
            }),
        )
        .await;
        assert!(ready.get("restore").is_none());
        let resumed = resumed(&mut socket).await;
        let restored = &resumed["restore"];
        assert_eq!(restored["input"]["prompt"], "Repeat");
        assert!(!restored["input"].to_string().contains("Unsent"));
        assert_eq!(restored["followUp"], "  Unsent\n");
        assert_eq!(restored["queue"], queue);
        assert_eq!(restored["steering"], Value::Null);
        assert_eq!(frame(&mut socket).await, result);
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn browsing_project_files_is_local_and_preserves_the_last_turn() {
    time::timeout(Duration::from_secs(12), async {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("Chosen");
        std::fs::create_dir_all(folder.join("docs")).unwrap();
        std::fs::create_dir(folder.join(".git")).unwrap();
        std::fs::write(folder.join("docs/note.md"), "# Notes\n\n日本語\n").unwrap();
        std::fs::write(folder.join("data.bin"), b"private\0bytes").unwrap();
        std::fs::write(folder.join(".git/config"), "private").unwrap();
        std::fs::write(temp.path().join("outside.md"), "private").unwrap();
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let address = origin.strip_prefix("http://").unwrap();
        let mut socket = authenticated_window(address, &origin, &token).await;
        let picked = round_trip(
            &mut socket,
            json!({"kind":"addProject","path":folder.to_string_lossy()}),
        )
        .await;
        let project = picked["project"]["id"].as_str().unwrap();

        // A blank selector fails locally before any provider or MCP connection.
        let input = json!({
            "thread":"chat", "id":"before", "project":project, "model":" ",
            "effort":"low", "maxTokens":1024, "maxToolCalls":null, "chatInstructions":null, "mcp":"example", "prompt":"Private prompt", "plugins":null,
            "instructions":{"path":"/project/AGENTS.md", "text":"Reviewed copy\n"},
            "quotes":["Quoted passage"],
            "files":[
                {"kind":"text", "name":"inline.txt", "text":"Private text"},
                {"kind":"toolFile", "name":"notes.txt", "text":"Private attachment"},
                {"kind":"image", "data":"data:image/jpeg;base64,/9j/4A=="}
            ]
        });
        let mut ask = input.clone();
        ask["kind"] = "ask".into();
        let original = round_trip(&mut socket, ask).await;
        assert_eq!(original["kind"], "turn");
        assert_eq!(original["event"]["kind"], "failed");
        exercise_project_panel(&mut socket, project).await;
        socket.close(None).await.unwrap();

        // Neither listing names nor viewing a file may submit a new turn.
        let mut hello = json!({
            "token": token, "recover": [{"key":{"thread":"chat", "id":"before"}, "seen":0}],
        });
        let (mut socket, _) = rejoin(address, &origin, hello.clone()).await;
        let ready = resumed(&mut socket).await;
        assert_eq!(ready["resume"]["id"], "before");
        assert_eq!(ready.get("restore"), Some(&Value::Null));
        assert!(!ready.to_string().contains("Private attachment"));
        assert_eq!(frame(&mut socket).await, original);
        socket.close(None).await.unwrap();

        // Only the explicitly reloading window needs the user message.
        hello["recover"][0]["restore"] = true.into();
        let (mut socket, _) = rejoin(address, &origin, hello).await;
        let ready = resumed(&mut socket).await;
        assert!(!ready.to_string().contains(&token));
        assert!(
            !ready
                .to_string()
                .contains(temp.path().file_name().unwrap().to_str().unwrap())
        );
        let elapsed = ready["restore"]["elapsedMs"].as_u64().unwrap();
        assert_eq!(
            ready["restore"],
            json!({
                "input": input, "followUp": "", "queue": [], "steering": null, "elapsedMs": elapsed
            })
        );
        assert_eq!(frame(&mut socket).await, original);
        socket.close(None).await.unwrap();
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

async fn exercise_project_panel(socket: &mut Socket, project: &str) {
    let root = round_trip(
        socket,
        json!({
            "kind":"listFolder", "id":"root", "project":project, "path":"/project",
        }),
    )
    .await;
    assert_eq!(root["kind"], "folder");
    assert_eq!(root["id"], "root");
    assert_eq!(
        root["entries"],
        json!([
            {"name":"docs","directory":true}, {"name":"data.bin","directory":false},
        ])
    );
    let nested = round_trip(
        socket,
        json!({
            "kind":"listFolder", "id":"nested", "project":project, "path":"/project/docs",
        }),
    )
    .await;
    assert_eq!(nested["kind"], "folder");
    assert_eq!(nested["id"], "nested");
    assert_eq!(
        nested["entries"],
        json!([{"name":"note.md","directory":false}])
    );

    for (handle, folder, file) in [
        ("unregistered", "/project", "/project/docs/note.md"),
        (project, "/project/..", "/project/../outside.md"),
        (project, "/project/.git", "/project/.git/config"),
        (project, "/project/missing", "/project/missing"),
        (project, "/project/data.bin", "/project/data.bin"),
    ] {
        for (command, path, expected, field) in [
            ("listFolder", folder, "folder", "entries"),
            ("previewFile", file, "filePreview", "content"),
        ] {
            let reply = round_trip(
                socket,
                json!({
                    "kind":command, "id":"blocked", "project":handle, "path":path,
                }),
            )
            .await;
            assert_eq!(reply["kind"], expected);
            assert_eq!(reply["id"], "blocked");
            assert_eq!(reply.get(field), Some(&Value::Null), "{path}");
            let error = reply["error"].as_str().unwrap();
            assert_ne!(error.trim(), "");
            assert!(!error.contains("private") && !error.contains("outside.md"));
        }
    }

    let preview = round_trip(
        socket,
        json!({
            "kind":"previewFile", "id":"note", "project":project, "path":"/project/docs/note.md",
        }),
    )
    .await;
    assert_eq!(preview["kind"], "filePreview");
    assert_eq!(preview["id"], "note");
    assert_eq!(
        preview["content"],
        json!({"kind":"text", "text":"# Notes\n\n日本語\n"})
    );
}

#[tokio::test]
async fn reconnect_only_returns_the_matching_turn_and_forget_removes_it() {
    time::timeout(Duration::from_secs(12), async {
        let discovery = EmptyCatalog::start().await;
        let server = Server::bind()
            .await
            .unwrap()
            .with_catalog(discovery.catalog());
        let origin = server.origin();
        let token = server.window_token();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let address = origin.strip_prefix("http://").unwrap();
        let mut socket = authenticated_window(address, &origin, &token).await;
        // Invalid local input completes deterministically without a provider.
        socket
            .send(Message::text(
                r#"{"kind":"ask","thread":"chat","id":"a","prompt":"","model":" "}"#,
            ))
            .await
            .unwrap();
        let original = frame(&mut socket).await;
        assert_eq!(original["kind"], "turn");
        assert_eq!(original["event"]["kind"], "failed");
        let late = round_trip(
            &mut socket,
            json!({
                "kind":"steer", "key":{"thread":"chat","id":"a"}, "request":"late", "text":"Wait",
            }),
        )
        .await;
        assert_eq!(late["kind"], "steerRejected");
        assert_eq!(late["key"], json!({"thread":"chat","id":"a"}));
        assert_eq!(late["request"], "late");
        // A rejection is not a replay item or a replacement for the original failure.
        socket.close(None).await.unwrap();

        for (thread, id, seen, expected) in [
            ("other", "a", 0, false),
            ("chat", "b", 0, false),
            ("chat", "a", 1, false),
            ("chat", "a", 2, false),
            ("chat", "a", 0, true),
            ("chat", "a", 0, false),
        ] {
            let (mut socket, ready) = rejoin(
                address,
                &origin,
                json!({
                    "token": token, "recover": [{"key":{"thread": thread, "id": id}, "seen":seen, "restore":true}],
                }),
            )
            .await;
            assert!(ready.get("resume").is_none());
            let ready = resumed(&mut socket).await;
            assert_eq!(ready["key"], json!({"thread":thread,"id":id}));
            if expected {
                assert_eq!(
                    ready["resume"],
                    serde_json::json!({"id":"a", "approval":null, "approvalsForTurn":false, "steering":null, "through":1})
                );
                assert_eq!(ready["restore"]["input"]["thread"], thread);
                assert_eq!(ready["restore"]["input"]["id"], id);
                assert_eq!(frame(&mut socket).await, original);
                socket
                    .send(Message::text(r#"{"kind":"delete","thread":"chat"}"#))
                    .await
                    .unwrap();
                assert_eq!(frame(&mut socket).await["removed"], true);
            } else {
                assert!(ready["resume"].is_null());
                assert!(ready["restore"].is_null());
            }
            socket.close(None).await.unwrap();
        }
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

async fn resumed(socket: &mut Socket) -> Value {
    let event = frame(socket).await;
    assert_eq!(event["kind"], "resumed");
    event
}

// Existing scenarios observe their requested events; read-state ordering has
// dedicated raw-frame coverage in read_state.rs.
async fn frame(socket: &mut Socket) -> serde_json::Value {
    loop {
        let event = raw_frame(socket).await;
        if event["kind"] != "readStates" {
            return event;
        }
    }
}

async fn raw_frame(socket: &mut Socket) -> serde_json::Value {
    let text = socket.next().await.unwrap().unwrap().into_text().unwrap();
    serde_json::from_str(&text).unwrap()
}

async fn authenticated_window(address: &str, origin: &str, token: &str) -> Socket {
    let url = format!("ws://{address}/socket");
    for bad in [None, Some("http://example.org"), Some("http://127.0.0.1:0")] {
        let mut request = url.as_str().into_client_request().unwrap();
        if let Some(bad) = bad {
            request.headers_mut().insert("origin", bad.parse().unwrap());
        }
        let result = tokio_tungstenite::connect_async(request).await;
        assert!(matches!(result, Err(Error::Http(response)) if response.status() == 403));
    }

    let mut request = url.as_str().into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", origin.parse().unwrap());
    let (mut other, _) = tokio_tungstenite::connect_async(request.clone())
        .await
        .unwrap();
    other
        .send(Message::text(
            r#"{"token":"wrong token","recover":[{"key":{"thread":"a","id":"1"},"restore":true}]}"#,
        ))
        .await
        .unwrap();
    assert!(matches!(other.next().await, Some(Ok(Message::Close(_)))));
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    socket
        .send(Message::text(
            serde_json::json!({
                "token": token
            })
            .to_string(),
        ))
        .await
        .unwrap();
    let ready = socket.next().await.unwrap().unwrap().into_text().unwrap();
    let event: serde_json::Value = serde_json::from_str(&ready).unwrap();
    assert_eq!(event["kind"], "ready");
    assert_eq!(event["approvalsDisabled"], false);
    assert!(event.get("resume").is_none());
    assert_eq!(event["projects"], serde_json::json!([]));
    socket
}

async fn exercise_picker(socket: &mut Socket, paths: &[String]) {
    let mut picked = Vec::new();
    for path in paths {
        socket
            .send(Message::text(
                serde_json::json!({"kind":"addProject","path":path}).to_string(),
            ))
            .await
            .unwrap();
        let text = socket.next().await.unwrap().unwrap().into_text().unwrap();
        let event: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(event["kind"], "projectPicked");
        assert!(event["project"].get("path").is_none());
        picked.push(event);
    }
    assert!(picked[0]["project"].is_null());
    assert_eq!(picked[0]["failed"], true);
    assert_eq!(picked[1]["failed"], true);
    assert_eq!(picked[2]["project"]["name"], "Runvil");
    assert_eq!(picked[2], picked[3]);
    assert_eq!(picked[4]["project"]["name"], "Runvil (2)");
    assert_ne!(picked[4]["project"]["id"], picked[2]["project"]["id"]);
    assert_eq!(picked[5]["failed"], true);
    assert!(picked[5]["project"].is_null());
    assert_eq!(picked[6]["project"]["name"], "مشروع-שלום");
    assert_eq!(picked[6]["failed"], false);
    let id = &picked[2]["project"]["id"];
    let request = serde_json::json!({"kind":"findFiles","id":"match","project":id,"query":"main"});
    socket
        .send(Message::text(request.to_string()))
        .await
        .unwrap();
    let frame = socket.next().await.unwrap().unwrap().into_text().unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&frame).unwrap(),
        serde_json::json!({"kind":"fileMatches","id":"match","paths":["/project/main.rs"]})
    );
    for name in ["Renamed", "Runvil (2)"] {
        let request = serde_json::json!({"kind":"renameProject","id":id,"name":name});
        socket
            .send(Message::text(request.to_string()))
            .await
            .unwrap();
        let frame = socket.next().await.unwrap().unwrap().into_text().unwrap();
        let reply: serde_json::Value = serde_json::from_str(&frame).unwrap();
        assert_eq!(reply["kind"], "projectRenamed");
        if name == "Renamed" {
            assert_eq!(reply["project"], serde_json::json!({"id":id,"name":name}));
        } else {
            assert!(reply["project"].is_null());
        }
    }
}

#[tokio::test]
async fn a_late_socket_cannot_overwrite_a_reloaded_draft_after_the_terminal() {
    async fn edit(socket: &mut Socket, key: &Value, draft: &str, queue: Value) {
        let message = json!({"kind":"rememberFollowUp", "key":key, "text":draft, "queue":queue});
        socket
            .send(Message::text(message.to_string()))
            .await
            .unwrap();
        // Fence this socket's write with a local, side-effect-free request.
        let fence = json!({"kind":"listFolder","id":"fence","project":"missing","path":"/project"});
        assert_eq!(round_trip(socket, fence).await["kind"], "folder");
    }

    time::timeout(Duration::from_secs(12), async {
        let server = Server::bind().await.unwrap();
        let token = server.window_token();
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let (mut first, _) = rejoin(address, &origin, json!({"token":token})).await;
        let key = json!({"thread":"chat","id":"turn"});
        // A blank model fails locally. The user has not seen the terminal yet.
        let ask = json!({"kind":"ask","thread":"chat","id":"turn","model":" ","prompt":"Original"});
        let result = round_trip(&mut first, ask).await;
        assert_eq!(result["kind"], "turn");
        assert_eq!(result["event"]["kind"], "failed");
        let queued = json!([{"id":"one","text":"Remove me","plugins":null}]);
        edit(&mut first, &key, "draft", queued.clone()).await;
        let hello = json!({"token":token,"recover":[{"key":key,"seen":0,"restore":true}]});
        let (mut current, _) = rejoin(address, &origin, hello.clone()).await;
        let ready = resumed(&mut current).await;
        assert_eq!(ready["restore"]["queue"], queued);
        assert_eq!(frame(&mut current).await, result);
        edit(&mut current, &key, "revised", json!([])).await;
        edit(&mut first, &key, "stale", queued).await;

        let (mut last, _) = rejoin(address, &origin, hello).await;
        let ready = resumed(&mut last).await;
        assert_eq!(ready["restore"]["followUp"], "revised");
        assert_eq!(ready["restore"]["queue"], json!([]));
        assert_eq!(frame(&mut last).await, result);
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn deleted_first_draft_must_not_reappear_after_a_late_remember() {
    async fn remember(socket: &mut Socket, items: Value) {
        let command = json!({"kind":"remember","drafts":{"items":items,"selected":0,"appearance":assistant_protocol::Appearance::default()}});
        socket
            .send(Message::text(command.to_string()))
            .await
            .unwrap();
        let fence = json!({"kind":"listFolder","id":"fence","project":"missing","path":"/project"});
        assert_eq!(round_trip(socket, fence).await["kind"], "folder");
    }
    time::timeout(Duration::from_secs(12), async {
        let server = Server::bind().await.unwrap();
        let token = server.window_token();
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let hello = json!({"token":token});
        let (mut old, _) = rejoin(address, &origin, hello.clone()).await;
        let draft = |id, text| {
            json!({
                "id":id,"model":" ","title":null,"text":text,"project":null,"effort":null,"maxTokens":null,"maxToolCalls":null,"chatInstructions":null,"pinned":false,"plugins":null
            })
        };
        let id = uuid::Uuid::new_v4().to_string();
        let keep = draft(uuid::Uuid::new_v4().to_string(), "keep me");
        let previous = json!([keep, draft(id.clone(), "delete me")]);
        remember(&mut old, previous.clone()).await;
        let (mut current, ready) = rejoin(address, &origin, hello.clone()).await;
        assert_eq!(ready["drafts"]["items"], previous);
        let command = json!({"kind":"delete","thread":id});
        assert_eq!(round_trip(&mut current, command).await["removed"], true);
        remember(&mut current, json!([keep])).await;
        remember(&mut old, previous).await;
        let (_, ready) = rejoin(address, &origin, hello).await;
        assert_eq!(ready["drafts"]["items"], json!([keep]));
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn delete_survives_lost_ack_restart_and_other_draft_edits() {
    async fn remember(socket: &mut Socket, rows: &Value) {
        let command = json!({"kind":"remember","drafts":rows});
        socket
            .send(Message::text(command.to_string()))
            .await
            .unwrap();
        let fence = json!({"kind":"listFolder","id":"fence","project":"missing","path":"/project"});
        assert_eq!(round_trip(socket, fence).await["kind"], "folder");
    }
    time::timeout(Duration::from_secs(12), async {
        let discovery = EmptyCatalog::start().await;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let rows: Vec<_> = (0..3).map(|_| json!({
            "id":uuid::Uuid::new_v4().to_string(), "model":"test","text":"Same text",
            "title":null,"effort":null,"plugins":null,"project":null,"pinned":false
        })).collect();
        let original = json!({"items":rows,"selected":2,"appearance":assistant_protocol::Appearance::default()});
        std::fs::write(&path, original.to_string()).unwrap();
        let server = discovery.open_server(dir.path()).await;
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let hello = json!({"token":server.window_token()});
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let (mut old, ready) = rejoin(address, &origin, hello.clone()).await;
        let mut stale = ready["drafts"].clone();
        let rows = stale["items"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        let ids = rows
            .iter()
            .map(|row| row["id"].as_str().unwrap().to_string())
            .collect::<Vec<_>>();
        assert_eq!(
            ids.iter().collect::<std::collections::HashSet<_>>().len(),
            3
        );
        assert!(ids.iter().all(|id| uuid::Uuid::parse_str(id).is_ok()));
        let delete = json!({"kind":"delete","thread":ids[1]});
        // Browser disappears after Rust processed Delete. No updated snapshot.
        assert_eq!(round_trip(&mut old, delete.clone()).await["removed"], true);
        let (mut current, ready) = rejoin(address, &origin, hello.clone()).await;
        assert_eq!(ready["drafts"]["items"].as_array().unwrap().len(), 2);
        assert_eq!(ready["drafts"]["selected"], 1);
        assert_eq!(ready["drafts"]["items"][0]["id"], ids[0]);
        assert_eq!(ready["drafts"]["items"][1]["id"], ids[2]);
        // Same document retries deletion and reasserts a stale list before the reply.
        assert_eq!(round_trip(&mut current, delete).await["removed"], true);
        stale["items"][2]["text"] = json!("New text");
        remember(&mut current, &stale).await;
        assert_eq!(
            round_trip(&mut old, json!({"kind":"delete","thread":ids[0]})).await["removed"],
            false
        );
        stale["items"][2]["text"] = json!("Old text");
        remember(&mut old, &stale).await;
        let (_, final_view) = rejoin(address, &origin, hello).await;
        let saved = &final_view["drafts"];
        assert_eq!(saved["items"].as_array().unwrap().len(), 2);
        assert_eq!(saved["selected"], 1);
        assert_eq!(saved["items"][1]["text"], "New text");
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
        let file: assistant_protocol::Drafts =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(file).unwrap(), *saved);
        let server = discovery.open_server(dir.path()).await;
        let origin = server.origin();
        let address = origin.strip_prefix("http://").unwrap();
        let hello = json!({"token":server.window_token()});
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let (mut socket, ready) = rejoin(address, &origin, hello.clone()).await;
        assert_eq!(ready["drafts"], *saved);
        let delete = json!({"kind":"delete","thread":ids[2]});
        assert_eq!(round_trip(&mut socket, delete).await["removed"], true);
        let (mut window, ready) = rejoin(address, &origin, hello.clone()).await;
        assert_eq!(ready["drafts"]["selected"], Value::Null);
        assert_eq!(ready["drafts"]["items"], json!([saved["items"][0]]));
        // Losing the post-submit Remember must leave a single shared identity
        // for the pending turn and its stale first draft. No provider is used.
        let id = uuid::Uuid::new_v4().to_string();
        let ask = json!({"kind":"ask","thread":ids[0],"id":id,"model":" ","prompt":"Same text"});
        assert_eq!(
            round_trip(&mut window, ask).await["event"]["kind"],
            "failed"
        );
        let recover = json!({"thread":ids[0],"id":id});
        let resume =
            json!({"token":hello["token"],"recover":[{"key":recover,"seen":0,"restore":true}]});
        let (mut socket, ready) = rejoin(address, &origin, resume).await;
        assert_eq!(ready["drafts"]["items"][0]["id"], ids[0]);
        let resumed = resumed(&mut socket).await;
        assert_eq!(resumed["restore"]["input"]["thread"], ids[0]);
        assert_eq!(resumed["resume"]["id"], id);
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    })
    .await
    .unwrap();
}
