//! Bind before window creation and serve only that exact origin.

use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::time::Duration;

use axum::extract::{Request, WebSocketUpgrade, ws::Message};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::routing;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::assets;

const SOCKET_PATH: &str = "/socket";
const WRITE_LIMIT: Duration = Duration::from_millis(750);

/// A reserved loopback address for one desktop session.
pub struct Server {
    listener: TcpListener,
    address: SocketAddr,
}

impl Server {
    /// Reserve a fresh port. Dropping the server releases the port.
    ///
    /// # Errors
    /// Returns an I/O error if the listener cannot be bound or inspected.
    pub async fn bind() -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let address = listener.local_addr()?;
        Ok(Self { listener, address })
    }

    /// The exact origin to load in the webview, including its assigned port.
    #[must_use]
    pub fn origin(&self) -> String {
        format!("http://{}", self.address)
    }

    /// Serve until shutdown, then wait for local socket handlers to finish.
    /// Slow peers can miss the best-effort close frame.
    ///
    /// # Errors
    /// Returns an I/O error if the HTTP server fails.
    pub async fn serve(
        self,
        shutdown: impl Future<Output = ()> + Send + 'static,
    ) -> io::Result<()> {
        let host = self.address.to_string();
        let origin = self.origin();
        let (stop, stopped) = watch::channel(false);
        let app = assets::routes()
            .route(SOCKET_PATH, routing::get(move |ws: WebSocketUpgrade| async move {
                ws.max_message_size(4096).max_frame_size(4096)
                    .on_upgrade(move |socket| connected(socket, stopped))
            }))
            .layer(middleware::from_fn(move |req: Request, next: Next| {
                let allowed = permitted(&req, &host, &origin);
                async move {
                    if !allowed {
                        return Err(StatusCode::FORBIDDEN);
                    }
                    let mut res = next.run(req).await;
                    let headers = res.headers_mut();
                    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
                    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
                    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(
                        "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                    ));
                    Ok(res)
                }
            }));
        let result = axum::serve(self.listener, app)
            .with_graceful_shutdown(shutdown)
            .await;
        drain(stop).await;
        result
    }
}

// Upgraded connections outlive Axum's HTTP drain. Each holds a receiver
// until the socket handler exits, even while its final write is pending.
async fn drain(stop: watch::Sender<bool>) {
    stop.send_replace(true);
    stop.closed().await;
}

fn permitted(req: &Request, host: &str, origin: &str) -> bool {
    let headers = req.headers();
    headers.get(header::HOST).is_some_and(|h| h == host)
        && headers
            .get("sec-fetch-site")
            .is_none_or(|h| h != "cross-site")
        && (req.uri().path() != SOCKET_PATH
            || headers.get(header::ORIGIN).is_some_and(|h| h == origin))
}

async fn connected(mut socket: axum::extract::ws::WebSocket, mut stopped: watch::Receiver<bool>) {
    if !matches!(
        tokio::time::timeout(WRITE_LIMIT, socket.send(Message::Text("ready".into()))).await,
        Ok(Ok(()))
    ) {
        return;
    }
    loop {
        tokio::select! {
            _ = stopped.changed() => {
                let _ = tokio::time::timeout(WRITE_LIMIT, socket.send(Message::Close(None))).await;
                break;
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => (),
                _ => break,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn shutdown_waits_for_the_last_socket() {
        let (stop, mut socket) = watch::channel(false);
        let second = socket.clone();
        let task = tokio::spawn(drain(stop));
        socket.changed().await.unwrap();
        assert!(*socket.borrow_and_update());
        drop(socket);
        assert!(!task.is_finished());
        drop(second);
        task.await.unwrap();
    }
}
