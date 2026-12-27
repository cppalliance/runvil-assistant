//! Bound each tool result before it enters model history. The activity
//! view keeps the original result. The provider still decides what fits.

use runvil_lua::estimate_tokens;
use runvil_types::{InferenceResponse, Message};

pub(super) fn reply_bytes(
    input_limit: Option<u32>,
    messages: &[Message],
    response: &InferenceResponse,
) -> usize {
    let calls = response.pending_calls().len();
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
                name: "Shell".into(),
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
