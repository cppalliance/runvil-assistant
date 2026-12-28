# Image generation: create, compare and revise assets in one chat

- Source: [Image generation](https://developers.openai.com/codex/image-generation), ChatGPT Learn.
- Task: create two onboarding illustrations. Select one, mark a mug for replacement with a plant and preserve the rest of the composition. Compare the revision with the original.

## Documented workflow

Describe an asset in the composer, optionally supplying [reference images](image-inputs.md) for transformation or guidance. The use cases include interface assets, banners, backgrounds, illustrations, sprite sheets and placeholders alongside code. Desktop, CLI and IDE users can explicitly invoke the `$imagegen` skill. The CLI supports `-i` for a reference, the IDE accepts Shift drag, and web chat accepts a composer attachment.

Select a generated image to expand it. **Focused** shows one image. **Canvas** shows images generated in that chat. In the collection view, use **Comment** for precise feedback on one or several images and **Multi-select** to choose what to include. Send the comments and additional editing instructions together in the same chat. An edit may target a selected region.

### What the request must preserve

- A short prompt, often one to three sentences, can specify audience, purpose, subject, action, setting, composition and style. Include framing, dimensions, light direction, palette, materials and explicit exclusions when consequential.
- For iterative edits, identify a small change and repeat the invariants. Replacing an object can require preserving the person, layout, lighting, colors and crop. Broader changes can adjust brightness, saturation, background complexity or style while retaining composition.
- For multiple references, keep the order and role of each image. One can define product geometry and another the line work, palette or shadows. Preserve spatial instructions such as keeping the upper right clear for later copy.
- Keep literal text, quotation marks, spelling and capitalization intact. Preserve font, size, color, position, line count and whether other text is permitted. Dense diagrams, posters and timelines need clear hierarchy and short labels. Inspect every word and finish production typography in a design tool when necessary.
- The source advises original treatments, permission for real likenesses and compliance with applicable policies. It describes OpenAI attribution as optional.

### Availability and cost

The reference identifies `gpt-image-2` for built-in generation. It reports average consumption of included Codex limits about 3 to 5 times faster than similar turns without images, varying with size and quality. This is not a per-image price. Web access depends on plan and workspace settings. For larger batches the article describes explicitly requesting API generation with `OPENAI_API_KEY` configured so API pricing applies.

## Runvil Assistant design

Resolve generation and editing capabilities separately from the chat model's ability to inspect images. Rust chooses a supported Runvil provider or plugin and keeps credentials out of the WebView. Treat a change from included usage to billable API work as an explicit user choice. Keep the reference model and cost estimate out of generic provider defaults.

Give each generated result a stable identity, thread, revision and source references. The SPA should derive both viewer modes from these records. Anchor a comment to a specific revision and region in original image coordinates, accounting for scaling and letterboxing. Preserve selection order independently from completion order. Submit a single edit request with the selected revisions, their respective comments and shared instructions.

Keep earlier results available for comparison. A failure on one asset should leave successful results and unsent feedback usable. Reconcile a lost response against the original request before offering a retry that might incur a second charge. Generating an asset and writing it into a project are distinct operations with separate outcomes.

## Acceptance checks

1. Generate two images and open both viewer modes. Verify that the collection excludes images from other threads. Switch modes and resize the window without moving a comment relative to its target.
2. Annotate both images, select only one and send. Inspect the request for the selected revision, correct region and shared text. Repeat with both selected and distinct comments.
3. Use one content reference and one style reference, then reverse their order. Check the submitted order, exact title text and unchanged constraints. Review the actual result separately from prompt fidelity.
4. Exhaust included usage during a batch. Preserve completed images, identify unfinished work and verify that the application does not silently switch billing routes or regenerate successful outputs.
