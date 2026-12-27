// Only fixed labels belong in progress reports. A long model response
// can have no public previews, including while the model is reasoning.
function phase(event, decided) {
  switch (event?.kind) {
    case "review": case "read": case "grep": case "glob": case "listDir": case "passages": case "mcp":
      return event.step > decided ? "Waiting for the approval card" : "Waiting for the decision to take effect";
    case "toolStarted": return "Waiting for the tool result";
    case "output": return "Tool result received, waiting for the model";
    case "blocked": return "Tool request blocked, waiting for the model";
    case "answer": case "failed": case "stopped": return "Waiting for the desktop to finish";
    default: return "Waiting for the model";
  }
}

export async function waitForTurn(page, events, decided) {
  // A decision can start a 30 s tool call before the 300 s model request.
  const timeout = decided ? 340_000 : 310_000;
  const start = performance.now();
  const timer = setInterval(() => {
    const seconds = Math.floor((performance.now() - start) / 1000);
    process.stderr.write(`[live] ${phase(events.at(-1), decided)} · ${seconds}s elapsed · ${timeout / 1000}s limit\n`);
  }, 20_000);
  timer.unref();
  try {
    await page.waitForFunction(() => document.querySelector(".approval .allow:enabled")
      || !document.querySelector("#send.stop"), undefined, { timeout, polling: 100 });
  } finally {
    clearInterval(timer);
  }
}
