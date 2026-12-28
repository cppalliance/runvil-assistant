# Review a Windows task from a phone

Leave a test repair running on the PC. On the phone, find that task, inspect the command waiting for permission, approve it once and review the diff and test result before asking for another change.

Source: [Codex on mobile](https://developers.openai.com/codex/mobile).

## Documented behavior

The ChatGPT mobile app controls tasks running in Cloud or on a connected Mac or Windows PC. Availability depends on rollout and workspace settings. Organization security policies still govern execution. Use ChatGPT for ordinary mobile chats. The setup instructions specifically cover iOS.

1. On the computer open ChatGPT desktop > Settings > Connections > Control this Mac or PC. Choose Set up or Add, approve remote access and complete any verification.
2. Scan the QR code using a trusted phone you own. Sign in to the same ChatGPT account and workspace and approve the connection. Keep the computer awake and online.
3. In ChatGPT on iOS open Codex, or Remote on versions that still use that label. Choose the connected computer to start or continue work.

The examples show All, Cloud and named host filters, with Pinned and Today groups. Follow active tasks across hosts, reopen a conversation and see which tasks need input. Send instructions while work runs. For a new task choose Cloud and an environment or a computer and project, then describe the work. The local example also shows Work locally, the branch and model.

The permission example displays the command and offers Approve, Always approve, Tell Codex what to do and Deny. Review the command or requested action before continuing. The page leaves the scope and lifetime of repeated approval to other guidance. Review responses, test results and changes. The example shows total file count, added and removed lines overall and per file, then a numbered diff with surrounding context.

## Proposed Windows Runvil Assistant behavior

Treat the phone as another view of a host-owned thread. Tauri owns Windows pairing consent and window lifecycle. Axum serves the TypeScript SPA and desktop WebSocket on loopback. Keep that listener private. A separate authenticated connection service would have to verify devices, account, workspace and revocation before forwarding any request. Until that service exists, keep remote setup unavailable. Cloud execution also requires an explicit backend. The source describes a user workflow, not a transport protocol.

The independent Rust harness owns thread, turn, tool and decision identities. Use Runvil model, capability and plugin services, excluding engine and harness crates directly and transitively. Check remote authority and local policy on every action. Bind pairing to a single expiring challenge and require confirmation at both ends. Revocation blocks future reads and decisions immediately.

Scope every selection to host and thread. Keep the chosen project and branch visible before sending. Show offline state when the host disconnects, preserve unsent text and refresh outstanding requests on reconnect. A lost phone connection leaves host work running. Never reroute a local request to Cloud.

Approve authorizes the displayed action once. Offer Always approve only if policy supports a clearly described matching rule and duration. Alternative instructions leave the original command unauthorized. Deny resolves the request without dispatch. Accept only the first valid answer to a pending request and refresh both views from its recorded outcome. Show test success only after receiving the test result.

## Acceptance tests

1. Scan from another workspace, then reuse an expired code. Both attempts leave local tasks private. Generate a fresh code and complete both confirmations under the matching identity. The PC appears once.
2. Open identically named tasks on two hosts. Select the PC, put it to sleep and submit instructions. Keep the draft on that PC's thread. Wake it, refresh and send once. Verify the other host received nothing.
3. Deny on desktop while the phone displays the request. A late mobile approval shows the denial and the command never runs. Repeat with a successful approval whose acknowledgment is lost. Reconnect to one recorded command result.
4. Revoke the phone during diff review. Reject the next request for file contents and show disconnected state. Local review remains usable. Pair again and verify the file totals, numbered lines and failed test result match desktop.
