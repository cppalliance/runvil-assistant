# assistant-plugins

Binds offered tools to installed plugins, resolves project filename mentions, and dispatches calls through generic host callbacks. It refuses to own plugin behavior, permission policy, or plugin-specific branching. Schema inspection leaves permissions unchanged and execution reads typed tool outcomes rather than output text. Deadlines pause during user review and pending requests deny if the reviewer disconnects.
