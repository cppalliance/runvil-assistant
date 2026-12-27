//! Keep one Runvil pack alive from discovery through the last reviewed call.

use std::collections::BTreeMap;
use std::sync::Arc;

use harness_plugin_loader::{HostResources, load_with};
use runvil_keys::KeyStore;
use runvil_plugin::{Pack, RenderContext, ToolCallOrigin, ToolContext, ToolFiles};
use runvil_types::{
    BoxFuture, ModelDescriptor, ToolCaller, ToolId, ToolOffer, ToolOutputTrust,
    validate_tool_schema,
};
use runvil_vfs::{VfsError, VfsOp, VfsOutcome};
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};

use crate::{Client, FAILED, Request, Route, UNAVAILABLE, valid_name};

const CATALOG: &str = "This MCP server has no usable tools or its catalog is invalid.";
const LARGE: &str = "This MCP server offers too many tools or too much tool information.";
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

fn load(server: &str, keys: &KeyStore) -> Result<Arc<dyn Pack>, &'static str> {
    let mut selected = keys
        .mcp_server(server)
        .and_then(|s| s.resolve())
        .map_err(|_| UNAVAILABLE)?
        .ok_or(UNAVAILABLE)?;
    if selected.name != server {
        return Err(UNAVAILABLE);
    }
    let limits = selected.limits.get_or_insert_default();
    limits.max_result_bytes = Some(
        limits
            .max_result_bytes
            .unwrap_or(MAX_RESULT)
            .min(MAX_RESULT),
    );
    let credentials =
        json!({"mcpResolvedServers":{(server): selected.to_json()}, "mcpDeferred":true});
    let settings = json!({"servers":[server]});
    load_with(
        runvil_plugin_sdk::entry::<plugin_mcp_client::Mcp>,
        &credentials.to_string(),
    )
    .and_then(|plugin| plugin.attach_with(&settings.to_string()))
    .and_then(|host| host.begin_run(HostResources::new()))
    .and_then(|run| run.new_pack("runvil/mcp"))
    .map_err(|_| UNAVAILABLE)
}

async fn discover(
    server: String,
    pack: &dyn Pack,
    model: &ModelDescriptor,
    requests: mpsc::Sender<Request>,
) -> Result<Client, &'static str> {
    pack.ready().await.map_err(|_| UNAVAILABLE)?;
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
        if namespace != &server || !valid_name(original) || tool.pack() != Some("mcp") {
            return Err(CATALOG);
        }
        let offer = ToolOffer::from(&tool);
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
        requests,
    })
}

pub(super) async fn serve(
    server: String,
    model: ModelDescriptor,
    keys: KeyStore,
    mut ready: oneshot::Sender<Result<Client, &'static str>>,
) {
    if ready.is_closed() {
        return;
    }
    let Ok(pack) = load(&server, &keys) else {
        return;
    };
    let (tx, mut rx) = mpsc::channel(1);
    let client = tokio::select! {
        biased;
        () = ready.closed() => return,
        client = discover(server, pack.as_ref(), &model, tx) => client,
    };
    if ready.send(client).is_err() {
        return;
    }
    let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
    while let Some(Request {
        id,
        arguments,
        mut reply,
    }) = rx.recv().await
    {
        let context = ToolContext::new(&id, &origin, &NoFiles);
        let output = tokio::select! {
            biased;
            () = reply.closed() => continue,
            result = pack.call(context, arguments) => result,
        };
        let result = match output {
            Ok(value)
                if value.trust() == ToolOutputTrust::Untrusted
                    && value.text().len() as u64 <= MAX_RESULT =>
            {
                Ok(value)
            }
            _ => Err(FAILED),
        };
        let _ = reply.send(result);
    }
}
