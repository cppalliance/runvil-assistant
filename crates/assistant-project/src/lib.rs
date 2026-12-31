//! Read-only local project roots, folder browsing, and bounded file previews.
//!
//! ## Invariants
//!
//! - **Role:** Tier 0: Foundations - scoped read-only project roots (`Project`),
//!   directory listings (`FolderEntry`), and bounded file previews (`Preview`).
//! - **Allowed workspace dependencies:** Standalone within `crates/*` (relies
//!   only on `runvil-host` and `tokio`, plus `tempfile` in tests); project
//!   registration and tool dispatch belong in higher tiers.
//! - **Core guarantees:** Keeps physical host roots private inside `Project`
//!   and revalidates path containment on every operation. Listing entries,
//!   previewing contents, and granting tool access remain separate operations
//!   that reject symlinks, aliases, control-character names (`is_visible`), and
//!   repository metadata (`visible_child`) even inside an authorized root.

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
