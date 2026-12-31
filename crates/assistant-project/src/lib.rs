//! Read-only local project roots, folder browsing, and bounded file previews.

mod listing;
mod preview;
mod project;

pub use listing::{FolderEntry, visible_child};
pub use preview::{Preview, image_mime};
pub use project::{Project, directory as is_directory, local};

/// Whether text contains only ordinary visible characters without control or
/// bidirectional override controls that can hide or reorder labels.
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
