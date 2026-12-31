// Run directly with auto-discovery (best available Unsloth model, or CheapSeek
// fallback), or pass an explicit selector:
// node ui/test/live/live-queue.mjs [<exact-model> --select]
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual as same } from "node:util";
import { liveSession, savedState } from "../desktop.mjs";
import { discoverLiveModel, parseLiveArgs, readPrompt } from "./live-model.mjs";
import { waitForTurn } from "./live-progress.mjs";

const usage = "Run locally with node ui/test/live/live-queue.mjs [<exact-model> --select]";
if (process.platform !== "win32") throw Error(usage);
const config = parseLiveArgs(process.argv.slice(2), usage, { requireSelect: true });
const names = ["note.txt", "private.txt"];
const ranges = names.map(name => ({ path: "/project/" + name, offset: 1, limit: 1 }));
const blank = "\u0085";
const tail = "This row should stay paused.";
const draft = "  Keep this draft here.\nDo not submit it.  ";

async function intercept(page, project, secrets, item, model, prompts) {
  const keys = [], events = [[], []], decisions = [];
  const saved = Promise.withResolvers(), fault = Promise.withResolvers();
  const input = (key, i) => ({ ...key, project: project.id, model, prompt: prompts[i],
    effort: null, plugins: null, files: [], quotes: [], mcp: null, instructions: null });
  const validDrafts = drafts => same(drafts?.items, keys.length ? [] : [item])
    && drafts.selected === (keys.length ? null : 0);
  let blankSeen = false, typed = false;
  let permit, failure, fenced = false, restored = 0, connections = 0, completed = 0;
  const queued = [];
  const block = reason => { failure ??= Error(reason); fault.resolve(failure); };
  const guard = task => Promise.race([task, fault.promise.then(error => { throw error; })]);
  await page.routeWebSocket("**/socket", client => {
    const gen = connections++, server = client.connectToServer();
    let joined = false, ready = false, replay = 0;
    client.onMessage(frame => {
      if (failure) return;
      const m = JSON.parse(frame);
      if (m.kind === undefined) {
        if (joined || gen > 2 || (gen && !fenced)
          || !same(m.recover, gen ? [{ key: keys[gen-1], seen: 0, restore: true }] : [])) return block("Unexpected recovery");
        joined = true;
      } else if (!ready) return block("Command before Ready");
      else if (m.kind === "ask" || m.kind === "askQueued") {
        const payload = m.kind === "askQueued" ? m.input : m;
        const key = { thread: payload?.thread, id: payload?.id }, i = keys.length;
        const command = i ? { kind: "askQueued", input: input(key, i), remaining: { text: draft, queue: queued.slice(1) } }
          : { kind: "ask", ...input(key, i) };
        if (permit !== "ask" || i !== gen || i > 1 || !key.id || key.thread !== item.id
          || (i && (events[0].length !== 7 || key.thread !== keys[0].thread || key.id === keys[0].id))
          || !same(m, command)) return block("Unexpected submission blocked");
        keys.push(key);
        permit = undefined;
      } else if (m.kind === "decide") {
        const i = decisions.length, decision = i ? "deny" : "once";
        if (restored !== gen || gen !== i+1 || replay !== 3 || i >= 2 || permit !== decision || events[i].length !== 3
          || !same(m, { kind: "decide", key: keys[i], step: 1, request: 1, decision })) return block("Unexpected decision blocked");
        decisions.push(decision);
        permit = undefined;
      } else if (m.kind === "rememberFollowUp") {
        if (!keys.length || !same(m.key, keys.at(-1))) return block("Unexpected follow-up owner");
        if (!gen && events[0].length === 3 && queued.length < 2) {
          const text = queued.length ? tail : prompts[1];
          if (!blankSeen && m.text === blank && m.queue === null) {
            blankSeen = true;
            return server.send(frame);
          }
          if (blankSeen && !typed && m.text === text && m.queue === null) {
            typed = true;
            return server.send(frame);
          }
          const id = m.queue?.[queued.length]?.id;
          if (!typed || !id || id === queued[0]?.id || m.text !== ""
            || !same(m.queue, [...queued, { id, text, plugins: null }])) return block("Unexpected queue");
          queued.push({ id, text, plugins: null });
          typed = false;
        } else if (!gen && queued.length === 2 && m.text === draft && m.queue === null) {
          // Fence the two edits on the same connection with an unregistered project.
          server.send(frame);
          return server.send(JSON.stringify({ kind: "listFolder", id: "written", project: "missing", path: "/project" }));
        } else {
          return block("Unexpected draft update");
        }
      } else if (m.kind === "remember") {
        if (!validDrafts(m.drafts)) return block("Unexpected saved draft");
      } else if (!(m.kind === "inspect" && m.model === model)) {
        return block("Unexpected command blocked");
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      if (failure) return;
      if (String(frame).includes(secrets[1]) || (!decisions.length && String(frame).includes(secrets[0]))) {
        return block("Unexpected file value exposed");
      }
      const wire = JSON.parse(frame);
      const e = wire.kind === "turn" ? wire.event : wire;
      if (e.kind === "folder" && e.id === "written") {
        if (gen || queued.length !== 2 || fenced || e.entries !== null) return block("Unexpected save fence");
        fenced = true;
        return saved.resolve();
      }
      if (e.kind === "storage" && e.unsaved) return block("Draft save failed");
      if (e.kind === "ready") {
        if (!joined || ready || e.unsaved || !validDrafts(e.drafts)) return block("Unexpected Ready");
        ready = true;
      } else if (e.kind === "resumed") {
        if (!ready || !gen || restored === gen || !same(e.key, keys[gen-1])) return block("Unexpected Resumed");
        const r = e.restore, i = gen - 1;
        if (!keys[i] || !same(e.resume, { id: keys[i].id, through: 3, approval: { step: 1, request: 1 }, approvalsForTurn: false, steering: null })
          || !same(r?.input, input(keys[i], i)) || !same(r.queue, queued.slice(i)) || r.followUp !== draft
          || r.steering !== null || !Number.isInteger(r.elapsedMs) || r.elapsedMs < 0) {
          return block("Restored review, prompt or queue changed");
        }
        restored = gen;
      } else if (e.step !== undefined || ["update", "answer", "failed", "stopped", "steered", "steerRejected"].includes(e.kind)) {
        const expected = gen && replay < 3 ? keys[gen-1] : keys.at(-1);
        if (wire.kind !== "turn" || !same(wire.key, expected)) return block("Unexpected turn identity");
        if (gen && replay < 3) {
          if (restored !== gen || !same(e, events[gen-1][replay])) return block("Unexpected replay");
          if (++replay === 3) completed++;
          return client.send(frame);
        }
        const i = keys.length - 1, turn = events[i];
        const kinds = i ? ["update", "toolStarted", "permission", "permissionResolved", "output", "answer"]
          : ["update", "toolStarted", "permission", "permissionResolved", "started", "output", "answer"];
        if (!keys[i] || e.id !== keys[i].id || e.kind !== kinds[turn.length] || (e.step !== undefined && e.step !== 1)
          || (turn.length >= 3 && (!decisions[i] || !gen))) return block("Unexpected tool or outcome");
        if (e.kind === "permission" && (e.request !== 1 || e.action !== "files.read"
          || e.target !== ranges[i].path || e.automatic)) return block("Unexpected Read scope");
        if (e.kind === "output" && (e.outcome !== (i ? "declined" : "completed")
          || (!i && !e.text.includes(secrets[0])))) return block("Unexpected Read result");
        if (e.kind === "answer" && (e.partial !== false || !e.text.trim() || (!i && !e.text.includes(secrets[0])))) {
          return block("Missing final answer or approved line");
        }
        turn.push(e);
      }
      client.send(frame);
    });
  });
  return {
    guard, events, permit(value) { permit = value; },
    async saved() {
      const timer = setTimeout(() => block("No save fence"), 15_000);
      try { await guard(saved.promise); } finally { clearTimeout(timer); }
    },
    finish() {
      if (failure) throw failure;
      assert.ok(restored === 2 && completed === 2 && connections === 3 && keys.length === 2);
      assert.deepEqual(events.map(turn => turn.length), [7, 6]);
      assert.deepEqual(decisions, ["once", "deny"]);
    },
  };
}

test("reload after a queued submission recovers the pending tail" + (config.model ? " on " + config.model : ""), { timeout: 1_400_000 }, async t => {
  const model = config.model ?? await discoverLiveModel((await liveSession(t)).launch);
  const prompts = ranges.map(range => readPrompt(model, range,
    "Return just that line without the line number. If access is declined, reply only DENIED. Do not retry or use another tool."));
  const { profile, launch } = await liveSession(t);
  const project = { id: "demo", name: "Runvil", path: toNamespacedPath(join(profile, "Runvil")) };
  const secrets = names.map(() => "RIVER-" + randomBytes(6).toString("hex"));
  await mkdir(project.path);
  for (const [i, name] of names.entries()) await writeFile(join(project.path, name), secrets[i]);
  await mkdir(join(profile, "state"));
  const item = { id: randomUUID(), project: project.id, text: prompts[0], title: "Review check", model, effort: null, plugins: null, pinned: false };
  const path = join(profile, "state", "drafts.json");
  await writeFile(path, JSON.stringify(savedState({ projects: [project], items: [item], selected: 0 })));
  const { page, close } = await launch();
  const gate = await intercept(page, project, secrets, item, model, prompts);
  await page.setViewportSize({ width: 1121, height: 758 });
  await gate.guard(page.reload());
  await gate.guard(page.getByRole("button", { name: item.title, exact: true }).click());
  const editor = page.locator("#prompt"), rows = page.locator("#transcript article");
  const card = page.getByRole("region", { name: "Permission requested · Read", exact: true });
  const queue = page.getByRole("region", { name: "Queued messages" });
  const resume = queue.getByRole("button", { name: "Resume", exact: true });
  const selected = async () => {
    assert.ok(await page.locator("#model-name").textContent() === model, "Unexpected model");
    assert.equal(await page.locator("#project-name").textContent(), project.name);
  };
  const check = async (i, count = i+1) => {
    await gate.guard(card.waitFor());
    await selected();
    assert.equal(await rows.count(), count);
    assert.equal(await card.count(), 1);
    assert.equal(await card.locator("dd").nth(1).textContent(), ranges[i].path);
    await card.getByText("files.read", { exact: true }).waitFor();
    assert.equal(await card.locator("dd").last().textContent(), "1");
    assert.ok(await card.getByRole("button", { name: "Allow once", exact: true }).isEnabled());
  };
  for (const i of [0, 1]) {
    await selected();
    assert.equal(await editor.inputValue(), i ? draft : prompts[0]);
    gate.permit("ask");
    await gate.guard((i ? resume : page.getByRole("button", { name: "Send", exact: true })).click());
    await gate.guard(rows.nth(i).waitFor());
    await gate.guard(waitForTurn(page, gate.events[i], 0));
    await check(i);
    if (!i) {
      await editor.fill(blank);
      assert.ok(await page.locator("#queue").isHidden());
      await editor.press("Control+Enter");
      assert.equal(await editor.inputValue(), blank);
      assert.ok(await queue.isHidden());
      await check(i);
      await editor.fill(prompts[1]);
      await editor.press("Control+Enter");
      await editor.fill(tail);
      await editor.press("Control+Enter");
      await editor.fill(draft);
      await gate.saved();
    }
    await gate.guard(page.reload());
    await check(i);
    await queue.getByText("Queue paused", { exact: true }).waitFor();
    assert.deepEqual(await queue.locator("li > span").allTextContents(), [prompts[1], tail].slice(i));
    assert.ok(await resume.isDisabled());
    process.stderr.write("[live] Restored the approval, remaining queue and unsent draft.\n");
    assert.equal(await editor.inputValue(), draft);
    gate.permit(i ? "deny" : "once");
    await gate.guard(card.getByRole("button", { name: i ? "Deny" : "Allow once", exact: true }).click());
    await gate.guard(waitForTurn(page, gate.events[i], 1));
    const answer = await rows.last().locator(".answer").innerText();
    assert.ok(answer.trim() && !answer.includes(secrets[1]) && (i || answer.includes(secrets[0])));
    assert.equal(await card.count(), 0);
    assert.equal(await editor.inputValue(), draft);
    assert.ok(await resume.isEnabled());
    process.stderr.write(i ? "[live] One denial without dispatch.\n" : "[live] One approved line returned.\n");
  }
  await close(true);
  gate.finish();
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(saved.items, []);
  assert.equal(saved.selected, null);
});
