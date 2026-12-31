import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";

const { message } = await loadSource("socket-events.ts");
const key = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
const answer = { kind: "answer", id: key.id, text: "Retained", partial: true,
  incompleteReason: null, elapsedMs: 17, tokens: null, window: null };
const frame = event => ({ kind: "turn", key, event });

test("answer validation accepts only recognized reasons consistent with finality", () => {
  for (const partial of [false, true]) {
    for (const incompleteReason of [null, "tokenLimit", "contentFilter"]) {
      const event = { ...answer, partial, incompleteReason };
      assert.equal(message.safeParse(frame(event)).success, partial || incompleteReason === null);
    }
  }
  for (const incompleteReason of ["length", "private-provider-label", "", 3]) {
    assert.equal(message.safeParse(frame({ ...answer, incompleteReason })).success, false);
  }
  assert.equal(message.parse(frame({ ...answer, incompleteReason: undefined })).event.incompleteReason, null);
});

test("historical answers use the same reason and finality validation", () => {
  const input = { ...key, prompt: "First", model: "fixture/model",
    effort: null, project: null, mcp: null, plugins: null, quotes: [], files: [], instructions: null };
  const history = event => ({ kind: "history", turn: { input, events: [event], elapsedMs: 17 } });
  assert.equal(message.safeParse(history(answer)).success, true);
  assert.equal(message.parse(history({ ...answer, incompleteReason: undefined })).turn.events[0].incompleteReason, null);
  assert.equal(message.safeParse(history({ ...answer, incompleteReason: "contentFilter" })).success, true);
  assert.equal(message.safeParse(history({ ...answer, partial: false, incompleteReason: "tokenLimit" })).success, false);
  assert.equal(message.safeParse(history({ ...answer, incompleteReason: "unknown" })).success, false);
});
