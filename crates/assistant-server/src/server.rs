//! Bind before window creation and serve only that exact origin.

use std::io;
use std::net::{Ipv4Addr, SocketAddr};

use axum::extract::{Request, WebSocketUpgrade, ws::Message};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::routing;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::assets;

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

    /// Serve the window until shutdown resolves, closing open sockets on exit.
    ///
    /// # Errors
    /// Returns an I/O error if the HTTP server fails.
    pub async fn serve(
        self,
        shutdown: impl Future<Output = ()> + Send + 'static,
    ) -> io::Result<()> {
        let host = self.address.to_string();
        let origin = self.origin();
        let (stop, stopped) = watch::channel(());
        let app = assets::routes()
            .route("/socket", routing::get(move |ws: WebSocketUpgrade| async move {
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
        axum::serve(self.listener, app)
            .with_graceful_shutdown(async move {
                shutdown.await;
                drop(stop);
            })
            .await
    }
}

fn permitted(req: &Request, host: &str, origin: &str) -> bool {
    let headers = req.headers();
    headers.get(header::HOST).is_some_and(|h| h == host)
        && headers
            .get("sec-fetch-site")
            .is_none_or(|h| h != "cross-site")
        && (req.uri().path() != "/socket"
            || headers.get(header::ORIGIN).is_some_and(|h| h == origin))
}

async fn connected(mut socket: axum::extract::ws::WebSocket, mut stopped: watch::Receiver<()>) {
    if socket.send(Message::Text("ready".into())).await.is_err() {
        return;
    }
    loop {
        tokio::select! {
            _ = stopped.changed() => {
                let _ = socket.send(Message::Close(None)).await;
                break;
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => (),
                _ => break,
            }
        }
    }
}
