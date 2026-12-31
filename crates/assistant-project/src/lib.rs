//! Read-only local project roots, folder browsing, and bounded file previews.

mod listing;
mod preview;
mod project;

pub use listing::{FolderEntry, visible_child};
pub use preview::{Preview, image_mime};
pub use project::{Project, directory as is_directory};

/// Whether text excludes control characters and selected directional marks,
/// bidirectional formatting controls, and line or paragraph separators.
/// This is not a general Unicode visibility check: other format characters,
/// including zero-width space, are allowed.
#[must_use]
pub fn is_visible(value: &str) -> bool {
    !value.chars().any(|c| {
        c.is_control()
            || matches!(
                c,
                '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
            )
    })
}
