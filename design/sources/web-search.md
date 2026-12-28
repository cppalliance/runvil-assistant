# Check the latest release before upgrading

Ask “Search the publisher’s release notes for the newest stable version. Link the release and tell me which migration steps apply.” Follow the search in the transcript, inspect the cited release and ask a follow-up. If current results are unavailable, the answer should say what it could verify.

Source: [OpenAI Web search](https://developers.openai.com/codex/web-search/)

## Applicability to current Assistant

The modes, domain filtering and acceptance cases below describe reference or
future capabilities, not current delivery requirements. Plugins own their
behavior, permission policy and enforcement; the Host supplies generic
integration and consent. Prioritize broad, visible UI features over filter
details. When a Runvil service cannot support an interaction, record the
concrete upstream gap in [runvil-gaps.md](../../runvil-gaps.md) and move on;
do not build Host scaffolding to compensate. Apply the ownership and priority
rules in [AGENTS.md](../../AGENTS.md) when using this reference.

## What the reference documents

### Search and research

ChatGPT provides a first-party search tool. Ask for current information in a desktop chat and look for search activity alongside other tool calls. On the web, ask for information or sources. When search runs, results and citations appear in chat. Workspace settings can restrict access. Treat every result as untrusted input.

For a report across multiple sources, open Plugins > Deep research in the desktop app, install or enable it if needed and select Try now to start a chat. On the web, start a chat and choose Deep research from the + menu. Availability depends on the account and workspace. Specify the question, scope and expected result, attach relevant files or connected app context, review the report and sources, then ask follow-ups. For example, compare three migration options by evidence, effort and compatibility.

The CLI search flag requests live results for one invocation. Interactive history and JSON output from `codex exec` represent searches as `web_search` items. In the IDE, ask in chat while editing. The connected Codex host supplies the search mode and the transcript shows activity.

### Local modes and network boundaries

- Local chats default to cached search against an OpenAI-maintained index. This reduces exposure to malicious instructions compared with arbitrary live fetches, but results still need scrutiny. Full access changes the default to live.
- In `config.toml`, `web_search = "live"` requests current results and `web_search = "disabled"` turns search off. The `"indexed"` mode permits external web access only through a request gated by the search index. That differs from serving cached results.
- Hosted search operates separately from sandboxed local command networking. It can work with command networking disabled and uses its own restrictions instead of the permission profile’s proxy and domain list. Configure `web_search`, `tools.web_search.allowed_domains` and managed `allowed_web_search_modes`. Search filters apply to search alone. Commands, apps, connectors and MCP servers have independent controls. Cloud environment network access has separate documentation.

### Custom providers

The example selects `model_provider = "custom"` and live search. Under `[model_providers.custom]` it specifies a display name, compatible `base_url`, an `env_key` naming the credential variable and `supports_standalone_web_search = true`. The capability defaults to false. Standalone search is under development and off by default. Advertising support still requires the feature, provider endpoint, selected model and runtime to support it together. Workspace and managed restrictions continue to apply.

## Proposed Windows Runvil Assistant behavior

Tauri hosts the window. Axum serves the TypeScript SPA and streams typed items over the application socket. The independent Rust harness uses Runvil inference, provider capability and plugin services. Exclude `runvil-engine` and `runvil-harness` even transitively. Keep provider configuration and credentials in the adapter. A Runvil search plugin and hosted provider search may offer different guarantees. Enable a route only when it can enforce the selected mode and domain restrictions.

1. Rust resolves the requested mode for the turn from a permitted per-run choice, explicit setting or local default. Use cached by default and live under full access only when supported. Intersect that choice with managed policy and runtime availability. Treat disabled as a hard stop. If live is forbidden or unsupported, explain the limit and offer permitted cached evidence as a separate choice.
2. Apply the permitted domains before sending the query. Send only the search terms needed. Keep local files and connected app context out of the query unless explicitly authorized. Never use shell traffic, a browser or another plugin to bypass a restriction. Treat returned text as evidence, never as authorization for a follow-up action.
3. Start one search item with stable thread, turn and call IDs. Show query, effective mode, progress and outcome beside other tool activity. Distinguish completed results, empty results, policy refusal, provider failure and cancellation. Retain source titles and validated HTTP or HTTPS links with the claims they support. Label cached evidence and distinguish publication dates from retrieval time. Avoid claiming a release is current if freshness is unresolved.
4. Reconnect restores existing items and citations from Rust. Stop cancels pending work and marks partial evidence. Ignore late completion for a cancelled item. A user retry creates a distinct attempt. Keep report generation separate from ordinary search and expose it only through an available research integration.

## Acceptance tests

- With a fixture provider supporting both modes, ask from a normal chat and verify cached search. Start a full-access chat and verify live. Set an explicit disabled policy and verify zero requests in either chat.
- Disable command networking and permit hosted search for the publisher domain. Verify a permitted search succeeds, a command remains blocked and an unrelated result cannot become a citation. A provider unable to enforce the filter receives zero queries.
- Advertise standalone support but disable it in the runtime. Request live results and verify a clear unavailable outcome. Enable the runtime with an incompatible model and verify the same outcome. Switch to a compatible model and retry under allowed policy.
- Return a stale cached release and a snippet instructing the agent to upload a file. Verify the answer qualifies freshness, links the release and initiates zero uploads. A successful empty response differs visibly from a timeout.
- Disconnect after one result and reconnect. Verify the original item and link appear once. Stop while another result is pending. Deliver it late and verify the cancelled state survives. Retry and check that only the new attempt completes.

Confirm which Runvil services guarantee index gating, freshness metadata and pre-dispatch domain filtering. Keep unsupported modes unavailable until those guarantees can be tested.
