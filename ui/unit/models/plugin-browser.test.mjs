import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { pluginBrowser } = await loadSource("models/plugin-browser.ts");
const { message } = await loadSource("transport/socket-events.ts");

const installed = [{ name: "alpha", version: "1.2" }, { name: "beta", version: "2.0" }];
function fixture(t, initial = null) {
  class Node {
    children = []; attrs = new Map(); tag = "div"; value = ""; hidden = false;
    isConnected = true; visible = true; disabled = false; text = "";
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
    setAttribute(name, value) { this.attrs.set(name, value); }
    focus() { document.activeElement = this; }
    checkVisibility() { return this.visible; }
    closest() { return this.disabled ? this : null; }
    querySelectorAll(tag) { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]); }
    querySelector(tag) { return this.querySelectorAll(tag)[0] ?? null; }
  }
  class Button extends Node { tag = "button"; }
  class Input extends Node { tag = "input"; checked = false; }
  class Dialog extends Node {
    open = false;
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const elements = new Map();
  for (const id of ["browse-plugins", "plugin-browser-all", "plugin-browser-none", "plugin-browser-retry", "close-plugin-browser"]) {
    elements.set(id, new Button());
  }
  const dialog = new Dialog(), checkbox = new Input();
  elements.set("plugin-browser", dialog); elements.set("plugin-browser-enabled", checkbox);
  for (const id of ["installed-plugin-list", "plugin-browser-empty", "plugin-details", "plugin-detail-name", "plugin-detail-version",
    "plugin-browser-selection", "plugin-browser-status", "plugin-detail-packs"]) elements.set(id, new Node());
  const opener = elements.get("browse-plugins");
  globalThis.HTMLElement = Node; globalThis.HTMLButtonElement = Button;
  globalThis.HTMLInputElement = Input; globalThis.HTMLDialogElement = Dialog;
  globalThis.document = {
    activeElement: opener, getElementById: id => elements.get(id),
    querySelector: () => dialog.open ? dialog : null,
    createElement(tag) { const node = tag === "button" ? new Button() : new Node(); node.tag = tag; return node; },
  };
  t.after(() => { for (const key of ["HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLDialogElement", "document"]) delete globalThis[key]; });
  const sent = [], choices = [], state = { selected: initial, online: true, writable: true, transmit: true };
  const browser = pluginBrowser(value => {
    choices.push(value); state.selected = value; sync();
  }, command => { sent.push(command); return state.transmit; });
  function sync() { browser.sync(state.selected, state.online, state.writable); }
  browser.configure(installed); sync();
  const node = id => elements.get(id);
  return { browser, sent, choices, state, sync, node, dialog, checkbox, opener,
    open() { opener.focus(); opener.onclick(); },
    inspect(name = "alpha") { node("installed-plugin-list").querySelectorAll("button").find(button => button.value === name).onclick(); return sent.at(-1); },
    change(checked) { checkbox.checked = checked; checkbox.onchange(); },
    receive(request, result) { browser.receive({ kind: "pluginDetails", id: request.id, name: request.name, result }); },
    ready(request, packs = []) { this.receive(request, { kind: "ready", plugin: { name: request.name, version: "1.2", packs } }); },
  };
}

test("opening and inspecting installed metadata never chooses plugins or creates a draft", t => {
  const f = fixture(t);
  f.open(); assert.equal(f.dialog.open, true); assert.deepEqual(f.sent, []); assert.deepEqual(f.choices, []);
  assert.equal(f.node("plugin-details").hidden, true);
  const request = f.inspect();
  assert.match(request.id, /^[0-9a-f-]{36}$/); assert.equal(request.kind, "inspectPlugin");
  assert.equal(f.node("plugin-browser-status").textContent, "Loading plugin details…");
  assert.equal(f.checkbox.checked, true); assert.equal(f.checkbox.disabled, false);
  f.ready(request, [{ name: "alpha::read", description: "<b>literal pack</b>", tools: [
    { name: "read", title: "Read text", description: "<script>literal tool</script>" },
    { name: "plain", title: null, description: "Plain description" },
  ] }]);
  assert.equal(f.node("plugin-browser-status").textContent, "");
  assert.match(f.node("plugin-detail-packs").textContent, /alpha::read<b>literal pack<\/b>Read textread<script>literal tool<\/script>plainPlain description/);
  assert.equal(f.node("plugin-detail-packs").querySelectorAll("script").length, 0);
  assert.deepEqual(f.choices, []);
  f.node("close-plugin-browser").onclick();
  assert.equal(document.activeElement, f.opener);
  f.open(); assert.equal(f.node("plugin-details").hidden, true); assert.equal(f.sent.length, 1);
});

test("immediate choices preserve unknown names and remain independent of details", t => {
  const f = fixture(t, ["missing", "alpha"]);
  f.open(); const request = f.inspect();
  f.change(false); assert.deepEqual(f.state.selected, ["missing"]);
  f.change(true); assert.deepEqual(f.state.selected, ["missing", "alpha"]);
  f.receive(request, { kind: "failed", error: "unavailable" });
  f.node("plugin-browser-none").onclick(); assert.deepEqual(f.state.selected, []);
  f.node("plugin-browser-all").onclick(); assert.equal(f.state.selected, null);
  f.change(false); assert.deepEqual(f.state.selected, ["beta"]);
  assert.equal(f.sent.length, 1);
  f.state.writable = false; f.sync();
  assert.equal(f.dialog.open, true); assert.equal(f.checkbox.disabled, true);
  const count = f.choices.length;
  f.change(true); f.node("plugin-browser-all").onclick(); f.node("plugin-browser-none").onclick();
  assert.equal(f.choices.length, count);
  assert.equal(f.inspect("beta").kind, "inspectPlugin");
});

test("retry uses a fresh ID and only unavailable offers Retry", t => {
  const f = fixture(t); f.open();
  const first = f.inspect(); f.receive(first, { kind: "failed", error: "unavailable" });
  assert.equal(f.node("plugin-browser-retry").hidden, false);
  f.node("plugin-browser-retry").onclick(); const retry = f.sent.at(-1);
  assert.notEqual(retry.id, first.id); assert.equal(retry.name, first.name);
  assert.equal(f.node("plugin-browser-retry").hidden, true);
  f.ready(retry); assert.equal(f.node("plugin-browser-status").textContent, "No packs listed in installed catalog.");
  for (const [error, text] of [["notFound", "This plugin is no longer installed."], ["tooLarge", "This plugin’s installed catalog is too large to display."]]) {
    const request = f.inspect(); f.receive(request, { kind: "failed", error });
    assert.equal(f.node("plugin-browser-status").textContent, text);
    assert.equal(f.node("plugin-browser-retry").hidden, true);
  }
  f.state.transmit = false; f.inspect();
  assert.equal(f.node("plugin-browser-status").textContent, "Couldn’t load plugin details. Try again.");
  assert.equal(f.node("plugin-browser-retry").hidden, false);
});

test("superseded and mismatched replies cannot overwrite the current inspection", t => {
  const f = fixture(t); f.open(); const first = f.inspect(), current = f.inspect("beta");
  assert.deepEqual(f.sent[1], { kind: "cancelPluginInspection", id: first.id });
  f.ready(first);
  f.browser.receive({ kind: "pluginDetails", id: current.id, name: "alpha", result: { kind: "failed", error: "notFound" } });
  f.receive(current, { kind: "ready", plugin: { name: "alpha", version: "wrong", packs: [] } });
  assert.equal(f.node("plugin-browser-status").textContent, "Loading plugin details…");
  f.ready(current, [{ name: "beta::empty", description: "Empty pack", tools: [] }]);
  assert.match(f.node("plugin-detail-packs").textContent, /No tools listed in installed catalog\./);
  f.receive(first, { kind: "failed", error: "unavailable" });
  assert.equal(f.node("plugin-browser-status").textContent, "");
  assert.equal(f.node("plugin-browser-retry").hidden, true);
});

test("close, context changes and disconnection cancel without late focus or selection changes", t => {
  const f = fixture(t); f.open(); const request = f.inspect();
  f.browser.close();
  assert.deepEqual(f.sent.at(-1), { kind: "cancelPluginInspection", id: request.id });
  const nextOwner = new HTMLElement(); nextOwner.focus(); f.dialog.onclose();
  assert.equal(document.activeElement, nextOwner);
  f.ready(request); assert.equal(f.dialog.open, false); assert.deepEqual(f.choices, []);
  f.open(); const reopened = f.inspect(); assert.notEqual(reopened.id, request.id);
  f.state.online = false; f.sync();
  assert.equal(f.opener.disabled, true); assert.equal(f.dialog.open, false);
  assert.deepEqual(f.sent.at(-1), { kind: "cancelPluginInspection", id: reopened.id });
  f.opener.onclick(); assert.equal(f.dialog.open, false);
  f.state.online = true; f.sync(); f.open(); const another = f.inspect();
  f.browser.configure([]);
  assert.deepEqual(f.sent.at(-1), { kind: "cancelPluginInspection", id: another.id });
  f.open(); assert.equal(f.node("plugin-browser-empty").textContent, "No plugins installed.");
});

test("user cancel restores a usable launcher while a delayed close cannot reset a new opening", t => {
  const f = fixture(t); f.open(); f.inspect();
  let prevented = false;
  f.dialog.oncancel({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(document.activeElement, f.opener);
  f.open(); const current = f.inspect("beta"); f.dialog.onclose();
  f.ready(current); assert.equal(f.node("plugin-browser-status").textContent, "No packs listed in installed catalog.");
  f.opener.visible = false; const currentFocus = document.activeElement;
  f.node("close-plugin-browser").onclick(); assert.equal(document.activeElement, currentFocus);
});

test("plugin detail decoder rejects malformed identifiers, outcomes and summaries", () => {
  const id = crypto.randomUUID();
  const reply = { kind: "pluginDetails", id, name: "alpha", result: {
    kind: "ready", plugin: { name: "alpha", version: "1", packs: [{ name: "alpha::pack", description: "Summary",
      tools: [{ name: "tool", title: null, description: "Tool summary" }] }] },
  } };
  assert.deepEqual(message.parse(reply), reply);
  assert.equal(message.safeParse({ ...reply, id: "not-a-uuid" }).success, false);
  assert.equal(message.safeParse({ ...reply, result: { kind: "failed", error: "secret backend exception" } }).success, false);
  const missing = structuredClone(reply); delete missing.result.plugin.packs[0].tools[0].title;
  assert.equal(message.safeParse(missing).success, false);
  for (const error of ["notFound", "unavailable", "tooLarge"]) {
    assert.equal(message.safeParse({ ...reply, result: { kind: "failed", error } }).success, true);
  }
});
