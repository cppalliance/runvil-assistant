import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { startupSurface } = await loadSource("shell/startup.ts");

test("startup isolates controls, preserves existing inert state, and reveals only once", t => {
  class Element {
    inert = false;
    hidden = false;
    focus() { this.focused = true; }
  }
  const listeners = new Map();
  const previous = { document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  globalThis.HTMLElement = Element;
  globalThis.document = {
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: type => listeners.delete(type),
  };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  const surface = new Element(), workspace = new Element(), disabled = new Element(), prompt = new Element();
  const chrome = new Element(), menu = new Element();
  chrome.id = "window-controls";
  disabled.inert = true;
  const body = { children: [surface, workspace, disabled, { tagName: "HEADER", children: [menu, chrome] }], dataset: { starting: "" } };
  const startup = startupSurface(body, surface);
  assert.equal(workspace.inert, true);
  assert.equal(surface.inert, false);
  assert.equal(chrome.inert, false, "native caption controls remain usable during connection wait");
  assert.equal(menu.inert, true);
  let stopped = false;
  listeners.get("keydown")({ stopImmediatePropagation() { stopped = true; } });
  assert.equal(stopped, true, "app shortcuts cannot open a dialog behind the loading surface");
  stopped = false;
  listeners.get("keydown")({ key: "F4", altKey: true, stopImmediatePropagation() { stopped = true; } });
  assert.equal(stopped, false, "the OS close shortcut remains available");
  startup.reveal(prompt);
  assert.equal(workspace.inert, false);
  assert.equal(disabled.inert, true);
  assert.equal(surface.hidden, true);
  assert.equal(body.dataset.starting, undefined);
  assert.equal(prompt.focused, true);
  assert.equal(listeners.size, 0);
  const reconnect = new Element();
  startup.reveal(reconnect);
  assert.equal(reconnect.focused, undefined, "later connection transitions cannot steal focus");
});
