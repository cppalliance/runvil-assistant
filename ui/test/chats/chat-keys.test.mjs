import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("pin, rename and mark chats from the keyboard without disturbing the editor", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  const pinned = page.getByRole("list", { name: "Pinned chats" });
  const row = name => page.getByRole("button", { name, exact: true });
  await prompt.press("Control+Alt+p");
  assert.equal(await page.locator(".chat").count(), 0);
  await prompt.click();
  await prompt.pressSequentially("pru");
  assert.equal(await prompt.inputValue(), "pru");
  await prompt.press("Control+Shift+u");
  assert.equal(await row("pru").getAttribute("aria-description"), null);
  await prompt.press("Control+n");
  await prompt.fill("Main chat");
  await chooseModel(page);
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await prompt.press("Control+Shift+u");
  assert.equal(await row("Main chat").getAttribute("aria-description"), null);
  fixture.finish(" reply");
  await page.getByText("Hello reply", { exact: true }).waitFor();

  await prompt.fill("Do not change my selection");
  await prompt.evaluate(node => node.setSelectionRange(3, 6));
  const checkSelection = async () => {
    assert.deepEqual(await prompt.evaluate(node => [
      node === document.activeElement, node.value, node.selectionStart, node.selectionEnd,
    ]), [true, "Do not change my selection", 3, 6]);
  };
  await page.keyboard.press("Control+Alt+p");
  await pinned.getByText("Main chat", { exact: true }).waitFor();
  await checkSelection();
  await page.keyboard.press("Control+Shift+u");
  await page.keyboard.press("Control+Shift+u");
  assert.equal(await row("Main chat").getAttribute("aria-description"), "Unread");
  await checkSelection();
  await page.keyboard.press("Control+Alt+p");
  assert.ok(await pinned.isHidden());
  await checkSelection();

  await row("pru").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).press("p");
  await pinned.getByText("pru", { exact: true }).waitFor();
  await row("pru").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin" }).press("r");
  const title = page.getByRole("textbox", { name: "Chat title" });
  assert.equal(await title.inputValue(), "pru");
  await title.press("Control+Alt+p");
  assert.equal(await pinned.locator("li").count(), 1);
  await title.fill("Renamed draft");
  await title.press("Enter");
  await pinned.getByText("Renamed draft").waitFor();
  await row("Renamed draft").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin" }).press("p");
  assert.ok(await pinned.isHidden());
  assert.equal(await prompt.inputValue(), "Do not change my selection");
  assert.equal(await row("Main chat").getAttribute("aria-description"), "Unread");
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
