//! Model discovery and per-turn settings backed by the shared Runvil daemon.
//! The window receives identifiers and context limits, never credentials or raw errors.

use std::collections::BTreeMap;
use std::num::NonZeroU32;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use runvil_host::client::{
    BrokerConfig, Dialect, GatewayBroker, GatewayConfig, ModelsListResponse, provider_by_name,
};
use runvil_host::daemon::DaemonConfig;
use runvil_host::providers::apply_profile;
use runvil_types::{
    Error, ErrorCode, ErrorFact, InferenceOptions, ModelControlSupport, ModelDescriptor, ModelId,
    ModelWorkload, ThinkingRequest, ThinkingSupport,
};

use crate::gateway::{GatewaySlot, is_stale_daemon_error};
use crate::session::ModelSession;

const MODELS_UNAVAILABLE: &str = "Models unavailable";
const INVALID_MODEL_OR_CREDS: &str = "Check the model name and provider credentials in Runvil.";
const DAEMON_UNREACHABLE: &str =
    "Could not reach the Runvil daemon. Check `runvil service status` and try again.";

enum FetchError {
    Daemon(&'static str),
    Gateway(Error),
}

/// The user's model choice for one turn, including its tool follow-ups.
pub struct ModelSettings {
    selector: String,
    effort: Option<String>,
    max_tokens: Option<NonZeroU32>,
    profile: Option<ModelDescriptor>,
    gateway: Arc<GatewaySlot>,
}

/// A single completed Runvil discovery. Canceled lookups are discarded.
pub struct ProviderModels {
    provider: String,
    entries: BTreeMap<String, ModelDescriptor>,
}

/// Deployment snapshots requested in one app session. Clone this handle for
/// each connection so reconnecting preserves the last completed discoveries.
#[derive(Clone)]
pub struct Catalog {
    entries: Arc<Mutex<BTreeMap<String, ModelDescriptor>>>,
    gateway: Arc<GatewaySlot>,
}

impl Default for Catalog {
    fn default() -> Self {
        Self {
            entries: Arc::new(Mutex::new(BTreeMap::new())),
            gateway: Arc::new(GatewaySlot::new_default()),
        }
    }
}

impl Catalog {
    /// Creates a catalog backed by a local Runvil daemon with an explicit
    /// [`DaemonConfig`].
    #[must_use]
    pub fn with_daemon(config: DaemonConfig) -> Self {
        Self {
            entries: Arc::new(Mutex::new(BTreeMap::new())),
            gateway: Arc::new(GatewaySlot::with_daemon(config)),
        }
    }

    /// Creates a catalog connected directly to an explicit Runvil Gateway
    /// without invoking local daemon auto-start.
    #[must_use]
    pub fn with_gateway(config: GatewayConfig) -> Self {
        Self {
            entries: Arc::new(Mutex::new(BTreeMap::new())),
            gateway: Arc::new(GatewaySlot::with_gateway(config)),
        }
    }

    fn entries(&self) -> MutexGuard<'_, BTreeMap<String, ModelDescriptor>> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn cached_descriptor(&self, selector: &str) -> Option<ModelDescriptor> {
        let trimmed = selector.trim();
        let entries = self.entries();
        if let Some(info) = entries.get(trimmed) {
            return Some(info.clone());
        }
        let (server, name) = BrokerConfig::selector_parts(trimmed)?;
        let canonical = format!("{server}/{name}");
        entries.get(&canonical).cloned()
    }

    /// Saved role names and model selectors reported by the Runvil daemon.
    /// Does not contact upstream providers or read raw provider API keys.
    /// Empty settings leave manual selection available.
    pub async fn saved_models(&self) -> BTreeMap<String, String> {
        let Ok((_, _, list)) = fetch_models_retrying(&self.gateway, None, Some(false)).await else {
            return BTreeMap::new();
        };
        let Some(selection) = list.selection else {
            return BTreeMap::new();
        };
        let mut roles = BTreeMap::new();
        for (role, id) in selection.role_models {
            roles.insert(
                role.as_str().to_owned(),
                format!("{}/{}", id.server(), id.name()),
            );
        }
        if let Some(id) = selection.selected_model {
            roles
                .entry("default".to_owned())
                .or_insert_with(|| format!("{}/{}", id.server(), id.name()));
        }
        roles
    }

    /// Configured providers that can list models through the Runvil daemon.
    pub async fn providers(&self) -> Vec<String> {
        let list = match fetch_models_retrying(&self.gateway, None, Some(true)).await {
            Ok((_, _, list)) => list,
            Err(_) => match fetch_models_retrying(&self.gateway, None, Some(false)).await {
                Ok((_, _, list)) => list,
                Err(_) => return Vec::new(),
            },
        };
        let mut ids: Vec<String> = list
            .data
            .iter()
            .filter(|entry| {
                entry
                    .runvil
                    .kind
                    .is_none_or(|kind| kind == ModelWorkload::Chat)
            })
            .map(|entry| entry.runvil.id().server().to_owned())
            .collect();
        if let Some(selection) = &list.selection {
            if let Some(id) = &selection.selected_model {
                ids.push(id.server().to_owned());
            }
            for id in selection.role_models.values() {
                ids.push(id.server().to_owned());
            }
        }
        ids.sort_unstable();
        ids.dedup();
        ids
    }

    /// Replace just this provider's results and return the selectors and
    /// context limits safe to display in the picker (`None` means unknown).
    /// Previously frozen `ModelSettings` remain unchanged.
    #[must_use]
    pub fn update(&self, loaded: ProviderModels) -> BTreeMap<String, Option<u32>> {
        let windows = loaded
            .entries
            .iter()
            .map(|(name, info)| (name.clone(), info.context.map(NonZeroU32::get)))
            .collect();
        let mut entries = self.entries();
        entries.retain(|_, info| info.id().server() != loaded.provider);
        entries.extend(loaded.entries);
        windows
    }

    /// Freeze one model choice for the whole turn. Unknown selectors still
    /// resolve through the daemon without an upstream discovery lookup.
    #[must_use]
    pub fn settings(&self, selector: String, effort: Option<String>) -> ModelSettings {
        ModelSettings {
            profile: self.cached_descriptor(&selector),
            selector,
            effort,
            max_tokens: None,
            gateway: Arc::clone(&self.gateway),
        }
    }

    /// Levels usable alongside tool calls for this verified deployment.
    /// Missing or unrecognized models offer no override.
    pub async fn effort_levels(&self, selector: String) -> Vec<String> {
        if let Some(profile) = self.cached_descriptor(&selector) {
            return available(&profile);
        }
        let Ok(id) = parse_selector(&selector) else {
            return Vec::new();
        };
        let Ok((_, _, list)) =
            fetch_models_retrying(&self.gateway, Some(id.server()), Some(false)).await
        else {
            return Vec::new();
        };
        let info = list
            .data
            .into_iter()
            .map(|entry| entry.runvil)
            .find(|descriptor| descriptor.id() == &id)
            .unwrap_or_else(|| local_descriptor(&id));
        available(&info)
    }

    /// Request a single configured endpoint's chat models after user selection.
    /// Pass a completed listing to [`Self::update`] if it is still wanted.
    ///
    /// # Errors
    /// Fails if the Runvil daemon cannot be started or reached, or if the
    /// provider's catalog cannot be loaded. A manual selector can still be
    /// used independently.
    pub async fn list_models(&self, provider: String) -> Result<ProviderModels, &'static str> {
        let trimmed = provider.trim();
        if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
            return Err(MODELS_UNAVAILABLE);
        }
        let provider = trimmed.to_owned();
        let gateway = Arc::clone(&self.gateway);
        let request = async {
            let (_, _, list) = fetch_models_retrying(&gateway, Some(&provider), Some(true))
                .await
                .map_err(|err| match err {
                    FetchError::Daemon(msg) => msg,
                    FetchError::Gateway(_) => MODELS_UNAVAILABLE,
                })?;
            let mut models = BTreeMap::new();
            for entry in list.data {
                let descriptor = entry.runvil;
                if descriptor
                    .kind
                    .is_some_and(|kind| kind != ModelWorkload::Chat)
                {
                    continue;
                }
                let id = descriptor.id();
                let selector = format!("{}/{}", id.server(), id.name());
                if id.server() == provider && selector.len() <= 256 {
                    models.insert(selector, descriptor);
                }
            }
            if models.len() > 4096 {
                return Err(MODELS_UNAVAILABLE);
            }
            Ok(ProviderModels {
                provider,
                entries: models,
            })
        };
        tokio::time::timeout(Duration::from_secs(12), request)
            .await
            .map_err(|_| MODELS_UNAVAILABLE)?
    }
}

async fn fetch_models_retrying(
    gateway: &GatewaySlot,
    provider: Option<&str>,
    discover: Option<bool>,
) -> Result<(u64, GatewayBroker, ModelsListResponse), FetchError> {
    let (generation, broker) = gateway.broker().await.map_err(FetchError::Daemon)?;
    match broker.fetch_models(provider, discover).await {
        Ok(list) => Ok((generation, broker, list)),
        Err(err) if is_stale_daemon_error(&err) => {
            let Some((fresh_gen, fresh_broker)) = gateway
                .refresh_if_restarted(generation)
                .await
                .map_err(FetchError::Daemon)?
            else {
                return Err(FetchError::Gateway(err));
            };
            let list = fresh_broker
                .fetch_models(provider, discover)
                .await
                .map_err(FetchError::Gateway)?;
            Ok((fresh_gen, fresh_broker, list))
        }
        Err(err) => Err(FetchError::Gateway(err)),
    }
}

fn parse_selector(selector: &str) -> Result<ModelId, &'static str> {
    let trimmed = selector.trim();
    if trimmed.is_empty() {
        return Err("Choose a model first.");
    }
    let Some((server, name)) = BrokerConfig::selector_parts(trimmed) else {
        return Err(INVALID_MODEL_OR_CREDS);
    };
    ModelId::new(server, name).map_err(|_| INVALID_MODEL_OR_CREDS)
}

fn local_descriptor(id: &ModelId) -> ModelDescriptor {
    let responses = id
        .server()
        .eq_ignore_ascii_case(Dialect::OpenAiResponses.as_str());
    let provider_lookup = if responses { "openai" } else { id.server() };
    if let Some(spec) = provider_by_name(provider_lookup) {
        let dialect = if responses {
            Dialect::OpenAiResponses
        } else {
            spec.dialect
        };
        let desc = format!("Direct {} model `{}`", spec.display_name, id.name());
        let mut info = ModelDescriptor::new(id.clone(), desc, None, None)
            .with_kind(ModelWorkload::Chat)
            .with_provider(&spec.name);
        apply_profile(&spec.name, dialect, &mut info);
        info
    } else {
        let desc = format!("Gateway model `{}/{}`", id.server(), id.name());
        ModelDescriptor::new(id.clone(), desc, None, None).with_kind(ModelWorkload::Chat)
    }
}

fn resolve_dialect(info: &ModelDescriptor) -> Dialect {
    if info
        .id()
        .server()
        .eq_ignore_ascii_case(Dialect::OpenAiResponses.as_str())
    {
        return Dialect::OpenAiResponses;
    }
    info.provider()
        .and_then(provider_by_name)
        .or_else(|| provider_by_name(info.id().server()))
        .map_or(Dialect::OpenAi, |spec| spec.dialect)
}

fn is_provider_setup_error(error: &Error) -> bool {
    matches!(
        error.code,
        ErrorCode::NotFound | ErrorCode::InvalidValue | ErrorCode::Unavailable
    ) || matches!(
        error
            .facts
            .get(&ErrorFact::Reason)
            .and_then(serde_json::Value::as_str),
        Some("provider_auth" | "provider_config" | "invalid_config")
    )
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
    /// Every request is revalidated; incompatible later offers fail rather than
    /// changing the frozen options.
    ///
    /// # Errors
    /// Returns safe configuration, daemon bootstrap, or capability guidance
    /// without provider diagnostics or credentials.
    pub async fn open(self, has_tools: bool) -> Result<ModelSession, &'static str> {
        Box::pin(self.open_inner(has_tools)).await
    }

    async fn open_inner(self, has_tools: bool) -> Result<ModelSession, &'static str> {
        let id = parse_selector(&self.selector)?;
        let (generation, broker, info) = if let Some(info) = self.profile {
            if info.id() != &id || info.kind.is_some_and(|kind| kind != ModelWorkload::Chat) {
                return Err("Reload the model list or choose another model.");
            }
            let (generation, broker) = self.gateway.broker().await?;
            (generation, broker, info)
        } else {
            let (generation, broker, list) =
                fetch_models_retrying(&self.gateway, Some(id.server()), Some(false))
                    .await
                    .map_err(|err| match err {
                        FetchError::Daemon(msg) => msg,
                        FetchError::Gateway(gateway_err)
                            if is_provider_setup_error(&gateway_err) =>
                        {
                            INVALID_MODEL_OR_CREDS
                        }
                        FetchError::Gateway(_) => DAEMON_UNREACHABLE,
                    })?;
            let info = match list
                .data
                .into_iter()
                .map(|entry| entry.runvil)
                .find(|descriptor| descriptor.id() == &id)
            {
                Some(descriptor) => {
                    if descriptor
                        .kind
                        .is_some_and(|kind| kind != ModelWorkload::Chat)
                    {
                        return Err("Reload the model list or choose another model.");
                    }
                    descriptor
                }
                None => local_descriptor(&id),
            };
            (generation, broker, info)
        };

        let options = inference_options(&info, self.effort, self.max_tokens, has_tools)?;
        let dialect = resolve_dialect(&info);
        let endpoint_url = self.gateway.replay_endpoint_id().await;
        Ok(ModelSession {
            gateway: self.gateway,
            connection: Mutex::new((generation, broker)),
            endpoint_url,
            info,
            dialect,
            options,
        })
    }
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
        let gateway = GatewayConfig::from_url("http://127.0.0.1:18190").unwrap();
        let catalog = Catalog::with_gateway(gateway);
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

    #[test]
    fn resolve_dialect_maps_known_providers_and_openai_responses() {
        let cases = [
            ("anthropic", Some("anthropic"), Dialect::Anthropic),
            ("gemini", Some("gemini"), Dialect::Gemini),
            ("openai", Some("openai"), Dialect::OpenAi),
            ("openai-responses", Some("openai"), Dialect::OpenAiResponses),
            ("custom-vllm", None, Dialect::OpenAi),
        ];
        for (server, provider, expected) in cases {
            let id = ModelId::new(server, "model").unwrap();
            let mut info = ModelDescriptor::new(id, "Example", None, None);
            if let Some(name) = provider {
                info = info.with_provider(name);
            }
            assert_eq!(resolve_dialect(&info), expected);
        }
    }
}

#[cfg(test)]
#[path = "tool_options_tests.rs"]
mod tool_options_tests;
