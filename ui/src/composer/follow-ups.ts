// Scope: Per-chat FollowUps waiting queue, neighbor-anchored in-place edits, steering state, and Outgoing composer snapshots.
// Excludes: Queue list DOM and drag reordering (queue-view.ts), wire sync (follow-up-sync.ts), and durable queue recovery (queued-drafts.ts).
import type { Picked } from "./attachment";
import type { PendingMessages, QueuedText, SavedQueuedText } from "../protocol";

// Capture the contents of the composer at the time the user queued it.
// The next draft can change independently, including its attachments.
export type Outgoing = { prompt: string; files: Picked[]; quotes: string[]; plugins: string[] | null };
export type QueuedMessage = Outgoing & { id: string };
export type Submission =
  | { message: Outgoing; fromQueue: false; remaining: PendingMessages }
  | { message: QueuedMessage; fromQueue: true; remaining: PendingMessages };
export type StartResult = "sent" | "unavailable" | "tooLarge";
type Start = (submission: Submission) => StartResult;

export function composerContents(chat: {
  text: string;
  selection?: { files: Picked[] };
  quotes: string[];
  plugins: string[] | null;
}): Outgoing {
  return {
    prompt: chat.text,
    files: chat.selection?.files ?? [],
    quotes: chat.quotes,
    plugins: chat.plugins ? [...chat.plugins] : null,
  };
}

export function samePlugins(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  const names = new Set(a);
  return names.size === new Set(b).size && b.every(name => names.has(name));
}

type Draft = Outgoing & { start: number; end: number; direction: "forward" | "backward" | "none" };
type Edit = {
  original: QueuedMessage;
  consumed?: boolean;
  previous: QueuedMessage | undefined;
  next: QueuedMessage | undefined;
  draft: Draft;
};

function plainText(message: Outgoing) {
  return !message.files.length && !message.quotes.length;
}

export function fitsPrompt(text: string): boolean {
  return new TextEncoder().encode(text).length <= 65536;
}

export class FollowUps {
  private rows: readonly QueuedMessage[] = [];
  private reason = "";
  private edit: Edit | undefined;
  private inFlight: QueuedMessage | undefined;
  private savedReferences: readonly SavedQueuedText[] = [];

  get messages(): readonly QueuedMessage[] { return this.rows; }
  get paused(): string { return this.reason; }
  get editing(): boolean { return !!this.edit; }
  get editingPrompt(): string | undefined { return this.edit?.original.prompt; }
  get steering(): QueuedMessage | undefined { return this.inFlight; }
  get references(): readonly SavedQueuedText[] { return this.savedReferences; }

  // Review one paused snapshot. Clearing removes only waiting messages; it does
  // not submit work or acknowledge persistence. Stale reviews change nothing.
  reviewClear(): { count: number; available: () => boolean; clear: () => boolean } | undefined {
    const rows = this.rows;
    const available = () => this.rows === rows && rows.length > 0 && !!this.reason
      && !this.edit && !this.inFlight && !this.savedReferences.length;
    if (!available()) return;
    return {
      count: rows.length,
      available,
      clear: () => {
        if (!available()) return false;
        this.rows = [];
        this.reason = "";
        return true;
      },
    };
  }

  // A read-only projection from the durable owner, never a second saved queue.
  showReferences(references: readonly SavedQueuedText[]): void { this.savedReferences = references; }

  restore(rows: QueuedText[], steering: string | null): void {
    this.edit = undefined;
    this.reason = "";
    this.rows = rows.map(({ id, text, plugins }) => ({
      id,
      prompt: text,
      files: [],
      quotes: [],
      plugins: plugins ? [...plugins] : null,
    }));
    this.inFlight = this.rows.find(message => message.id === steering);
    this.pause(false);
  }

  // An unfinished edit keeps its last committed row. Never restore a
  // message without the files or quotes the user intended to include.
  snapshot(composer: string): PendingMessages {
    const text = this.edit?.draft.prompt ?? composer;
    const rows = this.edit ? this.withEdit(this.edit) : this.rows;
    return {
      text: fitsPrompt(text) ? text : "",
      queue: rows.filter(plainText).map(({ id, prompt, plugins }) => ({
        id,
        text: prompt,
        plugins: plugins ? [...plugins] : null,
      })),
    };
  }

  add(message: Outgoing): boolean {
    if (this.rows.length >= 8 || this.reason || this.edit) return false;
    this.rows = [
      ...this.rows,
      { ...message, plugins: message.plugins ? [...message.plugins] : null, id: crypto.randomUUID() },
    ];
    return true;
  }

  remove(message: QueuedMessage): void {
    if (message === this.inFlight) return;
    // Keep the hidden row anchored even when a neighboring message is
    // deleted or consumed before the edit is finished or restored.
    if (this.edit?.previous === message) this.edit.previous = this.rows[this.rows.indexOf(message) - 1];
    if (this.edit?.next === message) this.edit.next = this.rows[this.rows.indexOf(message) + 1];
    this.rows = this.rows.filter(item => item !== message);
    if (!this.rows.length && !this.edit) this.reason = "";
  }

  // A socket write alone never consumes the row. Keep it until Steered.
  steer(message: QueuedMessage, send: (request: string, text: string) => boolean): void {
    if (this.savedReferences.length || this.inFlight || !this.rows.includes(message) || !plainText(message)) return;
    if (send(message.id, message.prompt)) this.inFlight = message;
    else this.pause(false);
  }

  rejectSteering(request: string, reason: string): void {
    if (this.inFlight?.id !== request) return;
    this.inFlight = undefined;
    this.reason = "Queue paused. " + reason;
  }

  // Same-window reconnect may release a lost request. Only a full restore
  // trusts Rust to match a remembered ID to the original row's exact text.
  reconcileSteering(admitted: string | null): void {
    if (this.inFlight?.id !== admitted) this.inFlight = undefined;
  }

  endTurn(): void {
    if (!this.inFlight) return;
    this.inFlight = undefined;
    if (!this.reason) this.pause(false);
  }

  // Admission may race the reconnect snapshot. A late or replayed
  // confirmation still consumes the exact original, even during an edit.
  consume(request: string, text: string): void {
    const matches = (row: QueuedMessage) => row.id === request && row.prompt === text && plainText(row);
    if (this.edit && matches(this.edit.original)) {
      this.edit.consumed = true;
      return;
    }
    const row = this.rows.find(matches);
    if (!row) return;
    if (this.inFlight === row) this.inFlight = undefined;
    this.remove(row);
  }

  beginEdit(original: QueuedMessage, draft: Draft): boolean {
    const index = this.rows.indexOf(original);
    if (index < 0 || this.edit || original === this.inFlight) return false;
    this.edit = { original, previous: this.rows[index - 1], next: this.rows[index + 1], draft };
    this.remove(original);
    return true;
  }

  // Earlier messages may already have been sent. Restore relative to
  // the surviving neighbors, never to a stale array index.
  private withEdit({ previous, next, original, consumed }: Edit, replacement?: Outgoing): QueuedMessage[] {
    const messages = [...this.rows];
    // Steering request IDs cannot be reused for a changed instruction.
    const unchanged = !replacement || (plainText(original) && plainText(replacement)
      && replacement.prompt === original.prompt && samePlugins(original.plugins, replacement.plugins));
    if (consumed && unchanged) return messages;
    const after = previous ? messages.indexOf(previous) : -1;
    const before = next ? messages.indexOf(next) : -1;
    const row = unchanged ? original : { ...replacement, id: crypto.randomUUID() };
    messages.splice(after >= 0 ? after + 1 : Math.max(0, before), 0, row);
    return messages;
  }

  finishEdit(running: boolean, replacement?: Outgoing): Draft {
    if (!this.edit) throw new Error("Missing queued message edit");
    const { draft } = this.edit;
    this.rows = this.withEdit(this.edit, replacement);
    this.edit = undefined;
    if (!this.rows.length) this.reason = "";
    else if (!running && !this.reason) this.pause(false);
    return draft;
  }

  // A reconnect retracts the automatic retry only if it is still untouched.
  // During an edit that retry is in the saved composer behind the editor.
  retractRetry(retry: Outgoing, composer: Outgoing | undefined): "keep" | "hidden" | "clear" {
    const current = this.edit?.draft ?? composer;
    if (!current || current.prompt !== retry.prompt || current.quotes !== retry.quotes
      || !samePlugins(current.plugins, retry.plugins)) return "keep";
    if (retry.files.length ? current.files !== retry.files : current.files.length > 0) return "keep";
    if (!this.edit) return "clear";
    this.edit.draft = {
      prompt: "",
      files: [],
      quotes: [],
      plugins: current.plugins,
      start: 0,
      end: 0,
      direction: "none",
    };
    return "hidden";
  }

  move(message: QueuedMessage, destination: number): void {
    const index = this.rows.indexOf(message);
    if (index < 0 || index === destination || destination < 0 || destination >= this.rows.length) return;
    const reordered = [...this.rows];
    reordered.splice(index, 1);
    reordered.splice(destination, 0, message);
    this.rows = reordered;
  }

  pause(interrupted: boolean): void {
    if (this.rows.length || this.edit) {
      this.reason = interrupted ? "Queue paused because you interrupted" : "Queue paused";
    }
  }

  private send(submission: Submission, start: Start): boolean {
    const result = start(submission);
    if (result === "sent") return true;
    if (result === "tooLarge") {
      this.reason = "Queue paused. Shorten the draft or remove a large attachment before resuming.";
    } else if (!this.reason) this.pause(false);
    return false;
  }

  // A manual send leaves any paused queue in place and clears the composer.
  submit(message: Outgoing, start: Start): boolean {
    if (this.edit || this.inFlight) return false;
    return this.send({ message, fromQueue: false, remaining: this.snapshot("") }, start);
  }

  // Submit the head and the exact remaining snapshot in one write. Preserve
  // identical prompts with distinct IDs and leave everything intact on failure.
  advance(composer: string, resume: boolean, start: Start): void {
    const message = this.rows[0];
    if (!message || this.savedReferences.length || this.inFlight || (this.reason && !resume)) return;
    const remaining = this.snapshot(composer);
    remaining.queue = remaining.queue.filter(row => row.id !== message.id);
    if (!this.send({ message, fromQueue: true, remaining }, start)) return;
    this.reason = "";
    this.remove(message);
  }
}
