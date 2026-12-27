// Generated from assistant-server/src/protocol.rs.
export type Draft = { text: string, model: string, title: string | null, };
export type Drafts = { items: Array<Draft>, selected: number | null, };
export type Attachment = { name: string, text: string, };
export type Command = { "kind": "remember", drafts: Drafts, } | { "kind": "ask", thread: string, id: string, model: string, prompt: string, file: Attachment | null, } | { "kind": "decide", id: string, step: number, allow: boolean, } | { "kind": "stop", id: string, };
export type Event = { "kind": "ready", drafts: Drafts | null, unsaved: boolean, models: { [key in string]?: string }, } | { "kind": "storage", unsaved: boolean, } | { "kind": "review", id: string, step: number, command: string, directory: string, } | { "kind": "output", id: string, step: number, approved: boolean, exit: number | null, text: string, } | { "kind": "preview", id: string, text: string, } | { "kind": "answer", id: string, text: string, partial: boolean, tokens: number | null, window: number | null, } | { "kind": "failed", id: string, message: string, } | { "kind": "stopped", id: string, };
