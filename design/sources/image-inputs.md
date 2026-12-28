# Image inputs: inspect a screenshot or compare references

- Source: [Image inputs](https://developers.openai.com/codex/image-inputs), ChatGPT Learn.
- Task: attach a design and a screenshot of the implementation. Ask for spacing and typography changes only, then request a fresh screenshot to verify the result.

## Documented behavior

On desktop, hold Shift while dragging an image into the composer. The user can also ask the agent to inspect a local image or use a screenshot tool to verify work in another app. These are separate ways of obtaining context. An error screenshot, diagram, mockup or existing asset supplies evidence. The prompt identifies what matters and the requested outcome.

The IDE extension uses Shift to distinguish a composer drop from an editor drop. The web composer accepts attachments, paste and drag. The interactive CLI accepts paste and image arguments using `-i` or the long image option, including repeated options or comma-separated paths. PNG and JPEG are documented examples. These surface differences matter when deciding what to test on Windows.

For multiple images, identify their order and relationship explicitly, such as first image expected, second image actual. Name the area to inspect, desired result, unchanged behavior and verification method. Inspection uses visual input. Creating or modifying the image itself uses [image generation](image-generation.md).

## Runvil Assistant design

1. Let the Tauri window route the Shift drop to the correct WebView composer once. Preserve the user's draft and attachment order. Give each pending attachment a stable identity so a slow decode cannot swap the first and second references.
2. Rust validates accessible file scope, content type, decode success and provider limits before submission. Keep image data separate from its display name. A selected path identifies a resource; any required read still goes through the appropriate permission check. An [appshot](appshots.md) may also supply accessible text.
3. Show which inputs are ready, failed or removed. A vision-incompatible model should leave the draft and attachments intact so the user can choose a compatible model or remove the images. Avoid quietly converting a visual comparison into a text-only request.
4. Submit ordered image parts with the user's text through Runvil message types. Preserve the association through retries and history restoration. A request for fresh evidence requires a new permitted capture after the edit. Label capture failure separately from edit failure.

## Acceptance checks

- Drop a PNG and JPEG with Shift and finish decoding in reverse order. Check both the composer and the model request against the original order. Confirm one attachment per file.
- Remove a still-loading reference and switch chats. Its late completion must not restore it or change the other draft.
- Deny a local read, supply a corrupt image and select a text-only model in separate trials. Preserve typed instructions and identify the affected input before inference.
- Complete a layout edit but deny the new screenshot. Report the edit as completed and visual verification as outstanding. The original reference cannot stand in for a new capture.
