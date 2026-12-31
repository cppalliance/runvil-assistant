//! Own conversation history and stream visible answers through Runvil.
//!
//! ## Invariants
//!
//! - **Role:** Tier 2: Conversation & Runtime - single-conversation context
//!   projection (`Conversation`), model and tool turn loop (`Answer`), context
//!   compaction, and live `Steering`.
//! - **Allowed workspace dependencies:** `assistant-inference`,
//!   `assistant-input`, and `assistant-plugins` (plus `assistant-project` in
//!   `[dev-dependencies]`); multi-chat lifetimes and journals live in
//!   `assistant-threads`.
//! - **Core guarantees:** Pairs every tool call with a recorded `ToolOutcome`
//!   and awaits durable host acknowledgments before advancing the loop.
//!   Compacts only model-facing input through Runvil while keeping public
//!   history intact until a validated replacement fits and its revision
//!   matches. Binds private provider replay items to the original model,
//!   endpoint, and dialect.

mod activity;
mod conversation;
mod inference;
mod turn;

pub use activity::{Activity, ToolOutcome};
pub use conversation::Conversation;
pub use turn::{Answer, Completion, Steering};
