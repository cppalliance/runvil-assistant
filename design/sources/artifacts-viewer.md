# Work with files: preview and revise an output beside the chat

- Source: [Work with files](https://developers.openai.com/codex/artifacts-viewer), ChatGPT Learn.
- Task: ask for an editable presentation based on source data. Review the deck alongside the chat, mark a chart on slide three, request clearer labels and verify that the rest of the deck stayed intact.

## Documented desktop behavior

Start with source files or data, output format, structure and review criteria. For a spreadsheet specify sheets, columns, charts and checks. For a presentation specify slide sections, sources and how to verify the result. The agent should report where each output was saved and which checks it actually performed.

While work runs, the chat sidebar can surface the plan, sources, generated files and conversation summary. Use these to inspect intermediate work or steer the task. After completion, the response can include a named file with **Open** and a composer for follow-up changes. Automatic previews can open a generated file when the task finishes.

The example deck shows an editable presentation alongside the conversation, a file name and type, slide position and total, zoom information, numbered slides and speaker notes with sources. It illustrates a useful verification fixture: a seven-slide deck with a title, counting criteria, master list, grouped details and exclusions. Verify editability and citations as well as rendering. The content and example zoom values are not application defaults.

### Preview by type

- Documents, presentations, spreadsheets and PDFs can appear beside chat. Preview support and annotation support are separate questions.
- When HTML previews are available, generated `.html` and `.htm` files can run as interactive previews. Switch between rendered output and underlying source.
- A standalone `.tex` file opens a LaTeX source editor alongside a PDF preview. When a built-in compiler is available, edits trigger compilation and refresh. **On failure, keep the latest source edits and the last successfully compiled PDF.**

### Request a precise revision

Use the same annotation workflow for supported office previews, code, Markdown and web content. Select a region and explain the desired change, such as a navigation font, a missing source for a claim or a chart label. The selection becomes context for the request. Specify what should remain unchanged. Review the resulting file name, location and verification report.

On the web, open or download the output and identify a page, slide, sheet, table or passage in the follow-up. The CLI creates and edits files in its working directory and reports paths and checks. The IDE uses the editor for text and code and compatible viewers for other formats. These paths also illustrate how to keep review useful when an embedded renderer is unavailable.

## Runvil Assistant design

1. **Identify outputs in Rust.** Associate each file with the producing turn, authorized resource, revision, format and reported checks. Distinguish file creation, successful preview generation and content validation. A failed renderer does not imply that the file write failed.
2. **Open beside the right chat.** The SPA resolves both manual Open and automatic preview through one action. Check the current thread and preview preference before opening. A late render for a background chat should not replace the user's current document. Preserve their draft, scroll position and zoom when possible.
3. **Separate untrusted content from the application.** Keep generated interactive HTML isolated from the privileged Tauri window, local application socket and filesystem. Display source as text. Bound compilation resources and file access. Keep format-specific rendering behind capabilities so an unavailable compiler does not block editing.
4. **Track revisions.** Bind each compile to a source revision. Install only a matching successful result. Distinguish the latest source from the revision behind the displayed PDF. If the first compile fails, show the error alongside editable source. Preserve the last successful preview on subsequent failures.
5. **Bind annotations to content.** Retain file identity, revision and a meaningful locator such as slide plus region, sheet plus cells, or passage plus surrounding text. Map zoomed selection coordinates back to the source. Send the selection and instruction together through the existing Rust harness. If a newer file invalidates the locator, ask the user to reselect before applying a potentially misplaced edit.

## Acceptance checks

- Generate a deck with automatic previews on, then off. Manual Open works in both cases. Finish a second chat's deck in the background and verify the foreground preview stays put.
- Zoom slide three, mark its chart and request a revision. Verify the target slide, unchanged surrounding slides, editable labels and source notes. Replace the file externally and check stale-selection recovery.
- Compile valid LaTeX, introduce an error, then correct it. Confirm the old PDF remains during the error, the edited source survives and a delayed older compile cannot overwrite the correction.
- Toggle rendered and source views for both HTML extensions. Confirm preview content cannot invoke desktop commands. With an unsupported preview format, keep the authorized output location and verification results available.
