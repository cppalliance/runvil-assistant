import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

for (const scenario of ["pending approval", "two lost writes", "completed reply", "stale turn"]) {
  test("Stop across reconnect with " + scenario, {
    skip: process.platform !== "win32", timeout: 45000,
  }, async t => {
    const { fixture, launch } = await session(t);
    const desktop = await launch();
    const { page } = desktop;
    const late = scenario === "completed reply";
    const stale = scenario === "stale turn";
    const twice = scenario === "two lost writes";
    const reloadManual = scenario === "pending approval";
    const asks = [], stops = [], decisions = [], started = [], recoveries = [], resumes = [];
    let withheld = false;
    await page.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      const drop = () => Promise.all([client.close(), server.close()]);
      let joining = false;
      client.onMessage(frame => {
        const command = JSON.parse(frame);
        if (command.recover?.length) {
          joining = true;
          recoveries.push(...command.recover.map(item => item.key));
          if (stale) {
            // An expired key yields a genuine unavailable per-turn snapshot.
            return server.send(JSON.stringify({ ...command, recover: command.recover.map(item => ({ ...item, key: { ...item.key, id: "expired" } })) }));
          }
        }
        if (command.kind === "ask") asks.push({ thread: command.thread, id: command.id });
        if (command.kind === "askQueued") asks.push({ thread: command.input.thread, id: command.input.id });
        // Only the manual submission can carry the existing paused row.
        if (reloadManual && asks.length === 2 && command.kind === "rememberFollowUp") return;
        if (command.kind === "decide") decisions.push(command);
        if (command.kind === "stop") {
          stops.push(command.key);
          if (late && stops.length === 1) {
            // The model wins the race. Drop the socket only after Rust commits the answer.
            fixture.finish(" finished before reconnect");
            return;
          }
          if (stops.length <= (twice ? 2 : 1)) return drop();
        }
        server.send(frame);
      });
      server.onMessage(frame => {
        const wire = JSON.parse(frame);
        const event = wire.kind === "turn" ? wire.event : wire;
        if (event.kind === "resumed" && joining) {
          resumes.push(event.resume);
          if (stale) {
            event.key = asks[0];
            frame = JSON.stringify(wire);
          }
        }
        if (event.kind === "started") started.push(event.step);
        if (event.kind === "answer" && late && !withheld) {
          withheld = true;
          return drop();
        }
        client.send(frame);
      });
    });
    await page.reload();
    await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
    await chooseModel(page);
    const prompt = page.getByRole("textbox", { name: "Message" });
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    const card = page.getByRole("region", { name: "Permission requested · Read" });
    const queue = page.getByRole("region", { name: "Queued messages" });
    const answer = page.locator(".answer").last();
    if (!late) fixture.requestCommands({ path: "/never-run.txt" });
    await prompt.fill("Original turn");
    await prompt.press("Enter");
    if (late) await answer.getByText("Hello", { exact: true }).waitFor();
    else await card.getByText("/never-run.txt", { exact: true }).waitFor();
    await prompt.fill("Still queued");
    await prompt.press("Control+Enter");
    await prompt.fill("Separate draft");
    // Losing optional storage cannot strand a same-window cancellation.
    if (twice) await page.evaluate(() => {
      Object.defineProperty(window, "sessionStorage", {
        get() { throw new DOMException("Storage blocked", "SecurityError"); },
      });
    });
    await stop.click();

    // A second loss must not start a reconnect loop or disable manual Stop.
    if (twice) {
      await card.getByText("/never-run.txt", { exact: true }).waitFor();
      assert.deepEqual(stops, [asks[0], asks[0]]);
      assert.equal(resumes.length, 2);
      assert.ok(await stop.isEnabled());
      await stop.click();
    }
    await page.getByRole("button", { name: "Send", exact: true }).waitFor();
    if (late) {
      assert.ok(withheld);
      await answer.getByText("Hello finished before reconnect", { exact: true }).waitFor();
      assert.equal(await page.getByText("Stopped", { exact: true }).count(), 0);
    } else if (stale) {
      assert.deepEqual(resumes, [null]);
      await page.getByText("Connection lost. The request may have completed.", { exact: true }).waitFor();
    } else {
      await page.getByText("Stopped", { exact: true }).waitFor();
      assert.ok(resumes.every(resume => resume?.approval?.step === 1 && resume.approval.request === 1));
    }
    assert.equal(await card.count(), 0);
    assert.equal(await prompt.inputValue(), "Separate draft");
    await queue.getByText("Still queued", { exact: true }).waitFor();
    assert.ok(await queue.getByRole("button", { name: "Resume" }).isEnabled());
    assert.deepEqual(recoveries, twice ? [asks[0], asks[0]] : [asks[0]]);
    assert.equal(asks.length, 1);
    assert.equal(fixture.exchanges.length, 1);
    const expected = Array(late || stale ? 1 : twice ? 3 : 2).fill(asks[0]);
    assert.deepEqual(stops, expected);

    if (!stale) {
      // A fresh approval fences all earlier writes and cannot inherit cancellation.
      fixture.requestCommands({ path: "/next-turn.txt" });
      await prompt.press("Enter");
      await card.getByText("/next-turn.txt", { exact: true }).waitFor();
      assert.equal(asks.length, 2);
      assert.notEqual(asks[1].id, asks[0].id);
      assert.deepEqual(stops, expected);
      if (reloadManual) {
        await page.reload();
        await card.getByText("/next-turn.txt", { exact: true }).waitFor();
        await queue.getByText("Queue paused", { exact: true }).waitFor();
        assert.deepEqual(await queue.locator("li > span").allTextContents(), ["Still queued"]);
        assert.equal(await prompt.inputValue(), "");
        assert.deepEqual(recoveries, asks);
        assert.doesNotMatch(JSON.stringify(fixture.exchanges[1].messages), /Still queued/);
      }
      await stop.click();
      await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
      assert.deepEqual(stops, [...expected, asks[1]]);
      assert.equal(fixture.exchanges.length, 2);
    }
    assert.deepEqual(decisions, []);
    assert.deepEqual(started, []);
    await desktop.close(true);
  });
}
