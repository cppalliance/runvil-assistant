import { message } from "./socket-events";
import type { Command, Event, Hello } from "./protocol";

declare global {
  interface Window {
    readonly assistantToken?: string;
  }
}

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
  let send: Send | undefined;
  let remaining: readonly number[] | undefined;
  let readySince: number | undefined;
  let previewLength = 0;
  let longestPreview = 0;

  function receive(event: Event) {
    if (event.kind === "ready") {
      // Authenticate once before retrying. Repeated handshakes and settings
      // refreshes must not refill the budget on a flapping connection.
      remaining ??= delays;
      readySince = window.performance.now();
      previewLength = 0;
      if (!event.resume) longestPreview = 0;
    } else if (event.kind === "preview") {
      // Resume replays the current preview from its beginning.
      previewLength += event.text.length;
      if (previewLength > longestPreview) {
        longestPreview = previewLength;
        remaining = delays;
      }
    } else if (event.kind === "update" || event.kind === "answer"
        || event.kind === "failed" || event.kind === "stopped") {
      previewLength = 0;
      longestPreview = 0;
      remaining = delays;
    } else if ("step" in event || event.kind === "steered") {
      remaining = delays;
    }
    onEvent(event);
  }

  function closed() {
    send = undefined;
    // An idle window can stay healthy without receiving a turn event.
    if (readySince !== undefined && window.performance.now() - readySince >= 30_000) remaining = delays;
    readySince = undefined;
    const [delay, ...later] = remaining ?? [];
    if (delay === undefined) {
      onOffline("disconnected");
      return;
    }
    remaining = later;
    timer = window.setTimeout(reconnect, delay * (0.8 + Math.random() * 0.4));
    onOffline("waiting");
  }

  function reconnect() {
    if (send) return;
    window.clearTimeout(timer);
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
  const socket = new window.WebSocket(new URL("/socket", window.location.href));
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
    window.clearTimeout(timeout);
    ready = true;
    onEvent(result.data);
  };
  socket.onclose = () => {
    window.clearTimeout(timeout);
    onDisconnect();
  };
  return command => {
    if (!ready || socket.readyState !== window.WebSocket.OPEN) return false;
    socket.send(JSON.stringify(command));
    return true;
  };
}
