use runvil_types::{ToolCall, ToolExecutor};

/// User-visible arguments of one supported plugin operation.
pub enum Operation {
    /// Run a command in the private workspace.
    Shell {
        /// Exact command text.
        command: String,
        /// Virtual working directory.
        directory: String,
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

impl Operation {
    /// Describe exactly the operation being reviewed. A provider-side
    /// call, unrecognized tool or invalid range cannot be approved.
    #[must_use]
    pub(super) fn describe(call: &ToolCall, project: Option<&crate::Project>) -> Option<Self> {
        if call.executor != ToolExecutor::Client {
            return None;
        }
        let args = &call.arguments;
        match call.name.as_str() {
            "Shell" => {
                let command = args.get("command")?.as_str()?;
                let directory = match args.get("working_directory").filter(|v| !v.is_null()) {
                    Some(value) => value.as_str()?,
                    None => "/",
                };
                (!command.trim().is_empty() && command.len() <= 16 * 1024).then(|| Self::Shell {
                    command: command.into(),
                    directory: directory.into(),
                })
            }
            "Read" => {
                let path = args.get("path")?.as_str()?;
                if !path.starts_with('/') || path.len() > 4096 || path.chars().any(char::is_control)
                {
                    return None;
                }
                let offset = match args.get("offset").filter(|v| !v.is_null()) {
                    None => None,
                    Some(n) => Some(i32::try_from(n.as_i64()?).ok()?),
                };
                let limit = match args.get("limit").filter(|v| !v.is_null()) {
                    None => None,
                    Some(n) => Some(u32::try_from(n.as_u64()?).ok()?),
                };
                let project = project.filter(|_| path.starts_with("/project/"));
                if project.is_some() && !crate::project::valid(path) {
                    return None;
                }
                Some(Self::Read {
                    project: project.map(|p| p.name.clone()),
                    path: path.into(),
                    offset,
                    limit,
                })
            }
            _ => None,
        }
    }
}
