//! Frozen per-turn model session backed by [`GatewayBroker`].

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use runvil_context::{
    InferenceBroker as _, InferenceRequest, InferenceResponse, Projection, TokenBudget,
    chat_has_tools,
};
use runvil_host::client::{Dialect, GatewayBroker};
use runvil_types::{
    Error, ErrorCode, InferenceOptions, ModelDescriptor, ModelId, StreamDelta, StreamEventSink,
    ToolOffer,
};

use crate::gateway::{GatewaySlot, is_stale_daemon_error};

/// A model and validated options frozen for one turn and all its follow-ups.
pub struct ModelSession {
    pub(crate) gateway: Arc<GatewaySlot>,
    pub(crate) connection: Mutex<(u64, GatewayBroker)>,
    pub(crate) endpoint_url: String,
    pub(crate) info: ModelDescriptor,
    pub(crate) dialect: Dialect,
    pub(crate) options: InferenceOptions,
}

impl ModelSession {
    fn current_connection(&self) -> (u64, GatewayBroker) {
        let guard = self
            .connection
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        (guard.0, guard.1.clone())
    }

    fn update_connection(&self, generation: u64, broker: GatewayBroker) {
        let mut guard = self
            .connection
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if generation > guard.0 {
            *guard = (generation, broker);
        }
    }
    /// Resolved model descriptor used to prepare plugin offers. Manual selectors
    /// may use local metadata without a fetched deployment catalog.
    #[must_use]
    pub fn model_info(&self) -> &ModelDescriptor {
        &self.info
    }

    /// Canonical gateway endpoint identity for private history binding, without
    /// credentials.
    #[must_use]
    pub fn endpoint_url(&self) -> &str {
        &self.endpoint_url
    }

    /// Wire dialect used to bind private replay history.
    #[must_use]
    pub fn dialect(&self) -> Dialect {
        self.dialect
    }

    /// Frozen model identity.
    #[must_use]
    pub fn model_id(&self) -> &ModelId {
        self.info.id()
    }

    /// Input allowance after the output reserve.
    #[must_use]
    pub fn budget(&self) -> TokenBudget {
        TokenBudget::new(&self.info, self.options.max_tokens)
    }

    /// Deployment context window.
    #[must_use]
    pub fn window(&self) -> Option<u32> {
        self.info.context.map(std::num::NonZeroU32::get)
    }

    /// Request one response through the Runvil daemon (`POST /runvil/v1/infer`),
    /// forwarding incremental public text chunks only.
    /// Safe display applies to preview chunks and fixed error messages. The Core
    /// response can contain private replay blocks: never display it wholesale.
    /// Conversation history, tool loops and replay policy belong to the caller.
    /// The callback runs inline and must return promptly. Previews are provisional;
    /// the returned response is authoritative and supersedes them.
    /// Dropping the future cancels local waiting, not provider effects. Runvil may
    /// retry eligible HTTP failures before a response stream is accepted. This
    /// wrapper reconnects at most once if the local daemon restarted before any
    /// stream event was received, and accepted streams are never replayed.
    ///
    /// # Errors
    /// Returns fixed safe guidance on provider failure, daemon failure, or the
    /// five-minute deadline.
    pub async fn request(
        &self,
        messages: &Projection,
        offers: &[ToolOffer],
        preview: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<InferenceResponse, &'static str> {
        Box::pin(self.request_inner(messages, offers, preview)).await
    }

    async fn request_inner(
        &self,
        messages: &Projection,
        offers: &[ToolOffer],
        preview: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<InferenceResponse, &'static str> {
        let has_tools = chat_has_tools(messages, offers);
        self.options.resolve_for(&self.info, has_tools).map_err(|_| {
            if has_tools {
                "These model settings cannot be used with tools. Choose another model or reasoning level."
            } else {
                "These model settings are unavailable. Choose another model or reasoning level."
            }
        })?;
        let wire_request = InferenceRequest::new(
            self.info.id().clone(),
            messages.clone(),
            offers.to_vec(),
            self.options.clone(),
        )
        .map_err(|error| request_failure(&error))?;

        let deadline = Instant::now() + REQUEST_DEADLINE;
        let saw_event = Arc::new(AtomicBool::new(false));
        let sink = build_preview_sink(Arc::clone(&preview), Arc::clone(&saw_event));

        let (generation, broker) = self.current_connection();
        let first = tokio::time::timeout_at(
            tokio::time::Instant::from_std(deadline),
            broker.infer(wire_request.clone(), Some(sink)),
        )
        .await
        .map_err(|_| TIMEOUT)?;

        match first {
            Ok(response) => Ok(response),
            Err(error) if !saw_event.load(Ordering::Relaxed) && is_stale_daemon_error(&error) => {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return Err(TIMEOUT);
                }
                let refreshed =
                    tokio::time::timeout(remaining, self.gateway.refresh_if_restarted(generation))
                        .await
                        .map_err(|_| TIMEOUT)??;
                let Some((fresh_gen, fresh_broker)) = refreshed else {
                    return Err(request_failure(&error));
                };
                self.update_connection(fresh_gen, fresh_broker.clone());
                let retry_sink = build_preview_sink(preview, Arc::new(AtomicBool::new(false)));
                tokio::time::timeout_at(
                    tokio::time::Instant::from_std(deadline),
                    fresh_broker.infer(wire_request, Some(retry_sink)),
                )
                .await
                .map_err(|_| TIMEOUT)?
                .map_err(|retry_err| request_failure(&retry_err))
            }
            Err(error) => Err(request_failure(&error)),
        }
    }
}

fn build_preview_sink(
    preview: Arc<dyn Fn(String) + Send + Sync>,
    saw_event: Arc<AtomicBool>,
) -> StreamEventSink {
    Arc::new(move |event| {
        saw_event.store(true, Ordering::Relaxed);
        if let Some(StreamDelta::Text(text)) = event.into_delta()
            && !text.is_empty()
        {
            preview(text);
        }
    })
}

const REQUEST_DEADLINE: Duration = Duration::from_secs(300);
const TIMEOUT: &str = "The model timed out. The provider may have processed the request.";

// Only fixed messages cross the socket. Runvil's diagnostic can include
// provider response bodies, URLs, or fragments of the original prompt.
fn request_failure(error: &Error) -> &'static str {
    if error.provider_rejection_status().is_some() {
        return "The provider denied access. Check your credentials and model access in Runvil.";
    }
    match error.code {
        ErrorCode::ContextOverflow | ErrorCode::ContextExhausted => {
            "This chat reached the model’s context limit. Shorten your request, choose a model with a larger context window or start a new chat."
        }
        ErrorCode::QuotaExhausted => {
            "You’ve reached the provider’s usage limit. Check your quota or choose another provider."
        }
        ErrorCode::RateLimited => "The provider is rate limiting requests. Try again later.",
        ErrorCode::Overloaded => "The provider is at capacity. Try again later or switch models.",
        ErrorCode::Refused => {
            "The provider declined this request. Revise your message before trying again."
        }
        ErrorCode::Timeout => TIMEOUT,
        ErrorCode::Transport => {
            "The connection to the provider failed. Check your connection before trying again."
        }
        ErrorCode::Rejected => {
            "The model request failed. Check your message, attachments and model settings."
        }
        _ => "The model request failed. Check your connection and model settings.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_guidance_uses_codes_without_repeating_provider_text() {
        for (code, advice) in [
            (ErrorCode::ContextOverflow, "context limit"),
            (ErrorCode::ContextExhausted, "context limit"),
            (ErrorCode::QuotaExhausted, "quota"),
            (ErrorCode::RateLimited, "later"),
            (ErrorCode::Overloaded, "switch models"),
            (ErrorCode::Refused, "Revise"),
            (ErrorCode::Timeout, "may have processed"),
            (ErrorCode::Transport, "connection"),
            (ErrorCode::Rejected, "attachments"),
            (ErrorCode::Unavailable, "settings"),
        ] {
            let error = Error::from_text(code, "private provider text containing context length");
            let message = request_failure(&error);
            assert!(message.contains(advice));
            assert!(!message.contains("private"));
        }
    }
}
