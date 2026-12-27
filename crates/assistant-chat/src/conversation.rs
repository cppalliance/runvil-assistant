//! Keep returned answers, including partial text. Dropping an unfinished request discards its prompt.

use assistant_plugins::Tools;
use runvil_types::Message;
use tokio::sync::mpsc;

use crate::{Activity, ModelSettings, Question, inference::Inference, turn};

/// History for one chat in the current desktop session.
#[derive(Default)]
pub struct Conversation {
    history: Vec<Message>,
}

/// The final visible response, which supersedes any streaming preview.
#[derive(Debug)]
pub struct Answer {
    /// Displayable text only.
    pub text: String,
    /// Whether the provider stopped before reaching a normal end. The
    /// visible text is still included in the next request.
    pub partial: bool,
    /// Total tokens reported by the last inference, including the prompt.
    pub tokens: Option<u32>,
    /// Effective context window in tokens, if known for this deployment.
    pub window: Option<u32>,
}

impl Conversation {
    /// Ask a configured Runvil model, with the preceding successful exchanges.
    /// Drain progress concurrently with this future. A full channel delays
    /// public updates, reviews and tool results. Send false to decline a call
    /// and continue. Dropping its decision sender aborts the turn.
    ///
    /// Every returned answer enters history, including a partial answer.
    /// Dropping this future cancels local work but cannot undo provider
    /// usage. Retrying starts a fresh turn with fresh tool approvals.
    ///
    /// # Errors
    /// Returns a user-facing diagnosis on invalid input, missing configuration,
    /// timeout or provider failure. The conversation is unchanged on error.
    pub async fn ask(
        &mut self,
        settings: ModelSettings,
        mut question: Question,
        progress: mpsc::Sender<Activity>,
    ) -> Result<Answer, &'static str> {
        let project = question.project.take();
        let (message, snapshot) = question.prepare()?;
        let model = settings.open().await?;
        let tools = Tools::open(&snapshot, project).await?;
        self.run(message, model, tools, progress).await
    }

    async fn run(
        &mut self,
        message: Message,
        model: impl Inference,
        tools: Tools,
        progress: mpsc::Sender<Activity>,
    ) -> Result<Answer, &'static str> {
        // Only a returned answer commits the prompt and all its tool exchanges.
        let mut messages = self.history.clone();
        messages.push(message);
        let answer = turn::run(&mut messages, model, tools, progress).await?;
        self.history = messages;
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use assistant_plugins::Snapshot;
    use runvil_types::{
        InferenceResponse, InferenceStopReason, MessageRole, ToolCall, ToolExecutor, ToolOffer,
    };
    use tokio::sync::oneshot;

    use super::*;

    struct SingleResponse(Option<InferenceResponse>);

    impl Inference for SingleResponse {
        fn window(&self) -> Option<u32> {
            Some(8192)
        }

        fn request(
            &mut self,
            messages: &[Message],
            _offers: &[ToolOffer],
            _progress: &mpsc::Sender<Activity>,
        ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
            if self.0.is_none() {
                assert_eq!(messages.last().unwrap().role(), MessageRole::Tool);
            }
            std::future::ready(self.0.take().ok_or("Inference failed."))
        }
    }

    fn shell_request() -> SingleResponse {
        let call = ToolCall {
            id: "first".into(),
            name: "Shell".into(),
            arguments: [("command".to_owned(), "pwd".into())].into_iter().collect(),
            executor: ToolExecutor::Client,
        };
        SingleResponse(Some(
            InferenceResponse::tool_calls("test", vec![call]).unwrap(),
        ))
    }

    async fn review(rx: &mut mpsc::Receiver<Activity>) -> oneshot::Sender<bool> {
        assert!(matches!(rx.recv().await, Some(Activity::Update(_))));
        let Some(Activity::Review {
            step: 1, decision, ..
        }) = rx.recv().await
        else {
            panic!("expected review");
        };
        decision
    }

    #[tokio::test]
    async fn stopping_at_review_discards_the_prompt_and_invalidates_the_decision() {
        let previous = vec![Message::user("First"), Message::assistant("Done")];
        let mut chat = Conversation {
            history: previous.clone(),
        };
        let tools = Tools::open(&Snapshot::default(), None).await.unwrap();
        let (tx, mut rx) = mpsc::channel(2);
        let decision = tokio::select! {
            result = chat.run(Message::user("Second"), shell_request(), tools, tx) => {
                panic!("finished before approval: {result:?}");
            }
            decision = review(&mut rx) => decision,
        };
        assert!(decision.send(true).is_err());
        assert!(rx.try_recv().is_err());
        assert_eq!(chat.history, previous);
    }

    #[tokio::test]
    async fn failed_followup_discards_tool_exchanges_but_keeps_the_last_partial_answer() {
        let mut chat = Conversation::default();
        let partial = InferenceResponse::new(
            "test",
            vec![Message::assistant("Part")],
            InferenceStopReason::Length,
        )
        .unwrap();
        let tools = Tools::open(&Snapshot::default(), None).await.unwrap();
        let answer = chat
            .run(
                Message::user("First"),
                SingleResponse(Some(partial)),
                tools,
                mpsc::channel(1).0,
            )
            .await
            .unwrap();
        assert!(answer.partial);
        assert_eq!(answer.window, Some(8192));

        let tools = Tools::open(&Snapshot::default(), None).await.unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let turn = chat.run(Message::user("Second"), shell_request(), tools, tx);
        let decline = async {
            review(&mut rx).await.send(false).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Output {
                    step: 1,
                    approved: false,
                    ..
                })
            ));
        };
        let (result, ()) = tokio::join!(turn, decline);
        assert_eq!(result.unwrap_err(), "Inference failed.");
        assert_eq!(
            chat.history,
            [Message::user("First"), Message::assistant("Part")]
        );
    }

    #[tokio::test]
    async fn invalid_turns_do_not_enter_history() {
        let mut chat = Conversation::default();
        for (model, text) in [(" ", "Hello"), ("openai/model", " ")] {
            assert!(
                chat.ask(
                    crate::Catalog::default().settings(model.to_owned(), None),
                    Question::new(text.to_owned()),
                    mpsc::channel(1).0
                )
                .await
                .is_err()
            );
        }
        assert_eq!(chat.history.len(), 0);
    }
}
