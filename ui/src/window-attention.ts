import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import type { Pending } from "./pending-turn";

type Live = Pick<Pending, "key" | "chat" | "review" | "stopping">;

// Attention only signals that work needs a look. Returning to the window never
// selects a chat or answers a review; Activity owns that explicit navigation.
export function windowAttention(): { sync: (live: readonly Live[], online: boolean) => void } {
  const native = isTauri();
  let previous = new Map<string, { chat: Live["chat"]; review: string | undefined }>();
  let desired: UserAttentionType | null | undefined;
  let running = false;
  let requested = false;

  async function flush() {
    running = true;
    while (desired !== undefined) {
      const value = desired;
      desired = undefined;
      try { await getCurrentWindow().requestUserAttention(value); }
      catch { /* Activity remains available when the native signal is unavailable. */ }
    }
    running = false;
  }

  function request(value: UserAttentionType | null) {
    requested = value !== null;
    if (value === null || desired !== UserAttentionType.Critical) desired = value;
    if (!running) void flush();
  }

  if (native) window.addEventListener("focus", () => {
    // Serialize this clear after an outstanding request, so returning cannot
    // leave a late taskbar signal behind. This never moves keyboard focus.
    if (requested) request(null);
  });

  return { sync(live, online) {
    if (!native || !online) return;
    const current = new Map<string, { chat: Live["chat"]; review: string | undefined }>();
    let attention: UserAttentionType | undefined;
    for (const turn of live) {
      const key = JSON.stringify([turn.key.thread, turn.key.id]);
      const review = !turn.stopping && turn.review ? JSON.stringify([turn.review.step, turn.review.request]) : undefined;
      current.set(key, { chat: turn.chat, review });
      if (review && previous.get(key)?.review !== review) attention = UserAttentionType.Critical;
    }
    for (const [key, { chat }] of previous) {
      if (!current.has(key) && (chat.lastOutcome === "Completed" || chat.lastOutcome === "Incomplete" || chat.lastOutcome === "Failed")) {
        attention ??= UserAttentionType.Informational;
      }
    }
    previous = current;
    // The native window API suppresses attention while the window is focused.
    if (attention !== undefined) request(attention);
  } };
}
