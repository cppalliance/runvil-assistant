//! Discovery uses only the endpoints Runvil considers ready. The window
//! receives identifiers, never URLs, authentication data or provider errors.

use std::time::Duration;

use runvil_client::{Client, Model};
use runvil_keys::{KeyStore, ModelSourceState};
use runvil_types::{InferenceOptions, ModelControlSupport, ModelDescriptor, ModelWorkload};

/// The user's model choice for one turn, including its tool follow-ups.
pub struct ModelSettings {
    /// Runvil endpoint and model selector.
    pub selector: String,
    /// An exact, advertised reasoning level. None keeps the provider default.
    pub effort: Option<String>,
}

fn available(info: &ModelDescriptor) -> &[String] {
    match info.controls.tools {
        ModelControlSupport::Unsupported | ModelControlSupport::WithoutThinking => &[],
        _ => &info.effort_levels,
    }
}

async fn resolve(selector: String) -> Result<Model, &'static str> {
    if selector.trim().is_empty() {
        return Err("Choose a model first.");
    }
    tokio::task::spawn_blocking(move || {
        let endpoints = KeyStore::open_default()
            .endpoints()
            .map_err(|_| "Could not read Runvil settings.")?;
        Model::resolve(&endpoints, selector.trim())
            .map_err(|_| "Check the model name and provider credentials in Runvil.")
    })
    .await
    .map_err(|_| "Could not load Runvil settings.")?
}

/// Levels usable alongside tool calls, from Runvil's local profile.
/// Missing or unrecognized models offer no override.
pub async fn effort_levels(selector: String) -> Vec<String> {
    resolve(selector)
        .await
        .map(|model| available(model.model_info()).to_vec())
        .unwrap_or_default()
}

impl ModelSettings {
    pub(crate) async fn open(self) -> Result<(Model, InferenceOptions), &'static str> {
        let model = resolve(self.selector).await?;
        let mut options = InferenceOptions::default();
        if let Some(level) = self.effort {
            if !available(model.model_info()).contains(&level) {
                return Err(
                    "This reasoning effort is unavailable. Choose a different level or Default.",
                );
            }
            options = options.with_effort(level);
        }
        Ok((model, options))
    }
}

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
