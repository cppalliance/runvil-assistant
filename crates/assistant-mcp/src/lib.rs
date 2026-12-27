//! Connect only the MCP server selected for this turn through Runvil.

mod plugin;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use plugin::Installation;
pub use plugin::ThreadPlugins;
use runvil_host::keys::{KeyStore, McpServer, McpServerStatus};
use runvil_types::{ModelDescriptor, ToolCall, ToolExecutor, ToolId, ToolOffer, ToolOutput};
use serde_json::Value;

const SETTINGS: &str = "Unable to read the MCP servers in Runvil.";
const UNAVAILABLE: &str = "Unable to connect to this MCP server. Check its settings in Runvil.";
const INVALID: &str = "This MCP tool request cannot be reviewed.";
const TOO_LARGE: &str = "MCP arguments exceed the 64 KiB approval limit after JSON formatting. This call was not sent. Use smaller arguments.";
const FAILED: &str = "The MCP call failed. Check the server before repeating the operation.";
const MAX_ARGUMENTS: usize = 64 * 1024;

fn hidden(c: char) -> bool {
    // These formatting controls can make distinct labels or JSON keys look
    // identical. Keep ordinary Unicode text intact.
    c.is_control()
        || matches!(
            c,
            '\u{00ad}' | '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
                | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}'
                | '\u{1d173}'..='\u{1d17a}'
                | '\u{e0001}' | '\u{e0020}'..='\u{e007f}'
        )
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 256 && name.trim() == name && !name.chars().any(hidden)
}

/// Local picker entry for an enabled MCP server.
#[derive(Debug, PartialEq, Eq)]
pub struct Server {
    /// Configured name, safe to display.
    pub name: String,
    /// Runvil could not resolve the local settings. A clear flag does not
    /// guarantee the server is reachable.
    pub configuration_error: bool,
}

fn picker_entries(rows: Vec<McpServerStatus>) -> Vec<Server> {
    rows.into_iter()
        .filter(|row| row.spec.enabled && valid_name(&row.name))
        .map(|row| Server {
            name: row.name,
            configuration_error: row.target_error.is_some(),
        })
        .collect()
}

/// List enabled servers and local configuration failures without contacting any server.
///
/// # Errors
/// Returns a fixed message if local Runvil settings cannot be read in time.
pub async fn servers() -> Result<Vec<Server>, &'static str> {
    let task = tokio::task::spawn_blocking(|| {
        KeyStore::open_default()
            .mcp_servers()
            .map(picker_entries)
            .map_err(|_| SETTINGS)
    });
    tokio::time::timeout(Duration::from_secs(4), task)
        .await
        .map_err(|_| SETTINGS)?
        .map_err(|_| SETTINGS)?
}

/// The selected server and the exact remote action requiring approval.
pub struct Review {
    /// Configured server name, independent of its reported display label.
    pub server: String,
    /// Remote tool name, independent of the model's wire alias.
    pub tool: String,
    /// Complete, formatted JSON with invisible and directional controls escaped.
    pub arguments: String,
}

struct Route {
    tool: String,
    id: ToolId,
}

/// One explicitly selected turn's tool catalog and connection to the chosen server.
pub struct Client {
    server: McpServer,
    offers: Vec<ToolOffer>,
    routes: BTreeMap<String, Route>,
    run: Arc<plugin::Run>,
}

impl ThreadPlugins {
    /// Select one server for this turn. Discovery can launch a configured
    /// process or contact a remote endpoint. Every selection rechecks the
    /// settings and renders the chat's catalog for the current model. Chats
    /// using identical settings share a transport but keep separate runs.
    /// Omit this call on turns without MCP. Selection never approves a call.
    ///
    /// # Errors
    /// Fails if the selection is invalid or disabled, discovery fails or times
    /// out, or the server has no usable catalog within the offer budget.
    pub async fn connect(
        &self,
        server: String,
        model: &ModelDescriptor,
    ) -> Result<Client, &'static str> {
        static INSTALLED: LazyLock<Installation> = LazyLock::new(Installation::default);
        self.open(&INSTALLED, server, model, KeyStore::open_default)
            .await
    }
}

impl Client {
    /// Only rendered remote tools. Script helpers and server instructions stay private.
    #[must_use]
    pub fn offers(&self) -> &[ToolOffer] {
        &self.offers
    }

    /// Prepare the exact approval card or a safe correction for the model.
    ///
    /// # Errors
    /// Rejects unavailable routes, provider-executed calls and arguments
    /// too large to display in full.
    pub fn describe(&self, call: &ToolCall) -> Result<Review, &'static str> {
        let (route, arguments) = self.checked_arguments(call)?;
        Ok(Review {
            server: self.server.name().to_owned(),
            tool: route.tool.clone(),
            arguments,
        })
    }

    fn checked_arguments(&self, call: &ToolCall) -> Result<(&Route, String), &'static str> {
        if call.executor != ToolExecutor::Client {
            return Err(INVALID);
        }
        let route = self.routes.get(&call.name).ok_or(INVALID)?;
        // Serialize into a bounded buffer. Escape hidden controls inside
        // keys as well as values without changing the JSON the user approves.
        let mut buffer = vec![0; MAX_ARGUMENTS];
        let mut remaining = buffer.as_mut_slice();
        serde_json::to_writer_pretty(&mut remaining, &call.arguments).map_err(|error| {
            // This writer is a fixed slice. WriteZero means it ran out of space.
            if error.io_error_kind() == Some(std::io::ErrorKind::WriteZero) {
                TOO_LARGE
            } else {
                INVALID
            }
        })?;
        let mut spare = remaining.len();
        let json = std::str::from_utf8(&buffer[..MAX_ARGUMENTS - spare]).map_err(|_| INVALID)?;
        let mut text = String::with_capacity(json.len());
        for c in json.chars() {
            if c != '\n' && hidden(c) {
                // Supplementary characters need one JSON escape per UTF-16 unit.
                let mut buf = [0; 2];
                let units = c.encode_utf16(&mut buf);
                spare = spare
                    .checked_sub(6 * units.len() - c.len_utf8())
                    .ok_or(TOO_LARGE)?;
                for unit in units {
                    write!(text, "\\u{unit:04x}").map_err(|_| INVALID)?;
                }
            } else {
                text.push(c);
            }
        }
        Ok((route, text))
    }

    /// Dispatch the unchanged call once after explicit approval of [`Self::describe`].
    /// Its output is untrusted. Dropping this future cancels local waiting
    /// but cannot undo work at the server.
    ///
    /// # Errors
    /// Refuses unreviewable calls and calls whose resolved settings have
    /// changed since discovery. A timeout, failure or oversized result can
    /// follow an external effect. Check the outcome before attempting it again.
    pub async fn call(&self, call: &ToolCall) -> Result<ToolOutput, &'static str> {
        let (route, _) = self.checked_arguments(call)?;
        let dispatch = self.run.call(
            self.server.clone(),
            &route.id,
            Value::Object(call.arguments.clone()),
        );
        tokio::time::timeout(Duration::from_secs(30), dispatch)
            .await
            .map_err(|_| "MCP call timed out. The server may have completed it.")?
    }
}
