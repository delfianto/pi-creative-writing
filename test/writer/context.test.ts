import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assembleContext } from "../../src/prompt/context.js";
import { defaultConfig } from "../../src/project/config.js";
import { digestText } from "../../src/timeline/model.js";
import { saveTimelineIndex } from "../../src/timeline/repository.js";

test("assembles only beat-linked lore and bounded local context", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, "Lore", "Characters"), { recursive: true });
  await mkdir(path.join(root, "Scenes"), { recursive: true });
  await mkdir(path.join(root, "Specs"), { recursive: true });
  const specPath = path.join(root, "Specs", "Chapter-01-v1-Spec.md");
  const target = path.join(root, "Scenes", "Chapter-01.md");
  await writeFile(
    specPath,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: Arrival (~100 words)\n\n[[Mara]] enters quietly.\n",
  );
  await writeFile(target, "Previous scene prose.");
  await writeFile(
    path.join(root, "Lore", "Characters", "Mara.md"),
    "# Mara\n\nShe hates thunderstorms.",
  );
  await writeFile(path.join(root, "Lore", "Characters", "Calder.md"), "# Calder\n\nNot relevant.");
  const snapshot = await assembleContext({
    root,
    config: defaultConfig,
    spec: { path: specPath, target, sealed: true },
    beatIndex: 0,
  });
  assert.match(snapshot.contract, /\[\[Mara\]\]/);
  assert.equal(snapshot.lore.length, 1);
  assert.equal(snapshot.lore[0].path, "Lore/Characters/Mara.md");
  assert.equal(snapshot.precedingProse, "Previous scene prose.");
  assert.equal(snapshot.activeProse, "");
});

test("adds only recent and contract-relevant timeline capsules", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await Promise.all([
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  const specPath = path.join(root, "Specs", "Chapter-03-v1-Spec.md");
  const target = path.join(root, "Scenes", "3.md");
  await writeFile(
    specPath,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/3.md\n---\n\n### Beat 1: Return (~100 words)\n\n[[Mara]] returns.\n",
  );
  await writeFile(target, "Current.");
  const capsule = (source: string, order: number, summary: string, entities: string[]) => ({
    source,
    digest: digestText(summary),
    title: source,
    narrativeOrder: order,
    label: source,
    storyTime: null,
    locations: [],
    pov: [],
    summary,
    changes: [],
    threads: { opened: [], advanced: [], resolved: [] },
    entities,
    warnings: [],
    segments: [],
    updatedAt: new Date().toISOString(),
  });
  await saveTimelineIndex(root, defaultConfig, {
    version: 1,
    extractionVersion: 1,
    timeline: "Timeline.md",
    updatedAt: new Date().toISOString(),
    entries: [
      capsule("Scenes/1.md", 1, "Mara hid the key.", ["Mara"]),
      capsule("Scenes/2.md", 2, "The gate closed.", []),
      capsule("Scenes/3.md", 3, "Future current chapter detail.", ["Mara"]),
    ],
  });
  const snapshot = await assembleContext({
    root,
    config: { ...defaultConfig, context: { ...defaultConfig.context, recentScenes: 1 } },
    spec: { path: specPath, target, sealed: true },
    beatIndex: 0,
  });
  assert.match(snapshot.continuity, /Mara hid the key/);
  assert.match(snapshot.continuity, /The gate closed/);
  assert.doesNotMatch(snapshot.continuity, /Future current chapter detail/);
  assert.equal(snapshot.sources.includes("Timeline.md"), true);
});
