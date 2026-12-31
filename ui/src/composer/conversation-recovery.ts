// Scope: Coordinator ordering idleDrafts and queuedDrafts across Ready hydration, turn admission receipts, sync, and chat deletion.
// Excludes: Per-chat idle draft state (idle-drafts.ts), durable queued-row state (queued-drafts.ts), and Remember storage transport (chats/draft-storage.ts).
import type { Chat, Workspace } from "../chats/chat";
import { idleDrafts } from "./idle-drafts";
import type { Drafts, ServerEvent, TurnKey } from "../protocol";
import { queuedDrafts } from "./queued-drafts";

type Ready = Extract<ServerEvent, { kind: "ready" }>;
type RecoveryReady = Pick<Ready, "drafts" | "unsaved" | "idleDraftRecovery" | "queuedDraftRecovery">;

export function conversationRecovery(
  workspace: Workspace,
  host: {
    pending: (thread: string) => boolean;
    settled: (thread: string) => boolean;
    writable: (chat: Chat) => boolean;
    restoreText: (chat: Chat, text: string, focus?: boolean) => boolean;
    restoreDrafts: (drafts: Drafts | null, unsaved: boolean) => void;
    changed: () => void;
  },
): {
  idle: ReturnType<typeof idleDrafts>;
  queued: ReturnType<typeof queuedDrafts>;
  ready: (event: RecoveryReady) => void;
  observed: (key: TurnKey) => void;
  sync: () => void;
  forget: (thread: string) => void;
} {
  const idle = idleDrafts(workspace, { ...host, restore: host.restoreText });
  const queued = queuedDrafts(workspace, {
    ...host,
    writable(thread) {
      const chat = workspace.chats.find(item => item.id === thread);
      return !!chat && host.writable(chat);
    },
  });
  return {
    idle,
    queued,
    // Both owners must retain unseen saved records before restoreDrafts can
    // publish its first Remember. Reconnect updates receipts, never reimports.
    ready(event: RecoveryReady) {
      idle.ready(event.drafts, event.idleDraftRecovery);
      queued.ready(event.drafts?.queuedDrafts ?? [], event.queuedDraftRecovery);
      host.restoreDrafts(event.drafts, event.unsaved);
    },
    observed(key: TurnKey) {
      idle.observed(key);
      queued.observedInput(key);
    },
    sync() {
      queued.sync();
      idle.sync();
    },
    forget(thread: string) {
      queued.forget(thread);
      idle.forget(thread);
    },
  };
}
