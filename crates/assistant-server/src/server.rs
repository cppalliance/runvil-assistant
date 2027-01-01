//! Bind before window creation and serve only that exact origin.

use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use assistant_protocol::MAX_COMMAND;
use axum::extract::{Request, WebSocketUpgrade};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::routing;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::{assets, drafts, session};

const SOCKET_PATH: &str = "/socket";

/// A reserved loopback address for one desktop session.
pub struct Server {
    listener: TcpListener,
    address: SocketAddr,
    token: uuid::Uuid,
    profile: drafts::Profile,
    threads: assistant_threads::Threads,
    pick: drafts::Picker,
    catalog: assistant_inference::Catalog,
}

impl Server {
    async fn listen(
        profile: drafts::Profile,
        threads: assistant_threads::Threads,
    ) -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let address = listener.local_addr()?;
        Ok(Self {
            listener,
            address,
            token: uuid::Uuid::new_v4(),
            profile,
            threads,
            pick: Arc::new(|| None),
            catalog: assistant_inference::Catalog::default(),
        })
    }

    /// Reserve a fresh port. Dropping the server releases the port.
    ///
    /// # Errors
    /// Returns an I/O error if the listener cannot be bound or inspected.
    pub async fn bind() -> io::Result<Self> {
        Self::listen(
            drafts::Profile::memory(),
            assistant_threads::Threads::memory(),
        )
        .await
    }

    /// Open a persistent profile before creating its window.
    /// The profile lease is acquired before any journal recovery and is
    /// released synchronously if the server is dropped before [`Self::serve`].
    ///
    /// # Errors
    /// Returns an I/O error if the profile cannot be opened, including
    /// [`io::ErrorKind::WouldBlock`] when another instance holds the profile
    /// lease and [`io::ErrorKind::InvalidData`] when saved drafts are corrupt
    /// or invalid, or if the loopback listener cannot be bound.
    pub async fn open(path: &Path) -> io::Result<Self> {
        let profile = drafts::Profile::open(path.to_owned()).await?;
        let threads = assistant_threads::Threads::open(&path.join("chats")).await?;
        Self::listen(profile, threads).await
    }

    /// Ask the desktop to let the user select a local directory. The
    /// callback runs on a blocking worker and returns `None` on cancel.
    /// If omitted, folder selection requests resolve as canceled (`None`).
    #[must_use]
    pub fn with_project_picker(
        mut self,
        pick: impl Fn() -> Option<PathBuf> + Send + Sync + 'static,
    ) -> Self {
        self.pick = Arc::new(pick);
        self
    }

    /// Override the model catalog and gateway connection used by this server.
    #[must_use]
    pub fn with_catalog(mut self, catalog: assistant_inference::Catalog) -> Self {
        self.catalog = catalog;
        self
    }

    /// The exact origin to load in the webview, including its assigned port.
    #[must_use]
    pub fn origin(&self) -> String {
        format!("http://{}", self.address)
    }

    /// Launch credential for the embedded window. Deliver directly to the
    /// authorized document as `window.assistantToken` so it can authenticate
    /// the `/socket` `Hello` frame, never in a URL, served asset, log or error.
    #[must_use]
    pub fn window_token(&self) -> String {
        self.token.to_string()
    }

    /// Serve until shutdown, then wait for local socket handlers to finish.
    /// Slow peers can miss the best-effort close frame.
    ///
    /// # Errors
    /// Returns an I/O error if serving fails, the draft writer cannot finish,
    /// or the last attempted save failed.
    pub async fn serve(
        self,
        shutdown: impl Future<Output = ()> + Send + 'static,
    ) -> io::Result<()> {
        let origin = self.origin();
        let token = self.window_token();
        let (drafts, writer) = self
            .profile
            .start_with_heads(self.pick, self.threads.terminal_heads());
        let registry = self.threads;
        let host = self.address.to_string();
        let (stop, stopped) = watch::channel(false);
        let listener = crate::closing::Loopback {
            tcp: self.listener,
            stopped: stopped.clone(),
        };
        let threads = Arc::new(tokio::sync::Mutex::new(registry));
        let chats = Arc::clone(&threads);
        // Axum clones the handler per request. Completed discoveries are
        // shared across sockets, while pending requests stay in each Inbox.
        let catalog = self.catalog;
        let app = assets::routes()
            .route(SOCKET_PATH, routing::get(move |ws: WebSocketUpgrade| async move {
                ws.max_message_size(MAX_COMMAND).max_frame_size(MAX_COMMAND)
                    .on_upgrade(move |socket| {
                        session::connected(socket, stopped, chats, token, drafts, catalog)
                    })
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
                        "default-src 'self'; connect-src 'self' http://ipc.localhost; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                    ));
                    Ok(res)
                }
            }));
        let signal = stop.clone();
        let result = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                shutdown.await;
                signal.send_replace(true);
            })
            .await;
        drain(stop).await;
        threads.lock().await.shutdown().await;
        writer.await??;
        result
    }
}

// Upgraded connections outlive Axum's HTTP drain. Each holds a receiver
// until the socket handler exits, even while its final write is pending.
async fn drain(stop: watch::Sender<bool>) {
    // Also stop handlers if serving failed before the signal arrived.
    if !*stop.borrow() {
        stop.send_replace(true);
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_text_and_image_budgets_fit_in_a_single_socket_message() {
        // These controls take six bytes apiece on the wire. Check framing
        // independently of the image decoder and chat validation.
        let text = "\u{1}".repeat(64 * 1024);
        let encoded = "A".repeat((4_usize * 1024 * 1024).div_ceil(3) * 4);
        let input = serde_json::json!({
            "thread": "thread", "id": "turn", "model": "model",
            "prompt": text, "quotes": [text], "chatInstructions": text,
            "files": [
                {"kind": "text", "name": "Pasted text.txt", "text": text},
                {"kind": "toolFile", "name": "large.txt", "text": text.repeat(15)},
                {"kind": "image", "data": format!("data:image/png;base64,{encoded}")}
            ]
        });
        let mut ask = input.clone();
        ask["kind"] = "ask".into();
        let command = ask.to_string();
        assert!(command.len() <= MAX_COMMAND);
        serde_json::from_str::<assistant_protocol::Command>(&command).unwrap();

        // A full queue still fits alongside the largest submission with
        // ordinary text. Escaped controls require a pause before sending.
        let queued = |line: &str| {
            let queue: Vec<_> = (1..8)
                .map(|id| serde_json::json!({"id":id.to_string(),"text":line}))
                .collect();
            serde_json::json!({"kind":"askQueued", "input":input,
                "remaining":{"text":line,"queue":queue}})
            .to_string()
        };
        let command = queued(&"x".repeat(64 * 1024));
        assert!(command.len() <= MAX_COMMAND);
        serde_json::from_str::<assistant_protocol::Command>(&command).unwrap();
        assert!(queued(&text).len() > MAX_COMMAND);
    }

    #[tokio::test]
    async fn persistent_open_fails_before_serve_for_locked_or_invalid_profiles() {
        let memory = Server::bind().await.unwrap();
        memory.serve(async {}).await.unwrap();
        let dir = tempfile::tempdir().unwrap();
        let first = Server::open(dir.path()).await.unwrap();
        assert!(Server::open(dir.path()).await.is_err());
        let invalid = dir.path().join("not-a-directory");
        std::fs::write(&invalid, "x").unwrap();
        assert!(Server::open(&invalid).await.is_err());
        first.serve(async {}).await.unwrap();
    }

    #[tokio::test]
    async fn unserved_open_releases_lease_on_drop_and_reports_lock_and_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let first = Server::open(dir.path()).await.unwrap();
        let locked = Server::open(dir.path()).await.err().unwrap();
        assert_eq!(locked.kind(), io::ErrorKind::WouldBlock);
        assert!(!locked.to_string().contains(dir.path().to_str().unwrap()));

        drop(first);
        let reopened = Server::open(dir.path()).await.unwrap();
        drop(reopened);

        let file = dir.path().join("drafts.json");
        std::fs::write(&file, "corrupt saved drafts").unwrap();
        let corrupt = Server::open(dir.path()).await.err().unwrap();
        assert_eq!(corrupt.kind(), io::ErrorKind::InvalidData);
        assert!(!corrupt.to_string().contains(dir.path().to_str().unwrap()));
        assert!(!corrupt.to_string().contains("corrupt saved drafts"));
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "corrupt saved drafts"
        );
    }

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
