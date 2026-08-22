import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig } from "../../src/project/config.js";
import { loadTimelineBootstrapManifest } from "../../src/timeline/bootstrap/checkpoint.js";
import {
  prepareTimelineBootstrap,
  prepareTimelineBootstrapResume,
  runTimelineBootstrap,
} from "../../src/timeline/bootstrap/service.js";
import {
  splitChapterSource,
  timelineBootstrapPreflight,
} from "../../src/timeline/bootstrap/splitter.js";
import { type TimelineAnalyzer } from "../../src/timeline/bootstrap/types.js";
import { discoverChapters } from "../../src/timeline/discovery.js";
import { loadTimelineIndex } from "../../src/timeline/repository.js";

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-timeline-init-"));
  await Promise.all([
    mkdir(path.join(root, ".pi")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  return root;
}

const analyzer: TimelineAnalyzer = async (request) => ({
  title: request.title,
  label: request.label,
  story_time: null,
  locations: [],
  pov: [],
  summary: `Summary for ${request.source}`,
  changes: [],
  threads: { opened: [], advanced: [], resolved: [] },
  entities: [],
  warnings: [],
  segments: [],
});

test("splits oversized chapters by canonical beats before generic chunks", () => {
  const source = [
    "> [!tip] Beat 1 — Hall, 08:00\n\n" + "a".repeat(30),
    "> [!tip] Beat 2 — Yard, 09:00\n\n" + "b".repeat(30),
  ].join("\n\n");
  const parts = splitChapterSource(source, 100);
  assert.deepEqual(
    parts.map((part) => part.label),
    ["Beat 1", "Beat 2"],
  );
  assert.equal(
    parts.every((part) => part.content.length <= 120),
    true,
  );
});

test("falls back to overlapping bounded chunks when a manuscript has no clean structure", () => {
  const parts = splitChapterSource("paragraph\n\n".repeat(80), 120);
  assert.equal(parts.length > 1, true);
  assert.equal(
    parts.every((part) => part.content.length <= 120),
    true,
  );
});

test("scene splitting preserves prose on both sides of separators", () => {
  const first = "First scene. ".repeat(10);
  const second = "Second scene. ".repeat(10);
  const parts = splitChapterSource(`${first}\n***\n${second}`, 150);
  assert.equal(
    parts.some((part) => part.content.includes("First scene")),
    true,
  );
  assert.equal(
    parts.some((part) => part.content.includes("Second scene")),
    true,
  );
});

test("initialization checkpoints every chapter and produces a resumable timeline", async () => {
  const root = await project();
  await Promise.all([
    writeFile(path.join(root, "Scenes", "1.md"), "# One\n\nArrival."),
    writeFile(path.join(root, "Scenes", "2.md"), "# Two\n\nDeparture."),
  ]);
  const chapters = await discoverChapters(root, defaultConfig);
  const preflight = timelineBootstrapPreflight(chapters);
  assert.equal(preflight.chapters, 2);
  assert.equal(preflight.estimatedPasses, 2);
  const prepared = await prepareTimelineBootstrap({
    root,
    config: defaultConfig,
    model: "test/model",
  });
  const completed = await runTimelineBootstrap({
    root,
    config: defaultConfig,
    manifest: prepared.manifest,
    analyzer,
  });
  assert.equal(completed.status, "complete");
  assert.equal(
    completed.chapters.every((chapter) => chapter.status === "complete"),
    true,
  );
  assert.equal((await loadTimelineIndex(root, defaultConfig)).entries.length, 2);
  assert.equal((await loadTimelineBootstrapManifest(root))?.status, "complete");
});

test("failed chapters are isolated and resume skips unchanged completed chapters", async () => {
  const root = await project();
  await Promise.all([
    writeFile(path.join(root, "Scenes", "1.md"), "First"),
    writeFile(path.join(root, "Scenes", "2.md"), "Second"),
  ]);
  const prepared = await prepareTimelineBootstrap({
    root,
    config: defaultConfig,
    model: "test/model",
  });
  let failed = false;
  const flaky: TimelineAnalyzer = async (request, signal) => {
    if (request.source.endsWith("2.md") && !failed) {
      failed = true;
      throw new Error("temporary failure");
    }
    return analyzer(request, signal);
  };
  const first = await runTimelineBootstrap({
    root,
    config: defaultConfig,
    manifest: prepared.manifest,
    analyzer: flaky,
  });
  assert.equal(first.status, "failed");
  assert.deepEqual(
    first.chapters.map((chapter) => chapter.status),
    ["complete", "failed"],
  );
  const resumed = await prepareTimelineBootstrapResume({
    root,
    config: defaultConfig,
    model: "test/model",
  });
  assert.deepEqual(
    resumed.chapters.map((chapter) => chapter.status),
    ["complete", "pending"],
  );
  const completed = await runTimelineBootstrap({
    root,
    config: defaultConfig,
    manifest: resumed,
    analyzer,
  });
  assert.equal(completed.status, "complete");
});
