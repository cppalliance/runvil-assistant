import assert from "node:assert/strict";

export async function denialCheck({ page, secret, send, deny, answer }) {
  await page.locator("#source").setInputFiles({
    name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from(secret + "\n" + "Sample row\n".repeat(6500)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  await send('Call Read exactly once with {"path":"/sample.txt","offset":1,"limit":1}. '
    + "Return the first line if successful. If access is declined, reply only DENIED. "
    + "Do not retry or use any other tool.");

  const log = page.getByRole("log");
  const card = log.getByRole("region", { name: "File read approval" });
  await card.getByText("/sample.txt", { exact: true }).waitFor();
  await card.getByText(/In-memory files only · Offset 1 · Limit 1/).waitFor();
  assert.ok(!(await log.textContent()).includes(secret), "The first line appeared before approval");
  await deny();
  const text = await answer();
  assert.ok(text.length > 0, "No answer after the declined tool result");
  assert.ok(!text.includes(secret), "The answer contained the denied line");
  await log.getByText(/^Worked for /).click();
  await log.getByText("Declined · /sample.txt", { exact: true }).click();
  await log.getByText("The user declined this file read.", { exact: true }).waitFor();
  assert.ok(!(await log.textContent()).includes(secret), "The denied line appeared in the transcript");
}
