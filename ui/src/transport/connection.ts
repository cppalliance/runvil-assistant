// Scope: Authenticated WebSocket lifecycle, handshake catch-up validation, and bounded reconnect backoff.
// Excludes: Wire-frame Zod schemas (socket-events.ts), status banner DOM rendering (connection-status.ts), and caller turn or draft state (app.ts, turns/, chats/).

import { message } from "./socket-events";
import type { Command, Event, Hello } from "../protocol";

declare global {
  interface Window {
    readonly assistantToken?: string;
  }
}

type Send = (command: Command) => boolean;
type Socket = {
  transmit: Send;
  retire: () => void;
  readonly caughtUp: boolean;
};
type Recovery = Omit<Hello, "token">;
export type Offline = "waiting" | "connecting" | "disconnected";

// Retry only the local handshake. Never buffer commands for a later socket.
// Explicit reconnect also retires an online socket; drafts and recovery cursors
// stay with the caller. Repeated clicks during a handshake do nothing.
export function connect(
  onEvent: (event: Event) => void,
  onOffline: (state: Offline) => void,
  recover: () => Recovery,
): { transmit: Send; reconnect: () => void } {
  const delays = [600, 1200, 2400];
  let timer: number | undefined;
  let current: Socket | undefined;
  let retryGeneration = 0;
  let remaining: readonly number[] | undefined;
  let readySince: number | undefined;
  const previews = new Map<string, { length: number; longest: number }>();

  function receive(event: Event) {
    if (event.kind === "ready") {
      // Authenticate once before retrying. Repeated handshakes and settings
      // refreshes must not refill the budget on a flapping connection.
      remaining ??= delays;
      readySince = window.performance.now();
      for (const preview of previews.values()) {
        preview.length = 0;
      }
    } else if (event.kind === "resumed" && !event.resume) {
      previews.delete(JSON.stringify([event.key.thread, event.key.id]));
    } else if (event.kind === "turn") {
      const key = JSON.stringify([event.key.thread, event.key.id]);
      const item = event.event;
      if (item.kind === "preview") {
        const preview = previews.get(key) ?? { length: 0, longest: 0 };
        preview.length += item.text.length;
        if (preview.length > preview.longest) {
          preview.longest = preview.length;
          remaining = delays;
        }
        previews.set(key, preview);
      } else if (
        item.kind === "update"
        || item.kind === "answer"
        || item.kind === "failed"
        || item.kind === "stopped"
      ) {
        previews.delete(key);
        remaining = delays;
      } else {
        remaining = delays;
      }
    }
    onEvent(event);
  }

  function closed() {
    current = undefined;
    // An idle window can stay healthy without receiving a turn event.
    if (readySince !== undefined && window.performance.now() - readySince >= 30_000) {
      remaining = delays;
    }
    readySince = undefined;
    const [delay, ...later] = remaining ?? [];
    if (delay === undefined) {
      onOffline("disconnected");
      return;
    }
    remaining = later;
    const generation = ++retryGeneration;
    timer = window.setTimeout(() => {
      if (generation === retryGeneration) start();
    }, delay * (0.8 + Math.random() * 0.4));
    onOffline("waiting");
  }

  function start() {
    if (current) return;
    retryGeneration++;
    window.clearTimeout(timer);
    onOffline("connecting");
    current = openSocket(receive, closed, recover());
  }

  function reconnect() {
    if (current && !current.caughtUp) return;
    current?.retire();
    current = undefined;
    readySince = undefined;
    start();
  }

  current = openSocket(receive, closed, recover());
  return { transmit: command => current?.transmit(command) ?? false, reconnect };
}

function openSocket(
  onEvent: (event: Event) => void,
  onDisconnect: () => void,
  recovery: Recovery,
): Socket {
  const socket = new window.WebSocket(new URL("/socket", window.location.href));
  let ready = false;
  let retired = false;
  let history = recovery.history;
  const historyTurns = new Set<string>();
  const recovering = new Map(
    recovery.recover.map(item => [JSON.stringify([item.key.thread, item.key.id]), item]),
  );
  const timedOut = () => {
    if (!retired) socket.close();
  };
  let timeout = window.setTimeout(timedOut, 6000);
  socket.onopen = () => {
    if (retired) return;
    const token = window.assistantToken;
    if (!token) {
      socket.close();
      return;
    }
    socket.send(JSON.stringify({ token, ...recovery } satisfies Hello));
  };
  socket.onmessage = (frame: MessageEvent<unknown>) => {
    if (retired) return;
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
      for (const key of result.data.active) {
        if (!history) {
          socket.close();
          return;
        }
        const identity = JSON.stringify([key.thread, key.id]);
        if (!recovering.has(identity)) {
          recovering.set(identity, { key, seen: 0, restore: true });
        }
      }
    } else if (result.data.kind === "history") {
      if (!history) {
        socket.close();
        return;
      }
      const { thread, id } = result.data.turn.input;
      const identity = JSON.stringify([thread, id]);
      if (!historyTurns.has(identity)) {
        historyTurns.add(identity);
        window.clearTimeout(timeout);
        timeout = window.setTimeout(timedOut, 6000);
      }
    } else if (result.data.kind === "historyComplete") {
      if (!history) {
        socket.close();
        return;
      }
      history = false;
    } else if (result.data.kind === "historyError" && !history) {
      socket.close();
      return;
    } else if (result.data.kind === "resumed") {
      const { key, resume, restore } = result.data;
      const identity = JSON.stringify([key.thread, key.id]);
      const requested = recovering.get(identity);
      if (
        !requested
        || (resume && (resume.id !== key.id || resume.through < requested.seen))
        || (!!restore !== (requested.restore && !!resume))
        || (restore && (restore.input.id !== key.id || restore.input.thread !== key.thread))
      ) {
        socket.close();
        return;
      }
      recovering.delete(identity);
    } else if (result.data.kind === "turn" && result.data.event.id !== result.data.key.id) {
      socket.close();
      return;
    }
    if (!recovering.size && !history) window.clearTimeout(timeout);
    ready = true;
    onEvent(result.data);
  };
  socket.onclose = () => {
    if (retired) return;
    retired = true;
    window.clearTimeout(timeout);
    onDisconnect();
  };
  return {
    get caughtUp() {
      return ready && !history && !recovering.size;
    },
    retire() {
      retired = true;
      window.clearTimeout(timeout);
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    },
    transmit(command) {
      if (retired || !ready || socket.readyState !== window.WebSocket.OPEN) return false;
      socket.send(JSON.stringify(command));
      return true;
    },
  };
}
