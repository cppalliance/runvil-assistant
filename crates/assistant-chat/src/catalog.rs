//! Discovery uses only the endpoints Runvil considers ready. The window
//! receives identifiers, never URLs, authentication data or provider errors.

use std::time::Duration;

use runvil_client::Client;
use runvil_keys::{KeyStore, ModelSourceState};
use runvil_types::ModelWorkload;

/// Configured providers that can list models. Reads local settings only.
pub async fn providers() -> Vec<String> {
    tokio::task::spawn_blocking(|| {
        let Ok(sources) = KeyStore::open_default().model_sources() else {
            return Vec::new();
        };
        let mut ids = Vec::new();
        for source in sources {
            if let ModelSourceState::Ready(endpoint) = source.state {
                ids.push(endpoint.id().to_owned());
            }
        }
        ids.sort_unstable();
        ids.dedup();
        ids
    })
    .await
    .unwrap_or_default()
}

/// Request a single configured endpoint's chat models after user selection.
/// The returned selectors can be passed directly to [`crate::Conversation::ask`].
///
/// # Errors
/// Fails if the endpoint is unavailable or its catalog cannot be loaded.
/// A manual selector can still be used independently.
pub async fn list_models(provider: String) -> Result<Vec<String>, &'static str> {
    const UNAVAILABLE: &str = "Models unavailable";
    let request = async {
        let client = tokio::task::spawn_blocking(move || {
            let sources = KeyStore::open_default().model_sources().ok()?;
            sources.into_iter().find_map(|source| match source.state {
                ModelSourceState::Ready(endpoint) if endpoint.id() == provider => {
                    Client::new(endpoint).ok()
                }
                _ => None,
            })
        })
        .await
        .ok()
        .flatten()
        .ok_or(UNAVAILABLE)?;
        let entries = client.fetch_models().await.map_err(|_| UNAVAILABLE)?;
        let mut selectors = Vec::new();
        for entry in entries {
            if entry.kind.is_some_and(|kind| kind != ModelWorkload::Chat) {
                continue;
            }
            let id = entry.id();
            let selector = format!("{}/{}", id.server(), id.name());
            if selector.len() <= 256 {
                selectors.push(selector);
            }
        }
        selectors.sort_unstable();
        selectors.dedup();
        if selectors.len() > 4096 {
            return Err(UNAVAILABLE);
        }
        Ok(selectors)
    };
    tokio::time::timeout(Duration::from_secs(12), request)
        .await
        .map_err(|_| UNAVAILABLE)?
}
