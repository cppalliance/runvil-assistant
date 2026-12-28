//! Connect only the MCP server selected for this turn through Runvil.

mod plugin;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::sync::LazyLock;
use std::time::Duration;

use plugin::Installation;
pub use plugin::ThreadPlugins;
use runvil_host::keys::{KeyStore, McpServer, McpServerStatus};
use runvil_host::plugin::{Approval, PermissionRequest};
use runvil_types::{
    BoxFuture, ModelDescriptor, ToolCall, ToolExecutor, ToolId, ToolOffer, ToolOutput,
};
use serde_json::Value;

static INSTALLED: LazyLock<Installation> = LazyLock::new(Installation::default);

/// Metadata from the installed plugin, without connecting to a server.
#[must_use]
pub fn plugin_info() -> Option<runvil_host::PluginInfo> {
    INSTALLED.info()
}

/// Borrow the same installation used by `plugin_info` for metadata queries.
/// This creates no additional Host attachment, run or remote connection.
#[must_use]
pub fn plugin_set() -> &'static runvil_host::PluginSet {
    INSTALLED.plugin_set()
}

const SETTINGS: &str = "Unable to read the MCP servers in Runvil.";
const UNAVAILABLE: &str = "Unable to connect to this MCP server. Check its settings in Runvil.";
const INVALID: &str = "This MCP tool request cannot be reviewed.";
const FAILED: &str = "The MCP call failed. Check the server before repeating the operation.";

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

/// One explicitly selected turn's tool catalog and connection to the chosen server.
pub struct Client {
    server: McpServer,
    offers: Vec<ToolOffer>,
    routes: BTreeMap<String, ToolId>,
    run: plugin::Run,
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

    /// Dispatch with a separate generic decision for each plugin question.
    /// Cancellation cannot undo a remote effect.
    /// # Errors
    /// Refuses unavailable routes, changed settings and plugin failures.
    pub async fn call_with(
        &self,
        call: &ToolCall,
        review: &(dyn Fn(PermissionRequest) -> BoxFuture<'static, Approval> + Send + Sync),
        output: &(dyn Fn(&str) + Send + Sync),
    ) -> Result<ToolOutput, &'static str> {
        if call.executor != ToolExecutor::Client {
            return Err(INVALID);
        }
        let route = self.routes.get(&call.name).ok_or(INVALID)?;
        self.run
            .call(
                self.server.clone(),
                route,
                Value::Object(call.arguments.clone()),
                review,
                output,
            )
            .await
    }
}
