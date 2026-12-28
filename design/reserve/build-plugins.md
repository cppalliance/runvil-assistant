# Turn a weekly document review into a private plugin

I want to give the assistant a template once, test it against two documents, then let my team use the same format. When I replace the template, I need to know exactly what everyone will get.

Source: [Build plugins](https://developers.openai.com/codex/build-plugins), redirected to [ChatGPT Learn](https://learn.chatgpt.com/docs/build-plugins).

## Documented workflow

ChatGPT supports creation and editing in a web conversation when the workspace enables them. Use plugins permission is required. Conversation changes need Plugin Creator, existing plugins need edit access, and the visual editor depends on separate availability. Personal and workspace plugins include editable replacements migrated from retiring Enterprise custom GPTs. The workflow requires no coding.

1. Start a chat, type @, search for Plugin Creator and select it. Describe one recurring job, when to run it, each input and attachment, and the intended reader, format, length and tone. Supply a good result, mandatory steps, review points and a rule for missing information. Label test inputs separately from reusable instructions.
2. For example, ask for a Document Summary skill with Overview, Key points and Open questions. Use only the supplied document, follow the attached template, mark gaps as “not provided” and leave the original intact. Answer follow-up questions, refine the instructions and review the name, description and references before finishing. New workspace plugins start private.
3. A skill can format pasted or attached material. An app can find a file, read it or perform supported actions. Combine both to compare two accessible documents against a checklist. In the intended workspace open Plugins, search by service or browse the workspace tab, then inspect Apps in the plugin details. Some accounts label the directory Apps. A service name alone says little about the bundle.
4. Check capabilities and connection status. Follow Connect, review permissions and sign in if required, or use the administrator-managed connection. Refer Disabled by admin and Admin approval required to the workspace administrator. Tell Plugin Creator which app to use, what to read or change and where to ask first. For example, read a link, include the source, draft only in chat and request an attachment on access failure. A custom MCP server can supply missing integration capabilities.
5. Review included apps, install if prompted and start a fresh chat. Type @ and part of the name, choose the plugin under Plugins rather than a similarly named skill, attach inputs and send. Connect when prompted. Check a familiar document against the template, then use an ambiguous or incomplete example. Check the references, omissions, app actions and actual teammate permissions. Save the prompts for regression checks.

## Documented editing and distribution

Open Plugins, select the entry and choose Edit from the top overflow menu. The example shows Details, Advanced, Name, Summary, Description, Apps, Add app, Skills, Add skill and Save and publish. Change metadata, add or remove bundled skills, or open a skill to edit instructions and files. Cancel discards unsaved changes. Saving immediately changes the current version for everyone with access. Reopen to check both the change and what should have stayed intact.

Alternatively choose editing in chat from the editor menu or mention Plugin Creator and identify the plugin. Distinguish correcting one answer from updating reusable behavior. Show the bad result, describe the expected one and request a sample on familiar input. For example, add a supporting passage to each key point while keeping the other sections. To replace a file, name the old one, attach its replacement and identify everything to preserve. Review instructions and files before finishing. Repeat saved prompts in a new chat and ask a teammate to check a typical task.

Share plugins permission lets the author choose people or groups. Publish plugins to workspace permission controls directory publication separately. Share a link, example prompt and maintainer. Each recipient needs installation unless an administrator installed it, Use plugins permission, app setup and source access. Workspace action restrictions still apply. For a missing editor check workspace, availability and edit rights. For a visible but unusable plugin check installation, use rights and connections separately. Packaging, public submission and GitHub marketplace synchronization have separate guides.

## Proposed Windows behavior

Tauri hosts the TypeScript SPA served by Axum. The SPA keeps the draft, selection and review position. Send the chosen workspace, plugin identity, base revision and intended change through the existing WebSocket. The independent Rust harness uses Runvil model, plugin and MCP services, excluding both `runvil-engine` and `runvil-harness` throughout the dependency graph.

Only offer authoring paths supported by the active service. The web guide establishes the workflow, not Windows availability or a storage API. Require service support for private creation, revision checks and permission-aware saving before offering shared edits. Keep test attachments confined to the turn unless explicitly included as references. Show the proposed changes and current audience before saving. Both editing paths use the same permission and revision check. Save updates an existing audience; expanding it requires a separate authorized action.

## Acceptance tests

- Create with one template and two test PDFs. Reopen the private plugin. Only the template appears in bundled files. In a fresh thread, the incomplete PDF produces the missing-information marker.
- Cancel a template replacement. Reopen and run the saved prompt against the original. Then save the replacement, reopen as a teammate and verify the revised format and retained instructions.
- Have two editors start from the same revision. After the first saves, keep the second draft for comparison, require review against the current revision and prevent silent overwrite. If the socket drops during save, reconcile the operation and revision before offering retry.
- Share with a colleague who can use plugins but cannot read the linked document. They can install and supply an attachment. Verify the author’s connection stays private and the source document stays unchanged.
