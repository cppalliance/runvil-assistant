//! The wire contract for the embedded chat client.

use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(super) struct Hello {
    pub(super) token: String,
    pub(super) recover: Option<TurnKey>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(super) struct TurnKey {
    pub(super) thread: String,
    pub(super) id: String,
}

#[derive(Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct Reply {
    pub(super) id: String,
    pub(super) text: String,
    pub(super) partial: bool,
    pub(super) tokens: Option<u32>,
    pub(super) window: Option<u32>,
}

#[derive(Clone, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(super) struct Draft {
    pub(super) text: String,
    pub(super) model: String,
    pub(super) title: Option<String>,
    pub(super) effort: Option<String>,
    pub(super) project: Option<String>,
    #[serde(default)]
    pub(super) pinned: bool,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct Appearance {
    pub(super) light: bool,
    pub(super) hide_pinned: bool,
    pub(super) hide_projects: bool,
    pub(super) pinned_projects: Vec<String>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub(super) struct Drafts {
    pub(super) items: Vec<Draft>,
    pub(super) selected: Option<u32>,
    #[serde(default)]
    pub(super) appearance: Appearance,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct Project {
    pub(super) id: String,
    pub(super) name: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Attachment {
    Text { name: String, text: String },
    ToolFile { name: String, text: String },
    Image { data: String },
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Command {
    Inspect {
        model: String,
    },
    Browse {
        id: String,
        provider: String,
    },
    CancelBrowse,
    FindFiles {
        id: String,
        project: String,
        query: String,
    },
    CancelFindFiles,
    AddProject,
    RenameProject {
        id: String,
        name: String,
    },
    RemoveProject {
        id: String,
    },
    Remember {
        drafts: Drafts,
    },
    Delete {
        thread: String,
    },
    Ask {
        thread: String,
        project: Option<String>,
        id: String,
        model: String,
        effort: Option<String>,
        prompt: String,
        #[serde(default)]
        quotes: Vec<String>,
        #[serde(default)]
        files: Vec<Attachment>,
    },
    Decide {
        id: String,
        step: u32,
        allow: bool,
    },
    Stop {
        id: String,
    },
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(super) enum Outcome {
    Completed,
    Failed,
    Declined,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Event {
    FileMatches {
        id: String,
        paths: Option<Vec<String>>,
    },
    Levels {
        model: String,
        levels: Vec<String>,
    },
    ProjectPicked {
        project: Option<Project>,
        failed: bool,
    },
    ProjectRenamed {
        project: Option<Project>,
    },
    ProjectRemoved {
        id: String,
        removed: bool,
    },
    Ready {
        recovered: Option<Reply>,
        projects: Vec<Project>,
        drafts: Option<Drafts>,
        unsaved: bool,
        providers: Vec<String>,
        models: std::collections::BTreeMap<String, String>,
    },
    Catalog {
        id: String,
        models: Option<std::collections::BTreeMap<String, Option<u32>>>,
    },
    Storage {
        unsaved: bool,
    },
    Deletion {
        thread: String,
        removed: bool,
    },
    Review {
        id: String,
        step: u32,
        command: String,
        directory: String,
        #[serde(rename = "timeoutMs")]
        timeout_ms: u32,
    },
    Passages {
        id: String,
        step: u32,
        path: String,
        query: String,
    },
    Grep {
        id: String,
        step: u32,
        project: Option<String>,
        path: String,
        pattern: String,
        options: Vec<String>,
    },
    Glob {
        id: String,
        step: u32,
        project: String,
        path: String,
        pattern: String,
    },
    ListDir {
        id: String,
        step: u32,
        project: String,
        path: String,
        ignore: Vec<String>,
    },
    Read {
        id: String,
        step: u32,
        project: Option<String>,
        path: String,
        offset: Option<i32>,
        limit: Option<u32>,
    },
    Blocked {
        id: String,
        step: u32,
        reason: String,
    },
    Output {
        id: String,
        step: u32,
        outcome: Outcome,
        exit: Option<i32>,
        text: String,
    },
    Update {
        id: String,
        text: String,
    },
    Preview {
        id: String,
        text: String,
    },
    Answer(Reply),
    Failed {
        id: String,
        message: String,
    },
    Stopped {
        id: String,
    },
}

#[cfg(test)]
mod tests {
    use ts_rs::TS as _;

    use super::*;

    #[test]
    fn frontend_contract_is_current() {
        let mut source = String::from("// Generated from assistant-server/src/protocol.rs.\n");
        for declaration in [
            TurnKey::decl(),
            Hello::decl(),
            Reply::decl(),
            Outcome::decl(),
            Project::decl(),
            Appearance::decl(),
            Draft::decl(),
            Drafts::decl(),
            Attachment::decl(),
            Command::decl(),
            Event::decl(),
        ] {
            source.push_str("export ");
            source.push_str(&declaration);
            source.push('\n');
        }
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/src/protocol.ts");
        if std::env::var_os("UPDATE_ASSISTANT_TYPES").is_some() {
            std::fs::write(path, &source).unwrap();
        }
        assert_eq!(
            std::fs::read_to_string(path)
                .unwrap_or_default()
                .replace("\r\n", "\n"),
            source,
            "set UPDATE_ASSISTANT_TYPES=1 and rerun this test to regenerate"
        );
    }
}
