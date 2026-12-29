//! Preserve plugin output for activity; limit only the model history copy.
use runvil_types::{ToolCall, ToolOutput, ToolOutputTrust, ToolReply, ToolReplyPart};
use serde_json::json;
/// A completed tool call, ready for display and model history.
pub struct Execution {
    call_id: String,
    untrusted: bool,
    is_error: bool,
    /// Original plugin text, without host interpretation.
    pub output: String,
    /// Reserved for a future structured plugin status; text is never parsed.
    pub exit_code: Option<i32>,
}
impl Execution {
    pub(super) fn new(call: &ToolCall, output: ToolOutput) -> Self {
        Self {
            call_id: call.id.clone(),
            untrusted: output.trust() != ToolOutputTrust::Trusted,
            is_error: false,
            output: output.into_text(),
            exit_code: None,
        }
    }
    pub(super) fn discovery(reply: runvil_tools::DiscoveryReply) -> Self {
        Self {
            call_id: reply.call_id,
            untrusted: reply.output.trust() != ToolOutputTrust::Trusted,
            is_error: reply.is_error,
            output: reply.output.into_text(),
            exit_code: None,
        }
    }
    /// Bound the final encoded text, preserving UTF-8 and the trust envelope.
    #[must_use]
    pub fn reply(&self, max_bytes: usize) -> ToolReply {
        ToolReply {
            call_id: self.call_id.clone(),
            content: vec![ToolReplyPart::Text {
                text: self.bounded_text(max_bytes.max(256)),
            }],
            is_error: self.is_error,
        }
    }
    fn render(&self, text: &str) -> String {
        if self.untrusted {
            json!({"untrusted_tool_output": text}).to_string()
        } else {
            text.to_owned()
        }
    }
    fn bounded_text(&self, max_bytes: usize) -> String {
        let text = self.output.as_str();
        if text.len() <= max_bytes {
            let full = self.render(text);
            if full.len() <= max_bytes {
                return full;
            }
        }
        // Measure the encoded result. A single input byte can expand to six
        // JSON bytes, and cutting an encoded escape could break the envelope.
        let excerpt = |keep: usize| {
            let left = text.floor_char_boundary(keep / 2);
            let right = text.ceil_char_boundary(text.len() - keep.div_ceil(2));
            let omitted = right - left;
            let head = &text[..left];
            let tail = &text[right..];
            self.render(&format!("{head}\n[{omitted} bytes omitted]\n{tail}"))
        };
        let mut low = 0;
        let mut high = text.len().min(max_bytes);
        while low < high {
            let keep = low + (high - low).div_ceil(2);
            if excerpt(keep).len() <= max_bytes {
                low = keep;
            } else {
                high = keep - 1;
            }
        }
        excerpt(low)
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn reply_text(reply: &ToolReply) -> &str {
        let [ToolReplyPart::Text { text }] = reply.content.as_slice() else {
            panic!("expected one text result");
        };
        text
    }

    fn check_omission(original: &str, excerpt: &str) {
        let (head, rest) = excerpt.split_once("\n[").unwrap();
        let (count, tail) = rest.split_once(" bytes omitted]\n").unwrap();
        assert!(!head.is_empty() && original.starts_with(head));
        assert!(!tail.is_empty() && original.ends_with(tail));
        assert_eq!(
            count.parse::<usize>().unwrap(),
            original.len() - head.len() - tail.len()
        );
    }

    #[test]
    fn clip_only_the_model_copy_at_utf8_boundaries() {
        let call = ToolCall::from_parts("read", "Read", json!({})).unwrap();
        let original = "a🌳λ".repeat(80);
        let result = Execution::new(&call, ToolOutput::trusted(original.clone()));
        assert_eq!(
            result.reply(original.len()),
            ToolReply::text(&call, &original)
        );
        assert_eq!(result.reply(0), result.reply(256));
        for limit in [256, 257, 258, original.len() - 1] {
            let reply = result.reply(limit);
            assert_eq!(reply.call_id, call.id);
            assert!(!reply.is_error);
            let excerpt = reply_text(&reply);
            assert!(excerpt.len() <= limit);
            check_omission(&original, excerpt);
        }
        assert_eq!(result.output, original);
    }
    #[test]
    fn untrusted_output_keeps_one_valid_envelope_within_the_encoded_budget() {
        let call = ToolCall::from_parts("id", "UnknownTool", json!({})).unwrap();
        let text = "\"\\\n🌳".repeat(400);
        let result = Execution::new(&call, ToolOutput::untrusted(text.clone()));
        for limit in [256, 300, 1024] {
            let reply = result.reply(limit);
            let encoded = reply_text(&reply);
            assert!(encoded.len() <= limit);
            let value: serde_json::Value = serde_json::from_str(encoded).unwrap();
            let excerpt = value["untrusted_tool_output"].as_str().unwrap();
            check_omission(&text, excerpt);
        }
        assert_eq!(result.output, text);
    }
}
