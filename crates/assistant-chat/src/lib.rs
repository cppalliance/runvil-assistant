//! Own conversation history and stream visible answers through Runvil.

mod activity;
mod conversation;
mod inference;
mod turn;

pub use activity::{Activity, ToolOutcome};
pub use conversation::Conversation;
pub use turn::{Answer, Completion, Steering};
