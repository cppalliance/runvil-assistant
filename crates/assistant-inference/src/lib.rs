//! Discover models and freeze safe inference policy for one turn through the
//! local Runvil daemon (`runvil serve`) or an explicit Runvil Gateway.
//! The session owns one model choice; conversation history and private replay
//! binding belong to the caller (Assistant uses `assistant-chat::Conversation`).
//!
//! ## Invariants
//!
//! - **Role:** Tier 1: Adapters & Storage - daemon-backed model catalog
//!   discovery (`Catalog`) and immutable per-turn inference settings
//!   (`ModelSettings`, `ModelSession`).
//! - **Allowed workspace dependencies:** Standalone within `crates/*` (relies
//!   on `runvil-context`, `runvil-host`, `runvil-types`, `serde_json`, and
//!   `tokio`); conversation history and tool loops live in `assistant-chat`.
//! - **Core guarantees:** Never reads or stores raw provider API keys; all
//!   model discovery (`GET /v1/models`) and streaming inference
//!   (`POST /runvil/v1/infer`) flow through `runvil_host::client::GatewayBroker`
//!   against the shared `runvil serve` daemon bootstrapped via
//!   `runvil_host::daemon::ensure_running`. Opening a `ModelSession` freezes
//!   validated settings so concurrent catalog refreshes leave active turns
//!   unchanged and unavailable selections require explicit user choice. Streams
//!   only visible answer text and maps failures to safe messages.
//!
//! ```no_run
//! # async fn example() -> Result<(), Box<dyn std::error::Error>> {
//! use assistant_inference::Catalog;
//! use runvil_context::{Conversation, Record};
//! use std::sync::Arc;
//! let catalog = Catalog::default();
//! let session = catalog.settings("provider/model".into(), None).open(false).await?;
//! let mut history = Conversation::default();
//! history.push(Record::user("Hello"))?;
//! let sent = history.project()?;
//! let reply = session.request(&sent, &[], Arc::new(|text| print!("{text}"))).await?;
//! println!("{}", reply.visible_text());
//! # Ok(())
//! # }
//! ```
mod catalog;
mod gateway;
mod session;

pub use catalog::{Catalog, ModelSettings, ProviderModels};
pub use session::ModelSession;

#[cfg(test)]
#[path = "gateway_tests.rs"]
mod gateway_tests;
