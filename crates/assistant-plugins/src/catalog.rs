//! Bounded read-only inspection of the existing installed `PluginSet`s.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use runvil_host::PluginSet;
use serde::Serialize;
use tokio::sync::Semaphore;

const MAX_DETAILS: usize = 256 * 1024;

async fn local<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, PluginDetailsError> + Send + 'static,
) -> Result<T, PluginDetailsError> {
    static WORKERS: Semaphore = Semaphore::const_new(2);
    tokio::time::timeout(Duration::from_secs(4), async {
        let permit = WORKERS
            .acquire()
            .await
            .map_err(|_| PluginDetailsError::Unavailable)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            work()
        })
        .await
        .map_err(|_| PluginDetailsError::Unavailable)?
    })
    .await
    .map_err(|_| PluginDetailsError::Unavailable)?
}

/// A static tool description, before model rendering or remote discovery.
#[derive(Debug, Serialize)]
pub struct PluginToolSummary {
    /// Exact tool name within its pack.
    pub name: String,
    /// Optional human-facing title supplied by the plugin.
    pub title: Option<String>,
    /// Model-independent installed description.
    pub description: String,
}

/// An accepted pack owned by the inspected plugin.
#[derive(Debug, Serialize)]
pub struct PluginPackSummary {
    /// Fully qualified pack name.
    pub name: String,
    /// Installed pack description.
    pub description: String,
    /// Static catalog only; an empty list does not trigger discovery.
    pub tools: Vec<PluginToolSummary>,
}

/// Complete installed metadata, at most 256 KiB of UTF-8 JSON.
#[derive(Debug, Serialize)]
pub struct PluginDetails {
    /// Exact installed plugin identity.
    pub name: String,
    /// Version of that same installation.
    pub version: String,
    /// Accepted packs owned by the exact plugin load.
    pub packs: Vec<PluginPackSummary>,
}

/// Inspection failure; no model request or tool execution has been dispatched.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PluginDetailsError {
    /// No installed plugin has this exact name.
    NotFound,
    /// The catalog, worker capacity or inspection deadline was unavailable.
    Unavailable,
    /// Complete serialized details exceed 256 KiB; nothing was truncated.
    TooLarge,
}

impl fmt::Display for PluginDetailsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NotFound => "This plugin is not installed.",
            Self::Unavailable => "Could not inspect the installed plugin. Try again.",
            Self::TooLarge => "The installed plugin details exceed the display limit.",
        })
    }
}
impl std::error::Error for PluginDetailsError {}

/// Inspect the existing installations without additional Host attachment or runs.
/// The same process-wide installations used by `installed_plugins` are retained.
/// Dropping the future stops waiting, but synchronous plugin catalog code may
/// finish later. The existing local-worker limit remains held until it finishes.
///
/// # Errors
/// Returns `NotFound` for an unknown name, `Unavailable` for an ambiguous name,
/// catalog/worker failure or four-second deadline, and `TooLarge` for metadata
/// exceeding the complete 256 KiB serialized UTF-8 budget. Retrying is read-only.
pub async fn inspect_plugin(name: String) -> Result<PluginDetails, PluginDetailsError> {
    local(move || inspect(&crate::plugins::installed_sets(), &name)).await
}

fn inspect(sets: &[&PluginSet], name: &str) -> Result<PluginDetails, PluginDetailsError> {
    let mut matches = sets.iter().flat_map(|set| {
        set.plugins()
            .iter()
            .filter(move |plugin| plugin.name() == name)
            .map(move |plugin| (*set, plugin))
    });
    let (set, plugin) = matches.next().ok_or(PluginDetailsError::NotFound)?;
    if matches.next().is_some() {
        return Err(PluginDetailsError::Unavailable);
    }
    let mut details = PluginDetails {
        name: plugin.name().to_owned(),
        version: plugin.version().to_owned(),
        packs: Vec::new(),
    };
    for pack in set.packs().filter(|pack| {
        set.pack_plugin(&pack.fqn)
            .is_some_and(|(_, owner)| Arc::ptr_eq(owner, plugin))
    }) {
        let catalog = set
            .pack_catalog(&pack.fqn)
            .map_err(|_| PluginDetailsError::Unavailable)?;
        details.packs.push(PluginPackSummary {
            name: pack.fqn.to_string(),
            description: pack.description.to_string(),
            tools: catalog
                .tools
                .into_iter()
                .map(|tool| PluginToolSummary {
                    name: tool.name,
                    title: tool.title,
                    description: tool.description,
                })
                .collect(),
        });
    }
    if serde_json::to_vec(&details)
        .map_err(|_| PluginDetailsError::Unavailable)?
        .len()
        > MAX_DETAILS
    {
        return Err(PluginDetailsError::TooLarge);
    }
    Ok(details)
}

#[cfg(test)]
#[path = "catalog_tests.rs"]
mod tests;
