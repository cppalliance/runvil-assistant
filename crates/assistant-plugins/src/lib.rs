//! Plugin integration and turn-scoped files; plugins own permission policy.
//!
//! ## Invariants
//!
//! - **Role:** Tier 1: Adapters & Storage - installed Runvil Plugin catalog
//!   inspection (`inspect_plugin`), project filename mention lookup
//!   (`mention_files`), turn-scoped VFS mounting, and generic tool dispatch
//!   (`ThreadPlugins`, `Callbacks`).
//! - **Allowed workspace dependencies:** `assistant-input`, `assistant-mcp`,
//!   and `assistant-project`.
//! - **Core guarantees:** Treats Plugins as generic authorities over schemas,
//!   permission policy, and enforcement without branching on plugin identity or
//!   inferring tool status from output text. Schema inspection leaves
//!   permissions unchanged. Execution deadlines pause while `Reviewing` awaits
//!   user consent and pending requests deny immediately if the reviewer drops.
use assistant_input::Snapshot;
use assistant_project::{Project, visible_child};
use runvil_host::plugin::{Approval, PermissionRequest, RenderContext, ToolContext, ToolFiles};
use runvil_host::vfs::{Access, MemoryBackend, Origin, VfsError, VfsOp, VfsOutcome, VfsRef};
use runvil_tools::{OfferMode, Resolution, ToolSet};
use runvil_types::{BoxFuture, ModelDescriptor, ToolCall, ToolCallOrigin, ToolCaller, ToolOffer};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{oneshot, watch};
mod catalog;
mod mentions;
mod output;
mod plugins;
pub use assistant_mcp::servers as mcp_servers;
pub use catalog::{
    PluginDetails, PluginDetailsError, PluginPackSummary, PluginToolSummary, inspect_plugin,
};
pub use mentions::mention_files;
pub use output::Execution;
pub use plugins::{ThreadPlugins, installed_plugins};
struct Files(Access);
impl ToolFiles for Files {
    fn request(&self, op: VfsOp) -> BoxFuture<'_, Result<VfsOutcome, VfsError>> {
        Box::pin(async move {
            let mut result = self.0.perform(&op);
            if let (VfsOp::List { path }, Ok(VfsOutcome::Entries(entries))) = (&op, &mut result) {
                let dir = if path == "/" {
                    path.as_str()
                } else {
                    path.trim_end_matches('/')
                };
                if assistant_project::is_directory(dir) {
                    entries.retain(|entry| visible_child(dir, entry));
                }
            }
            result
        })
    }
}
/// Generic, per-invocation consent and progress supplied by the host.
pub struct Callbacks {
    review: Arc<dyn Fn(PermissionRequest) -> BoxFuture<'static, Approval> + Send + Sync>,
    output: Arc<dyn Fn(&str) + Send + Sync>,
}
impl Callbacks {
    /// Each permission request receives a separate decision future.
    pub fn new(
        review: impl Fn(PermissionRequest) -> BoxFuture<'static, Approval> + Send + Sync + 'static,
        output: impl Fn(&str) + Send + Sync + 'static,
    ) -> Self {
        Self {
            review: Arc::new(review),
            output: Arc::new(output),
        }
    }
}
// Review time is not execution time. The guard also handles cancellation.
struct Reviewing(watch::Sender<usize>);
impl Reviewing {
    fn new(state: &watch::Sender<usize>) -> Self {
        state.send_modify(|count| *count += 1);
        Self(state.clone())
    }
}
impl Drop for Reviewing {
    fn drop(&mut self) {
        self.0.send_modify(|count| *count -= 1);
    }
}
async fn bounded<T>(
    future: impl std::future::Future<Output = T>,
    mut review: watch::Receiver<usize>,
) -> Result<T, &'static str> {
    const TIMEOUT: &str = "Tool timed out. Check the outcome before retrying.";
    tokio::pin!(future);
    let mut remaining = Duration::from_secs(30);
    loop {
        let paused = *review.borrow_and_update() > 0;
        let start = tokio::time::Instant::now();
        tokio::select! {
            biased;
            value = &mut future => return Ok(value),
            changed = review.changed() => {
                if !paused { remaining = remaining.saturating_sub(start.elapsed()); }
                if changed.is_err() {
                    // The callback can drop before the dispatch result arrives.
                    // No reviews remain; completion still belongs to the operation.
                    return tokio::time::timeout(remaining, future).await.map_err(|_| TIMEOUT);
                }
            }
            () = tokio::time::sleep(remaining), if !paused => return Err(TIMEOUT),
        }
    }
}
/// Turn-scoped workspace resources, without physical paths or credentials.
#[must_use]
pub fn workspace_context(has_project: bool, has_attachments: bool) -> String {
    let project = if has_project {
        "Project files under /project are read-only. "
    } else {
        "No project is connected. "
    };
    let files = if has_attachments {
        "Temporary files contain copies of this turn's attachments. "
    } else {
        "Temporary files start empty. "
    };
    format!(
        "Workspace for this turn. {project}{files}Temporary files from earlier turns have expired. Plugins may request permission for their operations."
    )
}
/// One turn's rendered tool catalog and fresh temporary files.
pub struct Tools {
    catalog: ToolSet,
    run: Arc<plugins::Run>,
    vfs: VfsRef,
    project: Option<Project>,
    mcp: Option<assistant_mcp::Client>,
}
impl ThreadPlugins {
    /// Create a fresh attachment workspace, reuse this chat's packs, and render
    /// selected packs and the optional MCP server into one tool set.
    /// STD and Web tools are static; other plugins use progressive discovery.
    /// A disabled MCP plugin skips connection even when a server is selected.
    /// # Errors
    /// Reports unknown selections, unavailable plugins or servers, invalid or
    /// ambiguous catalogs, or attachment copy failures.
    /// `None` selects all installed plugins; an empty slice selects none.
    /// A failed selection leaves the previous packs usable.
    pub async fn turn(
        &self,
        snapshot: &Snapshot,
        project: Option<Project>,
        plugins: Option<&[String]>,
        model: &ModelDescriptor,
        server: Option<String>,
    ) -> Result<Tools, &'static str> {
        let vfs = VfsRef::new(MemoryBackend::new());
        for (name, contents) in snapshot.files() {
            if project.is_some() && Project::conflicts_with_mount(name) {
                return Err(
                    "Rename the attachment named project before using a project workspace.",
                );
            }
            let path = format!("/{name}");
            vfs.acquire(Origin::new("attachment"))
                .and_then(|access| access.write(&path, contents.as_bytes()))
                .map_err(|_| "Could not copy the attachment into the workspace.")?;
        }
        let (run, mcp_enabled) = self.run(plugins).await?;
        let mut builder = ToolSet::builder();
        for pack in &run.packs {
            let resources = tokio::task::spawn_blocking(pack.resources)
                .await
                .map_err(|_| "Plugin resources unavailable.")??;
            let context = RenderContext::new("chat", model)
                .with_resources(&resources)
                .map_err(|_| "Plugin resources unavailable.")?;
            let tools = pack
                .pack
                .render(context, pack.pack.tools())
                .await
                .map_err(|_| "Plugin catalog unavailable.")?;
            for tool in tools {
                builder.offer(tool, pack.mode);
            }
        }
        let mcp = if let Some(server) = server.filter(|_| mcp_enabled) {
            let mut client = self.mcp.connect(server, model).await?;
            for tool in client.take_tools() {
                builder.offer(tool, OfferMode::Dynamic);
            }
            Some(client)
        } else {
            None
        };
        let catalog = builder
            .build()
            .map_err(|_| "Plugin catalog contains conflicting tools.")?;
        Ok(Tools {
            catalog,
            run,
            vfs,
            project,
            mcp,
        })
    }
}
impl Tools {
    /// Exact schemas to supply to inference.
    #[must_use]
    pub fn offers(&self) -> &[ToolOffer] {
        self.catalog.offers()
    }
    /// Dispatch a rendered tool with generic consent and progress callbacks.
    /// Dropping this future cancels waiting but cannot undo completed effects.
    /// Human review is excluded from the execution deadline.
    /// # Errors
    /// Reports unavailable tools, plugin failures and execution timeouts.
    pub async fn run_with(
        &self,
        call: &ToolCall,
        callbacks: Callbacks,
    ) -> Result<Execution, String> {
        let invocation = match self
            .catalog
            .resolve(call.clone())
            .map_err(|e| e.to_string())?
        {
            Resolution::Invoke(invocation) => invocation,
            Resolution::Reply(reply) => return Ok(Execution::discovery(reply)),
            Resolution::Unbound(_) => {
                return Err("This tool is unavailable. Use a tool offered for this turn.".into());
            }
        };
        let call = &invocation.call;
        let (state, waiting) = watch::channel(0usize);
        let review = move |request| -> BoxFuture<'static, Approval> {
            let guard = Reviewing::new(&state);
            let review = Arc::clone(&callbacks.review);
            Box::pin(async move {
                let _guard = guard;
                review(request).await
            })
        };
        let output = callbacks.output;
        if let Some(handler) = self
            .run
            .packs
            .iter()
            .find(|pack| pack.id == invocation.binding.id().pack())
        {
            let pack = Arc::clone(&handler.pack);
            let resources = handler.resources;
            let id = invocation.binding.id().clone();
            let vfs = self.vfs.clone();
            let project = self.project.clone();
            let calls = Arc::clone(&self.run.calls);
            let arguments = serde_json::Value::Object(call.arguments.clone());
            let (mut result, response) = oneshot::channel();
            let dispatch = async move {
                let permit = calls.lock_owned().await;
                tokio::task::spawn_blocking(move || {
                    let _permit = permit;
                    tokio::runtime::Handle::current().block_on(async move {
                        let invoke = async {
                            let workspace = if let Some(project) = project {
                                project.open_with_temporary(vfs)?
                            } else {
                                vfs
                            };
                            let files = Files(
                                workspace
                                    .acquire(Origin::new("chat"))
                                    .map_err(|_| "Workspace unavailable.")?,
                            );
                            let resources = resources()?;
                            let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
                            let approve = |request| -> BoxFuture<'_, Approval> { review(request) };
                            let context = ToolContext::new(&id, &origin, &files)
                                .with_resources(&resources)
                                .map_err(|_| "Plugin resources unavailable.")?
                                .with_approval(&approve)
                                .with_output(output.as_ref());
                            pack.call(context, arguments)
                                .await
                                .map_err(|error| error.to_string())
                        };
                        tokio::select! {
                            biased;
                            () = result.closed() => (),
                            value = invoke => { let _ = result.send(value); }
                        }
                    });
                });
                response.await.map_err(|_| "Workspace closed.")?
            };
            return bounded(dispatch, waiting)
                .await?
                .map(|value| Execution::new(call, value));
        }
        let client = self.mcp.as_ref().ok_or("This tool is unavailable.")?;
        bounded(
            client.invoke(&invocation, &review, output.as_ref()),
            waiting,
        )
        .await?
        .map(|value| Execution::new(call, value))
        .map_err(str::to_owned)
    }
}

#[cfg(test)]
mod timeout_tests {
    use super::*;
    #[tokio::test(start_paused = true)]
    async fn review_callback_closure_preserves_the_result_and_remaining_deadline() {
        let (state, waiting) = watch::channel(0);
        drop(state);
        assert_eq!(
            bounded(
                async {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    "completed"
                },
                waiting
            )
            .await,
            Ok("completed")
        );

        let (state, waiting) = watch::channel(0);
        let start = tokio::time::Instant::now();
        assert!(
            bounded(
                async {
                    tokio::time::sleep(Duration::from_secs(29)).await;
                    drop(state);
                    tokio::time::sleep(Duration::from_secs(2)).await;
                },
                waiting
            )
            .await
            .is_err()
        );
        assert_eq!(start.elapsed(), Duration::from_secs(30));
    }
    #[tokio::test(start_paused = true)]
    async fn review_wait_does_not_consume_the_execution_budget() {
        let (state, waiting) = watch::channel(0);
        let guard = Reviewing::new(&state);
        let result = bounded(
            async {
                tokio::time::sleep(Duration::from_secs(120)).await;
                drop(guard);
                tokio::time::sleep(Duration::from_secs(1)).await;
                "done"
            },
            waiting,
        )
        .await;
        assert_eq!(result, Ok("done"));
        let (_state, waiting) = watch::channel(0);
        assert!(
            bounded(tokio::time::sleep(Duration::from_secs(31)), waiting)
                .await
                .is_err()
        );
    }
}
