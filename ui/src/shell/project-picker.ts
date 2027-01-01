// Scope: Native client folder-picker IPC invocation and browser availability boundary.
// Excludes: Project registration commands, sidebar UI, and workspace reconciliation (files/project-controls.ts).
import { invoke, isTauri } from "@tauri-apps/api/core";
import { z } from "zod";

const pickedPath = z.string().min(1).nullable();

export type PickProjectResult =
  | { kind: "picked"; path: string }
  | { kind: "canceled" }
  | { kind: "unavailable" }
  | { kind: "busy" };

let picking = false;

// Opens the folder picker on the client device. The host receives only the
// chosen path string over the protocol and never shows a host-side dialog.
export async function pickProjectFolder(): Promise<PickProjectResult> {
  if (picking) return { kind: "busy" };
  if (!isTauri()) return { kind: "unavailable" };
  picking = true;
  try {
    const parsed = pickedPath.safeParse(await invoke<unknown>("pick_project_folder"));
    if (!parsed.success) return { kind: "unavailable" };
    return parsed.data === null ? { kind: "canceled" } : { kind: "picked", path: parsed.data };
  } catch {
    return { kind: "unavailable" };
  } finally {
    picking = false;
  }
}
