//! Loopback daemon bootstrap and shared [`GatewayBroker`] connection cache.

use std::env;
use std::fmt;
use std::num::NonZeroU64;
use std::time::Duration;

use runvil_host::client::{BrokerPool, GatewayBroker, GatewayConfig};
use runvil_host::daemon::{DaemonConfig, DaemonError, DaemonInfo, ensure_running};
use runvil_types::{Error, ErrorCode, ErrorFact, SecretString};
use tokio::sync::Mutex;

const GATEWAY_URL_ENV: &str = "RUNVIL_GATEWAY_URL";
const GATEWAY_TOKEN_ENV: &str = "RUNVIL_GATEWAY_TOKEN";
/// Stable logical endpoint URI used to bind private replay history for the
/// local `runvil serve` daemon across restarts on ephemeral loopback ports.
pub(crate) const LOCAL_DAEMON_ENDPOINT_ID: &str = "http://runvil-daemon.local";
const GATEWAY_RECEIVE_TIMEOUT: Duration = Duration::from_secs(300);
const GATEWAY_MAX_RESPONSE_BYTES: NonZeroU64 = match NonZeroU64::new(16 * 1024 * 1024) {
    Some(bytes) => bytes,
    None => panic!("16 MiB gateway response cap is non-zero"),
};

#[derive(Clone, Debug)]
enum GatewayTarget {
    /// Honors `RUNVIL_GATEWAY_URL` (and optional `RUNVIL_GATEWAY_TOKEN`),
    /// otherwise ensures the local `runvil serve` daemon is running.
    Default,
    /// Ensures a local daemon is running with an explicit [`DaemonConfig`].
    Daemon(DaemonConfig),
    /// Connects directly to an explicit [`GatewayConfig`].
    Fixed(GatewayConfig),
}

#[derive(Clone, PartialEq, Eq)]
enum ConnectionIdentity {
    Daemon { port: u16, pid: u32, token: String },
    Fixed { base_url: String },
}

impl ConnectionIdentity {
    fn replay_endpoint_id(&self) -> &str {
        match self {
            Self::Daemon { .. } => LOCAL_DAEMON_ENDPOINT_ID,
            Self::Fixed { base_url } => base_url,
        }
    }
}

impl fmt::Debug for ConnectionIdentity {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Daemon { port, pid, .. } => f
                .debug_struct("Daemon")
                .field("port", port)
                .field("pid", pid)
                .field("token", &"[REDACTED]")
                .finish(),
            Self::Fixed { base_url } => {
                f.debug_struct("Fixed").field("base_url", base_url).finish()
            }
        }
    }
}

#[derive(Clone)]
struct CachedGateway {
    generation: u64,
    identity: ConnectionIdentity,
    broker: GatewayBroker,
}

#[derive(Default)]
struct CacheState {
    next_generation: u64,
    current: Option<CachedGateway>,
}

/// Shared connection cache backed by one [`BrokerPool`] and either the local
/// `runvil serve` daemon or an explicit Runvil Gateway.
pub(crate) struct GatewaySlot {
    pool: BrokerPool,
    target: GatewayTarget,
    cache: Mutex<CacheState>,
}

impl GatewaySlot {
    pub(crate) fn new_default() -> Self {
        Self::new(GatewayTarget::Default)
    }

    pub(crate) fn with_daemon(config: DaemonConfig) -> Self {
        Self::new(GatewayTarget::Daemon(config))
    }

    pub(crate) fn with_gateway(config: GatewayConfig) -> Self {
        Self::new(GatewayTarget::Fixed(config))
    }

    fn new(target: GatewayTarget) -> Self {
        Self {
            pool: BrokerPool::default(),
            target,
            cache: Mutex::new(CacheState::default()),
        }
    }

    /// Returns the cached [`GatewayBroker`] and its generation, connecting on
    /// first use.
    pub(crate) async fn broker(&self) -> Result<(u64, GatewayBroker), &'static str> {
        let mut state = self.cache.lock().await;
        if let Some(cached) = &state.current {
            return Ok((cached.generation, cached.broker.clone()));
        }
        let (identity, broker) = self.connect().await?;
        let generation = store_cached(&mut state, identity, broker.clone());
        Ok((generation, broker))
    }

    /// Stable logical endpoint identity for private replay binding.
    ///
    /// Local `runvil serve` daemons share one stable URI across restarts on
    /// new ephemeral ports; explicit fixed gateways use their normalized base
    /// URL.
    pub(crate) async fn replay_endpoint_id(&self) -> String {
        let state = self.cache.lock().await;
        if let Some(cached) = &state.current {
            return cached.identity.replay_endpoint_id().to_owned();
        }
        match &self.target {
            GatewayTarget::Fixed(config) => config.base_url().url().to_owned(),
            GatewayTarget::Daemon(_) => LOCAL_DAEMON_ENDPOINT_ID.to_owned(),
            GatewayTarget::Default => non_empty_env(GATEWAY_URL_ENV)
                .and_then(|url| config_from_env(&url, None).ok())
                .map_or_else(
                    || LOCAL_DAEMON_ENDPOINT_ID.to_owned(),
                    |cfg| cfg.base_url().url().to_owned(),
                ),
        }
    }

    /// Re-probes the target after a failed request and returns a replacement
    /// broker only when the underlying daemon identity changed (different port,
    /// PID, or bearer token) or another caller already refreshed past
    /// `failed_generation` to a live daemon.
    pub(crate) async fn refresh_if_restarted(
        &self,
        failed_generation: u64,
    ) -> Result<Option<(u64, GatewayBroker)>, &'static str> {
        let mut state = self.cache.lock().await;
        let (identity, broker) = self.connect().await?;
        if let Some(cached) = &state.current
            && cached.identity == identity
        {
            if cached.generation != failed_generation {
                return Ok(Some((cached.generation, cached.broker.clone())));
            }
            return Ok(None);
        }
        let generation = store_cached(&mut state, identity, broker.clone());
        Ok(Some((generation, broker)))
    }

    async fn connect(&self) -> Result<(ConnectionIdentity, GatewayBroker), &'static str> {
        match &self.target {
            GatewayTarget::Default => {
                let env_url = non_empty_env(GATEWAY_URL_ENV);
                let env_token = non_empty_env(GATEWAY_TOKEN_ENV);
                if let Some(url) = env_url {
                    let config = config_from_env(&url, env_token.as_deref())?;
                    return self.build_fixed(config);
                }
                let info = ensure_running(&DaemonConfig::default())
                    .await
                    .map_err(|err| daemon_error_message(&err))?;
                self.build_daemon(info)
            }
            GatewayTarget::Daemon(daemon_config) => {
                let info = ensure_running(daemon_config)
                    .await
                    .map_err(|err| daemon_error_message(&err))?;
                self.build_daemon(info)
            }
            GatewayTarget::Fixed(config) => self.build_fixed(config.clone()),
        }
    }

    fn build_daemon(
        &self,
        info: DaemonInfo,
    ) -> Result<(ConnectionIdentity, GatewayBroker), &'static str> {
        let token = SecretString::new(&info.token).map_err(|_| DAEMON_CONNECT_ERROR)?;
        let config = GatewayConfig::from_url(&info.base_url())
            .map_err(|_| DAEMON_CONNECT_ERROR)?
            .with_token(token)
            .with_request_limits(GATEWAY_RECEIVE_TIMEOUT, GATEWAY_MAX_RESPONSE_BYTES);
        let broker = self
            .pool
            .gateway(config)
            .map_err(|_| DAEMON_CONNECT_ERROR)?;
        let identity = ConnectionIdentity::Daemon {
            port: info.port,
            pid: info.pid,
            token: info.token,
        };
        Ok((identity, broker))
    }

    fn build_fixed(
        &self,
        config: GatewayConfig,
    ) -> Result<(ConnectionIdentity, GatewayBroker), &'static str> {
        let base_url = config.base_url().url().to_owned();
        let broker = self
            .pool
            .gateway(config)
            .map_err(|_| DAEMON_CONNECT_ERROR)?;
        Ok((ConnectionIdentity::Fixed { base_url }, broker))
    }
}

fn store_cached(
    state: &mut CacheState,
    identity: ConnectionIdentity,
    broker: GatewayBroker,
) -> u64 {
    state.next_generation = state.next_generation.wrapping_add(1);
    let generation = state.next_generation;
    state.current = Some(CachedGateway {
        generation,
        identity,
        broker,
    });
    generation
}

fn non_empty_env(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|raw| raw.trim().to_owned())
        .filter(|val| !val.is_empty())
}

pub(crate) fn config_from_env(
    raw_url: &str,
    raw_token: Option<&str>,
) -> Result<GatewayConfig, &'static str> {
    let mut config = GatewayConfig::from_url(raw_url)
        .map_err(|_| "Invalid RUNVIL_GATEWAY_URL setting. Check the gateway URL and try again.")?
        .with_request_limits(GATEWAY_RECEIVE_TIMEOUT, GATEWAY_MAX_RESPONSE_BYTES);
    if let Some(token) = raw_token {
        if token.chars().any(char::is_control) {
            return Err(
                "Invalid RUNVIL_GATEWAY_TOKEN setting. Check the gateway token and try again.",
            );
        }
        let secret = SecretString::new(token).map_err(
            |_| "Invalid RUNVIL_GATEWAY_TOKEN setting. Check the gateway token and try again.",
        )?;
        config = config.with_token(secret);
    }
    Ok(config)
}

const DAEMON_CONNECT_ERROR: &str =
    "Could not connect to the local Runvil daemon. Check your Runvil installation and try again.";

pub(crate) fn daemon_error_message(error: &DaemonError) -> &'static str {
    match error {
        DaemonError::LaunchFailed(_) => {
            "Could not start the local Runvil daemon. Install `runvil` on PATH or set RUNVIL_BIN and try again."
        }
        DaemonError::Timeout(_) => {
            "The local Runvil daemon did not respond in time. Check `runvil service status` and try again."
        }
        _ => DAEMON_CONNECT_ERROR,
    }
}

/// Returns `true` when `error` may indicate a broken local daemon connection
/// or a rejected bearer token after a daemon restart.
///
/// Callers gate retries on [`GatewaySlot::refresh_if_restarted`] so an
/// upstream provider 401 or transport error against an unchanged daemon
/// `(port, pid, token)` is never retried.
pub(crate) fn is_stale_daemon_error(error: &Error) -> bool {
    if error.code == ErrorCode::Transport || error.provider_rejection_status() == Some(401) {
        return true;
    }
    error.code == ErrorCode::Unavailable
        && error
            .facts
            .get(&ErrorFact::HttpStatus)
            .and_then(serde_json::Value::as_u64)
            == Some(401)
}
