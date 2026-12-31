# Assistant Crates

This workspace holds the Rust crates that implement the desktop assistant. Domain libraries, protocol types, local server code, and the window entry point live here together. Upstream runtime services, web interface sources, and design documents stay outside so each crate keeps one narrow boundary and stays testable at its own layer.

- Add separate transport, daemon, re-export facade, or micro-utility crates only when a second caller needs the boundary.
