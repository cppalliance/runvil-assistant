//! Serve the embedded Runvil Assistant UI on a private local port.

mod assets;
mod closing;
mod drafts;
mod inbox;
mod server;
mod session;

pub use server::Server;
