//! Verify the same loopback server, resources and socket as the desktop.

use std::time::Duration;

use assistant_server::Server;
use futures_util::StreamExt as _;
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

async fn exercise_session() {
    let server = Server::bind().await.unwrap();
    let origin = server.origin();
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
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    assert_eq!(
        socket.next().await.unwrap().unwrap(),
        Message::Text("ready".into())
    );
    stop.send(()).unwrap();
    task.await.unwrap().unwrap();
    assert!(matches!(socket.next().await, Some(Ok(Message::Close(_)))));
    assert!(TcpStream::connect(address).await.is_err());
}
