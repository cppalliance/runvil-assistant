// Scope: Native client quit IPC invocation for explicit application exit.
// Excludes: Tray menu lifecycle (runvil-assistant) and keyboard shortcut dispatch (shortcuts.ts).
import { invoke, isTauri } from "@tauri-apps/api/core";

export function canQuitAssistant(): boolean {
  return isTauri();
}

export async function quitAssistant(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await invoke("quit_assistant");
    return true;
  } catch {
    return false;
  }
}
