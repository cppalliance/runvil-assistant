//! The installation shares Runvil transports. A chat owns a run, and a turn
//! gets only the rendered offers it explicitly selected.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use std::time::Duration;

use runvil_host::HostResources;
use runvil_host::keys::{KeyStore, McpServer};
use runvil_host::plugin::{Pack, RenderContext, ToolContext, ToolFiles};
use runvil_host::plugins::{Attachment, RunHandle, await_ready, load_with};
use runvil_host::vfs::{VfsError, VfsOp, VfsOutcome};
use runvil_types::{
    BoxFuture, ModelDescriptor, SecretString, ToolCallOrigin, ToolCaller, ToolId, ToolOffer,
    ToolOutput, ToolOutputTrust, validate_tool_schema,
};
use serde_json::{Value, json};
use tokio::sync::Mutex;

use crate::{Client, FAILED, Route, UNAVAILABLE, valid_name};

const CATALOG: &str = "This MCP server has no usable tools or its catalog is invalid.";
const LARGE: &str = "This MCP catalog exceeds 64 tools or 64 KiB. Discovery may have contacted the server. No tool call or model request was sent. Send again without MCP.";
const MAX_RESULT: u64 = 64 * 1024;

struct NoFiles;

impl ToolFiles for NoFiles {
    fn request(&self, _: VfsOp) -> BoxFuture<'_, Result<VfsOutcome, VfsError>> {
        Box::pin(std::future::ready(Err(VfsError::PermissionDenied {
            path: "/".into(),
            reason: "MCP tools cannot access the chat workspace.".into(),
        })))
    }
}

fn credentials(server: &McpServer) -> Result<SecretString, &'static str> {
    let mut selected = server
        .resolve()
        .map_err(|_| UNAVAILABLE)?
        .ok_or(UNAVAILABLE)?;
    let limits = selected.limits.get_or_insert_default();
    limits.max_result_bytes = Some(
        limits
            .max_result_bytes
            .unwrap_or(MAX_RESULT)
            .min(MAX_RESULT),
    );
    // Compare the exact effective loader input, including expanded secrets and
    // execution limits. Never use a URL or credential as a public cache key.
    let input =
        json!({"mcpResolvedServers":{(server.name()): selected.to_json()}, "mcpDeferred":true});
    SecretString::new(input.to_string()).map_err(|_| UNAVAILABLE)
}

struct Host {
    credentials: SecretString,
    attachment: Option<Arc<Attachment>>,
}

impl Drop for Host {
    fn drop(&mut self) {
        // The last attachment unloads the plugin and joins its I/O thread.
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            let attachment = self.attachment.take();
            runtime.spawn_blocking(move || drop(attachment));
        }
    }
}

/// Process-wide MCP installation. Only selected configurations are loaded.
/// The last live chat or turn using a transport releases it.
#[derive(Default)]
pub(super) struct Installation {
    hosts: Arc<Mutex<BTreeMap<String, Weak<Host>>>>,
}

impl Installation {
    async fn select(
        &self,
        name: String,
        keys: impl FnOnce() -> KeyStore + Send + 'static,
    ) -> Result<(Arc<Host>, McpServer), &'static str> {
        // Serialize resolution and load, never network discovery or tool calls.
        // Keep at most the plugin's namespace limit across live selections.
        let mut hosts = Arc::clone(&self.hosts).lock_owned().await;
        hosts.retain(|_, host| host.strong_count() > 0);
        if hosts.len() >= 128 && !hosts.contains_key(&name) {
            return Err(UNAVAILABLE);
        }
        let previous = hosts.get(&name).and_then(Weak::upgrade);
        let load = move || {
            let server = keys().mcp_server(&name).map_err(|_| UNAVAILABLE)?;
            let credentials = credentials(&server)?;
            if let Some(host) = previous
                && host.credentials == credentials
            {
                return Ok((host, server));
            }
            // PluginSet delivers credentials to every queued load. Only the
            // selected MCP transport may receive this server's secrets.
            let attachment = load_with(
                runvil_plugin_sdk::entry::<plugin_mcp_client::Mcp>,
                credentials.expose_secret(),
            )
            .and_then(|plugin| plugin.attach_with(&json!({"servers":[name]}).to_string()))
            .map_err(|_| UNAVAILABLE)?;
            let host = Arc::new(Host {
                credentials,
                attachment: Some(attachment),
            });
            Ok((host, server))
        };
        // Stop or timeout drops the waiter, but cannot stop blocking work.
        // Keep the lock until that work ends. Only a live waiter may publish.
        let (mut hosts, loaded) = tokio::task::spawn_blocking(move || (hosts, load()))
            .await
            .map_err(|_| UNAVAILABLE)?;
        // A failed lookup in one chat must not evict another chat's live host.
        if let Ok((host, server)) = &loaded {
            hosts.insert(server.name().to_owned(), Arc::downgrade(host));
        }
        loaded
    }
}

/// A chat retains one selected server's run. A transport failure requests a
/// fresh catalog on the next selection. Changed settings require a fresh run.
#[derive(Default)]
pub struct ThreadPlugins {
    active: Mutex<Option<Arc<Run>>>,
}

pub(super) struct Run {
    // Release the pack and its RunHandle before unloading the host.
    pack: Arc<dyn Pack>,
    pub(super) handle: Arc<RunHandle>,
    host: Arc<Host>,
    refresh_on_select: AtomicBool,
    dispatch: Mutex<()>,
}

impl ThreadPlugins {
    pub(super) async fn open(
        &self,
        installed: &Installation,
        server: String,
        model: &ModelDescriptor,
        keys: impl FnOnce() -> KeyStore + Send + 'static,
    ) -> Result<Client, &'static str> {
        if !valid_name(&server) {
            return Err(UNAVAILABLE);
        }
        tokio::time::timeout(Duration::from_secs(12), async {
            let mut active = self.active.lock().await;
            // Keep the existing run if Stop interrupts a settings recheck
            // or a render for a different model on the same server.
            let (host, server) = installed
                .select(server, keys)
                .await
                .inspect_err(|_| *active = None)?;
            let handle = if let Some(run) = active.as_ref()
                && Arc::ptr_eq(&host, &run.host)
            {
                if !run.refresh_on_select.load(Ordering::Acquire) {
                    return discover(server, Arc::clone(run), model).await;
                }
                Arc::clone(&run.handle)
            } else {
                *active = None;
                host.attachment
                    .as_ref()
                    .ok_or(UNAVAILABLE)?
                    .begin_run(HostResources::new())
                    .map_err(|_| UNAVAILABLE)?
            };
            let pack = handle.new_pack("runvil/mcp").map_err(|_| UNAVAILABLE)?;
            await_ready(&pack).await.map_err(|_| UNAVAILABLE)?;
            let run = Arc::new(Run {
                pack,
                handle,
                host,
                refresh_on_select: AtomicBool::new(false),
                dispatch: Mutex::new(()),
            });
            let client = discover(server, Arc::clone(&run), model).await?;
            *active = Some(run);
            Ok(client)
        })
        .await
        .map_err(|_| "The MCP server took too long to connect.")?
    }
}

async fn discover(
    server: McpServer,
    run: Arc<Run>,
    model: &ModelDescriptor,
) -> Result<Client, &'static str> {
    let pack = &run.pack;
    // Only rendering filters out Lua-only resource, prompt and task helpers.
    let tools = pack
        .render(RenderContext::new("chat", model), pack.tools())
        .await
        .map_err(|_| CATALOG)?;
    if tools.is_empty() {
        return Err(CATALOG);
    }
    if tools.len() > 64 {
        return Err(LARGE);
    }
    let metadata = pack.catalog_metadata();
    let mut routes = BTreeMap::new();
    let mut offers = Vec::with_capacity(tools.len());
    for tool in tools {
        // The pinned plugin stores [namespace, original name, destination identity].
        // Wire aliases can be hashes. Never infer a route from their spelling or
        // publish the destination, profiles or server instructions.
        let row = metadata
            .get(tool.name())
            .and_then(Value::as_array)
            .ok_or(CATALOG)?;
        let [
            Value::String(namespace),
            Value::String(original),
            Value::String(_),
        ] = row.as_slice()
        else {
            return Err(CATALOG);
        };
        if namespace != server.name() || !valid_name(original) || tool.pack() != Some("mcp") {
            return Err(CATALOG);
        }
        let mut offer = ToolOffer::from(&tool);
        // The wire alias can be opaque. Use the same verified name as the
        // approval card, unless Runvil already used it as the description.
        if offer.description != *original {
            let name = serde_json::to_string(original).map_err(|_| CATALOG)?;
            offer.description = format!("MCP tool {name}. {}", offer.description);
        }
        validate_tool_schema(&offer.name, &offer.input_schema).map_err(|_| CATALOG)?;
        let route = Route {
            id: ToolId::from_tool_info(&tool).map_err(|_| CATALOG)?,
            tool: original.clone(),
        };
        if routes.insert(offer.name.clone(), route).is_some() {
            return Err(CATALOG);
        }
        offers.push(offer);
    }
    if serde_json::to_vec(&offers).map_err(|_| CATALOG)?.len() > 64 * 1024 {
        return Err(LARGE);
    }
    Ok(Client {
        server,
        offers,
        routes,
        run,
    })
}

impl Run {
    pub(super) async fn call(
        &self,
        server: McpServer,
        id: &ToolId,
        arguments: Value,
    ) -> Result<ToolOutput, &'static str> {
        let _permit = self
            .dispatch
            .try_lock()
            .map_err(|_| "The MCP server is busy or disconnected.")?;
        // Approval applies only to the exact configuration used for discovery.
        let current = tokio::task::spawn_blocking(move || credentials(&server))
            .await
            .map_err(|_| UNAVAILABLE)??;
        if current != self.host.credentials {
            return Err(UNAVAILABLE);
        }
        let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
        let context = ToolContext::new(id, &origin, &NoFiles);
        match self.pack.call(context, arguments).await {
            Ok(value)
                if value.trust() == ToolOutputTrust::Untrusted
                    && value.text().len() as u64 <= MAX_RESULT =>
            {
                Ok(value)
            }
            Err(error) if error.code == runvil_types::ErrorCode::ToolInvalidArguments => Err(
                "The MCP server rejected the arguments. Check the tool parameters and the \
                 previous outcome before requesting a corrected call.",
            ),
            Err(error) if error.code == runvil_types::ErrorCode::ToolTransport => {
                // Runvil uses this code for a stale route and for failures
                // after dispatch. Never retry the call or infer its outcome.
                self.refresh_on_select.store(true, Ordering::Release);
                Err(FAILED)
            }
            _ => Err(FAILED),
        }
    }
}
