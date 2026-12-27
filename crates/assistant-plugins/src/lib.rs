//! Linked Runvil Bashkit plugin. Each turn owns its own in-memory filesystem.
//! No shell process, host directory, network service or credential is exposed.

use std::sync::Arc;
use std::time::Duration;

use harness_plugin_loader::{HostResources, insert_plugin};
use runvil_plugin::{Pack, PackRegistry, ToolCallOrigin, ToolContext, ToolFiles};
use runvil_types::{BoxFuture, ToolCall, ToolCaller, ToolExecutor, ToolId, ToolOffer, ToolReply};
use runvil_vfs::{Access, MemoryBackend, Origin, VfsError, VfsOp, VfsOutcome, VfsRef};
use tokio::sync::{mpsc, oneshot};

struct Files(Access);

impl ToolFiles for Files {
    fn request(&self, op: VfsOp) -> BoxFuture<'_, Result<VfsOutcome, VfsError>> {
        Box::pin(async move { self.0.perform(&op) })
    }
}

struct Request {
    call: ToolCall,
    result: oneshot::Sender<Result<String, &'static str>>,
}

/// The model receives Bashkit's complete reply. The user can copy the
/// command output separately from its exit code.
pub struct Execution {
    /// Unmodified plugin reply for the next inference request.
    pub reply: ToolReply,
    /// Standard output and error as returned by Bashkit, including newlines.
    pub output: String,
    /// Absent for an unrecognized format. In that case output is the full reply.
    pub exit_code: Option<i32>,
}

fn execution(call: &ToolCall, text: String) -> Execution {
    let reply = ToolReply::text(call, &text);
    let fields = text
        .strip_prefix("Exit code: ")
        .and_then(|text| text.split_once("\n\nCommand output:\n\n```\n"));
    // Peel off only the outer fence. A command can print arbitrary fences,
    // and some plugin replies include a truncation warning after the block.
    if let Some((status, body)) = fields
        && let Ok(code) = status.parse()
        && let Some(output) = body.strip_suffix("```")
        && (output.is_empty() || output.ends_with('\n'))
    {
        return Execution {
            reply,
            output: output.to_owned(),
            exit_code: Some(code),
        };
    }
    Execution {
        reply,
        output: text,
        exit_code: None,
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
    /// larger than eight files or 64 KB combined.
    pub fn new(files: Vec<(String, String)>) -> Result<Self, &'static str> {
        if files.len() > 8 {
            return Err("Choose up to 8 files.");
        }
        let mut names = std::collections::HashSet::new();
        let mut remaining: usize = 64 * 1024;
        for (name, contents) in &files {
            if name.trim().is_empty()
                || matches!(name.as_str(), "." | "..")
                || name.len() > 1024
                || name.contains(['/', '\\', ':'])
                || name.chars().any(char::is_control)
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
                .ok_or("Choose files totaling 64 KB or less.")?;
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

/// One isolated shell workspace for a single turn. Release it by dropping
/// the handle. Every call starts a new interpreter over the same memory files.
pub struct Shell {
    offer: ToolOffer,
    requests: mpsc::Sender<Request>,
}

impl Shell {
    /// Load the linked plugin and publish the schema it advertises.
    ///
    /// # Errors
    /// Fails if the linked plugin cannot initialize or offer the shell tool.
    pub async fn open(snapshot: &Snapshot) -> Result<Self, &'static str> {
        let vfs = VfsRef::new(MemoryBackend::new());
        for (name, contents) in snapshot.files() {
            vfs.acquire(Origin::new("attachment"))
                .and_then(|access| access.write(&format!("/{name}"), contents.as_bytes()))
                .map_err(|_| "Could not copy the attachment into the shell.")?;
        }
        let (ready, opened) = oneshot::channel();
        let (tx, rx) = mpsc::channel(1);
        // Bashkit owns a Tokio runtime. Loading and finally dropping its
        // registry must both happen outside an async task.
        tokio::task::spawn_blocking(move || worker(ready, rx, &vfs));
        let offer = opened.await.map_err(|_| "Shell plugin unavailable.")?;
        Ok(Self {
            offer,
            requests: tx,
        })
    }

    /// Give this exact schema to the inference client.
    #[must_use]
    pub fn offer(&self) -> &ToolOffer {
        &self.offer
    }

    /// Extract the executable command for review. Unknown tools, provider
    /// calls and blank commands are never executable here.
    #[must_use]
    pub fn command<'a>(&self, call: &'a ToolCall) -> Option<&'a str> {
        if call.executor != ToolExecutor::Client || call.name != self.offer.name {
            return None;
        }
        let text = call.arguments.get("command")?.as_str()?;
        (!text.trim().is_empty() && text.len() <= 16 * 1024).then_some(text)
    }

    /// Run a reviewed request. The caller owns the approval decision.
    /// Dropping this future cancels the call. Earlier effects remain in the
    /// turn's virtual files until the shell is dropped.
    ///
    /// # Errors
    /// Reports unsupported calls, plugin failures and timeouts. Nonzero
    /// shell exit status is part of the plugin's normal text response.
    pub async fn run(&self, call: &ToolCall) -> Result<Execution, &'static str> {
        self.command(call).ok_or("Unsupported shell request.")?;
        let (result, response) = oneshot::channel();
        let request = Request {
            call: call.clone(),
            result,
        };
        self.requests
            .send(request)
            .await
            .map_err(|_| "Shell closed.")?;
        let text = response.await.map_err(|_| "Shell closed.")??;
        Ok(execution(call, text))
    }
}

fn worker(ready: oneshot::Sender<ToolOffer>, mut requests: mpsc::Receiver<Request>, vfs: &VfsRef) {
    let mut registry = PackRegistry::new();
    let report = insert_plugin(
        &mut registry,
        runvil_plugin_sdk::entry::<plugin_bashkit::Bashkit>,
        &HostResources::new(),
    );
    if !report.failures().is_empty() {
        return;
    }
    let Some((_, id, Ok(factory))) = registry.into_entries().next() else {
        return;
    };
    let Ok(pack) = factory.new_pack(&id) else {
        return;
    };
    let runtime = tokio::runtime::Handle::current();
    if runtime.block_on(pack.ready()).is_err() {
        return;
    }
    let Some(tool) = pack
        .tools()
        .into_iter()
        .find(|tool| tool.qualified_name() == "bash/shell")
    else {
        return;
    };
    let Ok(tool_id) = ToolId::from_tool_info(&tool) else {
        return;
    };
    if ready.send(ToolOffer::from(&tool)).is_err() {
        return;
    }
    while let Some(request) = requests.blocking_recv() {
        runtime.block_on(execute(request, &pack, &tool_id, vfs));
    }
}

async fn execute(request: Request, pack: &Arc<dyn Pack>, id: &ToolId, vfs: &VfsRef) {
    let Request { call, mut result } = request;
    let Ok(access) = vfs.acquire(Origin::new("shell")) else {
        let _ = result.send(Err("Shell files unavailable."));
        return;
    };
    let files = Files(access);
    let origin = ToolCallOrigin::new("chat", ToolCaller::Model);
    let context = ToolContext::new(id, &origin, &files);
    let task = pack.call(context, call.arguments.into());
    let answer = tokio::select! {
        biased;
        () = result.closed() => return,
        output = tokio::time::timeout(Duration::from_secs(30), task) => match output {
            Ok(Ok(output)) => Ok(output.text().to_owned()),
            Ok(Err(_)) => Err("The shell plugin rejected the call."),
            Err(_) => Err("Shell command timed out."),
        },
    };
    let _ = result.send(answer);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn call(command: &str) -> ToolCall {
        ToolCall::from_parts("id", "Shell", json!({ "command": command })).unwrap()
    }

    #[test]
    fn preserve_embedded_fences_and_unrecognized_replies() {
        let call = call("false");
        let raw = "Exit code: 1\n\nCommand output:\n\n```\n```\n<b>message</b>\n```";
        let result = execution(&call, raw.to_owned());
        assert_eq!(result.exit_code, Some(1));
        assert_eq!(result.output, "```\n<b>message</b>\n");
        let warning = format!("{raw}\n\nOutput truncated");
        let result = execution(&call, warning.clone());
        assert_eq!(result.exit_code, None);
        assert_eq!(result.output, warning);
    }

    #[tokio::test]
    async fn only_run_the_offered_plugin_in_ephemeral_files() {
        let files = Snapshot::new(vec![
            ("note".into(), "original".into()),
            ("end".into(), " tail".into()),
        ])
        .unwrap();
        let shell = Shell::open(&files).await.unwrap();
        let read = shell.run(&call("cat /note /end")).await.unwrap();
        assert_eq!(read.exit_code, Some(0));
        assert_eq!(read.output, "original tail\n");
        assert_eq!(shell.offer().name, "Shell");
        assert!(shell.command(&call(" ")).is_none());
        let mut unsupported = call("echo no");
        unsupported.name = "Unknown".into();
        assert!(shell.run(&unsupported).await.is_err());
        let output = shell
            .run(&call("printf apple > /note && cat /note"))
            .await
            .unwrap();
        assert_eq!(output.output, "apple\n");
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
        let another = Shell::open(&Snapshot::default()).await.unwrap();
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
