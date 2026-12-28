# Link an account and decide who pays for requests

I want to sign in to a partner app, decide separately whether it can use my ChatGPT plan, cap its weekly usage and disconnect it later.

Source: [Sign in with ChatGPT](https://developers.openai.com/codex/sign-in-with-chatgpt), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/sign-in-with-chatgpt).

## Documented eligibility

Participation varies by app. Eligible Go, Plus, Pro and Business subscribers can allow supported apps to charge eligible AI requests to the same allowance used for Codex and eligible ChatGPT tasks. The partner may charge its own fees.

- The page lists Amp Code, Conductor, Dactyl, Devin, Hermes Agent, Hyperagent, Kilo Code, Notion, Vercel, Vorflux and Warp for plan usage, with Lovable marked coming soon.
- Airtable, Canva, GitLab, HubSpot and Supabase support identity only. The page lists OpenClaw, OpenCode, Pi and T3 separately as open-source integrations.

## Documented decisions

1. In the participating app or its web experience, choose Continue with ChatGPT. Sign in to the intended ChatGPT account. Review the requested profile information, such as name, email address and profile picture. Continue. If an existing account uses the same email, follow the partner’s confirmation prompts to link it. Alternatively sign in to the partner first and find ChatGPT in account or billing settings.
2. When offered, review Use your ChatGPT plan separately. Choose whether to allow it and select Continue, or Cancel. The grant covers eligible usage. Conversations, memories and other requested permissions remain separate. An illustrative partner composer shows Using ChatGPT plan, Manage usage and speed choices Instant, Medium, High and Fast, with a faster consumption warning. These are examples of partner controls.
3. In ChatGPT open Settings > Usage to inspect connected app usage. Under App limits open the percentage menu beside the app, choose a share of total weekly plan usage and select Save. The example shows 10% through 100% in 10-point steps and a control labeled Allow other apps to use credits after reaching your usage limit for approved apps. The displayed 100% is an example.
4. A cap reserves nothing. For example, if 85% of the weekly allowance is spent elsewhere, a 30% cap still leaves at most 15% of the total available from the plan. Credits depend on separate authorization. Business users can set their own limits or turn off plan use for connected apps they have used.
5. To sever the connection entirely, open ChatGPT Settings > Security and login > Sign in with ChatGPT, choose the app and select Disconnect.

## Documented Business controls

At admin.openai.com open Tenant settings > External access, select an app and set Use ChatGPT plan to Allowed. Repeat per app. Identity sharing is a separate control shown as Allowed by default.

For a shared policy, select the workspace at admin.openai.com, open Usage limits > ChatGPT plan > Usage in other services > Edit. Choose 0% to 100%, select Apply, then Save changes on the page. The illustrated 25% applies across approved services to each Standard or Premium member’s included allowance. Members with permission can use available workspace credits after that threshold. Usage-based members use only credits.

## Proposed Windows behavior

The source describes participating partners. Runvil Assistant participation, registration, callback support, usage reporting and billing eligibility require confirmation from the provider and Runvil service. Offer only the flows the active adapter actually supports. Keep working local providers available independently.

Tauri opens the trusted external authorization experience. Axum serves the TypeScript SPA and transports typed status over the existing WebSocket. The independent Rust harness uses Runvil provider services through an adapter, excluding `runvil-engine` and `runvil-harness` directly and transitively. The adapter owns provider-specific authorization, credentials and usage responses. Keep secrets out of the SPA, transcript and logs.

Track the pending attempt, confirmed identity and authorized funding separately. Show the account and funding source confirmed for the selected model before submission. Direct users to the provider’s usage settings for limits. Treat the provider as authoritative about remaining allowance, credit permission and revocation. Preserve the draft on denial and require an explicit choice before changing the billing source.

## Acceptance tests

- With identity-only support, complete profile consent and confirm the matching partner account. The composer retains its previous funding source. With plan support, cancel the second prompt and verify actual identity state with the service before displaying it.
- Cancel an attempt, start another with a different account and deliver the first completion late. Only the current attempt can change the displayed identity. Reconnect during consent and restore pending state without opening a second authorization window.
- Configure a 30% personal cap and exhaust a 25% workspace allowance across two apps. Deny workspace credits. A blocked request preserves the draft and explains the limit. After an authorized policy change, refresh status and send once on explicit retry.
- Disconnect in ChatGPT while the Windows composer is open. On the next authorization check, clear stale readiness, keep the thread and offer reconnection. A lost response after submission requires checking the original request outcome before retrying a potentially billable request.
