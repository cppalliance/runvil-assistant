//! Connect only the MCP server selected for this turn through Runvil.

mod plugin;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::time::Duration;

use runvil_keys::{KeyStore, McpServerStatus};
use runvil_types::{ModelDescriptor, ToolCall, ToolExecutor, ToolId, ToolOffer, ToolOutput};
use serde_json::Value;
use tokio::sync::{mpsc, oneshot};

const SETTINGS: &str = "Unable to read the MCP servers in Runvil.";
const UNAVAILABLE: &str = "Unable to connect to this MCP server. Check its settings in Runvil.";
const INVALID: &str = "This MCP tool request cannot be reviewed.";
const FAILED: &str = "The MCP call failed. Check the server before repeating the operation.";
const MAX_ARGUMENTS: usize = 64 * 1024;

fn hidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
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
    /// Complete, formatted JSON with directional controls escaped.
    pub arguments: String,
}

struct Route {
    tool: String,
    id: ToolId,
}

struct Request {
    id: ToolId,
    arguments: Value,
    reply: oneshot::Sender<Result<ToolOutput, &'static str>>,
}

/// A single turn's frozen tool catalog and connection to the chosen server.
pub struct Client {
    server: String,
    offers: Vec<ToolOffer>,
    routes: BTreeMap<String, Route>,
    requests: mpsc::Sender<Request>,
}

impl Client {
    /// Connect only after the user selects this server for the turn. Discovery
    /// can launch a configured process or contact a remote endpoint.
    ///
    /// # Errors
    /// Fails if the selection is invalid or disabled, discovery fails or times
    /// out, or the server has no usable catalog within the offer budget.
    pub async fn connect(server: String, model: &ModelDescriptor) -> Result<Self, &'static str> {
        Self::open(server, model, KeyStore::open_default).await
    }

    async fn open(
        server: String,
        model: &ModelDescriptor,
        keys: impl FnOnce() -> KeyStore + Send + 'static,
    ) -> Result<Self, &'static str> {
        if !valid_name(&server) {
            return Err(UNAVAILABLE);
        }
        let (ready, waiting) = oneshot::channel();
        let model = model.clone();
        // Loading reads the local vault. Unloading joins the plugin's I/O thread.
        tokio::task::spawn_blocking(move || {
            let keys = keys();
            tokio::runtime::Handle::current().block_on(plugin::serve(server, model, keys, ready));
        });
        tokio::time::timeout(Duration::from_secs(12), waiting)
            .await
            .map_err(|_| "The MCP server took too long to connect.")?
            .map_err(|_| UNAVAILABLE)?
    }

    /// Only rendered remote tools. Script helpers and server instructions stay private.
    #[must_use]
    pub fn offers(&self) -> &[ToolOffer] {
        &self.offers
    }

    /// Return the exact operation to show for this call. Unknown, oversized
    /// and provider-executed requests are ineligible for local execution.
    #[must_use]
    pub fn describe(&self, call: &ToolCall) -> Option<Review> {
        let (route, arguments) = self.review(call)?;
        Some(Review {
            server: self.server.clone(),
            tool: route.tool.clone(),
            arguments,
        })
    }

    fn review(&self, call: &ToolCall) -> Option<(&Route, String)> {
        if call.executor != ToolExecutor::Client {
            return None;
        }
        let route = self.routes.get(&call.name)?;
        // Serialize into a bounded buffer. Escape directional controls inside
        // keys as well as values without changing the JSON the user approves.
        let mut buffer = vec![0; MAX_ARGUMENTS];
        let mut remaining = buffer.as_mut_slice();
        serde_json::to_writer_pretty(&mut remaining, &call.arguments).ok()?;
        let size = MAX_ARGUMENTS - remaining.len();
        let mut text = String::with_capacity(size);
        for c in std::str::from_utf8(&buffer[..size]).ok()?.chars() {
            if c != '\n' && hidden(c) {
                write!(text, "\\u{:04x}", u32::from(c)).ok()?;
            } else {
                text.push(c);
            }
        }
        (text.len() <= MAX_ARGUMENTS).then_some((route, text))
    }

    /// Dispatch the unchanged call once after explicit approval of [`Self::describe`].
    /// Its output is untrusted. Dropping this future cancels local waiting
    /// but cannot undo work at the server.
    ///
    /// # Errors
    /// Refuses unreviewable calls. A timeout, failure or oversized result can
    /// follow an external effect. Check the outcome before attempting it again.
    pub async fn call(&self, call: &ToolCall) -> Result<ToolOutput, &'static str> {
        let (route, _) = self.review(call).ok_or(INVALID)?;
        let (reply, response) = oneshot::channel();
        self.requests
            .try_send(Request {
                id: route.id.clone(),
                arguments: Value::Object(call.arguments.clone()),
                reply,
            })
            .map_err(|_| "The MCP server is busy or disconnected.")?;
        tokio::time::timeout(Duration::from_secs(30), response)
            .await
            .map_err(|_| "MCP call timed out. The server may have completed it.")?
            .map_err(|_| FAILED)?
    }
}
