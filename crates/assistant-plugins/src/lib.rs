//! Linked Runvil plugins. Each turn owns its own in-memory filesystem.
//! Project file reads, content searches and passage ranking need approval.
//! The desktop browses folders and previews files through separate local grants.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use runvil_host::plugin::{ToolContext, ToolFiles};
use runvil_host::vfs::{
    Access, FileType, MemoryBackend, Origin, VfsError, VfsOp, VfsOutcome, VfsRef,
};
use runvil_types::{
    BoxFuture, ModelDescriptor, ToolCall, ToolCallOrigin, ToolCaller, ToolExecutor, ToolOffer,
    validate_tool_offers,
};
use tokio::sync::oneshot;
use tokio::time::{Instant, timeout_at};

mod listing;
mod mentions;
mod operation;
mod output;
mod passages;
mod plugins;
mod preview;
mod project;
#[cfg(test)]
mod project_passage_tests;
pub use assistant_mcp::servers as mcp_servers;
pub use listing::FolderEntry;
pub use operation::Operation;
pub use output::Execution;
pub use plugins::ThreadPlugins;
pub use project::Project;

// The host bounds every dispatch. Bashkit can also accept a shorter
// command deadline, which must be visible before the user approves it.
const MAX_TOOL_MS: u32 = 30_000;
const QUEUE_TIMEOUT: &str = "Tool timed out before it could start.";
const SHELL_TIMEOUT: &str = "Shell reached its time limit. Changes to temporary files may remain. Check the files before retrying.";

struct Files {
    access: Access,
    project: bool,
    read: AtomicBool,
    filled_prefix: AtomicBool,
    listed: AtomicBool,
    file_stat: OnceLock<String>,
    other_access: AtomicBool,
}

impl Files {
    fn new(access: Access) -> Self {
        Self {
            access,
            project: false,
            read: false.into(),
            filled_prefix: false.into(),
            listed: false.into(),
            file_stat: OnceLock::new(),
            other_access: false.into(),
        }
    }

    fn project(access: Access) -> Self {
        Self {
            project: true,
            ..Self::new(access)
        }
    }

    fn check_search(&self, path: &str) -> Result<(), &'static str> {
        if self.listed.load(Ordering::Relaxed) || self.read.load(Ordering::Relaxed) {
            return Ok(());
        }
        if !self.other_access.load(Ordering::Relaxed) {
            // std/grep c3826b4 validates the pattern before stat. A single
            // successful file stat with no other access is a size skip.
            // Keep the plugin's notice. Never classify errors by file text.
            match self.file_stat.get() {
                Some(file) if file == path => return Ok(()),
                None => {
                    return Err(
                        "Grep did not search any files. Check the pattern and filters. To match plain text, use literal=true.",
                    );
                }
                _ => {}
            }
        }
        Err("Could not search file contents. Check the path, pattern and options.")
    }
}

impl ToolFiles for Files {
    fn request(&self, op: VfsOp) -> BoxFuture<'_, Result<VfsOutcome, VfsError>> {
        Box::pin(async move {
            let mut result = self.access.perform(&op);
            // std/Read returns ordinary model text for some failures.
            // Observe the actual range read instead of guessing from text
            // that could itself be the contents of the requested file.
            if result.is_err() || matches!(op, VfsOp::ReadRange { .. }) {
                self.read.store(result.is_ok(), Ordering::Relaxed);
            }
            if let (VfsOp::ReadRange { offset: 0, len, .. }, Ok(VfsOutcome::Bytes(bytes))) =
                (&op, &result)
                && *len > 0
                && bytes.len() as u64 == *len
            {
                self.filled_prefix.store(true, Ordering::Relaxed);
            }
            if let (VfsOp::List { path }, Ok(VfsOutcome::Entries(entries))) = (&op, &mut result) {
                // VFS grants apply to the parent directory. Filter children
                // before a walker tries to open an excluded path.
                if self.project {
                    entries.retain(|entry| listing::visible_child(path, entry));
                }
                self.listed.store(true, Ordering::Relaxed);
            }
            if let (VfsOp::Stat { path }, Ok(VfsOutcome::Stat(stat))) = (op, &result)
                && stat.file_type == FileType::File
                && self.file_stat.set(path).is_ok()
            {
                return result;
            }
            self.other_access.store(true, Ordering::Relaxed);
            result
        })
    }
}

enum Workspace {
    Temporary,
    TemporaryFile(String),
    Project(project::Grant),
}

impl Workspace {
    fn open(self, temporary: &VfsRef, origin: Origin) -> Result<Files, &'static str> {
        let acquire = |vfs: &VfsRef| {
            vfs.acquire(origin)
                .map_err(|_| "Workspace files unavailable.")
        };
        let copies = match self {
            Self::Temporary => temporary.clone(),
            Self::TemporaryFile(path) => VfsRef::builder()
                .mount("/", temporary.clone())
                .policy(project::Scope::File(path))
                .build(),
            Self::Project(grant) => return acquire(&grant.open()?).map(Files::project),
        };
        acquire(&copies).map(Files::new)
    }
}

struct Request {
    call: ToolCall,
    workspace: Workspace,
    deadline: Instant,
    result: oneshot::Sender<Result<String, &'static str>>,
}

// Bashkit e4c3ed6 returns model-call failures as bare "Shell: " text.
// Finished commands always start with an exit code, even if their output
// looks like a diagnostic or the plugin adds a warning after the fence.
fn check_shell_result(text: &str, limit: u32) -> Result<(), &'static str> {
    let Some(reason) = text.strip_prefix("Shell: ") else {
        return Ok(());
    };
    if reason
        == format!("the command was stopped at its time limit of {limit} ms, before it finished.")
    {
        return Err(SHELL_TIMEOUT);
    }
    if reason.starts_with("the shell did not finish the command: parse error") {
        return Err(
            "Shell could not finish this command. Check the shell syntax for unmatched quotes or incomplete statements before retrying.",
        );
    }
    Err(
        "Shell could not finish this command. Changes to temporary files may remain. Check the files before retrying.",
    )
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
                || !operation::visible(name)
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

    /// Iterate over the original names and text, before any shell edits.
    pub fn files(&self) -> impl Iterator<Item = (&str, &str)> {
        self.files
            .iter()
            .map(|(name, contents)| (name.as_str(), contents.as_str()))
    }
}

/// One turn's local tools and optional, separately connected MCP server.
/// Dropping the handle releases this turn's grants and keeps the chat's packs.
pub struct Tools {
    offers: Vec<ToolOffer>,
    run: Arc<plugins::Run>,
    vfs: VfsRef,
    project: Option<Project>,
    attachments: Vec<String>,
    mcp: Option<assistant_mcp::Client>,
}

impl ThreadPlugins {
    /// Give one turn a fresh workspace, project scope and tool offers.
    /// The conversation's run survives Stop, success and retry.
    ///
    /// # Errors
    /// Fails if a linked plugin is unavailable or a private copy cannot be made.
    pub async fn turn(
        &self,
        snapshot: &Snapshot,
        project: Option<Project>,
    ) -> Result<Tools, &'static str> {
        let vfs = VfsRef::new(MemoryBackend::new());
        let mut attachments = Vec::new();
        for (name, contents) in snapshot.files() {
            let path = format!("/{name}");
            vfs.acquire(Origin::new("attachment"))
                .and_then(|access| access.write(&path, contents.as_bytes()))
                .map_err(|_| "Could not copy the attachment into the workspace.")?;
            attachments.push(path);
        }
        let run = self.run().await?;
        let mut offers: Vec<_> = run.handlers.iter().map(|h| h.offer.clone()).collect();
        describe_tools(&mut offers, project.as_ref(), &attachments);
        Ok(Tools {
            offers,
            run,
            vfs,
            project,
            attachments,
            mcp: None,
        })
    }
}

impl Tools {
    /// Connect one explicitly selected MCP server and discover its tools
    /// for this model. Each invocation still requires a separate approval.
    ///
    /// # Errors
    /// Fails if a server is already connected, discovery fails or a tool
    /// name conflicts with another operation. No tool is invoked here.
    pub async fn with_mcp_server(
        mut self,
        server: String,
        model: &ModelDescriptor,
    ) -> Result<Self, &'static str> {
        if self.mcp.is_some() {
            return Err("Choose one MCP server for this turn.");
        }
        let client = self.run.mcp.connect(server, model).await?;
        check_mcp_offers(client.offers())?;
        self.offers.extend_from_slice(client.offers());
        self.mcp = Some(client);
        Ok(self)
    }

    /// Identify the exact workspace, file or command for the approval card.
    #[must_use]
    pub fn describe(&self, call: &ToolCall) -> Option<Operation> {
        self.review(call).ok()
    }

    /// Prepare one approval or a safe correction for the user and model.
    ///
    /// # Errors
    /// Refuses unavailable tools and calls that cannot be reviewed in full.
    pub fn review(&self, call: &ToolCall) -> Result<Operation, &'static str> {
        const UNAVAILABLE: &str = "This tool is unavailable. Use a tool offered for this turn.";
        if call.executor != ToolExecutor::Client
            || !self.offers.iter().any(|offer| offer.name == call.name)
        {
            return Err(UNAVAILABLE);
        }
        if local_name(&call.name) {
            return Operation::describe(call, self.project.as_ref(), &self.attachments)
                .ok_or_else(|| operation::local_correction(call));
        }
        let review = self.mcp.as_ref().ok_or(UNAVAILABLE)?.describe(call)?;
        Ok(Operation::Mcp {
            server: review.server,
            tool: review.tool,
            arguments: review.arguments,
        })
    }

    /// Give these exact schemas to the inference client.
    #[must_use]
    pub fn offers(&self) -> &[ToolOffer] {
        &self.offers
    }

    /// Describe this turn's initial workspace and approval boundaries for
    /// the model without inspecting files or including private details.
    #[must_use]
    pub fn workspace_context(&self) -> String {
        let mut context = String::from("Workspace for this turn. ");
        if let Some(project) = &self.project {
            context.push_str(if project.can_review() {
                "Project files under /project/ are read-only. Mentioning a filename never grants access. "
            } else {
                "Project file tools are unavailable because the project name cannot be shown safely for approval. Rename the project to use them next turn. "
            });
            if self.attachments.iter().any(|path| path == "/project") {
                context.push_str("Read at /project uses the attachment. ");
            }
        } else {
            context.push_str("No project is connected. ");
        }
        context.push_str("Shell uses fresh temporary files and has no project access. ");
        context.push_str(if self.attachments.is_empty() {
            "It starts empty. "
        } else {
            "It starts with copies of this turn's text attachments. "
        });
        context.push_str(
            "Temporary files from earlier turns have expired. Each tool call needs approval.",
        );
        context
    }

    /// Run a reviewed request. The caller owns the approval decision.
    /// Dropping this future cancels the call. Neither cancellation nor a
    /// timeout rolls back earlier writes or remote actions. Check the
    /// outcome before repeating a call.
    ///
    /// # Errors
    /// Reports unsupported calls, plugin failures and timeouts. Nonzero
    /// shell exit status is part of the plugin's normal text response.
    pub async fn run(&self, call: &ToolCall) -> Result<Execution, &'static str> {
        let operation = self.describe(call).ok_or("Unsupported tool request.")?;
        let shell_limit = match &operation {
            Operation::Shell { timeout_ms, .. } => Some(*timeout_ms),
            _ => None,
        };
        let grant = |scope| {
            self.project
                .as_ref()
                .map(|project| project.grant(scope))
                .ok_or("Project unavailable.")
        };
        let mut dispatch = std::borrow::Cow::Borrowed(call);
        let workspace = match operation {
            Operation::Mcp { .. } => {
                // Remote tools never enter the local worker or receive a VFS grant.
                let client = self.mcp.as_ref().ok_or("MCP server unavailable.")?;
                return Ok(Execution::mcp(call, client.call(call).await?));
            }
            Operation::Read {
                path,
                project: Some(_),
                ..
            }
            | Operation::SearchProjectFile { path, .. } => {
                Workspace::Project(grant(project::Scope::File(path))?)
            }
            Operation::ListDir { path, .. } | Operation::Glob { path, .. } => {
                // Give the plugin and the grant exactly the root shown at review.
                // Preserve the original model request for conversation history.
                if call.arguments["target_directory"] != path {
                    dispatch
                        .to_mut()
                        .arguments
                        .insert("target_directory".into(), path.clone().into());
                }
                Workspace::Project(grant(project::Scope::Listing(path))?)
            }
            Operation::Grep {
                path,
                project: Some(_),
                ..
            } => {
                let scope = if operation::grep_filtered(call) {
                    project::Scope::FilteredSearch(path)
                } else {
                    project::Scope::Search(path)
                };
                Workspace::Project(grant(scope)?)
            }
            Operation::Grep {
                path,
                project: None,
                ..
            }
            | Operation::Read {
                path,
                project: None,
                ..
            }
            | Operation::SearchAttachment { path, .. } => Workspace::TemporaryFile(path),
            Operation::Shell { .. } => Workspace::Temporary,
        };
        let deadline = Instant::now() + Duration::from_millis(u64::from(MAX_TOOL_MS));
        let text = self.local(&dispatch, workspace, deadline).await?;
        if let Some(limit) = shell_limit {
            check_shell_result(&text, limit)?;
        }
        Ok(Execution::local(call, text))
    }

    async fn local(
        &self,
        call: &ToolCall,
        workspace: Workspace,
        deadline: Instant,
    ) -> Result<String, &'static str> {
        // Stop and timeouts cannot interrupt synchronous filesystem I/O.
        // Keep the lock on the worker, but bound both waits on the caller.
        let mut local = timeout_at(deadline, Arc::clone(&self.run.calls).lock_owned())
            .await
            .map_err(|_| QUEUE_TIMEOUT)?;
        let (result, response) = oneshot::channel();
        let request = Request {
            call: call.clone(),
            workspace,
            deadline,
            result,
        };
        let vfs = self.vfs.clone();
        tokio::task::spawn_blocking(move || {
            tokio::runtime::Handle::current().block_on(execute(request, &mut local, &vfs));
        });
        let timeout = if call.name == "Shell" {
            SHELL_TIMEOUT
        } else {
            "Tool timed out."
        };
        timeout_at(deadline, response)
            .await
            .map_err(|_| timeout)?
            .map_err(|_| "Workspace closed.")?
    }
}

// Require an explicit scope for the approval card even when the
// standard plugin accepts a default filesystem root.
fn require_scope(offer: &mut ToolOffer, key: &str, description: &str) {
    let schema = &mut offer.input_schema;
    schema["additionalProperties"] = false.into();
    schema["properties"][key]["description"] = description.into();
    if let Some(keys) = schema["required"].as_array_mut() {
        if !keys.iter().any(|item| item == key) {
            keys.push(key.into());
        }
    } else {
        schema["required"] = serde_json::json!([key]);
    }
}

fn describe_tools(
    offers: &mut Vec<ToolOffer>,
    connected: Option<&Project>,
    attachments: &[String],
) {
    // An older project name can block approvals. The project is still
    // connected, so an attachment named "project" remains ambiguous.
    let searchable = attachments
        .iter()
        .filter(|path| operation::unambiguous(path, connected.is_some()))
        .count();
    let collision = searchable < attachments.len();
    let project = connected.is_some_and(Project::can_review);
    if project {
        offers.push(passages::project_offer());
    } else {
        offers.retain(|offer| {
            matches!(offer.name.as_str(), "Shell" | "Read")
                || (offer.name == "Grep" && searchable > 0)
        });
    }
    if searchable > 0 {
        offers.push(passages::offer());
    }
    for offer in offers {
        let scope = match offer.name.as_str() {
            "Grep" if !project => Some((
                "path",
                "Exact temporary path of one attached file. Omit glob and type.",
            )),
            "Grep" => Some((
                "path",
                "Absolute path of a file or directory. Nonempty glob or type filters require a project directory.",
            )),
            "Glob" | "ListDir" => Some((
                "target_directory",
                "Use /project or a virtual folder such as /project/My Folder. Keep literal spaces and use / separators. One trailing / is optional.",
            )),
            _ => None,
        };
        if let Some((key, description)) = scope {
            require_scope(offer, key, description);
        }
        match offer.name.as_str() {
            "Read" => {
                // The standard plugin assumes links can be followed and encourages
                // speculative batches. Assistant reviews each file and range.
                offer.description = "Read one text file or PDF. Each read requires approval. \
                    Use offset and limit for a specific line range, especially in large text files. \
                    PDFs must fit in full and are converted to Markdown. \
                    Line number prefixes and omitted-line markers are metadata."
                    .into();
                if project {
                    offer.description.push_str(
                        " Use the file's own path under /project/ for project files. Aliases and .git metadata are unavailable. Other paths refer to temporary files.",
                    );
                } else {
                    offer.description.push_str(" Only temporary files are available.");
                }
                let schema = &mut offer.input_schema;
                schema["additionalProperties"] = false.into();
                schema["properties"]["path"]["description"] =
                    "Exact absolute file path with / separators and no empty, . or .. segments.".into();
                schema["properties"]["offset"]["description"] =
                    "Starting line. 1 and 0 mean the first line. Negative values count back from the end, with -1 for the last line.".into();
                schema["properties"]["limit"]["description"] = "Maximum number of lines to read.".into();
                schema["properties"]["limit"]["minimum"] = 1.into();
            }
            "Grep" => {
                for key in ["-A", "-B", "-C", "offset", "head_limit"] {
                    offer.input_schema["properties"][key]["minimum"] = 0.into();
                }
                offer.input_schema["properties"]["pattern"]["description"] =
                    "Nonblank regex or literal text, up to 1024 UTF-8 bytes. LF or CRLF line breaks require multiline=true. Other control characters are blocked.".into();
                offer.description.push_str(" Specify an exact path. Searches require approval.");
                if project {
                    offer.description.push_str(" Use glob and type only on project directories. A file must match every supplied filter.");
                    offer.description.push_str(if collision {
                        " For project files use a narrower path such as /project/src."
                    } else {
                        " Use /project or a narrower path for project files."
                    });
                }
                if searchable > 0 {
                    offer.description.push_str(" For an attachment, use its exact temporary path and omit glob and type. Only one attached file per search.");
                }
            }
            _ if !project => {},
            "Shell" => offer.description.push_str(
                " Shell can only use temporary files. Use Read for project files.",
            ),
            "ListDir" => {
                offer.input_schema["properties"]["ignore_globs"]["description"] =
                    operation::LISTING_FILTERS.into();
                offer.description.push_str(" Only project directories are available. Requires approval.");
            }
            "Glob" => offer.description.push_str(
                " Always set target_directory to /project or a subdirectory such as /project/src. Searches file names only and requires approval.",
            ),
            _ => {}
        }
        if collision && matches!(offer.name.as_str(), "Grep" | passages::NAME) {
            offer.description.push_str(" Do not search /project. That path is ambiguous. Use Read at /project for the attachment named project.");
        }
    }
}

const LOCAL_TOOLS: [&str; 5] = ["Shell", "Read", "ListDir", "Glob", "Grep"];

fn local_name(name: &str) -> bool {
    LOCAL_TOOLS
        .into_iter()
        .chain([passages::NAME, passages::PROJECT_NAME])
        .any(|local| local.eq_ignore_ascii_case(name))
}

fn check_mcp_offers(offers: &[ToolOffer]) -> Result<(), &'static str> {
    // Reserve local names even when the current chat has no project or attachments.
    if offers.iter().any(|offer| local_name(&offer.name)) {
        return Err("An MCP tool conflicts with a built-in tool.");
    }
    validate_tool_offers(offers).map_err(|_| "The MCP server offered invalid or duplicate tools.")
}

async fn execute(request: Request, local: &mut plugins::LocalRun, vfs: &VfsRef) {
    let Request {
        call,
        mut result,
        workspace,
        deadline,
    } = request;
    if result.is_closed() || Instant::now() >= deadline {
        let _ = result.send(Err(QUEUE_TIMEOUT));
        return;
    }
    let files = match workspace.open(vfs, Origin::new(call.name.clone())) {
        Ok(files) => files,
        Err(message) => {
            let _ = result.send(Err(message));
            return;
        }
    };
    // Opening a project grant may itself have blocked past the deadline.
    if Instant::now() >= deadline {
        let _ = result.send(Err(QUEUE_TIMEOUT));
        return;
    }
    let answer = tokio::select! {
        biased;
        () = result.closed() => return,
        output = dispatch(local, call, &files) => output,
    };
    let _ = result.send(answer);
}

async fn dispatch(
    local: &mut plugins::LocalRun,
    call: ToolCall,
    files: &Files,
) -> Result<String, &'static str> {
    if matches!(call.name.as_str(), passages::NAME | passages::PROJECT_NAME) {
        return passages::search(&call, files, local.index().await?).await;
    }
    let handler = local
        .handlers
        .iter()
        .find(|h| h.offer.name == call.name)
        .ok_or("Tool unavailable.")?;
    let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
    let context = ToolContext::new(&handler.id, &origin, files);
    // std/Read c3826b4 reads PDFs in full before applying a line range
    // to the converted Markdown. A bare ".pdf" has no extension.
    let pdf = call.name == "Read"
        && call
            .arguments
            .get("path")
            .and_then(serde_json::Value::as_str)
            .and_then(|path| path.rsplit(['/', '\\']).next()?.rsplit_once('.'))
            .is_some_and(|(stem, ext)| !stem.is_empty() && ext.eq_ignore_ascii_case("pdf"));
    // The whole-file prefix is one byte past the plugin's ceiling. Text
    // ranges scan in blocks and may legitimately fill the first one.
    let whole_read = call.name == "Read"
        && ["offset", "limit"].iter().all(|key| {
            call.arguments
                .get(*key)
                .is_none_or(serde_json::Value::is_null)
        });
    let grep_path = if call.name == "Grep" {
        let path = call
            .arguments
            .get("path")
            .and_then(serde_json::Value::as_str)
            .ok_or("Unsupported tool request.")?;
        Some(path.to_owned())
    } else {
        None
    };
    let output = handler.pack.call(context, call.arguments.into()).await;
    match output {
        Ok(_) if call.name == "Read" && !files.read.load(Ordering::Relaxed) => {
            Err("Could not read this file. Check the path and file type.")
        }
        Ok(_) if pdf && files.filled_prefix.load(Ordering::Relaxed) => {
            Err("This PDF is too large to read. Choose a smaller PDF or share a text excerpt.")
        }
        Ok(_) if whole_read && files.filled_prefix.load(Ordering::Relaxed) => Err(
            "This file is too large to read in full. For text files, use offset and limit to select fewer lines.",
        ),
        Ok(_) if call.name == "Glob" && !files.listed.load(Ordering::Relaxed) => {
            Err("Could not search file names. Check the pattern and directory.")
        }
        Ok(_) if call.name == "ListDir" && !files.listed.load(Ordering::Relaxed) => {
            Err("Could not list this directory. Check the project and path.")
        }
        Ok(output) => {
            if let Some(path) = grep_path {
                files.check_search(&path)?;
            }
            Ok(output.into_text())
        }
        Err(_) => Err("The plugin rejected the call."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn call(command: &str) -> ToolCall {
        ToolCall::from_parts("id", "Shell", json!({ "command": command })).unwrap()
    }

    #[test]
    fn deadlines_bound_both_waits_and_neither_timeout_nor_stop_allows_a_late_write() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .max_blocking_threads(1)
            .build()
            .unwrap();
        runtime.block_on(async {
            let chat = ThreadPlugins::default();
            let files = Snapshot::new(vec![("note".into(), "original".into())]).unwrap();
            let tools = chat.turn(&files, None).await.unwrap();
            let stopped = ThreadPlugins::default().turn(&files, None).await.unwrap();

            // Hold the only worker until both waits have ended. An expired
            // request must leave its lock with the worker until it unwinds.
            let (started, waiting) = oneshot::channel();
            let (release, paused) = std::sync::mpsc::channel();
            let worker = tokio::task::spawn_blocking(move || {
                started.send(()).unwrap();
                let _ = paused.recv();
            });
            waiting.await.unwrap();
            let write = call("printf changed > /note");
            // Stop drops a pending call while its deadline is still in the future.
            tokio::select! {
                biased;
                _ = stopped.run(&write) => panic!("the worker is paused"),
                () = std::future::ready(()) => {}
            }
            assert!(stopped.run.calls.try_lock().is_err());

            let next = tokio::time::timeout(Duration::from_secs(5), async {
                assert_eq!(
                    tools
                        .local(&write, Workspace::Temporary, Instant::now())
                        .await,
                    Err(SHELL_TIMEOUT)
                );
                // The next turn can offer Shell while the previous worker
                // still holds the chat's dispatch lock.
                let next = chat.turn(&files, None).await.unwrap();
                assert!(next.offers().iter().any(|offer| offer.name == "Shell"));
                assert_eq!(
                    next.local(&write, Workspace::Temporary, Instant::now())
                        .await,
                    Err(QUEUE_TIMEOUT)
                );
                next
            })
            .await
            .expect("the caller must stop waiting before the worker is released");
            release.send(()).unwrap();
            worker.await.unwrap();
            for turn in [tools, next, stopped] {
                let result = turn.run(&call("cat /note")).await.unwrap();
                assert_eq!(result.output, "original\n");
            }
        });
    }

    #[tokio::test]
    async fn expired_worker_does_not_dispatch_even_before_the_caller_observes_timeout() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        let (result, response) = oneshot::channel();
        let request = Request {
            call: call("printf late > /note"),
            workspace: Workspace::Temporary,
            deadline: Instant::now(),
            result,
        };
        execute(request, &mut *tools.run.calls.lock().await, &tools.vfs).await;
        assert_eq!(response.await.unwrap(), Err(QUEUE_TIMEOUT));
    }

    #[tokio::test]
    async fn empty_workspace_explains_the_temporary_file_lifetime() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        let context = tools.workspace_context();
        assert!(context.starts_with("Workspace for this turn. No project is connected."));
        assert!(context.contains("It starts empty."));
        assert!(context.contains("Temporary files from earlier turns have expired."));
        assert!(context.ends_with("Each tool call needs approval."));
    }

    #[tokio::test]
    async fn workspace_context_explains_access_without_sharing_private_details() {
        let project = Project::new("private label".into(), "private root".into());
        let files = Snapshot::new(vec![("private.txt".into(), "private text".into())]).unwrap();
        let tools = ThreadPlugins::default()
            .turn(&files, Some(project))
            .await
            .unwrap();
        let context = tools.workspace_context();
        assert!(context.contains("Project files under /project/ are read-only."));
        assert!(context.contains("Mentioning a filename never grants access."));
        assert!(context.contains("Shell uses fresh temporary files and has no project access."));
        assert!(context.contains("copies of this turn's text attachments"));
        assert!(!context.contains("private"));
        assert!(!context.contains("Read at /project"));
    }

    #[test]
    fn mcp_cannot_shadow_even_hidden_local_tools_or_repeat_a_wire_name() {
        let offer = |name: &str| ToolOffer {
            name: name.into(),
            description: String::new(),
            input_schema: json!({"type": "object"}),
        };
        for name in [
            "Shell",
            "read",
            "ListDir",
            "Glob",
            "Grep",
            "SearchAttachment",
            "SearchProjectFile",
        ] {
            assert!(check_mcp_offers(&[offer(name)]).is_err());
        }
        let lookup = offer("remote_lookup");
        assert!(check_mcp_offers(std::slice::from_ref(&lookup)).is_ok());
        assert!(check_mcp_offers(&[lookup.clone(), lookup]).is_err());
    }

    #[tokio::test]
    async fn no_mcp_selection_leaves_remote_calls_ineligible_for_dispatch() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        let call = ToolCall::from_parts("lookup", "remote_lookup", json!({})).unwrap();
        assert!(tools.describe(&call).is_none());
        assert!(tools.run(&call).await.is_err());
    }

    #[test]
    fn read_approval_only_accepts_a_supported_line_range() {
        let review = |args| {
            let call = ToolCall::from_parts("id", "Read", args).unwrap();
            Operation::describe(&call, None, &[])
        };
        for invalid in [json!(0), json!(-1), json!(1.5), json!("1"), json!(u64::MAX)] {
            assert!(review(json!({"path":"/note", "limit": invalid})).is_none());
        }
        assert!(review(json!({"path":"/note", "lines": 1})).is_none());
        assert!(review(json!({"path":"/note", "offset":null, "limit":null})).is_some());
        for offset in [-1, 0, 1] {
            assert!(matches!(
                review(json!({"path":"/note", "offset":offset, "limit":1})),
                Some(Operation::Read { offset: Some(value), limit: Some(1), .. }) if value == offset
            ));
        }
    }

    #[test]
    fn review_shows_the_effective_shell_limit_and_blocks_invalid_requests() {
        let review = |arguments| {
            let call = ToolCall::from_parts("id", "Shell", arguments).unwrap();
            match Operation::describe(&call, None, &[]) {
                Some(Operation::Shell { timeout_ms, .. }) => Some(timeout_ms),
                _ => None,
            }
        };
        assert_eq!(review(json!({"command":"pwd"})), Some(30_000));
        let explicit = |ms| review(json!({"command":"pwd","block_until_ms":ms}));
        assert_eq!(explicit(json!(null)), Some(30_000));
        assert_eq!(explicit(json!(1)), Some(1));
        assert_eq!(explicit(json!(1750)), Some(1750));
        assert_eq!(explicit(json!(u64::MAX)), Some(30_000));
        for invalid in [json!(0), json!(-2), json!(3.5), json!("100"), json!(true)] {
            assert_eq!(explicit(invalid), None);
        }
        assert_eq!(review(json!({"command":"pwd","timeout":100})), None);
        assert_eq!(review(json!({"command":"pwd","description":false})), None);
    }

    #[test]
    fn review_accepts_multiline_scripts_but_rejects_direction_and_control_codes() {
        let describe = |request: &ToolCall| Operation::describe(request, None, &[]);
        let directory = |path: &str| {
            ToolCall::from_parts(
                "id",
                "Shell",
                json!({"command":"pwd", "working_directory":path}),
            )
            .unwrap()
        };
        let script = "echo\tשלום\r\necho مرحبا\npwd";
        assert!(
            matches!(describe(&call(script)), Some(Operation::Shell { command, .. }) if command == script)
        );
        assert!(describe(&directory("/新しい")).is_some());
        let project = Project::new("demo\u{202e}".into(), "demo".into());
        let read = ToolCall::from_parts("id", "Read", json!({"path":"/project/note.txt"})).unwrap();
        assert!(Operation::describe(&read, Some(&project), &[]).is_none());
        for control in [
            '\u{061c}', '\u{200e}', '\u{200f}', '\u{2028}', '\u{202e}', '\u{2067}', '\r', '\0',
            '\x1b',
        ] {
            let name = format!("report{control}.txt");
            let path = format!("/{name}");
            let read = ToolCall::from_parts("id", "Read", json!({"path":path})).unwrap();
            assert!(describe(&call(&format!("cat {path}"))).is_none());
            assert!(describe(&directory(&path)).is_none());
            assert!(describe(&read).is_none());
            assert!(!project::document(&format!("/project{path}")));
            assert!(Snapshot::new(vec![(name, String::new())]).is_err());
        }
        for path in ["\n", "/x\ny", "/\t", &"x".repeat(4097)] {
            assert!(describe(&directory(path)).is_none());
        }
    }

    #[test]
    fn only_the_complete_shell_deadline_reply_for_this_limit_is_a_timeout() {
        let text = "Shell: the command was stopped at its time limit of 50 ms, before it finished.";
        assert_eq!(check_shell_result(text, 50), Err(SHELL_TIMEOUT));
        assert_ne!(check_shell_result(text, 500), Err(SHELL_TIMEOUT));
        assert_ne!(
            check_shell_result(&format!("{text}\nmore"), 50),
            Err(SHELL_TIMEOUT)
        );
        let output = format!("Exit code: 0\n\nCommand output:\n\n```\n{text}\n```");
        assert_eq!(check_shell_result(&output, 50), Ok(()));
        assert_eq!(
            check_shell_result(&format!("{output}\n\nOutput truncated"), 50),
            Ok(())
        );
    }

    #[test]
    fn shell_backend_failures_warn_about_changes_without_echoing_diagnostics() {
        let text = "Shell: the shell did not finish the command: io error: private details";
        let error = check_shell_result(text, MAX_TOOL_MS).unwrap_err();
        assert!(error.contains("Changes to temporary files may remain"));
        assert!(!error.contains("private details"));
    }

    #[tokio::test]
    async fn shell_parse_failure_is_distinct_from_printing_the_diagnostic_and_exiting() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        let Err(error) = tools.run(&call("if true; then")).await else {
            panic!("expected a syntax failure");
        };
        assert!(error.starts_with("Shell could not finish this command. Check the shell syntax"));
        let diagnostic = "Shell: the shell did not finish the command: parse error at line 2, column 1: syntax error: unexpected end of file";
        let command = format!("echo '{diagnostic}'; exit 7");
        let result = tools.run(&call(&command)).await.unwrap();
        assert_eq!(result.exit_code, Some(7));
        assert_eq!(result.output, format!("{diagnostic}\n"));
        assert!(!result.reply(1024).is_error);
    }

    #[tokio::test]
    async fn read_offer_describes_reviewed_ranges_in_the_current_workspace() {
        let plugins = ThreadPlugins::default();
        for project in [
            None,
            Some(Project::new("Sample".into(), "unmounted".into())),
        ] {
            let connected = project.is_some();
            let tools = plugins.turn(&Snapshot::default(), project).await.unwrap();
            let read = tools
                .offers()
                .iter()
                .find(|tool| tool.name == "Read")
                .unwrap();
            assert!(read.description.contains("Each read requires approval"));
            assert!(read.description.contains("large text files"));
            assert!(!read.description.contains("speculatively"));
            assert!(!read.description.contains("link is read through"));
            assert_eq!(read.description.contains("/project/"), connected);
            assert_eq!(read.description.contains(".git"), connected);
            for key in ["offset", "limit"] {
                let field = &read.input_schema["properties"][key];
                assert_eq!(field["type"], "integer");
                assert!(!field["description"].as_str().unwrap().contains("too large"));
            }
        }
    }

    #[tokio::test]
    async fn search_offers_require_explicit_scope_and_only_declared_options() {
        let project = Project::new("Sample".into(), "unmounted".into());
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), Some(project))
            .await
            .unwrap();
        let schema = |name: &str| {
            &tools
                .offers()
                .iter()
                .find(|offer| offer.name == name)
                .unwrap()
                .input_schema
        };
        for (name, key) in [
            ("ListDir", "target_directory"),
            ("Glob", "target_directory"),
            ("Grep", "path"),
        ] {
            let input = schema(name);
            assert_eq!(input["additionalProperties"], false);
            assert!(input["required"].as_array().unwrap().contains(&json!(key)));
            let description = input["properties"][key]["description"].as_str().unwrap();
            assert!(!description.contains("filesystem root"));
        }
        let grep = &schema("Grep")["properties"];
        assert!(
            grep["path"]["description"]
                .as_str()
                .unwrap()
                .contains("require a project directory")
        );
        for key in ["-A", "-B", "-C", "offset", "head_limit"] {
            assert_eq!(grep[key]["type"], "number");
            assert_eq!(grep[key]["minimum"], 0);
        }
        for key in ["-i", "literal", "multiline"] {
            assert_eq!(grep[key]["type"], "boolean");
        }
        assert_eq!(
            grep["output_mode"]["enum"],
            json!(["content", "files_with_matches", "count"])
        );
        assert!(grep.get("-n").is_none());
    }

    #[tokio::test]
    async fn legacy_project_label_withholds_only_disk_tools_until_renamed() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note"), "disk data").unwrap();
        let root = dir.path().canonicalize().unwrap();
        let project = |label: &str| Some(Project::new(label.into(), root.clone()));
        let plugins = ThreadPlugins::default();
        let named = ("project".to_owned(), "temporary data".to_owned());
        let single = Snapshot::new(vec![named.clone()]).unwrap();
        let only = plugins.turn(&single, project(" ")).await.unwrap();
        assert_eq!(only.offers().len(), 2);
        for name in ["Read", "Shell"] {
            assert!(only.offers().iter().any(|offer| offer.name == name));
        }

        let files = Snapshot::new(vec![named, ("other".into(), "other data".into())]).unwrap();
        let tools = plugins
            .turn(&files, project("private\u{202e}label"))
            .await
            .unwrap();
        let context = tools.workspace_context();
        assert!(context.contains("Rename the project"));
        assert!(context.contains("Read at /project uses the attachment."));
        assert!(!context.contains("private") && !context.contains("No project is connected."));
        assert_eq!(tools.offers().len(), 4);
        for name in ["Read", "Shell", "Grep", passages::NAME] {
            let offer = tools
                .offers()
                .iter()
                .find(|offer| offer.name == name)
                .unwrap();
            assert!(!offer.description.contains("for project files"));
            assert!(!offer.description.contains("/project/src"));
        }
        let grep = |path: &str| {
            ToolCall::from_parts("g", "Grep", json!({"path":path,"pattern":"data"})).unwrap()
        };
        let read = |path: &str| ToolCall::from_parts("r", "Read", json!({"path":path})).unwrap();
        assert!(tools.describe(&grep("/project")).is_none());
        assert!(tools.describe(&grep("/other")).is_some());
        assert!(tools.describe(&read("/project/note")).is_none());
        let copy = tools.run(&read("/project")).await.unwrap();
        assert!(copy.output.contains("temporary data"));

        let next = plugins.turn(&files, project("Renamed")).await.unwrap();
        assert!(
            next.workspace_context()
                .contains("Project files under /project/ are read-only.")
        );
        for name in ["Glob", "ListDir", passages::PROJECT_NAME] {
            assert!(next.offers().iter().any(|offer| offer.name == name));
        }
        assert!(next.describe(&grep("/project")).is_none());
        assert!(matches!(
            next.describe(&read("/project/note")),
            Some(Operation::Read { project: Some(label), .. }) if label == "Renamed"
        ));
        let disk = next.run(&read("/project/note")).await.unwrap();
        assert!(disk.output.contains("disk data"));
    }

    #[tokio::test]
    async fn offer_only_searches_that_have_an_unambiguous_attachment() {
        let dir = tempfile::tempdir().unwrap();
        let project = || Project::new("Chosen".into(), dir.path().canonicalize().unwrap());
        std::fs::write(dir.path().join("note"), "disk-only data").unwrap();
        let named = ("project".to_owned(), "in-memory text".to_owned());
        let single = Snapshot::new(vec![named.clone()]).unwrap();
        let rank = |path: &str| {
            ToolCall::from_parts("s", "SearchAttachment", json!({"path":path,"query":"text"}))
                .unwrap()
        };
        let grep =
            ToolCall::from_parts("g", "Grep", json!({"path":"/project","pattern":"data"})).unwrap();
        let read = ToolCall::from_parts("r", "Read", json!({"path":"/project"})).unwrap();
        let alone = ThreadPlugins::default()
            .turn(&single, Some(project()))
            .await
            .unwrap();
        let collision = "Read at /project uses the attachment.";
        assert!(alone.workspace_context().contains(collision));
        assert!(
            !alone
                .offers()
                .iter()
                .any(|offer| offer.name == passages::NAME)
        );
        assert!(alone.describe(&rank("/project")).is_none());
        assert!(alone.run(&grep).await.is_err());
        let text = alone.run(&read).await.unwrap().output;
        assert!(text.contains("in-memory text") && !text.contains("disk-only"));

        let both = Snapshot::new(vec![named, ("other.txt".into(), "more text".into())]).unwrap();
        let mixed = ThreadPlugins::default()
            .turn(&both, Some(project()))
            .await
            .unwrap();
        for name in ["Grep", passages::NAME] {
            let offer = mixed
                .offers()
                .iter()
                .find(|offer| offer.name == name)
                .unwrap();
            assert!(offer.description.contains("Do not search /project."));
        }
        assert!(mixed.describe(&rank("/other.txt")).is_some());
        assert!(mixed.describe(&rank("/project")).is_none());
        assert!(mixed.describe(&grep).is_none());

        let outside = ThreadPlugins::default().turn(&single, None).await.unwrap();
        assert!(!outside.workspace_context().contains(collision));
        assert!(
            outside
                .offers()
                .iter()
                .any(|offer| offer.name == passages::NAME)
        );
        assert!(outside.describe(&rank("/project")).is_some());
        assert!(matches!(
            outside.describe(&grep),
            Some(Operation::Grep { project: None, .. })
        ));
    }

    #[tokio::test]
    async fn search_one_attachment_without_exposing_the_project_or_other_copies() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("notes.txt"), b"match on disk").unwrap();
        let project = Project::new("Chosen".into(), dir.path().canonicalize().unwrap());
        let snapshot = Snapshot::new(vec![
            ("notes.txt".into(), "header\nmatch in memory\nother".into()),
            ("other.txt".into(), "match elsewhere".into()),
            ("project".into(), "ambiguous".into()),
        ])
        .unwrap();
        let tools = ThreadPlugins::default()
            .turn(&snapshot, Some(project))
            .await
            .unwrap();
        let search = |path: &str| {
            ToolCall::from_parts("s", "Grep", json!({"path":path, "pattern":"match"})).unwrap()
        };
        for path in [
            "/",
            "/project",
            "/notes.txt/..",
            "/unknown",
            "notes.txt",
            "//notes.txt",
        ] {
            assert!(tools.describe(&search(path)).is_none(), "{path}");
        }
        let file = search("/notes.txt");
        assert!(matches!(
            tools.describe(&file),
            Some(Operation::Grep { project: None, .. })
        ));
        let result = tools.run(&file).await.unwrap().output;
        assert!(result.contains("2:match in memory"), "{result}");
        assert!(!result.contains("disk") && !result.contains("elsewhere"));
        let disk = search("/project/notes.txt");
        assert!(matches!(
            tools.describe(&disk),
            Some(Operation::Grep {
                project: Some(_),
                ..
            })
        ));
        let result = tools.run(&disk).await.unwrap().output;
        assert!(result.contains("match on disk") && !result.contains("memory"));
        tools
            .run(&call("printf 'updated match' > /notes.txt"))
            .await
            .unwrap();
        assert!(
            tools
                .run(&file)
                .await
                .unwrap()
                .output
                .contains("updated match")
        );
    }

    #[test]
    fn temporary_file_grant_permits_no_listing_or_other_file() {
        let memory = VfsRef::default();
        let access = memory.acquire(Origin::new("fixture")).unwrap();
        access.write("/one", b"allowed").unwrap();
        access.write("/two", b"private").unwrap();
        drop(access);
        let access = Workspace::TemporaryFile("/one".into())
            .open(&memory, Origin::new("test"))
            .unwrap()
            .access;
        assert_eq!(access.read("/one").unwrap(), b"allowed");
        assert!(access.stat("/two").is_err());
        assert!(access.read("/two").is_err());
        assert!(access.list("/").is_err());
        assert!(access.write("/one", b"change").is_err());
    }

    #[tokio::test]
    async fn grep_does_not_treat_a_failed_read_after_stat_as_a_skip() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.txt"), "secret").unwrap();
        let project = Project::new("Sample".into(), dir.path().canonicalize().unwrap());
        // A listing grant permits stat but rejects the subsequent range read.
        let vfs = project
            .grant(project::Scope::Listing("/project".into()))
            .open()
            .unwrap();
        let files = Files::project(vfs.acquire(Origin::new("Grep")).unwrap());
        let path = "/project/note.txt";
        let grep = ToolCall::from_parts("denied", "Grep", json!({"path":path,"pattern":"secret"}))
            .unwrap();
        let run = ThreadPlugins::default().run().await.unwrap();
        assert_eq!(
            dispatch(&mut *run.calls.lock().await, grep, &files).await,
            Err("Could not search file contents. Check the path, pattern and options.")
        );
        assert_eq!(files.file_stat.get().map(String::as_str), Some(path));
        assert!(files.other_access.load(Ordering::Relaxed));
    }

    #[tokio::test]
    async fn grep_uses_the_approved_path_and_options_and_never_mounts_it_in_shell() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("src/.git")).unwrap();
        for name in ["src/.git/private.rs", "src/note.txt", "other.rs"] {
            std::fs::write(root.join(name), b"match private").unwrap();
        }
        std::fs::write(root.join("src/hit.rs"), b"context\nMATCH one\nunrelated").unwrap();
        let grep = |path: &str, pattern: &str| {
            ToolCall::from_parts(
                "s",
                "Grep",
                json!({"path":path, "pattern":pattern, "-i": true, "glob":"*.rs"}),
            )
            .unwrap()
        };
        let request = grep("/project/src", "^match");
        assert!(Operation::describe(&request, None, &[]).is_none());
        let project = Project::new("Sample".into(), root);
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), Some(project))
            .await
            .unwrap();
        for path in ["/", "/project/../file", "/project/src/.git", "/tmp"] {
            assert!(tools.describe(&grep(path, "match")).is_none());
        }
        let text = tools.run(&request).await.unwrap().output;
        assert!(
            text.contains("/project/src/hit.rs") && text.contains("2:MATCH one"),
            "{text}"
        );
        for absent in ["unrelated", "context", "private", "note.txt", "other.rs"] {
            assert!(!text.contains(absent), "{text}");
        }
        let mut file = grep("/project/src/hit.rs", "one");
        assert!(tools.run(&file).await.is_err());
        file.arguments.remove("glob");
        assert!(tools.run(&file).await.unwrap().output.contains("MATCH one"));
        assert!(tools.run(&grep("/project/src", "[")).await.is_err());
        let shell = tools.run(&call("cat /project/src/hit.rs")).await.unwrap();
        assert!(!shell.output.contains("MATCH one"));
    }

    #[tokio::test]
    async fn glob_needs_a_project_and_returns_only_matching_paths_under_the_approved_root() {
        let request = |root: &str, pattern: &str| {
            ToolCall::from_parts(
                "g",
                "Glob",
                json!({"target_directory":root, "glob_pattern":pattern}),
            )
            .unwrap()
        };
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("src/nested")).unwrap();
        std::fs::create_dir(root.join("src/.git")).unwrap();
        for path in ["src/nested/a.rs", "src/.git/b.rs", "out.rs", "src/note.md"] {
            std::fs::write(root.join(path), b"private text").unwrap();
        }
        let call = request("/project/src", "*.rs");
        assert!(Operation::describe(&call, None, &[]).is_none());
        let project = Project::new("Chosen".into(), root);
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), Some(project))
            .await
            .unwrap();
        for (path, pattern) in [
            ("/", "*"),
            ("/project/src/../", "*"),
            ("/project/src/.git", "*"),
            ("/project", "\n*"),
            ("/project", " "),
        ] {
            assert!(tools.describe(&request(path, pattern)).is_none());
        }
        assert_eq!(
            tools.run(&call).await.unwrap().output,
            "/project/src/nested/a.rs"
        );
        assert!(tools.run(&request("/project/src", "a***")).await.is_err());
        for path in ["/project/missing", "/project/src/note.md"] {
            let error = tools.run(&request(path, "*")).await.err();
            assert_eq!(
                error,
                Some("The requested project path is unavailable. Check the path and try again.")
            );
        }
        assert_eq!(
            tools
                .run(&request("/project/src", "*.cpp"))
                .await
                .unwrap()
                .output,
            "No files matched."
        );
        dir.close().unwrap();
        let error = tools.run(&call).await.err();
        assert_eq!(
            error,
            Some("The project folder is unavailable. Reopen it and try again.")
        );
    }

    #[tokio::test]
    async fn only_run_the_offered_plugin_in_ephemeral_files() {
        let files = Snapshot::new(vec![
            ("note".into(), "original".into()),
            ("end".into(), " tail".into()),
        ])
        .unwrap();
        let shell = ThreadPlugins::default().turn(&files, None).await.unwrap();
        let read = shell.run(&call("cat /note /end")).await.unwrap();
        assert_eq!(read.exit_code, Some(0));
        assert_eq!(read.output, "original tail\n");
        assert_eq!(shell.offers().len(), 4);
        assert_eq!(shell.offers()[3].name, "SearchAttachment");
        assert_eq!(shell.offers()[2].name, "Grep");
        assert!(shell.offers()[2].description.contains("omit glob and type"));
        let grep = &shell.offers()[2].input_schema;
        assert_eq!(grep["additionalProperties"], false);
        assert!(
            grep["properties"]["path"]["description"]
                .as_str()
                .unwrap()
                .contains("attached file")
        );
        assert_eq!(shell.offers()[0].name, "Shell");
        assert_eq!(shell.offers()[1].name, "Read");
        let read = &shell.offers()[1].input_schema;
        assert_eq!(read["additionalProperties"], false);
        assert_eq!(read["properties"]["limit"]["minimum"], 1);
        let fields = read["properties"].as_object().unwrap();
        assert_eq!(fields.len(), 3);
        for field in ["path", "offset", "limit"] {
            assert!(fields.contains_key(field));
        }
        assert!(shell.describe(&call(" ")).is_none());
        let mut unsupported = call("echo no");
        unsupported.name = "Unknown".into();
        assert!(shell.run(&unsupported).await.is_err());
        let output = shell
            .run(&call("printf apple > /note && cat /note"))
            .await
            .unwrap();
        assert_eq!(output.output, "apple\n");
        let read = ToolCall::from_parts("r", "Read", json!({"path":"/note"})).unwrap();
        let result = shell.run(&read).await.unwrap();
        assert!(result.output.contains("apple"));
        assert_eq!(result.exit_code, None);
        assert!(
            shell
                .run(&call("cat /note"))
                .await
                .unwrap()
                .output
                .contains("apple")
        );
        drop(shell);
        assert_eq!(files.files().next(), Some(("note", "original")));
        let another = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        assert!(
            !another
                .run(&call("cat /note"))
                .await
                .unwrap()
                .output
                .contains("apple")
        );
    }
}
