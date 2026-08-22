import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { replaceActiveBeat } from "../../src/workflow/draft.js";

test("creates and verifies the active beat's canonical Obsidian callout", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await replaceActiveBeat(target, 0, "Mara stepped into the observatory.", {
    location: "Observatory",
    time: "07:15",
  });
  assert.equal(
    await readFile(target, "utf8"),
    "> [!tip] Beat 1 — Observatory, 07:15\n\nMara stepped into the observatory.\n",
  );
});

test("replaces only the active beat and preserves an earlier checkpoint", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await writeFile(target, "> [!tip] Beat 1 — Observatory, 07:15\n\nEarlier prose.\n");
  await replaceActiveBeat(target, 1, "Later prose.", {
    location: "Great Hall",
    time: "08:00",
  });
  await replaceActiveBeat(target, 1, "Revised later prose.", {
    location: "Great Hall",
    time: "08:00",
  });
  const result = await readFile(target, "utf8");
  assert.match(result, /> \[!tip\] Beat 1 — Observatory, 07:15/);
  assert.match(result, /Earlier prose\./);
  assert.match(result, /> \[!tip\] Beat 2 — Great Hall, 08:00/);
  assert.match(result, /Revised later prose\./);
  assert.doesNotMatch(result, /\nLater prose\./);
});

test("refuses callout injection, invalid callout fields, and later beat mutation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await assert.rejects(
    () =>
      replaceActiveBeat(target, 0, "> [!tip] Beat 1 — Observatory, 07:15", {
        location: "Observatory",
        time: "07:15",
      }),
    /prose only/,
  );
  await assert.rejects(
    () => replaceActiveBeat(target, 0, "Prose.", { location: "City, Hall", time: "7:15" }),
    /location/,
  );
  await assert.rejects(
    () => replaceActiveBeat(target, 0, "Prose.", { location: "City Hall", time: "7:15" }),
    /24-hour HH:MM/,
  );
  await writeFile(
    target,
    "> [!tip] Beat 1 — Observatory, 07:15\n\nOne.\n\n> [!tip] Beat 2 — Great Hall, 08:00\n\nTwo.\n",
  );
  await assert.rejects(
    () =>
      replaceActiveBeat(target, 0, "Rewrite.", {
        location: "Observatory",
        time: "07:15",
      }),
    /Beat 2 already exists/,
  );
});
