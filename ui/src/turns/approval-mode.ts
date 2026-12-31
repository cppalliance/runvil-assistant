// Scope: Server-owned approval-disabled warning banner and single-flight re-enable request state.
// Excludes: Per-request tool approval cards and turn-scoped approval banners (activity.ts) and decision dispatch guards (turn-controller.ts).

import type { Command, ServerEvent } from "../protocol";

type ModeEvent = Extract<ServerEvent, { kind: "approvalMode" | "enableApprovalsResult" }>;
type ApprovalMode = {
  ready: (disabled: boolean) => void;
  receive: (event: ModeEvent) => void;
  disconnected: () => void;
  sync: () => void;
};

// Mode belongs to the server. A lost reply is reconciled by Ready, never replayed.
export function approvalMode(
  banner: HTMLElement,
  host: {
    online: () => boolean;
    running: () => boolean;
    transmit: (command: Command) => boolean;
  },
): ApprovalMode {
  const label = document.createElement("span");
  label.textContent = "Approvals disabled";
  const enable = document.createElement("button");
  enable.type = "button";
  const reason = document.createElement("span");
  reason.id = "approval-mode-reason";
  enable.setAttribute("aria-describedby", reason.id);
  banner.replaceChildren(label, " ", enable, " ", reason);
  let disabled = false;
  let pending = false;
  let error = "";

  function blocker() {
    if (!host.online()) return "Reconnect before enabling approvals.";
    if (host.running()) return "Finish or stop all running chats before enabling approvals.";
    return "";
  }

  function sync() {
    banner.hidden = !disabled;
    enable.textContent = pending ? "Enabling approvals…" : "Enable approvals";
    enable.disabled = !disabled || pending || !!blocker();
    reason.textContent = error || (pending ? "" : blocker());
  }

  enable.onclick = () => {
    if (!disabled || pending || blocker()) return;
    pending = true;
    error = "";
    sync();
    if (!host.transmit({ kind: "enableApprovals" })) {
      pending = false;
      error = "Reconnect before enabling approvals.";
      sync();
    }
  };

  sync();
  return {
    sync,
    ready(value) {
      disabled = value;
      pending = false;
      error = "";
      sync();
    },
    receive(event) {
      if (event.kind === "approvalMode") {
        disabled = event.disabled;
        error = "";
        if (!disabled) pending = false;
      } else if (event.error !== null) {
        // Confirmation never overrides a newer mode, and an obsolete rejection
        // cannot revive a warning after another window enabled review.
        if (pending && disabled) error = event.error;
        pending = false;
      }
      sync();
    },
    disconnected() {
      error = pending ? "Reconnect to confirm approval mode." : "";
      pending = false;
      sync();
    },
  };
}
