//! Keep returned answers, including partial text. Dropping an unfinished request discards its prompt.

use assistant_plugins::{ThreadPlugins, Tools};
use runvil_host::client::{BaseUrl, Dialect, Model};
use runvil_types::{BlockContent, Message, ModelId, chat_has_tools, validate_history};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot};

use crate::{Activity, ModelSettings, Question, Steering, inference::Inference, turn};

/// History and reusable plugin handles for one chat in the current desktop session.
/// Each question supplies its own files and optional project. Temporary files
/// and tool approvals expire at the end of the turn.
#[derive(Default)]
pub struct Conversation {
    history: Vec<Message>,
    replay_model: Option<ReplayTarget>,
    plugins: ThreadPlugins,
}

struct Prompt {
    model: ReplayTarget,
    messages: Vec<Message>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplayTarget {
    model: ModelId,
    endpoint: String,
    dialect: Dialect,
}

impl ReplayTarget {
    fn from_model(model: &Model) -> Self {
        Self {
            model: model.model_id().clone(),
            endpoint: model.endpoint().base_url().url().to_owned(),
            dialect: model.dialect(),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    history: Vec<Message>,
    replay_model: Option<ReplayTarget>,
}

#[derive(Serialize)]
struct CheckpointView<'a> {
    history: &'a [Message],
    replay_model: &'a Option<ReplayTarget>,
}

fn needs_original_model(message: &Message) -> bool {
    message.replay.is_some()
        || message.blocks.iter().any(|block| {
            block.replay.is_some()
                || matches!(
                    block.kind,
                    BlockContent::Reasoning { .. } | BlockContent::Opaque(_)
                )
        })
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
    /// Restore private model history without restoring plugin resources,
    /// attachments, instructions, or permission grants.
    ///
    /// Use only state from the private journal, never interface input.
    ///
    /// # Errors
    /// Rejects malformed history, unpaired calls, missing private-data binding,
    /// and endpoint identities that contain credentials or are invalid.
    pub fn restore(saved: &str) -> Result<Self, &'static str> {
        let mut conversation = Self::default();
        conversation.restore_checkpoint(saved)?;
        Ok(conversation)
    }

    /// Reconcile history with the journal while retaining this chat's live
    /// plugin resources. Use this after an interrupted durable handoff before
    /// admitting the next turn. This never restores permission grants.
    ///
    /// # Errors
    /// The same validation errors as [`Self::restore`] leave this conversation
    /// unchanged.
    pub fn restore_checkpoint(&mut self, saved: &str) -> Result<(), &'static str> {
        let mut state: Checkpoint =
            serde_json::from_str(saved).map_err(|_| "Saved conversation is invalid.")?;
        validate_history(&state.history).map_err(|_| "Saved conversation is invalid.")?;
        if state.history.iter().any(needs_original_model) && state.replay_model.is_none() {
            return Err("Saved conversation is missing its private model binding.");
        }
        if let Some(target) = &mut state.replay_model {
            BaseUrl::new(&target.endpoint)
                .map_err(|_| "Saved conversation has an invalid model endpoint.")?
                .url()
                .clone_into(&mut target.endpoint);
        }
        self.history = state.history;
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
        serde_json::to_string(&CheckpointView {
            history: &self.history,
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
    /// Reasoning or private replay data binds that history to the original model.
    /// Dropping this future cancels local waiting. It cannot undo provider
    /// usage or a dispatched MCP action. Check the outcome before retrying.
    /// A retry starts a fresh turn with fresh approvals.
    ///
    /// # Errors
    /// Returns a user-facing diagnosis on invalid input, missing configuration,
    /// timeout or provider failure. In-memory history is unchanged on error.
    /// A committed checkpoint can outlive cancellation before acknowledgment;
    /// restore the journal's latest checkpoint before admitting another turn.
    pub async fn ask(
        &mut self,
        settings: ModelSettings,
        question: Question,
        progress: mpsc::Sender<Activity>,
    ) -> Result<Answer, &'static str> {
        self.ask_with_steering(settings, question, progress, mpsc::channel(1).1)
            .await
    }

    /// Ask as in [`Self::ask`], accepting additional text for the same turn.
    /// After each response and its tool replies, queued instructions enter the
    /// next model request in order. The turn never waits for another instruction.
    /// Only [`Activity::Steered`] confirms consumption. Inputs that arrive too
    /// late or exceed [`Steering::LIMIT`] receive no such confirmation.
    ///
    /// # Errors
    /// The same errors as [`Self::ask`] leave history unchanged, including
    /// instructions already consumed by this turn.
    pub async fn ask_with_steering(
        &mut self,
        settings: ModelSettings,
        question: Question,
        progress: mpsc::Sender<Activity>,
        steering: mpsc::Receiver<Steering>,
    ) -> Result<Answer, &'static str> {
        let input = question.prepare()?;
        // Only an explicit empty selection with tool-free history can omit
        // tool compatibility. Disabling new offers does not erase past calls.
        let has_tools = input
            .plugins
            .as_deref()
            .is_none_or(|plugins| chat_has_tools(&self.history, plugins));
        let model = settings.open(has_tools).await?;
        let tools = self
            .plugins
            .turn(&input.snapshot, input.project, input.plugins.as_deref())
            .await?;
        let prompt = self.prompt(
            &ReplayTarget::from_model(&model.model),
            input.message,
            input.instructions,
            &tools,
        )?;
        // Rendering and MCP discovery may contact a server; reject the prompt first.
        turn::check_initial(model.input_limit(), &prompt.messages)?;
        let tools = tools
            .for_model(model.model.model_info(), input.mcp_server)
            .await?;
        self.execute(prompt, model, tools, progress, steering).await
    }

    fn prompt(
        &self,
        model: &ReplayTarget,
        message: Message,
        instructions: Option<Message>,
        tools: &Tools,
    ) -> Result<Prompt, &'static str> {
        // Runvil requires provider data to stay intact on its original blocks.
        if let Some(owner) = &self.replay_model
            && owner != model
        {
            return Err(
                "This chat contains private model data. Switch back to the previous model or start a new chat.",
            );
        }
        let mut messages = self.history.clone();
        messages.push(Message::user(tools.workspace_context()));
        messages.extend(instructions);
        messages.push(message);
        Ok(Prompt {
            model: model.clone(),
            messages,
        })
    }

    async fn execute(
        &mut self,
        prompt: Prompt,
        model: impl Inference,
        tools: Tools,
        progress: mpsc::Sender<Activity>,
        steering: mpsc::Receiver<Steering>,
    ) -> Result<Answer, &'static str> {
        // The loop appends exchanges. Keep the workspace and reviewed
        // instructions in every request this turn, outside saved history.
        let Prompt {
            model: target,
            mut messages,
        } = prompt;
        let prompt_index = messages.len() - 1;
        let answer = turn::run(&mut messages, model, tools, progress.clone(), steering).await?;
        let replay_model = self.replay_model.clone().or_else(|| {
            messages[prompt_index..]
                .iter()
                .any(needs_original_model)
                .then_some(target)
        });
        let mut history = self.history.clone();
        history.extend(messages.into_iter().skip(prompt_index));
        let state = serde_json::to_string(&CheckpointView {
            history: &history,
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
pub(super) async fn render_tools(tools: Tools) -> Tools {
    let model = runvil_types::ModelDescriptor::new(
        ModelId::new("fixture", "model").unwrap(),
        "Fixture",
        None,
        None,
    );
    tools.for_model(&model, None).await.unwrap()
}

#[cfg(test)]
mod tests {
    use assistant_plugins::Snapshot;
    use runvil_types::{
        InferenceMetrics, InferenceResponse, InferenceStopReason, MessageRole, TokenUsage,
        ToolCall, ToolExecutor, ToolOffer,
    };
    use tokio::sync::oneshot;

    use super::*;

    fn test_snapshot() -> Snapshot {
        Snapshot::new(vec![("note".into(), "completed".into())]).unwrap()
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
                Activity::ToolStarted { committed, .. } | Activity::Output { committed, .. } => {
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
        // Run a scripted inference with the same turn context as a real request.
        async fn run(
            &mut self,
            message: Message,
            instructions: Option<Message>,
            model: impl Inference,
            tools: Tools,
            progress: mpsc::Sender<Activity>,
            steering: mpsc::Receiver<Steering>,
        ) -> Result<Answer, &'static str> {
            let tools = render_tools(tools).await;
            let prompt = self.prompt(&test_model(), message, instructions, &tools)?;
            let (tx, rx) = mpsc::channel(1);
            let (result, ()) = tokio::join!(
                self.execute(prompt, model, tools, tx, steering),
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

    async fn ask_model(
        chat: &mut Conversation,
        target: &ReplayTarget,
        reply: Message,
        requests: &mut Vec<Vec<Message>>,
    ) -> Result<Answer, &'static str> {
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let question = Message::user("What can you access now?");
        let tools = render_tools(tools).await;
        let prompt = chat.prompt(target, question, None, &tools)?;
        let response =
            InferenceResponse::new("fixture", vec![reply], InferenceStopReason::Stop).unwrap();
        let model = Capture(requests, Script([response].into()));
        let (tx, rx) = mpsc::channel(1);
        let (result, ()) = tokio::join!(
            chat.execute(prompt, model, tools, tx, mpsc::channel(1).1),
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
        let public = Message::assistant("Public");
        ask_model(&mut chat, &other, public.clone(), &mut seen)
            .await
            .unwrap();
        let hidden = MessageBlock::new(BlockContent::Reasoning {
            text: Some("synthetic marker".into()),
        });
        let mut reply = Message::assistant("Ready");
        reply.blocks.insert(0, hidden);
        let answer = ask_model(&mut chat, &original, reply, &mut seen)
            .await
            .unwrap();
        assert_eq!(answer.text, "Ready");
        assert_eq!(seen[1][1], public);
        chat = Conversation::restore(&chat.checkpoint().unwrap()).unwrap();
        let saved = chat.history.clone();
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
            let unused = Message::assistant("Unused");
            let error = ask_model(&mut chat, &target, unused, &mut seen)
                .await
                .unwrap_err();
            assert!(error.contains("Switch back"));
            assert_eq!(chat.history, saved);
            assert_eq!(seen.len(), 2);
        }
        let reply = Message::assistant("Resumed");
        let resumed = ask_model(&mut chat, &original, reply, &mut seen)
            .await
            .unwrap();
        assert_eq!(resumed.text, "Resumed");
        assert_eq!(seen[2][..saved.len()], saved);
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
        let mut reply = Message::assistant("Ready");
        reply.replay = Some(data.clone());
        assert!(needs_original_model(&reply));
        for block in [
            MessageBlock::text("Ready").with_replay(data.clone()),
            MessageBlock::new(BlockContent::Opaque(data)),
        ] {
            assert!(needs_original_model(&Message::new(
                MessageRole::Assistant,
                vec![block]
            )));
        }
    }

    #[test]
    fn restore_rejects_invalid_history_and_private_history_without_its_target() {
        let chat = Conversation {
            history: vec![Message::user("Question"), Message::assistant("Answer")],
            ..Conversation::default()
        };
        let saved = chat.checkpoint().unwrap();
        assert_eq!(Conversation::restore(&saved).unwrap().history, chat.history);
        let mut state: serde_json::Value = serde_json::from_str(&saved).unwrap();
        state["history"] = serde_json::to_value(vec![Message::tool("orphan", "output")]).unwrap();
        assert!(Conversation::restore(&state.to_string()).is_err());
        let hidden = Message::new(
            MessageRole::Assistant,
            vec![runvil_types::MessageBlock::new(BlockContent::Reasoning {
                text: Some("private marker".into()),
            })],
        );
        state["history"] = serde_json::to_value(vec![hidden]).unwrap();
        assert!(Conversation::restore(&state.to_string()).is_err());
        state["replay_model"] = serde_json::to_value(test_model()).unwrap();
        assert!(Conversation::restore(&state.to_string()).is_ok());
        state["replay_model"]["endpoint"] = "https://secret@example.com".into();
        assert!(Conversation::restore(&state.to_string()).is_err());
        state["replay_model"]["endpoint"] = "HTTP://LOCALHOST:1234/v1/".into();
        assert_eq!(
            Conversation::restore(&state.to_string())
                .unwrap()
                .replay_model,
            Some(test_model())
        );
    }

    #[tokio::test]
    async fn final_history_waits_for_checkpoint_and_a_lost_ack_preserves_memory() {
        let mut chat = Conversation {
            history: vec![Message::user("First"), Message::assistant("Done")],
            ..Conversation::default()
        };
        let previous = chat.checkpoint().unwrap();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let tools = render_tools(tools).await;
        let prompt = chat
            .prompt(&test_model(), Message::user("Second"), None, &tools)
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let model = Script([InferenceResponse::text("test", "Next").unwrap()].into());
        let ask = chat.execute(prompt, model, tools, tx, mpsc::channel(1).1);
        let store = async {
            let Some(Activity::Checkpoint { state, committed }) = rx.recv().await else {
                panic!("expected private checkpoint");
            };
            let restored = Conversation::restore(&state).unwrap();
            assert_eq!(
                restored.history.last().unwrap(),
                &Message::assistant("Next")
            );
            // A writer can commit successfully and lose the acknowledgment.
            drop(committed);
            state
        };
        let (result, committed) = tokio::join!(ask, store);
        assert!(result.is_err());
        assert_eq!(chat.checkpoint().unwrap(), previous);
        chat = Conversation::restore(&committed).unwrap();
        assert_eq!(chat.history.len(), 4);
    }

    #[tokio::test]
    async fn an_unsaved_tool_result_cannot_start_another_model_request() {
        let tools = ThreadPlugins::default()
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let tools = render_tools(tools).await;
        let mut requests = Vec::new();
        let model = Capture(
            &mut requests,
            Script([read_request("first", "/note")].into()),
        );
        let mut messages = vec![Message::user("Check")];
        let (tx, mut rx) = mpsc::channel(1);
        let run = turn::run(&mut messages, model, tools, tx, mpsc::channel(1).1);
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

    struct Script(std::collections::VecDeque<InferenceResponse>);

    impl Inference for Script {
        fn window(&self) -> Option<u32> {
            Some(8192)
        }

        fn request(
            &mut self,
            messages: &[Message],
            _offers: &[ToolOffer],
            _progress: &mpsc::Sender<Activity>,
        ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
            if self.0.is_empty() {
                assert_eq!(messages.last().unwrap().role(), MessageRole::Tool);
            }
            std::future::ready(self.0.pop_front().ok_or("Inference failed."))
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
        Steering {
            request: request.into(),
            text: text.into(),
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

    struct Capture<'a>(&'a mut Vec<Vec<Message>>, Script);

    impl Inference for Capture<'_> {
        fn window(&self) -> Option<u32> {
            self.1.window()
        }

        fn input_limit(&self) -> Option<u32> {
            Some(4096)
        }

        fn request(
            &mut self,
            messages: &[Message],
            offers: &[ToolOffer],
            progress: &mpsc::Sender<Activity>,
        ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
            self.0.push(messages.to_vec());
            self.1.request(messages, offers, progress)
        }
    }

    #[tokio::test]
    async fn admission_includes_history_workspace_and_reviewed_instructions() {
        let previous = vec![Message::user("a".repeat(8000)), Message::assistant("Done")];
        let mut chat = Conversation {
            history: previous.clone(),
            ..Conversation::default()
        };
        let input = Question::new("b".repeat(4100))
            .with_project(crate::Project::new(
                "Example".into(),
                std::env::temp_dir().canonicalize().unwrap(),
            ))
            .with_project_instructions("/project/AGENTS.md".into(), "c".repeat(4000))
            .prepare()
            .unwrap();
        let tools = chat
            .plugins
            .turn(&input.snapshot, input.project, input.plugins.as_deref())
            .await
            .unwrap();
        let mut requests = Vec::new();
        let model = Capture(&mut requests, Script([].into()));
        let mut prompt = chat
            .prompt(&test_model(), input.message, input.instructions, &tools)
            .unwrap();
        let messages = &mut prompt.messages;
        // The draft and history fit until the workspace is included.
        let refusal = turn::check_initial(model.input_limit(), messages).unwrap_err();
        let workspace = messages.remove(previous.len());
        turn::check_initial(model.input_limit(), messages).unwrap();
        messages.insert(previous.len(), workspace);
        let result = chat
            .execute(prompt, model, tools, mpsc::channel(1).0, mpsc::channel(1).1)
            .await;
        assert_eq!(result.unwrap_err(), refusal);
        assert_eq!(requests.len(), 0);
        assert_eq!(chat.history, previous);
    }

    #[tokio::test]
    async fn workspace_and_instructions_survive_reviews_and_steering_only_for_this_turn() {
        let mut chat = Conversation {
            history: vec![Message::user("First"), Message::assistant("Done")],
            ..Conversation::default()
        };
        let input = Question::new("Check".into())
            .with_project_instructions("/project/AGENTS.md".into(), "Use tabs.\r\n".into())
            .with_project(crate::Project::new(
                "Example".into(),
                std::env::temp_dir().canonicalize().unwrap(),
            ))
            .prepare()
            .unwrap();
        let tools = chat
            .plugins
            .turn(&input.snapshot, input.project, input.plugins.as_deref())
            .await
            .unwrap();
        let mut requests = Vec::new();
        let model = Capture(
            &mut requests,
            Script(
                [
                    read_request("first", "/note"),
                    InferenceResponse::text("test", "Checked").unwrap(),
                ]
                .into(),
            ),
        );
        let (tx, mut rx) = mpsc::channel(4);
        let (steer, pending) = mpsc::channel(1);
        steer.try_send(instruction("one", "Explain")).unwrap();
        let turn = chat.run(input.message, input.instructions, model, tools, tx, pending);
        let decline = async { review(&mut rx, 1, None).await.send(false).unwrap() };
        let (answer, ()) = tokio::join!(turn, decline);
        assert_eq!(answer.unwrap().text, "Checked");
        assert_eq!(requests.len(), 2);
        let first = &requests[0];
        assert_eq!(first.len(), 5);
        assert_eq!(first[2].role(), MessageRole::User);
        let workspace = first[2].visible_text();
        assert!(workspace.starts_with("Workspace for this turn."));
        assert!(workspace.contains("Project files under /project are read-only."));
        assert_eq!(first[3].role(), MessageRole::User);
        assert!(first[3].visible_text().ends_with("Use tabs.\r\n"));
        assert_eq!(first[4], Message::user("Check"));
        assert_eq!(requests[1].len(), 8);
        assert_eq!(requests[1][..5], first[..]);
        assert_eq!(requests[1][6].role(), MessageRole::Tool);
        assert_eq!(requests[1][7], Message::user("Explain"));
        assert_eq!(chat.history[..2], requests[0][..2]);
        assert_eq!(chat.history[2..6], requests[1][4..]);
        assert_eq!(chat.history[6..], [Message::assistant("Checked")]);

        // Ordinary text and tool exchanges can move to a different model intact.
        let previous = chat.history.clone();
        let target = ReplayTarget {
            model: ModelId::new("other", "fixture").unwrap(),
            ..test_model()
        };
        ask_model(
            &mut chat,
            &target,
            Message::assistant("No project"),
            &mut requests,
        )
        .await
        .unwrap();
        let (history, input) = requests[2].split_at(previous.len());
        assert_eq!(history, previous.as_slice());
        assert_eq!(input.len(), 2);
        let workspace = input[0].visible_text();
        assert!(workspace.starts_with("Workspace for this turn."));
        assert!(workspace.contains("No project is connected."));
        assert!(!workspace.contains("/project/"));
        assert_eq!(input[1], Message::user("What can you access now?"));
        assert_eq!(chat.history[..previous.len()], previous[..]);
        assert_eq!(
            chat.history[previous.len()..],
            [
                Message::user("What can you access now?"),
                Message::assistant("No project")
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
            let tools = chat
                .plugins
                .turn(&input.snapshot, input.project, input.plugins.as_deref())
                .await
                .unwrap();
            let model = Script(
                [
                    read_request("step", "/note"),
                    InferenceResponse::text("test", "Checked").unwrap(),
                ]
                .into(),
            );
            let (tx, mut rx) = mpsc::channel(2);
            let turn = chat.run(input.message, None, model, tools, tx, mpsc::channel(1).1);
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
            chat = Conversation::restore(&chat.checkpoint().unwrap()).unwrap();
        }
    }

    #[tokio::test]
    async fn stopping_at_review_discards_the_prompt_and_invalidates_the_decision() {
        let previous = vec![Message::user("First"), Message::assistant("Done")];
        let mut chat = Conversation {
            history: previous.clone(),
            ..Conversation::default()
        };
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(2);
        let (steer, pending) = mpsc::channel(1);
        steer
            .try_send(instruction("queued", "Still waiting"))
            .unwrap();
        let model = Script([read_request("first", "/note")].into());
        let decision = tokio::select! {
            result = chat.run(Message::user("Second"), None, model, tools, tx, pending) => {
                panic!("finished before approval: {result:?}");
            }
            decision = review(&mut rx, 1, None) => decision,
        };
        assert!(decision.send(true).is_err());
        assert!(rx.try_recv().is_err());
        assert_eq!(chat.history, previous);
    }

    #[tokio::test]
    async fn precheck_keeps_completed_output_but_stops_an_over_limit_followup() {
        let previous = vec![Message::user("First"), Message::assistant("Done")];
        let mut chat = Conversation {
            history: previous.clone(),
            ..Conversation::default()
        };
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let mut requests = Vec::new();
        // The short prompt and result fit by estimate. The provider measured
        // the entire input allowance before the tool result was appended.
        let call = read_request("first", "/note").with_metrics(usage(4096));
        let model = Capture(&mut requests, Script([call].into()));
        let (tx, mut rx) = mpsc::channel(2);
        let turn = chat.run(
            Message::user("Run it"),
            None,
            model,
            tools,
            tx,
            mpsc::channel(1).1,
        );
        let approve = async { review(&mut rx, 1, Some(4096)).await.send(true).unwrap() };
        let (result, ()) = tokio::join!(turn, approve);
        let message = result.unwrap_err();
        assert!(message.contains("Check") && message.contains("before retrying"));
        assert_eq!(requests.len(), 1);
        assert_eq!(chat.history, previous);
        assert!(matches!(
            rx.recv().await,
            Some(Activity::Started { step: 1 })
        ));
        assert!(matches!(
            rx.recv().await,
            Some(Activity::Output {
                step: 1, approved: true, failed: false, exit: None, text, ..
            }) if text.contains("completed")
        ));
        assert!(rx.recv().await.is_none());
    }

    #[tokio::test]
    async fn rejected_steering_stays_in_the_queue_without_an_acknowledgment() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let mut requests = Vec::new();
        let response = InferenceResponse::text("test", "First").unwrap();
        let model = Capture(&mut requests, Script([response].into()));
        let (tx, mut rx) = mpsc::channel(3);
        let (steer, pending) = mpsc::channel(1);
        steer
            .try_send(instruction("one", &"long ".repeat(4000)))
            .unwrap();
        let error = chat
            .run(Message::user("Start"), None, model, tools, tx, pending)
            .await
            .unwrap_err();
        assert!(error.contains("next model request"));
        assert_eq!(requests.len(), 1);
        assert_eq!(chat.history, [] as [Message; 0]);
        assert!(matches!(rx.recv().await, Some(Activity::Update { .. })));
        assert!(rx.recv().await.is_none());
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
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let answer = chat
            .run(
                Message::user("First"),
                None,
                Script([partial].into()),
                tools,
                mpsc::channel(1).0,
                mpsc::channel(1).1,
            )
            .await
            .unwrap();
        assert!(answer.partial);
        assert_eq!(answer.window, Some(8192));

        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let turn = chat.run(
            Message::user("Second"),
            None,
            Script([read_request("first", "/note")].into()),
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
    async fn steering_turns_a_final_reply_into_an_update_and_uses_the_last_usage() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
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
        let model = Script([response("Hello", 10), response("Salut", 17)].into());
        let answer = chat
            .run(Message::user("Greet"), None, model, tools, tx, pending)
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
                matches!(rx.recv().await, Some(Activity::Steered { request, text }) if request == id && text == input)
            );
        }
        assert!(rx.recv().await.is_none());
        assert_eq!(
            chat.history,
            [
                Message::user("Greet"),
                Message::assistant("Hello"),
                Message::user("Shorter"),
                Message::user("In French"),
                Message::assistant("Salut"),
            ]
        );
    }

    #[tokio::test]
    async fn steering_waits_for_the_tool_reply_and_preserves_the_next_review() {
        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let (steer, pending) = mpsc::channel(1);
        let model = Script(
            [
                read_request("first", "/note").with_metrics(usage(12)),
                read_request("second", "/note").with_metrics(usage(31)),
                InferenceResponse::text("test", "Done").unwrap(),
            ]
            .into(),
        );
        let turn = chat.run(Message::user("Check"), None, model, tools, tx, pending);
        let user = async {
            let first = review(&mut rx, 1, Some(12)).await;
            steer.try_send(instruction("one", "Check again")).unwrap();
            assert!(rx.try_recv().is_err());
            first.send(false).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Output {
                    step: 1,
                    approved: false,
                    ..
                })
            ));
            assert!(
                matches!(rx.recv().await, Some(Activity::Steered { request, text }) if request == "one" && text == "Check again")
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
                    approved: true,
                    duration_ms: Some(_),
                    failed: false,
                    exit: None,
                    ..
                })
            ));
            assert!(rx.recv().await.is_none());
        };
        let (answer, ()) = tokio::join!(turn, user);
        let answer = answer.unwrap();
        assert_eq!(answer.text, "Done");
        assert_eq!(answer.tokens, None);
        assert_eq!(chat.history[2].role(), MessageRole::Tool);
        assert_eq!(chat.history[3], Message::user("Check again"));
        assert_eq!(chat.history[4].role(), MessageRole::Assistant);
        assert_eq!(chat.history[5].role(), MessageRole::Tool);
    }

    #[tokio::test]
    async fn steering_at_the_tool_limit_preserves_all_results_without_more_offers() {
        struct CheckBudget;

        impl Inference for CheckBudget {
            fn window(&self) -> Option<u32> {
                Some(8192)
            }

            fn request(
                &mut self,
                messages: &[Message],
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
                assert_eq!(messages.last().unwrap(), &Message::user("Summarize"));
                std::future::ready(Ok(InferenceResponse::text("test", "Finished").unwrap()))
            }
        }

        let mut chat = Conversation::default();
        let tools = chat
            .plugins
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(4);
        let (steer, pending) = mpsc::channel(1);
        let turn = chat.run(
            Message::user("Check"),
            None,
            CheckBudget,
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
                        approved: false,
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
            .turn(&test_snapshot(), None, None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(Steering::LIMIT + 3);
        let (steer, pending) = mpsc::channel(Steering::LIMIT + 1);
        for i in 0..=Steering::LIMIT {
            steer.try_send(instruction(&i.to_string(), "More")).unwrap();
        }
        let model = Script(
            [
                InferenceResponse::text("test", "First").unwrap(),
                InferenceResponse::text("test", "Last").unwrap(),
            ]
            .into(),
        );
        let answer = chat
            .run(Message::user("Start"), None, model, tools, tx, pending)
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
        assert_eq!(chat.history.len(), Steering::LIMIT + 3);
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
