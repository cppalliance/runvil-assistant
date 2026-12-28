//! One process-wide MCP Plugin installation, one execution scope per chat,
//! and explicit per-turn `runvil/mcp` selection through `HostResources`.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use runvil_host::keys::{KeyStore, McpServer};
use runvil_host::plugin::{
    Approval, Pack, PermissionRequest, RenderContext, ToolContext, ToolFiles,
};
use runvil_host::vfs::{VfsError, VfsOp, VfsOutcome};
use runvil_host::{AttachedPlugins, HostResources, PluginRun, PluginSet};
use runvil_types::{
    BoxFuture, ModelDescriptor, SecretString, ToolCallOrigin, ToolCaller, ToolId, ToolOffer,
    ToolOutput, ToolOutputTrust, validate_tool_schema,
};
use serde_json::{Value, json};
use tokio::sync::{Mutex, OnceCell};

use crate::{Client, FAILED, UNAVAILABLE, valid_name};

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
}

impl Installation {
    pub(super) fn plugin_set(&self) -> &PluginSet {
        self.attached.plugin_set()
    }

    pub(super) fn info(&self) -> Option<runvil_host::PluginInfo> {
        self.attached
            .plugin_set()
            .plugins()
            .first()
            .map(|plugin| plugin.info())
    }
}

impl Default for Installation {
    fn default() -> Self {
        let (set, _) = PluginSet::builder()
            .with_plugin(runvil_plugin_sdk::entry::<plugin_mcp_client::Mcp>)
            .build();
        Self {
            attached: set.attach(),
        }
    }
}

/// One conversation's MCP execution scope. Reuses a single `PluginRun` across
/// turns and selects only the current turn's authorized server via
/// `HostResources`.
#[derive(Default)]
pub struct ThreadPlugins {
    handle: OnceCell<Mutex<PluginRun>>,
}

pub(super) struct Run {
    resources: SecretString,
    pack: Arc<dyn Pack>,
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
            let resolved = tokio::task::spawn_blocking(move || {
                let server = keys().mcp_server(&server).map_err(|_| UNAVAILABLE)?;
                let value = mcp_value(&server)?;
                let doc = resources_document(&value)?;
                Ok::<_, &'static str>((server, value, doc))
            })
            .await
            .map_err(|_| UNAVAILABLE)??;
            let (server, value, doc) = resolved;
            let handle = self
                .handle
                .get_or_init(|| async {
                    Mutex::new(installed.attached.begin_run(HostResources::new()))
                })
                .await;
            let resources = host_resources(&value)?;
            // The plugin owns transport reuse, catalog freshness and credential
            // epochs. Every explicit selection obtains its current snapshot.
            let pack = handle
                .lock()
                .await
                .pack_with("runvil/mcp", &resources)
                .await
                .map_err(|_| UNAVAILABLE)?;
            let run = Run {
                resources: doc,
                pack,
                dispatch: Mutex::new(()),
            };
            discover(server, run, model).await
        })
        .await
        .map_err(|_| "The MCP server took too long to connect.")?
    }
}

async fn discover(
    server: McpServer,
    run: Run,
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
    let mut routes = BTreeMap::new();
    let mut offers = Vec::with_capacity(tools.len());
    for tool in tools {
        let offer = ToolOffer::from(&tool);
        validate_tool_schema(&offer.name, &offer.input_schema).map_err(|_| CATALOG)?;
        let route = ToolId::from_tool_info(&tool).map_err(|_| CATALOG)?;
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
        review: &(dyn Fn(PermissionRequest) -> BoxFuture<'static, Approval> + Send + Sync),
        output: &(dyn Fn(&str) + Send + Sync),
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
        let approve = |request| -> BoxFuture<'_, Approval> { review(request) };
        let context = ToolContext::new(id, &origin, &NoFiles)
            .with_approval(&approve)
            .with_output(output)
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
            _ => Err(FAILED),
        }
    }
}
