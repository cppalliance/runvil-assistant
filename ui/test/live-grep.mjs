import assert from "node:assert/strict";

export async function grepCheck({ page, secret, send, approve, answer }) {
  const sample = "Before the marker\n".repeat(2200) + "orchard " + secret + "\n"
    + "After the marker\n".repeat(2200);
  await page.locator("#source").setInputFiles({
    name: "sample.txt", mimeType: "text/plain", buffer: Buffer.from(sample),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  await send('Call Grep exactly once with {"path":"/sample.txt","pattern":"orchard","output_mode":"content"}. '
    + "Use no other tools. Reply only with the value after orchard on the matching line.");

  const log = page.getByRole("log");
  const card = log.getByRole("region", { name: "Content search approval" });
  await card.getByText("orchard", { exact: true }).waitFor();
  await card.getByText(/Grep · In-memory file only · \/sample\.txt.*output_mode="content"/).waitFor();
  await card.getByText(/Only this temporary file.*sent to the model/).waitFor();
  assert.ok(!(await log.textContent()).includes(secret), "The value appeared before approval");
  await approve();
  const text = await answer();
  assert.ok(text.includes(secret), "The answer missed the matching value");

  await log.getByText(/^Worked for /).click();
  await log.getByText("Searched files", { exact: true }).click();
  await log.getByText("Grep · orchard in /sample.txt", { exact: true }).click();
  const output = await log.locator(".output pre:visible").textContent();
  assert.ok(output.includes("2201:orchard " + secret), "The matching row was missing from the result");
  assert.ok(!output.includes("the marker"), "Grep returned unrelated rows");
}
