# Install a plugin and check what this chat can use

I want to summarize launch notes from Google Drive. Before searching, I want to know whether this chat can use Drive, which account it will use and how to remove the plugin later.

Source: [Plugins](https://developers.openai.com/codex/plugins), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/plugins).

## Documented discovery and installation

ChatGPT and Codex share a public catalog. ChatGPT supports web, desktop and mobile. The desktop app also supports Codex. Desktop only entries appear on the web for discovery, require the desktop app for installation and use, and are unavailable on mobile. The Codex IDE extension directs users to desktop or CLI.

1. On desktop or web, open Plugins in the intended workspace. Browse OpenAI for first-party entries, the workspace name for team entries, or Personal for marketplace entries including Created by me and Shared with me when available. Installed is a separate row. Administrators can import and sync a GitHub marketplace. Teams can distribute plugins through a repository marketplace.
2. Search or browse, open details and select the plus button. An MCP connection may prompt during install or on first use. Supported partners can offer Sign in with ChatGPT in beta to create or link an account. That step shares name, email and profile picture when available. Review data permissions and actions separately.
3. Start a new chat to load bundled skills. Describe the outcome directly to let the assistant choose installed tools, or type @ to pick a specific plugin or bundled skill. Examples include summarizing unread Gmail threads, retrieving Drive notes or drafting a Slack reply.
4. In Codex CLI use `/plugins` or launch `codex /plugins`. Switch marketplace tabs, inspect entries, install or uninstall, and press Space on an installed entry to toggle it. Start a new session after installing. API key users on CLI and desktop Codex can manage supported OpenAI-curated plugins. Unsupported OAuth flows restrict the selection. Usage appears on Platform Usage.
5. In a supported browser open the entry and select Uninstall plugin when offered. Administrators can control default and workspace-installed bundles. Removal affects that environment. Separately authorized MCP integrations stay connected until disconnected in ChatGPT.

## Documented readiness and trust

- Skills supply instructions, references and helper scripts on demand. MCP servers define tools, authenticate, return structured results and perform actions, optionally with custom UI. Browser extensions provide browser capabilities. Hooks run commands at configured lifecycle points and require review and trust before execution.
- Hook scripts must exist where the work runs. Web installation leaves deployment to the operator, for example through enterprise device management. Cloud-coordinated ChatGPT tasks exclude plugin hooks. Synced Work supports only administrator-defined MCP hooks configured in Agent Security.
- Web requests use workspace tools and permissions. Personal connections act as the user. Supported shared connections reuse an authorized account and may require a verified requester. The authentication method determines the external identity. Codex hosts also apply sandbox and approval policy. The service controls access and its terms and privacy policy apply to data sent through MCP.
- In an existing Cloud chat ask “Can you search Google Drive in this chat? Don’t run a search.” Even when Sources is missing, open Plugins in the same workspace, check Installed and the workspace tab, install and connect as needed. Ask again in that chat, then try a new Cloud chat if necessary. Return to the original for its files. Opening a Cloud chat on desktop leaves local files, credentials and machine-only tools on the computer.
- If missing, check installation, enabled state, workspace plugin and action policy, then environment permissions. If listed but failing, check the connected account’s actual rights. Discoverability, installation and a usable operation are separate facts.

## Documented platform exception

Apple Messages is local to the Apple Silicon macOS desktop build on all plans. It requires a chat with Mac access and macOS consent before reading. Install from Plugins and open a fresh chat to search or summarize iMessage, SMS or RCS, draft or send through Messages. This is outbound use of the Mac app, not a way to operate ChatGPT remotely. Managed workspaces can disable it through Computer Use.

By default review the message and recipients. Allow once covers one send. Always allow sending to this chat skips later confirmations for that chat, including when misleading content influences a request. Restore confirmation in Settings > Computer use > Manage next to Messages > Always allowed to send, select the trash icon by the chat and confirm Remove. Full access or suppressed prompts can prevent required confirmation. Switch to Ask for approval or Approve for me and retry.

## Proposed Windows behavior

Tauri hosts the TypeScript SPA served by Axum. The SPA displays directory results, details, selections and connection prompts from the existing WebSocket. The independent Rust harness uses Runvil plugin, capability and MCP services. Exclude `runvil-engine` and `runvil-harness` directly and transitively.

Use the active Runvil catalog and environment, with source and plugin IDs rather than display names. Present only supported sources and actions. Treat the macOS workflow as a platform filter test. Check packaged component support before install and explain incompatible requirements. The source leaves Windows catalog access, managed installation and hook deployment contracts open.

Rust resolves account, workspace, environment, installation, enablement and connection separately. For an availability question inspect metadata only. Recheck policy and identity at dispatch, including after a pending approval. Keep an explicit mention bound to the chosen plugin. When a fresh thread is required, preserve the original thread and its files. Distinguish disabling, removing a bundle and disconnecting a service.

## Acceptance tests

- Provide matching personal and team names. Install the team entry with deferred sign-in. Ask about availability and verify zero searches. Cancel connection on first use, then connect and explicitly retry. Only the chosen account performs one search.
- Disable an installed plugin during an approval, then reconnect. The stale approval cannot start the operation. Re-enable, recheck permissions and submit again.
- Deny a shared account access to a document. Report which connection needs access and keep the draft. After access is restored, retry without silently switching accounts.
- Remove a user-installed bundle and reopen Installed. Its independent connection remains available. A managed entry follows administrator policy. A Mac-only entry never offers Windows execution.
