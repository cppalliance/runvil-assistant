use assistant_input::Snapshot;
use assistant_plugins::ThreadPlugins;
use runvil_context::{InferenceResponse, SharedItem, estimate_tokens, validate_history};
use runvil_types::{
    BlockContent, InferenceMetrics, MessageBlock, MessageRole, TokenUsage, ToolExecutor, ToolOffer,
};

use super::*;

fn test_model_id() -> ModelId {
    ModelId::new("local", "fixture").unwrap()
}

fn fixture_model() -> runvil_types::ModelDescriptor {
    runvil_types::ModelDescriptor::new(
        ModelId::new("fixture", "model").unwrap(),
        "Fixture",
        None,
        None,
    )
}

// Every script ends with a request made after tool withdrawal.
struct Script {
    id: ModelId,
    rounds: std::vec::IntoIter<InferenceResponse>,
}

impl Inference for Script {
    fn model_id(&self) -> &ModelId {
        &self.id
    }

    fn window(&self) -> Option<u32> {
        None
    }

    fn request(
        &mut self,
        messages: &Projection,
        offers: &[ToolOffer],
        _progress: &mpsc::Sender<Activity>,
    ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
        validate_history(messages).unwrap();
        let response = self.rounds.next().expect("unexpected extra inference");
        assert_eq!(offers.is_empty(), self.rounds.as_slice().is_empty());
        std::future::ready(Ok(response))
    }
}

fn read(step: u32, path: &str) -> ToolCall {
    ToolCall {
        id: step.to_string(),
        name: "Read".into(),
        arguments: [("path".into(), path.into())].into_iter().collect(),
        executor: ToolExecutor::Client,
    }
}

fn batch(steps: impl Iterator<Item = u32>) -> InferenceResponse {
    let calls = steps.map(|step| read(step, "/note"));
    InferenceResponse::tool_calls("test", calls.collect()).unwrap()
}

fn summary() -> InferenceResponse {
    InferenceResponse::text("test", "Saved").unwrap()
}

struct AnswerScript {
    id: ModelId,
    expected: Vec<SharedItem>,
    response: Option<InferenceResponse>,
}

impl Inference for AnswerScript {
    fn model_id(&self) -> &ModelId {
        &self.id
    }

    fn window(&self) -> Option<u32> {
        None
    }

    fn request(
        &mut self,
        messages: &Projection,
        _offers: &[ToolOffer],
        _progress: &mpsc::Sender<Activity>,
    ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
        assert_eq!(messages.as_ref(), self.expected);
        std::future::ready(Ok(self.response.take().expect("no automatic continuation")))
    }
}

#[tokio::test]
async fn typed_endings_preserve_the_answer_in_an_explicit_follow_up() {
    for (reason, completion) in [
        (InferenceStopReason::Stop, Completion::Complete),
        (InferenceStopReason::Length, Completion::TokenLimit),
        (
            InferenceStopReason::ContentFilter,
            Completion::ContentFilter,
        ),
        (
            InferenceStopReason::Unknown("private-provider-label".into()),
            Completion::Unspecified,
        ),
    ] {
        let mut history = Conversation::default();
        history.push(Record::user("First")).unwrap();
        for follow_up in [false, true] {
            let expected = if follow_up {
                history.push(Record::user("Continue explicitly")).unwrap();
                vec![
                    SharedItem::user("First"),
                    SharedItem::assistant("Retained"),
                    SharedItem::user("Continue explicitly"),
                ]
            } else {
                vec![SharedItem::user("First")]
            };
            let model = AnswerScript {
                id: test_model_id(),
                expected,
                response: Some(
                    InferenceResponse::new(
                        "test",
                        vec![SharedItem::assistant("Retained")],
                        reason.clone(),
                    )
                    .unwrap(),
                ),
            };
            let tools = ThreadPlugins::default()
                .turn(&Snapshot::default(), None, None, &fixture_model(), None)
                .await
                .unwrap();
            let answer = run(
                &mut history,
                model,
                tools,
                mpsc::channel(1).0,
                mpsc::channel(1).1,
            )
            .await
            .unwrap();
            assert_eq!(answer.text, "Retained");
            assert_eq!(answer.completion, completion);
        }
    }
}

async fn at_limit(
    rounds: Vec<InferenceResponse>,
    approve: impl Fn(u32) -> bool,
    first_skipped: Option<u32>,
) -> (Result<Answer, &'static str>, Projection) {
    let model = Script {
        id: test_model_id(),
        rounds: rounds.into_iter(),
    };
    let mut history = Conversation::default();
    history.push(Record::user("Save a note")).unwrap();
    let tools = ThreadPlugins::default()
        .turn(
            &Snapshot::new(vec![
                ("note".into(), "saved".into()),
                ("large".into(), "x".repeat(14_000)),
            ])
            .unwrap(),
            None,
            None,
            &fixture_model(),
            None,
        )
        .await
        .unwrap();
    let (tx, mut rx) = mpsc::channel(1);
    let turn = run(&mut history, model, tools, tx, mpsc::channel(1).1);
    let review = async {
        let mut skipped = None;
        while let Some(event) = rx.recv().await {
            match event {
                Activity::ToolStarted { committed, .. } | Activity::Output { committed, .. } => {
                    committed.send(()).unwrap();
                }
                Activity::Review { step, decision, .. } => {
                    assert!(step <= TOOL_LIMIT && first_skipped.is_none_or(|first| step < first));
                    decision.send(approve(step)).unwrap();
                }
                Activity::Blocked {
                    step,
                    reason: SKIPPED,
                } => {
                    assert!(skipped.replace(step).is_none());
                }
                _ => {}
            }
        }
        assert_eq!(skipped, first_skipped);
    };
    let (answer, ()) = tokio::join!(turn, review);
    (answer, history.project().unwrap())
}

#[test]
fn allow_an_exact_fit_or_unknown_limit_and_explain_an_oversized_message() {
    let model = test_model_id();
    let sent = Projection::from(vec![SharedItem::user("Review this draft")]);
    let size = u32::try_from(sent.estimate_tokens()).unwrap();
    assert_eq!(
        check_input(
            &sent,
            &model,
            TokenBudget::from_input_limit(Some(size)),
            None,
            false
        ),
        Ok(())
    );
    assert_eq!(
        check_input(
            &sent,
            &model,
            TokenBudget::from_input_limit(None),
            None,
            false
        ),
        Ok(())
    );
    let error = check_input(
        &sent,
        &model,
        TokenBudget::from_input_limit(Some(size - 1)),
        None,
        false,
    )
    .unwrap_err();
    assert!(error.starts_with("This message is estimated to exceed"));
    assert!(error.contains("larger context"));
}

#[test]
fn follow_up_uses_reported_usage_only_for_the_exact_served_prefix() {
    let model = test_model_id();
    let mut history = Conversation::default();
    history.push(Record::user("Start")).unwrap();
    let sent = history.project().unwrap();
    let response = InferenceResponse::text("test", "Ready")
        .unwrap()
        .with_metrics(InferenceMetrics::new().with_usage(Some(TokenUsage::new(80, 20, 100))));
    let anchor = sent.anchor(&model, &response).unwrap();
    history.append_exchange(&response, Vec::new()).unwrap();
    let steering = [SharedItem::user("Continue")];
    let size = 100 + u32::try_from(estimate_tokens(&steering)).unwrap();
    history
        .push(Record::exact(steering[0].clone()).unwrap())
        .unwrap();
    let next = history.project().unwrap();
    let check = |projection: &Projection, limit| {
        check_input(
            projection,
            &model,
            TokenBudget::from_input_limit(Some(limit)),
            Some(&anchor),
            true,
        )
    };
    assert_eq!(check(&next, size), Ok(()));
    let error = check(&next, size - 1).unwrap_err();
    assert!(error.contains("next model request"));
    assert!(!error.contains("Tools"));
    let mut altered = next.to_vec();
    altered[0] = SharedItem::user("Changed");
    assert_eq!(check(&Projection::from(altered), size - 1), Ok(()));
}

#[tokio::test]
async fn healthy_turns_continue_after_thirteen_and_pair_every_call_beyond_sixty_four() {
    let rounds = vec![batch(1..=13), batch(14..=96), summary()];
    let (answer, messages) = at_limit(rounds, |_| true, Some(65)).await;
    assert_eq!(answer.unwrap().text, "Saved");
    assert_eq!(messages.last().unwrap(), &SharedItem::assistant("Saved"));
    validate_history(&messages).unwrap();
    let mut results = messages.iter().filter(|m| m.role() == MessageRole::Tool);
    for step in 1..=96 {
        let message = results.next().unwrap();
        let BlockContent::ToolReply(reply) = &message.blocks[0].kind else {
            panic!("expected a tool reply");
        };
        assert_eq!(reply.call_id, step.to_string());
        assert_eq!(reply.is_error, step > 64);
        if step <= 64 {
            assert!(message.content().contains("saved"));
        } else {
            assert_eq!(message.content(), SKIPPED);
        }
    }
    assert!(results.next().is_none());
}

#[tokio::test]
async fn denied_blocked_and_failed_calls_accumulate_across_rounds_and_successes() {
    let mut first: Vec<_> = (1..=10).map(|step| read(step, "/note")).collect();
    let mut unavailable = read(11, "/note");
    unavailable.name = "Unavailable".into();
    first.push(unavailable);
    let missing = ToolCall {
        id: "13".into(),
        name: "Unavailable".into(),
        arguments: [("path".into(), "/missing".into())].into_iter().collect(),
        executor: ToolExecutor::Client,
    };
    let second = vec![
        read(12, "/note"),
        missing,
        read(14, "/note"),
        read(15, "/note"),
    ];
    let rounds = vec![
        InferenceResponse::tool_calls("test", first).unwrap(),
        InferenceResponse::tool_calls("test", second).unwrap(),
        summary(),
    ];
    let (answer, messages) = at_limit(rounds, |step| step > 10, Some(14)).await;
    answer.unwrap();
    let results: Vec<_> = messages
        .iter()
        .filter(|m| m.role() == MessageRole::Tool)
        .collect();
    assert!(results[11].content().contains("saved"));
    assert!(results[12].content().contains("unavailable"));
    assert_eq!(results[13].content(), SKIPPED);
    assert_eq!(results[14].content(), SKIPPED);
}

#[tokio::test]
async fn intermediate_text_and_full_output_count_even_when_the_model_sees_an_excerpt() {
    // Leave 12,000 bytes. The file contains 14,000 bytes, but the model
    // receives at most 10,000 because this deployment has no known limit.
    let blocks = vec![
        MessageBlock::text("é".repeat((OUTPUT_LIMIT - 12_000) / 2)),
        MessageBlock::tool_call(read(1, "/large")),
        MessageBlock::tool_call(read(2, "/note")),
    ];
    let response = InferenceResponse::new(
        "test",
        vec![SharedItem::new(MessageRole::Assistant, blocks)],
        InferenceStopReason::ToolCalls,
    )
    .unwrap();
    let (answer, messages) = at_limit(vec![response, summary()], |_| true, Some(2)).await;
    answer.unwrap();
    assert!(messages[2].content().contains("bytes omitted"));
    assert_eq!(messages[3].content(), SKIPPED);
}

#[tokio::test]
async fn unsolicited_calls_after_withdrawal_cannot_start_another_round() {
    let (answer, _) = at_limit(vec![batch(1..=12), batch(13..=13)], |_| false, None).await;
    assert_eq!(
        answer.unwrap_err(),
        "Tool limit reached. Try a smaller task."
    );
}

#[test]
fn steering_new_validates_request_id_and_text_boundaries() {
    assert_eq!(
        Steering::new(String::new(), "Hello".into()).unwrap_err(),
        "Invalid message ID."
    );
    assert_eq!(
        Steering::new(" \t\r\n ".into(), "Hello".into()).unwrap_err(),
        "Invalid message ID."
    );
    assert_eq!(
        Steering::new("a".repeat(65), "Hello".into()).unwrap_err(),
        "Invalid message ID."
    );
    assert!(Steering::new("req".into(), String::new()).is_err());
    assert!(Steering::new("req".into(), " \t\r\n ".into()).is_err());
    assert!(Steering::new("req".into(), "a".repeat(64 * 1024 + 1)).is_err());

    let max_id = "a".repeat(64);
    let max_text = "a".repeat(64 * 1024);
    let valid = Steering::new(max_id.clone(), max_text.clone()).unwrap();
    assert_eq!(valid.request(), max_id);
    assert_eq!(valid.text(), max_text);
    assert_eq!(valid.into_parts(), (max_id, max_text));

    let preserved = Steering::new("msg-1".into(), "  Be brief.\n".into()).unwrap();
    assert_eq!(preserved.request(), "msg-1");
    assert_eq!(preserved.text(), "  Be brief.\n");
}
