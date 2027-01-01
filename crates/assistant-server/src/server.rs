//! Bind before window creation and serve only that exact origin.

use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::Arc;

use assistant_protocol::MAX_COMMAND;
use axum::Json;
use axum::extract::{Request, WebSocketUpgrade};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing;
use tokio::net::TcpListener;
use tokio::sync::{Mutex, Notify, watch};

use crate::{assets, drafts, session};

const SOCKET_PATH: &str = "/socket";
const HEALTH_PATH: &str = "/health";
const FOCUS_PATH: &str = "/internal/focus";
const SHUTDOWN_PATH: &str = "/internal/shutdown";

type ControlCallback = Arc<dyn Fn() + Send + Sync>;

/// Lightweight read-only observer for live host activity.
#[derive(Clone)]
pub struct ServerHandle {
    threads: Arc<Mutex<assistant_threads::Threads>>,
}

impl std::fmt::Debug for ServerHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServerHandle").finish_non_exhaustive()
    }
}

impl ServerHandle {
    /// Number of turns currently executing on this server.
    pub async fn active_turns(&self) -> usize {
        self.threads.lock().await.active().len()
    }
}

/// A reserved loopback address for one desktop or headless session.
pub struct Server {
    listener: TcpListener,
    address: SocketAddr,
    token: uuid::Uuid,
    profile: drafts::Profile,
    threads: Arc<Mutex<assistant_threads::Threads>>,
    catalog: assistant_inference::Catalog,
    on_focus: Option<ControlCallback>,
    on_shutdown: Option<ControlCallback>,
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
            threads: Arc::new(Mutex::new(threads)),
            catalog: assistant_inference::Catalog::default(),
            on_focus: None,
            on_shutdown: None,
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

    /// Override the model catalog and gateway connection used by this server.
    #[must_use]
    pub fn with_catalog(mut self, catalog: assistant_inference::Catalog) -> Self {
        self.catalog = catalog;
        self
    }

    /// Register a callback invoked when an authenticated client calls `POST /internal/focus`.
    #[must_use]
    pub fn on_focus(mut self, callback: impl Fn() + Send + Sync + 'static) -> Self {
        self.on_focus = Some(Arc::new(callback));
        self
    }

    /// Register a callback invoked when an authenticated client calls `POST /internal/shutdown`.
    #[must_use]
    pub fn on_shutdown(mut self, callback: impl Fn() + Send + Sync + 'static) -> Self {
        self.on_shutdown = Some(Arc::new(callback));
        self
    }

    /// Create a cloneable observer for live turn activity on this server.
    #[must_use]
    pub fn handle(&self) -> ServerHandle {
        ServerHandle {
            threads: Arc::clone(&self.threads),
        }
    }

    /// The bound loopback TCP port.
    #[must_use]
    pub fn port(&self) -> u16 {
        self.address.port()
    }

    /// The exact origin to load in the webview, including its assigned port.
    #[must_use]
    pub fn origin(&self) -> String {
        format!("http://{}", self.address)
    }

    /// Launch credential for the embedded window and local control routes.
    /// Deliver directly to the authorized document as `window.assistantToken`
    /// so it can authenticate the `/socket` `Hello` frame, never in a URL,
    /// served asset, log or error.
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
        let port = self.address.port();
        let token = self.window_token();
        let heads = self.threads.lock().await.terminal_heads();
        let (drafts, writer) = self.profile.start_with_heads(heads);
        let host = self.address.to_string();
        let (stop, stopped) = watch::channel(false);
        let internal_shutdown = Arc::new(Notify::new());
        let listener = crate::closing::Loopback {
            tcp: self.listener,
            stopped: stopped.clone(),
        };
        let threads = self.threads;
        let chats = Arc::clone(&threads);
        let control = control_routes(
            Arc::clone(&threads),
            port,
            token.clone(),
            self.on_focus,
            self.on_shutdown,
            Arc::clone(&internal_shutdown),
        );
        // Axum clones the handler per request. Completed discoveries are
        // shared across sockets, while pending requests stay in each Inbox.
        let catalog = self.catalog;
        let app = assets::routes()
            .merge(control)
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
                        "default-src 'self'; connect-src 'self' http://ipc.localhost ipc://localhost; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                    ));
                    Ok(res)
                }
            }));
        let signal = stop.clone();
        let result = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                tokio::select! {
                    () = shutdown => (),
                    () = internal_shutdown.notified() => (),
                }
                signal.send_replace(true);
            })
            .await;
        drain(stop).await;
        threads.lock().await.shutdown().await;
        writer.await??;
        result
    }
}

fn control_routes(
    threads: Arc<Mutex<assistant_threads::Threads>>,
    port: u16,
    token: String,
    on_focus: Option<ControlCallback>,
    on_shutdown: Option<ControlCallback>,
    shutdown_trigger: Arc<Notify>,
) -> axum::Router {
    let focus_token = token.clone();
    axum::Router::new()
        .route(
            HEALTH_PATH,
            routing::get(move || {
                let threads = Arc::clone(&threads);
                async move {
                    let active_turns = threads.lock().await.active().len() as u64;
                    Json(serde_json::json!({
                        "status": "ok",
                        "pid": std::process::id(),
                        "active_turns": active_turns,
                        "port": port,
                    }))
                }
            }),
        )
        .route(
            FOCUS_PATH,
            routing::post(move |headers: HeaderMap| {
                let expected = focus_token.clone();
                let callback = on_focus.clone();
                async move {
                    if !bearer_authorized(&headers, &expected) {
                        return unauthorized();
                    }
                    if let Some(callback) = callback {
                        callback();
                    }
                    (StatusCode::OK, Json(serde_json::json!({ "status": "ok" }))).into_response()
                }
            }),
        )
        .route(
            SHUTDOWN_PATH,
            routing::post(move |headers: HeaderMap| {
                let expected = token.clone();
                let callback = on_shutdown.clone();
                let notify = Arc::clone(&shutdown_trigger);
                async move {
                    if !bearer_authorized(&headers, &expected) {
                        return unauthorized();
                    }
                    if let Some(callback) = callback {
                        callback();
                    }
                    notify.notify_one();
                    (
                        StatusCode::OK,
                        Json(serde_json::json!({ "status": "shutting_down" })),
                    )
                        .into_response()
                }
            }),
        )
}

fn unauthorized() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(serde_json::json!({ "error": "unauthorized" })),
    )
        .into_response()
}

fn bearer_authorized(headers: &HeaderMap, expected: &str) -> bool {
    let Some(raw) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    let Some(candidate) = raw.strip_prefix("Bearer ") else {
        return false;
    };
    constant_time_eq(candidate.as_bytes(), expected.as_bytes())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    std::hint::black_box(diff) == 0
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
    let path = req.uri().path();
    headers.get(header::HOST).is_some_and(|h| h == host)
        && headers
            .get("sec-fetch-site")
            .is_none_or(|h| h != "cross-site")
        && (path != SOCKET_PATH || headers.get(header::ORIGIN).is_some_and(|h| h == origin))
        && (!path.starts_with("/internal/")
            || headers.get(header::ORIGIN).is_none_or(|h| h == origin))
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
