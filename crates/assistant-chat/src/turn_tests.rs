use assistant_plugins::{Snapshot, ThreadPlugins};
use runvil_types::{
    BlockContent, InferenceResponse, MessageBlock, MessageRole, ToolExecutor, ToolOffer,
    validate_history,
};

use super::*;

// Every script ends with a request made after tool withdrawal.
struct Script(std::vec::IntoIter<InferenceResponse>);

impl Inference for Script {
    fn window(&self) -> Option<u32> {
        None
    }

    fn request(
        &mut self,
        messages: &[Message],
        offers: &[ToolOffer],
        _progress: &mpsc::Sender<Activity>,
    ) -> impl Future<Output = Result<InferenceResponse, &'static str>> {
        validate_history(messages).unwrap();
        let response = self.0.next().expect("unexpected extra inference");
        assert_eq!(offers.is_empty(), self.0.as_slice().is_empty());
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

async fn at_limit(
    rounds: Vec<InferenceResponse>,
    approve: impl Fn(u32) -> bool,
    first_skipped: Option<u32>,
) -> (Result<Answer, &'static str>, Vec<Message>) {
    let model = Script(rounds.into_iter());
    let mut messages = vec![Message::user("Save a note")];
    let tools = ThreadPlugins::default()
        .turn(
            &Snapshot::new(vec![
                ("note".into(), "saved".into()),
                ("large".into(), "x".repeat(14_000)),
            ])
            .unwrap(),
            None,
            None,
        )
        .await
        .unwrap();
    let tools = crate::conversation::render_tools(tools).await;
    let (tx, mut rx) = mpsc::channel(1);
    let turn = run(&mut messages, model, tools, tx, mpsc::channel(1).1);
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
    (answer, messages)
}

#[tokio::test]
async fn healthy_turns_continue_after_thirteen_and_pair_every_call_beyond_sixty_four() {
    let rounds = vec![batch(1..=13), batch(14..=96), summary()];
    let (answer, messages) = at_limit(rounds, |_| true, Some(65)).await;
    assert_eq!(answer.unwrap().text, "Saved");
    assert_eq!(messages.last().unwrap(), &Message::assistant("Saved"));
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
        vec![Message::new(MessageRole::Assistant, blocks)],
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
