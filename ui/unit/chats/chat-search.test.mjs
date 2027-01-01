import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
// Bundle the consumer and source registry together so tests use real turn identity.
const { outputFiles } = await build({
  stdin: { contents: 'export { chatSearch } from "./chats/chat-search"; export { searchSession } from "./shell/search-session"; export { turnSource } from "./transcript/conversation-copy";',
    resolveDir: fileURLToPath(new URL("../../src/", import.meta.url)) },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { chatSearch, searchSession, turnSource } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  selectionStart = 0; selectionEnd = 0; selectionDirection = "none"; isConnected = true; hidden = false;
  children = new Nodes(); attrs = new Map(); listeners = new Map(); value = "";
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  checkVisibility() { return !this.hidden; }
  closest() { return null; }
  setSelectionRange(start, end, direction) { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  focus() { document.activeElement = this; } scrollIntoView() {}
  addEventListener(type, run) { const list = this.listeners.get(type) ?? []; list.push(run); this.listeners.set(type, list); }
  event(type, fields = {}) {
    const event = { target: this, key: "", prevented: false, stopped: false, preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...fields };
    if (this !== document) for (const run of document.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    for (const run of this.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    this["on" + type]?.(event); return event;
  }
}
beforeEach(t => {
  for (const name of ["Node", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement"]) globalThis[name] = Node;
  t.after(() => { for (const name of ["Node", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement"]) delete globalThis[name]; });
});
function navigationFixture(dialog, input, results, empty, entries, editor) {
  const navigation = chatSearch(dialog, input, results, empty, entries, editor);
  const actionDialog = new Node(), actionInput = new Node();
  actionDialog.querySelector = () => new Node();
  actionDialog.showModal = () => { actionDialog.open = true; };
  actionDialog.close = () => { actionDialog.open = false; };
  actionDialog.append(actionInput);
  const contains = dialog.contains.bind(dialog);
  dialog.contains = node => [input, results, dialog.querySelector()].includes(node) || contains(node);
  document.querySelectorAll = () => [dialog, actionDialog].filter(item => item.open);
  const session = searchSession({ chats: navigation.view,
    actions: { dialog: actionDialog, input: actionInput, begin() {}, enter() {}, leave() {} } }, editor);
  return { ...navigation, open: () => session.open("chats"), actions: () => session.open("actions"), actionDialog, actionInput };
}

test("chat search retains recent/title/draft matching and waits for modal close before keyboard handoff", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node();
  dialog.querySelector = () => project;
  const calls = [];
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const entries = [
    { title: "Same title", draft: "First draft", project: null, body: { children: [] }, choose: row => calls.push(["first", row]) },
    { title: "Same title", draft: "Second draft", project: null, body: { children: [] }, choose: row => calls.push(["second", row]) },
  ].map(entry => ({ ...entry, identity: {} }));
  const { open } = navigationFixture(dialog, input, results, empty, () => entries, input);
  open(); assert.equal(results.children.length, 2);
  input.value = "SECOND"; input.event("input"); assert.equal(results.children.length, 1);
  input.event("compositionstart"); input.event("keydown", { key: "Enter", isComposing: true });
  assert.equal(dialog.open, true); assert.equal(calls.length, 0);
  input.event("compositionend"); input.event("keydown", { key: "Enter", repeat: true }); assert.equal(dialog.open, true);
  input.event("keydown", { key: "Enter" }); assert.equal(dialog.open, false); assert.equal(calls.length, 0);
  dialog.onclose(); assert.deepEqual(calls, [["second", undefined]]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  document.event("keyup", { key: "Enter" });
  open(); input.value = "no match"; input.event("input"); assert.equal(empty.hidden, false);
  input.value = "   "; input.event("input"); assert.equal(results.children.length, 2);
  input.event("keydown", { key: "ArrowUp" }); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls, [["second", undefined], ["second", undefined]]);
  open(); input.event("compositionstart"); dialog.close(); dialog.onclose(); input.event("compositionend"); assert.equal(calls.length, 2);
  open(); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls.at(-1), ["first", undefined]);
});

test("project filters retain the query and exact IDs, label archived results, and reset on reopening", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node();
  const calls = [];
  dialog.querySelector = () => project;
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const entries = [
    { title: "Review", draft: "Alpha draft", project: { id: "null", name: "Same project name" }, body: { children: [] }, choose: () => calls.push("alpha") },
    { title: "Review", draft: "Beta draft", project: { id: "beta", name: "Same project name" }, archived: true, body: { children: [] }, choose: () => calls.push("beta") },
    { title: "Review", draft: "Loose draft", project: null, body: { children: [] }, choose: () => calls.push("loose") },
    { title: "Unrelated", draft: "Other", project: { id: "beta", name: "Same project name" }, body: { children: [] }, choose: () => calls.push("other") },
  ].map(entry => ({ ...entry, identity: {} }));
  const { open } = navigationFixture(dialog, input, results, empty, () => entries, input);
  open(); input.value = "review"; input.event("input");
  assert.equal(results.children.length, 3);
  assert.deepEqual(Array.from(project.children, node => node.value), ["", "null", '"null"', '"beta"']);
  project.value = '"beta"'; project.event("change");
  assert.equal(input.value, "review"); assert.equal(results.children.length, 1);
  assert.equal(results.children[0].children[0].textContent, "Archived · Restore and open · Same project name");
  input.event("compositionstart"); input.event("keydown", { key: "Enter", isComposing: true }); assert.equal(dialog.open, true);
  input.event("compositionend"); input.event("keydown", { key: "Enter", repeat: true }); assert.equal(dialog.open, true);
  project.value = "null"; project.event("change");
  assert.equal(results.children[0].children[0].textContent, "No project");
  input.event("keydown", { key: "Enter" }); assert.deepEqual(calls, []);
  dialog.onclose(); assert.deepEqual(calls, ["loose"]);
  open(); assert.equal(project.value, ""); assert.equal(input.value, ""); assert.equal(results.children.length, 4);
  project.value = '"null"'; project.event("change"); input.value = "missing"; input.event("input");
  assert.equal(empty.hidden, false); assert.equal(input.value, "missing");
  dialog.close(); dialog.onclose(); project.event("change"); assert.deepEqual(calls, ["loose"]);
  entries[0].project.name = "Renamed project"; open();
  assert.ok(project.children.some(node => node.textContent === "Renamed project"));
});

test("Return footer waits for close, ignores stale openings and consumes held or composing activation", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node();
  const editor = new Node(); editor.value = "Saved draft"; editor.setSelectionRange = () => {};
  dialog.querySelector = () => project;
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), activeElement: editor,
    querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const calls = [], identities = [{}, {}];
  let active = identities[0];
  const entries = () => identities.map((identity, index) => ({ identity, current: identity === active,
    title: "Chat " + index, draft: "Saved draft", project: null, body: { children: [] },
    choose(_row, selected) { active = identity; calls.push(index); selected?.(); },
  }));
  const navigation = navigationFixture(dialog, input, results, empty, entries, editor);
  navigation.open();
  const footer = dialog.children[0], back = footer.children[0];
  assert.equal(footer.hidden, true);
  input.value = "Chat 1"; input.event("input"); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls, [1]);
  navigation.open(); assert.equal(back.textContent, "Return to Chat 0"); assert.equal(footer.hidden, false);
  const stale = back.onclick;
  dialog.close(); dialog.onclose(); navigation.open(); stale(); assert.equal(dialog.open, true);
  assert.equal(back.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  input.event("compositionstart"); back.onclick(); assert.equal(dialog.open, true);
  input.event("compositionend"); back.event("keydown", { key: "Enter" }); back.onclick();
  assert.deepEqual(calls, [1]); dialog.onclose(); assert.deepEqual(calls, [1, 0]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  navigation.open(); assert.equal(footer.hidden, true);
});

function matchingFixture(t) {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node(), editor = new Node();
  const calls = [], origin = { identity: {}, title: "Draft origin", draft: "Saved draft", body: new Node(), project: null };
  const target = { identity: {}, title: "Matching chat", draft: "Target draft", body: new Node(), project: { id: "work", name: "Work" } };
  const first = new Node(), middle = new Node(), later = new Node();
  for (const row of [first, later]) turnSource(row, "Identical deployment failed", [], []).finish("Deployment failed again");
  turnSource(middle, "Other prompt", [], []).finish("Other answer");
  target.body.append(first, middle, later);
  target.body.isConnected = first.isConnected = later.isConnected = false;
  const state = { active: origin.identity, entries: [origin, target] };
  editor.value = origin.draft; editor.setSelectionRange = () => {};
  for (const entry of state.entries) entry.choose = (row, selected) => {
    calls.push([entry.identity, row]); state.active = entry.identity; editor.value = entry.draft; selected?.();
  };
  dialog.querySelector = () => project;
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), activeElement: editor,
    querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const entries = () => state.entries.map(entry => ({ ...entry, current: entry.identity === state.active }));
  const navigation = navigationFixture(dialog, input, results, empty, entries, editor);
  const search = () => {
    navigation.open(); input.value = "deployment failed"; input.event("input");
    project.value = '"work"'; project.event("change");
  };
  const toggle = dialog.children[1].children[0], status = dialog.children[2], preview = dialog.children[3];
  return { dialog, input, results, project, editor, origin, target, first, middle, later, calls, state, navigation, search,
    toggle, status, preview };
}

test("matching turns visibly distinguish identical excerpts and select the later inactive row before returning to the draft", t => {
  const f = matchingFixture(t); f.search();
  assert.deepEqual(Array.from(f.results.children, node => node.children[0].textContent), [
    "Turn 1 · Work · Identical deployment failed", "Turn 3 · Work · Identical deployment failed",
  ]);
  f.input.event("keydown", { key: "ArrowDown" }); f.input.event("keydown", { key: "Enter" });
  assert.deepEqual(f.calls, []); f.dialog.onclose();
  assert.deepEqual(f.calls, [[f.target.identity, f.later]]);
  f.navigation.returnAction().run();
  assert.deepEqual(f.calls.at(-1), [f.origin.identity, undefined]);
  assert.equal(f.navigation.returnAction(), undefined);
});

test("removed or reparented hits refresh the same query/filter before close and never retarget during close", t => {
  for (const duringClose of [false, true]) {
    const f = matchingFixture(t); f.search();
    const stale = f.results.children[0];
    if (duringClose) f.input.event("keydown", { key: "Enter" });
    f.target.body.replaceChildren(f.middle, f.later);
    const elsewhere = new Node(); elsewhere.append(f.first);
    if (duringClose) {
      f.dialog.onclose(); assert.equal(f.dialog.open, false);
      assert.equal(f.navigation.returnAction(), undefined);
    } else {
      stale.onclick(); assert.equal(f.dialog.open, true);
      assert.equal(f.input.value, "deployment failed"); assert.equal(f.project.value, '"work"');
      assert.equal(f.results.children.length, 1);
      stale.onclick(); assert.deepEqual(f.calls, []);
      f.input.event("keydown", { key: "Enter" }); f.dialog.onclose();
      assert.deepEqual(f.calls, [[f.target.identity, f.later]]);
    }
    if (duringClose) assert.deepEqual(f.calls, []);
  }
});

test("a replaced same-named chat cannot receive an old hit, even when it contains the same row", t => {
  const f = matchingFixture(t); f.search();
  f.state.entries = [f.origin, { ...f.target, identity: {}, choose: () => f.calls.push("replacement") }];
  f.results.children[1].onclick();
  assert.equal(f.dialog.open, true); assert.deepEqual(f.calls, []);
  f.input.event("keydown", { key: "Enter" }); f.dialog.onclose();
  assert.deepEqual(f.calls, ["replacement"], "Only a new explicit selection can choose the replacement");
});

test("archived hits keep restoration acknowledgment and do not invent exact-row atomicity after handoff", t => {
  const f = matchingFixture(t);
  let restore;
  f.target.archived = true;
  f.target.choose = (row, selected) => {
    f.calls.push(["restore requested", row]);
    restore = () => { f.state.active = f.target.identity; selected(); };
  };
  f.search(); assert.match(f.results.children[0].children[0].textContent, /Archived · Restore and open/);
  f.input.event("keydown", { key: "ArrowDown" }); f.input.event("keydown", { key: "Enter" }); f.dialog.onclose();
  assert.deepEqual(f.calls, [["restore requested", f.later]]);
  assert.equal(f.navigation.returnAction(), undefined);
  f.target.body.replaceChildren(); restore();
  assert.equal(f.state.active, f.target.identity);
  assert.ok(f.navigation.returnAction(), "An acknowledged chat switch still has an origin when its hit later disappears");
});

test("preview reads the highlighted archived turn without opening, restoring, returning or changing the draft/search", t => {
  const f = matchingFixture(t); f.target.archived = true;
  const source = turnSource(f.later, "Deployment failed later", [], []);
  source.instruction("Check the literal <button>answer</button>");
  source.finish("**Later reply**\n<script>literal text</script>");
  f.search(); f.input.event("keydown", { key: "ArrowDown" });
  const before = Array.from(f.results.children); f.results.scrollTop = 29;
  assert.equal(f.preview.hidden, true); assert.equal(f.toggle.textContent, "Show preview");
  f.toggle.onclick();
  assert.equal(f.preview.hidden, false); assert.equal(f.toggle.attrs.get("aria-expanded"), "true");
  assert.equal(f.preview.children[0].textContent, "Matching chat · Turn 3 · Archived");
  assert.deepEqual(Array.from(f.preview.children, node => node.textContent), [
    "Matching chat · Turn 3 · Archived", "Sent message", "Deployment failed later", "Sent follow-up",
    "Check the literal <button>answer</button>", "Completed reply", "**Later reply**\n<script>literal text</script>",
  ]);
  assert.deepEqual(f.calls, []); assert.equal(f.state.active, f.origin.identity);
  assert.equal(f.navigation.returnAction(), undefined); assert.equal(f.editor.value, "Saved draft");
  source.finish("New completed reply");
  assert.equal(f.preview.children.at(-1).textContent, "**Later reply**\n<script>literal text</script>");
  const shown = Array.from(f.preview.children);
  f.results.children[1].onpointermove(); f.results.children[1].onpointermove();
  assert.deepEqual(Array.from(f.preview.children), shown, "Passive motion preserves preview selection and scroll");
  f.toggle.onclick(); f.toggle.onclick(); assert.equal(f.preview.children.at(-1).textContent, "New completed reply");
  f.toggle.onclick();
  assert.equal(f.preview.hidden, true); assert.equal(f.toggle.textContent, "Show preview");
  assert.deepEqual(Array.from(f.results.children), before); assert.equal(f.results.scrollTop, 29);
  assert.equal(f.input.attrs.get("aria-activedescendant"), f.results.children[1].id);
  assert.equal(f.input.value, "deployment failed"); assert.equal(f.project.value, '"work"');
  f.input.event("keydown", { key: "Enter" }); f.dialog.onclose();
  assert.deepEqual(f.calls, [[f.target.identity, f.later]], "Existing Open still chooses the exact highlighted row");
});

test("preview follows arrows and filters, handles title/no-result highlights, and resets after closing Search", t => {
  const f = matchingFixture(t); f.search(); f.toggle.onclick();
  assert.match(f.preview.children[0].textContent, /Turn 1/);
  f.input.event("keydown", { key: "ArrowDown" }); assert.match(f.preview.children[0].textContent, /Turn 3/);
  turnSource(f.later, "Deployment failed with pending reply", [], []);
  f.toggle.onclick(); f.toggle.onclick(); assert.equal(f.preview.children.at(-1).textContent, "No completed reply text.");
  f.input.value = "Matching chat"; f.input.event("input");
  assert.equal(f.preview.textContent, "Select a matching turn to preview.");
  f.input.value = "no matching result"; f.input.event("input");
  assert.equal(f.preview.textContent, "Select a matching turn to preview.");
  f.toggle.onclick(); f.toggle.onclick(); assert.equal(f.preview.hidden, false);
  assert.equal(f.toggle.disabled, undefined, "Title-only and no-match highlights keep the preview control enabled");
  f.dialog.close(); f.dialog.onclose(); assert.equal(f.preview.hidden, true); assert.deepEqual(f.calls, []);
  f.search(); assert.equal(f.preview.hidden, true); assert.equal(f.toggle.textContent, "Show preview");
  assert.equal(f.editor.value, "Saved draft"); assert.equal(f.navigation.returnAction(), undefined);
});

test("unavailable exact preview disables before refresh and leaves status until an explicit new preview", t => {
  for (const missing of ["row", "chat", "body"]) {
    const f = matchingFixture(t); f.search();
    if (missing === "row") f.target.body.replaceChildren(f.middle, f.later);
    if (missing === "chat") f.state.entries = [f.origin, { ...f.target, identity: {} }];
    if (missing === "body") f.target.body = Object.assign(new Node(), { children: new Nodes(f.first, f.middle, f.later) });
    f.toggle.onclick();
    assert.equal(f.preview.hidden, true); assert.equal(f.toggle.textContent, "Show preview");
    assert.equal(f.status.hidden, false); assert.equal(f.status.textContent, "This turn is no longer available.");
    assert.equal(f.preview.children.length, 0, "Refresh cannot silently preview the replacement highlight");
    assert.equal(f.input.value, "deployment failed"); assert.equal(f.project.value, '"work"');
    f.results.children[0].onpointermove();
    assert.equal(f.status.hidden, false); assert.equal(f.preview.hidden, true);
    f.toggle.onclick(); assert.equal(f.status.hidden, true); assert.equal(f.preview.hidden, false);
    assert.match(f.preview.children[0].textContent, missing === "row" ? /Turn 2/ : /Turn 1/);
    assert.deepEqual(f.calls, []); assert.equal(f.editor.value, "Saved draft");
    assert.equal(f.navigation.returnAction(), undefined);
  }
});

test("opening a vanished highlighted turn while preview is enabled cannot silently preview the replacement", t => {
  const f = matchingFixture(t); f.search(); f.toggle.onclick();
  assert.match(f.preview.children[0].textContent, /Turn 1/);
  f.target.body.replaceChildren(f.middle, f.later);
  f.input.event("keydown", { key: "Enter" });
  assert.equal(f.dialog.open, true); assert.equal(f.preview.hidden, true);
  assert.equal(f.preview.children.length, 0); assert.equal(f.toggle.textContent, "Show preview");
  assert.equal(f.status.hidden, false); assert.equal(f.status.textContent, "This turn is no longer available.");
  assert.deepEqual(f.calls, []); assert.equal(f.navigation.returnAction(), undefined);
  assert.equal(f.results.children.length, 1); assert.equal(f.editor.value, "Saved draft");
  f.toggle.onclick(); assert.match(f.preview.children[0].textContent, /Turn 2/);
});


test("scope handoff preserves exact query and project, retires rows and previews, and retains a vanished project until changed", t => {
  const f = matchingFixture(t); f.search(); f.toggle.onclick();
  f.input.setSelectionRange(3, 9, "backward");
  const stale = f.results.children[0].onclick, stalePreview = f.toggle.onclick;
  f.navigation.actions();
  assert.equal(f.preview.hidden, true); assert.equal(f.results.children.length, 0);
  assert.equal(f.navigation.actionInput.value, "deployment failed");
  stale(); stalePreview(); assert.deepEqual(f.calls, []);
  f.state.entries = [f.origin];
  f.navigation.open();
  f.dialog.onclose(); f.navigation.actionDialog.onclose();
  assert.equal(f.dialog.open, true); assert.equal(f.project.value, '"work"');
  assert.equal(f.project.children.at(-1).textContent, "Unavailable project");
  assert.equal(f.project.children.at(-1).disabled, true); assert.equal(f.results.children.length, 0);
  assert.equal(f.preview.hidden, true);
  assert.deepEqual([f.input.value, f.input.selectionStart, f.input.selectionEnd, f.input.selectionDirection],
    ["deployment failed", 3, 9, "backward"]);
  stale(); stalePreview(); assert.deepEqual(f.calls, []); assert.equal(f.preview.hidden, true);
  f.state.entries.push(f.target);
  f.navigation.actions(); f.navigation.open();
  f.dialog.onclose(); f.navigation.actionDialog.onclose();
  assert.equal(f.project.value, '"work"'); assert.equal(f.results.children.length, 0);
  assert.equal(f.project.children.at(-1).textContent, "Unavailable project");
  f.project.value = ""; f.project.event("change"); assert.equal(f.results.children.length, 2);
  const returnedProject = f.project.children.find(node => node.value === '"work"');
  assert.equal(returnedProject.textContent, "Work"); assert.ok(!returnedProject.disabled);
  f.project.value = returnedProject.value; f.project.event("change");
  assert.equal(f.results.children.length, 2);
  assert.deepEqual([f.input.value, f.input.selectionStart, f.input.selectionEnd, f.input.selectionDirection],
    ["deployment failed", 3, 9, "backward"]);
  assert.deepEqual(f.calls, []);
  assert.equal(f.preview.hidden, true); assert.equal(f.navigation.returnAction(), undefined);
  f.input.event("keydown", { key: "Escape" }); f.dialog.onclose();
  f.navigation.open(); assert.equal(f.project.value, ""); assert.equal(f.input.value, "");
});

test("starting in Actions captures Return before modal focus and handoffs do not recapture the draft or reading origin", t => {
  const f = matchingFixture(t);
  // The source snapshot belongs to the session, even before Chats has rendered.
  const scroll = { scrollTop: 125 }; f.origin.body.parentElement = scroll;
  f.editor.selectionStart = 2; f.editor.selectionEnd = 8; f.editor.selectionDirection = "backward";
  f.editor.setSelectionRange = (start, end, direction) => {
    Object.assign(f.editor, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
  };
  f.navigation.actions();
  f.editor.selectionStart = f.editor.selectionEnd = 0; scroll.scrollTop = 800;
  f.navigation.actionInput.value = "deployment failed";
  f.navigation.open(); f.navigation.actionDialog.onclose();
  assert.equal(f.navigation.returnAction(), undefined);
  f.input.event("keydown", { key: "Enter" }); f.dialog.onclose();
  assert.deepEqual(f.calls, [[f.target.identity, f.first]]);
  f.navigation.returnAction().run();
  assert.deepEqual([f.editor.selectionStart, f.editor.selectionEnd, f.editor.selectionDirection], [2, 8, "backward"]);
  assert.equal(scroll.scrollTop, 125);
});

test("a fresh Actions session invalidates an old archive acknowledgement without admitting a Return target", t => {
  const f = matchingFixture(t); let acknowledge;
  f.target.archived = true;
  f.target.choose = (_row, selected) => { acknowledge = selected; };
  f.search(); f.input.event("keydown", { key: "Enter" }); f.dialog.onclose();
  assert.equal(f.navigation.returnAction(), undefined);
  f.navigation.actions();
  f.state.active = f.target.identity; acknowledge();
  assert.equal(f.navigation.returnAction(), undefined);
});
