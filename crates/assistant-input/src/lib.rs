//! User turn input validation and attachment snapshotting.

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
