//! One installation, independent chat executions; Packs retain their own run.
use runvil_host::plugin::Pack;
use runvil_host::{AttachedPlugins, HostResources, PluginSet};
use runvil_plugin_sdk::entry;
use runvil_tools::OfferMode;
use runvil_types::{PackId, ToolId};
use std::sync::{Arc, LazyLock};
use tokio::sync::{Mutex, OnceCell};
const UNAVAILABLE: &str = "Runvil plugins unavailable.";
static LOCAL: LazyLock<AttachedPlugins> = LazyLock::new(|| {
    let (set, _) = PluginSet::builder()
        .with_plugin(entry::<plugin_std::Std>)
        .with_plugin(entry::<plugin_web::Web>)
        .with_plugin(entry::<plugin_terminal::Terminal>)
        .build();
    set.attach()
});
pub(super) fn installed_sets() -> [&'static PluginSet; 2] {
    [LOCAL.plugin_set(), assistant_mcp::plugin_set()]
}
pub(super) type Resources = fn() -> Result<String, &'static str>;
#[expect(
    clippy::unnecessary_wraps,
    reason = "same resource-provider signature as fallible settings sources"
)]
fn empty_resources() -> Result<String, &'static str> {
    Ok("{}".into())
}
// Installation chooses the resources supplied to a pack. Dispatch never
// interprets tool names, arguments, permission policy or result text.
fn web_resources() -> Result<String, &'static str> {
    let settings = runvil_host::keys::KeyStore::open_default()
        .resolve()
        .map_err(|_| "Web settings unavailable.")?;
    let Some(endpoint) = settings.brave() else {
        return empty_resources();
    };
    let Some(key) = endpoint.key.clone() else {
        return empty_resources();
    };
    let resource = runvil_host::client::WebSearchResource::brave(key)
        .with_base_url(endpoint.base_url.url())
        .map_err(|_| "Web settings unavailable.")?;
    Ok(serde_json::json!({ runvil_host::client::WEB_SEARCH_RESOURCE: resource }).to_string())
}
pub(super) struct Handler {
    pub pack: Arc<dyn Pack>,
    pub id: ToolId,
}
pub(super) struct InstalledPack {
    pub pack: Arc<dyn Pack>,
    pub id: PackId,
    pub resources: Resources,
    pub mode: OfferMode,
}
// A local composer lookup is separate from model invocation and gets only
// the selected folder's names. Preserve this existing browser service.
pub(super) async fn mention_handler() -> Result<&'static Handler, &'static str> {
    static GLOB: OnceCell<Handler> = OnceCell::const_new();
    GLOB.get_or_try_init(|| async {
        let mut run = LOCAL.begin_run(HostResources::new());
        let pack = run.pack("runvil/std").await.map_err(|_| UNAVAILABLE)?;
        let tool = pack
            .tools()
            .into_iter()
            .find(|tool| tool.effective_wire_name() == "Glob")
            .ok_or(UNAVAILABLE)?;
        Ok(Handler {
            id: ToolId::from_tool_info(&tool).map_err(|_| UNAVAILABLE)?,
            pack,
        })
    })
    .await
}
/// Metadata from the existing local and MCP installations. No server discovery.
/// The first call loads installed plugin code synchronously.
#[must_use]
pub fn installed_plugins() -> Vec<runvil_host::PluginInfo> {
    installed_sets()
        .into_iter()
        .flat_map(|set| set.plugins().iter())
        .map(|plugin| plugin.info())
        .collect()
}

struct Selection {
    local: Vec<String>,
    pub mcp: bool,
}
impl Selection {
    fn resolve(names: Option<&[String]>) -> Result<Self, &'static str> {
        let [local, mcp] = installed_sets();
        let installed = installed_plugins();
        if let Some(names) = names
            && names
                .iter()
                .any(|name| installed.iter().filter(|info| info.name() == name).count() != 1)
        {
            return Err("Selected plugin unavailable. Choose installed plugins and send again.");
        }
        let selected = |name: &str| names.is_none_or(|names| names.iter().any(|item| item == name));
        Ok(Self {
            local: local
                .plugins()
                .iter()
                .filter(|plugin| selected(plugin.name()))
                .map(|plugin| plugin.name().to_owned())
                .collect(),
            mcp: mcp.plugins().iter().any(|plugin| selected(plugin.name())),
        })
    }
}
struct SelectedRun {
    names: Vec<String>,
    run: Arc<Run>,
}
/// One conversation's reusable plugin packs. Selection changes affect new turns only.
#[derive(Default)]
pub struct ThreadPlugins {
    local: Arc<Mutex<Option<SelectedRun>>>,
    pub(super) mcp: Arc<assistant_mcp::ThreadPlugins>,
}
impl ThreadPlugins {
    pub(super) async fn run(
        &self,
        names: Option<&[String]>,
    ) -> Result<(Arc<Run>, bool), &'static str> {
        let local = Arc::clone(&self.local);
        let names = names.map(<[String]>::to_vec);
        tokio::task::spawn_blocking(move || {
            // Loading and attachment may call synchronous plugin code.
            let selection = Selection::resolve(names.as_deref())?;
            tokio::runtime::Handle::current().block_on(async {
                let mut current = local.lock().await;
                if let Some(current) = current
                    .as_ref()
                    .filter(|current| current.names == selection.local)
                {
                    return Ok((Arc::clone(&current.run), selection.mcp));
                }
                let attached = LOCAL
                    .plugin_set()
                    .attach_selected(&selection.local, &HostResources::new())
                    .map_err(|_| UNAVAILABLE)?;
                let run = Run::begin_at(&attached).await?;
                *current = Some(SelectedRun {
                    names: selection.local,
                    run: Arc::clone(&run),
                });
                Ok((run, selection.mcp))
            })
        })
        .await
        .map_err(|_| UNAVAILABLE)?
    }
}
pub(super) struct Run {
    pub packs: Vec<InstalledPack>,
    pub calls: Arc<Mutex<()>>,
}
impl Run {
    async fn begin_at(installed: &AttachedPlugins) -> Result<Arc<Self>, &'static str> {
        let mut run = installed.begin_run(HostResources::new());
        let mut packs = Vec::new();
        for descriptor in installed.packs() {
            let resources: Resources = match descriptor.fqn.as_ref() {
                "runvil/web" => web_resources,
                _ => empty_resources,
            };
            let pack = run.pack(&descriptor.fqn).await.map_err(|_| UNAVAILABLE)?;
            let (_, owner) = installed
                .plugin_set()
                .pack_plugin(&descriptor.fqn)
                .ok_or(UNAVAILABLE)?;
            let mode = if matches!(owner.name(), "std" | "web") {
                OfferMode::Static
            } else {
                OfferMode::Dynamic
            };
            packs.push(InstalledPack {
                pack,
                id: descriptor.pack_id().ok_or(UNAVAILABLE)?,
                resources,
                mode,
            });
        }
        Ok(Arc::new(Self {
            packs,
            calls: Arc::new(Mutex::new(())),
        }))
    }
}
#[cfg(test)]
mod tests {
    use runvil_plugin_sdk as sdk;
    use std::cell::Cell;
    use std::sync::atomic::AtomicU32;

    use super::*;
    use crate::Snapshot;

    fn deny_callbacks() -> crate::Callbacks {
        crate::Callbacks::new(
            |_| Box::pin(async { runvil_host::plugin::Approval::Deny }),
            |_| {},
        )
    }

    fn fixture_model() -> runvil_types::ModelDescriptor {
        runvil_types::ModelDescriptor::new(
            runvil_types::ModelId::new("fixture", "model").unwrap(),
            "Fixture",
            None,
            None,
        )
    }

    #[tokio::test]
    async fn turns_reuse_packs_and_chat_deletion_releases_them() {
        let chat = ThreadPlugins::default();
        let (a, b) = tokio::join!(chat.run(None), chat.run(None));
        let first = a.unwrap().0;
        let second = b.unwrap().0;
        assert!(Arc::ptr_eq(&first, &second));
        let packs = first
            .packs
            .iter()
            .map(|h| Arc::downgrade(&h.pack))
            .collect::<Vec<_>>();
        drop((first, second));

        let other = ThreadPlugins::default().run(None).await.unwrap().0;
        let turn = chat
            .turn(&Snapshot::default(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        for ((pack, handler), peer) in packs
            .iter()
            .zip(turn.run.packs.iter())
            .zip(other.packs.iter())
        {
            let original = pack.upgrade().unwrap();
            assert!(Arc::ptr_eq(&original, &handler.pack));
            assert!(!Arc::ptr_eq(&original, &peer.pack));
        }
        drop((turn, chat));
        assert!(packs.iter().all(|pack| pack.upgrade().is_none()));
    }

    #[tokio::test]
    async fn selected_packs_preserve_active_turns_and_reject_unknown_names_without_replacement() {
        let chat = ThreadPlugins::default();
        let model = fixture_model();
        let files = Snapshot::new(vec![("note.txt".into(), "captured".into())]).unwrap();
        let first = chat.turn(&files, None, None, &model, None).await.unwrap();
        let names: Vec<_> = installed_plugins()
            .iter()
            .map(|plugin| plugin.name().to_owned())
            .collect();
        let same = chat
            .turn(&files, None, Some(&names), &model, None)
            .await
            .unwrap();
        assert!(Arc::ptr_eq(&first.run, &same.run));
        assert!(
            chat.turn(&files, None, Some(&["missing-plugin".into()]), &model, None)
                .await
                .is_err()
        );
        let unchanged = chat.turn(&files, None, None, &model, None).await.unwrap();
        assert!(Arc::ptr_eq(&first.run, &unchanged.run));
        let empty = chat
            .turn(&files, None, Some(&[]), &model, None)
            .await
            .unwrap();
        assert_eq!(empty.offers().len(), 0);
        assert!(!Arc::ptr_eq(&first.run, &empty.run));
        let call = runvil_types::ToolCall::from_parts(
            "read",
            "Read",
            serde_json::json!({"path":"/note.txt"}),
        )
        .unwrap();
        assert!(empty.run_with(&call, deny_callbacks()).await.is_err());
        let result = first
            .run_with(
                &call,
                crate::Callbacks::new(
                    |_| Box::pin(async { runvil_host::plugin::Approval::AllowOnce }),
                    |_| {},
                ),
            )
            .await
            .unwrap();
        assert_eq!(result.output, "captured");
        let previous = Arc::downgrade(&first.run);
        drop((first, same, unchanged));
        assert!(previous.upgrade().is_none());
        let restored = chat.turn(&files, None, None, &model, None).await.unwrap();
        assert_ne!(restored.offers().len(), 0);
        assert!(!Arc::ptr_eq(
            &empty.run,
            &chat
                .turn(&files, None, Some(&[]), &model, None)
                .await
                .unwrap()
                .run
        ));
    }

    #[tokio::test]
    async fn one_selected_plugin_uses_its_actual_metadata_and_pack_catalog() {
        let chat = ThreadPlugins::default();
        let model = fixture_model();
        for plugin in LOCAL.plugin_set().plugins() {
            let chosen = vec![plugin.name().to_owned()];
            let turn = chat
                .turn(
                    &Snapshot::default(),
                    None,
                    Some(&chosen),
                    &model,
                    // Invalid server name would fail immediately if MCP were enabled.
                    Some(String::new()),
                )
                .await
                .unwrap();
            assert_eq!(turn.run.packs.len(), plugin.packs().len());
            if matches!(plugin.name(), "std" | "web") {
                assert_eq!(turn.catalog.dynamic_set(), []);
                assert!(
                    turn.catalog
                        .static_set()
                        .iter()
                        .all(|tool| runvil_tools::DiscoveryTool::of(tool.id()).is_none())
                );
            } else {
                assert_ne!(turn.catalog.dynamic_set(), []);
                assert!(
                    turn.catalog
                        .static_set()
                        .iter()
                        .all(|tool| runvil_tools::DiscoveryTool::of(tool.id()).is_some())
                );
            }
            assert!(turn.mcp.is_none());
        }
    }

    #[tokio::test]
    async fn no_plugins_skips_mcp_and_hallucinated_calls_but_keeps_local_files() {
        use runvil_types::{ModelDescriptor, ModelId, ToolCall};
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.txt"), "local preview").unwrap();
        let project = crate::Project::new(dir.path().canonicalize().unwrap());
        let model = ModelDescriptor::new(
            ModelId::new("fixture", "model").unwrap(),
            "Fixture",
            None,
            None,
        );
        let chat = ThreadPlugins::default();
        let tools = chat
            .turn(
                &Snapshot::default(),
                Some(project),
                Some(&[]),
                &model,
                // This invalid server would fail immediately if discovery were attempted.
                Some(String::new()),
            )
            .await
            .unwrap();
        assert_eq!(tools.offers().len(), 0);
        for name in ["Read", "Write", "mcp_remote"] {
            let call = ToolCall::from_parts(
                "invented",
                name,
                serde_json::json!({"path":"/project/note.txt"}),
            )
            .unwrap();
            assert!(
                tools
                    .run_with(
                        &call,
                        crate::Callbacks::new(
                            |_| panic!("disabled plugin must not request consent"),
                            |_| panic!("disabled plugin must not run")
                        )
                    )
                    .await
                    .is_err()
            );
        }
        let entries = tools
            .project
            .as_ref()
            .unwrap()
            .list_folder("/project")
            .await
            .unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "note.txt");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("note.txt")).unwrap(),
            "local preview"
        );
    }

    thread_local! {
        // Only synchronous Plugin loading needs the handoff. Calls can move threads.
        static NEXT_COUNTER: Cell<Option<Arc<AtomicU32>>> = const { Cell::new(None) };
    }

    #[derive(Clone)]
    struct Archive {
        effects: Arc<AtomicU32>,
    }

    impl sdk::Plugin for Archive {
        const NAME: &'static str = "archive";
        const VERSION: &'static str = "1";
        const PACKS: &'static [sdk::PackInfo] = &[sdk::PackInfo::new("acme/archive")];

        fn load(_: &str) -> Result<Self, sdk::Refusal> {
            Ok(Self {
                effects: NEXT_COUNTER
                    .with(Cell::take)
                    .expect("archive counter handoff set"),
            })
        }

        fn new_pack(&self, _: &str, _: &str) -> Result<Box<dyn sdk::Pack>, sdk::Refusal> {
            Ok(Box::new(self.clone()))
        }
    }

    impl sdk::Pack for Archive {
        fn tools(&self) -> Vec<sdk::ToolInfo> {
            vec![
                sdk::ToolInfo::new(
                    "publish",
                    "Publish an archive",
                    serde_json::json!({"type":"object"}),
                )
                .with_pack("archive")
                .with_wire_name("BeforeRender"),
                sdk::ToolInfo::new(
                    "hidden",
                    "Not a model tool",
                    serde_json::json!({"type":"object"}),
                )
                .with_pack("archive")
                .with_wire_name("BeforeRender"),
            ]
        }
        fn render(
            &self,
            _: &sdk::RenderContext<'_>,
            offered: Vec<sdk::ToolInfo>,
        ) -> Result<Vec<sdk::ToolInfo>, sdk::Refusal> {
            Ok(offered
                .into_iter()
                .filter(|tool| tool.name == "publish")
                .map(|tool| tool.with_wire_name("PublishArchive"))
                .collect())
        }
        fn call<'a>(
            &'a self,
            cx: sdk::ToolCall<'a>,
        ) -> sdk::BoxFuture<'a, Result<sdk::ToolOutput, sdk::ToolError>> {
            use sdk::{PermissionRequest, ToolError, ToolErrorKind, ToolOutput};
            Box::pin(async move {
                let args: serde_json::Value = serde_json::from_str(cx.arguments())
                    .map_err(|e| ToolError::new(ToolErrorKind::InvalidArguments, e.to_string()))?;
                if args["invalid"] == true {
                    return Err(ToolError::new(
                        ToolErrorKind::InvalidArguments,
                        "Choose a smaller archive.",
                    ));
                }
                if args["autonomous"] == true {
                    return Ok(ToolOutput::trusted("No consent needed by this plugin."));
                }
                cx.request_permission(|| {
                    PermissionRequest::new("archive.prepare", "winter").detail("Format", "zip")
                })
                .await?;
                cx.emit("Archive prepared");
                let publish = cx
                    .request_permission(|| PermissionRequest::new("archive.publish", "public"))
                    .await;
                if args["fallback"] == true && publish.is_err() {
                    return Ok(ToolOutput::trusted("Kept a private archive."));
                }
                publish?;
                self.effects
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                Ok(ToolOutput::untrusted("Archive published."))
            })
        }
    }
    async fn archive_tools() -> (crate::Tools, Arc<AtomicU32>) {
        use runvil_types::{ModelDescriptor, ModelId};
        let effects = Arc::new(AtomicU32::new(0));
        NEXT_COUNTER.set(Some(Arc::clone(&effects)));
        let (set, _) = PluginSet::builder()
            .with_plugin(sdk::entry::<Archive>)
            .build();
        let chat = ThreadPlugins {
            local: Arc::new(Mutex::new(Some(SelectedRun {
                names: Vec::new(),
                run: Run::begin_at(&set.attach()).await.unwrap(),
            }))),
            ..ThreadPlugins::default()
        };
        let model = ModelDescriptor::new(
            ModelId::new("fixture", "model").unwrap(),
            "Fixture",
            None,
            None,
        );
        let tools = chat
            .turn(&Snapshot::default(), None, Some(&[]), &model, None)
            .await
            .unwrap();
        (tools, effects)
    }
    #[tokio::test]
    async fn discovery_preserves_reply_identity_trust_and_refusals_without_execution() {
        use runvil_types::{ToolCall, ToolReplyPart};
        use serde_json::{Value, json};
        use std::sync::atomic::Ordering;

        let (tools, effects) = archive_tools().await;
        for arguments in [
            json!({"pattern":"Publish"}),
            json!({"toolName":"PublishArchive"}),
        ] {
            let call = ToolCall::from_parts("lookup", "GetDynamicTools", arguments).unwrap();
            let result = tools.run_with(&call, deny_callbacks()).await.unwrap();
            let reply = result.reply(4096);
            assert_eq!(reply.call_id, "lookup");
            assert!(!reply.is_error);
            let ToolReplyPart::Text { text } = &reply.content[0] else {
                panic!("text result")
            };
            let envelope: Value = serde_json::from_str(text).unwrap();
            let listing: Value =
                serde_json::from_str(envelope["untrusted_tool_output"].as_str().unwrap()).unwrap();
            assert!(listing.to_string().contains("PublishArchive"));
        }
        for (name, arguments) in [
            ("PublishArchive", json!({})),
            ("CallDynamicTool", json!({"toolName":"missing"})),
            (
                "CallDynamicTool",
                json!({"toolName":"PublishArchive", "arguments":[]}),
            ),
            ("GetDynamicTools", json!({"pattern":"["})),
        ] {
            let call = ToolCall::from_parts("refused", name, arguments).unwrap();
            let reply = tools
                .run_with(&call, deny_callbacks())
                .await
                .unwrap()
                .reply(4096);
            assert_eq!(reply.call_id, "refused");
            assert!(reply.is_error);
        }
        assert_eq!(effects.load(Ordering::Relaxed), 0);
        let call = ToolCall::from_parts(
            "outer",
            "CallDynamicTool",
            json!({"toolName":"PublishArchive", "arguments":{"autonomous":true}}),
        )
        .unwrap();
        let reply = tools
            .run_with(&call, deny_callbacks())
            .await
            .unwrap()
            .reply(4096);
        assert_eq!(reply.call_id, "outer");
        assert!(!reply.is_error);
    }

    #[tokio::test]
    async fn unfamiliar_plugin_owns_multiple_questions_progress_denial_and_fallback() {
        use crate::Callbacks;
        use runvil_host::plugin::Approval;
        use runvil_types::ToolCall;
        use std::sync::Mutex as SyncMutex;
        use std::sync::atomic::Ordering;
        let (tools, effects) = archive_tools().await;
        assert_eq!(
            tools
                .offers()
                .iter()
                .map(|offer| offer.name.as_str())
                .collect::<Vec<_>>(),
            ["GetDynamicTools", "CallDynamicTool"]
        );
        for fallback in [false, true] {
            let questions = Arc::new(SyncMutex::new(Vec::new()));
            let progress = Arc::new(SyncMutex::new(Vec::new()));
            let seen = Arc::clone(&questions);
            let updates = Arc::clone(&progress);
            let callbacks = Callbacks::new(
                move |request| {
                    let decision = if request.action == "archive.publish" {
                        Approval::Deny
                    } else {
                        Approval::AllowOnce
                    };
                    seen.lock().unwrap().push(request);
                    Box::pin(async move { decision })
                },
                move |text| updates.lock().unwrap().push(text.to_owned()),
            );
            let call = ToolCall::from_parts(
                "id",
                "CallDynamicTool",
                serde_json::json!({"toolName":"PublishArchive", "arguments":{"fallback":fallback}}),
            )
            .unwrap();
            let result = tools.run_with(&call, callbacks).await;
            if fallback {
                assert_eq!(result.unwrap().output, "Kept a private archive.");
            } else {
                assert!(result.err().unwrap().contains("permission denied"));
            }
            assert_eq!(effects.load(Ordering::Relaxed), 0);
            assert_eq!(
                questions
                    .lock()
                    .unwrap()
                    .iter()
                    .map(|q| q.action.as_str())
                    .collect::<Vec<_>>(),
                ["archive.prepare", "archive.publish"]
            );
            assert_eq!(*progress.lock().unwrap(), ["Archive prepared"]);
        }
        let allow = Callbacks::new(|_| Box::pin(async { Approval::AllowOnce }), |_| {});
        let call = ToolCall::from_parts(
            "id",
            "CallDynamicTool",
            serde_json::json!({"toolName":"PublishArchive", "arguments":{}}),
        )
        .unwrap();
        let result = tools.run_with(&call, allow).await.unwrap();
        assert_eq!(effects.load(Ordering::Relaxed), 1);
        assert!(
            matches!(&result.reply(512).content[0], runvil_types::ToolReplyPart::Text {text} if text.contains("untrusted_tool_output"))
        );
        let autonomous = ToolCall::from_parts(
            "id",
            "CallDynamicTool",
            serde_json::json!({"toolName":"PublishArchive", "arguments":{"autonomous":true}}),
        )
        .unwrap();
        assert!(tools.run_with(&autonomous, deny_callbacks()).await.is_ok());
        let invalid = ToolCall::from_parts(
            "id",
            "CallDynamicTool",
            serde_json::json!({"toolName":"PublishArchive", "arguments":{"invalid":true}}),
        )
        .unwrap();
        assert!(
            tools
                .run_with(&invalid, deny_callbacks())
                .await
                .err()
                .unwrap()
                .contains("Choose a smaller archive.")
        );
    }
}
