import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { fileOptions } = await loadSource("files/file-options.ts", Object.fromEntries(
  ["clipboard", "diff-preview", "markdown", "menus", "file-scroll", "save-text", "toasts"]
    .map(name => ["./" + name, "./files/file-options.mjs"]),
));

function fixture(t) {
  const state = { savedResult: "", saves: [], copies: [], results: [], rejects: [], owner: {}, tab: undefined, origin: undefined };
  globalThis.fileOptionsFixture = state;
  const previousDocument = globalThis.document;
  globalThis.document = {};
  t.after(() => { if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument; });
  t.after(() => { delete globalThis.fileOptionsFixture; });
  const node = () => ({
    hidden: false, textContent: "", focused: 0, attributes: new Map(),
    focus() { this.focused++; }, scrollTo() {}, replaceChildren() { this.textContent = ""; },
    setAttribute(key, value) { this.attributes.set(key, value); },
    classList: { toggle() { return true; } },
  });
  const trigger = node(), notice = node(), menu = node(), copy = node(), rich = node(), wrap = node(), use = node(), save = node(), host = node();
  const source = node(), preview = node(), panel = node(), showOrigin = node();
  menu.opened = false;
  menu.matches = () => menu.opened;
  menu.show = () => { menu.onbeforetoggle({ newState: "open" }); menu.opened = true; };
  menu.hidePopover = () => { menu.onbeforetoggle({ newState: "closed" }); menu.opened = false; };
  menu.querySelector = selector => ({ '[role="menuitem"]': copy, "#rich-preview": rich, "#file-wrap": wrap,
    "#use-project-instructions": use, "#file-save": save, "#file-show-in-chat": showOrigin })[selector];
  panel.querySelector = selector => ({ "#file-options": trigger, '[role="status"]': notice,
    "#file-menu": menu, "#file-preview-pane": host })[selector];
  const render = fileOptions(panel, source, preview, () => state.owner, () => {}, {
    canShare: () => false, share() { throw new Error("Unexpected share"); },
  }, () => state.tab, () => state.origin);
  function show(file, kind = "snapshot") {
    state.tab = file && (kind === "snapshot" ? { kind, file } : { kind, project: "project", path: "/project/name.md" });
    render(file, kind === "project" ? "/project/name.md" : undefined);
  }
  return { state, panel, source, preview, menu, save, copy, rich, wrap, trigger, host, show, render, showOrigin };
}

test("Show in chat participates in keyboard navigation and rejects a dismissed or replaced offer", t => {
  const f = fixture(t), file = { name: "Answer.md", text: "Answer" }, calls = [];
  f.show(file); f.menu.show(); assert.equal(f.showOrigin.hidden, true);
  f.menu.hidePopover(); f.state.origin = () => { calls.push("revealed"); };
  f.menu.show(); assert.equal(f.showOrigin.hidden, false);
  assert.deepEqual(f.menu.actions.slice(0, 3), [f.copy, f.save, f.showOrigin]);
  const old = f.showOrigin.onclick;
  f.menu.hidePopover(); f.menu.show(); old(); assert.deepEqual(calls, []);
  f.showOrigin.onclick(); assert.deepEqual(calls, ["revealed"]); assert.equal(f.menu.opened, false);
  f.menu.show(); const previous = f.showOrigin.onclick;
  f.show({ ...file }); f.menu.show(); previous(); assert.deepEqual(calls, ["revealed"]);
});

test("Save captures exact snapshot text independently of rendering, Find markup or display-name syntax", async t => {
  const f = fixture(t), file = { name: "../../display.md", text: "# Original\r\nα🙂\n" };
  f.show(file);
  assert.equal(f.source.hidden, true);
  f.source.textContent = "Changed DOM from a view operation";
  f.menu.show(); assert.equal(f.save.hidden, false);
  assert.deepEqual(f.menu.actions.slice(0, 2), [f.copy, f.save]);
  f.save.onclick();
  assert.deepEqual(f.state.saves, [{ text: file.text, suggestedName: file.name }]);
  file.text = "Later snapshot mutation";
  assert.equal(f.state.saves[0].text, "# Original\r\nα🙂\n");
  assert.equal(f.menu.opened, false); assert.equal(f.trigger.focused, 1);
  f.state.results[0]("Saved"); await Promise.resolve();
  assert.equal(f.state.savedResult, "Saved");
});

test("old menu callbacks cannot save after replacement or A to B to the same A", t => {
  const f = fixture(t), a = { name: "same.txt", text: "A" }, b = { name: "same.txt", text: "B" };
  f.show(a); f.menu.show(); const old = f.save.onclick;
  f.show(b); f.show(a); f.menu.show(); old();
  assert.deepEqual(f.state.saves, []);
  f.save.onclick(); assert.equal(f.state.saves[0].text, "A");
  f.menu.show(); const priorOpening = f.save.onclick;
  f.menu.hidePopover(); f.menu.show(); priorOpening();
  assert.equal(f.state.saves.length, 1);
});

test("project previews, missing content, hidden panes and changed chat or snapshot identities cannot save", t => {
  const f = fixture(t), file = { name: "name.md", text: "Contents" };
  f.show(file, "project"); f.menu.show(); assert.equal(f.save.hidden, true); f.save.onclick();
  f.show(); f.menu.show(); assert.equal(f.save.hidden, true); f.save.onclick();
  f.show(file); f.menu.show(); f.panel.hidden = true; f.save.onclick(); f.panel.hidden = false;
  f.state.owner = {}; f.save.onclick();
  f.show(file); f.menu.show(); f.state.tab = { kind: "snapshot", file: { ...file } }; f.save.onclick();
  assert.deepEqual(f.state.saves, []);
});

test("Copy and content transitions clear save feedback without retargeting the captured write or focus", async t => {
  const f = fixture(t), a = { name: "same.txt", text: "A" }, b = { name: "same.txt", text: "B" };
  f.show(a); f.menu.show(); f.save.onclick();
  f.show(b); f.show(a); f.state.results[0]("Old write failed"); await Promise.resolve();
  assert.equal(f.state.savedResult, ""); assert.equal(f.trigger.focused, 1);
  f.menu.show(); f.save.onclick();
  f.menu.show(); f.copy.onclick();
  f.state.results[1]("Old write unconfirmed"); await Promise.resolve();
  assert.equal(f.state.savedResult, ""); assert.deepEqual(f.state.copies, ["A"]);
  assert.deepEqual(f.state.saves.map(copy => copy.text), ["A", "A"]);
});

test("rendering the same accepted snapshot preserves pending save feedback while changed contents release it", async t => {
  const f = fixture(t), file = { name: "same.txt", text: "Accepted" };
  f.show(file); f.menu.show(); f.save.onclick();
  f.show(file); f.state.results[0]("Saved"); await Promise.resolve();
  assert.equal(f.state.savedResult, "Saved");
  file.text = "Not rendered yet";
  f.menu.show(); f.save.onclick();
  assert.equal(f.state.saves[1].text, "Accepted");
  f.show(file); f.state.results[1]("Old failure"); await Promise.resolve();
  assert.equal(f.state.savedResult, "");
});

test("unexpected owner rejection clears only its own attempt without an automatic retry", async t => {
  const f = fixture(t), file = { name: "same.txt", text: "Accepted" };
  f.show(file); f.menu.show(); f.save.onclick();
  f.menu.show(); f.save.onclick();
  f.state.results[1]("New save result"); await Promise.resolve();
  f.state.rejects[0](new Error("Private failure")); await Promise.resolve(); await Promise.resolve();
  assert.equal(f.state.savedResult, "New save result");
  f.menu.show(); f.save.onclick();
  f.state.rejects[2](new Error("Private failure")); await Promise.resolve(); await Promise.resolve();
  assert.equal(f.state.savedResult, ""); assert.equal(f.state.saves.length, 3);
});

test("repeated or composing activation is consumed without disabling ordinary menu navigation", t => {
  const f = fixture(t);
  for (const values of [{ key: "Enter", repeat: true }, { key: " ", isComposing: true }]) {
    let prevented = false;
    f.save.onkeydown({ ...values, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
  }
  let prevented = false;
  f.save.onkeydown({ key: "ArrowDown", repeat: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, false); assert.deepEqual(f.state.saves, []);
});
