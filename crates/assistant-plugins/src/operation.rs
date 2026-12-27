use runvil_types::{ToolCall, ToolExecutor};

/// User-visible arguments of one supported plugin operation.
pub enum Operation {
    /// Invoke a tool on the MCP server selected for this turn.
    Mcp {
        /// Configured server name, without connection details.
        server: String,
        /// Actual server tool name.
        tool: String,
        /// Complete JSON arguments for this invocation.
        arguments: String,
    },
    /// Run a command in the private workspace.
    Shell {
        /// Exact command text.
        command: String,
        /// Virtual working directory.
        directory: String,
        /// Command time limit after applying the host ceiling, in milliseconds.
        timeout_ms: u32,
    },
    /// Rank passages from one approved temporary attachment.
    SearchAttachment {
        /// Exact path of this turn's copy.
        path: String,
        /// Terms used for lexical ranking.
        query: String,
    },
    /// Rank passages from one approved project file.
    SearchProjectFile {
        /// Project shown in the approval card.
        project: String,
        /// Exact virtual path under /project/.
        path: String,
        /// Terms used for lexical ranking.
        query: String,
    },
    /// Inspect the names below one project directory.
    ListDir {
        /// Project shown in the approval card.
        project: String,
        /// Virtual root of this listing.
        path: String,
        /// Patterns the plugin should skip.
        ignore: Vec<String>,
    },
    /// Find file paths matching one pattern in a project directory.
    Glob {
        /// Project shown in the approval card.
        project: String,
        /// Virtual root of the search.
        path: String,
        /// Exact plugin pattern.
        pattern: String,
    },
    /// Search one attachment or part of a project with the standard plugin.
    Grep {
        /// Project label. Absent for a single temporary attachment.
        project: Option<String>,
        /// Virtual file or directory.
        path: String,
        /// Pattern, interpreted as a regex unless literal is set.
        pattern: String,
        /// Remaining arguments, including filters and context lines.
        options: Vec<String>,
    },
    /// Read a text file or line range from that workspace.
    Read {
        /// Local project label. Absent for an in-memory file.
        project: Option<String>,
        /// Absolute virtual path.
        path: String,
        /// First line, counting negative values from the end.
        offset: Option<i32>,
        /// Maximum requested line count.
        limit: Option<u32>,
    },
}

// Each argument must fit one label. Keep natural RTL text, but reject
// explicit direction changes that could reorder the rest of the label.
pub(super) fn visible(value: &str) -> bool {
    !value.chars().any(|c| {
        c.is_control()
            || matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    })
}

pub(super) fn unambiguous(path: &str, project: bool) -> bool {
    visible(path) && !(project && path == "/project")
}

fn shell(call: &ToolCall) -> Option<Operation> {
    let args = &call.arguments;
    let command = args.get("command")?.as_str()?;
    // Bashkit rejects extra arguments. Never ask for approval of an
    // invalid request, including a misspelling of the time limit.
    if args.keys().any(|key| {
        !matches!(
            key.as_str(),
            "command" | "working_directory" | "block_until_ms" | "description"
        )
    }) || args
        .get("description")
        .is_some_and(|v| !v.is_null() && !v.is_string())
    {
        return None;
    }
    let timeout_ms = match args.get("block_until_ms").filter(|v| !v.is_null()) {
        None => crate::MAX_TOOL_MS,
        Some(value) => match value.as_u64()? {
            0 => return None,
            ms => u32::try_from(ms.min(u64::from(crate::MAX_TOOL_MS))).ok()?,
        },
    };
    let directory = match args.get("working_directory").filter(|v| !v.is_null()) {
        Some(value) => value.as_str()?,
        None => "/",
    };
    // Scripts can contain tabs and LF or CRLF. Check each
    // segment without rewriting any part of the command.
    if command.trim().is_empty()
        || command.len() > 16 * 1024
        || !command.lines().all(|line| line.split('\t').all(visible))
        || directory.trim().is_empty()
        || directory.len() > 4096
        || !visible(directory)
    {
        return None;
    }
    Some(Operation::Shell {
        command: command.into(),
        directory: directory.into(),
        timeout_ms,
    })
}

fn passages(
    call: &ToolCall,
    project: Option<&crate::Project>,
    attachments: &[String],
) -> Option<Operation> {
    let (path, query) = crate::passages::arguments(call)?;
    if call.name == crate::passages::PROJECT_NAME {
        if !crate::project::document(path) {
            return None;
        }
        return Some(Operation::SearchProjectFile {
            project: project?.review_label()?,
            path: path.into(),
            query: query.into(),
        });
    }
    if !unambiguous(path, project.is_some()) || !attachments.iter().any(|file| file == path) {
        return None;
    }
    Some(Operation::SearchAttachment {
        path: path.into(),
        query: query.into(),
    })
}

fn grep(
    call: &ToolCall,
    project: Option<&crate::Project>,
    attachments: &[String],
) -> Option<Operation> {
    let args = &call.arguments;
    let path = args.get("path")?.as_str()?;
    let pattern = args.get("pattern")?.as_str()?;
    // A file literally named "project" can collide with the project
    // root. Never interpret a request for that copy as a disk search.
    let project = if attachments.iter().any(|file| file == path) {
        if !unambiguous(path, project.is_some()) {
            return None;
        }
        None
    } else if crate::project::directory(path) {
        Some(project?.review_label()?)
    } else {
        return None;
    };
    if pattern.trim().is_empty() || !visible(pattern) || pattern.len() > 1024 {
        return None;
    }
    let mut options = Vec::new();
    for (key, value) in args {
        if matches!(key.as_str(), "path" | "pattern") {
            continue;
        }
        if !matches!(
            key.as_str(),
            "glob"
                | "output_mode"
                | "-B"
                | "-A"
                | "-C"
                | "-i"
                | "-n"
                | "type"
                | "head_limit"
                | "offset"
                | "multiline"
                | "literal"
        ) || !(value.is_boolean() || value.is_string() || value.is_number())
        {
            return None;
        }
        let option = format!("{key}={value}");
        if option.len() > 1024 || !visible(&option) {
            return None;
        }
        options.push(option);
    }
    Some(Operation::Grep {
        project,
        path: path.into(),
        pattern: pattern.into(),
        options,
    })
}

impl Operation {
    /// Describe exactly the operation being reviewed. A provider-side
    /// call, unrecognized tool or invalid range cannot be approved.
    #[must_use]
    pub(super) fn describe(
        call: &ToolCall,
        project: Option<&crate::Project>,
        attachments: &[String],
    ) -> Option<Self> {
        if call.executor != ToolExecutor::Client {
            return None;
        }
        let args = &call.arguments;
        match call.name.as_str() {
            "Shell" => shell(call),
            crate::passages::NAME | crate::passages::PROJECT_NAME => {
                passages(call, project, attachments)
            }
            "Grep" => grep(call, project, attachments),
            "Glob" => {
                let project = project?;
                let path = args.get("target_directory")?.as_str()?;
                let pattern = args.get("glob_pattern")?.as_str()?;
                if !crate::project::directory(path)
                    || pattern.trim().is_empty()
                    || pattern.len() > 1024
                    || !visible(pattern)
                {
                    return None;
                }
                Some(Self::Glob {
                    project: project.review_label()?,
                    path: path.into(),
                    pattern: pattern.into(),
                })
            }
            "ListDir" => {
                let project = project?;
                let path = args.get("target_directory")?.as_str()?;
                if !crate::project::directory(path) {
                    return None;
                }
                let mut ignore = Vec::new();
                if let Some(values) = args.get("ignore_globs") {
                    for value in values.as_array()? {
                        let pattern = value.as_str()?;
                        if pattern.len() > 1024 || ignore.len() >= 32 || !visible(pattern) {
                            return None;
                        }
                        ignore.push(pattern.to_owned());
                    }
                }
                Some(Self::ListDir {
                    project: project.review_label()?,
                    path: path.into(),
                    ignore,
                })
            }
            "Read" => {
                let path = args.get("path")?.as_str()?;
                if !path.starts_with('/')
                    || path.len() > 4096
                    || !visible(path)
                    || args
                        .keys()
                        .any(|key| !matches!(key.as_str(), "path" | "offset" | "limit"))
                {
                    return None;
                }
                let offset = match args.get("offset").filter(|v| !v.is_null()) {
                    None => None,
                    Some(n) => Some(i32::try_from(n.as_i64()?).ok()?),
                };
                let limit = match args.get("limit").filter(|v| !v.is_null()) {
                    None => None,
                    Some(n) => match u32::try_from(n.as_u64()?).ok()? {
                        0 => return None,
                        count => Some(count),
                    },
                };
                let label = match project.filter(|_| path.starts_with("/project/")) {
                    Some(folder) if crate::project::document(path) => Some(folder.review_label()?),
                    Some(_) => return None,
                    None => None,
                };
                Some(Self::Read {
                    project: label,
                    path: path.into(),
                    offset,
                    limit,
                })
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn review_read(path: &str) -> Option<Operation> {
        // Review must not require an existing project or an open file.
        let project = crate::Project::new("Example".into(), "unmounted".into());
        let call = ToolCall::from_parts("id", "Read", json!({"path": path})).unwrap();
        Operation::describe(
            &call,
            Some(&project),
            &["/notes.txt".into(), "/project".into()],
        )
    }

    #[test]
    fn project_read_rejects_metadata_and_unsafe_paths_before_approval() {
        for path in [
            "/project/.git",
            "/project/.git/config",
            "/project/sub/.GiT/HEAD",
            "/project/sub/.GIT",
            "/project/",
            "/project/../notes.txt",
            "/project//notes.txt",
            "/project/sub\\notes.txt",
        ] {
            assert!(review_read(path).is_none(), "{path}");
        }
    }

    #[test]
    fn read_review_distinguishes_project_documents_from_temporary_files() {
        for requested in ["/project/notes.txt", "/project/.gitignore"] {
            assert!(matches!(
                review_read(requested),
                Some(Operation::Read { project: Some(label), path, .. })
                    if label == "Example" && path == requested
            ));
        }
        for requested in ["/notes.txt", "/project"] {
            assert!(matches!(
                review_read(requested),
                Some(Operation::Read { project: None, path, .. }) if path == requested
            ));
        }
    }
}
