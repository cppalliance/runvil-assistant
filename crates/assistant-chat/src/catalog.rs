//! Discovery uses only the endpoints Runvil considers ready. The window
//! receives identifiers and context limits, never credentials or raw errors.

use std::collections::BTreeMap;
use std::time::Duration;

use crate::inference::Runvil;
use runvil_client::{Client, Model};
use runvil_keys::{KeyStore, ModelSourceState};
use runvil_types::{InferenceOptions, ModelControlSupport, ModelDescriptor, ModelWorkload};

/// Saved role names and model selectors. Reading the settings does not
/// contact providers or load their API keys. Empty settings leave manual
/// selection available.
pub async fn saved_models() -> BTreeMap<String, String> {
    tokio::task::spawn_blocking(|| KeyStore::open_default().roles())
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default()
}

/// The user's model choice for one turn, including its tool follow-ups.
pub struct ModelSettings {
    selector: String,
    effort: Option<String>,
    profile: Option<ModelDescriptor>,
}

/// A single completed Runvil discovery. Canceled lookups are discarded.
pub struct ProviderModels {
    provider: String,
    entries: BTreeMap<String, ModelDescriptor>,
}

/// Deployment snapshots explicitly requested during one window connection.
#[derive(Default)]
pub struct Catalog {
    entries: BTreeMap<String, ModelDescriptor>,
}

impl Catalog {
    /// Replace just this provider's results and return the selectors and
    /// token limits safe to display in the picker.
    pub fn update(&mut self, loaded: ProviderModels) -> BTreeMap<String, Option<u32>> {
        self.entries
            .retain(|_, info| info.id().server() != loaded.provider);
        let mut windows = BTreeMap::new();
        for (selector, info) in loaded.entries {
            windows.insert(
                selector.clone(),
                info.context.map(std::num::NonZeroU32::get),
            );
            self.entries.insert(selector, info);
        }
        windows
    }

    /// Freeze one model choice for the whole turn. Unknown selectors still
    /// use local Runvil settings, without a network lookup.
    #[must_use]
    pub fn settings(&self, selector: String, effort: Option<String>) -> ModelSettings {
        ModelSettings {
            profile: self.entries.get(selector.trim()).cloned(),
            selector,
            effort,
        }
    }
}

fn available(info: &ModelDescriptor) -> &[String] {
    match info.controls.tools {
        ModelControlSupport::Unsupported | ModelControlSupport::WithoutThinking => &[],
        _ => &info.effort_levels,
    }
}

async fn resolve(
    selector: String,
    profile: Option<ModelDescriptor>,
) -> Result<Model, &'static str> {
    if selector.trim().is_empty() {
        return Err("Choose a model first.");
    }
    tokio::task::spawn_blocking(move || {
        let endpoints = KeyStore::open_default()
            .endpoints()
            .map_err(|_| "Could not read Runvil settings.")?;
        let model = Model::resolve(&endpoints, selector.trim())
            .map_err(|_| "Check the model name and provider credentials in Runvil.")?;
        if let Some(info) = profile {
            model
                .with_model_info(info)
                .map_err(|_| "Reload the model list or choose another model.")
        } else {
            Ok(model)
        }
    })
    .await
    .map_err(|_| "Could not load Runvil settings.")?
}

impl ModelSettings {
    /// Levels usable alongside tool calls for this verified deployment.
    /// Missing or unrecognized models offer no override.
    pub async fn effort_levels(self) -> Vec<String> {
        resolve(self.selector, self.profile)
            .await
            .map(|model| available(model.model_info()).to_vec())
            .unwrap_or_default()
    }

    pub(crate) async fn open(self) -> Result<Runvil, &'static str> {
        let model = resolve(self.selector, self.profile).await?;
        let mut options = InferenceOptions::default();
        if let Some(level) = self.effort {
            if !available(model.model_info()).contains(&level) {
                return Err(
                    "This reasoning effort is unavailable. Choose a different level or Default.",
                );
            }
            options = options.with_effort(level);
        }
        Ok(Runvil { model, options })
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
/// Pass a completed listing to [`Catalog::update`] if it is still wanted.
///
/// # Errors
/// Fails if the endpoint is unavailable or its catalog cannot be loaded.
/// A manual selector can still be used independently.
pub async fn list_models(provider: String) -> Result<ProviderModels, &'static str> {
    const UNAVAILABLE: &str = "Models unavailable";
    let request = async {
        let requested = provider.clone();
        let client = tokio::task::spawn_blocking(move || {
            let sources = KeyStore::open_default().model_sources().ok()?;
            sources.into_iter().find_map(|source| match source.state {
                ModelSourceState::Ready(endpoint) if endpoint.id() == requested => {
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
        let mut models = BTreeMap::new();
        for entry in entries {
            if entry.kind.is_some_and(|kind| kind != ModelWorkload::Chat) {
                continue;
            }
            let id = entry.id();
            let selector = format!("{}/{}", id.server(), id.name());
            if id.server() == provider && selector.len() <= 256 {
                models.insert(selector, entry);
            }
        }
        if models.len() > 4096 {
            return Err(UNAVAILABLE);
        }
        Ok(ProviderModels {
            provider,
            entries: models,
        })
    };
    tokio::time::timeout(Duration::from_secs(12), request)
        .await
        .map_err(|_| UNAVAILABLE)?
}

#[cfg(test)]
mod tests {
    use std::num::NonZeroU32;

    use runvil_types::ModelId;

    use super::*;

    #[test]
    fn refreshing_one_provider_preserves_other_providers_and_in_flight_turns() {
        let mut catalog = Catalog::default();
        for provider in ["first", "second"] {
            let name = format!("{provider}/chat");
            let id = ModelId::new(provider, "chat").unwrap();
            let info = ModelDescriptor::new(id, "Example", NonZeroU32::new(8192), None);
            let result = catalog.update(ProviderModels {
                provider: provider.into(),
                entries: BTreeMap::from([(name.clone(), info)]),
            });
            assert_eq!(result[&name], Some(8192));
        }
        let pending = catalog.settings("first/chat".into(), None);
        catalog.update(ProviderModels {
            provider: "first".into(),
            entries: BTreeMap::new(),
        });
        assert!(pending.profile.is_some());
        assert!(
            catalog
                .settings("first/chat".into(), None)
                .profile
                .is_none()
        );
        assert!(
            catalog
                .settings("second/chat".into(), None)
                .profile
                .is_some()
        );
    }
}
