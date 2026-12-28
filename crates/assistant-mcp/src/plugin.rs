//! One process-wide MCP Plugin installation, one execution scope per chat,
//! and explicit per-turn `runvil/mcp` selection through `HostResources`.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use runvil_host::keys::{KeyStore, McpServer};
use runvil_host::plugin::{Pack, RenderContext, ToolContext, ToolFiles};
use runvil_host::vfs::{VfsError, VfsOp, VfsOutcome};
use runvil_host::{AttachedPlugins, HostResources, PluginRun, PluginSet};
use runvil_types::{
    BoxFuture, ModelDescriptor, SecretString, ToolCallOrigin, ToolCaller, ToolId, ToolOffer,
    ToolOutput, ToolOutputTrust, validate_tool_schema,
};
use serde_json::{Value, json};
use tokio::sync::{Mutex, OnceCell};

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

fn mcp_value(server: &McpServer) -> Result<Value, &'static str> {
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
    Ok(json!({
        "resolvedServers": { (server.name()): selected.to_json() },
        "allowed": [server.name()],
        "deferred": true
    }))
}

fn resources_document(value: &Value) -> Result<SecretString, &'static str> {
    SecretString::new(json!({"runvil/mcp": value}).to_string()).map_err(|_| UNAVAILABLE)
}

fn host_resources(value: &Value) -> Result<HostResources, &'static str> {
    let mut resources = HostResources::new();
    let cloned = value.clone();
    resources
        .provide("runvil/mcp", move || Some(cloned.clone()))
        .map_err(|_| UNAVAILABLE)?;
    Ok(resources)
}

/// Process-wide MCP Plugin installation loaded with empty startup resources
/// so zero namespaces are pinned and zero background threads start idle.
pub(super) struct Installation {
    attached: AttachedPlugins,
    /// Serializes blocking credential resolution so concurrent selections
    /// wait in order without dropping active runs when cancelled.
    gate: Arc<Mutex<()>>,
    /// Tracks the latest committed configuration revision per server name so
    /// an `A -> B -> A` revert across chats never reuses an older `Run`.
    revisions: Mutex<BTreeMap<String, (SecretString, u64)>>,
}

impl Default for Installation {
    fn default() -> Self {
        let (set, _) = PluginSet::builder()
            .with_plugin(runvil_plugin_sdk::entry::<plugin_mcp_client::Mcp>)
            .build();
        Self {
            attached: set.attach(),
            gate: Arc::new(Mutex::new(())),
            revisions: Mutex::new(BTreeMap::new()),
        }
    }
}

/// One conversation's MCP execution scope. Reuses a single `PluginRun` across
/// turns and selects only the current turn's authorized server via
/// `HostResources`.
#[derive(Default)]
pub struct ThreadPlugins {
    handle: OnceCell<Arc<Mutex<PluginRun>>>,
    active: Mutex<Option<Arc<Run>>>,
}

pub(super) struct Run {
    server_name: String,
    resources: SecretString,
    revision: u64,
    pack: Arc<dyn Pack>,
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "keeps the PluginRun alive until its Pack drops")
    )]
    pub(super) handle: Arc<Mutex<PluginRun>>,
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
            let guard = Arc::clone(&installed.gate).lock_owned().await;
            let resolved = tokio::task::spawn_blocking(move || {
                let _guard = guard;
                let server = keys().mcp_server(&server).map_err(|_| UNAVAILABLE)?;
                let value = mcp_value(&server)?;
                let doc = resources_document(&value)?;
                Ok::<_, &'static str>((server, value, doc))
            })
            .await
            .map_err(|_| UNAVAILABLE)?
            .inspect_err(|_| *active = None)?;
            let (server, value, doc) = resolved;
            let revision = {
                let revisions = installed.revisions.lock().await;
                revisions
                    .get(server.name())
                    .and_then(|(cur, rev)| (*cur == doc).then_some(*rev))
            };
            if let Some(run) = active.as_ref()
                && run.server_name == server.name()
                && run.resources == doc
                && Some(run.revision) == revision
                && !run.refresh_on_select.load(Ordering::Acquire)
            {
                return discover(server, Arc::clone(run), model).await;
            }
            let handle = Arc::clone(
                self.handle
                    .get_or_init(|| async {
                        Arc::new(Mutex::new(
                            installed.attached.begin_run(HostResources::new()),
                        ))
                    })
                    .await,
            );
            let resources = host_resources(&value)?;
            let pack = handle
                .lock()
                .await
                .pack_with("runvil/mcp", &resources)
                .await
                .map_err(|_| UNAVAILABLE)?;
            let next_rev = {
                let mut revisions = installed.revisions.lock().await;
                match revisions.get_mut(server.name()) {
                    Some((cur, rev)) if *cur == doc => *rev,
                    Some(entry) => {
                        let next = entry.1 + 1;
                        *entry = (doc.clone(), next);
                        next
                    }
                    None => {
                        revisions.insert(server.name().to_owned(), (doc.clone(), 1));
                        1
                    }
                }
            };
            let run = Arc::new(Run {
                server_name: server.name().to_owned(),
                resources: doc,
                revision: next_rev,
                pack,
                handle,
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
    let render_cx = RenderContext::new("chat", model)
        .with_resources(run.resources.expose_secret())
        .map_err(|_| CATALOG)?;
    let tools = pack
        .render(render_cx, pack.tools())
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
        let current = tokio::task::spawn_blocking(move || {
            let value = mcp_value(&server)?;
            resources_document(&value)
        })
        .await
        .map_err(|_| UNAVAILABLE)??;
        if current != self.resources {
            return Err(UNAVAILABLE);
        }
        let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
        let context = ToolContext::new(id, &origin, &NoFiles)
            .with_resources(current.expose_secret())
            .map_err(|_| UNAVAILABLE)?;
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
