//! User turn input validation and attachment snapshotting.
//!
//! ## Invariants
//!
//! - **Role:** Tier 0: Foundations - prompt text, per-chat instruction
//!   (`validate_chat_instructions`), and client snapshot (`Snapshot`,
//!   `Question`) validation.
//! - **Allowed workspace dependencies:** `assistant-project` for virtual
//!   `/project` path and visibility checks; project filename mention search
//!   lives in `assistant-plugins` and execution lives in higher tiers.
//! - **Core guarantees:** Enforces shared UTF-8 byte bounds (`MAX_TEXT_BYTES`
//!   and snapshot limits) before admission, preserves user selection order, and
//!   treats attachment names strictly as display labels rather than host paths.
//!   Only explicitly shared content enters the prompt, while tool-only files
//!   expose metadata and inline images stay outside the tool workspace.

mod chat_instructions;
mod question;
mod snapshot;

pub use chat_instructions::validate_chat_instructions;
pub use question::{Prepared, Question};
pub use snapshot::Snapshot;

/// Maximum accepted byte length for a user message or chat instructions.
pub const MAX_TEXT_BYTES: usize = 64 * 1024;

/// Validate user message text for nonblank content and byte length.
///
/// # Errors
/// Returns an error when `text` is blank or exceeds [`MAX_TEXT_BYTES`].
pub fn validate_text(text: &str) -> Result<(), &'static str> {
    if text.trim().is_empty() {
        return Err("Enter a message first.");
    }
    validate_text_size(text)
}

fn validate_text_size(text: &str) -> Result<(), &'static str> {
    if text.len() > MAX_TEXT_BYTES {
        return Err("Shorten your message to 64 KB or less.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_text_enforces_nonblank_and_byte_limit() {
        assert_eq!(validate_text(""), Err("Enter a message first."));
        assert_eq!(validate_text(" \t\r\n "), Err("Enter a message first."));
        assert_eq!(validate_text(&"a".repeat(MAX_TEXT_BYTES)), Ok(()));
        assert_eq!(
            validate_text(&"a".repeat(MAX_TEXT_BYTES + 1)),
            Err("Shorten your message to 64 KB or less.")
        );
    }
}
