import type { Attachment } from "./protocol";

export type Selection =
  | { kind: "reading"; name: string }
  | { kind: "ready"; file: Attachment }
  | { kind: "failed"; message: string };

const maxBytes = 64 * 1024;

export async function read(file: File): Promise<Selection> {
  if (file.size > maxBytes) {
    return { kind: "failed", message: "Choose a file of 64 KB or less." };
  }
  try {
    const bytes = await file.arrayBuffer();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return { kind: "ready", file: { name: file.name, text } };
  } catch {
    // A stale file handle and undecodable text have the same recovery.
  }
  return { kind: "failed", message: "Choose a readable UTF-8 text file." };
}

export function describe(selection: Selection): string {
  switch (selection.kind) {
    case "ready": return selection.file.name;
    case "reading": return "Reading " + selection.name + "…";
    case "failed": return selection.message;
  }
}
