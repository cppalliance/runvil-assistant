//! Adapt public inference previews to the bounded chat activity channel.
use crate::Activity;
use runvil_context::{InferenceResponse, Projection, TokenBudget};
use runvil_types::{ModelId, ToolOffer};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::mpsc;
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

impl Inference for assistant_inference::ModelSession {
    fn model_id(&self) -> &ModelId {
        self.model_id()
    }
    fn window(&self) -> Option<u32> {
        self.window()
    }
    fn budget(&self) -> TokenBudget {
        self.budget()
    }
    async fn request(
        &mut self,
        messages: &Projection,
        offers: &[ToolOffer],
        progress: &mpsc::Sender<Activity>,
    ) -> Result<InferenceResponse, &'static str> {
        let events = progress.clone();
        let saturated = AtomicBool::new(false);
        assistant_inference::ModelSession::request(
            self,
            messages,
            offers,
            Arc::new(move |text| {
                if !saturated.load(Ordering::Relaxed)
                    && events.try_send(Activity::Preview(text)).is_err()
                {
                    saturated.store(true, Ordering::Relaxed);
                }
            }),
        )
        .await
    }
}
