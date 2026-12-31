use std::num::NonZeroU32;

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
        let options = inference_options(&info, None, None, true).unwrap();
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
        let options = inference_options(&info, None, None, true).unwrap();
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
    let options = inference_options(&info, Some("high".into()), None, true).unwrap();
    let resolved = options.resolve_for(&info, true).unwrap();
    assert_eq!(resolved.effort, Some("high".into()));
    assert!(inference_options(&info, Some("low".into()), None, true).is_err());

    info.controls.tools = WithoutThinking;
    assert!(inference_options(&info, Some("high".into()), None, true).is_err());
}

#[test]
fn incompatible_tool_settings_do_not_expose_the_model_identity() {
    for info in [
        model(WithoutThinking, Some(Always)),
        model(WithoutThinking, None),
        model(Unsupported, Some(Switchable)),
    ] {
        let error = inference_options(&info, None, None, true).unwrap_err();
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
                let options = inference_options(&info, None, None, false).unwrap();
                assert_eq!(options, InferenceOptions::default());
                options.resolve_for(&info, false).unwrap();
            }
        }
    }
}

#[test]
fn tool_free_effort_still_requires_supported_thinking_and_a_known_level() {
    let mut info = model(WithoutThinking, Some(Switchable)).with_effort_levels(vec!["high".into()]);
    let options = inference_options(&info, Some("high".into()), None, false).unwrap();
    assert_eq!(options, InferenceOptions::default().with_effort("high"));
    assert!(inference_options(&info, Some("high".into()), None, true).is_err());
    assert!(inference_options(&info, Some("unknown".into()), None, false).is_err());
    info.thinking = Some(Never);
    let error = inference_options(&info, Some("high".into()), None, false).unwrap_err();
    assert!(!error.contains("private-"));
    assert!(!error.contains("with tools"));
}
#[test]
fn explicit_generation_limits_preserve_defaults_and_unknown_metadata() {
    let mut info = model(Unknown, None);
    let cap = NonZeroU32::new(1024);
    for has_tools in [false, true] {
        let options = inference_options(&info, None, cap, has_tools).unwrap();
        assert_eq!(options.max_tokens, cap);
        assert_eq!(options.resolve_for(&info, has_tools).unwrap(), options);
    }
    info.controls.default_max_tokens = NonZeroU32::new(4096);
    let default = inference_options(&info, None, None, false).unwrap();
    assert_eq!(default, InferenceOptions::default());
    assert_eq!(
        default.resolve_for(&info, false).unwrap().max_tokens,
        NonZeroU32::new(4096)
    );
    let explicit = inference_options(&info, None, cap, false).unwrap();
    assert_eq!(explicit.resolve_for(&info, false).unwrap().max_tokens, cap);
}

#[test]
fn generation_limits_validate_model_output_context_and_reasoning_together() {
    use runvil_types::{ContextWindowLayout, ThinkingActivation};

    let mut info = model(Supported, Some(Switchable)).with_effort_levels(vec!["high".into()]);
    info.max_output = NonZeroU32::new(1024);
    assert!(inference_options(&info, None, NonZeroU32::new(1024), true).is_ok());
    let expected = "These model settings cannot be used together. Change the generated-token limit, model or reasoning level.";
    for has_tools in [false, true] {
        assert_eq!(
            inference_options(&info, None, NonZeroU32::new(1025), has_tools).unwrap_err(),
            expected
        );
    }
    info.max_output = None;
    info.context = NonZeroU32::new(2048);
    assert_eq!(
        inference_options(&info, None, NonZeroU32::new(2048), false).unwrap_err(),
        expected
    );
    info.controls.context_kind = ContextWindowLayout::Independent;
    assert!(inference_options(&info, None, NonZeroU32::new(2048), false).is_ok());
    let budget = NonZeroU32::new(1024).unwrap();
    info.controls.thinking_on = ThinkingActivation::Budget(budget);
    info.controls.budget_range = Some(budget..=budget);
    info.controls.budget_below_max_tokens = true;
    info.controls.effort_with_budget = true;
    assert_eq!(
        inference_options(&info, Some("high".into()), Some(budget), true).unwrap_err(),
        expected
    );
    assert!(inference_options(&info, Some("high".into()), NonZeroU32::new(1025), true).is_ok());
}
