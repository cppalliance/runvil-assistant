import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";

const { windowAppearance } = await loadSource("appearance.ts");
const { submitKey } = await loadSource("composer-actions.ts");

test("send preference respects modifiers and composition for every Enter gesture", () => {
  const enter = { key: "Enter", isComposing: false, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false };
  assert.equal(submitKey(enter, "enter"), true);
  assert.equal(submitKey(enter, "ctrlEnter"), false);
  for (const preference of ["enter", "ctrlEnter"]) {
    assert.equal(submitKey({ ...enter, ctrlKey: true }, preference), true);
    for (const modifier of ["shiftKey", "altKey", "metaKey", "isComposing"]) {
      assert.equal(submitKey({ ...enter, ctrlKey: true, [modifier]: true }, preference), false, modifier);
    }
    assert.equal(submitKey({ ...enter, key: "a" }, preference), false);
  }
});

test("explicit themes restore, System follows changes, and local edits survive a late restore", t => {
  const root = { dataset: {} };
  let onChange;
  const system = { matches: true, addEventListener: (_, listener) => { onChange = listener; } };
  globalThis.document = { documentElement: root };
  globalThis.matchMedia = () => system;
  t.after(() => { delete globalThis.document; delete globalThis.matchMedia; });
  let saves = 0;
  const pinned = { hidden: false }, projects = { hidden: false };
  const preferences = windowAppearance(pinned, projects, () => { saves++; });
  const saved = { theme: "light", sendKey: "enter", hidePinned: true, hideProjects: false, pinnedProjects: [] };
  assert.equal(preferences.theme(), "dark");
  preferences.restore(saved);
  assert.equal(preferences.theme(), "light");
  assert.equal(root.dataset.theme, "light");
  assert.equal(pinned.hidden, true);
  preferences.setTheme("system");
  preferences.setSendKey("ctrlEnter");
  system.matches = false;
  onChange();
  assert.equal(root.dataset.theme, "dark");
  assert.equal(preferences.theme(), "system");
  assert.equal(saves, 2, "OS theme changes do not persist a new explicit choice");
  preferences.restore(saved);
  assert.equal(preferences.theme(), "system");
  assert.equal(preferences.sendKey(), "ctrlEnter");
  assert.deepEqual(preferences.read(["project"]), {
    ...saved, theme: "system", sendKey: "ctrlEnter", pinnedProjects: ["project"],
  });
  preferences.toggleTheme();
  system.matches = false;
  onChange();
  assert.equal(root.dataset.theme, "light", "manual theme ignores future system changes");
});
