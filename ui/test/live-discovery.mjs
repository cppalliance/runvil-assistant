import assert from "node:assert/strict";

export async function discoveryCheck({ page, secret, send, approve, answer, next }) {
  const prompt = 'First call ListDir once with {"target_directory":"/project"}. Wait for the listing.'
    + " Then call Read once with the discovered file's absolute path under /project/, offset 1 and limit 1."
    + " Use no other tools. Reply with only the value on that line, without its line number.";
  assert.ok(secret && !prompt.includes(secret));
  await send(prompt);

  const row = page.locator("#transcript article").last();
  const listing = row.getByRole("region", { name: "Directory listing approval", exact: true });
  assert.ok(await listing.isVisible(), "Expected a directory listing approval");
  assert.equal(await listing.locator("h2").textContent(), "Allow Runvil to list this directory?");
  assert.equal(await listing.locator("pre code").textContent(), "/project");
  assert.equal(await listing.locator("p").textContent(),
    "ListDir · Project Runvil · Include subfolders. File and folder names will be sent to the model.");
  await approve();
  await next();

  const read = row.getByRole("region", { name: "File read approval", exact: true });
  assert.ok(await read.isVisible(), "Expected a file read approval");
  assert.equal(await read.locator("h2").textContent(), "Allow Runvil to read this file?");
  const path = await read.locator("pre code").textContent();
  assert.match(path, /^\/project\/[^/\\\r\n]+$/u);
  assert.equal(await row.locator(".output pre code").textContent(), "/project/\n  - " + path.slice("/project/".length));
  assert.equal(await read.locator("p").textContent(),
    "Read · Project Runvil · Read-only · Offset 1 · Limit 1. The result will be sent to the model.");
  assert.ok(!(await row.textContent()).includes(secret), "The value appeared before read approval");
  await approve();

  const text = await answer();
  assert.ok(text.includes(secret), "The final answer omitted the fixture value");
}
