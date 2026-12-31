//! Validate optional guidance before a turn can be admitted.

use crate::MAX_TEXT_BYTES;

/// Check chat guidance for nonblank content and the shared 64 KiB byte limit.
/// Accepted text is unchanged, including surrounding whitespace. An absent
/// preference is represented by `None`, not by passing an empty string here.
/// This check neither saves the preference nor starts work.
///
/// # Errors
/// Returns an error when `text.trim()` is empty or its UTF-8 byte length
/// exceeds [`MAX_TEXT_BYTES`].
///
/// ```
/// use assistant_input::validate_chat_instructions;
/// validate_chat_instructions("  Keep explanations concise.\n")?;
/// # Ok::<(), &'static str>(())
/// ```
pub fn validate_chat_instructions(text: &str) -> Result<(), &'static str> {
    if text.trim().is_empty() {
        return Err("Enter chat instructions or clear the preference.");
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err("Shorten chat instructions to 64 KB or less.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_blank_guidance_including_unicode_whitespace() {
        for text in ["", " \t\r\n", "\u{2003}\u{a0}"] {
            assert_eq!(
                validate_chat_instructions(text),
                Err("Enter chat instructions or clear the preference.")
            );
        }
    }

    #[test]
    fn bounds_utf8_bytes_without_trimming_accepted_text() {
        let text = format!(" \r\n{}\n", "é".repeat((MAX_TEXT_BYTES - 4) / 2));
        assert_eq!(text.len(), MAX_TEXT_BYTES);
        assert_eq!(validate_chat_instructions(&text), Ok(()));
        assert!(text.starts_with(" \r\n"));
        assert!(text.ends_with('\n'));
        assert_eq!(
            validate_chat_instructions(&(text + " ")),
            Err("Shorten chat instructions to 64 KB or less.")
        );
        assert_eq!(
            validate_chat_instructions(&"a".repeat(MAX_TEXT_BYTES)),
            Ok(())
        );
        assert!(validate_chat_instructions(&"é".repeat(MAX_TEXT_BYTES)).is_err());
    }
}
