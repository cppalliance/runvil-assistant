# Codex Parity Checklist

Live `[ ]` / `[x]` tracker for Codex parity work in `runvil-assistant/`. Keep `TODO.md` for short working memory; keep all checkboxes here.

## Rules

- Only the coordinator reads and edits `SPEC.md`. Subagents never edit `SPEC.md` or `../chat-gpt/`.
- Flip `[ ]` to `[x]` only after verification passes (`npm run check --prefix ui`, `npm run test:unit --prefix ui`, focused `ui/test/` suite, and light/dark screenshots for visual changes) and the implementation commit lands.
- Leave blocked items `[ ]` with a short `BLOCKED:` note naming the missing host, server, or protocol capability.
- Reference specs live read-only in `../chat-gpt/spec/`.

## Wave 1 - P0 UI-only

- [x] Shell appearance tokens, neutral dark surface/frame/text, alpha hairlines, motion, reduced-motion guards, and scrollbars (`755b2e9`).
- [x] Startup loader revealing a recoverable initial surface (`755b2e9`).
- [ ] Cached-theme prepaint across random host origins - `BLOCKED:` needs a persistent client-device bootstrap/appearance boundary (`TODO.md`).
- [x] Unified toast stack replacing fragmented notice bars (`b1cae84`; modal-surface follow-up `7ace448`).
- [x] Throttled, selection-safe Markdown rendering while answers stream (`30edafd`).
- [x] Compact code block frame, max-height cap, and syntax highlighting (`b474488`).
- [x] Markdown typography hierarchy, inline code pills, tables, and user bubble layout (`4218da8`).
- [x] Permission/approval card hierarchy, narrow stacking, scoped choices, and keyboard controls (`e89a5b7`).
  - Follow-up: Exact pending-approval cycling, command-palette discovery and per-chat draft-selection preservation delivered (`81866e6`); navigation never decides or resends work.
- [x] Activity row polish (icons, rail, scale, chevron, stdout footer, and reported `Output.durationMs`) (`c785fe0`).
  - Follow-up: Unread failed/interrupted Activity filtering delivered (`fa760c5`), with live-state precedence, visible global read scope and verified focus/recovery behavior.
- [x] Sidebar inline attention badges, hover quick actions, unread dot, and glass menus (`57e1e06`).
- [x] Reversible optimistic chat archiving with Undo toast and fixed Delete shortcut in row menu (`b1cae84`, `6e432bb`).
- [x] Accessible sidebar resizing, double-click reset, and opaque narrow overlays (`f34f6df`).
- [x] Local inline chat renaming, reliable Delete focus, and responsive glass dialogs (`6e432bb`, `3641737`).
- [ ] Per-rename pending/saved/error receipt state - `BLOCKED:` needs an Assistant-owned correlated operation or versioned save receipt (`TODO.md`).
- [x] Composer elevation, pill morph, compact 640px layout, and actionable disabled `#send` tooltips (`ede4795`).
  - Follow-up: Retained-file edits stay disabled while attachments load, previews remain available, and explicit Cancel reading files preserves existing attachments; native recovery and stale-completion checks pass (`a88a6c8`).
- [x] Anchored model picker popover with unified search and empty-list footer fix (`eab13f1`, `6118c3b`).
- [x] Right panel chrome, remembered widths, responsive focus, and readable diff summaries (`9b1d49f`, `51ae7d0`).
- [x] File-tree context, per-extension icons, sticky folders, transitions, and root loading recovery (`0c1b747`).
- [x] Grouped command palette with keyboard navigation and missing guarded desktop shortcuts (`f668eb5`, `f7e5f9d`).

## Wave 2 - P1 UI-only polish

### Already delivered

- [x] Guarded confirmation dialog for clearing paused queues (`8ebfb80`).
- [x] Undo toast restoring deleted queued messages (`7bc75c9`).
- [x] Row-scoped preview gallery for queued images (`5c34b39`).
- [x] Tree type-to-search filename filtering (`ec05b04`).
- [x] Context meter focus polish and bounded usage tooltip (`36d8ad2`).
- [x] Completed code export with safe filenames and guarded save feedback (`fdf56af`).
- [x] Files tab reordering without reloading previews (`f5446f5`).
- [x] Explicit retry for failed project file previews (`378b223`).
- [x] Paginated project chats respect hidden rows, with exact project-aware search selection (`2d31544`).

### Remaining

- [x] Copy one static rendered table as complete standalone Markdown, preserving formatting and references, with bounded preparation and explicit whole-copy refusal (`47187be`).
- [x] Review and replace all literal matches in a draft, with bounded atomic editing, preserved attachments and stale-review recovery (`576a731`).
- [x] Search hyperlinks by label or destination within a finished answer, copy addresses, and focus exact links before separate browser activation (`235448a`); this does not supply citation provenance.
- [x] Navigate Back and Forward through this window's visited chats, preserving drafts and skipping unavailable destinations without retargeting stale actions (`1cbbfcf`).
- [x] Browse and filter a finished answer's rendered sections, with bounded lists, explicit truncation and exact-heading focus that preserves unfinished drafts (`d7d5829`).
- [x] Actions/Chats search-session handoff preserving query, caret, focus, and project scope without executing work (`9077a40`).
- [x] Modal-surface notification presentation keeping notices usable above modal glass (`7ace448`).
- [x] Live code-pane following in transcript/streaming areas with independent paused scroll and Resume cue (`3747059`).
- [x] `Cmd/Ctrl+Shift+Enter` steer/queue invert and window-local default follow-up toggle in composer (`43f5983`).
- [ ] Per-row rejected queued message `Retry` affordance. `BLOCKED:` Assistant needs typed admission outcomes and immutable, route-bound attempt identity. Public Runvil admission already supports exact retry; current string failures and unused receipts lose that guarantee, and turn-admission absence cannot classify steering consumption. Host ownership and failed-deletion recovery must be verified before resend.
- [ ] Persistent `PromptHistory` across reloads (20 per chat) in client storage.
  - Partial: Existing journal replay restores the last twenty admitted prompts, including steering and lost-delivery recovery (`dcc965b` verification). Client storage and retention of never-admitted attempts are not implemented; a bounded text-only cache cannot safely merge uncertain identities or ordering.
- [x] Drag-active composer dimming (`[data-composer-drag-active]`) and drop copy polish (`de7cca8`).
- [ ] `@` mention popup quick-select (`1`-`3`), `Ctrl+N`/`Ctrl+P`, and popup layout polish.
  - Partial: `Ctrl+N`/`Ctrl+P` navigation delivered (`a605abb`); wrapping filenames and parent paths, bounded popup geometry and exact accessible paths delivered (`cd7a1b9`). Inspected Codex file mentions keep digits literal; its numeric quick-select belongs to a recent-model submenu. Preserve filename digits pending a distinct numeric-selection gesture.
- [x] Add `Rename project` to `projectMenu` (`309a8e5`).
- [ ] Bulk delete loop with partial-failure retry. `BLOCKED:` failed host deletion can report unresolved submission receipts as unused; fix and verify host recovery truth before adding batch retry.
- [x] Visible `historyError` state in sidebar (`2281472`).
- [x] Align 768px docked sidebar breakpoint and `inert` collapsed state (`3536985`).
- [x] Nav rail visual parity (36px rail and elevated preview card; observed Codex uses a 26px base with scaled tick widths, preserved here) (`523e3d0`).
- [x] Code block inner `Scroll to bottom` control, provided by streaming `Resume code scrolling` (`3747059`); observed Codex also limits this control to streaming panes.
- [x] Distinct 10px `pinnedToBottom` threshold and explicit wheel-cancel (`3db157e`).
- [x] Auto-link URLs inside approval `Reason` text (`5401713`).
- [x] Persist recent models across same-origin reloads and cap `#choose` at 256px (`14e47ec`); existing failed-catalog Retry verified with preserved drafts.
- [ ] Effort tick slider and opt-in context meter visibility toggle.
  - Partial: Opt-in context visibility with same-origin preference storage delivered (`c933e60`). Effort retains host-defined categorical choices; a numeric slider would invent unavailable strength semantics.
- [x] File-tree virtualization, `Ctrl+A`/`Shift` multi-select, tab pin/close-all confirm, and per-tab error boundary.
  - Delivered: Close all tabs confirmation (`51b0c56`), tab pinning (`0a6492f`), bounded tree rendering (`0d97d34`), explicit file multiselect with atomic reference insertion (`fc7b696`) and Collapse all folders (`bf71bb7`). Logical ranges, hidden checks, refusal recovery, native Undo, cached folders and theme layouts are verified. Existing preview Retry and source fallbacks contain demonstrated per-tab failures; no additional boundary is justified without a reproducible gap.
- [x] Syntax highlighting and `go-to-line` inside diff view (`53f8fb4`, `cf3a4bd`); exact file/side addressing, cancellation and stale-render cleanup verified.
- [x] Unified tabbed search modal (`F6` focus cycle) and regex find toggle (`c39743e`, `2ec252a`, `e594c0b`); cancellable bounded worker execution, stale-result rejection, explicit retry and literal-mode recovery verified.
  - Follow-up: Held Enter on Find Return or Close preserves selected draft text through dismissal and reopening, with fresh Enter restored after release (`ee65158`).
- [ ] Two-pane Settings dialog with reduced-motion and high-contrast toggles.
  - Partial: Responsive General/Appearance navigation, focus restoration and save recovery delivered (`d2e8d8c`); accessibility toggles await persistent client-device preference ownership.
- [x] About dialog in Help menu and throttled `titlebar.ts` resize listener (`a11ba8b`, `28093d0`).

## Wave 3 - Needs Tauri shell or server / protocol

- [ ] P0: Live workspace `diff` tab (`changes`, `last-turn`, `branch`, `commit`, `unified`/`split`/`auto`) and 20px git status lane.
- [ ] P1: Window bounds persistence, multi-monitor clamping, zoom-scaled titlebar height, quit confirm, and `Ctrl+W` double-press guard.
- [ ] P1: Live stdout `outputDelta` streaming with 50ms batching and 20k tail truncation.
- [ ] P1: Structured file-edit/patch diff cards (`+{added} -{removed}` pill, 6px dot, `Toggle diff`).
- [ ] P1: Inline `requestUserInput` question cards and collapsed `Asked` row.
- [ ] P1: Permissions/sandbox profiles (`read-only`, `auto`, `granular`, `full-access`) and branch switcher.
- [ ] P1: Inline diff comments and stale-diff guard.
- [ ] P1: Persistent bookmarks, `sentAtMs` timestamps, stopped elapsed time, `cmdIfMultiline` `SendKey`, drag-moving turned chats, and grouping/sorting persistence.
- [ ] P1: Richer `@` mention sources (chats, agents, skills, plugins, MCP) and backend slash commands (`/compact`, `/fork`, `/side`, `/status`).
- [ ] P1: Folder trust dialog and config-error recovery classification.
- [ ] P2: Collapsible reasoning viewport, edit/fork turn flows, plan card, MCP progress/logos, Sources panel, subagent cards, editable `text-editor:*`, LSP nav, speed tiers, custom sidebar sections, `glob`/`fuzzy` search contract, and updater banner.
  - `BLOCKED:` Sources needs an Assistant-owned citation projection through final answers, public wire events and durable history. Pinned Runvil already exposes public text-block citations; Assistant currently reduces final output to visible text. Ordinary hyperlinks, search results and private checkpoints cannot substitute for cited-source provenance.
