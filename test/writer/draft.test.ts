import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { replaceActiveBeat } from "../../src/workflow/draft.js";

test("creates and verifies the active beat's canonical Obsidian callout", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await replaceActiveBeat(root, target, 0, "Mara stepped into the observatory.", {
    location: "Observatory",
    time: "07:15",
  });
  assert.equal(
    await readFile(target, "utf8"),
    "> [!tip] Observatory, 07:15\n\nMara stepped into the observatory.\n",
  );
});

test("writes and verifies a project-configured callout grammar", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await replaceActiveBeat(
    root,
    target,
    0,
    "Mara stepped into the observatory.",
    { location: "Observatory", time: "07:15" },
    null,
    { type: "scene", separator: " -> " },
  );
  assert.equal(
    await readFile(target, "utf8"),
    "> [!scene] Observatory -> 07:15\n\nMara stepped into the observatory.\n",
  );
});

test("replaces only the active beat and preserves an earlier checkpoint", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await writeFile(target, "> [!tip] Observatory, 07:15\n\nEarlier prose.\n");
  await replaceActiveBeat(root, target, 1, "Later prose.", {
    location: "Great Hall",
    time: "08:00",
  });
  await replaceActiveBeat(root, target, 1, "Revised later prose.", {
    location: "Great Hall",
    time: "08:00",
  });
  const result = await readFile(target, "utf8");
  assert.match(result, /> \[!tip\] Observatory, 07:15/);
  assert.match(result, /Earlier prose\./);
  assert.match(result, /> \[!tip\] Great Hall, 08:00/);
  assert.match(result, /Revised later prose\./);
  assert.doesNotMatch(result, /\nLater prose\./);
});

test("refuses callout injection, invalid callout fields, and later beat mutation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await assert.rejects(
    () =>
      replaceActiveBeat(root, target, 0, "> [!tip] Observatory, 07:15", {
        location: "Observatory",
        time: "07:15",
      }),
    /prose only/,
  );
  await assert.rejects(
    () => replaceActiveBeat(root, target, 0, "Prose.", { location: "City\nHall", time: "07:15" }),
    /location/,
  );
  await assert.rejects(
    () => replaceActiveBeat(root, target, 0, "Prose.", { location: "City, Hall", time: "07:15" }),
    /configured separator/,
  );
  await assert.rejects(
    () => replaceActiveBeat(root, target, 0, "Prose.", { location: "City Hall", time: "7:15" }),
    /24-hour HH:MM/,
  );
  await writeFile(
    target,
    "> [!tip] Observatory, 07:15\n\nOne.\n\n> [!tip] Great Hall, 08:00\n\nTwo.\n",
  );
  await assert.rejects(
    () =>
      replaceActiveBeat(root, target, 0, "Rewrite.", {
        location: "Observatory",
        time: "07:15",
      }),
    /Beat 2 already exists/,
  );
});

test("creates missing in-project parent directories for a new manuscript", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Scenes", "Arc One", "Chapter-01.md");
  await replaceActiveBeat(root, target, 0, "The first line exists now.", {
    location: "Station",
    time: "06:00",
  });
  assert.match(await readFile(target, "utf8"), /The first line exists now\./);
});

test("initializes a missing manuscript from a project template exactly once", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const template = path.join(root, ".pi", "templates", "chapter.md");
  const target = path.join(root, "Scenes", "Chapter-01.md");
  await mkdir(path.dirname(template), { recursive: true });
  await writeFile(
    template,
    "---\ntitle: null\ncharacters: []\nstatus: draft\n---\n\n# {{ title }}\n",
  );
  await replaceActiveBeat(
    root,
    target,
    0,
    "The first line exists now.",
    { location: "Station", time: "06:00" },
    ".pi/templates/chapter.md",
  );
  await writeFile(template, "THIS MUST NOT REPLACE AN EXISTING MANUSCRIPT\n");
  await replaceActiveBeat(
    root,
    target,
    0,
    "The revised first line.",
    { location: "Station", time: "06:00" },
    ".pi/templates/chapter.md",
  );
  assert.equal(
    await readFile(target, "utf8"),
    "---\ntitle: null\ncharacters: []\nstatus: draft\n---\n\n# {{ title }}\n\n> [!tip] Station, 06:00\n\nThe revised first line.",
  );
});

test("rejects a missing or escaping manuscript template", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Scenes", "Chapter-01.md");
  await assert.rejects(
    () =>
      replaceActiveBeat(
        root,
        target,
        0,
        "Prose.",
        { location: "Station", time: "06:00" },
        ".pi/templates/missing.md",
      ),
    /Configured manuscript template does not exist/,
  );
  await assert.rejects(
    () =>
      replaceActiveBeat(
        root,
        target,
        0,
        "Prose.",
        { location: "Station", time: "06:00" },
        "../outside.md",
      ),
    /template must stay within the project directory/,
  );
});

test("refuses to create a manuscript outside the project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const outside = path.resolve(root, "..", `${path.basename(root)}-outside.md`);
  await assert.rejects(
    () =>
      replaceActiveBeat(root, outside, 0, "Escaping prose.", {
        location: "Station",
        time: "06:00",
      }),
    /must stay within the project directory/,
  );
});
