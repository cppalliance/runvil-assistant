//! Check projected requests and bound tool results in model history.
//! The activity view keeps the original result. The provider still decides what fits.

use runvil_lua::{UsageAnchor, estimate_tokens, precheck};
use runvil_types::{InferenceResponse, Message};

pub(super) fn check_input(
    limit: Option<u32>,
    messages: &[Message],
    anchor: Option<&UsageAnchor>,
    follow_up: bool,
) -> Result<(), &'static str> {
    let Some(limit) = limit else {
        return Ok(());
    };
    precheck(messages, limit, anchor).map_err(|_| {
        if follow_up {
            "The next model request is estimated to exceed the input limit. Tools may already have run. Check the activity before retrying."
        } else {
            "This message is estimated to exceed the model’s input limit. Shorten it or choose a model with a larger context window."
        }
    })
}

pub(super) fn reply_bytes(
    input_limit: Option<u32>,
    messages: &[Message],
    response: &InferenceResponse,
) -> usize {
    let calls = response.iter_pending_calls().count();
    if calls == 0 {
        return 0;
    }
    let Some(limit) = input_limit.map(u64::from) else {
        return 10_000;
    };
    let used = response
        .usage()
        .filter(|usage| usage.total_tokens > 0)
        .map_or_else(
            || estimate_tokens(messages).saturating_add(estimate_tokens(response.output())),
            |usage| u64::from(usage.total_tokens),
        );

    // Runvil's input limit already reserves the reply. At roughly four
    // bytes per token, allow one eighth of the input per result and split
    // half the remaining space across this batch. Leave room for a notice
    // even when the reported usage has already exhausted the allowance.
    let single = limit * 4 / 8;
    let batch = limit.saturating_sub(used) * 4 / 2;
    let bytes = single.min(batch / calls as u64).clamp(256, 40_000);
    usize::try_from(bytes).expect("bounded reply size fits usize")
}

#[cfg(test)]
mod tests {
    use super::*;
    use runvil_types::{InferenceMetrics, TokenUsage, ToolCall, ToolExecutor};

    fn requests(count: u32) -> InferenceResponse {
        let calls = (0..count)
            .map(|i| ToolCall {
                id: format!("call-{i}"),
                name: "FixtureTool".into(),
                arguments: [("command".to_owned(), "pwd".into())].into_iter().collect(),
                executor: ToolExecutor::Client,
            })
            .collect();
        InferenceResponse::tool_calls("test", calls).unwrap()
    }

    fn usage(total: u32) -> InferenceMetrics {
        InferenceMetrics::new().with_usage(Some(TokenUsage::new(total, 0, total)))
    }

    #[test]
    fn allow_an_exact_fit_or_unknown_limit_and_explain_an_oversized_message() {
        let messages = [Message::user("Review this draft")];
        let size = u32::try_from(estimate_tokens(&messages)).unwrap();
        assert_eq!(check_input(Some(size), &messages, None, false), Ok(()));
        assert_eq!(check_input(None, &messages, None, false), Ok(()));
        let error = check_input(Some(size - 1), &messages, None, false).unwrap_err();
        assert!(error.starts_with("This message is estimated to exceed"));
        assert!(error.contains("larger context"));
    }

    #[test]
    fn follow_up_uses_reported_usage_only_for_the_exact_served_prefix() {
        let mut messages = vec![Message::user("Start")];
        let response = InferenceResponse::text("test", "Ready").unwrap();
        let usage = TokenUsage::new(80, 20, 100);
        let anchor = UsageAnchor::new(messages.clone(), response.output(), &usage);
        messages.extend_from_slice(response.output());
        let steering = [Message::user("Continue")];
        let size = 100 + u32::try_from(estimate_tokens(&steering)).unwrap();
        messages.extend(steering);
        let check =
            |messages: &[Message], limit| check_input(Some(limit), messages, Some(&anchor), true);
        assert_eq!(check(&messages, size), Ok(()));
        let error = check(&messages, size - 1).unwrap_err();
        assert!(error.contains("next model request"));
        assert!(error.contains("Check the activity before retrying"));
        messages[0] = Message::user("Changed");
        assert_eq!(check(&messages, size - 1), Ok(()));
    }

    #[test]
    fn limit_each_result_and_share_remaining_space_across_calls() {
        let response = requests(2).with_metrics(usage(7000));
        assert_eq!(reply_bytes(Some(8000), &[], &response), 1000);
        assert_eq!(reply_bytes(Some(16_000), &[], &response), 8000);
        assert_eq!(reply_bytes(Some(6000), &[], &response), 256);
        assert_eq!(reply_bytes(Some(u32::MAX), &[], &response), 40_000);
        assert_eq!(reply_bytes(None, &[], &response), 10_000);
        let done = InferenceResponse::text("test", "Done").unwrap();
        assert_eq!(reply_bytes(Some(8000), &[], &done), 0);
    }

    #[test]
    fn missing_or_zero_usage_counts_the_prompt_and_pending_call() {
        let messages = [Message::user("x".repeat(24_000))];
        let response = requests(1);
        let used = estimate_tokens(&messages) + estimate_tokens(response.output());
        let limit = Some(u32::try_from(used + 500).unwrap());
        assert_eq!(reply_bytes(limit, &messages, &response), 1000);
        let zero = response.with_metrics(usage(0));
        assert_eq!(reply_bytes(limit, &messages, &zero), 1000);
    }
}
