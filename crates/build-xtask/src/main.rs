//! Repository architecture, dependency graph, UI boundary, and `AGENTS.md` checks.
//!
//! ## Invariants
//!
//! - **Role:** Meta: Repository Verification - standalone workspace checker run
//!   in CI and locally via `cargo test --locked -p build-xtask`.
//! - **Allowed workspace dependencies:** Standalone verification crate relying
//!   only on `toml` (plus `tempfile` in tests); product crates stay independent
//!   of `build-xtask`, and `build-xtask` stays independent of `assistant-*`,
//!   `runvil-*`, and `plugin-*` crates so checks run without building the UI or
//!   desktop shell.
//! - **Core guarantees:** Enforces the crate tier DAG and `tauri`/`rfd`/`axum`
//!   isolation across normal, dev, build, and target-specific manifest tables;
//!   verifies single-revision `runvil-core` pins and excludes `runvil-engine*`,
//!   `runvil-harness*`, `harness-*`, and `runvil-lua*` from `Cargo.lock`;
//!   checks `//! ## Invariants` headers across crates; checks TypeScript
//!   `// Scope:` and `// Excludes:` headers and `@tauri-apps/` isolation under
//!   `ui/src/shell/`; and validates `AGENTS.md` presence, word budgets, and
//!   stale-proof formatting across the repository.

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DepKind {
    Normal,
    Dev,
    Build,
}

struct CrateRule {
    name: &'static str,
    normal_deps: &'static [&'static str],
    dev_deps: &'static [&'static str],
}

const CRATE_RULES: &[CrateRule] = &[
    CrateRule {
        name: "build-xtask",
        normal_deps: &[],
        dev_deps: &[],
    },
    // Tier 0: Foundations
    CrateRule {
        name: "assistant-protocol",
        normal_deps: &[],
        dev_deps: &["assistant-input"],
    },
    CrateRule {
        name: "assistant-project",
        normal_deps: &[],
        dev_deps: &[],
    },
    CrateRule {
        name: "assistant-input",
        normal_deps: &["assistant-project"],
        dev_deps: &[],
    },
    // Tier 1: Adapters & Storage
    CrateRule {
        name: "assistant-inference",
        normal_deps: &[],
        dev_deps: &[],
    },
    CrateRule {
        name: "assistant-mcp",
        normal_deps: &[],
        dev_deps: &[],
    },
    CrateRule {
        name: "assistant-journal",
        normal_deps: &["assistant-protocol"],
        dev_deps: &[],
    },
    CrateRule {
        name: "assistant-plugins",
        normal_deps: &["assistant-input", "assistant-mcp", "assistant-project"],
        dev_deps: &[],
    },
    // Tier 2: Conversation & Runtime
    CrateRule {
        name: "assistant-chat",
        normal_deps: &[
            "assistant-inference",
            "assistant-input",
            "assistant-plugins",
        ],
        dev_deps: &["assistant-project"],
    },
    CrateRule {
        name: "assistant-threads",
        normal_deps: &[
            "assistant-chat",
            "assistant-inference",
            "assistant-input",
            "assistant-journal",
            "assistant-protocol",
        ],
        dev_deps: &[],
    },
    // Tier 3: Server
    CrateRule {
        name: "assistant-server",
        normal_deps: &[
            "assistant-inference",
            "assistant-input",
            "assistant-plugins",
            "assistant-project",
            "assistant-protocol",
            "assistant-threads",
        ],
        dev_deps: &["assistant-journal"],
    },
    // Desktop Shell
    CrateRule {
        name: "runvil-assistant",
        normal_deps: &["assistant-server"],
        dev_deps: &[],
    },
];

const AGGREGATE_AGENTS: &[&str] = &[
    "crates/AGENTS.md",
    "ui/AGENTS.md",
    "ui/src/AGENTS.md",
    "ui/unit/AGENTS.md",
    "ui/test/AGENTS.md",
];

const LEAF_AGENTS_PARENTS: &[&str] = &["crates", "ui/src", "ui/unit", "ui/test"];

const FORBIDDEN_FILE_EXTS: &[&str] = &[
    "rs", "ts", "tsx", "js", "mjs", "cjs", "css", "json", "html", "md", "toml", "lock", "yaml",
    "yml", "ps1", "sh",
];

fn main() -> ExitCode {
    let root = workspace_root();
    if let Err(errors) = verify_repo(&root) {
        for err in errors {
            eprintln!("error: {err}");
        }
        return ExitCode::from(1);
    }
    ExitCode::SUCCESS
}

pub(crate) fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("crates/build-xtask lives two levels under workspace root")
        .to_path_buf()
}

pub(crate) fn verify_repo(root: &Path) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    let crate_dirs = collect_subdirs(&root.join("crates"), "crates", &mut errors);
    check_crate_manifests(&crate_dirs, &mut errors);
    check_runvil_core_and_lockfile(root, &crate_dirs, &mut errors);
    check_crate_invariants(&crate_dirs, &mut errors);
    check_ui_sources(root, &mut errors);
    check_agents_files(root, &mut errors);
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

fn collect_subdirs(dir: &Path, label: &str, errors: &mut Vec<String>) -> Vec<(String, PathBuf)> {
    let Ok(entries) = fs::read_dir(dir) else {
        errors.push(format!("{label}: missing directory"));
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            out.push((name, entry.path()));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    if out.is_empty() {
        errors.push(format!("{label}: expected at least one subdirectory"));
    }
    out
}

fn check_crate_manifests(crate_dirs: &[(String, PathBuf)], errors: &mut Vec<String>) {
    let workspace_names: BTreeSet<&str> = CRATE_RULES.iter().map(|r| r.name).collect();
    let mut seen_crates = BTreeSet::new();
    let mut graph: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();

    for (dir_name, dir_path) in crate_dirs {
        seen_crates.insert(dir_name.as_str());
        let Some(rule) = CRATE_RULES.iter().find(|r| r.name == dir_name) else {
            errors.push(format!(
                "crates/{dir_name}: unregistered crate; add its tier rule in build-xtask"
            ));
            continue;
        };
        let manifest_path = dir_path.join("Cargo.toml");
        let Some(table) = parse_toml_file(
            &manifest_path,
            &format!("crates/{dir_name}/Cargo.toml"),
            errors,
        ) else {
            continue;
        };
        verify_single_crate_manifest(dir_name, rule, &table, &workspace_names, &mut graph, errors);
    }

    for rule in CRATE_RULES {
        if !seen_crates.contains(rule.name) {
            errors.push(format!(
                "crates/{}: expected workspace crate is missing",
                rule.name
            ));
        }
    }
    check_acyclic(&graph, errors);
}

fn verify_single_crate_manifest(
    dir_name: &str,
    rule: &CrateRule,
    table: &toml::Table,
    workspace_names: &BTreeSet<&str>,
    graph: &mut BTreeMap<String, BTreeSet<String>>,
    errors: &mut Vec<String>,
) {
    let pkg_name = table
        .get("package")
        .and_then(toml::Value::as_table)
        .and_then(|p| p.get("name"))
        .and_then(toml::Value::as_str);
    if pkg_name != Some(dir_name) {
        errors.push(format!(
            "crates/{dir_name}/Cargo.toml: package.name {pkg_name:?} must match directory name"
        ));
    }
    let lints_ws = table
        .get("lints")
        .and_then(toml::Value::as_table)
        .and_then(|l| l.get("workspace"))
        .and_then(toml::Value::as_bool);
    if lints_ws != Some(true) {
        errors.push(format!(
            "crates/{dir_name}/Cargo.toml: missing `[lints] workspace = true`"
        ));
    }

    for dep in extract_all_deps(table) {
        check_dep_edge(dir_name, rule, &dep, workspace_names, graph, errors);
    }
}

struct DepSpec {
    pkg: String,
    kind: DepKind,
    section: String,
    value: toml::Value,
}

fn extract_all_deps(table: &toml::Table) -> Vec<DepSpec> {
    let mut out = Vec::new();
    for (section, kind) in [
        ("dependencies", DepKind::Normal),
        ("dev-dependencies", DepKind::Dev),
        ("build-dependencies", DepKind::Build),
    ] {
        if let Some(sub) = table.get(section).and_then(toml::Value::as_table) {
            push_deps_from_table(sub, kind, section, &mut out);
        }
    }
    if let Some(targets) = table.get("target").and_then(toml::Value::as_table) {
        for (cfg, cfg_val) in targets {
            let Some(cfg_table) = cfg_val.as_table() else {
                continue;
            };
            for (section, kind) in [
                ("dependencies", DepKind::Normal),
                ("dev-dependencies", DepKind::Dev),
                ("build-dependencies", DepKind::Build),
            ] {
                if let Some(sub) = cfg_table.get(section).and_then(toml::Value::as_table) {
                    let label = format!("target.{cfg}.{section}");
                    push_deps_from_table(sub, kind, &label, &mut out);
                }
            }
        }
    }
    out
}

fn push_deps_from_table(sub: &toml::Table, kind: DepKind, section: &str, out: &mut Vec<DepSpec>) {
    for (key, value) in sub {
        let pkg = value
            .as_table()
            .and_then(|t| t.get("package"))
            .and_then(toml::Value::as_str)
            .unwrap_or(key)
            .to_owned();
        out.push(DepSpec {
            pkg,
            kind,
            section: section.to_owned(),
            value: value.clone(),
        });
    }
}

fn check_dep_edge(
    crate_name: &str,
    rule: &CrateRule,
    dep: &DepSpec,
    workspace_names: &BTreeSet<&str>,
    graph: &mut BTreeMap<String, BTreeSet<String>>,
    errors: &mut Vec<String>,
) {
    let pkg = dep.pkg.as_str();
    let loc = format!("crates/{crate_name}/Cargo.toml [{}]", dep.section);

    if is_banned_core_pkg(pkg) {
        errors.push(format!(
            "{loc}: prohibited Runvil Engine/Harness dependency `{pkg}`"
        ));
    }
    if crate_name == "build-xtask"
        && (workspace_names.contains(pkg)
            || pkg.starts_with("assistant-")
            || pkg.starts_with("runvil-")
            || pkg.starts_with("plugin-"))
    {
        errors.push(format!(
            "{loc}: build-xtask must stay free of product and Runvil dependency `{pkg}`"
        ));
        return;
    }
    if crate_name != "build-xtask" && pkg == "build-xtask" {
        errors.push(format!(
            "{loc}: product crate must not depend on `build-xtask`"
        ));
        return;
    }

    if workspace_names.contains(pkg) || pkg.starts_with("assistant-") {
        graph
            .entry(crate_name.to_owned())
            .or_default()
            .insert(pkg.to_owned());
        let allowed = match dep.kind {
            DepKind::Normal => rule.normal_deps.contains(&pkg),
            DepKind::Dev => rule.normal_deps.contains(&pkg) || rule.dev_deps.contains(&pkg),
            DepKind::Build => false,
        };
        if !allowed {
            errors.push(format!(
                "{loc}: forbidden workspace dependency `{crate_name}` -> `{pkg}`"
            ));
        }
    }

    if (pkg == "tauri" || pkg.starts_with("tauri-") || pkg == "rfd")
        && crate_name != "runvil-assistant"
    {
        errors.push(format!(
            "{loc}: native window/dialog crate `{pkg}` is restricted to `runvil-assistant`"
        ));
    }

    if pkg == "axum" || pkg.starts_with("axum-") {
        let axum_ok = crate_name == "assistant-server"
            || (crate_name == "assistant-mcp" && dep.kind == DepKind::Dev);
        if !axum_ok {
            errors.push(format!(
                "{loc}: `{pkg}` is restricted to `assistant-server` and `assistant-mcp` dev-dependencies"
            ));
        }
    }
}

fn check_acyclic(graph: &BTreeMap<String, BTreeSet<String>>, errors: &mut Vec<String>) {
    let mut state: BTreeMap<&str, u8> = BTreeMap::new();
    for node in graph.keys() {
        if state.get(node.as_str()).copied().unwrap_or(0) == 0 {
            dfs_cycle(node, graph, &mut state, errors);
        }
    }
}

fn dfs_cycle<'a>(
    node: &'a str,
    graph: &'a BTreeMap<String, BTreeSet<String>>,
    state: &mut BTreeMap<&'a str, u8>,
    errors: &mut Vec<String>,
) {
    state.insert(node, 1);
    if let Some(neighbors) = graph.get(node) {
        for next in neighbors {
            match state.get(next.as_str()).copied().unwrap_or(0) {
                1 => errors.push(format!(
                    "crates: dependency cycle involving `{node}` -> `{next}`"
                )),
                0 => dfs_cycle(next, graph, state, errors),
                _ => {}
            }
        }
    }
    state.insert(node, 2);
}

fn is_banned_core_pkg(name: &str) -> bool {
    name.starts_with("runvil-engine")
        || name.starts_with("runvil-harness")
        || name.starts_with("harness-")
        || name.starts_with("runvil-lua")
}

fn check_runvil_core_and_lockfile(
    root: &Path,
    crate_dirs: &[(String, PathBuf)],
    errors: &mut Vec<String>,
) {
    let mut revisions: BTreeMap<String, Vec<String>> = BTreeMap::new();

    if let Some(root_toml) = parse_toml_file(&root.join("Cargo.toml"), "Cargo.toml", errors)
        && let Some(ws_deps) = root_toml
            .get("workspace")
            .and_then(toml::Value::as_table)
            .and_then(|w| w.get("dependencies"))
            .and_then(toml::Value::as_table)
    {
        for (key, value) in ws_deps {
            let pkg = value
                .as_table()
                .and_then(|t| t.get("package"))
                .and_then(toml::Value::as_str)
                .unwrap_or(key);
            if is_banned_core_pkg(pkg) {
                errors.push(format!(
                    "Cargo.toml [workspace.dependencies]: prohibited package `{pkg}`"
                ));
            }
            inspect_manifest_git_pin(&format!("Cargo.toml:{key}"), value, &mut revisions, errors);
        }
    }

    for (dir_name, dir_path) in crate_dirs {
        if let Some(table) = parse_toml_file(
            &dir_path.join("Cargo.toml"),
            &format!("crates/{dir_name}/Cargo.toml"),
            &mut Vec::new(),
        ) {
            for dep in extract_all_deps(&table) {
                inspect_manifest_git_pin(
                    &format!("crates/{dir_name}/Cargo.toml:{}", dep.pkg),
                    &dep.value,
                    &mut revisions,
                    errors,
                );
            }
        }
    }

    if let Some(lock_toml) = parse_toml_file(&root.join("Cargo.lock"), "Cargo.lock", errors) {
        inspect_lockfile_packages(&lock_toml, &mut revisions, errors);
    }

    if revisions.len() > 1 {
        let summary: Vec<String> = revisions
            .iter()
            .map(|(rev, locs)| format!("{rev} ({})", locs[0]))
            .collect();
        errors.push(format!(
            "runvil-core git dependencies must share one single revision, found: {}",
            summary.join(", ")
        ));
    }
}

fn inspect_manifest_git_pin(
    location: &str,
    value: &toml::Value,
    revisions: &mut BTreeMap<String, Vec<String>>,
    errors: &mut Vec<String>,
) {
    let Some(table) = value.as_table() else {
        return;
    };
    let Some(git) = table.get("git").and_then(toml::Value::as_str) else {
        return;
    };
    if !git.contains("runvil-core") {
        return;
    }
    if table.contains_key("branch") || table.contains_key("tag") {
        errors.push(format!(
            "{location}: runvil-core dependency must pin `rev`, never `branch` or `tag`"
        ));
    }
    match table.get("rev").and_then(toml::Value::as_str) {
        Some(rev) if !rev.trim().is_empty() => {
            revisions
                .entry(rev.to_owned())
                .or_default()
                .push(location.to_owned());
        }
        _ => errors.push(format!(
            "{location}: runvil-core dependency is missing `rev`"
        )),
    }
}

fn inspect_lockfile_packages(
    lock_toml: &toml::Table,
    revisions: &mut BTreeMap<String, Vec<String>>,
    errors: &mut Vec<String>,
) {
    let Some(packages) = lock_toml.get("package").and_then(toml::Value::as_array) else {
        errors.push("Cargo.lock: missing `[[package]]` entries".to_owned());
        return;
    };
    for pkg_val in packages {
        let Some(pkg) = pkg_val.as_table() else {
            continue;
        };
        let Some(name) = pkg.get("name").and_then(toml::Value::as_str) else {
            continue;
        };
        if is_banned_core_pkg(name) {
            errors.push(format!(
                "Cargo.lock: prohibited package `{name}` resolved in dependency graph"
            ));
        }
        let Some(source) = pkg.get("source").and_then(toml::Value::as_str) else {
            continue;
        };
        if !source.contains("runvil-core") {
            continue;
        }
        let Some((_, commit)) = source.rsplit_once('#') else {
            errors.push(format!(
                "Cargo.lock:{name}: malformed git source `{source}`"
            ));
            continue;
        };
        if commit.is_empty() {
            errors.push(format!(
                "Cargo.lock:{name}: empty commit hash in `{source}`"
            ));
            continue;
        }
        if let Some((_, query_and_frag)) = source.split_once("?rev=") {
            let pinned = query_and_frag.split('#').next().unwrap_or("");
            if pinned != commit {
                errors.push(format!(
                    "Cargo.lock:{name}: ?rev={pinned} does not match locked #{commit}"
                ));
            }
        }
        revisions
            .entry(commit.to_owned())
            .or_default()
            .push(format!("Cargo.lock:{name}"));
    }
}

fn check_crate_invariants(crate_dirs: &[(String, PathBuf)], errors: &mut Vec<String>) {
    for (dir_name, dir_path) in crate_dirs {
        let lib_rs = dir_path.join("src/lib.rs");
        let main_rs = dir_path.join("src/main.rs");
        let (root_file, rel_label) = if lib_rs.is_file() {
            (lib_rs, format!("crates/{dir_name}/src/lib.rs"))
        } else if main_rs.is_file() {
            (main_rs, format!("crates/{dir_name}/src/main.rs"))
        } else {
            errors.push(format!(
                "crates/{dir_name}: missing crate root (`src/lib.rs` or `src/main.rs`)"
            ));
            continue;
        };
        let Ok(contents) = fs::read_to_string(&root_file) else {
            errors.push(format!("{rel_label}: unreadable crate root"));
            continue;
        };
        if !contents
            .lines()
            .any(|line| line.trim() == "//! ## Invariants")
        {
            errors.push(format!(
                "{rel_label}: missing `//! ## Invariants` crate-root documentation block"
            ));
        }
    }
}

fn check_ui_sources(root: &Path, errors: &mut Vec<String>) {
    let ui_src = root.join("ui/src");
    if !ui_src.is_dir() {
        errors.push("ui/src: missing directory".to_owned());
        return;
    }
    let mut ts_files = Vec::new();
    collect_ts_files(&ui_src, &mut ts_files);
    ts_files.sort();

    for path in ts_files {
        let Ok(rel) = path.strip_prefix(&ui_src) else {
            continue;
        };
        let rel_slash = rel.to_string_lossy().replace('\\', "/");
        let label = format!("ui/src/{rel_slash}");
        let Ok(source) = fs::read_to_string(&path) else {
            errors.push(format!("{label}: unreadable TypeScript file"));
            continue;
        };
        if rel_slash != "protocol.ts" && !has_valid_scope_header(&source) {
            errors.push(format!(
                "{label}: lines 1-2 must start with `// Scope: <...>` and `// Excludes: <...>`"
            ));
        }
        if !rel_slash.starts_with("shell/") {
            let code_only = strip_js_comments(&source);
            if code_only.contains("@tauri-apps/") {
                errors.push(format!(
                    "{label}: `@tauri-apps/` imports are restricted to `ui/src/shell/`"
                ));
            }
        }
    }
}

fn collect_ts_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_ts_files(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("ts") {
            out.push(path);
        }
    }
}

fn has_valid_scope_header(source: &str) -> bool {
    let mut lines = source.lines();
    let Some(first) = lines.next() else {
        return false;
    };
    let Some(second) = lines.next() else {
        return false;
    };
    first
        .strip_prefix("// Scope: ")
        .is_some_and(|rest| !rest.trim().is_empty())
        && second
            .strip_prefix("// Excludes: ")
            .is_some_and(|rest| !rest.trim().is_empty())
}

fn strip_js_comments(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = String::with_capacity(source.len());
    let mut idx = 0;
    let mut quote: Option<u8> = None;

    while idx < bytes.len() {
        let b = bytes[idx];
        if let Some(q) = quote {
            out.push(char::from(b));
            if b == b'\\' && idx + 1 < bytes.len() {
                out.push(char::from(bytes[idx + 1]));
                idx += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            idx += 1;
            continue;
        }
        if matches!(b, b'"' | b'\'' | b'`') {
            quote = Some(b);
            out.push(char::from(b));
            idx += 1;
            continue;
        }
        if b == b'/' && idx + 1 < bytes.len() && bytes[idx + 1] == b'/' {
            idx += 2;
            while idx < bytes.len() && bytes[idx] != b'\n' {
                idx += 1;
            }
            continue;
        }
        if b == b'/' && idx + 1 < bytes.len() && bytes[idx + 1] == b'*' {
            idx += 2;
            while idx + 1 < bytes.len() && !(bytes[idx] == b'*' && bytes[idx + 1] == b'/') {
                idx += 1;
            }
            idx = (idx + 2).min(bytes.len());
            out.push(' ');
            continue;
        }
        out.push(char::from(b));
        idx += 1;
    }
    out
}

fn check_agents_files(root: &Path, errors: &mut Vec<String>) {
    check_root_agents(root, errors);
    for rel in AGGREGATE_AGENTS {
        check_aggregate_agents(&root.join(rel), rel, errors);
    }
    for parent in LEAF_AGENTS_PARENTS {
        for (dir_name, dir_path) in collect_subdirs(&root.join(parent), parent, errors) {
            let label = format!("{parent}/{dir_name}/AGENTS.md");
            check_leaf_agents(&dir_path.join("AGENTS.md"), &dir_name, &label, errors);
        }
    }
}

fn check_root_agents(root: &Path, errors: &mut Vec<String>) {
    let Ok(raw) = fs::read_to_string(root.join("AGENTS.md")) else {
        errors.push("AGENTS.md: missing root AGENTS.md".to_owned());
        return;
    };
    let text = raw.replace("\r\n", "\n");
    if text
        .lines()
        .next()
        .and_then(|l| l.strip_prefix("# "))
        .is_none_or(|title| title.trim().is_empty())
    {
        errors.push("AGENTS.md: line 1 must start with `# <Title>`".to_owned());
    }
    check_common_markdown_hygiene(&text, "AGENTS.md", errors);
}

fn check_aggregate_agents(path: &Path, label: &str, errors: &mut Vec<String>) {
    let Ok(raw) = fs::read_to_string(path) else {
        errors.push(format!("{label}: missing aggregate AGENTS.md"));
        return;
    };
    let text = raw.replace("\r\n", "\n");
    check_common_markdown_hygiene(&text, label, errors);

    let Some((first_line, after_title)) = text.split_once("\n\n") else {
        errors.push(format!(
            "{label}: must start with `# <Family>` followed by a blank line and summary paragraph"
        ));
        return;
    };
    if first_line
        .strip_prefix("# ")
        .is_none_or(|title| title.trim().is_empty())
    {
        errors.push(format!("{label}: line 1 must be `# <Family>`"));
    }

    let summary = after_title.split("\n\n").next().unwrap_or("").trim();
    if summary.is_empty() || is_non_prose_block(summary) {
        errors.push(format!(
            "{label}: opening block under `# <Family>` must be a plain prose paragraph"
        ));
        return;
    }
    let words = summary.split_whitespace().count();
    if words >= 80 {
        errors.push(format!(
            "{label}: opening summary paragraph has {words} words (must be under 80)"
        ));
    }
    let prose_without_fences = strip_fenced_blocks(&text);
    for leaked in find_filename_leaks(&prose_without_fences) {
        errors.push(format!(
            "{label}: stale-proof aggregate AGENTS.md must not name specific file `{leaked}`"
        ));
    }
}

fn check_leaf_agents(path: &Path, dir_name: &str, label: &str, errors: &mut Vec<String>) {
    let Ok(raw) = fs::read_to_string(path) else {
        errors.push(format!("{label}: missing leaf AGENTS.md"));
        return;
    };
    let text = raw.replace("\r\n", "\n");
    check_common_markdown_hygiene(&text, label, errors);

    let expected_header = format!("# {dir_name}\n\n");
    let Some(rest) = text.strip_prefix(&expected_header) else {
        errors.push(format!(
            "{label}: must start with `# {dir_name}` followed by one blank line"
        ));
        return;
    };
    let body = rest.trim_end_matches('\n');
    if body.is_empty() {
        errors.push(format!("{label}: missing paragraph body"));
        return;
    }
    if body.contains("\n\n") || is_non_prose_block(body) {
        errors.push(format!(
            "{label}: leaf AGENTS.md must contain exactly one plain prose paragraph"
        ));
    }
    let words = body.split_whitespace().count();
    if words >= 80 {
        errors.push(format!(
            "{label}: paragraph has {words} words (must be under 80)"
        ));
    }
    for leaked in find_filename_leaks(body) {
        errors.push(format!(
            "{label}: leaf AGENTS.md must stay stale-proof and omit filename `{leaked}`"
        ));
    }
}

fn is_non_prose_block(block: &str) -> bool {
    block.lines().any(|line| {
        let trimmed = line.trim_start();
        trimmed.starts_with('#')
            || trimmed.starts_with("- ")
            || trimmed.starts_with("* ")
            || trimmed.starts_with("```")
            || trimmed.starts_with("1. ")
    })
}

fn check_common_markdown_hygiene(text: &str, label: &str, errors: &mut Vec<String>) {
    if text.contains('\u{2014}') {
        errors.push(format!("{label}: contains forbidden em-dash"));
    }
    let lower = text.to_ascii_lowercase();
    if lower.contains("c:\\users") || lower.contains("c:/users") {
        errors.push(format!("{label}: contains forbidden workstation path"));
    }
    let prose = strip_code_spans_and_fences(text);
    for (idx, line) in prose.lines().enumerate() {
        let trimmed = line.trim();
        let is_table_divider = trimmed.starts_with('|')
            && trimmed.ends_with('|')
            && trimmed.chars().all(|c| matches!(c, '|' | '-' | ':' | ' '));
        if !is_table_divider && line.contains("--") {
            errors.push(format!(
                "{label}:{}: contains double-dash `--` in prose",
                idx + 1
            ));
        }
    }
}

fn strip_fenced_blocks(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_fence = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") {
            in_fence = !in_fence;
            continue;
        }
        if !in_fence {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

fn strip_code_spans_and_fences(text: &str) -> String {
    let without_fences = strip_fenced_blocks(text);
    let mut out = String::with_capacity(without_fences.len());
    let mut in_code = false;
    for ch in without_fences.chars() {
        if ch == '`' {
            in_code = !in_code;
            continue;
        }
        if !in_code || ch == '\n' {
            out.push(ch);
        }
    }
    out
}

fn find_filename_leaks(text: &str) -> Vec<String> {
    let mut leaks = Vec::new();
    let punct = [
        '(', ')', '[', ']', '{', '}', '"', '\'', '`', ',', ';', ':', '!', '?', '.',
    ];
    for raw_token in text.split_whitespace() {
        let cleaned = raw_token.trim_matches(&punct[..]);
        for segment in cleaned.split(['/', '\\']) {
            let seg = segment.trim_matches(&punct[..]);
            let Some((stem, ext)) = seg.rsplit_once('.') else {
                continue;
            };
            if stem.is_empty()
                || !stem.chars().any(|c| c.is_ascii_alphanumeric())
                || !stem
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '*'))
            {
                continue;
            }
            let ext_lower = ext.to_ascii_lowercase();
            if FORBIDDEN_FILE_EXTS.contains(&ext_lower.as_str()) {
                leaks.push(seg.to_owned());
            }
        }
    }
    leaks
}

fn parse_toml_file(path: &Path, label: &str, errors: &mut Vec<String>) -> Option<toml::Table> {
    let Ok(raw) = fs::read_to_string(path) else {
        errors.push(format!("{label}: missing or unreadable file"));
        return None;
    };
    match toml::from_str::<toml::Table>(&raw) {
        Ok(table) => Some(table),
        Err(err) => {
            errors.push(format!("{label}: invalid TOML: {err}"));
            None
        }
    }
}
