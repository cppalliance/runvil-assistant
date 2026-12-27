import assert from "node:assert/strict";

export async function shellCheck({ page, secret, send, approve, answer }) {
  const command = "head -n 1 /sample.txt";
  await page.locator("#source").setInputFiles({
    name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from(secret + "\n" + "filler\n".repeat(10000)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  await send("Call Shell exactly once with these arguments " + JSON.stringify({ command })
    + ". Use no other tools. Reply with only the first line printed by the command.");

  const turn = page.locator("article").last();
  const card = turn.getByRole("region", { name: "Command approval", exact: true });
  const script = card.locator("pre code");
  assert.ok(await script.isVisible(), "Expected a visible Shell command for approval");
  assert.equal(await script.textContent(), command);
  assert.match(await card.innerText(), /In-memory files only .*File copy \/sample\.txt/);
  await approve();
  const text = await answer();

  await turn.getByText(/^Worked for /).click();
  await turn.getByText("Ran a command", { exact: true }).click();
  await turn.getByText(/^Ran head -n 1 \/sample\.txt(?: in [1-9]\d*s)?$/).click();
  const result = turn.locator(".shell-result");
  await result.getByText("Exit code 0", { exact: true }).waitFor();
  assert.equal(await result.locator(".script pre code").textContent(), command);
  assert.equal(await result.locator(".output pre code:visible").textContent(), secret + "\n");
  assert.ok(text.includes(secret), "The final answer did not include the first line");
}
