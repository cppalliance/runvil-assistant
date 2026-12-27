import { z } from "zod";
import { restoredTurn } from "./turn-recovery";
import type { Command, Event, Hello, Reply } from "./protocol";

declare global {
  interface Window {
    readonly assistantToken?: string;
  }
}

const project = z.object({ id: z.string(), name: z.string() });
const update = z.object({
  id: z.string(), text: z.string(),
  tokens: z.uint32().nullable(), window: z.uint32().positive().nullable(),
});
const reply = update.extend({ partial: z.boolean(), elapsedMs: z.uint32() }) satisfies z.ZodType<Reply>;

const message = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ready"),
    resume: z.object({
      id: z.string(), approval: z.uint32().positive().nullable(), steering: z.string().nullable(), through: z.uint32(),
    }).nullable(),
    restore: restoredTurn.nullable(),
    projects: z.array(project),
    unsaved: z.boolean(),
    providers: z.array(z.string()),
    models: z.record(z.string(), z.string()),
    drafts: z.object({
      appearance: z.object({
        light: z.boolean(), hidePinned: z.boolean(), hideProjects: z.boolean(), pinnedProjects: z.array(z.string()),
      }),
      items: z.array(z.object({
        id: z.uuid(), project: z.string().nullable(), pinned: z.boolean(), text: z.string(),
        model: z.string(), title: z.string().nullable(), effort: z.string().nullable(),
      })),
      selected: z.int().nonnegative().nullable(),
    }).nullable(),
  }),
  z.object({ kind: z.literal("projectPicked"), project: project.nullable(), failed: z.boolean() }),
  z.object({
    kind: z.literal("folder"), id: z.string(), error: z.string().nullable(),
    entries: z.array(z.object({ name: z.string(), directory: z.boolean() })).nullable(),
  }),
  z.object({ kind: z.literal("filePreview"), id: z.string(), text: z.string().nullable(), error: z.string().nullable() }),
  z.object({ kind: z.literal("fileMatches"), id: z.string(), paths: z.array(z.string()).nullable() }),
  z.object({ kind: z.literal("projectRenamed"), project: project.nullable() }),
  z.object({ kind: z.literal("projectRemoved"), id: z.string(), removed: z.boolean() }),
  z.object({ kind: z.literal("storage"), unsaved: z.boolean() }),
  z.object({
    kind: z.literal("mcpServers"), id: z.string(),
    servers: z.array(z.object({ name: z.string(), configurationError: z.boolean() })).nullable(),
  }),
  z.object({
    kind: z.literal("mcp"), id: z.string(), step: z.int().positive(),
    server: z.string(), tool: z.string(), arguments: z.string(),
  }),
  z.object({ kind: z.literal("levels"), model: z.string(), levels: z.array(z.string()) }),
  z.object({
    kind: z.literal("catalog"), id: z.string(),
    models: z.record(z.string(), z.uint32().positive().nullable()).nullable(),
  }),
  z.object({ kind: z.literal("deletion"), thread: z.string(), removed: z.boolean() }),
  z.object({
    kind: z.literal("review"), id: z.string(), step: z.int().positive(),
    automatic: z.boolean(), command: z.string(), directory: z.string(), timeoutMs: z.uint32().positive(),
  }),
  z.object({
    kind: z.literal("passages"), id: z.string(), step: z.int().positive(),
    project: z.string().nullable(), path: z.string(), query: z.string(),
  }),
  z.object({
    kind: z.literal("grep"), id: z.string(), step: z.int().positive(),
    project: z.string().nullable(), path: z.string(), pattern: z.string(), options: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("glob"), id: z.string(), step: z.int().positive(),
    project: z.string(), path: z.string(), pattern: z.string(),
  }),
  z.object({
    kind: z.literal("listDir"), id: z.string(), step: z.int().positive(),
    project: z.string(), path: z.string(), ignore: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("read"), id: z.string(), step: z.int().positive(),
    automatic: z.boolean(), project: z.string().nullable(),
    path: z.string(), offset: z.int32().nullable(), limit: z.uint32().nullable(),
  }),
  z.object({
    kind: z.literal("output"), id: z.string(), step: z.int().positive(),
    durationMs: z.uint32().nullable(),
    outcome: z.enum(["completed", "failed", "declined"]), exit: z.int32().nullable(), text: z.string(),
  }),
  z.object({ kind: z.literal("toolStarted"), id: z.string(), step: z.int().positive() }),
  z.object({ kind: z.literal("blocked"), id: z.string(), step: z.int().positive(), reason: z.string() }),
  z.object({ kind: z.literal("steerRejected"), id: z.string(), request: z.string(), message: z.string() }),
  z.object({ kind: z.literal("steered"), id: z.string(), request: z.string(), text: z.string() }),
  update.extend({ kind: z.literal("update") }),
  z.object({ kind: z.literal("preview"), id: z.string(), text: z.string() }),
  reply.extend({ kind: z.literal("answer") }),
  z.object({ kind: z.literal("failed"), id: z.string(), message: z.string() }),
  z.object({ kind: z.literal("stopped"), id: z.string() }),
]) satisfies z.ZodType<Event>;

type Send = (command: Command) => boolean;
type Recovery = Omit<Hello, "token">;
export type Offline = "waiting" | "connecting" | "disconnected";

// Retry only the local handshake. Never buffer commands for a later socket.
export function connect(
  onEvent: (event: Event) => void,
  onOffline: (state: Offline) => void,
  recover: () => Recovery,
): { transmit: Send; reconnect: () => void } {
  const delays = [600, 1200, 2400];
  let timer: number | undefined;
  // A failed first launch needs an explicit retry. Once the window has
  // authenticated, allow a small number of retries after a socket loss.
  let attempt = delays.length;
  let send: Send | undefined;

  function receive(event: Event) {
    if (event.kind === "ready") attempt = 0;
    onEvent(event);
  }

  function closed() {
    send = undefined;
    const delay = delays[attempt];
    if (delay === undefined) {
      onOffline("disconnected");
      return;
    }
    attempt++;
    timer = window.setTimeout(reconnect, delay * (0.8 + Math.random() * 0.4));
    onOffline("waiting");
  }

  function reconnect() {
    if (send) return;
    clearTimeout(timer);
    onOffline("connecting");
    send = openSocket(receive, closed, recover());
  }

  send = openSocket(receive, closed, recover());
  return { transmit: command => send?.(command) ?? false, reconnect };
}

function openSocket(
  onEvent: (event: Event) => void,
  onDisconnect: () => void,
  recovery: Recovery,
): Send {
  const socket = new WebSocket(new URL("/socket", location.href));
  let ready = false;
  const timeout = window.setTimeout(() => { socket.close(); }, 6000);
  socket.onopen = () => {
    const token = window.assistantToken;
    if (!token) {
      socket.close();
      return;
    }
    socket.send(JSON.stringify({ token, ...recovery } satisfies Hello));
  };
  socket.onmessage = (frame: MessageEvent<unknown>) => {
    let raw: unknown;
    try {
      raw = typeof frame.data === "string" ? JSON.parse(frame.data) : null;
    } catch {
      socket.close();
      return;
    }
    const result = message.safeParse(raw);
    if (!result.success || ready === (result.data.kind === "ready")) {
      socket.close();
      return;
    }
    if (result.data.kind === "ready") {
      const { resume, restore } = result.data;
      const key = recovery.recover;
      if ((resume && (resume.id !== key?.id || resume.through < recovery.seen))
          || (!!restore !== (recovery.restore && !!resume))
          || (restore && (restore.input.id !== key?.id || restore.input.thread !== key.thread))) {
        socket.close();
        return;
      }
    }
    clearTimeout(timeout);
    ready = true;
    onEvent(result.data);
  };
  socket.onclose = () => {
    clearTimeout(timeout);
    onDisconnect();
  };
  return command => {
    if (!ready || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(command));
    return true;
  };
}
