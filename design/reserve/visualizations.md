# Explore how changing one input affects a result

I want to attach weekly order counts, compare regions and adjust a date range in the answer. If the plot fails, I still need the numbers and an explanation I can check.

Source: [Visualizations](https://developers.openai.com/codex/visualizations), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/visualizations).

## Documented interaction

The preview depends on plan, account, workspace settings, platform and app version. The web supports eligible accounts. Desktop and mobile are rolling out, with mobile composer differences by version. The matching Visualize suggestion is the practical availability check, even for accounts on the same plan. Desktop users missing it can try the web or wait for rollout. Codex CLI and the IDE extension direct users to open the source material on supported web or desktop clients.

1. ChatGPT can choose a visual when it materially helps. To request one explicitly, type @ and start typing Visualize, or type `@Visualize` and choose the matching suggestion under Plugins. On the web its description is “Create visualizations and interactive tools”. Selection inserts a Visualize tag before the request.
2. Name the desired outcome, source, question and useful controls. Sources include prior chat content, pasted data, attachments and available connections. For complex work choose a higher reasoning setting when available.
3. Choose the smallest useful result. Diagrams show relationships or steps, charts and plots compare named numbers, and maps show geography. Use an interactive explanation, calculator or simulation when varying inputs, time, motion or position matters.
4. Wait for generation, which can take a minute or longer. Explore the result. In the same chat request controls, filters, comparisons or annotations, correct data, labels, units or assumptions, or ask for a simpler presentation. A follow-up may produce a replacement. Check the new version before relying on it.

## Documented interaction examples

The three examples illustrate controls and starting values, not universal defaults. Their text stays readable without JavaScript. Controls and animation require JavaScript.

- Spirograph: adjust fixed ring radius 93, rolling radius 36, pen distance 88 and speed 60%. Pause or Restart the trace. Match the ring, circle and traced path to the equations and ratio. The initial curve closes after 12 turns.
- Wave lab: adjust wavelength 2.0 cm, source spacing 7.3 cm and phase offset 100°, toggle the nodal guide and move a probe. Compare the two wave distances, their sum, net amplitude and interference classification. The example reports a 1.1 cm path difference as 0.55 wavelengths and destructive interference. Record the first bright band and nodal line, then predict the pattern change after shifting phase.
- Tokenizer: edit text, reveal whitespace and use Previous and Next step to follow UTF-8 bytes, ranked byte-pair merges and token IDs. “A token is a token” starts at step 1 of 12 with 18 byte pieces. Byte fallback handles unusual scripts and emoji. The teaching vocabulary illustrates fragments, punctuation and individual bytes. Actual preprocessing, ranks and IDs depend on the model, and special tokens are handled separately.

## Documented review and recovery

Treat the result as a snapshot of the inputs at creation. Check important values, geographic boundaries and assumptions. Request a concise summary, underlying data, axis and unit labels, keyboard controls, visible focus, readable contrast and cues beyond color. Remove looping motion when distracting. Review accessibility before sharing.

Use Share when available only after reviewing the full chat, including earlier messages and source data. Follow organizational rules for sensitive inputs. Download controls and formats vary. If export fails, ask for simpler underlying data.

For blank output, wait for completion, reload the chat once and then retry. If it still fails, simplify the request, aggregate or bin values, sample fewer points, reduce precision or remove a failing control or library. Ask for a static chart, diagram or plain data as a fallback.

## Proposed Windows behavior

Tauri hosts the TypeScript SPA served by Axum. The independent Rust harness uses Runvil model, capability and plugin services, excluding `runvil-engine` and `runvil-harness` directly and transitively. Check provider and renderer support before offering the tag. A tag expresses intent. Rust separately checks file and connection permissions before retrieving inputs.

Begin with a labeled comparison plot and date filter. Rust validates a bounded result containing the source snapshot, values, units, labels, filter range and text summary. Send it as a stable turn item over the existing WebSocket. The SPA draws with bundled components and native controls. Treat generated content as data. Keep model-supplied scripts outside the privileged webview. The source leaves the rendering protocol, size limits and export formats open.

Show progress until the authoritative outcome arrives. Keep the summary readable if rendering fails. Filter the snapshot locally, update the accessible comparison and preserve keyboard focus. A source refresh requires another authorized read. Keep replacements distinct from the original so the user can compare them.

## Acceptance tests

- Select the suggestion by keyboard, attach two regions and send. Narrow the range to a single week. Verify both totals and units against the attachment, visible focus, distinguishable series in monochrome and zero extra service calls. An empty range reports missing data rather than zero orders.
- Disconnect during a long generation. Reopen the thread and restore the same item without resubmitting. Stop explicitly in a second run and verify cancellation stays distinct from disconnection.
- Supply an invalid plot range. Preserve the text summary and source values. Reload once, then request a smaller chart. Verify a separate result appears and the original remains readable.
- Revoke source access after generation. The filter still operates on the authorized snapshot. A refresh reports the access problem and retains the previous result. On export failure, request plain data and compare it with the snapshot.
