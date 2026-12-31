//! Unit tests verifying both the live repository and negative violations.

use std::fs;
use std::path::Path;

use tempfile::TempDir;

use super::{CRATE_RULES, verify_repo, workspace_root};

const PINNED_REV: &str = "b86575a45b9046b945db0d54d056410f3070290b";

fn write_file(root: &Path, rel: &str, contents: &str) {
    let full = root.join(rel);
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).expect("create parent directories");
    }
    fs::write(full, contents).expect("write fixture file");
}

fn build_valid_fixture_repo() -> TempDir {
    let temp = TempDir::new().expect("create temp dir");
    let root = temp.path();

    write_file(
        root,
        "Cargo.toml",
        &format!(
            r#"[workspace]
members = ["crates/*"]
resolver = "3"

[workspace.dependencies]
runvil-host = {{ git = "https://github.com/vinniefalco/runvil-core", rev = "{PINNED_REV}", version = "0.3.0" }}
runvil-types = {{ git = "https://github.com/vinniefalco/runvil-core", rev = "{PINNED_REV}", version = "0.3.0" }}
axum = "0.8"
tauri = "2.11"
rfd = "0.16"
toml = "1"
"#
        ),
    );

    write_file(
        root,
        "Cargo.lock",
        &format!(
            r#"version = 4

[[package]]
name = "runvil-host"
version = "0.3.0"
source = "git+https://github.com/vinniefalco/runvil-core?rev={PINNED_REV}#{PINNED_REV}"

[[package]]
name = "runvil-types"
version = "0.3.0"
source = "git+https://github.com/vinniefalco/runvil-core?rev={PINNED_REV}#{PINNED_REV}"
"#
        ),
    );

    write_file(
        root,
        "AGENTS.md",
        "# Runvil Assistant\n\n- Keep all code inside `crates/` or `ui/`.\n",
    );

    for (rel, title) in [
        ("crates/AGENTS.md", "Assistant Crates"),
        ("ui/AGENTS.md", "Assistant UI"),
        ("ui/src/AGENTS.md", "Client Source"),
        ("ui/unit/AGENTS.md", "Client Unit Tests"),
        ("ui/test/AGENTS.md", "Client Integration Tests"),
    ] {
        write_file(
            root,
            rel,
            &format!(
                "# {title}\n\nChildren share one clear family contract. Domain slices belong in subdirectories while shared entry points stay at this root and cross-tree concerns live in sibling directories to keep boundaries decoupled.\n\n- Keep ownership explicit.\n"
            ),
        );
    }

    for rule in CRATE_RULES {
        let name = rule.name;
        write_file(
            root,
            &format!("crates/{name}/Cargo.toml"),
            &format!(
                "[package]\nname = \"{name}\"\nversion = \"0.1.0\"\npublish = false\n\n[lints]\nworkspace = true\n"
            ),
        );
        let entry = if matches!(name, "runvil-assistant" | "build-xtask") {
            "src/main.rs"
        } else {
            "src/lib.rs"
        };
        write_file(
            root,
            &format!("crates/{name}/{entry}"),
            "//! Summary.\n//!\n//! ## Invariants\n//!\n//! - Guaranteed.\n",
        );
        write_file(
            root,
            &format!("crates/{name}/AGENTS.md"),
            &format!(
                "# {name}\n\nOwns one focused crate responsibility. It refuses to own sibling responsibilities or upward dependencies. Callers rely on explicit invariants at every boundary.\n"
            ),
        );
    }

    for area in ["shell", "chats"] {
        write_file(
            root,
            &format!("ui/src/{area}/AGENTS.md"),
            &format!(
                "# {area}\n\nOwns client {area} state and view updates. It refuses to own unrelated areas or server state. Transitions remain deterministic in memory.\n"
            ),
        );
        write_file(
            root,
            &format!("ui/unit/{area}/AGENTS.md"),
            &format!(
                "# {area}\n\nTests client {area} state transitions in memory. It refuses to depend on browser windows or live servers. Timers and stubs stay deterministic.\n"
            ),
        );
        write_file(
            root,
            &format!("ui/test/{area}/AGENTS.md"),
            &format!(
                "# {area}\n\nVerifies end-to-end {area} behavior in a real window. It refuses to duplicate pure unit checks. Disposable profiles isolate every run.\n"
            ),
        );
    }

    write_file(
        root,
        "ui/src/protocol.ts",
        "// Generated wire types.\nexport type Id = string;\n",
    );
    write_file(
        root,
        "ui/src/app.ts",
        "// Scope: Top-level client wiring.\n// Excludes: Feature state machines.\nexport const ready = true;\n",
    );
    write_file(
        root,
        "ui/src/shell/bridge.ts",
        "// Scope: Native desktop bridge.\n// Excludes: Host conversation state.\nimport { isTauri } from \"@tauri-apps/api/core\";\nexport const native = isTauri;\n",
    );
    write_file(
        root,
        "ui/src/chats/list.ts",
        "// Scope: Sidebar chat list state.\n// Excludes: Native shell dialogs such as @tauri-apps/ plugins and ./list.css rules.\nexport const count = 0;\n",
    );
    write_file(
        root,
        "ui/src/app.css",
        "@layer reset, theme, shell, chat;\n\n@import url(\"./shell/chrome.css\");\n@import url(\"./chats/list.css\");\n",
    );
    write_file(
        root,
        "ui/src/shell/chrome.css",
        "@layer shell {\n  header { display: flex; }\n}\n",
    );
    write_file(
        root,
        "ui/src/chats/list.css",
        "@layer shell {\n  nav { display: flex; }\n}\n",
    );

    temp
}

#[test]
fn live_repository_passes_all_checks() {
    let root = workspace_root();
    if let Err(errors) = verify_repo(&root) {
        panic!(
            "live repository failed build-xtask checks:\n{}",
            errors.join("\n")
        );
    }
}

#[test]
fn valid_synthetic_fixture_passes() {
    let temp = build_valid_fixture_repo();
    assert_eq!(verify_repo(temp.path()), Ok(()));
}

#[test]
fn rejects_forbidden_crate_dag_edges_across_normal_dev_build_and_target() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "crates/assistant-protocol/Cargo.toml",
        r#"[package]
name = "assistant-protocol"
version = "0.1.0"

[dependencies]
assistant-chat = { workspace = true }

[lints]
workspace = true
"#,
    );
    let errs = verify_repo(temp.path()).expect_err("upward normal edge must fail");
    assert!(
        errs.iter().any(|e| e
            .contains("forbidden workspace dependency `assistant-protocol` -> `assistant-chat`")),
        "unexpected errors: {errs:?}"
    );

    let temp_target = build_valid_fixture_repo();
    write_file(
        temp_target.path(),
        "crates/runvil-assistant/Cargo.toml",
        r#"[package]
name = "runvil-assistant"
version = "0.1.0"

[target.'cfg(windows)'.dependencies]
assistant-threads = { workspace = true }

[lints]
workspace = true
"#,
    );
    let errs = verify_repo(temp_target.path()).expect_err("target-specific bypass must fail");
    assert!(
        errs.iter().any(|e| e
            .contains("forbidden workspace dependency `runvil-assistant` -> `assistant-threads`")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_banned_tauri_rfd_and_axum_placements() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "crates/assistant-server/Cargo.toml",
        r#"[package]
name = "assistant-server"
version = "0.1.0"

[dependencies]
rfd = { workspace = true }

[lints]
workspace = true
"#,
    );
    write_file(
        temp.path(),
        "crates/assistant-mcp/Cargo.toml",
        r#"[package]
name = "assistant-mcp"
version = "0.1.0"

[dependencies]
axum = { workspace = true }

[lints]
workspace = true
"#,
    );
    let errs =
        verify_repo(temp.path()).expect_err("rfd in server and normal axum in mcp must fail");
    assert!(
        errs.iter()
            .any(|e| e
                .contains("native window/dialog crate `rfd` is restricted to `runvil-assistant`")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter().any(|e| e.contains(
            "`axum` is restricted to `assistant-server` and `assistant-mcp` dev-dependencies"
        )),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_build_xtask_coupling_in_either_direction() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "crates/build-xtask/Cargo.toml",
        r#"[package]
name = "build-xtask"
version = "0.1.0"

[dependencies]
assistant-protocol = { workspace = true }

[lints]
workspace = true
"#,
    );
    write_file(
        temp.path(),
        "crates/assistant-project/Cargo.toml",
        r#"[package]
name = "assistant-project"
version = "0.1.0"

[dev-dependencies]
build-xtask = { workspace = true }

[lints]
workspace = true
"#,
    );
    let errs = verify_repo(temp.path()).expect_err("xtask coupling must fail");
    assert!(
        errs.iter()
            .any(|e| e.contains("build-xtask must stay free of product and Runvil dependency")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("product crate must not depend on `build-xtask`")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_banned_engine_or_harness_packages_and_mismatched_core_revs() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "Cargo.lock",
        &format!(
            r#"version = 4

[[package]]
name = "runvil-host"
version = "0.3.0"
source = "git+https://github.com/vinniefalco/runvil-core?rev={PINNED_REV}#{PINNED_REV}"

[[package]]
name = "runvil-engine"
version = "0.3.0"
source = "git+https://github.com/vinniefalco/runvil-core?rev=deadbeef#deadbeef"

[[package]]
name = "harness-runner"
version = "0.1.0"
"#
        ),
    );
    let errs = verify_repo(temp.path()).expect_err("engine/harness and mismatched rev must fail");
    assert!(
        errs.iter()
            .any(|e| e.contains("Cargo.lock: prohibited package `runvil-engine`")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("Cargo.lock: prohibited package `harness-runner`")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("runvil-core git dependencies must share one single revision")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_missing_crate_invariants_marker() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "crates/assistant-chat/src/lib.rs",
        "//! Summary without the required invariants section.\n",
    );
    let errs = verify_repo(temp.path()).expect_err("missing Invariants must fail");
    assert!(
        errs.iter()
            .any(|e| e.contains("crates/assistant-chat/src/lib.rs: missing `//! ## Invariants`")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_missing_ts_scope_header_and_tauri_imports_outside_shell() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "ui/src/chats/bad-header.ts",
        "export const missingHeader = 1;\n",
    );
    write_file(
        temp.path(),
        "ui/src/chats/bad-tauri.ts",
        "// Scope: Illegal native import.\n// Excludes: Nothing.\nexport const load = () => import(\"@tauri-apps/api/window\");\n",
    );
    let errs = verify_repo(temp.path())
        .expect_err("missing TS scope and non-shell Tauri import must fail");
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/src/chats/bad-header.ts: lines 1-2 must start with")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/chats/bad-tauri.ts: `@tauri-apps/` imports are restricted to `ui/src/shell/`"
        )),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_leaf_agents_budget_paragraph_and_filename_violations() {
    let temp = build_valid_fixture_repo();
    let over_80_words = std::iter::repeat_n("word", 80)
        .collect::<Vec<_>>()
        .join(" ");
    write_file(
        temp.path(),
        "crates/assistant-input/AGENTS.md",
        &format!("# assistant-input\n\n{over_80_words}.\n"),
    );
    write_file(
        temp.path(),
        "ui/src/chats/AGENTS.md",
        "# chats\n\nFirst paragraph.\n\nSecond paragraph is forbidden in leaf files.\n",
    );
    write_file(
        temp.path(),
        "ui/unit/chats/AGENTS.md",
        "# chats\n\nTests chat list logic defined in foo.ts and bar.rs in memory.\n",
    );

    let errs = verify_repo(temp.path()).expect_err("leaf AGENTS violations must fail");
    assert!(
        errs.iter()
            .any(|e| e.contains("crates/assistant-input/AGENTS.md: paragraph has 80 words")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/chats/AGENTS.md: leaf AGENTS.md must contain exactly one plain prose paragraph"
        )),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/unit/chats/AGENTS.md: leaf AGENTS.md must stay stale-proof and omit filename `foo.ts`")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/unit/chats/AGENTS.md: leaf AGENTS.md must stay stale-proof and omit filename `bar.rs`")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_aggregate_over_budget_em_dash_and_workstation_paths() {
    let temp = build_valid_fixture_repo();
    let over_80_words = std::iter::repeat_n("summary", 82)
        .collect::<Vec<_>>()
        .join(" ");
    write_file(
        temp.path(),
        "crates/AGENTS.md",
        &format!("# Assistant Crates\n\n{over_80_words}.\n\n- Family rule.\n"),
    );
    write_file(
        temp.path(),
        "AGENTS.md",
        "# Runvil Assistant\n\n- Avoid em-dashes \u{2014} and C:\\Users\\alice\\repo paths.\n",
    );
    let errs =
        verify_repo(temp.path()).expect_err("aggregate budget and hygiene violations must fail");
    assert!(
        errs.iter()
            .any(|e| e.contains("crates/AGENTS.md: opening summary paragraph has 82 words")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("AGENTS.md: contains forbidden em-dash")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("AGENTS.md: contains forbidden workstation path")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_orphan_stylesheets_extra_root_css_and_ts_css_imports() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "ui/src/chats/orphan.css",
        "@layer chat {\n  .orphan { display: block; }\n}\n",
    );
    write_file(
        temp.path(),
        "ui/src/extra.css",
        "@layer chat {\n  .extra { display: block; }\n}\n",
    );
    write_file(
        temp.path(),
        "ui/src/chats/list.css",
        "@import url(\"./orphan.css\");\n@layer shell {\n  nav { display: flex; }\n}\n",
    );
    write_file(
        temp.path(),
        "ui/src/chats/static-css.ts",
        "// Scope: Illegal static CSS import.\n// Excludes: Nothing.\nimport \"./foo.css\";\nexport const x = 1;\n",
    );
    write_file(
        temp.path(),
        "ui/src/shell/dynamic-css.ts",
        "// Scope: Illegal dynamic CSS import.\n// Excludes: Nothing.\nexport const loadCss = () => import(\"./chrome.css\");\n",
    );

    let errs = verify_repo(temp.path())
        .expect_err("orphan CSS, root CSS, nested @import, and TS CSS imports must fail");
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/chats/orphan.css: orphan stylesheet is not `@import`ed in `ui/src/app.css`"
        )),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/src/extra.css: extra root `.css` file is forbidden")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e
                .contains("ui/src/chats/list.css: feature stylesheets must not contain `@import`")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/chats/static-css.ts: TypeScript files must not import `.css` stylesheets"
        )),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/shell/dynamic-css.ts: TypeScript files must not import `.css` stylesheets"
        )),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn handles_unquoted_and_quoted_multibyte_utf8_in_css_and_ts_without_panicking() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "ui/src/app.css",
        "/* ❞ ✓ 𐍈 — root header */\n@layer reset, theme, shell, chat;\n\n@import url(\"./shell/chrome.css\");\n@import url(\"./chats/list.css\");\n\n@layer theme {\n  :root {\n    --glyph-❞: ❞;\n    --label-café: \"✓ ❞ 𐍈\";\n  }\n}\n",
    );
    write_file(
        temp.path(),
        "ui/src/chats/list.css",
        "/* ❞ multi-byte comment\n   across lines ✓ */\n@layer chat {\n  .quote-❞[data-mark=❞]::before {\n    --raw-glyph: ❞;\n    content: \"❞ ✓ \\❞\";\n  }\n}\n",
    );
    write_file(
        temp.path(),
        "ui/src/chats/list.ts",
        "// Scope: Sidebar chat list state with ✓ UTF-8.\n// Excludes: Native shell dialogs.\n/* ❞ block comment\n   with import \"./ignored.css\" inside */\n// line comment 𐍈 import \"./ignored.css\"\nexport const café_𐍈 = \"❞ — ./not-imported.css \\❞\";\n",
    );
    assert_eq!(verify_repo(temp.path()), Ok(()));

    write_file(
        temp.path(),
        "ui/src/app.css",
        "@layer reset, theme, shell, chat;\n@import ❞❞;\n",
    );
    let errs = verify_repo(temp.path()).expect_err("malformed UTF-8 @import must fail cleanly");
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/src/app.css: unsupported `@import` syntax")),
        "unexpected errors: {errs:?}"
    );
}

#[test]
fn rejects_unlayered_css_rules_and_nested_area_css_paths() {
    let temp = build_valid_fixture_repo();
    write_file(
        temp.path(),
        "ui/src/chats/list.css",
        "body { color: red; }\n",
    );
    write_file(
        temp.path(),
        "ui/src/chats/sub/foo.css",
        "@layer chat {\n  .nested { color: blue; }\n}\n",
    );
    write_file(
        temp.path(),
        "ui/src/app.css",
        "@layer reset, theme, shell, chat;\n@import url(\"./shell/chrome.css\");\n@import url(\"./chats/list.css\");\n@import url(\"./chats/sub/foo.css\");\nbody { margin: 0; }\n",
    );

    let errs =
        verify_repo(temp.path()).expect_err("unlayered rules and nested area CSS paths must fail");
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/chats/list.css: unlayered or invalid top-level CSS statement `body`"
        )),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/src/chats/sub/foo.css: nested `.css` path is forbidden")),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter().any(|e| e.contains(
            "ui/src/app.css: invalid `@import` path `./chats/sub/foo.css`; expected `./<area>/<file>.css`"
        )),
        "unexpected errors: {errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("ui/src/app.css: invalid top-level CSS statement `body`")),
        "unexpected errors: {errs:?}"
    );
}
