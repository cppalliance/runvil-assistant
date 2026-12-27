//! A turn's outward events. Previews can lag. Decisions and results cannot.

use std::time::Duration;

use assistant_plugins::Shell;
use runvil_types::{ToolCall, ToolReply};
use tokio::sync::{mpsc, oneshot};

/// Public progress for a single request.
pub enum Activity {
    /// An incremental piece of the public answer.
    Preview(String),
    /// The caller must display these details before permitting one call.
    Review {
        /// One-based command index in this turn.
        step: u32,
        /// Exact script to run.
        command: String,
        /// Working directory inside the virtual filesystem.
        directory: String,
        /// Dropping this handle never authorizes execution.
        decision: oneshot::Sender<bool>,
    },
    /// An approved command reached a terminal state, or permission was denied.
    Output {
        /// The index assigned in the review.
        step: u32,
        /// Whether permission was granted.
        approved: bool,
        /// Shell status when the plugin supplied one.
        exit: Option<i32>,
        /// The plugin output or a safe description of the failure.
        text: String,
    },
}

pub(super) async fn review(
    progress: &mpsc::Sender<Activity>,
    shell: &Shell,
    call: &ToolCall,
    step: u32,
) -> Result<ToolReply, &'static str> {
    let command = shell
        .command(call)
        .ok_or("The model requested an unavailable tool.")?;
    let directory = call
        .arguments
        .get("working_directory")
        .and_then(|v| v.as_str())
        .unwrap_or("/");
    let (decision, wait) = oneshot::channel();
    progress
        .send(Activity::Review {
            step,
            command: command.into(),
            directory: directory.into(),
            decision,
        })
        .await
        .map_err(|_| "Approval unavailable.")?;
    let approved = tokio::time::timeout(Duration::from_secs(300), wait)
        .await
        .map_err(|_| "Command approval timed out.")?
        .map_err(|_| "Approval canceled.")?;
    let result = if approved {
        shell.run(call).await
    } else {
        Err("The user declined this command.")
    };
    let (text, exit, reply) = match result {
        Ok(result) => (result.output, result.exit_code, result.reply),
        Err(message) => (message.to_owned(), None, ToolReply::error(call, message)),
    };
    progress
        .send(Activity::Output {
            step,
            approved,
            exit,
            text,
        })
        .await
        .map_err(|_| "Command result could not be displayed.")?;
    Ok(reply)
}
