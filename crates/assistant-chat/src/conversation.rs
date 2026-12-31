//! Keep returned answers, including partial text. Unreturned turns leave in-memory
//! history unchanged; a committed checkpoint may survive interruption.

use assistant_inference::{ModelSession, ModelSettings};
use assistant_input::{Prepared, Question};
use assistant_plugins::{ThreadPlugins, Tools};
use runvil_context::{
    Conversation as ContextConversation, InferenceResponse, Projection, Record, SharedItem,
    chat_has_tools, validate_history,
};
use runvil_host::client::{BaseUrl, Dialect};
use runvil_types::{BlockContent, InferenceStopReason, MessageRole, ModelDescriptor, ModelId};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot};

use crate::{Activity, Answer, Steering, inference::Inference, turn};

/// History and reusable plugin handles for one chat in the current desktop session.
/// Each question supplies its own files and optional project. Temporary files
/// and tool approvals expire at the end of the turn.
#[derive(Default)]
pub struct Conversation {
    history: ContextConversation,
    replay_model: Option<ReplayTarget>,
    plugins: ThreadPlugins,
}

struct Prompt {
    model: ReplayTarget,
    working: ContextConversation,
    persistent: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplayTarget {
    model: ModelId,
    endpoint: String,
    dialect: Dialect,
}

impl ReplayTarget {
    fn from_model(model: &ModelSession) -> Self {
        Self {
            model: model.model_id().clone(),
            endpoint: model.endpoint_url().to_owned(),
            dialect: model.dialect(),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    history: Vec<SharedItem>,
    replay_model: Option<ReplayTarget>,
}

#[derive(Serialize)]
struct CheckpointView<'a> {
    history: &'a Projection,
    replay_model: &'a Option<ReplayTarget>,
}

fn needs_original_model(message: &SharedItem) -> bool {
    message.replay.is_some()
        || message.blocks.iter().any(|block| {
            block.replay.is_some()
                || matches!(
                    block.kind,
                    BlockContent::Reasoning { .. } | BlockContent::Opaque(_)
                )
        })
}

fn restore_history(items: Vec<SharedItem>) -> Result<ContextConversation, runvil_types::Error> {
    validate_history(&items)?;
    let mut history = ContextConversation::default();
    let mut iter = items.into_iter().peekable();
    while let Some(item) = iter.next() {
        if item.role() != MessageRole::Assistant {
            history.push(Record::exact(item)?)?;
            continue;
        }
        let mut output = vec![item];
        while iter
            .peek()
            .is_some_and(|next| next.role() == MessageRole::Assistant)
        {
            if let Some(next) = iter.next() {
                output.push(next);
            }
        }
        let mut tool_items = Vec::new();
        while iter
            .peek()
            .is_some_and(|next| next.role() == MessageRole::Tool)
        {
            if let Some(next) = iter.next() {
                tool_items.push(next);
            }
        }
        if tool_items.is_empty() {
            for item in output {
                history.push(Record::exact(item)?)?;
            }
        } else {
            let replies = tool_items
                .iter()
                .flat_map(|item| &item.blocks)
                .filter_map(|block| match &block.kind {
                    BlockContent::ToolReply(reply) => Some(reply.clone()),
                    _ => None,
                })
                .collect();
            let response =
                InferenceResponse::new("restored", output, InferenceStopReason::ToolCalls)?;
            history.append_exchange(&response, replies)?;
        }
    }
    history.project()?;
    Ok(history)
}

impl Conversation {
    /// Reconcile history with the journal while retaining this chat's live
    /// plugin resources. Use this after an interrupted durable handoff before
    /// admitting the next turn. Read only from the private journal, never interface
    /// input. Plugin resources, credentials and permission grants are not restored.
    ///
    /// # Errors
    /// Rejects malformed history, unpaired calls, missing private model binding,
    /// and invalid endpoint identities without changing this conversation.
    pub fn restore_checkpoint(&mut self, saved: &str) -> Result<(), &'static str> {
        let mut state: Checkpoint =
            serde_json::from_str(saved).map_err(|_| "Saved conversation is invalid.")?;
        if state.history.iter().any(needs_original_model) && state.replay_model.is_none() {
            return Err("Saved conversation is missing its private model binding.");
        }
        if let Some(target) = &mut state.replay_model {
            BaseUrl::new(&target.endpoint)
                .map_err(|_| "Saved conversation has an invalid model endpoint.")?
                .url()
                .clone_into(&mut target.endpoint);
        }
        let history =
            restore_history(state.history).map_err(|_| "Saved conversation is invalid.")?;
        self.history = history;
        self.replay_model = state.replay_model;
        Ok(())
    }

    /// Serialize model history for a private journal. This contains provider
    /// replay data and must never be sent to the interface or a different model.
    /// Plugin resources, credentials and permission grants are not included.
    ///
    /// # Errors
    /// Returns a fixed diagnosis if the history cannot be serialized.
    pub fn checkpoint(&self) -> Result<String, &'static str> {
        let history = self
            .history
            .project()
            .map_err(|_| "Conversation could not be saved.")?;
        serde_json::to_string(&CheckpointView {
            history: &history,
            replay_model: &self.replay_model,
        })
        .map_err(|_| "Conversation could not be saved.")
    }

    /// Ask a configured Runvil model, with the preceding successful exchanges.
    /// Drain progress concurrently with this future. A full channel delays
    /// public updates, reviews and tool results. Send false to decline a call
    /// and continue. Dropping its decision sender aborts the turn.
    ///
    /// Every returned answer enters history, including a partial answer.
    /// Plain public history can continue on another model. Reasoning or private
    /// replay data binds that history to the original model, endpoint and dialect;
    /// a rejected switch preserves the history so switching back is safe.
    /// Dropping this future cancels local waiting. It cannot undo provider
    /// usage or a dispatched MCP action. Check the outcome before retrying.
    /// A retry starts a fresh turn with fresh approvals.
    ///
    /// # Errors
    /// Returns a user-facing diagnosis on invalid input, missing configuration,
    /// timeout or provider failure. In-memory history is unchanged on error.
    /// A committed checkpoint can outlive cancellation before acknowledgment;
    /// restore the journal's latest checkpoint before admitting another turn.
    /// After each response and its tool replies, queued instructions enter the
    /// next request in order. Only a durably recorded [`Activity::Steered`]
    /// confirms consumption, not provider execution;
    /// late inputs or those exceeding [`Steering::LIMIT`] remain unconsumed.
    pub async fn ask_with_steering(
        &mut self,
        settings: ModelSettings,
        question: Question,
        progress: mpsc::Sender<Activity>,
        steering: mpsc::Receiver<Steering>,
    ) -> Result<Answer, &'static str> {
        let input = question.prepare()?;
        let prior = self
            .history
            .project()
            .map_err(|_| "Conversation could not be prepared.")?;
        // Only an explicit empty selection with tool-free history can omit
        // tool compatibility. Disabling new offers does not erase past calls.
        let has_tools = input
            .plugins
            .as_deref()
            .is_none_or(|plugins| chat_has_tools(&prior, plugins));
        let model = settings.open(has_tools).await?;
        let target = ReplayTarget::from_model(&model);
        let model_info = model.model_info().clone();
        self.ask_opened(input, target, model, &model_info, progress, steering)
            .await
    }

    async fn ask_opened(
        &mut self,
        input: Prepared,
        target: ReplayTarget,
        model: impl Inference,
        model_info: &ModelDescriptor,
        progress: mpsc::Sender<Activity>,
        steering: mpsc::Receiver<Steering>,
    ) -> Result<Answer, &'static str> {
        self.check_replay_model(&target)?;
        let max_tool_calls = input.max_tool_calls();
        let workspace = assistant_plugins::workspace_context(
            input.project.is_some(),
            input.snapshot.files().next().is_some(),
        );
        let prompt = self.prompt(
            &target,
            input.message,
            input
                .instructions
                .into_iter()
                .chain(input.chat_instructions),
            workspace,
        )?;
        // Rendering and MCP discovery may contact a server; reject the prompt first.
        let initial = prompt
            .working
            .project()
            .map_err(|_| "Conversation could not be prepared.")?;
        turn::check_input(&initial, model.model_id(), model.budget(), None, false)?;
        let tools = self
            .plugins
            .turn(
                &input.snapshot,
                input.project,
                input.plugins.as_deref(),
                model_info,
                input.mcp_server,
            )
            .await?;
        self.execute(prompt, model, tools, max_tool_calls, progress, steering)
            .await
    }

    fn check_replay_model(&self, target: &ReplayTarget) -> Result<(), &'static str> {
        // Runvil requires provider data to stay intact on its original blocks.
        if let Some(owner) = &self.replay_model
            && owner != target
        {
            return Err(
                "This chat contains private model data. Switch back to the previous model or start a new chat.",
            );
        }
        Ok(())
    }

    fn prompt(
        &self,
        model: &ReplayTarget,
        message: SharedItem,
        instructions: impl IntoIterator<Item = SharedItem>,
        workspace: String,
    ) -> Result<Prompt, &'static str> {
        self.check_replay_model(model)?;
        let mut working = self.history.clone();
        working
            .push(Record::user(workspace))
            .map_err(|_| "Conversation could not be prepared.")?;
        for instructions in instructions {
            working
                .push(
                    Record::exact(instructions)
                        .map_err(|_| "Conversation could not be prepared.")?,
                )
                .map_err(|_| "Conversation could not be prepared.")?;
        }
        let persistent = working.records().len();
        working
            .push(Record::exact(message).map_err(|_| "Conversation could not be prepared.")?)
            .map_err(|_| "Conversation could not be prepared.")?;
        Ok(Prompt {
            model: model.clone(),
            working,
            persistent,
        })
    }

    async fn execute(
        &mut self,
        prompt: Prompt,
        model: impl Inference,
        tools: Tools,
        max_tool_calls: u32,
        progress: mpsc::Sender<Activity>,
        steering: mpsc::Receiver<Steering>,
    ) -> Result<Answer, &'static str> {
        // The loop appends exchanges. Keep the workspace and reviewed
        // instructions in every request this turn, outside saved history.
        let Prompt {
            model: target,
            mut working,
            persistent,
        } = prompt;
        let answer = turn::run(
            &mut working,
            model,
            tools,
            max_tool_calls,
            progress.clone(),
            steering,
        )
        .await?;
        let added = &working.records()[persistent..];
        let replay_model = self.replay_model.clone().or_else(|| {
            added
                .iter()
                .flat_map(Record::items)
                .any(needs_original_model)
                .then_some(target)
        });
        let mut history = self.history.clone();
        for record in added {
            history
                .push(record.clone())
                .map_err(|_| "Conversation could not be saved.")?;
        }
        let projection = history
            .project()
            .map_err(|_| "Conversation could not be saved.")?;
        let state = serde_json::to_string(&CheckpointView {
            history: &projection,
            replay_model: &replay_model,
        })
        .map_err(|_| "Conversation could not be saved.")?;
        let (committed, stored) = oneshot::channel();
        progress
            .send(Activity::Checkpoint { state, committed })
            .await
            .map_err(|_| "Conversation could not be saved.")?;
        stored
            .await
            .map_err(|_| "Conversation could not be saved.")?;
        self.history = history;
        self.replay_model = replay_model;
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use assistant_input::Snapshot;
    use runvil_context::TokenBudget;
    use runvil_types::{
        InferenceMetrics, InferenceStopReason, MessageRole, TokenUsage, ToolCall, ToolExecutor,
        ToolOffer,
    };
    use tokio::sync::oneshot;

    use super::*;
    use crate::ToolOutcome;

    fn fixture_model() -> ModelDescriptor {
        ModelDescriptor::new(
            ModelId::new("fixture", "model").unwrap(),
            "Fixture",
            None,
            None,
        )
    }

    fn restored(saved: &str) -> Result<Conversation, &'static str> {
        let mut chat = Conversation::default();
        chat.restore_checkpoint(saved)?;
        Ok(chat)
    }

    fn with_history(items: Vec<SharedItem>) -> Conversation {
        Conversation {
            history: restore_history(items).unwrap(),
            ..Conversation::default()
        }
    }

    fn test_snapshot() -> Snapshot {
        Snapshot::new(vec![("note".into(), "completed".into())]).unwrap()
    }

    fn test_workspace() -> String {
        assistant_plugins::workspace_context(false, true)
    }

    // Existing turn tests inspect visible events. This durable consumer commits
    // the private handoffs while preserving the outward event ordering.
    async fn save_progress(
        mut incoming: mpsc::Receiver<Activity>,
        outgoing: mpsc::Sender<Activity>,
    ) {
        while let Some(mut event) = incoming.recv().await {
            match &mut event {
                Activity::Checkpoint { committed, .. } => {
                    let sender = std::mem::replace(committed, oneshot::channel().0);
                    sender.send(()).unwrap();
                    continue;
                }
                Activity::ToolStarted { committed, .. }
                | Activity::Output { committed, .. }
                | Activity::Steered { committed, .. } => {
                    let sender = std::mem::replace(committed, oneshot::channel().0);
                    sender.send(()).unwrap();
                }
                _ => {}
            }
            if outgoing.send(event).await.is_err() {
                break;
            }
        }
    }

    impl Conversation {
        fn messages(&self) -> Projection {
            self.history.project().unwrap()
        }

        // Run a scripted inference with the same turn context as a real request.
        #[expect(
            clippy::too_many_arguments,
            reason = "test helper mirrors execute inputs"
        )]
        async fn run(
            &mut self,
            message: SharedItem,
            instructions: impl IntoIterator<Item = SharedItem>,
            workspace: String,
            model: impl Inference,
            tools: Tools,
            progress: mpsc::Sender<Activity>,
            steering: mpsc::Receiver<Steering>,
        ) -> Result<Answer, &'static str> {
            let prompt = self.prompt(&test_model(), message, instructions, workspace)?;
            let (tx, rx) = mpsc::channel(1);
            let (result, ()) = tokio::join!(
                self.execute(prompt, model, tools, default_tool_limit(), tx, steering),
                save_progress(rx, progress),
            );
            result
        }
    }

    fn test_model() -> ReplayTarget {
        ReplayTarget {
            model: ModelId::new("local", "fixture").unwrap(),
            endpoint: "http://localhost:1234/v1".into(),
            dialect: Dialect::OpenAi,
        }
    }

    fn default_tool_limit() -> u32 {
        Question::new("Inspect".into())
            .prepare()
            .unwrap()
            .max_tool_calls()
    }

    async fn ask_model(
        chat: &mut Conversation,
        target: &ReplayTarget,
        reply: SharedItem,
        requests: &mut Vec<Projection>,
    ) -> Result<Answer, &'static str> {
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let question = SharedItem::user("What can you access now?");
        let prompt = chat.prompt(target, question, None, test_workspace())?;
        let response =
            InferenceResponse::new("fixture", vec![reply], InferenceStopReason::Stop).unwrap();
        let model = Capture(requests, Script::for_model(&target.model, [response]));
        let (tx, rx) = mpsc::channel(1);
        let (result, ()) = tokio::join!(
            chat.execute(
                prompt,
                model,
                tools,
                default_tool_limit(),
                tx,
                mpsc::channel(1).1
            ),
            save_progress(rx, mpsc::channel(1).0),
        );
        result
    }

    #[tokio::test]
    async fn private_history_stays_with_the_original_server_and_model() {
        use runvil_types::MessageBlock;
        let mut chat = Conversation::default();
        let mut seen = Vec::new();
        let original = test_model();
        let other = ReplayTarget {
            model: ModelId::new("other", "fixture").unwrap(),
            ..test_model()
        };
        let public = SharedItem::assistant("Public");
        ask_model(&mut chat, &other, public.clone(), &mut seen)
            .await
            .unwrap();
        let hidden = MessageBlock::new(BlockContent::Reasoning {
            text: Some("synthetic marker".into()),
        });
        let reply = SharedItem::new(
            MessageRole::Assistant,
            vec![hidden, MessageBlock::text("Ready")],
        );
        let answer = ask_model(&mut chat, &original, reply, &mut seen)
            .await
            .unwrap();
        assert_eq!(answer.text, "Ready");
        assert_eq!(seen[1][1], public);
        chat = restored(&chat.checkpoint().unwrap()).unwrap();
        let saved = chat.messages();
        for target in [
            other,
            ReplayTarget {
                model: ModelId::new("local", "other").unwrap(),
                ..test_model()
            },
            ReplayTarget {
                endpoint: "http://localhost:5678/v1".into(),
                ..test_model()
            },
            ReplayTarget {
                dialect: Dialect::OpenAiResponses,
                ..test_model()
            },
        ] {
            let unused = SharedItem::assistant("Unused");
            let error = ask_model(&mut chat, &target, unused, &mut seen)
                .await
                .unwrap_err();
            assert!(error.contains("Switch back"));
            assert_eq!(chat.messages(), saved);
            assert_eq!(seen.len(), 2);
        }
        let reply = SharedItem::assistant("Resumed");
        let resumed = ask_model(&mut chat, &original, reply, &mut seen)
            .await
            .unwrap();
        assert_eq!(resumed.text, "Resumed");
        assert_eq!(seen[2][..saved.len()], saved[..]);
        assert_eq!(chat.replay_model, Some(original));
    }

    #[test]
    fn even_visible_blocks_can_carry_private_replay_data() {
        use runvil_types::{MessageBlock, ProviderReplayData};
        let data = ProviderReplayData {
            provider: "fixture".into(),
            format: "test".into(),
            payload: "synthetic marker".into(),
        };
        let reply = SharedItem::assistant("Ready").with_replay(data.clone());
        assert!(needs_original_model(&reply));
        for block in [
            MessageBlock::text("Ready").with_replay(data.clone()),
            MessageBlock::new(BlockContent::Opaque(data)),
        ] {
            assert!(needs_original_model(&SharedItem::new(
                MessageRole::Assistant,
                vec![block]
            )));
        }
    }

    #[test]
    fn restore_rejects_invalid_history_and_private_history_without_its_target() {
        let chat = with_history(vec![
            SharedItem::user("Question"),
            SharedItem::assistant("Answer"),
        ]);
        let saved = chat.checkpoint().unwrap();
        assert_eq!(restored(&saved).unwrap().messages(), chat.messages());
        let mut state: serde_json::Value = serde_json::from_str(&saved).unwrap();
        state["history"] =
            serde_json::to_value(vec![SharedItem::tool("orphan", "output")]).unwrap();
        assert!(restored(&state.to_string()).is_err());
        let hidden = SharedItem::new(
            MessageRole::Assistant,
            vec![runvil_types::MessageBlock::new(BlockContent::Reasoning {
                text: Some("private marker".into()),
            })],
        );
        state["history"] = serde_json::to_value(vec![hidden]).unwrap();
        assert!(restored(&state.to_string()).is_err());
        state["replay_model"] = serde_json::to_value(test_model()).unwrap();
        assert!(restored(&state.to_string()).is_ok());
        state["replay_model"]["endpoint"] = "https://secret@example.com".into();
        assert!(restored(&state.to_string()).is_err());
        state["replay_model"]["endpoint"] = "HTTP://LOCALHOST:1234/v1/".into();
        assert_eq!(
            restored(&state.to_string()).unwrap().replay_model,
            Some(test_model())
        );
    }

    #[tokio::test]
    async fn restoring_preserves_provider_reused_tool_call_ids_across_turns() {
        let mut chat = Conversation::default();
        for question in ["First read", "Second read"] {
            let tools = chat
                .plugins
                .turn(&test_snapshot(), None, None, &fixture_model(), None)
                .await
                .unwrap();
            let model = Script::new([
                read_request("reused-id", "/note"),
                InferenceResponse::text("test", "Checked").unwrap(),
            ]);
            let (tx, mut rx) = mpsc::channel(2);
            let turn = chat.run(
                SharedItem::user(question),
                None,
                test_workspace(),
                model,
                tools,
                tx,
                mpsc::channel(1).1,
            );
            let decline = async {
                review(&mut rx, 1, None).await.send(false).unwrap();
                assert!(matches!(rx.recv().await, Some(Activity::Output { .. })));
            };
            let (answer, ()) = tokio::join!(turn, decline);
            assert_eq!(answer.unwrap().text, "Checked");
            chat = restored(&chat.checkpoint().unwrap()).unwrap();
        }
        let messages = chat.messages();
        let tool_replies: Vec<_> = messages
            .iter()
            .filter(|item| item.role() == MessageRole::Tool)
            .collect();
        assert_eq!(tool_replies.len(), 2);
        let mut requests = Vec::new();
        ask_model(
            &mut chat,
            &test_model(),
            SharedItem::assistant("Continued"),
            &mut requests,
        )
        .await
        .unwrap();
        assert_eq!(requests[0][..messages.len()], messages[..]);
    }

    #[tokio::test]
    async fn final_history_waits_for_checkpoint_and_a_lost_ack_preserves_memory() {
        let mut chat = with_history(vec![
            SharedItem::user("First"),
            SharedItem::assistant("Done"),
        ]);
        let previous = chat.checkpoint().unwrap();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let prompt = chat
            .prompt(
                &test_model(),
                SharedItem::user("Second"),
                None,
                test_workspace(),
            )
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let model = Script::new([InferenceResponse::text("test", "Next").unwrap()]);
        let ask = chat.execute(
            prompt,
            model,
            tools,
            default_tool_limit(),
            tx,
            mpsc::channel(1).1,
        );
        let store = async {
            let Some(Activity::Checkpoint { state, committed }) = rx.recv().await else {
                panic!("expected private checkpoint");
            };
            let restored = restored(&state).unwrap();
            assert_eq!(
                restored.messages().last().unwrap(),
                &SharedItem::assistant("Next")
            );
            // A writer can commit successfully and lose the acknowledgment.
            drop(committed);
            state
        };
        let (result, committed) = tokio::join!(ask, store);
        assert!(result.is_err());
        assert_eq!(chat.checkpoint().unwrap(), previous);
        chat = restored(&committed).unwrap();
        assert_eq!(chat.messages().len(), 4);
    }

    #[tokio::test]
    async fn steering_waits_for_storage_and_cancel_or_lost_ack_cannot_start_inference() {
        for outcome in ["commit", "lost acknowledgment", "cancel"] {
            let mut chat = Conversation::default();
            let previous = chat.checkpoint().unwrap();
            let tools = chat
                .plugins
                .turn(&test_snapshot(), None, None, &fixture_model(), None)
                .await
                .unwrap();
            let prompt = chat
                .prompt(
                    &test_model(),
                    SharedItem::user("Greet"),
                    None,
                    test_workspace(),
                )
                .unwrap();
            let mut requests = Vec::new();
            let model = Capture(
                &mut requests,
                Script::new([
                    InferenceResponse::text("test", "Hello").unwrap(),
                    InferenceResponse::text("test", "Bonjour").unwrap(),
                ]),
            );
            let (tx, mut rx) = mpsc::channel(4);
            let (steer, input) = mpsc::channel(1);
            steer.try_send(instruction("queued", "In French")).unwrap();
            let mut run =
                Box::pin(chat.execute(prompt, model, tools, default_tool_limit(), tx, input));
            assert!(
                std::future::poll_fn(|cx| std::task::Poll::Ready(run.as_mut().poll(cx)))
                    .await
                    .is_pending()
            );
            assert!(matches!(rx.try_recv(), Ok(Activity::Update { .. })));
            let Ok(Activity::Steered {
                request,
                text,
                committed,
            }) = rx.try_recv()
            else {
                panic!("expected steering storage barrier");
            };
            assert_eq!((request.as_str(), text.as_str()), ("queued", "In French"));
            // Poll again while storage is withheld. The immediate scripted
            // provider must not run ahead and reach the final checkpoint.
            assert!(
                std::future::poll_fn(|cx| std::task::Poll::Ready(run.as_mut().poll(cx)))
                    .await
                    .is_pending()
            );
            assert!(rx.try_recv().is_err());
            match outcome {
                "commit" => {
                    committed.send(()).unwrap();
                    assert!(
                        std::future::poll_fn(|cx| std::task::Poll::Ready(run.as_mut().poll(cx)))
                            .await
                            .is_pending()
                    );
                    let Ok(Activity::Checkpoint { committed, .. }) = rx.try_recv() else {
                        panic!("expected final checkpoint after steering was saved");
                    };
                    committed.send(()).unwrap();
                    assert_eq!(run.await.unwrap().text, "Bonjour");
                    assert_eq!(requests.len(), 2);
                    assert!(
                        requests[1]
                            .as_ref()
                            .contains(&SharedItem::user("In French"))
                    );
                }
                "lost acknowledgment" => {
                    drop(committed);
                    assert!(
                        run.await
                            .unwrap_err()
                            .contains("save could not be confirmed")
                    );
                    assert_eq!(requests.len(), 1);
                    assert_eq!(chat.checkpoint().unwrap(), previous);
                }
                _ => {
                    drop(run);
                    assert!(committed.send(()).is_err());
                    assert_eq!(requests.len(), 1);
                    assert_eq!(chat.checkpoint().unwrap(), previous);
                }
            }
        }
    }

    #[tokio::test]
    async fn an_unsaved_tool_result_cannot_start_another_model_request() {
        let tools = ThreadPlugins::default()
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let mut requests = Vec::new();
        let model = Capture(&mut requests, Script::new([read_request("first", "/note")]));
        let mut history = ContextConversation::default();
        history.push(Record::user("Check")).unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let run = turn::run(
            &mut history,
            model,
            tools,
            default_tool_limit(),
            tx,
            mpsc::channel(1).1,
        );
        let writer = async {
            while let Some(event) = rx.recv().await {
                match event {
                    Activity::ToolStarted { committed, .. } => {
                        committed.send(()).unwrap();
                    }
                    Activity::Review { decision, .. } => {
                        decision.send(true).unwrap();
                    }
                    Activity::Output { committed, .. } => {
                        drop(committed);
                    }
                    _ => {}
                }
            }
        };
        let (result, ()) = tokio::join!(run, writer);
        assert!(
            result
                .unwrap_err()
                .contains("Tool result could not be saved")
        );
        assert_eq!(requests.len(), 1);
    }

    struct Script {
        id: ModelId,
        responses: std::collections::VecDeque<InferenceResponse>,
    }

    impl Script {
        fn new(responses: impl IntoIterator<Item = InferenceResponse>) -> Self {
            Self::for_model(&test_model().model, responses)
        }

        fn for_model(id: &ModelId, responses: impl IntoIterator<Item = InferenceResponse>) -> Self {
            Self {
                id: id.clone(),
                responses: responses.into_iter().collect(),
            }
        }
    }

    impl Inference for Script {
        fn model_id(&self) -> &ModelId {
            &self.id
        }

        fn window(&self) -> Option<u32> {
            Some(8192)
        }

        fn request(
            &mut self,
            messages: &Projection,
            _offers: &[ToolOffer],
            _progress: &mpsc::Sender<Activity>,
        ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
            if self.responses.is_empty() {
                assert_eq!(messages.last().unwrap().role(), MessageRole::Tool);
            }
            std::future::ready(self.responses.pop_front().ok_or("Inference failed."))
        }
    }

    fn read_request(id: &str, path: &str) -> InferenceResponse {
        let call = ToolCall {
            id: id.into(),
            name: "Read".into(),
            arguments: [("path".to_owned(), path.into())].into_iter().collect(),
            executor: ToolExecutor::Client,
        };
        InferenceResponse::tool_calls("test", vec![call]).unwrap()
    }

    fn instruction(request: &str, text: &str) -> Steering {
        Steering::new(request.into(), text.into()).unwrap()
    }

    #[tokio::test]
    async fn prepared_tool_limit_is_per_turn_and_failure_discards_private_exchanges() {
        let mut chat = Conversation::default();
        for (configured, completes) in [(Some(4), false), (None, true), (Some(1), true)] {
            let previous = chat.checkpoint().unwrap();
            let question = Question::new("Read the note".into())
                .with_tool_file("note".into(), "completed".into());
            let question = match configured {
                Some(limit) => question.with_max_tool_calls(limit).unwrap(),
                None => question,
            };
            let input = question.prepare().unwrap();
            let handled = configured.unwrap_or(64).min(6);
            let calls = (1..=6).map(|step| ToolCall {
                id: step.to_string(),
                name: "Read".into(),
                arguments: [("path".into(), "/note".into())].into_iter().collect(),
                executor: ToolExecutor::Client,
            });
            let mut responses =
                vec![InferenceResponse::tool_calls("test", calls.collect()).unwrap()];
            if completes {
                responses.push(InferenceResponse::text("test", "Checked").unwrap());
            }
            let (tx, mut rx) = mpsc::channel(1);
            let model_info = fixture_model();
            let turn = chat.ask_opened(
                input,
                test_model(),
                Script::new(responses),
                &model_info,
                tx,
                mpsc::channel(1).1,
            );
            let observe = async {
                let mut outputs = Vec::new();
                let mut skipped = None;
                while let Some(event) = rx.recv().await {
                    match event {
                        Activity::ToolStarted { committed, .. }
                        | Activity::Checkpoint { committed, .. } => {
                            committed.send(()).unwrap();
                        }
                        Activity::Review { decision, .. } => {
                            decision.send(true).unwrap();
                        }
                        Activity::Output {
                            step, committed, ..
                        } => {
                            outputs.push(step);
                            committed.send(()).unwrap();
                        }
                        Activity::Blocked { step, .. } => {
                            assert!(skipped.replace(step).is_none());
                        }
                        _ => {}
                    }
                }
                assert_eq!(outputs, (1..=handled).collect::<Vec<_>>());
                assert_eq!(skipped, (handled < 6).then_some(handled + 1));
            };
            let (result, ()) = tokio::join!(turn, observe);
            if completes {
                assert_eq!(result.unwrap().text, "Checked");
            } else {
                assert_eq!(result.unwrap_err(), "Inference failed.");
                assert_eq!(chat.checkpoint().unwrap(), previous);
            }
            let saved = chat.checkpoint().unwrap();
            chat.restore_checkpoint(&saved).unwrap();
            assert_eq!(chat.checkpoint().unwrap(), saved);
        }
    }

    fn usage(total: u32) -> InferenceMetrics {
        InferenceMetrics::new().with_usage(Some(TokenUsage::new(total - 1, 1, total)))
    }

    async fn review(
        rx: &mut mpsc::Receiver<Activity>,
        expected: u32,
        expected_tokens: Option<u32>,
    ) -> oneshot::Sender<bool> {
        let Some(Activity::Update { tokens, window, .. }) = rx.recv().await else {
            panic!("expected an update before review");
        };
        assert_eq!(tokens, expected_tokens);
        assert_eq!(window, Some(8192));
        assert!(
            matches!(rx.recv().await, Some(Activity::ToolStarted { step, .. }) if step == expected)
        );
        let Some(Activity::Review { step, decision, .. }) = rx.recv().await else {
            panic!("expected review");
        };
        assert_eq!(step, expected);
        decision
    }

    struct Capture<'a>(&'a mut Vec<Projection>, Script);

    impl Inference for Capture<'_> {
        fn model_id(&self) -> &ModelId {
            self.1.model_id()
        }

        fn window(&self) -> Option<u32> {
            self.1.window()
        }

        fn budget(&self) -> TokenBudget {
            TokenBudget::from_input_limit(Some(4096))
        }

        fn request(
            &mut self,
            messages: &Projection,
            offers: &[ToolOffer],
            progress: &mpsc::Sender<Activity>,
        ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
            self.0.push(messages.clone());
            self.1.request(messages, offers, progress)
        }
    }

    #[tokio::test]
    async fn admission_includes_history_workspace_and_reviewed_instructions() {
        let previous = vec![
            SharedItem::user("a".repeat(8000)),
            SharedItem::assistant("Done"),
        ];
        let mut chat = with_history(previous.clone());
        let input = Question::new("b".repeat(4100))
            .with_project(assistant_project::Project::new(
                std::env::temp_dir().canonicalize().unwrap(),
            ))
            .with_project_instructions("/project/AGENTS.md".into(), "c".repeat(4000))
            .prepare()
            .unwrap();
        let workspace = assistant_plugins::workspace_context(
            input.project.is_some(),
            input.snapshot.files().next().is_some(),
        );
        let tools = chat
            .plugins
            .turn(
                &input.snapshot,
                input.project,
                input.plugins.as_deref(),
                &fixture_model(),
                input.mcp_server,
            )
            .await
            .unwrap();
        let mut requests = Vec::new();
        let model = Capture(&mut requests, Script::new([]));
        let prompt = chat
            .prompt(&test_model(), input.message, input.instructions, workspace)
            .unwrap();
        let sent = prompt.working.project().unwrap();
        // The draft and history fit until the workspace is included.
        let refusal =
            turn::check_input(&sent, model.model_id(), model.budget(), None, false).unwrap_err();
        let mut without_workspace = sent.to_vec();
        without_workspace.remove(previous.len());
        turn::check_input(
            &Projection::from(without_workspace),
            model.model_id(),
            model.budget(),
            None,
            false,
        )
        .unwrap();
        let result = chat
            .execute(
                prompt,
                model,
                tools,
                default_tool_limit(),
                mpsc::channel(1).0,
                mpsc::channel(1).1,
            )
            .await;
        assert_eq!(result.unwrap_err(), refusal);
        assert_eq!(requests.len(), 0);
        assert_eq!(chat.messages().as_ref(), previous.as_slice());
    }

    #[tokio::test]
    async fn workspace_and_instructions_survive_reviews_and_steering_only_for_this_turn() {
        let mut chat = with_history(vec![
            SharedItem::user("First"),
            SharedItem::assistant("Done"),
        ]);
        let input = Question::new("Check".into())
            .with_project_instructions("/project/AGENTS.md".into(), "Use tabs.\r\n".into())
            .with_project(assistant_project::Project::new(
                std::env::temp_dir().canonicalize().unwrap(),
            ))
            .with_chat_instructions("  Explain using small examples.\r\n".into())
            .unwrap()
            .prepare()
            .unwrap();
        let workspace = assistant_plugins::workspace_context(
            input.project.is_some(),
            input.snapshot.files().next().is_some(),
        );
        let tools = chat
            .plugins
            .turn(
                &input.snapshot,
                input.project,
                input.plugins.as_deref(),
                &fixture_model(),
                input.mcp_server,
            )
            .await
            .unwrap();
        let mut requests = Vec::new();
        let model = Capture(
            &mut requests,
            Script::new([
                read_request("first", "/note"),
                InferenceResponse::text("test", "Checked").unwrap(),
            ]),
        );
        let (tx, mut rx) = mpsc::channel(4);
        let (steer, pending) = mpsc::channel(1);
        steer.try_send(instruction("one", "Explain")).unwrap();
        let turn = chat.run(
            input.message,
            input
                .instructions
                .into_iter()
                .chain(input.chat_instructions),
            workspace,
            model,
            tools,
            tx,
            pending,
        );
        let decline = async { review(&mut rx, 1, None).await.send(false).unwrap() };
        let (answer, ()) = tokio::join!(turn, decline);
        assert_eq!(answer.unwrap().text, "Checked");
        assert_eq!(requests.len(), 2);
        let first = &requests[0];
        assert_eq!(first.len(), 6);
        assert_eq!(first[2].role(), MessageRole::User);
        let workspace = first[2].visible_text();
        assert!(workspace.starts_with("Workspace for this turn."));
        assert!(workspace.contains("Project files under /project are read-only."));
        assert_eq!(first[3].role(), MessageRole::User);
        assert!(first[3].visible_text().ends_with("Use tabs.\r\n"));
        assert_eq!(
            first[4],
            SharedItem::user("  Explain using small examples.\r\n")
        );
        assert_eq!(first[5], SharedItem::user("Check"));
        assert_eq!(requests[1].len(), 9);
        assert_eq!(requests[1][..6], first[..]);
        assert_eq!(requests[1][7].role(), MessageRole::Tool);
        assert_eq!(requests[1][8], SharedItem::user("Explain"));
        let history = chat.messages();
        assert_eq!(history[..2], requests[0][..2]);
        assert_eq!(history[2..6], requests[1][5..]);
        assert_eq!(history[6..], [SharedItem::assistant("Checked")]);

        assert_follow_up_omits_transient_context(&mut chat, &mut requests).await;
    }

    async fn assert_follow_up_omits_transient_context(
        chat: &mut Conversation,
        requests: &mut Vec<Projection>,
    ) {
        // Ordinary text and tool exchanges can move to a different model intact.
        let previous = chat.messages();
        let target = ReplayTarget {
            model: ModelId::new("other", "fixture").unwrap(),
            ..test_model()
        };
        ask_model(chat, &target, SharedItem::assistant("No project"), requests)
            .await
            .unwrap();
        let (history, input) = requests[2].split_at(previous.len());
        assert_eq!(history, previous.as_ref());
        assert_eq!(input.len(), 2);
        let workspace = input[0].visible_text();
        assert!(workspace.starts_with("Workspace for this turn."));
        assert!(workspace.contains("No project is connected."));
        assert!(!workspace.contains("/project/"));
        assert_eq!(input[1], SharedItem::user("What can you access now?"));
        let current = chat.messages();
        assert_eq!(current[..previous.len()], previous[..]);
        assert_eq!(
            current[previous.len()..],
            [
                SharedItem::user("What can you access now?"),
                SharedItem::assistant("No project")
            ]
        );
    }

    #[tokio::test]
    async fn a_follow_up_cannot_read_an_attachment_from_the_previous_turn() {
        let mut chat = Conversation::default();
        for (question, present) in [
            (
                Question::new("Read attachment".into())
                    .with_tool_file("note".into(), "private text".into()),
                true,
            ),
            (Question::new("Read it again".into()), false),
        ] {
            let input = question.prepare().unwrap();
            let workspace = assistant_plugins::workspace_context(
                input.project.is_some(),
                input.snapshot.files().next().is_some(),
            );
            let tools = chat
                .plugins
                .turn(
                    &input.snapshot,
                    input.project,
                    input.plugins.as_deref(),
                    &fixture_model(),
                    input.mcp_server,
                )
                .await
                .unwrap();
            let model = Script::new([
                read_request("step", "/note"),
                InferenceResponse::text("test", "Checked").unwrap(),
            ]);
            let (tx, mut rx) = mpsc::channel(2);
            let turn = chat.run(
                input.message,
                None,
                workspace,
                model,
                tools,
                tx,
                mpsc::channel(1).1,
            );
            let approve = async { review(&mut rx, 1, None).await.send(true).unwrap() };
            let (answer, ()) = tokio::join!(turn, approve);
            answer.unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Started { step: 1 })
            ));
            let Some(Activity::Output { text, .. }) = rx.recv().await else {
                panic!("expected tool output");
            };
            assert_eq!(text.contains("private text"), present);
            chat = restored(&chat.checkpoint().unwrap()).unwrap();
        }
    }

    #[tokio::test]
    async fn stopping_at_review_discards_the_prompt_and_invalidates_the_decision() {
        let previous = vec![SharedItem::user("First"), SharedItem::assistant("Done")];
        let mut chat = with_history(previous.clone());
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(2);
        let (steer, pending) = mpsc::channel(1);
        steer
            .try_send(instruction("queued", "Still waiting"))
            .unwrap();
        let model = Script::new([read_request("first", "/note")]);
        let decision = tokio::select! {
            result = chat.run(
                SharedItem::user("Second"),
                None,
                test_workspace(),
                model,
                tools,
                tx,
                pending,
            ) => {
                panic!("finished before approval: {result:?}");
            }
            decision = review(&mut rx, 1, None) => decision,
        };
        assert!(decision.send(true).is_err());
        assert!(rx.try_recv().is_err());
        assert_eq!(chat.messages().as_ref(), previous.as_slice());
    }

    #[tokio::test]
    async fn precheck_keeps_completed_output_but_stops_an_over_limit_followup() {
        let previous = vec![SharedItem::user("First"), SharedItem::assistant("Done")];
        let mut chat = with_history(previous.clone());
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let mut requests = Vec::new();
        // The short prompt and result fit by estimate. The provider measured
        // the entire input allowance before the tool result was appended.
        let call = read_request("first", "/note").with_metrics(usage(4096));
        let model = Capture(&mut requests, Script::new([call]));
        let (tx, mut rx) = mpsc::channel(2);
        let turn = chat.run(
            SharedItem::user("Run it"),
            None,
            test_workspace(),
            model,
            tools,
            tx,
            mpsc::channel(1).1,
        );
        let approve = async { review(&mut rx, 1, Some(4096)).await.send(true).unwrap() };
        let (result, ()) = tokio::join!(turn, approve);
        let message = result.unwrap_err();
        assert_eq!(
            message,
            "The next model request is estimated to exceed the input limit."
        );
        assert_eq!(requests.len(), 1);
        assert_eq!(chat.messages().as_ref(), previous.as_slice());
        assert!(matches!(
            rx.recv().await,
            Some(Activity::Started { step: 1 })
        ));
        assert!(matches!(
            rx.recv().await,
            Some(Activity::Output {
                step: 1,
                outcome: ToolOutcome::Completed { .. },
                text,
                ..
            }) if text.contains("completed")
        ));
        assert!(rx.recv().await.is_none());
    }

    #[tokio::test]
    async fn rejected_steering_stays_in_the_queue_without_an_acknowledgment() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let mut requests = Vec::new();
        let response = InferenceResponse::text("test", "First").unwrap();
        let model = Capture(&mut requests, Script::new([response]));
        let (tx, mut rx) = mpsc::channel(3);
        let (steer, pending) = mpsc::channel(1);
        steer
            .try_send(instruction("one", &"long ".repeat(4000)))
            .unwrap();
        let error = chat
            .run(
                SharedItem::user("Start"),
                None,
                test_workspace(),
                model,
                tools,
                tx,
                pending,
            )
            .await
            .unwrap_err();
        assert!(error.contains("next model request"));
        assert!(!error.contains("Tools"));
        assert_eq!(requests.len(), 1);
        assert_eq!(chat.messages().as_ref(), [] as [SharedItem; 0]);
        assert!(matches!(rx.recv().await, Some(Activity::Update { .. })));
        assert!(rx.recv().await.is_none());
    }

    #[tokio::test]
    async fn failed_followup_discards_tool_exchanges_but_keeps_the_last_partial_answer() {
        let mut chat = Conversation::default();
        let partial = InferenceResponse::new(
            "test",
            vec![SharedItem::assistant("Part")],
            InferenceStopReason::Length,
        )
        .unwrap();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let answer = chat
            .run(
                SharedItem::user("First"),
                None,
                test_workspace(),
                Script::new([partial]),
                tools,
                mpsc::channel(1).0,
                mpsc::channel(1).1,
            )
            .await
            .unwrap();
        assert_eq!(answer.completion, crate::Completion::TokenLimit);
        assert_eq!(answer.window, Some(8192));

        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let turn = chat.run(
            SharedItem::user("Second"),
            None,
            test_workspace(),
            Script::new([read_request("first", "/note")]),
            tools,
            tx,
            mpsc::channel(1).1,
        );
        let decline = async {
            review(&mut rx, 1, None).await.send(false).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Output {
                    step: 1,
                    outcome: ToolOutcome::Declined,
                    ..
                })
            ));
        };
        let (result, ()) = tokio::join!(turn, decline);
        assert_eq!(result.unwrap_err(), "Inference failed.");
        assert_eq!(
            chat.messages().as_ref(),
            [SharedItem::user("First"), SharedItem::assistant("Part")]
        );
    }

    #[tokio::test]
    async fn steering_turns_a_final_reply_into_an_update_and_uses_the_last_usage() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(4);
        let (steer, pending) = mpsc::channel(2);
        steer.try_send(instruction("one", "Shorter")).unwrap();
        steer.try_send(instruction("two", "In French")).unwrap();
        let response = |text, total| {
            InferenceResponse::text("test", text)
                .unwrap()
                .with_metrics(usage(total))
        };
        let model = Script::new([response("Hello", 10), response("Salut", 17)]);
        let answer = chat
            .run(
                SharedItem::user("Greet"),
                None,
                test_workspace(),
                model,
                tools,
                tx,
                pending,
            )
            .await
            .unwrap();
        assert_eq!(answer.text, "Salut");
        assert_eq!(answer.tokens, Some(17));
        assert_eq!(answer.window, Some(8192));
        assert!(matches!(
            rx.recv().await,
            Some(Activity::Update { text, tokens: Some(10), window: Some(8192) }) if text == "Hello"
        ));
        for (id, input) in [("one", "Shorter"), ("two", "In French")] {
            assert!(
                matches!(rx.recv().await, Some(Activity::Steered { request, text, .. }) if request == id && text == input)
            );
        }
        assert!(rx.recv().await.is_none());
        assert_eq!(
            chat.messages().as_ref(),
            [
                SharedItem::user("Greet"),
                SharedItem::assistant("Hello"),
                SharedItem::user("Shorter"),
                SharedItem::user("In French"),
                SharedItem::assistant("Salut"),
            ]
        );
    }

    #[tokio::test]
    async fn steering_waits_for_the_tool_reply_and_preserves_the_next_review() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let (steer, pending) = mpsc::channel(1);
        let model = Script::new([
            read_request("first", "/note").with_metrics(usage(12)),
            read_request("second", "/note").with_metrics(usage(31)),
            InferenceResponse::text("test", "Done").unwrap(),
        ]);
        let turn = chat.run(
            SharedItem::user("Check"),
            None,
            test_workspace(),
            model,
            tools,
            tx,
            pending,
        );
        let user = async {
            let first = review(&mut rx, 1, Some(12)).await;
            steer.try_send(instruction("one", "Check again")).unwrap();
            assert!(rx.try_recv().is_err());
            first.send(false).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Output {
                    step: 1,
                    outcome: ToolOutcome::Declined,
                    ..
                })
            ));
            assert!(
                matches!(rx.recv().await, Some(Activity::Steered { request, text, .. }) if request == "one" && text == "Check again")
            );
            review(&mut rx, 2, Some(31)).await.send(true).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Started { step: 2 })
            ));
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Output {
                    step: 2,
                    outcome: ToolOutcome::Completed { .. },
                    ..
                })
            ));
            assert!(rx.recv().await.is_none());
        };
        let (answer, ()) = tokio::join!(turn, user);
        let answer = answer.unwrap();
        assert_eq!(answer.text, "Done");
        assert_eq!(answer.tokens, None);
        let history = chat.messages();
        assert_eq!(history[2].role(), MessageRole::Tool);
        assert_eq!(history[3], SharedItem::user("Check again"));
        assert_eq!(history[4].role(), MessageRole::Assistant);
        assert_eq!(history[5].role(), MessageRole::Tool);
    }

    #[tokio::test]
    async fn steering_at_the_tool_limit_preserves_all_results_without_more_offers() {
        struct CheckBudget(ModelId);

        impl Inference for CheckBudget {
            fn model_id(&self) -> &ModelId {
                &self.0
            }

            fn window(&self) -> Option<u32> {
                Some(8192)
            }

            fn request(
                &mut self,
                messages: &Projection,
                offers: &[ToolOffer],
                _progress: &mpsc::Sender<Activity>,
            ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
                let replies = messages
                    .iter()
                    .filter(|m| m.role() == MessageRole::Tool)
                    .count();
                if replies < 12 {
                    assert!(offers.iter().any(|tool| tool.name == "Read"));
                    return std::future::ready(Ok(read_request(
                        &format!("call-{replies}"),
                        "/note",
                    )));
                }
                assert_eq!(replies, 12);
                assert_eq!(offers, []);
                assert_eq!(messages.last().unwrap(), &SharedItem::user("Summarize"));
                std::future::ready(Ok(InferenceResponse::text("test", "Finished").unwrap()))
            }
        }

        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(4);
        let (steer, pending) = mpsc::channel(1);
        let turn = chat.run(
            SharedItem::user("Check"),
            None,
            test_workspace(),
            CheckBudget(test_model().model),
            tools,
            tx,
            pending,
        );
        let user = async {
            for step in 1..=12 {
                let decision = review(&mut rx, step, None).await;
                if step == 12 {
                    steer.try_send(instruction("last", "Summarize")).unwrap();
                }
                decision.send(false).unwrap();
                assert!(matches!(
                    rx.recv().await,
                    Some(Activity::Output {
                        outcome: ToolOutcome::Declined,
                        ..
                    })
                ));
            }
            assert!(matches!(rx.recv().await, Some(Activity::Steered { .. })));
        };
        let (answer, ()) = tokio::join!(turn, user);
        assert_eq!(answer.unwrap().text, "Finished");
    }

    #[tokio::test]
    async fn excess_steering_is_neither_acknowledged_nor_carried_into_another_round() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None, &fixture_model(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(Steering::LIMIT + 3);
        let (steer, pending) = mpsc::channel(Steering::LIMIT + 1);
        for i in 0..=Steering::LIMIT {
            steer.try_send(instruction(&i.to_string(), "More")).unwrap();
        }
        let model = Script::new([
            InferenceResponse::text("test", "First").unwrap(),
            InferenceResponse::text("test", "Last").unwrap(),
        ]);
        let answer = chat
            .run(
                SharedItem::user("Start"),
                None,
                test_workspace(),
                model,
                tools,
                tx,
                pending,
            )
            .await
            .unwrap();
        assert_eq!(answer.text, "Last");
        assert!(matches!(
            rx.recv().await,
            Some(Activity::Update { tokens: None, .. })
        ));
        for i in 0..Steering::LIMIT {
            assert!(
                matches!(rx.recv().await, Some(Activity::Steered { request, .. }) if request == i.to_string())
            );
        }
        assert!(rx.recv().await.is_none());
        assert_eq!(chat.messages().len(), Steering::LIMIT + 3);
    }

    #[tokio::test]
    async fn mismatched_replay_model_rejects_before_plugin_turn_runs() {
        let mut chat = Conversation {
            replay_model: Some(test_model()),
            ..Conversation::default()
        };
        let other = ReplayTarget {
            model: ModelId::new("other", "fixture").unwrap(),
            ..test_model()
        };
        let invalid_plugins = Question::new("Continue".into())
            .with_plugins(vec!["missing-plugin".into()])
            .prepare()
            .unwrap();
        let error = chat
            .ask_opened(
                invalid_plugins,
                other,
                Script::new([]),
                &fixture_model(),
                mpsc::channel(1).0,
                mpsc::channel(1).1,
            )
            .await
            .unwrap_err();
        assert!(error.contains("Switch back"), "{error}");

        // The same invalid plugin selection reaches `self.plugins.turn` when
        // the replay target matches.
        let invalid_plugins = Question::new("Continue".into())
            .with_plugins(vec!["missing-plugin".into()])
            .prepare()
            .unwrap();
        let plugin_error = chat
            .ask_opened(
                invalid_plugins,
                test_model(),
                Script::new([]),
                &fixture_model(),
                mpsc::channel(1).0,
                mpsc::channel(1).1,
            )
            .await
            .unwrap_err();
        assert!(
            plugin_error.contains("Selected plugin unavailable"),
            "{plugin_error}"
        );
    }

    #[tokio::test]
    async fn invalid_turns_do_not_enter_history() {
        let mut chat = Conversation::default();
        for (model, text) in [(" ", "Hello"), ("openai/model", " ")] {
            assert!(
                chat.ask_with_steering(
                    assistant_inference::Catalog::default().settings(model.to_owned(), None),
                    Question::new(text.to_owned()),
                    mpsc::channel(1).0,
                    mpsc::channel(1).1,
                )
                .await
                .is_err()
            );
        }
        assert_eq!(chat.messages().len(), 0);
    }
}
