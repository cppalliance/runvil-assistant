use runvil_types::ModelControlSupport::{Supported, Unknown, Unsupported, WithoutThinking};
use runvil_types::ThinkingSupport::{Always, Never, Switchable};
use runvil_types::{
    InferenceOptions, ModelControlSupport, ModelDescriptor, ModelId, ThinkingRequest,
    ThinkingSupport,
};

use super::tool_options;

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
        let options = tool_options(&info, None).unwrap();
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
        let options = tool_options(&info, None).unwrap();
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
    let options = tool_options(&info, Some("high".into())).unwrap();
    let resolved = options.resolve_for(&info, true).unwrap();
    assert_eq!(resolved.effort, Some("high".into()));
    assert!(tool_options(&info, Some("low".into())).is_err());

    info.controls.tools = WithoutThinking;
    assert!(tool_options(&info, Some("high".into())).is_err());
}

#[test]
fn incompatible_tool_settings_do_not_expose_the_model_identity() {
    for info in [
        model(WithoutThinking, Some(Always)),
        model(WithoutThinking, None),
        model(Unsupported, Some(Switchable)),
    ] {
        let error = tool_options(&info, None).unwrap_err();
        assert!(!error.contains("private-"));
    }
}
