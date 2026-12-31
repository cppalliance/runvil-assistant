// Scope: Per-turn bulk Show/Collapse activity button and explicit gesture handoff releasing temporary Find disclosures.
// Excludes: Individual tool-output DOM construction (activity-history.ts) and transcript Find matching (transcript/find.ts).

const gesture = "activity-disclosure";
const claims = new WeakMap<Event, HTMLElement>();
const bulk = new WeakSet<HTMLDetailsElement>();

// Individual disclosures keep their existing scrolling. A bulk gesture owns
// its button anchor instead, until each coalesced native toggle is delivered.
export function isActivityBulkToggle(group: HTMLDetailsElement): boolean {
  return bulk.has(group);
}

// Find owns temporary expansion until an explicit activity gesture claims it.
// Neither synthetic lookalike events nor another root can claim those groups.
export function observeActivityDisclosure(
  transcript: HTMLElement,
  release: (root: HTMLElement) => void,
): void {
  transcript.addEventListener(gesture, event => {
    const root = claims.get(event);
    if (root && event.target === root && root.isConnected && transcript.contains(root)) {
      release(root);
    }
  });
}

// Complete adds one action for this finished turn's existing disclosures,
// preserving their current state. Calling it again keeps a single control.
export function activityDisclosure(root: HTMLElement): { complete: () => void } {
  let complete = false;
  return {
    complete() {
      if (complete) return;
      complete = true;
      const groups = Array.from(root.querySelectorAll<HTMLDetailsElement>("details"));
      if (!groups.length) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "activity";
      const current = () => groups.filter(group => root.contains(group));

      function sync() {
        const remaining = current();
        button.hidden = !remaining.length;
        const allOpen = remaining.every(group => group.open);
        button.textContent = allOpen ? "Collapse activity" : "Show all activity";
        button.setAttribute("aria-expanded", String(allOpen));
      }

      for (const group of groups) group.addEventListener("toggle", sync);
      button.onkeydown = event => {
        if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing)) {
          event.preventDefault();
        }
      };
      button.onclick = () => {
        if (!root.isConnected || !button.isConnected || button.parentElement !== root || !button.checkVisibility()) {
          return;
        }
        const remaining = current();
        if (!remaining.length) {
          sync();
          return;
        }
        const open = !remaining.every(group => group.open);
        const event = new Event(gesture, { bubbles: true });
        claims.set(event, root);
        root.dispatchEvent(event);
        claims.delete(event);
        for (const group of remaining) {
          if (group.open === open) continue;
          bulk.add(group);
          group.addEventListener(
            "toggle",
            () => {
              bulk.delete(group);
            },
            { once: true },
          );
          group.open = open;
        }
        sync();
      };
      root.prepend(button);
      sync();
    },
  };
}
