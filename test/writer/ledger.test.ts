import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  allAcceptanceCriteriaMet,
  hasPassingValidation,
  invalidateBeatVerification,
  loadBeatTargetWords,
  loadLedger,
  loadSpec,
  recordCriterionEvidence,
  recordBeatValidation,
  transitionLedgerBeat,
} from "../../src/workflow/spec.js";

const ledger = `---
spec: 1.1-10-Spec.md
target: Scenes/Chapter-01.md
status: pending
---

# Execution Ledger

## Beat 1: Arrival

- Status: pending

### Acceptance

- [ ] Mara enters the observatory.
- [ ] Mara names the storm.

### Evidence

- —

## Beat 2: Argument

- Status: pending

### Acceptance

- [ ] Calder refuses to follow.

### Evidence

- —
`;

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const file = path.join(root, "1.1-20-Exec.md");
  await writeFile(file, ledger);
  return file;
}

test("opens only the first pending beat and preserves the rest of the ledger", async () => {
  const file = await fixture();
  assert.equal((await loadLedger(file)).runStatus, "pending");
  const updated = await transitionLedgerBeat(file, 0, "drafting");
  assert.deepEqual(updated.states, ["drafting", "pending"]);
  assert.equal(updated.activeBeat, 0);
  assert.equal(updated.runStatus, "pending");
  const source = await readFile(file, "utf8");
  assert.match(source, /## Beat 1: Arrival[\s\S]*?- Status: drafting/);
  assert.match(source, /## Beat 2: Argument[\s\S]*?- Status: pending/);
});

test("refuses a later beat and leaves the ledger unchanged", async () => {
  const file = await fixture();
  await assert.rejects(() => transitionLedgerBeat(file, 1, "drafting"), /Beat 1 is active/);
  assert.deepEqual((await loadLedger(file)).states, ["pending", "pending"]);
});

test("refuses to reopen an already drafting beat", async () => {
  const file = await fixture();
  await transitionLedgerBeat(file, 0, "drafting");
  await assert.rejects(
    () => transitionLedgerBeat(file, 0, "drafting"),
    /Cannot transition beat from drafting to drafting/,
  );
});

test("records evidence against individual acceptance criteria before committing", async () => {
  const file = await fixture();
  await transitionLedgerBeat(file, 0, "drafting");
  await transitionLedgerBeat(file, 0, "validating");
  await recordBeatValidation(file, 0, {
    ok: true,
    status: "pass",
    word_count: 349,
    target_words: 350,
    warnings: [],
    errors: [],
  });
  assert.equal(await hasPassingValidation(file, 0), true);
  await recordCriterionEvidence(file, 0, 0, "Mara enters the observatory.");
  assert.equal(await allAcceptanceCriteriaMet(file, 0), false);
  await recordCriterionEvidence(file, 0, 1, "Mara names the storm.");
  assert.equal(await allAcceptanceCriteriaMet(file, 0), true);
  await transitionLedgerBeat(file, 0, "passed");
  const source = await readFile(file, "utf8");
  assert.match(
    source,
    /- \[x\] Mara enters the observatory\.\n  - Evidence: Mara enters the observatory\./,
  );
  assert.deepEqual((await loadLedger(file)).states, ["passed", "pending"]);
});

test("does not treat a failed validator result as committable", async () => {
  const file = await fixture();
  await transitionLedgerBeat(file, 0, "drafting");
  await transitionLedgerBeat(file, 0, "validating");
  await recordBeatValidation(file, 0, {
    ok: false,
    status: "fail",
    word_count: 0,
    target_words: 350,
    warnings: [],
    errors: ["beat contains no prose"],
  });
  assert.equal(await hasPassingValidation(file, 0), false);
});

test("records validation with stable Markdown spacing", async () => {
  const file = await fixture();
  await transitionLedgerBeat(file, 0, "drafting");
  await transitionLedgerBeat(file, 0, "validating");
  const validation = {
    ok: true,
    status: "pass",
    word_count: 349,
    target_words: 350,
    warnings: [],
    errors: [],
  };

  await recordBeatValidation(file, 0, validation);
  const first = await readFile(file, "utf8");
  assert.match(
    first,
    /## Beat 1: Arrival\n\n### Validation\n\n- Result: pass\n- Word Count: 349 \/ ~350\n\n- Status: validating/,
  );

  await recordBeatValidation(file, 0, validation);
  assert.equal(await readFile(file, "utf8"), first);
});

test("invalidates validation and acceptance evidence after a repair write", async () => {
  const file = await fixture();
  await transitionLedgerBeat(file, 0, "drafting");
  await transitionLedgerBeat(file, 0, "validating");
  await recordBeatValidation(file, 0, {
    ok: true,
    status: "pass",
    word_count: 350,
    target_words: 350,
    warnings: [],
    errors: [],
  });
  await recordCriterionEvidence(file, 0, 0, "Original prose evidence.");
  await recordCriterionEvidence(file, 0, 1, "More original prose evidence.");

  await invalidateBeatVerification(file, 0);

  assert.equal(await hasPassingValidation(file, 0), false);
  assert.equal(await allAcceptanceCriteriaMet(file, 0), false);
  const source = await readFile(file, "utf8");
  assert.doesNotMatch(source, /### Validation/);
  assert.doesNotMatch(source, /Evidence: Original prose evidence/);
  assert.match(source, /- \[ \] Mara enters the observatory\./);
  assert.match(source, /- \[ \] Mara names the storm\./);
  assert.deepEqual((await loadLedger(file)).states, ["validating", "pending"]);
});

test("reads the sealed target word count for the active beat", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const file = path.join(root, "1.1-10-Spec.md");
  await writeFile(
    file,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: Arrival (~350 words)\n",
  );
  assert.equal(await loadBeatTargetWords(file, 0), 350);
});

test("reads the word target regardless of the label language or number grouping", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const file = path.join(root, "1.1-10-Spec.md");
  const spec = (heading: string) =>
    writeFile(
      file,
      `---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: ${heading}\n\n### Beat 2: Choice (~700 kata)\n`,
    );

  const accepted: Array<[string, number]> = [
    ["Arrival (~600)", 600],
    ["Arrival (~600 words)", 600],
    ["Kedatangan (~500 kata)", 500],
    ["Arrivée (~600 mots)", 600],
    ["到着 (~600字)", 600],
    ["到着 (～600 語)", 600],
    ["到着 (〜600語)", 600],
    ["Arrival (≈600 words)", 600],
    ["Arrival (~ 600 words )", 600],
    ["Arrival (~1200 words)", 1200],
    ["Arrival (~1,200 words)", 1200],
    ["Kedatangan (~1.200 kata)", 1200],
    ["Arrivée (~1 200 mots)", 1200],
    ["Arrivée (~1\u202f200 mots)", 1200],
    ["Ankunft (~1'200 Wörter)", 1200],
    ["The Letter (1943) (~600 words)", 600],
    ["Arrival (~600 words, two scenes)", 600],
    ["Arrival (~600 words)   ", 600],
  ];
  for (const [heading, expected] of accepted) {
    await spec(heading);
    assert.equal(await loadBeatTargetWords(file, 0), expected, heading);
    assert.equal(await loadBeatTargetWords(file, 1), 700, heading);
  }

  const rejected = [
    "The Letter (1943)",
    "Arrival (600 words)",
    "Arrival (~words)",
    "Arrival (~1.5 words)",
    "Arrival (~1 2 words)",
    "Arrival (~1200 5 words)",
    "Arrival (~1,200,5 words)",
    "Arrival (~600 words) (draft)",
  ];
  for (const heading of rejected) {
    await spec(heading);
    await assert.rejects(
      () => loadBeatTargetWords(file, 0),
      /Cannot find a "### Beat 1: … \(~X words\)" heading/,
      heading,
    );
  }
});

test("allows a missing in-project manuscript target but rejects escaping targets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const file = path.join(root, "1.1-10-Spec.md");
  const frontmatter = (target: string) =>
    `---\nstatus: sealed\nsealed: 2026-08-22\ntarget: ${target}\n---\n\n### Beat 1: Arrival (~350 words)\n`;

  await writeFile(file, frontmatter("Scenes/New/Chapter-01.md"));
  assert.equal(
    (await loadSpec(file, root, true)).target,
    path.join(root, "Scenes", "New", "Chapter-01.md"),
  );

  await writeFile(file, frontmatter("../Outside.md"));
  await assert.rejects(() => loadSpec(file, root, true), /target must stay within the project/);

  await writeFile(file, frontmatter("/tmp/Outside.md"));
  await assert.rejects(() => loadSpec(file, root, true), /target must be project-relative/);

  const outside = `${root}-Outside-Spec.md`;
  await writeFile(outside, frontmatter("Scenes/Chapter-01.md"));
  await assert.rejects(
    () => loadSpec(outside, root, true),
    /Story spec path must stay within the project directory/,
  );
});
