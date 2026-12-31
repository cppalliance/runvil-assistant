use super::*;
use runvil_plugin_sdk as sdk;
use std::sync::atomic::{AtomicUsize, Ordering};

static ATTACHMENTS: AtomicUsize = AtomicUsize::new(0);
static RUNS: AtomicUsize = AtomicUsize::new(0);

struct First;
impl sdk::Plugin for First {
    const NAME: &'static str = "first";
    const VERSION: &'static str = "1";
    const PACKS: &'static [sdk::PackInfo] =
        &[sdk::PackInfo::new("example/shared").description("Accepted first pack")];
    fn load(_: &str) -> Result<Self, sdk::Refusal> {
        Ok(Self)
    }
    fn attach_host(&self, _: &str) -> Result<Option<Box<dyn sdk::PluginHost>>, sdk::Refusal> {
        ATTACHMENTS.fetch_add(1, Ordering::SeqCst);
        Ok(Some(Box::new(First)))
    }
    fn tools(&self, _: &str) -> Vec<sdk::ToolInfo> {
        let mut tool = sdk::ToolInfo::new(
            "inspect",
            "Read a quoted \"café\" description",
            serde_json::json!({"type":"object","private":"schema contents are excluded"}),
        );
        tool.title = Some("Inspect item".into());
        vec![tool]
    }
}
impl sdk::PluginHost for First {
    fn begin_run(&self, _: &str) -> Result<Box<dyn sdk::PluginRun>, sdk::Refusal> {
        RUNS.fetch_add(1, Ordering::SeqCst);
        Err(sdk::Refusal::new("Inspection must not begin a run"))
    }
}
struct Second;
impl sdk::Plugin for Second {
    const NAME: &'static str = "second";
    const VERSION: &'static str = "2";
    const PACKS: &'static [sdk::PackInfo] = &[
        sdk::PackInfo::new("example/shared").description("Rejected duplicate"),
        sdk::PackInfo::new("example/unique").description("Accepted second pack"),
    ];
    fn load(_: &str) -> Result<Self, sdk::Refusal> {
        Ok(Self)
    }
}
struct Broken;
impl sdk::Plugin for Broken {
    const NAME: &'static str = "broken";
    const VERSION: &'static str = "1";
    const PACKS: &'static [sdk::PackInfo] = &[sdk::PackInfo::new("example/broken")];
    fn load(_: &str) -> Result<Self, sdk::Refusal> {
        Ok(Self)
    }
    fn tools(&self, _: &str) -> Vec<sdk::ToolInfo> {
        panic!("catalog fixture failure")
    }
}
struct Large;
impl sdk::Plugin for Large {
    const NAME: &'static str = "large";
    const VERSION: &'static str = "1";
    const PACKS: &'static [sdk::PackInfo] = &[
        sdk::PackInfo::new("example/one"),
        sdk::PackInfo::new("example/two"),
    ];
    fn load(_: &str) -> Result<Self, sdk::Refusal> {
        Ok(Self)
    }
    fn tools(&self, _: &str) -> Vec<sdk::ToolInfo> {
        // Each pack fits the budget by itself. JSON escaping makes their total exceed it.
        vec![sdk::ToolInfo::new(
            "large",
            "\n".repeat(65_536),
            serde_json::json!({"type":"object"}),
        )]
    }
}

#[test]
fn inspection_uses_accepted_pack_owner_without_additional_attachment_or_run() {
    let (set, _) = PluginSet::builder()
        .with_plugin(sdk::entry::<First>)
        .with_plugin(sdk::entry::<Second>)
        .build();
    let existing = set.attach();
    let attached = ATTACHMENTS.load(Ordering::SeqCst);
    let first = inspect(&[existing.plugin_set()], "first").unwrap();
    assert_eq!(first.name, "first");
    assert_eq!(first.version, "1");
    assert_eq!(first.packs.len(), 1);
    assert_eq!(first.packs[0].name, "example/shared");
    assert_eq!(
        first.packs[0].tools[0].title.as_deref(),
        Some("Inspect item")
    );
    let wire = serde_json::to_string(&first).unwrap();
    assert!(!wire.contains("schema contents"));
    let second = inspect(&[existing.plugin_set()], "second").unwrap();
    assert_eq!(second.packs.len(), 1);
    assert_eq!(second.packs[0].name, "example/unique");
    assert!(second.packs[0].tools.is_empty());
    assert_eq!(ATTACHMENTS.load(Ordering::SeqCst), attached);
    assert_eq!(RUNS.load(Ordering::SeqCst), 0);
}

#[test]
fn missing_ambiguous_failed_and_aggregate_oversized_catalogs_are_explicit() {
    let (first, _) = PluginSet::builder()
        .with_plugin(sdk::entry::<First>)
        .build();
    assert_eq!(
        inspect(&[&first], "FIRST").unwrap_err(),
        PluginDetailsError::NotFound
    );
    assert_eq!(
        inspect(&[&first, &first], "first").unwrap_err(),
        PluginDetailsError::Unavailable
    );
    let (broken, _) = PluginSet::builder()
        .with_plugin(sdk::entry::<Broken>)
        .build();
    assert_eq!(
        inspect(&[&broken], "broken").unwrap_err(),
        PluginDetailsError::Unavailable
    );
    let (large, _) = PluginSet::builder()
        .with_plugin(sdk::entry::<Large>)
        .build();
    assert_eq!(
        inspect(&[&large], "large").unwrap_err(),
        PluginDetailsError::TooLarge
    );
}

#[tokio::test]
async fn current_local_and_mcp_installations_are_inspectable_without_runtime_resources() {
    let installed = crate::installed_plugins();
    for plugin in installed {
        let details = inspect_plugin(plugin.name().to_owned()).await.unwrap();
        assert_eq!(details.name, plugin.name());
        assert_eq!(details.version, plugin.version());
        assert!(serde_json::to_vec(&details).unwrap().len() <= MAX_DETAILS);
    }
    let mcp = assistant_mcp::plugin_set();
    let plugin = &mcp.plugins()[0];
    let details = inspect(&[mcp], plugin.name()).unwrap();
    assert_eq!(details.packs.len(), mcp.packs().count());
    assert!(details.packs.iter().all(|pack| pack.tools.is_empty()));
}

#[tokio::test]
async fn abandoned_local_workers_keep_capacity_bounded_until_synchronous_work_finishes() {
    use std::sync::mpsc;
    use std::time::Duration;
    use tokio::sync::oneshot;

    // Dropping every sender releases the blocking callbacks even if an assertion fails.
    let mut releases = Vec::new();
    let mut tasks = Vec::new();
    for _ in 0..2 {
        let (release, waiting) = mpsc::channel::<()>();
        let (started, entered) = oneshot::channel();
        releases.push(release);
        tasks.push(tokio::spawn(assistant_project::local(move || {
            let _ = started.send(());
            let _ = waiting.recv_timeout(Duration::from_secs(10));
            Ok(())
        })));
        entered.await.unwrap();
    }
    let canceled = tasks.remove(0);
    canceled.abort();
    assert!(canceled.await.unwrap_err().is_cancelled());
    tokio::time::pause();
    // Both slots remain held: one caller canceled, the other times out.
    let name = crate::installed_plugins()[0].name().to_owned();
    for _ in 0..2 {
        let waiting = tokio::spawn(inspect_plugin(name.clone()));
        tokio::task::yield_now().await;
        tokio::time::advance(Duration::from_secs(5)).await;
        assert!(matches!(
            waiting.await.unwrap(),
            Err(PluginDetailsError::Unavailable)
        ));
    }
    drop(releases);
    tokio::time::resume();
    for task in tasks {
        assert!(task.await.unwrap().is_err());
    }
    assert_eq!(inspect_plugin(name.clone()).await.unwrap().name, name);
}
