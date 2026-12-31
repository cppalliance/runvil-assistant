//! One process-wide MCP Plugin installation, one execution scope per chat,
//! and explicit per-turn `runvil/mcp` selection through `HostResources`.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use runvil_host::keys::{KeyStore, McpServer};
use runvil_host::plugin::{
    Approval, Pack, PermissionRequest, RenderContext, ToolContext, ToolFiles,
};
use runvil_host::vfs::{VfsError, VfsOp, VfsOutcome};
use runvil_host::{AttachedPlugins, HostResources, PluginRun, PluginSet};
use runvil_types::{
    BoxFuture, ModelDescriptor, SecretString, ToolCallOrigin, ToolCaller, ToolId, ToolOutput,
};
use serde_json::{Value, json};
use tokio::sync::{Mutex, OnceCell};

use crate::{Client, FAILED, UNAVAILABLE, valid_name};

const CATALOG: &str = "This MCP server has no usable tools or its catalog is invalid.";
const MCP_PACK: &str = "runvil/mcp";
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
    SecretString::new(json!({ (MCP_PACK): value }).to_string()).map_err(|_| UNAVAILABLE)
}

fn host_resources(value: &Value) -> Result<HostResources, &'static str> {
    let mut resources = HostResources::new();
    let cloned = value.clone();
    resources
        .provide(MCP_PACK, move || Some(cloned.clone()))
        .map_err(|_| UNAVAILABLE)?;
    Ok(resources)
}

async fn current_resources(server: McpServer) -> Result<SecretString, &'static str> {
    tokio::task::spawn_blocking(move || {
        let value = mcp_value(&server)?;
        resources_document(&value)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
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
                .pack_with(MCP_PACK, &resources)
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
    Ok(Client { server, tools, run })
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
            .map_err(|_| "Another MCP tool call is already running in this turn.")?;
        // Approval applies only to the exact configuration used for discovery.
        let current = current_resources(server.clone()).await?;
        if current != self.resources {
            return Err(UNAVAILABLE);
        }
        let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
        let stale = AtomicBool::new(false);
        let denied = AtomicBool::new(false);
        let approve = |request| -> BoxFuture<'_, Approval> {
            let server = server.clone();
            let stale = &stale;
            let denied = &denied;
            let expected = &self.resources;
            Box::pin(async move {
                match review(request).await {
                    Approval::Deny => {
                        denied.store(true, Ordering::Relaxed);
                        Approval::Deny
                    }
                    Approval::AllowOnce => {
                        if current_resources(server).await.ok().as_ref() == Some(expected) {
                            Approval::AllowOnce
                        } else {
                            stale.store(true, Ordering::Relaxed);
                            Approval::Deny
                        }
                    }
                }
            })
        };
        let context = ToolContext::new(id, &origin, &NoFiles)
            .with_approval(&approve)
            .with_output(output)
            .with_resources(current.expose_secret())
            .map_err(|_| UNAVAILABLE)?;
        let outcome = self.pack.call(context, arguments).await;
        if stale.load(Ordering::Relaxed) {
            return Err(UNAVAILABLE);
        }
        match outcome {
            Ok(value) => Ok(value),
            Err(error) if error.code == runvil_types::ErrorCode::ToolInvalidArguments => Err(
                "The MCP server rejected the arguments. Check the tool parameters and the \
                 previous outcome before requesting a corrected call.",
            ),
            Err(_) if denied.load(Ordering::Relaxed) => {
                Err("Permission denied for this MCP tool call.")
            }
            Err(_) => Err(FAILED),
        }
    }
}
