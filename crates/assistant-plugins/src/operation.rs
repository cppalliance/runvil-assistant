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

// Runvil Read accepts whole JSON numbers such as 2.0. Both 32-bit
// approval fields fit exactly in f64. Dispatch keeps the original JSON.
fn read_integer(value: &serde_json::Value) -> Option<i64> {
    let number = value.as_f64()?;
    if number.fract() != 0.0 || !(f64::from(i32::MIN)..=f64::from(u32::MAX)).contains(&number) {
        return None;
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "checked whole and in range above"
    )]
    Some(number as i64)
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

// Runvil treats null and empty strings as absent. Only directory walks
// apply these filters, so a named file must never run a filtered search.
pub(super) fn grep_filtered(call: &ToolCall) -> bool {
    ["glob", "type"].into_iter().any(|key| {
        call.arguments
            .get(key)
            .and_then(serde_json::Value::as_str)
            .is_some_and(|text| !text.is_empty())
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
        if !unambiguous(path, project.is_some()) || grep_filtered(call) {
            return None;
        }
        None
    } else if crate::project::directory(path) {
        Some(project?.review_label()?)
    } else {
        return None;
    };
    if pattern.len() > 1024 || pattern.trim().is_empty() {
        return None;
    }
    // Inspect each line without rewriting the submitted pattern. Only LF
    // and CRLF separate lines, so a bare CR still fails the visibility check.
    let reviewable = if args.get("multiline").and_then(serde_json::Value::as_bool) == Some(true) {
        pattern.lines().all(visible)
    } else {
        visible(pattern)
    };
    if !reviewable {
        return None;
    }
    let mut options = Vec::new();
    for (key, value) in args {
        let valid = match key.as_str() {
            "path" | "pattern" => continue,
            "glob" | "type" => value.as_str().is_some_and(visible),
            "output_mode" => matches!(
                value.as_str(),
                Some("content" | "files_with_matches" | "count")
            ),
            "-A" | "-B" | "-C" | "head_limit" | "offset" => {
                value.as_f64().is_some_and(|number| number >= 0.0)
            }
            "-i" | "multiline" | "literal" => value.is_boolean(),
            // Runvil always shows line numbers, but accepts an explicit -n.
            "-n" => value.as_bool() == Some(true),
            _ => return None,
        };
        // Only recognized optional arguments can be omitted via null.
        if value.is_null() {
            continue;
        }
        if !valid {
            return None;
        }
        let option = format!("{key}={value}");
        if option.len() > 1024 {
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

pub(super) const LISTING_FILTERS: &str = "ListDir needs target_directory under /project. Only ignore_globs is optional. Use one nonempty pattern per array entry. Commas are literal. Use at most 32 patterns of up to 1024 UTF-8 bytes each.";

// ListDir labels directories with a final slash. ListDir and Glob may reuse
// that spelling if the rest of the path is already canonical.
fn listing_root(call: &ToolCall) -> Option<&str> {
    let path = call.arguments.get("target_directory")?.as_str()?;
    let root = path.strip_suffix('/').unwrap_or(path);
    (path.len() <= 4096 && crate::project::directory(root)).then_some(root)
}

// Do not echo unvalidated arguments or names. The model can correct an
// invalid request within the same call budget. Only a new, valid request
// reaches the approval path, even if a previous call was approved.
pub(super) fn local_correction(call: &ToolCall) -> &'static str {
    match call.name.as_str() {
        "SearchProjectFile" => {
            "SearchProjectFile needs one exact file path under /project and a short text query. No other options are allowed."
        }
        "SearchAttachment" => {
            "SearchAttachment needs one exact attachment path and a short text query. No project files or other options are allowed."
        }
        "Grep" => {
            "Grep needs an exact attachment or project path and a nonblank pattern of at most 1024 bytes. Set multiline=true for LF or CRLF line breaks. Remove other control characters. Use glob and type only on project directories. Omit both for a single file. Use boolean flags, nonnegative counts and a supported output_mode (content, files_with_matches or count). Omit unknown options."
        }
        "Read" => {
            "Read needs an absolute file path. Use / separators without empty, . or .. segments. Project reads exclude .git metadata. Omit control and text direction characters. Only path, offset and limit are accepted. Use an integer offset and a positive integer limit if supplied."
        }
        "ListDir" => LISTING_FILTERS,
        "Glob" => {
            "Glob needs target_directory under /project and a file name pattern in glob_pattern. No other options are allowed."
        }
        "Shell" => {
            "Shell needs a command of at most 16 KB and a valid working directory. Avoid control and text direction characters. Scripts can use tabs and line breaks. Use only supported arguments. If supplied, block_until_ms must be a positive integer."
        }
        _ => "Check the arguments against the tool description before requesting it again.",
    }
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
                let path = listing_root(call)?;
                let pattern = args.get("glob_pattern")?.as_str()?;
                if args.len() != 2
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
                let path = listing_root(call)?;
                if args
                    .keys()
                    .any(|key| !matches!(key.as_str(), "target_directory" | "ignore_globs"))
                {
                    return None;
                }
                let mut ignore = Vec::new();
                if let Some(values) = args.get("ignore_globs").filter(|v| !v.is_null()) {
                    for value in values.as_array()? {
                        let pattern = value.as_str()?;
                        if pattern.is_empty()
                            || pattern.len() > 1024
                            || ignore.len() >= 32
                            || !visible(pattern)
                        {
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
                // Runvil normalizes separators and dot segments before its
                // policy check. Review only the exact spelling it will open.
                let relative = path.strip_prefix('/')?;
                if path.len() > 4096
                    || !visible(path)
                    || relative.contains('\\')
                    || relative
                        .split('/')
                        .any(|part| matches!(part, "" | "." | ".."))
                    || args
                        .keys()
                        .any(|key| !matches!(key.as_str(), "path" | "offset" | "limit"))
                {
                    return None;
                }
                let offset = match args.get("offset").filter(|v| !v.is_null()) {
                    None => None,
                    Some(n) => Some(i32::try_from(read_integer(n)?).ok()?),
                };
                let limit = match args.get("limit").filter(|v| !v.is_null()) {
                    None => None,
                    Some(n) => match u32::try_from(read_integer(n)?).ok()? {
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

    fn review_search(name: &str, args: serde_json::Value) -> Option<Operation> {
        let project = crate::Project::new("Example".into(), "unmounted".into());
        let call = ToolCall::from_parts("id", name, args).unwrap();
        Operation::describe(&call, Some(&project), &[])
    }

    #[test]
    fn directory_reviews_reject_extra_arguments_even_when_null() {
        for (name, mut args) in [
            ("Glob", json!({"glob_pattern":"*.rs"})),
            ("ListDir", json!({})),
            ("ListDir", json!({"ignore_globs":["*.log"]})),
            ("ListDir", json!({"ignore_globs":null})),
        ] {
            args["target_directory"] = json!("/project");
            assert!(review_search(name, args.clone()).is_some());
            for extra in [json!(null), json!("hidden")] {
                args["extra"] = extra;
                assert!(review_search(name, args.clone()).is_none(), "{name}");
            }
        }
    }

    #[test]
    fn grep_reviews_show_only_supported_options_with_their_original_values() {
        let review = |key: &str, value| {
            let mut args = json!({"path":"/project", "pattern":"needle"});
            args[key] = value;
            review_search("Grep", args)
        };
        for (key, value, invalid) in [
            ("type", json!("rust"), json!(true)),
            ("glob", json!("*.rs"), json!(4)),
            ("output_mode", json!("content"), json!("summary")),
            ("output_mode", json!("files_with_matches"), json!("")),
            ("output_mode", json!("count"), json!(3)),
            ("-A", json!(0.2), json!(-0.1)),
            ("-B", json!(0), json!(-1)),
            ("-C", json!(3), json!("1")),
            ("head_limit", json!(2.2), json!(false)),
            ("offset", json!(2.9), json!(-1)),
            ("-i", json!(true), json!(1)),
            ("-n", json!(true), json!(false)),
            ("literal", json!(false), json!("true")),
            ("multiline", json!(true), json!([])),
        ] {
            let expected = format!("{key}={value}");
            assert!(
                matches!(review(key, value), Some(Operation::Grep { options, .. }) if options == [expected])
            );
            assert!(
                matches!(review(key, json!(null)), Some(Operation::Grep { options, .. }) if options.is_empty())
            );
            assert!(review(key, invalid).is_none(), "{key}");
        }
        for (key, value) in [
            ("extra", json!(null)),
            ("pattern", json!(null)),
            ("path", json!(null)),
            ("glob", json!("*.rs\nhidden")),
            ("type", json!("ru\u{202e}st")),
        ] {
            assert!(review(key, value).is_none(), "{key}");
        }
    }

    #[tokio::test]
    async fn grep_filters_require_a_directory() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::write(root.join("notes.txt"), b"needle in project").unwrap();
        std::fs::write(root.join("main.rs"), b"needle in Rust").unwrap();
        let project = crate::Project::new("Example".into(), root);
        let files =
            crate::Snapshot::new(vec![("copy.txt".into(), "needle in copy".into())]).unwrap();
        let tools = crate::ThreadPlugins::default()
            .turn(&files, Some(project))
            .await
            .unwrap();
        let grep = |path: &str, mut args: serde_json::Value| {
            args["path"] = json!(path);
            args["pattern"] = json!("needle");
            ToolCall::from_parts("id", "Grep", args).unwrap()
        };
        for filter in [
            json!({"glob":"*.rs"}),
            json!({"type":"rust"}),
            json!({"glob":" "}),
        ] {
            let copy = grep("/copy.txt", filter.clone());
            assert!(tools.describe(&copy).is_none());
            assert!(tools.run(&copy).await.is_err());
            // The path's kind is known only after approval.
            let file = grep("/project/notes.txt", filter);
            assert!(tools.describe(&file).is_some());
            assert!(
                matches!(tools.run(&file).await, Err(reason) if reason.contains("project directory"))
            );
        }
        for args in [
            json!({"type":"", "glob":null}),
            json!({"type":null, "glob":""}),
        ] {
            let copy = grep("/copy.txt", args);
            assert!(
                tools
                    .run(&copy)
                    .await
                    .unwrap()
                    .output
                    .contains("needle in copy")
            );
        }
        let matching = grep("/project", json!({"glob":"*.rs","type":"rust"}));
        let output = tools.run(&matching).await.unwrap().output;
        assert!(output.contains("needle in Rust") && !output.contains("needle in project"));
        let conflicting = grep("/project", json!({"glob":"*.txt","type":"rust"}));
        assert!(
            tools
                .run(&conflicting)
                .await
                .unwrap()
                .output
                .contains("Searched 0 files")
        );
    }

    #[tokio::test]
    async fn grep_runs_the_exact_multiline_pattern_shown_for_approval() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::write(
            root.join("notes.md"),
            b"a\nb\nc\na\\nb\\nc\na\r\nb\r\na\r\nb\r\n",
        )
        .unwrap();
        let project = crate::Project::new("Example".into(), root);
        let tools = crate::ThreadPlugins::default()
            .turn(&crate::Snapshot::default(), Some(project))
            .await
            .unwrap();
        // Runvil counts lines touched by a match. Literal backslashes occur
        // on just one line, and the two CRLF pairs each span two lines.
        for (pattern, literal, count) in [
            ("a\nb\nc", false, 3),
            ("a\nb\nc", true, 3),
            (r"a\nb\nc", false, 3),
            (r"a\nb\nc", true, 1),
            ("a\r\nb", true, 4),
        ] {
            let call = ToolCall::from_parts(
                "id",
                "Grep",
                json!({
                    "path": "/project/notes.md", "pattern": pattern, "multiline": true,
                    "literal": literal, "output_mode": "count"
                }),
            )
            .unwrap();
            assert!(matches!(
                tools.describe(&call),
                Some(Operation::Grep { pattern: shown, .. }) if shown == pattern
            ));
            assert_eq!(
                tools.run(&call).await.unwrap().output,
                format!("/project/notes.md:{count}")
            );
        }
    }

    #[test]
    fn grep_allows_only_explicit_multiline_breaks_in_patterns() {
        let mut args = json!({"path":"/project", "pattern":"a\nb"});
        assert!(review_search("Grep", args.clone()).is_none());
        for flag in [json!(false), json!(null), json!("true")] {
            args["multiline"] = flag;
            assert!(review_search("Grep", args.clone()).is_none());
        }
        args["multiline"] = json!(true);
        for pattern in [
            " \r\n ",
            "a\rb",
            "a\nb\r",
            "a\r\r\nb",
            "a\n\tb",
            "a\n\0",
            "a\n\u{202e}b",
            "a\u{2028}b",
        ] {
            args["pattern"] = json!(pattern);
            assert!(review_search("Grep", args.clone()).is_none(), "{pattern:?}");
        }
        let exact = format!("{}\r\n", "é".repeat(511));
        args["pattern"] = json!(exact);
        assert!(review_search("Grep", args.clone()).is_some());
        args["pattern"] = json!(format!("{exact}x"));
        assert!(review_search("Grep", args.clone()).is_none());
        args["pattern"] = json!("a\nb");
        args["glob"] = json!("*.md\nhidden");
        assert!(review_search("Grep", args).is_none());
    }

    #[tokio::test]
    async fn read_reviews_and_dispatches_whole_json_numbers_as_line_ranges() {
        let files =
            crate::Snapshot::new(vec![("note".into(), "first\nsecond\nthird".into())]).unwrap();
        let tools = crate::ThreadPlugins::default()
            .turn(&files, None)
            .await
            .unwrap();
        for offset in [2, -2] {
            let call = ToolCall::from_parts(
                "id",
                "Read",
                json!({"path":"/note", "offset":f64::from(offset), "limit":1.0}),
            )
            .unwrap();
            assert!(matches!(
                tools.describe(&call),
                Some(Operation::Read { offset: Some(start), limit: Some(1), .. }) if start == offset
            ));
            let output = tools.run(&call).await.unwrap().output;
            assert!(output.contains("second"));
            assert!(!output.contains("first") && !output.contains("third"));
        }
    }

    #[test]
    fn read_ranges_must_fit_the_approval_without_rounding() {
        let review = |offset, limit| {
            let args = json!({"path":"/note", "offset":offset, "limit":limit});
            let call = ToolCall::from_parts("id", "Read", args).unwrap();
            Operation::describe(&call, None, &[])
        };
        let start = f64::from(i32::MIN);
        let count = f64::from(u32::MAX);
        assert!(matches!(
            review(json!(start), count),
            Some(Operation::Read {
                offset: Some(i32::MIN),
                limit: Some(u32::MAX),
                ..
            })
        ));
        for offset in [
            json!(start - 1.0),
            json!(f64::from(i32::MAX) + 1.0),
            json!(1.5),
            json!("2"),
        ] {
            assert!(review(offset, 1.0).is_none());
        }
        for limit in [0.0, -1.0, 1.5, count + 1.0, 1e30] {
            assert!(review(json!(2.0), limit).is_none());
        }
    }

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
