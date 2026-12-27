//! Seed a new, isolated vault for the desktop loopback test. Never open
//! the user's default vault, launch a process or contact an MCP server.

use runvil_keys::{KeyStore, McpEnv, McpServerInput, McpTargetInput};
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let vault = PathBuf::from(args.next().ok_or("Missing disposable vault path")?);
    let port: u16 = args
        .next()
        .ok_or("Missing port")?
        .to_str()
        .ok_or("Invalid port")?
        .parse()?;
    std::fs::create_dir(&vault)?;
    let settings = KeyStore::open_vault_only(vault);
    for (name, enabled) in [("demo", true), ("disabled", false)] {
        settings.add_mcp_server_with(
            name,
            &McpServerInput {
                enabled: Some(enabled),
                limits: None,
                target: McpTargetInput::Remote {
                    url: format!("http://127.0.0.1:{port}/mcp"),
                    headers: vec![],
                },
            },
            &McpEnv::empty(),
        )?;
    }
    Ok(())
}
