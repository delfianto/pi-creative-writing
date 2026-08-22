import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig } from "../../src/project/config.js";
import { auditTimeline } from "../../src/timeline/audit.js";
import { discoverChapters } from "../../src/timeline/discovery.js";
import {
  digestText,
  normalizeChapterAnalysis,
  type TimelineEntry,
} from "../../src/timeline/model.js";
import { renderTimeline } from "../../src/timeline/render.js";
import { loadTimelineIndex, saveTimelineIndex } from "../../src/timeline/repository.js";
import { selectTimelineContext } from "../../src/timeline/retrieval.js";

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-timeline-"));
  await Promise.all([
    mkdir(path.join(root, ".pi")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  return root;
}

function entry(source: string, digest: string, order: number, summary: string): TimelineEntry {
  return {
    source,
    digest,
    title: path.basename(source, ".md"),
    narrativeOrder: order,
    label: path.basename(source, ".md"),
    storyTime: null,
    locations: [],
    pov: [],
    summary,
    changes: [],
    threads: { opened: [], advanced: [], resolved: [] },
    entities: [],
    warnings: [],
    segments: [],
    updatedAt: new Date().toISOString(),
  };
}

test("discovers chapters in metadata then natural filename order and excludes the timeline", async () => {
  const root = await project();
  await Promise.all([
    writeFile(path.join(root, "Scenes", "10.md"), "# Ten\n\nLast."),
    writeFile(path.join(root, "Scenes", "2.md"), "---\nchapter: 2\n---\n# Two\n\nMiddle."),
    writeFile(path.join(root, "Scenes", "1.md"), "---\norder: 1\ntitle: First\n---\nStart."),
  ]);
  const config = {
    ...defaultConfig,
    continuity: { ...defaultConfig.continuity, timeline: "Scenes/Timeline.md" },
  };
  await writeFile(path.join(root, "Scenes", "Timeline.md"), "derived");
  const chapters = await discoverChapters(root, config);
  assert.deepEqual(
    chapters.map((chapter) => chapter.path),
    ["Scenes/1.md", "Scenes/2.md", "Scenes/10.md"],
  );
  assert.equal(chapters[0].title, "First");
});

test("normalizes untrusted analysis into bounded timeline data", () => {
  const result = normalizeChapterAnalysis(
    {
      title: "Chapter",
      story_time: "unknown",
      summary: "A compact summary.",
      changes: ["Changed"],
      threads: { opened: ["Door"], advanced: [], resolved: [] },
      entities: ["Mara"],
      warnings: [],
      segments: [{ label: "Beat 1", summary: "Arrival", threads: {} }],
    },
    "Fallback",
  );
  assert.equal(result.title, "Chapter");
  assert.equal(result.segments[0].label, "Beat 1");
  assert.deepEqual(result.threads.opened, ["Door"]);
  assert.throws(() => normalizeChapterAnalysis({ title: "Missing summary" }, "Fallback"));
});

test("persists Markdown plus a machine index and retrieves bounded relevant continuity", async () => {
  const root = await project();
  const firstSource = "Mara finds the signal.";
  const secondSource = "Calder crosses the gate.";
  await Promise.all([
    writeFile(path.join(root, "Scenes", "1.md"), firstSource),
    writeFile(path.join(root, "Scenes", "2.md"), secondSource),
  ]);
  const first = entry("Scenes/1.md", digestText(firstSource), 1, "Mara finds a false signal.");
  first.entities = ["Mara"];
  const second = entry("Scenes/2.md", digestText(secondSource), 2, "Calder crosses the gate.");
  await saveTimelineIndex(root, defaultConfig, {
    version: 1,
    extractionVersion: 1,
    timeline: defaultConfig.continuity.timeline,
    updatedAt: new Date().toISOString(),
    entries: [second, first],
  });
  const loaded = await loadTimelineIndex(root, defaultConfig);
  assert.deepEqual(
    loaded.entries.map((item) => item.narrativeOrder),
    [1, 2],
  );
  const markdown = await readFile(path.join(root, "Timeline.md"), "utf8");
  assert.match(markdown, /Derived continuity index/);
  assert.match(markdown, /Mara finds a false signal/);
  assert.equal(renderTimeline(loaded).includes("writer-source: Scenes/1.md"), true);
  const context = selectTimelineContext(loaded, {
    source: "Scenes/2.md",
    terms: ["Mara"],
    recent: 1,
    maxChars: 2_000,
  });
  assert.match(context, /Mara finds a false signal/);
  assert.doesNotMatch(context, /Calder crosses the gate/);
});

test("retrieval includes only completed prior beats from the active chapter", () => {
  const current = entry("Scenes/2.md", "digest", 2, "Full chapter summary with future facts.");
  current.segments = [
    {
      label: "Beat 1",
      storyTime: null,
      locations: [],
      pov: [],
      summary: "The key was hidden.",
      changes: [],
      threads: { opened: [], advanced: [], resolved: [] },
      entities: [],
      warnings: [],
    },
    {
      label: "Beat 2",
      storyTime: null,
      locations: [],
      pov: [],
      summary: "A future active-beat fact.",
      changes: [],
      threads: { opened: [], advanced: [], resolved: [] },
      entities: [],
      warnings: [],
    },
  ];
  const context = selectTimelineContext(
    {
      version: 1,
      extractionVersion: 1,
      timeline: "Timeline.md",
      updatedAt: new Date().toISOString(),
      entries: [current],
    },
    { source: "Scenes/2.md", beforeBeat: 2, recent: 1, maxChars: 2_000 },
  );
  assert.match(context, /Scenes\/2\.md \(prior beats only\)/);
  assert.match(context, /The key was hidden/);
  assert.doesNotMatch(context, /future active-beat fact/i);
  assert.doesNotMatch(context, /Full chapter summary/);
});

test("audits stale and unindexed chapters without treating uncertainty as canon", async () => {
  const root = await project();
  const pathname = path.join(root, "Scenes", "1.md");
  await writeFile(pathname, "Original");
  const item = entry("Scenes/1.md", digestText("Original"), 1, "Summary");
  item.warnings = ["Date is not established"];
  await saveTimelineIndex(root, defaultConfig, {
    version: 1,
    extractionVersion: 1,
    timeline: "Timeline.md",
    updatedAt: new Date().toISOString(),
    entries: [item],
  });
  await writeFile(pathname, "Changed");
  await writeFile(path.join(root, "Scenes", "2.md"), "New chapter");
  const audit = await auditTimeline(root, defaultConfig);
  assert.equal(audit.ok, false);
  assert.deepEqual(audit.stale, ["Scenes/1.md"]);
  assert.equal(
    audit.warnings.some((warning) => warning.includes("not indexed")),
    true,
  );
  assert.equal(
    audit.warnings.some((warning) => warning.includes("Date is not established")),
    true,
  );
});
