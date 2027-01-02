//! Serve the embedded Runvil Assistant UI on a private local port.
//!
//! ## Invariants
//!
//! - **Role:** Tier 3: Server - loopback Axum HTTP and WebSocket host
//!   (`Server`), packaged `ui/` asset serving, authenticated session
//!   multiplexing, and atomic profile writers (`drafts`, `archiving`, `inbox`).
//! - **Allowed workspace dependencies:** `assistant-inference`,
//!   `assistant-input`, `assistant-plugins`, `assistant-project`,
//!   `assistant-protocol`, and `assistant-threads` (plus `assistant-journal` in
//!   `[dev-dependencies]`). Sole production owner of `axum` in the workspace.
//! - **Core guarantees:** Serves headless host authority over loopback with
//!   strict **Host**, **Sec-Fetch-Site**, WebSocket **Origin**, and per-launch
//!   token checks across `/socket`, `/health`, and `/internal/*` control
//!   routes. Subscribes before replaying missed events, requires catch-up
//!   before accepting decisions or Stop, bounds subscriber queues, preserves
//!   writer leases via synced temp-file renames, and leaves corrupt profile
//!   files untouched.

mod archiving;
mod assets;
mod atomic;
mod closing;
pub use atomic::persist_atomic;
mod drafts;
mod inbox;
mod server;
mod session;

pub use server::{Server, ServerHandle};
