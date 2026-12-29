//! Request one Runvil response, forwarding only public text and safe errors.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use runvil_context::{InferenceResponse, Projection, TokenBudget};
use runvil_host::client::Model;
use runvil_types::{Error, ErrorCode, InferenceOptions, ModelId, StreamDelta, ToolOffer};
use tokio::sync::mpsc;

use crate::Activity;

pub(super) trait Inference {
    fn model_id(&self) -> &ModelId;

    fn window(&self) -> Option<u32>;

    // Usable input allowance after reserving output, when known.
    fn budget(&self) -> TokenBudget {
        TokenBudget::from_input_limit(None)
    }

    async fn request(
        &mut self,
        messages: &Projection,
        offers: &[ToolOffer],
        progress: &mpsc::Sender<Activity>,
    ) -> Result<InferenceResponse, &'static str>;
}

pub(super) struct Runvil {
    pub model: Model,
    pub options: InferenceOptions,
}

impl Inference for Runvil {
    fn model_id(&self) -> &ModelId {
        self.model.model_id()
    }

    fn budget(&self) -> TokenBudget {
        TokenBudget::new(self.model.model_info(), self.options.max_tokens)
    }

    fn window(&self) -> Option<u32> {
        self.model
            .model_info()
            .context
            .map(std::num::NonZeroU32::get)
    }

    async fn request(
        &mut self,
        messages: &Projection,
        offers: &[ToolOffer],
        progress: &mpsc::Sender<Activity>,
    ) -> Result<InferenceResponse, &'static str> {
        let events = progress.clone();
        let saturated = AtomicBool::new(false);
        let request = self
            .model
            .infer(messages)
            .options(self.options.clone())
            .tools(offers)
            .on_event(Arc::new(move |event| {
                // Stop sending previews on overflow. The authoritative response
                // replaces them, and tool decisions always use a reliable send.
                if let Some(StreamDelta::Text(text)) = event.into_delta()
                    && !text.is_empty()
                    && !saturated.load(Ordering::Relaxed)
                    && events.try_send(Activity::Preview(text)).is_err()
                {
                    saturated.store(true, Ordering::Relaxed);
                }
            }));
        tokio::time::timeout(Duration::from_secs(300), request)
            .await
            .map_err(|_| TIMEOUT)?
            .map_err(|error| request_failure(&error))
    }
}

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
