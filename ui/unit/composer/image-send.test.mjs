import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { composerActions } = await loadSource("composer/composer-actions.ts");
const { labelMessage } = await loadSource("chats/chat.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const { PromptHistory } = await loadSource("composer/prompt-history.ts");
const image = { name: "screen.png", size: 12, payload: { kind: "image", data: "data:image/png;base64,example" } };
const textFile = { name: "note.txt", size: 4, payload: { kind: "text", name: "note.txt", text: "note" } };

test("image-only turns do not fill text recall with blank choices or evict prior prompts", () => {
  const history = new PromptHistory();
  for (const text of ["", " \n\u0085"]) history.record(text);
  assert.deepEqual(history.recent(), []);
  assert.equal(history.step("", true), undefined);
  history.record("A prior prompt");
  for (let i = 0; i < 25; i++) history.record(" ");
  assert.deepEqual(history.recent(), ["A prior prompt"]);
  assert.equal(history.step("", true), "A prior prompt");
  assert.equal(history.step("A prior prompt", false), "");
});

test("only ready image content enables blank Send and Queue; attachment reads and errors still block", () => {
  const chat = { text: " \n\u0085", model: "model", quotes: [], plugins: null, queue: new FollowUps(), selection: { kind: "ready", files: [image] } };
  const state = { active: chat, online: true };
  const actions = (pending, deleting = false) => composerActions(state, pending, deleting ? { kind: "deletion" } : undefined, "", "");
  assert.equal(actions().send, "send");
  assert.equal(actions(undefined, true).send, "disabled");
  const pending = { chat, view: { activity: {} } };
  assert.equal(actions(pending).queue, "add");
  chat.selection.kind = "reading";
  assert.equal(actions().send, "disabled"); assert.equal(actions(pending).queue, "disabled");
  chat.selection.kind = "failed";
  assert.equal(actions().send, "disabled");
  chat.selection = { kind: "ready", files: [textFile] };
  assert.equal(actions().send, "disabled");
  chat.selection.files.push(image);
  assert.equal(actions().send, "send");
  chat.selection.files = [];
  assert.equal(actions().send, "disabled");
  chat.text = "Real text";
  assert.equal(actions().send, "send");
});

test("image-only follow-ups remain complete next turns, never text-only steering or durable unsent queue entries", () => {
  const queue = new FollowUps();
  const message = { prompt: "", files: [image], quotes: [], plugins: null };
  assert.equal(queue.add(message), queue.messages[0]);
  const queued = queue.messages[0];
  let sent = false;
  queue.steer(queued, () => { sent = true; return true; });
  assert.equal(sent, false);
  assert.deepEqual(queue.snapshot("Unsent draft"), { text: "Unsent draft", queue: [] });
  assert.equal(queue.beginEdit(queued, { prompt: "Other draft", files: [textFile], quotes: [], plugins: null, start: 0, end: 0, direction: "none" }), true);
  assert.deepEqual(queue.finishEdit(false).files, [textFile]);
  assert.equal(queue.messages[0].prompt, "");
  assert.deepEqual(queue.messages[0].files, [image]);
});

test("first image-only turns gain a useful title while explicit titles and existing chat names stay intact", () => {
  const chat = { hasTurns: false, title: null, button: { textContent: "New chat" } };
  labelMessage(chat, { prompt: "", files: [image] });
  assert.equal(chat.button.textContent, "Image message");
  chat.button.textContent = "Read this";
  labelMessage(chat, { prompt: "  Read this\nMore", files: [image] });
  assert.equal(chat.button.textContent, "Read this");
  chat.hasTurns = true;
  labelMessage(chat, { prompt: "", files: [image] });
  assert.equal(chat.button.textContent, "Read this");
  chat.hasTurns = false; chat.title = "Screenshots"; chat.button.textContent = "Screenshots";
  labelMessage(chat, { prompt: "", files: [image] });
  assert.equal(chat.button.textContent, "Screenshots");
});
