import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { defaultConfig } from "../../src/project/config.js";
import { loadSessionState, saveSessionState } from "../../src/project/session.js";
import { loadTimelineIndex, saveTimelineIndex } from "../../src/timeline/repository.js";
import { previewActiveSpecReset, resetActiveSpec } from "../../src/workflow/reset.js";
import { loadLedger } from "../../src/workflow/spec.js";

test("reset command makes no changes when confirmation is declined", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-reset-cancel-"));
  await Promise.all([mkdir(path.join(root, "Scenes")), mkdir(path.join(root, "Specs"))]);
  const target = path.join(root, "Scenes", "1.md");
  const ledger = path.join(root, "Specs", "1.1-20-Exec.md");
  await Promise.all([
    writeFile(
      path.join(root, "Specs", "1.1-10-Spec.md"),
      "---\nstatus: sealed\nsealed: 2026-08-23\ntarget: Scenes/1.md\n---\n\n### Beat 1: Test (~10 words)\n",
    ),
    writeFile(ledger, "---\nspec: 1.1-10-Spec.md\n---\n\n## Beat 1: Test\n\n- Status: passed\n"),
    writeFile(target, "keep this attempt"),
    saveSessionState(root, { activeSpec: "Specs/1.1-10-Spec.md" }),
  ]);
  const environment = {
    ctx: {
      cwd: root,
      ui: {
        async confirm() {
          return false;
        },
        notify() {},
      },
    },
    pi: {},
    timelineBootstrap: {},
  } as unknown as WriterCommandEnvironment;

  await writerCommandRegistry.dispatch("reset", environment);
  assert.equal(await readFile(target, "utf8"), "keep this attempt");
  assert.deepEqual((await loadLedger(ledger)).states, ["passed"]);
});

test("resets an active spec without modifying its sealed contract", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-reset-"));
  await Promise.all([
    mkdir(path.join(root, ".pi")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  const specPath = path.join(root, "Specs", "2.1-10-Spec.md");
  const ledgerPath = path.join(root, "Specs", "2.1-20-Exec.md");
  const reviewPath = path.join(root, "Specs", "2.1-30-Gate.md");
  const targetPath = path.join(root, "Scenes", "2.md");
  const spec = `---
status: sealed
sealed: 2026-08-23
target: Scenes/2.md
---

### Beat 1: Arrival (~100 words)

**Acceptance Criteria:**

- Arrival happens.

### Beat 2: Choice (~100 words)

**Acceptance Criteria:**

- A choice is made.
`;
  const ledger = `---
spec: 2.1-10-Spec.md
target: Scenes/2.md
started: 2026-08-20T00:00:00.000Z
updated: 2026-08-21T00:00:00.000Z
status: complete
active_beat: null
---

## Beat 1: Arrival

- Status: passed
- Actual Words: 110

### Validation

- Result: pass
- Word Count: 110 / ~100

### Acceptance

- [x] Arrival happens.
  - Evidence: The gate opens.

### Evidence

- Old evidence.

### Notes

- Old notes.

## Beat 2: Choice

- Status: passed
- Actual Words: 95

### Acceptance

- [x] A choice is made.
  - Evidence: She stays.

### Evidence

- More old evidence.

## Final Verification

- [x] The chapter is complete.

### Evidence

- Whole chapter evidence.
`;
  await Promise.all([
    writeFile(specPath, spec),
    writeFile(ledgerPath, ledger),
    writeFile(reviewPath, "---\nstatus: resolved\n---\n\nold review\n"),
    writeFile(targetPath, "old model attempt"),
    saveSessionState(root, {
      activeSpec: "Specs/2.1-10-Spec.md",
      activePreset: "experimental-model",
      mode: "draft",
      executionScope: "all",
    }),
  ]);
  await saveTimelineIndex(root, defaultConfig, {
    version: 1,
    extractionVersion: 1,
    timeline: "Timeline.md",
    updatedAt: new Date(0).toISOString(),
    entries: [
      {
        source: "Scenes/1.md",
        digest: "one",
        title: "One",
        narrativeOrder: 1,
        label: "One",
        storyTime: null,
        locations: [],
        pov: [],
        summary: "Earlier chapter.",
        changes: [],
        threads: { opened: [], advanced: [], resolved: [] },
        entities: [],
        warnings: [],
        segments: [],
        updatedAt: new Date(0).toISOString(),
      },
      {
        source: "Scenes/2.md",
        digest: "two",
        title: "Two",
        narrativeOrder: 2,
        label: "Two",
        storyTime: null,
        locations: [],
        pov: [],
        summary: "Attempt being discarded.",
        changes: [],
        threads: { opened: [], advanced: [], resolved: [] },
        entities: [],
        warnings: [],
        segments: [],
        updatedAt: new Date(0).toISOString(),
      },
    ],
  });

  assert.deepEqual(await previewActiveSpecReset(root), {
    spec: "Specs/2.1-10-Spec.md",
    ledger: "Specs/2.1-20-Exec.md",
    target: "Scenes/2.md",
    review: "Specs/2.1-30-Gate.md",
  });
  const result = await resetActiveSpec(root);

  assert.equal(await readFile(specPath, "utf8"), spec);
  await assert.rejects(() => readFile(targetPath, "utf8"), { code: "ENOENT" });
  assert.match(await readFile(reviewPath, "utf8"), /^status: stale$/m);
  assert.deepEqual((await loadLedger(ledgerPath)).states, ["pending", "pending"]);
  const resetLedger = await readFile(ledgerPath, "utf8");
  assert.match(resetLedger, /^status: pending$/m);
  assert.match(resetLedger, /^active_beat: 1$/m);
  assert.doesNotMatch(resetLedger, /\[x\]|Old evidence|Old notes|Result: pass|Evidence: The/);
  assert.doesNotMatch(resetLedger, /^### (Evidence|Notes)\s*$/m);
  assert.equal((await loadTimelineIndex(root, defaultConfig)).entries[0]?.source, "Scenes/1.md");
  assert.equal((await loadTimelineIndex(root, defaultConfig)).entries.length, 1);
  assert.deepEqual(await loadSessionState(root), {
    activeSpec: "Specs/2.1-10-Spec.md",
    activePreset: "experimental-model",
    mode: "draft",
  });
  assert.deepEqual(result, {
    spec: "Specs/2.1-10-Spec.md",
    ledger: "Specs/2.1-20-Exec.md",
    target: "Scenes/2.md",
    review: "Specs/2.1-30-Gate.md",
    removedTarget: true,
    removedTimelineEntry: true,
    beatsReset: 2,
  });
});
