//! One installation, independent chat executions; Packs retain their own run.
use runvil_host::plugin::Pack;
use runvil_host::{AttachedPlugins, HostResources, PluginSet};
use runvil_plugin_sdk::entry;
use runvil_types::{ToolDescriptor, ToolId, ToolOffer};
use std::sync::{Arc, LazyLock};
use tokio::sync::{Mutex, OnceCell};
const UNAVAILABLE: &str = "Runvil plugins unavailable.";
static LOCAL: LazyLock<AttachedPlugins> = LazyLock::new(|| {
    let (set, _) = PluginSet::builder()
        .with_plugin(entry::<plugin_std::Std>)
        .with_plugin(entry::<plugin_web::Web>)
        .build();
    set.attach()
});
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
    Ok(serde_json::json!({"runvil/web-search": resource}).to_string())
}
#[derive(Clone)]
pub(super) struct Handler {
    pub pack: Arc<dyn Pack>,
    pub id: ToolId,
    pub offer: ToolOffer,
    pub resources: Resources,
}
pub(super) struct InstalledPack {
    pub pack: Arc<dyn Pack>,
    pub resources: Resources,
}
pub(super) fn handlers(
    pack: &Arc<dyn Pack>,
    resources: Resources,
    tools: Vec<ToolDescriptor>,
) -> Result<Vec<Handler>, &'static str> {
    tools
        .into_iter()
        .map(|tool| {
            Ok(Handler {
                pack: Arc::clone(pack),
                id: ToolId::from_tool_info(&tool).map_err(|_| UNAVAILABLE)?,
                offer: ToolOffer::from(&tool),
                resources,
            })
        })
        .collect()
}
// A local composer lookup is separate from model invocation and gets only
// the selected folder's names. Preserve this existing browser service.
pub(super) async fn mention_handler() -> Result<&'static Handler, &'static str> {
    static GLOB: OnceCell<Handler> = OnceCell::const_new();
    GLOB.get_or_try_init(|| async {
        let mut run = LOCAL.begin_run(HostResources::new());
        let pack = run.pack("runvil/std").await.map_err(|_| UNAVAILABLE)?;
        handlers(&pack, empty_resources, pack.tools())?
            .into_iter()
            .find(|h| h.offer.name == "Glob")
            .ok_or(UNAVAILABLE)
    })
    .await
}
/// One conversation's reusable plugin packs. No plugin starts until needed.
#[derive(Default)]
pub struct ThreadPlugins {
    local: Arc<OnceCell<Arc<Run>>>,
}
impl ThreadPlugins {
    pub(super) async fn run(&self) -> Result<Arc<Run>, &'static str> {
        if let Some(run) = self.local.get() {
            return Ok(Arc::clone(run));
        }
        let local = Arc::clone(&self.local);
        tokio::task::spawn_blocking(move || {
            tokio::runtime::Handle::current()
                .block_on(async { local.get_or_try_init(Run::begin).await.cloned() })
        })
        .await
        .map_err(|_| UNAVAILABLE)?
    }
}
pub(super) struct Run {
    pub handlers: Arc<[Handler]>,
    pub packs: Vec<InstalledPack>,
    pub calls: Arc<Mutex<()>>,
    pub mcp: assistant_mcp::ThreadPlugins,
}
impl Run {
    async fn begin() -> Result<Arc<Self>, &'static str> {
        Self::begin_at(&LOCAL).await
    }
    async fn begin_at(installed: &AttachedPlugins) -> Result<Arc<Self>, &'static str> {
        let mut run = installed.begin_run(HostResources::new());
        let mut tools = Vec::new();
        let mut packs = Vec::new();
        for descriptor in installed.packs() {
            let resources: Resources = match descriptor.fqn.as_ref() {
                "runvil/web" => web_resources,
                _ => empty_resources,
            };
            let pack = run.pack(&descriptor.fqn).await.map_err(|_| UNAVAILABLE)?;
            tools.extend(handlers(&pack, resources, pack.tools())?);
            packs.push(InstalledPack { pack, resources });
        }
        Ok(Arc::new(Self {
            handlers: tools.into(),
            packs,
            calls: Arc::new(Mutex::new(())),
            mcp: assistant_mcp::ThreadPlugins::default(),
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

    #[tokio::test]
    async fn turns_reuse_packs_and_chat_deletion_releases_them() {
        let chat = ThreadPlugins::default();
        let (a, b) = tokio::join!(chat.run(), chat.run());
        let first = a.unwrap();
        let second = b.unwrap();
        assert!(Arc::ptr_eq(&first, &second));
        let packs = first
            .handlers
            .iter()
            .map(|h| Arc::downgrade(&h.pack))
            .collect::<Vec<_>>();
        drop((first, second));

        let other = ThreadPlugins::default().run().await.unwrap();
        let turn = chat.turn(&Snapshot::default(), None).await.unwrap();
        for ((pack, handler), peer) in packs
            .iter()
            .zip(turn.run.handlers.iter())
            .zip(other.handlers.iter())
        {
            let original = pack.upgrade().unwrap();
            assert!(Arc::ptr_eq(&original, &handler.pack));
            assert!(!Arc::ptr_eq(&original, &peer.pack));
        }
        drop((turn, chat));
        assert!(packs.iter().all(|pack| pack.upgrade().is_none()));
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
                .with_pack("archive"),
            ]
        }
        fn render(
            &self,
            _: &sdk::RenderContext<'_>,
            offered: Vec<sdk::ToolInfo>,
        ) -> Result<Vec<sdk::ToolInfo>, sdk::Refusal> {
            Ok(offered
                .into_iter()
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
        let chat = ThreadPlugins::default();
        assert!(
            chat.local
                .set(Run::begin_at(&set.attach()).await.unwrap())
                .is_ok()
        );
        let model = ModelDescriptor::new(
            ModelId::new("fixture", "model").unwrap(),
            "Fixture",
            None,
            None,
        );
        let tools = chat
            .turn(&Snapshot::default(), None)
            .await
            .unwrap()
            .for_model(&model)
            .await
            .unwrap();
        (tools, effects)
    }
    #[tokio::test]
    async fn unfamiliar_plugin_owns_multiple_questions_progress_denial_and_fallback() {
        use crate::Callbacks;
        use runvil_host::plugin::Approval;
        use runvil_types::ToolCall;
        use std::sync::Mutex as SyncMutex;
        use std::sync::atomic::Ordering;
        let (tools, effects) = archive_tools().await;
        assert_eq!(tools.offers().len(), 1);
        assert_eq!(tools.offers()[0].name, "PublishArchive");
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
                "PublishArchive",
                serde_json::json!({"fallback":fallback}),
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
        let call = ToolCall::from_parts("id", "PublishArchive", serde_json::json!({})).unwrap();
        let result = tools.run_with(&call, allow).await.unwrap();
        assert_eq!(effects.load(Ordering::Relaxed), 1);
        assert!(
            matches!(&result.reply(512).content[0], runvil_types::ToolReplyPart::Text {text} if text.contains("untrusted_tool_output"))
        );
        let autonomous = ToolCall::from_parts(
            "id",
            "PublishArchive",
            serde_json::json!({"autonomous":true}),
        )
        .unwrap();
        assert!(tools.run(&autonomous).await.is_ok());
        let invalid =
            ToolCall::from_parts("id", "PublishArchive", serde_json::json!({"invalid":true}))
                .unwrap();
        assert!(
            tools
                .run(&invalid)
                .await
                .err()
                .unwrap()
                .contains("Choose a smaller archive.")
        );
    }
}
