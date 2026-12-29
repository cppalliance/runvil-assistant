use runvil_types::ModelControlSupport::{Supported, Unknown, Unsupported, WithoutThinking};
use runvil_types::ThinkingSupport::{Always, Never, Switchable};
use runvil_types::{
    InferenceOptions, ModelControlSupport, ModelDescriptor, ModelId, ThinkingRequest,
    ThinkingSupport,
};

use super::inference_options;

fn model(tools: ModelControlSupport, thinking: Option<ThinkingSupport>) -> ModelDescriptor {
    let id = ModelId::new("private-endpoint", "private-model").unwrap();
    let mut info = ModelDescriptor::new(id, "Example", None, thinking);
    info.controls.tools = tools;
    info
}

#[test]
fn defaults_omit_the_thinking_switch_unless_tools_require_it() {
    for (tools, thinking, default) in [
        (Unknown, None, None),
        (Supported, Some(Switchable), Some(true)),
        (WithoutThinking, Some(Never), None),
        (WithoutThinking, Some(Switchable), Some(false)),
    ] {
        let mut info = model(tools, thinking);
        info.controls.default_thinking = default;
        let options = inference_options(&info, None, true).unwrap();
        assert_eq!(options, InferenceOptions::default());
        options.resolve_for(&info, true).unwrap();
    }

    for default in [Some(true), None] {
        let mut info = model(WithoutThinking, Some(Switchable));
        info.controls.default_thinking = default;
        assert!(
            InferenceOptions::default()
                .resolve_for(&info, true)
                .is_err()
        );
        let options = inference_options(&info, None, true).unwrap();
        assert_eq!(
            options,
            InferenceOptions::default().with_thinking(ThinkingRequest::Disabled)
        );
        options.resolve_for(&info, true).unwrap();
    }
}

#[test]
fn explicit_effort_is_honored_or_rejected_without_falling_back() {
    let mut info = model(Supported, Some(Switchable)).with_effort_levels(vec!["high".into()]);
    let options = inference_options(&info, Some("high".into()), true).unwrap();
    let resolved = options.resolve_for(&info, true).unwrap();
    assert_eq!(resolved.effort, Some("high".into()));
    assert!(inference_options(&info, Some("low".into()), true).is_err());

    info.controls.tools = WithoutThinking;
    assert!(inference_options(&info, Some("high".into()), true).is_err());
}

#[test]
fn incompatible_tool_settings_do_not_expose_the_model_identity() {
    for info in [
        model(WithoutThinking, Some(Always)),
        model(WithoutThinking, None),
        model(Unsupported, Some(Switchable)),
    ] {
        let error = inference_options(&info, None, true).unwrap_err();
        assert!(!error.contains("private-"));
    }
}

#[test]
fn tool_free_requests_preserve_default_thinking_and_allow_text_only_models() {
    for tools in [Unsupported, WithoutThinking] {
        for thinking in [None, Some(Always), Some(Switchable)] {
            for default in [None, Some(true), Some(false)] {
                let mut info = model(tools, thinking);
                info.controls.default_thinking = default;
                let options = inference_options(&info, None, false).unwrap();
                assert_eq!(options, InferenceOptions::default());
                options.resolve_for(&info, false).unwrap();
            }
        }
    }
}

#[test]
fn tool_free_effort_still_requires_supported_thinking_and_a_known_level() {
    let mut info = model(WithoutThinking, Some(Switchable)).with_effort_levels(vec!["high".into()]);
    let options = inference_options(&info, Some("high".into()), false).unwrap();
    assert_eq!(options, InferenceOptions::default().with_effort("high"));
    assert!(inference_options(&info, Some("high".into()), true).is_err());
    assert!(inference_options(&info, Some("unknown".into()), false).is_err());
    info.thinking = Some(Never);
    let error = inference_options(&info, Some("high".into()), false).unwrap_err();
    assert!(!error.contains("private-"));
    assert!(!error.contains("with tools"));
}
