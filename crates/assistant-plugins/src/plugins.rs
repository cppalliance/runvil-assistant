//! Plugin loads belong to the process. The loader keeps a plugin alive
//! through its attachment and a run alive through its packs.

use std::sync::{Arc, LazyLock, OnceLock};

use harness_plugin_loader::{Attachment, HostResources, load_plugin};
use runvil_plugin::Pack;
use runvil_types::{ToolId, ToolOffer};
use tokio::sync::{Mutex, OnceCell};

use crate::{LOCAL_TOOLS, passages::Index};

const UNAVAILABLE: &str = "Runvil plugins unavailable.";

type Host = LazyLock<Option<Arc<Attachment>>>;

struct PluginSet {
    files: Host,
    shell: Host,
    rag: Host,
    mcp: assistant_mcp::Installation,
    mentions: OnceLock<Option<Handler>>,
}

// First use is on a blocking worker. Keep the local hosts even after the
// last chat closes. Never read a credential just to open a conversation.
static PLUGINS: LazyLock<PluginSet> = LazyLock::new(|| PluginSet {
    files: LazyLock::new(|| {
        load_plugin(runvil_plugin_sdk::entry::<plugin_std::Std>)
            .ok()?
            .attach()
            .ok()
    }),
    shell: LazyLock::new(|| {
        load_plugin(runvil_plugin_sdk::entry::<plugin_bashkit::Bashkit>)
            .ok()?
            .attach()
            .ok()
    }),
    rag: LazyLock::new(|| {
        load_plugin(runvil_plugin_sdk::entry::<plugin_rag::Rag>)
            .ok()?
            .attach()
            .ok()
    }),
    mcp: assistant_mcp::Installation::default(),
    mentions: OnceLock::new(),
});

async fn begin(host: &Host, name: &str) -> Result<Arc<dyn Pack>, &'static str> {
    let pack = host
        .as_ref()
        .ok_or(UNAVAILABLE)?
        .begin_run(HostResources::new())
        .and_then(|run| run.new_pack(name))
        .map_err(|_| UNAVAILABLE)?;
    pack.ready().await.map_err(|_| UNAVAILABLE)?;
    Ok(pack)
}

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
pub(super) fn mention_handler() -> Option<&'static Handler> {
    PLUGINS
        .mentions
        .get_or_init(|| {
            let pack = tokio::runtime::Handle::current()
                .block_on(begin(&PLUGINS.files, "runvil/std"))
                .ok()?;
            handlers(&pack)?
                .into_iter()
                .find(|h| h.offer.name == "Glob")
        })
        .as_ref()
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
    pub handlers: Vec<Handler>,
    pub calls: Arc<Mutex<()>>,
    index: OnceCell<Index>,
    mcp: assistant_mcp::ThreadPlugins,
}

impl Run {
    async fn begin() -> Result<Arc<Self>, &'static str> {
        let files = begin(&PLUGINS.files, "runvil/std").await?;
        let shell = begin(&PLUGINS.shell, "runvil/bash").await?;
        let mut tools = handlers(&files).ok_or(UNAVAILABLE)?;
        tools.extend(handlers(&shell).ok_or(UNAVAILABLE)?);
        Ok(Arc::new(Self {
            handlers: ordered(tools).ok_or(UNAVAILABLE)?,
            calls: Arc::default(),
            index: OnceCell::new(),
            mcp: assistant_mcp::ThreadPlugins::default(),
        }))
    }

    pub(super) async fn index(&self) -> Result<&Index, &'static str> {
        self.index
            .get_or_try_init(|| async { begin(&PLUGINS.rag, "runvil/rag").await.map(Index::new) })
            .await
    }

    pub(super) async fn connect(
        &self,
        server: String,
        model: &runvil_types::ModelDescriptor,
    ) -> Result<assistant_mcp::Client, &'static str> {
        self.mcp.connect(&PLUGINS.mcp, server, model).await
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
        assert!(first.index.get().is_none());
        let packs = first
            .handlers
            .iter()
            .map(|h| Arc::downgrade(&h.pack))
            .collect::<Vec<_>>();
        drop((first, second));

        let other = ThreadPlugins::default().run().await.unwrap();
        let turn = chat.turn(&Snapshot::default(), None).await.unwrap();
        for ((pack, handler), peer) in packs.iter().zip(&turn.run.handlers).zip(&other.handlers) {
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
        let mut tools = run.handlers.clone();
        tools.reverse();
        let mut sorted = ordered(tools).unwrap();
        assert!(sorted.iter().map(|h| h.offer.name.as_str()).eq(LOCAL_TOOLS));
        sorted.pop();
        assert!(ordered(sorted).is_none());
        let mut duplicate = run.handlers.clone();
        duplicate.push(duplicate[0].clone());
        assert!(ordered(duplicate).is_none());
    }
}
