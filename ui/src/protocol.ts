// Generated from assistant-server/src/protocol.rs.
export type Attachment = { name: string, text: string, };
export type Command = { "kind": "ask", thread: string, id: string, model: string, prompt: string, file: Attachment | null, } | { "kind": "stop", id: string, };
export type Event = { "kind": "ready", models: { [key in string]?: string }, } | { "kind": "preview", id: string, text: string, } | { "kind": "answer", id: string, text: string, partial: boolean, } | { "kind": "failed", id: string, message: string, } | { "kind": "stopped", id: string, };
