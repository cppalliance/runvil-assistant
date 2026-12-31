// The controller tests exercise replay and recovery without rendering a transcript.
const noop = () => {};
export function restoredFile() { throw new Error("Unexpected attachment"); }
export const duration = String;
export function turn() {
  return {
    answer: { append: noop, replaceChildren: noop },
    activity: { toolStarted: noop, toolProgress: noop, permissionResolved: noop, started: noop, output: noop,
      permission(event, decide) { this.question = { event, decide }; },
      approvalsForTurn(event, live) { this.scope = { event, live }; },
      resume(scope, live) { this.resumed = { scope, live }; },
      blocked: noop, end: noop, stop: noop, suspend: noop },
    finish: noop,
  };
}
