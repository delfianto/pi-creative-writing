import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { loadConfig } from "../../src/project/config.js";
import { loadSessionState } from "../../src/project/session.js";
import { recordBeatContinuity } from "../../src/timeline/continuity.js";
import { hasCurrentContinuity } from "../../src/timeline/retrieval.js";
import {
  applyPolish,
  cancelPolishTransaction,
  openPolishTransaction,
} from "../../src/workflow/polish.js";
import { resetRunLedger } from "../../src/workflow/spec.js";

const spec = `---
status: sealed
sealed: 2026-09-14
target: Scenes/1.md
---

### Beat 1: Arrival (~10 words)

**Acceptance Criteria:**

- Mara arrives.
- The arrival happens at the gate.

### Beat 2: Choice (~10 words)

**Acceptance Criteria:**

- Mara chooses.
`;

function ledger(status = "reviewing") {
  return `---
spec: 1.1-10-Spec.md
target: Scenes/1.md
status: ${status}
---

## Beat 1: Arrival

- Status: passed

### Validation

- Result: pass
- Word Count: 6 / ~10

### Acceptance

- [x] Mara arrives at the gate.
  - Evidence: Mara arrives quietly at the gate.

## Beat 2: Choice

- Status: passed

### Validation

- Result: pass
- Word Count: 6 / ~10

### Acceptance

- [x] Mara chooses.
  - Evidence: Mara chooses the left door.
`;
}

const manuscript = `> [!tip] Gate, 08:00

Mara arrives very quietly at the gate.

> [!tip] Hall, 08:05

Mara chooses the left door without hesitation.
`;

async function project(runStatus = "reviewing"): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-polish-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(path.join(root, ".pi", "writer.yaml"), "spec:\n  validator: .pi/validator.py\n"),
    writeFile(
      path.join(root, ".pi", "validator.py"),
      'import json\nprint(json.dumps({"ok": True, "status": "pass", "word_count": 6, "target_words": 10, "warnings": [], "errors": []}))\n',
    ),
    writeFile(path.join(root, "Specs", "1.1-10-Spec.md"), spec),
    writeFile(path.join(root, "Specs", "1.1-20-Exec.md"), ledger(runStatus)),
    writeFile(path.join(root, "Scenes", "1.md"), manuscript),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.1-10-Spec.md","mode":"draft"}\n',
    ),
  ]);
  return root;
}

function environment(root: string, messages: string[]): WriterCommandEnvironment {
  return {
    pi: {
      sendUserMessage(message: string) {
        messages.push(message);
      },
    },
    ctx: {
      cwd: root,
      ui: { notify() {}, setStatus() {}, setWidget() {} },
    },
    timelineBootstrap: {},
  } as unknown as WriterCommandEnvironment;
}

test("polish command uses its configured workflow prompt", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    'workflow_prompts:\n  polish: "Custom {{spec}} beat {{beat}}: {{instruction}}"\n',
  );
  const messages: string[] = [];
  await writerCommandRegistry.dispatch("polish 2 tighten the reply", environment(root, messages));
  assert.deepEqual(messages, ["Custom Specs/1.1-10-Spec.md beat 2: tighten the reply"]);
});

test("writer polish command opens and cancels a completed-beat transaction", async () => {
  const root = await project();
  const messages: string[] = [];
  await writerCommandRegistry.dispatch("polish 2 tighten the reply", environment(root, messages));
  assert.equal((await loadSessionState(root)).polish?.beat, 2);
  assert.match(messages[0], /Polish only completed Beat 2/);
  assert.match(messages[0], /writer_apply_polish/);
  await writerCommandRegistry.dispatch("polish cancel", environment(root, messages));
  assert.equal((await loadSessionState(root)).polish, undefined);
});

test("applies and records a mechanically validated completed-beat polish", async () => {
  const root = await project();
  const specBefore = await readFile(path.join(root, "Specs", "1.1-10-Spec.md"), "utf8");
  await openPolishTransaction(root, 1, "remove the weak intensifier");
  const result = await applyPolish(
    root,
    [{ oldText: "arrives very quietly", newText: "arrives quietly" }],
    "Removed an unnecessary intensifier.",
  );
  assert.equal(result.beat, 1);
  assert.equal(result.validation.ok, true);
  assert.equal(result.continuity, "not-indexed");
  const updated = await readFile(path.join(root, "Scenes", "1.md"), "utf8");
  assert.match(updated, /Mara arrives quietly at the gate/);
  assert.match(updated, /Mara chooses the left door without hesitation/);
  assert.equal(await readFile(path.join(root, "Specs", "1.1-10-Spec.md"), "utf8"), specBefore);
  const run = await readFile(path.join(root, "Specs", "1.1-20-Exec.md"), "utf8");
  assert.match(run, /## Polish Log/);
  assert.match(run, /Removed an unnecessary intensifier/);
  assert.match(run, /"old_text": "arrives very quietly"/);
  assert.match(run, /Mechanical Validation: pass/);
  assert.equal((await loadSessionState(root)).polish, undefined);
  await resetRunLedger(path.join(root, "Specs", "1.1-20-Exec.md"));
  assert.doesNotMatch(
    await readFile(path.join(root, "Specs", "1.1-20-Exec.md"), "utf8"),
    /Polish Log/,
  );
});

test("synchronizes current continuity hashes after continuity-neutral polish", async () => {
  const root = await project();
  const config = await loadConfig(root);
  await recordBeatContinuity({
    root,
    config,
    target: path.join(root, "Scenes", "1.md"),
    beatIndex: 0,
    input: {
      chapterSummary: "Mara arrives and later chooses a door.",
      summary: "Mara arrives at the gate.",
      changes: [],
      threads: { opened: [], advanced: [], resolved: [] },
      entities: ["Mara"],
      warnings: [],
    },
  });
  await openPolishTransaction(root, 1, "tighten the arrival");
  const result = await applyPolish(
    root,
    [{ oldText: "very quietly", newText: "quietly" }],
    "Tightened the arrival sentence without changing continuity.",
  );
  assert.equal(result.continuity, "updated");
  assert.equal(
    await hasCurrentContinuity(root, config, path.join(root, "Scenes", "1.md"), 1),
    true,
  );
});

test("permits finalized polish but rejects stale, cross-beat, and marker-changing edits", async () => {
  const finalized = await project("complete");
  await openPolishTransaction(finalized, 1, "change a word");
  await applyPolish(finalized, [{ oldText: "very quietly", newText: "quietly" }], "Tighten.");
  assert.equal((await loadSessionState(finalized)).correction?.beat, 1);
  assert.match(
    await readFile(path.join(finalized, "Specs/1.1-20-Exec.md"), "utf8"),
    /Status: validating/,
  );
  assert.match(await readFile(path.join(finalized, "Specs/1.1-40-Changes.md"), "utf8"), /"before"/);

  const stale = await project();
  await openPolishTransaction(stale, 1, "change a word");
  await writeFile(path.join(stale, "Scenes", "1.md"), `${manuscript}\nExternal change.\n`);
  await assert.rejects(
    () => applyPolish(stale, [{ oldText: "very quietly", newText: "quietly" }], "Tighten."),
    /manuscript changed/,
  );
  assert.equal(await cancelPolishTransaction(stale), true);

  const bounded = await project();
  await openPolishTransaction(bounded, 1, "change only Beat 1");
  await assert.rejects(
    () =>
      applyPolish(
        bounded,
        [{ oldText: "chooses the left door", newText: "chooses the right door" }],
        "Wrong beat.",
      ),
    /not found inside the selected beat/,
  );
  await assert.rejects(
    () =>
      applyPolish(
        bounded,
        [{ oldText: "arrives", newText: "> [!tip] Elsewhere, 09:00" }],
        "Marker injection.",
      ),
    /cannot add, remove, or change a beat callout/,
  );
});
