//! Plugin integration and turn-scoped files; plugins own permission policy.
use runvil_host::plugin::{Approval, PermissionRequest, RenderContext, ToolContext, ToolFiles};
use runvil_host::vfs::{Access, MemoryBackend, Origin, VfsError, VfsOp, VfsOutcome, VfsRef};
use runvil_types::{
    BoxFuture, ModelDescriptor, ToolCall, ToolCallOrigin, ToolCaller, ToolExecutor, ToolOffer,
    validate_tool_offers,
};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{oneshot, watch};
mod catalog;
mod listing;
mod mentions;
mod output;
mod plugins;
mod preview;
mod project;
pub use assistant_mcp::servers as mcp_servers;
pub use catalog::{
    PluginDetails, PluginDetailsError, PluginPackSummary, PluginToolSummary, inspect_plugin,
};
pub use listing::FolderEntry;
pub use output::Execution;
pub use plugins::{ThreadPlugins, installed_plugins};
pub use preview::Preview;
pub use project::Project;
fn visible(value: &str) -> bool {
    !value.chars().any(|c| c.is_control() || matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}
struct Files {
    access: Access,
    project: bool,
}
impl Files {
    fn new(access: Access) -> Self {
        Self {
            access,
            project: false,
        }
    }
    fn project(access: Access) -> Self {
        Self {
            project: true,
            ..Self::new(access)
        }
    }
}
impl ToolFiles for Files {
    fn request(&self, op: VfsOp) -> BoxFuture<'_, Result<VfsOutcome, VfsError>> {
        Box::pin(async move {
            let mut result = self.access.perform(&op);
            if self.project
                && let (VfsOp::List { path }, Ok(VfsOutcome::Entries(entries))) = (&op, &mut result)
            {
                entries.retain(|entry| listing::visible_child(path, entry));
            }
            result
        })
    }
}
/// Generic, per-invocation consent and progress supplied by the host.
#[derive(Clone)]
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
impl Default for Callbacks {
    fn default() -> Self {
        Self::new(|_| Box::pin(async { Approval::Deny }), |_| {})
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
/// A turn's initial files, in selection order. The contents have no link
/// to the originals on disk.
#[derive(Default)]
pub struct Snapshot {
    files: Vec<(String, String)>,
}

impl Snapshot {
    /// Accept a group of named UTF-8 files as a single operation.
    ///
    /// # Errors
    /// Rejects invalid or ambiguous names, binary data and selections
    /// larger than eight files or 1 MiB combined.
    pub fn new(files: Vec<(String, String)>) -> Result<Self, &'static str> {
        if files.len() > 8 {
            return Err("Choose up to 8 files.");
        }
        let mut names = std::collections::HashSet::new();
        let mut remaining: usize = 1024 * 1024;
        for (name, contents) in &files {
            if name.trim().is_empty()
                || matches!(name.as_str(), "." | "..")
                || name.len() > 1024
                || name.contains(['/', '\\', ':'])
                || !visible(name)
            {
                return Err("Choose a file with a valid name.");
            }
            if !names.insert(name.to_lowercase()) {
                return Err("Choose files with different names.");
            }
            if contents.contains('\0') {
                return Err("Choose readable UTF-8 text files.");
            }
            remaining = remaining
                .checked_sub(contents.len())
                .ok_or("Choose text files totaling 1 MB or less.")?;
        }
        Ok(Self { files })
    }

    /// Iterate over the original names and text, before any plugin edits.
    pub fn files(&self) -> impl Iterator<Item = (&str, &str)> {
        self.files
            .iter()
            .map(|(name, contents)| (name.as_str(), contents.as_str()))
    }
}

/// One turn's rendered tool catalog and fresh temporary files.
pub struct Tools {
    offers: Vec<ToolOffer>,
    handlers: Vec<plugins::Handler>,
    run: Arc<plugins::Run>,
    vfs: VfsRef,
    project: Option<Project>,
    attachments: Vec<String>,
    mcp: Option<assistant_mcp::Client>,
    mcp_run: Option<Arc<assistant_mcp::ThreadPlugins>>,
}
impl ThreadPlugins {
    /// Create a fresh attachment workspace while reusing this chat's packs.
    /// # Errors
    /// Reports unknown selections, unavailable plugins or attachment copy failures.
    /// None selects all installed plugins; an empty slice selects none.
    /// A failed selection leaves the previous packs usable.
    pub async fn turn(
        &self,
        snapshot: &Snapshot,
        project: Option<Project>,
        plugins: Option<&[String]>,
    ) -> Result<Tools, &'static str> {
        let vfs = VfsRef::new(MemoryBackend::new());
        let mut attachments = Vec::new();
        for (name, contents) in snapshot.files() {
            if project.is_some() && name.eq_ignore_ascii_case("project") {
                return Err(
                    "Rename the attachment named project before using a project workspace.",
                );
            }
            let path = format!("/{name}");
            vfs.acquire(Origin::new("attachment"))
                .and_then(|access| access.write(&path, contents.as_bytes()))
                .map_err(|_| "Could not copy the attachment into the workspace.")?;
            attachments.push(path);
        }
        let (run, mcp_enabled) = self.run(plugins).await?;
        let handlers = run.handlers.to_vec();
        let offers = handlers
            .iter()
            .map(|handler| handler.offer.clone())
            .collect();
        Ok(Tools {
            offers,
            handlers,
            run,
            vfs,
            project,
            attachments,
            mcp: None,
            mcp_run: mcp_enabled.then(|| Arc::clone(&self.mcp)),
        })
    }
}
impl Tools {
    /// Render every selected pack's offers for the selected model.
    /// # Errors
    /// Rejects an invalid or ambiguous catalog.
    pub async fn for_model(mut self, model: &ModelDescriptor) -> Result<Self, &'static str> {
        self.handlers.clear();
        for pack in &self.run.packs {
            let resources = (pack.resources)()?;
            let context = RenderContext::new("chat", model)
                .with_resources(&resources)
                .map_err(|_| "Plugin resources unavailable.")?;
            let tools = pack
                .pack
                .render(context, pack.pack.tools())
                .await
                .map_err(|_| "Plugin catalog unavailable.")?;
            self.handlers
                .extend(plugins::handlers(&pack.pack, pack.resources, tools)?);
        }
        self.offers = self
            .handlers
            .iter()
            .map(|handler| handler.offer.clone())
            .collect();
        validate_tool_offers(&self.offers)
            .map_err(|_| "Plugin catalog contains conflicting tools.")?;
        Ok(self)
    }
    /// Add the explicitly selected MCP server if its plugin is enabled.
    /// A disabled plugin skips discovery, even when a server was configured.
    /// # Errors
    /// Reports unavailable servers or conflicting tool names.
    pub async fn with_mcp_server(
        mut self,
        server: String,
        model: &ModelDescriptor,
    ) -> Result<Self, &'static str> {
        let Some(run) = &self.mcp_run else {
            return Ok(self);
        };
        if self.mcp.is_some() {
            return Err("Choose one MCP server for this turn.");
        }
        let client = run.connect(server, model).await?;
        self.offers.extend_from_slice(client.offers());
        validate_tool_offers(&self.offers)
            .map_err(|_| "Plugin catalog contains conflicting tools.")?;
        self.mcp = Some(client);
        Ok(self)
    }
    /// Exact schemas to supply to inference.
    #[must_use]
    pub fn offers(&self) -> &[ToolOffer] {
        &self.offers
    }
    /// Turn-scoped workspace resources, without physical paths or credentials.
    #[must_use]
    pub fn workspace_context(&self) -> String {
        let project = if self.project.is_some() {
            "Project files under /project are read-only. "
        } else {
            "No project is connected. "
        };
        let files = if self.attachments.is_empty() {
            "Temporary files start empty. "
        } else {
            "Temporary files contain copies of this turn's attachments. "
        };
        format!(
            "Workspace for this turn. {project}{files}Temporary files from earlier turns have expired. Plugins may request permission for their operations."
        )
    }
    /// Run without an interactive reviewer. Any permission question is denied.
    /// # Errors
    /// Reports unavailable tools, plugin failures and execution timeouts.
    pub async fn run(&self, call: &ToolCall) -> Result<Execution, String> {
        self.run_with(call, Callbacks::default()).await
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
        if call.executor != ToolExecutor::Client
            || !self.offers.iter().any(|offer| offer.name == call.name)
        {
            return Err("This tool is unavailable. Use a tool offered for this turn.".into());
        }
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
            .handlers
            .iter()
            .find(|handler| handler.offer.name == call.name)
            .cloned()
        {
            let vfs = self.vfs.clone();
            let project = self
                .project
                .as_ref()
                .map(|project| project.grant(project::Scope::Search("/project".into())));
            let calls = Arc::clone(&self.run.calls);
            let arguments = serde_json::Value::Object(call.arguments.clone());
            let (mut result, response) = oneshot::channel();
            let dispatch = async move {
                let permit = calls.lock_owned().await;
                tokio::task::spawn_blocking(move || {
                    let _permit = permit;
                    tokio::runtime::Handle::current().block_on(async move {
                        let invoke = async {
                            let workspace = if let Some(grant) = project {
                                grant.with_temporary(vfs)?
                            } else {
                                vfs
                            };
                            let files = Files::project(
                                workspace
                                    .acquire(Origin::new("chat"))
                                    .map_err(|_| "Workspace unavailable.")?,
                            );
                            let resources = (handler.resources)()?;
                            let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
                            let approve = |request| -> BoxFuture<'_, Approval> { review(request) };
                            let context = ToolContext::new(&handler.id, &origin, &files)
                                .with_resources(&resources)
                                .map_err(|_| "Plugin resources unavailable.")?
                                .with_approval(&approve)
                                .with_output(output.as_ref());
                            handler
                                .pack
                                .call(context, arguments)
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
        bounded(client.call_with(call, &review, output.as_ref()), waiting)
            .await?
            .map(|value| Execution::new(call, value))
            .map_err(str::to_owned)
    }
}

#[cfg(test)]
mod timeout_tests {
    use super::*;
    #[test]
    fn attachment_snapshot_rejects_ambiguous_names_and_combined_oversize() {
        for name in ["", " ", ".", "..", "a/b", "a\\b", "a:b", "hidden\u{202e}"] {
            assert!(Snapshot::new(vec![(name.into(), "text".into())]).is_err());
        }
        assert!(
            Snapshot::new(vec![
                ("Note".into(), "one".into()),
                ("note".into(), "two".into())
            ])
            .is_err()
        );
        assert!(
            Snapshot::new(vec![
                ("a".into(), "x".repeat(600_000)),
                ("b".into(), "x".repeat(600_000))
            ])
            .is_err()
        );
        assert!(Snapshot::new(vec![("readable".into(), "nul\0".into())]).is_err());
    }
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
