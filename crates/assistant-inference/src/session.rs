use runvil_context::{InferenceResponse, Projection, TokenBudget};
use runvil_host::client::Model;
use runvil_types::{Error, ErrorCode, InferenceOptions, ModelId, StreamDelta, ToolOffer};
use std::sync::Arc;
use std::time::Duration;
/// A model and validated options frozen for one turn and all its follow-ups.
pub struct ModelSession {
    pub(crate) model: Model,
    pub(crate) options: InferenceOptions,
}

impl ModelSession {
    /// Resolved model descriptor used to prepare plugin offers. Manual selectors
    /// may use local metadata without a fetched deployment catalog.
    #[must_use]
    pub fn model_info(&self) -> &runvil_types::ModelDescriptor {
        self.model.model_info()
    }
    /// Canonical endpoint identity for private history binding, without credentials.
    #[must_use]
    pub fn endpoint_url(&self) -> &str {
        self.model.endpoint().base_url().url()
    }
    /// Wire dialect used to bind private replay history.
    #[must_use]
    pub fn dialect(&self) -> runvil_host::client::Dialect {
        self.model.dialect()
    }

    /// Frozen model identity.
    #[must_use]
    pub fn model_id(&self) -> &ModelId {
        self.model.model_id()
    }

    /// Input allowance after the output reserve.
    #[must_use]
    pub fn budget(&self) -> TokenBudget {
        TokenBudget::new(self.model.model_info(), self.options.max_tokens)
    }

    /// Deployment context window.
    #[must_use]
    pub fn window(&self) -> Option<u32> {
        self.model
            .model_info()
            .context
            .map(std::num::NonZeroU32::get)
    }

    /// Request one response, forwarding incremental public text chunks only.
    /// Safe display applies to preview chunks and fixed error messages. The Core
    /// response can contain private replay blocks: never display it wholesale.
    /// Conversation history, tool loops and replay policy belong to the caller.
    /// The callback runs inline and must return promptly. Previews are provisional;
    /// the returned response is authoritative and supersedes them.
    /// Dropping the future cancels local waiting, not provider effects. Runvil may
    /// retry eligible HTTP failures before a response stream is accepted. This
    /// wrapper adds no retry, and accepted streams are not replayed.
    ///
    /// # Errors
    /// Returns fixed safe guidance on provider failure or the five-minute deadline.
    pub async fn request(
        &self,
        messages: &Projection,
        offers: &[ToolOffer],
        preview: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<InferenceResponse, &'static str> {
        let request = self
            .model
            .infer(messages)
            .options(self.options.clone())
            .tools(offers)
            .on_event(Arc::new(move |event| {
                if let Some(StreamDelta::Text(text)) = event.into_delta()
                    && !text.is_empty()
                {
                    preview(text);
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
