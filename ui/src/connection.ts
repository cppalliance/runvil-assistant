// The composer remains usable for drafts throughout a connection failure.
export function connect(status: HTMLElement, retry: HTMLButtonElement): void {
  const socket = new WebSocket(new URL("/socket", location.href));
  const timeout = window.setTimeout(() => { socket.close(); }, 5000);
  status.textContent = "Connecting…";
  retry.hidden = true;
  socket.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data !== "ready") {
      socket.close();
      return;
    }
    clearTimeout(timeout);
    status.textContent = "";
  };
  socket.onclose = () => {
    clearTimeout(timeout);
    status.textContent = "Disconnected. Drafts are still here.";
    retry.hidden = false;
  };
  retry.onclick = () => { connect(status, retry); };
}
