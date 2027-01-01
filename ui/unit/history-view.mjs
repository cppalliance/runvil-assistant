// Record renderer calls while exercising the real cold-history adapter.
export function displayTurn(chat, message, input) {
  chat.model = input.model;
  chat.hasTurns = true;
  const row = {};
  chat.body ??= { lastElementChild: null };
  chat.body.lastElementChild = row;
  const calls = [];
  chat.rendered.push({ message, input, calls });
  const activity = Object.fromEntries(["toolStarted", "permissionResolved", "approvalsForTurn", "toolProgress", "started",
    "output", "blocked", "update", "end", "permission"].map(name => [name, (...args) => calls.push([name, ...args])]));
  return { chat, view: { row, activity, answer: { replaceChildren() {} },
    finish: text => calls.push(["finish", text]), steer: text => calls.push(["steer", text]) } };
}
export function showReply(pending, event, active) {
  pending.chat.lastOutcome = event.partial ? "Incomplete" : "Completed";
  pending.chat.rendered.at(-1).calls.push(["answer", event.text, active === pending.chat]);
}
export function restoredFile(value) { return { payload: value }; }
