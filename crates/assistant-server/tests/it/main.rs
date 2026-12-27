//! Verify the same loopback server, resources and socket as the desktop.

use std::time::Duration;

use assistant_server::Server;
use futures_util::{SinkExt as _, StreamExt as _};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::sync::oneshot;
use tokio::time;
use tokio_tungstenite::tungstenite::{Error, Message, client::IntoClientRequest as _};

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
async fn close_with_a_partly_loaded_window() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::bind()
        .await
        .unwrap()
        .with_drafts_in(dir.path().into());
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
    let server = project_server(root.path()).await;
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
    exercise_picker(&mut socket).await;

    for command in [
        r#"{"kind":"stop","id":"late"}"#,
        r#"{"kind":"ask","thread":"thread","id":"test","prompt":"hello","model":" "}"#,
    ] {
        socket.send(Message::text(command)).await.unwrap();
    }
    let failure = socket.next().await.unwrap().unwrap().into_text().unwrap();
    let event: serde_json::Value = serde_json::from_str(&failure).unwrap();
    assert_eq!(event["kind"], "failed");
    assert_eq!(event["id"], "test");
    socket.send(Message::text(
        r#"{"kind":"ask","thread":"thread","id":"unknown","project":"C:/unregistered","prompt":"hello","model":" "}"#
    )).await.unwrap();
    let refusal = socket.next().await.unwrap().unwrap().into_text().unwrap();
    let event: serde_json::Value = serde_json::from_str(&refusal).unwrap();
    assert_eq!(event["id"], "unknown");
    assert_eq!(event["kind"], "failed");
    assert!(refusal.contains("Project unavailable"));
    assert!(!refusal.contains("unregistered"));
    for _ in 0..2 {
        socket
            .send(Message::text(r#"{"kind":"delete","thread":"thread"}"#))
            .await
            .unwrap();
        let text = socket.next().await.unwrap().unwrap().into_text().unwrap();
        let removed: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            removed,
            serde_json::json!({
                "kind": "deletion", "thread": "thread", "removed": true,
            })
        );
    }
    stop.send(()).unwrap();
    task.await.unwrap().unwrap();
    assert!(matches!(socket.next().await, Some(Ok(Message::Close(_)))));
    assert!(TcpStream::connect(address).await.is_err());
}

async fn project_server(root: &std::path::Path) -> Server {
    let project = root.join("Runvil");
    let other = root.join("second").join("Runvil");
    let unsafe_name = root.join("demo\u{202e}");
    let multilingual = root.join("مشروع-שלום");
    std::fs::create_dir(&unsafe_name).unwrap();
    std::fs::create_dir(&multilingual).unwrap();
    std::fs::create_dir(&project).unwrap();
    std::fs::write(project.join("main.rs"), "unsent source").unwrap();
    std::fs::create_dir_all(&other).unwrap();
    let picks = std::sync::Mutex::new(
        [
            None,
            Some(root.join("missing")),
            Some(project.clone()),
            Some(project),
            Some(other),
            Some(unsafe_name),
            Some(multilingual),
        ]
        .into_iter(),
    );
    Server::bind()
        .await
        .unwrap()
        .with_project_picker(move || picks.lock().unwrap().next().unwrap())
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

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
            r#"{"token":"wrong token","recover":{"thread":"a","id":"1"}}"#,
        ))
        .await
        .unwrap();
    assert!(matches!(other.next().await, Some(Ok(Message::Close(_)))));
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    socket
        .send(Message::text(
            serde_json::json!({
                "token": token, "recover": {"thread": "thread", "id": "unknown"}
            })
            .to_string(),
        ))
        .await
        .unwrap();
    let ready = socket.next().await.unwrap().unwrap().into_text().unwrap();
    let event: serde_json::Value = serde_json::from_str(&ready).unwrap();
    assert_eq!(event["kind"], "ready");
    assert!(event["recovered"].is_null());
    assert_eq!(event["projects"], serde_json::json!([]));
    socket
}

async fn exercise_picker(socket: &mut Socket) {
    let mut picked = Vec::new();
    for _ in 0..7 {
        socket
            .send(Message::text(r#"{"kind":"addProject"}"#))
            .await
            .unwrap();
        let text = socket.next().await.unwrap().unwrap().into_text().unwrap();
        let event: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(event["kind"], "projectPicked");
        assert!(event["project"].get("path").is_none());
        picked.push(event);
    }
    assert!(picked[0]["project"].is_null());
    assert_eq!(picked[0]["failed"], false);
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
