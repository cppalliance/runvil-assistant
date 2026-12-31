// Scope: Per-chat in-memory sent-prompt history (PromptHistory) for Up/Down stepping and deduplicated search snapshots.
// Excludes: Ctrl+R #prompt-recall search popover DOM (prompt-recall.ts) and composer ArrowUp/ArrowDown key handling (composer.ts).

// A recalled prompt is editable text. Files and quoted passages belong
// to the current draft, never a previous turn.
export class PromptHistory {
  readonly #sent: string[] = [];
  #index: number | undefined;

  record(text: string): void {
    if (/[^\s\u0085]/u.test(text)) {
      this.#sent.push(text);
      if (this.#sent.length > 20) this.#sent.shift();
    }
    this.reset();
  }

  reset(): void {
    this.#index = undefined;
  }

  // Search is a snapshot; it cannot move ordinary Up/Down recall.
  recent(): string[] {
    return [...new Set([...this.#sent].reverse())];
  }

  step(current: string, older: boolean): string | undefined {
    const count = this.#sent.length;
    if (!count) return;
    if (this.#index === undefined) {
      if (current || !older) return;
      this.#index = count - 1;
    } else {
      if (current !== this.#sent[this.#index]) return;
      this.#index = older ? (this.#index + count - 1) % count : this.#index + 1;
      if (this.#index === count) {
        this.reset();
        return "";
      }
    }
    return this.#sent[this.#index];
  }
}
