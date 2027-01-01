//! Structured JSONL event serialization, strict stream output, and atomic file export.

use std::io::{self, Write};
use std::path::Path;

use serde::Serialize;

use super::discovery::atomic_write_in;

/// One structured JSONL line emitted on `stdout` when `--json` is enabled.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "type")]
pub(crate) enum ExecEvent {
    #[serde(rename = "thread.started")]
    ThreadStarted { thread_id: String, resumed: bool },
    #[serde(rename = "turn.started")]
    TurnStarted {
        thread_id: String,
        turn_id: String,
        model: String,
    },
    #[serde(rename = "item.delta")]
    ItemDelta { turn_id: String, text: String },
    #[serde(rename = "item.completed")]
    ItemCompleted {
        turn_id: String,
        item_type: &'static str,
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        partial: Option<bool>,
    },
    #[serde(rename = "tool.started")]
    ToolStarted {
        turn_id: String,
        step: u32,
        name: String,
    },
    #[serde(rename = "tool.progress")]
    ToolProgress {
        turn_id: String,
        step: u32,
        text: String,
    },
    #[serde(rename = "tool.permission")]
    ToolPermission {
        turn_id: String,
        step: u32,
        request: u32,
        action: String,
        target: String,
        approved: bool,
        automatic: bool,
    },
    #[serde(rename = "tool.completed")]
    ToolCompleted {
        turn_id: String,
        step: u32,
        outcome: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        duration_ms: Option<u32>,
        text: String,
    },
    #[serde(rename = "turn.completed")]
    TurnCompleted {
        thread_id: String,
        turn_id: String,
        elapsed_ms: u32,
        partial: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        incomplete_reason: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        tokens: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        window: Option<u32>,
    },
    #[serde(rename = "error")]
    Error { message: String },
}

/// Output mode controlling what is written to `stdout` vs `stderr`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OutputMode {
    /// Emit strictly the final assistant message on `stdout`, diagnostics on `stderr`.
    Plain,
    /// Emit one JSONL [`ExecEvent`] per line on `stdout`, diagnostics on `stderr`.
    Jsonl,
}

/// Owned stream sink keeping `stdout` strictly disciplined.
pub(crate) struct OutputSink<'a> {
    mode: OutputMode,
    stdout: &'a mut dyn Write,
    stderr: &'a mut dyn Write,
}

impl<'a> OutputSink<'a> {
    #[must_use]
    pub(crate) fn new(
        mode: OutputMode,
        stdout: &'a mut dyn Write,
        stderr: &'a mut dyn Write,
    ) -> Self {
        Self {
            mode,
            stdout,
            stderr,
        }
    }

    /// Emit a structured JSONL event when in JSONL mode.
    pub(crate) fn emit_json(&mut self, event: &ExecEvent) -> io::Result<()> {
        if self.mode != OutputMode::Jsonl {
            return Ok(());
        }
        let line = serialize_jsonl_line(event)?;
        self.stdout.write_all(line.as_bytes())?;
        self.stdout.flush()
    }

    /// Emit a diagnostic or progress line strictly to `stderr`.
    pub(crate) fn stderr_line(&mut self, message: &str) {
        let _ = writeln!(self.stderr, "{message}");
        let _ = self.stderr.flush();
    }

    /// Emit the final assistant message in plain mode strictly to `stdout`.
    pub(crate) fn emit_final_plain(&mut self, text: &str) -> io::Result<()> {
        if self.mode != OutputMode::Plain {
            return Ok(());
        }
        self.stdout.write_all(text.as_bytes())?;
        if !text.ends_with('\n') {
            self.stdout.write_all(b"\n")?;
        }
        self.stdout.flush()
    }

    /// Report an error cleanly according to the active output mode.
    pub(crate) fn emit_error(&mut self, message: &str) {
        if self.mode == OutputMode::Jsonl {
            let _ = self.emit_json(&ExecEvent::Error {
                message: message.to_owned(),
            });
        }
        self.stderr_line(&format!("error: {message}"));
    }
}

/// Serialize one [`ExecEvent`] into a single newline-terminated JSONL line.
///
/// # Errors
/// Returns an I/O error if JSON serialization fails.
pub(crate) fn serialize_jsonl_line(event: &ExecEvent) -> io::Result<String> {
    let mut line = serde_json::to_string(event).map_err(io::Error::other)?;
    line.push('\n');
    Ok(line)
}

/// Write the final assistant message text atomically to `path`.
///
/// # Errors
/// Returns an I/O error if the parent directory does not exist or the atomic
/// temp-file sync and replace fails.
pub(crate) fn write_last_message_atomic(path: &Path, text: &str) -> io::Result<()> {
    let parent = match path.parent() {
        Some(dir) if !dir.as_os_str().is_empty() => dir,
        _ => Path::new("."),
    };
    atomic_write_in(parent, path, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn serializes_jsonl_events_as_single_valid_json_lines() {
        let events = [
            ExecEvent::ThreadStarted {
                thread_id: "t-1".into(),
                resumed: false,
            },
            ExecEvent::TurnStarted {
                thread_id: "t-1".into(),
                turn_id: "turn-1".into(),
                model: "openai/gpt-5".into(),
            },
            ExecEvent::ItemDelta {
                turn_id: "turn-1".into(),
                text: "Hel".into(),
            },
            ExecEvent::ToolStarted {
                turn_id: "turn-1".into(),
                step: 1,
                name: "read_file".into(),
            },
            ExecEvent::ToolCompleted {
                turn_id: "turn-1".into(),
                step: 1,
                outcome: "completed".into(),
                duration_ms: Some(12),
                text: "ok".into(),
            },
            ExecEvent::ItemCompleted {
                turn_id: "turn-1".into(),
                item_type: "agent_message",
                text: "Hello\nworld".into(),
                partial: Some(false),
            },
            ExecEvent::TurnCompleted {
                thread_id: "t-1".into(),
                turn_id: "turn-1".into(),
                elapsed_ms: 42,
                partial: false,
                incomplete_reason: None,
                tokens: Some(100),
                window: Some(128_000),
            },
            ExecEvent::Error {
                message: "boom".into(),
            },
        ];

        for event in &events {
            let line = serialize_jsonl_line(event).unwrap();
            assert!(line.ends_with('\n'));
            assert_eq!(line.matches('\n').count(), 1, "JSONL must stay single-line");
            let parsed: Value = serde_json::from_str(line.trim_end()).unwrap();
            assert!(parsed.get("type").and_then(Value::as_str).is_some());
        }
    }

    #[test]
    fn plain_mode_keeps_stdout_strictly_final_message_only() {
        let mut out = Vec::new();
        let mut err = Vec::new();
        {
            let mut sink = OutputSink::new(OutputMode::Plain, &mut out, &mut err);
            sink.emit_json(&ExecEvent::ThreadStarted {
                thread_id: "t-1".into(),
                resumed: false,
            })
            .unwrap();
            sink.stderr_line("[exec] thread t-1");
            sink.emit_final_plain("Final answer").unwrap();
        }
        assert_eq!(String::from_utf8(out).unwrap(), "Final answer\n");
        assert_eq!(String::from_utf8(err).unwrap(), "[exec] thread t-1\n");
    }

    #[test]
    fn plain_mode_error_emits_zero_bytes_on_stdout() {
        let mut out = Vec::new();
        let mut err = Vec::new();
        {
            let mut sink = OutputSink::new(OutputMode::Plain, &mut out, &mut err);
            sink.emit_error("failed to connect");
        }
        assert_eq!(out, [] as [u8; 0]);
        assert_eq!(
            String::from_utf8(err).unwrap(),
            "error: failed to connect\n"
        );
    }

    #[test]
    fn atomic_output_file_write_replaces_existing_file_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("last-message.txt");
        std::fs::write(&target, "stale").unwrap();
        write_last_message_atomic(&target, "fresh final answer").unwrap();
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "fresh final answer"
        );
    }
}
