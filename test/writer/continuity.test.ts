import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig } from "../../src/project/config.js";
import { auditTimeline } from "../../src/timeline/audit.js";
import { recordBeatContinuity } from "../../src/timeline/continuity.js";
import { loadTimelineIndex } from "../../src/timeline/repository.js";
import { hasCurrentContinuity } from "../../src/timeline/retrieval.js";

test("records canonical beat continuity idempotently and invalidates it when prose changes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-continuity-"));
  await Promise.all([
    mkdir(path.join(root, ".pi")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  const target = path.join(root, "Scenes", "1.md");
  await writeFile(target, "> [!tip] Beat 1 — North Gate, 08:30\n\nMara finds the signal.\n");
  const input = {
    chapterSummary: "Mara discovers a false signal at the north gate.",
    summary: "Mara finds evidence that the signal was falsified.",
    changes: ["Mara knows the signal is false"],
    threads: { opened: ["Who forged the signal?"], advanced: [], resolved: [] },
    entities: ["Mara", "North Gate"],
    warnings: [],
  };
  await recordBeatContinuity({ root, config: defaultConfig, target, beatIndex: 0, input });
  await recordBeatContinuity({ root, config: defaultConfig, target, beatIndex: 0, input });
  const index = await loadTimelineIndex(root, defaultConfig);
  assert.equal(index.entries.length, 1);
  assert.equal(index.entries[0].segments.length, 1);
  assert.equal(index.entries[0].segments[0].storyTime, "08:30");
  assert.equal(typeof index.entries[0].segments[0].digest, "string");
  assert.equal(await hasCurrentContinuity(root, defaultConfig, target, 1), true);
  await writeFile(target, "> [!tip] Beat 1 — North Gate, 08:30\n\nChanged prose.\n");
  assert.equal(await hasCurrentContinuity(root, defaultConfig, target, 1), false);
});

test("recording a later beat cannot hide a stale earlier beat capsule", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-continuity-"));
  await Promise.all([
    mkdir(path.join(root, ".pi")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  const target = path.join(root, "Scenes", "1.md");
  await writeFile(target, "> [!tip] Beat 1 — Gate, 08:00\n\nOriginal first beat.\n");
  const input = {
    chapterSummary: "Summary",
    summary: "Beat summary",
    changes: [],
    threads: { opened: [], advanced: [], resolved: [] },
    entities: [],
    warnings: [],
  };
  await recordBeatContinuity({ root, config: defaultConfig, target, beatIndex: 0, input });
  await writeFile(
    target,
    "> [!tip] Beat 1 — Gate, 08:00\n\nChanged first beat.\n\n> [!tip] Beat 2 — Yard, 09:00\n\nSecond beat.\n",
  );
  await recordBeatContinuity({ root, config: defaultConfig, target, beatIndex: 1, input });
  assert.equal(await hasCurrentContinuity(root, defaultConfig, target, 2), false);
  assert.equal(
    (await auditTimeline(root, defaultConfig)).stale.includes("Scenes/1.md#Beat 1"),
    true,
  );
});
