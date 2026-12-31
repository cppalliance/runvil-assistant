//! Discovery uses only the endpoints Runvil considers ready. The window
//! receives identifiers and context limits, never credentials or raw errors.

use std::collections::BTreeMap;
use std::num::NonZeroU32;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use crate::session::ModelSession;
use runvil_host::client::{BrokerConfig, BrokerPool, Endpoint, Model};
use runvil_host::keys::{KeyStore, ModelSourceState};
use runvil_types::{
    InferenceOptions, ModelControlSupport, ModelDescriptor, ModelWorkload, ThinkingRequest,
    ThinkingSupport,
};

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
    max_tokens: Option<NonZeroU32>,
    profile: Option<ModelDescriptor>,
    pool: BrokerPool,
    #[cfg(test)]
    endpoints: Option<Vec<Endpoint>>,
}

/// A single completed Runvil discovery. Canceled lookups are discarded.
pub struct ProviderModels {
    provider: String,
    entries: BTreeMap<String, ModelDescriptor>,
}

/// Deployment snapshots requested in one app session. Clone this handle for
/// each connection so reconnecting preserves the last completed discoveries.
#[derive(Clone, Default)]
pub struct Catalog {
    entries: Arc<Mutex<BTreeMap<String, ModelDescriptor>>>,
    pool: BrokerPool,
    #[cfg(test)]
    endpoints: Option<Vec<Endpoint>>,
}

impl Catalog {
    fn entries(&self) -> MutexGuard<'_, BTreeMap<String, ModelDescriptor>> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Replace just this provider's results and return the selectors and
    /// context limits safe to display in the picker (`None` means unknown).
    /// Previously frozen `ModelSettings` remain unchanged.
    #[must_use]
    pub fn update(&self, loaded: ProviderModels) -> BTreeMap<String, Option<u32>> {
        let windows = loaded
            .entries
            .iter()
            .map(|(name, info)| (name.clone(), info.context.map(std::num::NonZeroU32::get)))
            .collect();
        let mut entries = self.entries();
        entries.retain(|_, info| info.id().server() != loaded.provider);
        entries.extend(loaded.entries);
        windows
    }

    /// Freeze one model choice for the whole turn. Unknown selectors still
    /// use local Runvil settings, without a network lookup.
    #[must_use]
    pub fn settings(&self, selector: String, effort: Option<String>) -> ModelSettings {
        ModelSettings {
            profile: self.entries().get(selector.trim()).cloned(),
            selector,
            effort,
            max_tokens: None,
            pool: self.pool.clone(),
            #[cfg(test)]
            endpoints: self.endpoints.clone(),
        }
    }

    /// Levels usable alongside tool calls for this verified deployment.
    /// Missing or unrecognized models offer no override.
    pub async fn effort_levels(&self, selector: String) -> Vec<String> {
        let profile = self.entries().get(selector.trim()).cloned();
        resolve(
            selector,
            profile,
            self.pool.clone(),
            #[cfg(test)]
            self.endpoints.clone(),
        )
        .await
        .map(|model| available(model.model_info()))
        .unwrap_or_default()
    }

    /// Request a single configured endpoint's chat models after user selection.
    /// Pass a completed listing to [`Self::update`] if it is still wanted.
    ///
    /// # Errors
    /// Fails if the endpoint is unavailable or its catalog cannot be loaded.
    /// A manual selector can still be used independently.
    pub async fn list_models(&self, provider: String) -> Result<ProviderModels, &'static str> {
        const UNAVAILABLE: &str = "Models unavailable";
        let pool = self.pool.clone();
        let request = async {
            let (provider, client) = tokio::task::spawn_blocking(move || {
                let endpoint = ready_endpoints().find(|route| route.id() == provider)?;
                Some((provider, pool.client(endpoint).ok()?))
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
}

fn available(info: &ModelDescriptor) -> Vec<String> {
    // A catalog can list levels without confirming that thinking is usable.
    let mut levels = info.effort_levels.clone();
    levels.retain(|level| inference_options(info, Some(level.clone()), None, true).is_ok());
    levels
}

fn inference_options(
    info: &ModelDescriptor,
    effort: Option<String>,
    max_tokens: Option<NonZeroU32>,
    has_tools: bool,
) -> Result<InferenceOptions, &'static str> {
    let mut options = InferenceOptions::default();
    if let Some(cap) = max_tokens {
        options = options.with_max_tokens(cap);
    }
    if let Some(level) = effort {
        if !info.effort_levels.contains(&level) {
            return Err(
                "This reasoning effort is unavailable. Choose a different level or Default.",
            );
        }
        options = options.with_effort(level);
    } else if has_tools
        && info.controls.tools == ModelControlSupport::WithoutThinking
        && info.thinking == Some(ThinkingSupport::Switchable)
        && info.controls.default_thinking != Some(false)
    {
        options = options.with_thinking(ThinkingRequest::Disabled);
    }
    // Check compatibility before opening plugins. Runvil applies transport
    // defaults when it prepares each request, including tool follow-ups.
    options.resolve_for(info, has_tools).map_err(|_| {
        if max_tokens.is_some() {
            "These model settings cannot be used together. Change the generated-token limit, model or reasoning level."
        } else if has_tools {
            "These model settings cannot be used with tools. Choose another model or reasoning level."
        } else {
            "These model settings are unavailable. Choose another model or reasoning level."
        }
    })?;
    Ok(options)
}

async fn resolve(
    selector: String,
    profile: Option<ModelDescriptor>,
    pool: BrokerPool,
    #[cfg(test)] override_endpoints: Option<Vec<Endpoint>>,
) -> Result<Model, &'static str> {
    if selector.trim().is_empty() {
        return Err("Choose a model first.");
    }
    tokio::task::spawn_blocking(move || {
        #[cfg(test)]
        let endpoints = match override_endpoints {
            Some(endpoints) => endpoints,
            None => KeyStore::open_default()
                .endpoints()
                .map_err(|_| "Could not read Runvil settings.")?,
        };
        #[cfg(not(test))]
        let endpoints = KeyStore::open_default()
            .endpoints()
            .map_err(|_| "Could not read Runvil settings.")?;
        let (endpoint, id) = BrokerConfig::new(endpoints)
            .resolve_model(selector.trim())
            .map_err(|_| "Check the model name and provider credentials in Runvil.")?;
        let model = pool
            .client(endpoint)
            .and_then(|client| client.model(id.name()))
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
    /// Limit generated tokens in each request of this turn, including reasoning
    /// where the model counts it. None keeps model defaults. Tool follow-ups use
    /// the same limit; this is not a whole-turn or spending limit.
    /// Compatibility is checked by [`Self::open`] before plugin or model work.
    ///
    /// ```
    /// use assistant_inference::Catalog;
    /// use std::num::NonZeroU32;
    /// let settings = Catalog::default()
    ///     .settings("local/chat".into(), None)
    ///     .with_max_tokens(NonZeroU32::new(1024));
    /// ```
    #[must_use]
    pub fn with_max_tokens(mut self, max_tokens: Option<NonZeroU32>) -> Self {
        self.max_tokens = max_tokens;
        self
    }

    /// Prepare the frozen model and validate tool compatibility.
    /// Pass `has_tools = true` when tools may be offered or already occur in
    /// conversation history during this turn, including its follow-up requests.
    /// Every request is revalidated by Core; incompatible later offers fail
    /// rather than changing the frozen options.
    ///
    /// # Errors
    /// Returns safe configuration or capability guidance without provider diagnostics.
    pub async fn open(self, has_tools: bool) -> Result<ModelSession, &'static str> {
        let model = resolve(
            self.selector,
            self.profile,
            self.pool,
            #[cfg(test)]
            self.endpoints,
        )
        .await?;
        let options =
            inference_options(model.model_info(), self.effort, self.max_tokens, has_tools)?;
        Ok(ModelSession { model, options })
    }
}

fn ready_endpoints() -> impl Iterator<Item = Endpoint> {
    KeyStore::open_default()
        .model_sources()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|source| match source.state {
            ModelSourceState::Ready(endpoint) => Some(endpoint),
            _ => None,
        })
}

/// Configured providers that can list models. Reads local settings only.
pub async fn providers() -> Vec<String> {
    tokio::task::spawn_blocking(|| {
        let mut ids: Vec<_> = ready_endpoints()
            .map(|route| route.id().to_owned())
            .collect();
        ids.sort_unstable();
        ids.dedup();
        ids
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use std::num::NonZeroU32;

    use runvil_types::ModelId;

    use super::*;

    #[test]
    fn listed_efforts_with_unknown_thinking_leave_default_usable() {
        let id = ModelId::new("example", "chat").unwrap();
        let info = ModelDescriptor::new(id, "Example", None, None)
            .with_effort_levels(vec!["low".into(), "high".into()]);
        assert_eq!(available(&info), Vec::<String>::new());
        assert!(inference_options(&info, Some("high".into()), None, true).is_err());
        assert_eq!(
            inference_options(&info, None, None, true).unwrap(),
            InferenceOptions::default()
        );
    }

    #[test]
    fn the_picker_keeps_only_usable_efforts_in_catalog_order() {
        use ModelControlSupport::{Supported, Unsupported, WithoutThinking};
        use ThinkingSupport::{Always, Never, Switchable};

        let id = ModelId::new("example", "chat").unwrap();
        for (tools, thinking, usable) in [
            (Supported, Some(Switchable), true),
            (Supported, Some(Always), true),
            (Supported, None, false),
            (Supported, Some(Never), false),
            (Unsupported, Some(Always), false),
            (WithoutThinking, Some(Switchable), false),
        ] {
            let mut info = ModelDescriptor::new(id.clone(), "Example", None, thinking)
                .with_effort_levels(vec!["high".into(), "bad name".into(), "low".into()]);
            info.controls.tools = tools;
            let expected: &[&str] = if usable { &["high", "low"] } else { &[] };
            assert_eq!(available(&info), expected);
        }
    }

    #[test]
    fn reconnects_share_limits_and_efforts_without_changing_active_turns_or_other_apps() {
        let app = Catalog::default();
        let first = app.clone();
        let load = |window, level: &str| {
            let id = ModelId::new("example", "chat").unwrap();
            let info = ModelDescriptor::new(
                id,
                "Example",
                NonZeroU32::new(window),
                Some(ThinkingSupport::Switchable),
            )
            .with_effort_levels(vec![level.into()]);
            ProviderModels {
                provider: "example".into(),
                entries: BTreeMap::from([("example/chat".into(), info)]),
            }
        };
        assert_eq!(first.update(load(8192, "low"))["example/chat"], Some(8192));
        let pending = first.settings("example/chat".into(), Some("low".into()));
        drop(first);

        let reconnected = app.clone();
        let settings = |catalog: &Catalog| catalog.settings("example/chat".into(), None);
        assert_eq!(settings(&reconnected).profile, pending.profile);
        assert_eq!(
            reconnected.update(load(16_384, "high"))["example/chat"],
            Some(16_384)
        );
        let current = settings(&app).profile.unwrap();
        assert_eq!(current.context, NonZeroU32::new(16_384));
        assert_eq!(available(&current), ["high"]);
        let frozen = pending.profile.unwrap();
        assert_eq!(frozen.context, NonZeroU32::new(8192));
        assert_eq!(available(&frozen), ["low"]);
        assert_eq!(pending.effort.as_deref(), Some("low"));
        assert!(settings(&Catalog::default()).profile.is_none());
    }

    #[test]
    fn refreshing_one_provider_preserves_other_providers_and_in_flight_turns() {
        let catalog = Catalog::default();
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
        let removed = catalog.update(ProviderModels {
            provider: "first".into(),
            entries: BTreeMap::new(),
        });
        assert!(removed.is_empty());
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

    #[tokio::test]
    async fn effort_levels_reflects_catalog_updates_without_changing_frozen_settings() {
        let provider = runvil_host::client::provider_by_name("openai").unwrap();
        let endpoint = Endpoint::new(
            "example",
            provider,
            runvil_host::client::BaseUrl::new("http://127.0.0.1:11434/v1").unwrap(),
            None,
        )
        .unwrap();
        let catalog = Catalog {
            endpoints: Some(vec![endpoint]),
            ..Catalog::default()
        };
        let load = |levels: &[&str]| {
            let id = ModelId::new("example", "chat").unwrap();
            let mut info = ModelDescriptor::new(
                id,
                "Example",
                NonZeroU32::new(8192),
                Some(ThinkingSupport::Switchable),
            )
            .with_effort_levels(levels.iter().map(|level| (*level).to_owned()).collect());
            info.controls.tools = ModelControlSupport::Supported;
            ProviderModels {
                provider: "example".into(),
                entries: BTreeMap::from([("example/chat".into(), info)]),
            }
        };

        let _ = catalog.update(load(&["low"]));
        assert_eq!(catalog.effort_levels("example/chat".into()).await, ["low"]);

        let frozen = catalog
            .settings("example/chat".into(), Some("low".into()))
            .with_max_tokens(NonZeroU32::new(1024));

        let _ = catalog.update(load(&["high", "medium"]));
        assert_eq!(
            catalog.effort_levels(" example/chat ".into()).await,
            ["high", "medium"]
        );
        assert_eq!(available(frozen.profile.as_ref().unwrap()), ["low"]);
        let session = frozen.open(true).await.unwrap();
        assert_eq!(session.model_info().effort_levels, ["low"]);
        assert_eq!(session.options.max_tokens, NonZeroU32::new(1024));
        let reset = catalog
            .settings("example/chat".into(), None)
            .with_max_tokens(NonZeroU32::new(1024))
            .with_max_tokens(None)
            .open(true)
            .await
            .unwrap();
        assert_eq!(reset.options.max_tokens, None);
        assert!(
            catalog
                .settings("example/chat".into(), None)
                .with_max_tokens(NonZeroU32::new(8192))
                .open(true)
                .await
                .is_err()
        );
    }
}

#[cfg(test)]
#[path = "tool_options_tests.rs"]
mod tool_options_tests;
