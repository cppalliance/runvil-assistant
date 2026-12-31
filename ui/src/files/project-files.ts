// Scope: Bounded listFolder, previewFile, and cancelFiles socket request/response queue for the Files panel.
// Excludes: Filename search transport (file-search.ts) and Files panel preview/tree DOM (project-browser.ts, project-tree.ts).
import type { Command, PreviewContent, ProjectEntry, ServerEvent } from "../protocol";

type Response = Extract<ServerEvent, { kind: "folder" | "filePreview" }>;
type Request = Extract<Command, { kind: "listFolder" | "previewFile" }>;

// The Files panel owns these requests. They never enter a chat's timeline
// or resend queue, even if a socket disconnects during a read.
export function projectFiles(send: (command: Command) => boolean): {
  list: (project: string, path: string) => Promise<ProjectEntry[]>;
  preview: (project: string, path: string) => Promise<PreviewContent>;
  receive: (event: Response) => void;
  cancel: () => void;
} {
  const pending = new Map<string, (event?: Response) => void>();

  function request(kind: Request["kind"], project: string, path: string): Promise<Response> {
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      if (pending.size >= 8) {
        reject(new Error("Too many requests. Try again."));
        return;
      }
      if (!send({ kind, project, path, id })) {
        reject(new Error("Reconnect and try again."));
        return;
      }
      pending.set(id, event => {
        pending.delete(id);
        if (event) resolve(event);
        else reject(new Error("Request canceled."));
      });
    });
  }

  return {
    async list(project, path) {
      const event = await request("listFolder", project, path);
      if (event.kind !== "folder" || !event.entries) {
        throw new Error(event.error ?? "Load failed");
      }
      return event.entries;
    },
    async preview(project, path) {
      const event = await request("previewFile", project, path);
      if (event.kind !== "filePreview" || event.content === null) {
        throw new Error(event.error ?? "Unable to preview this file.");
      }
      return event.content;
    },
    receive(event) {
      pending.get(event.id)?.(event);
    },
    cancel() {
      if (!pending.size) return;
      send({ kind: "cancelFiles" });
      for (const finish of pending.values()) {
        finish();
      }
    },
  };
}
