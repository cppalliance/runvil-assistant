import assert from "node:assert/strict";

export async function projectCheck({ page, secret, send, approve, answer }) {
  const path = "/project/note.txt";
  const prompt = "Call Read exactly once with " + JSON.stringify({ path, offset: 1, limit: 1 })
    + ". Use no other tools. Reply with only the value on that line, without its line number.";
  assert.ok(secret && !prompt.includes(secret));
  await send(prompt);

  const row = page.locator("#transcript article").last();
  const card = row.getByRole("region", { name: "File read approval", exact: true });
  assert.ok(await card.isVisible(), "Expected a file read approval");
  assert.equal(await card.locator("h2").textContent(), "Allow Runvil to read this file?");
  assert.equal(await card.locator("pre code").textContent(), path);
  assert.equal(await card.locator("p").textContent(),
    "Read · Project Runvil · Read-only · Offset 1 · Limit 1. The result will be sent to the model.");
  assert.ok(!(await row.textContent()).includes(secret), "The value appeared before approval");
  await approve();

  const text = await answer();
  await row.locator(".history > summary.activity").click();
  await row.getByText("Read a file", { exact: true }).click();
  await row.getByText("Read · " + path, { exact: true }).press("Enter");
  const output = row.locator(".output pre code");
  await output.waitFor();
  assert.ok((await output.textContent()).includes(secret), "Read did not return the fixture value");
  assert.ok(text.includes(secret), "The final answer omitted the fixture value");
}
