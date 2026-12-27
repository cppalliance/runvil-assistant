//! Seed a new, isolated vault for the desktop loopback test. Never open
//! the user's default vault, launch a process or contact an MCP server.

use runvil_host::keys::{KeyStore, McpEnv, McpKeyValue, McpServerInput, McpTargetInput};
use std::path::PathBuf;

const HOST: &str = "RUNVIL_ASSISTANT_TEST_ONLY_MCP_HOST";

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
    // The host exists only while seeding the vault. The desktop must report
    // the unresolved template without revealing the destination or key hint.
    let seed = McpEnv::empty().with_env(|key| (key == HOST).then(|| "127.0.0.1".into()));
    let demo = args.next().unwrap_or_else(|| "demo".into());
    let demo = demo.to_str().ok_or("Invalid server name")?;
    for name in ["broken", demo, "disabled"] {
        let host = if name == "broken" {
            format!("${{env:{HOST}}}")
        } else {
            "127.0.0.1".into()
        };
        settings.add_mcp_server_with(
            name,
            &McpServerInput {
                enabled: Some(name != "disabled"),
                limits: None,
                target: McpTargetInput::Remote {
                    url: format!("http://{host}:{port}/mcp"),
                    headers: vec![McpKeyValue {
                        key: "Authorization".into(),
                        value: Some("Bearer synthetic-loopback-z9QX".into()),
                    }],
                },
            },
            &seed,
        )?;
    }
    Ok(())
}
