import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { replaceActiveBeat } from "../../.pi/extensions/writer/src/draft.js";

test("creates and verifies the active beat's canonical marker pair", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  const target = path.join(root, "Chapter-01.md");
  await replaceActiveBeat(target, 0, "Mara stepped into the observatory.");
  assert.equal(
    await readFile(target, "utf8"),
    "<!-- story-spec:beat=1:start -->\nMara stepped into the observatory.\n<!-- story-spec:beat=1:end -->\n",
  );
});

test("replaces only the active beat and preserves an earlier checkpoint", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  const target = path.join(root, "Chapter-01.md");
  await writeFile(
    target,
    "<!-- story-spec:beat=1:start -->\nEarlier prose.\n<!-- story-spec:beat=1:end -->\n",
  );
  await replaceActiveBeat(target, 1, "Later prose.");
  await replaceActiveBeat(target, 1, "Revised later prose.");
  const result = await readFile(target, "utf8");
  assert.match(result, /Earlier prose\./);
  assert.match(result, /Revised later prose\./);
  assert.doesNotMatch(result, /Later prose\./);
});

test("refuses marker injection and later beat mutation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  const target = path.join(root, "Chapter-01.md");
  await assert.rejects(
    () => replaceActiveBeat(target, 0, "<!-- story-spec:beat=1:start -->"),
    /prose only/,
  );
  await writeFile(
    target,
    "<!-- story-spec:beat=1:start -->\nOne.\n<!-- story-spec:beat=1:end -->\n<!-- story-spec:beat=2:start -->\nTwo.\n<!-- story-spec:beat=2:end -->\n",
  );
  await assert.rejects(() => replaceActiveBeat(target, 0, "Rewrite."), /Beat 2 already exists/);
});
