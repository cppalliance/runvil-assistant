//! One Host installation, a separate execution scope for each chat.

use std::sync::{Arc, LazyLock};

use runvil_host::plugin::Pack;
use runvil_host::{AttachedPlugins, HostResources, PluginRun, PluginSet};
use runvil_plugin_sdk::entry;
use runvil_types::{ToolId, ToolOffer};
use tokio::sync::{Mutex, OnceCell};

use crate::{LOCAL_TOOLS, passages::Index};

const UNAVAILABLE: &str = "Runvil plugins unavailable.";

// Local plugins share empty settings. Files and grants arrive at call time.
// Host reports failures individually, so missing RAG cannot block Read.
static LOCAL: LazyLock<AttachedPlugins> = LazyLock::new(|| {
    let (set, _) = PluginSet::builder()
        .with_plugin(entry::<plugin_std::Std>)
        .with_plugin(entry::<plugin_bashkit::Bashkit>)
        .with_plugin(entry::<plugin_rag::Rag>)
        .build();
    set.attach()
});

#[derive(Clone)]
pub(super) struct Handler {
    pub pack: Arc<dyn Pack>,
    pub id: ToolId,
    pub offer: ToolOffer,
}

fn handlers(pack: &Arc<dyn Pack>) -> Option<Vec<Handler>> {
    pack.tools()
        .into_iter()
        .filter(|tool| {
            matches!(
                tool.qualified_name().as_ref(),
                "bash/shell" | "std/read" | "std/dir" | "std/glob" | "std/grep"
            )
        })
        .map(|tool| {
            Some(Handler {
                pack: Arc::clone(pack),
                id: ToolId::from_tool_info(&tool).ok()?,
                offer: ToolOffer::from(&tool),
            })
        })
        .collect()
}

fn ordered(mut handlers: Vec<Handler>) -> Option<Vec<Handler>> {
    handlers.sort_by_key(|handler| {
        LOCAL_TOOLS
            .iter()
            .position(|name| *name == handler.offer.name)
    });
    let names = handlers.iter().map(|handler| handler.offer.name.as_str());
    names.eq(LOCAL_TOOLS).then_some(handlers)
}

// The composer can exist before a chat. Reuse one separate Glob handler
// for local lookups, each supplied only the selected folder's listing grant.
pub(super) async fn mention_handler() -> Result<&'static Handler, &'static str> {
    static GLOB: OnceCell<Handler> = OnceCell::const_new();
    GLOB.get_or_try_init(|| async {
        let mut run = LOCAL.begin_run(HostResources::new());
        let pack = run.pack("runvil/std").await.map_err(|_| UNAVAILABLE)?;
        handlers(&pack)
            .ok_or(UNAVAILABLE)?
            .into_iter()
            .find(|h| h.offer.name == "Glob")
            .ok_or(UNAVAILABLE)
    })
    .await
}

/// One live conversation's plugin executions. Keep this across turns and
/// drop it with the conversation. No tools or servers start until needed.
#[derive(Default)]
pub struct ThreadPlugins {
    local: Arc<OnceCell<Arc<Run>>>,
}

impl ThreadPlugins {
    pub(super) async fn run(&self) -> Result<Arc<Run>, &'static str> {
        if let Some(run) = self.local.get() {
            return Ok(Arc::clone(run));
        }
        // A Stop while loading must not race a second initialization
        // on the next turn. Idle conversations need no blocking worker.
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
    pub calls: Arc<Mutex<LocalRun>>,
    pub mcp: assistant_mcp::ThreadPlugins,
}

impl Run {
    async fn begin() -> Result<Arc<Self>, &'static str> {
        let mut run = LOCAL.begin_run(HostResources::new());
        let mut tools = Vec::new();
        for name in ["runvil/std", "runvil/bash"] {
            let pack = run.pack(name).await.map_err(|_| UNAVAILABLE)?;
            tools.extend(handlers(&pack).ok_or(UNAVAILABLE)?);
        }
        // A new turn can render offers while a stopped call is winding down.
        let handlers: Arc<[Handler]> = ordered(tools).ok_or(UNAVAILABLE)?.into();
        Ok(Arc::new(Self {
            handlers: Arc::clone(&handlers),
            calls: Arc::new(Mutex::new(LocalRun {
                handlers,
                run,
                index: None,
            })),
            mcp: assistant_mcp::ThreadPlugins::default(),
        }))
    }
}

// The worker holds the chat's dispatch lock through synchronous plugin I/O.
// The same lock protects lazy Pack creation and interrupted index writes.
pub(super) struct LocalRun {
    pub handlers: Arc<[Handler]>,
    run: PluginRun,
    index: Option<Index>,
}

impl LocalRun {
    pub(super) async fn index(&mut self) -> Result<&mut Index, &'static str> {
        if let Some(ref mut index) = self.index {
            return Ok(index);
        }
        let pack = self.run.pack("runvil/rag").await.map_err(|_| UNAVAILABLE)?;
        Ok(self.index.insert(Index::new(pack)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Snapshot;

    #[tokio::test]
    async fn turns_reuse_packs_and_chat_deletion_releases_them() {
        let chat = ThreadPlugins::default();
        let (a, b) = tokio::join!(chat.run(), chat.run());
        let first = a.unwrap();
        let second = b.unwrap();
        assert!(Arc::ptr_eq(&first, &second));
        assert!(first.calls.lock().await.index.is_none());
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

    #[tokio::test]
    async fn keep_tool_order_and_reject_duplicate_or_missing_registrations() {
        let chat = ThreadPlugins::default();
        let run = chat.run().await.unwrap();
        let mut tools = run.handlers.to_vec();
        tools.reverse();
        let mut sorted = ordered(tools).unwrap();
        assert!(sorted.iter().map(|h| h.offer.name.as_str()).eq(LOCAL_TOOLS));
        sorted.pop();
        assert!(ordered(sorted).is_none());
        let mut duplicate = run.handlers.to_vec();
        duplicate.push(duplicate[0].clone());
        assert!(ordered(duplicate).is_none());
    }
}
