# Fix a clipped tooltip and check the same chart again

Start the local app, open the pricing page beside the chat, point to February and mark the tooltip. Ask “Keep the tooltip inside the chart without moving the bars.” Review the diff, reload at the same width and hover February again. The result should show which state was checked and what still needs review.

Source: [OpenAI Browser](https://developers.openai.com/codex/browser/)

## What the reference documents

### Desktop preview and feedback

The desktop app installs Browser automatically. The CLI and IDE extension direct users to the desktop app. Ask in ordinary language or mention `@Browser` to open, click, type, inspect the rendered result, capture screenshots and verify a change. The guide suggests GPT-6.3 Astra for visual comparisons. An existing signed-in tab belongs to the browser extension instead.

1. Start or check the development server from the integrated terminal or a local environment action. Open a chat URL, choose New tab and enter an address, or press Ctrl+T on Windows and Linux, Cmd+T on Mac. A local route, file-backed page or public URL can be reviewed beside a diff.
2. Enter full view expands the current tab. Enter split view puts chat beside it. Ctrl+Shift+B on Windows and Linux or Cmd+Shift+B on Mac returns from full to split, otherwise shows or hides the tabs beside chat.
3. Choose Annotate in the toolbar. In Annotation mode, click an element or drag across a region. Describe the problem and desired result, then save. The example associates a numbered marker and a blue outline with an image of the page when the comment was made.
4. For style feedback choose Adjust beside the input. Preview text, font, spacing and color changes before sending. The example also shows text color, background, opacity and Cancel. Send a chat message asking for changes to the saved comments. Identify the route, target state such as loading, empty, error or success, and what must stay unchanged.
5. Recheck the rendered page when work finishes. Use the review pane for comments on repository changes.

### Profile, permissions and developer tools

The desktop profile has its own history and sessions. Sign in directly or check Settings > Browser for available profile imports. Typing in the address bar matches that profile’s history. Select a result to reopen it or submit an unmatched search term to Google. Settings > Browser supports searching, reopening and, where policy permits, removing entries. Clear browsing data takes a time range and data types. A task can ask separately to search history, which may reveal internal URLs and search terms.

Downloads default to the system Downloads folder. Settings > Browser lets the user change or reset the folder or enable Ask where to save downloads. Under Agent permissions, set defaults for browsing, downloads and uploads, then override individual websites. Removing an override restores the default. Administrators can restrict origins, transfers and developer access. The built-in browser cannot automate uploads even with permission. Review submissions, purchases, permission changes and deletions separately. A page can contain hostile instructions even after its origin is approved.

Settings > Browser > Developer mode > Enable full CDP access exposes sensitive internals through the Chrome DevTools Protocol. It supports JavaScript profiling, console and network inspection, DOM and applied styles in `@Browser` and, after extension setup, `@Chrome`. Enabling it still requires explicit approval for inspection of the target website. Administrators can lock it off with `browser_use_full_cdp_access = false` under `[features]` in `requirements.toml`.

### Different execution environments

In Codex Cloud, Browser Use and optional Computer Use run on the task computer. For example, start port 3000 there, enable email reminders on localhost, reload and verify persistence. If Desktop appears in the side panel, watch, select Take over for manual input, then Return control. A private HTTP preview opens just the app. Enterprise tasks inherit Global Agent Security requirements with supported overrides under Admin Console > Agent Security > Codex Cloud in `requirements.toml`.

Interactive cloud tools work without Playwright. A repeatable headless test is a separate command path requiring Playwright, browser binaries, system and app dependencies, a start command, port and test command or expected behavior. Check external network access or supply local fixtures.

On web and mobile, describe the task and follow progress in chat. ChatGPT chooses a plugin, cloud browser or both. Its separate computer can continue after the user closes theirs. It keeps its own cookies and sessions across tasks, independent of personal tabs, history, passwords, extensions and logins. Paid plans except Go support cloud browsing in all regions, subject to rollout and workspace policy. Enterprise requires admin enablement. Website sign-in rolls out on Plus, Pro and Business, excluding Enterprise and Edu.

- Settings > Cloud browser defaults to asking for new websites. Always ask reviews each request, Auto approve checks relevance first, and Always allow skips that check. Individual allow or block choices override the default. Bookings, payments and similar actions still require confirmation.
- Before sign-in a review model checks the request and destination for deception. Inspect the address, form preview or live page. Enter credentials and verification codes in the secure form, outside chat. The form sends them directly to the browser, outside model input, training and credential storage by ChatGPT. Supported iOS password managers can fill the form.
- On eligible plans, connect the latest 1Password app with a supported individual or family account through Settings > Passwords > Connect. Choose Fill with 1Password or Sign in with 1Password, verify the address, approve and complete additional verification.
- If offered, choose Sign in on web page instead, then I’m done to resume, or skip or cancel. Take over from desktop or mobile for blockers. Unsupported authentication, CAPTCHA or automation blocks may require manual completion or another tool.
- Settings > Cloud browser > Browser data clears one website or Clear all, ending the affected sessions. Settings > Data controls governs task context on web and mobile.

## Proposed Windows Runvil Assistant behavior

Tauri hosts a separate, unprivileged browsing view and profile alongside the trusted TypeScript SPA served by Axum. Keep remote navigation out of the app view and deny page access to native commands and the application socket. The independent Rust harness uses Runvil inference, capability and MCP plugin services, excluding `runvil-engine` and `runvil-harness` even transitively. Use the local Windows host for localhost. Treat cloud execution, account entitlements, remote sign-in and imports as separate capabilities requiring independent evidence.

Keep layout, focus, pending comments and previews in the SPA. Save a comment with a stable ID, tab, document generation, URL, viewport, element or region, captured image, requested style changes and text. Cancel restores the preview. Sending associates saved comments with one turn. Rust checks the target again before acting. If the page changed, retain the original evidence and ask for a fresh selection when the match is ambiguous. Compare the same route, viewport and interaction after reload and report any unverified state.

Rust checks managed restrictions first, then the operation’s origin exception or default on every navigation including redirects. Start with ask for agent access and full CDP off. Require separate decisions for history, sensitive actions and full inspection. Pause page capture and control for manual sign-in. Use the Windows save picker when requested. Keep file-backed previews inside approved roots. Route tool events and decisions by thread, turn and item over the Axum socket. Restore pending items on reconnect. Stop cancels pending work and records any completed effects.

## Acceptance tests

- Start with the server down. Opening the route reports the failing URL. Start the server and reload the same tab. Toggle full, split, hidden and visible with the shortcut. The draft and route survive.
- Adjust the tooltip color, cancel, then save an area comment. Verify the preview reverted and saving alone started zero turns. Send once, resize and replace the chart. Require a fresh target before editing if two charts match. Reload at the original width and check the tooltip bounds.
- Allow browsing, redirect to a blocked host and try full CDP under a managed ban. Both stop before dispatch. Remove the ban and enable developer mode. Reconnect during the separate inspection prompt and decline. The same request resolves once and ordinary preview remains usable.
- Cancel a save picker and verify zero files written. Reset the destination and retry with approval. Verify one file under Downloads. An upload request pauses for manual completion even with an upload exception.
- Deny a history search. Verify the model receives zero entries while the user can still reopen a local history match. Clear the selected range and verify unrelated entries remain.

Check the Windows build for annotation persistence across restarts, profile import options and exact styling before promising them. The guide establishes the gestures, not those details.
