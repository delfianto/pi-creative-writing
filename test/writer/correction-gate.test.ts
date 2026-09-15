import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { artifactPath, storyIdentity } from "../../src/project/artifacts.js";
import { listStorySpecs } from "../../src/project/spec-discovery.js";
import { loadSessionState, saveSessionState } from "../../src/project/session.js";
import { activateNextRevision } from "../../src/project/revision.js";
import { digestText } from "../../src/timeline/model.js";
import { openCorrection } from "../../src/workflow/correction.js";
import { replaceActiveBeat } from "../../src/workflow/draft.js";
import { finalizeExecution, recordGate } from "../../src/workflow/gate.js";
import {
  acceptActiveBeat,
  commitActiveBeat,
  validateActiveBeat,
} from "../../src/workflow/beat-transaction.js";
import { loadLedger, loadLedgerBeatCheckpoint } from "../../src/workflow/spec.js";
import { resetActiveSpec } from "../../src/workflow/reset.js";
import { guardWriterMutation } from "../../src/pi/mutation-guard.js";

const selected = "Specs/1.04.1/1.04.1-10-Spec.md";
const specSource = `---
status: sealed
sealed: 2026-09-15
target: Scenes/1.04.md
---

### Beat 1: Arrival (~3 words)

**Acceptance Criteria:**

- Mara arrives.

### Beat 2: Choice (~3 words)

**Acceptance Criteria:**

- Mara chooses.

`;
const manuscript =
  "> [!tip] Gate, 08:00\n\nMara arrives quietly.\n\n> [!tip] Hall, 08:05\n\nMara chooses left.\n";
const finalEvidence = [
  {
    criterion: "The choice follows arrival.",
    evidence: "Arrival precedes the choice at the hall.",
  },
];

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-correction-"));
  for (const directory of ["Specs/1.04.1", "Scenes", "Lore", ".pi"])
    await mkdir(path.join(root, directory), { recursive: true });
  const spec = path.join(root, selected);
  const exec = artifactPath(spec, "exec");
  const target = path.join(root, "Scenes/1.04.md");
  await writeFile(spec, specSource);
  const beats = ["Mara arrives.", "Mara chooses."]
    .map(
      (criterion, index) =>
        `## Beat ${index + 1}: Test\n\n- Status: passed\n\n### Validation\n\n- Result: pass\n- Word Count: 3 / ~3\n\n### Acceptance\n\n- [x] ${criterion}\n  - Evidence: ${criterion}\n\n`,
    )
    .join("");
  await writeFile(
    exec,
    `---\nstatus: complete\n---\n\n${beats}## Final Verification\n\n- [x] The choice follows arrival.\n  - Evidence: Old final evidence.\n`,
  );
  await writeFile(target, manuscript);
  await writeFile(path.join(root, "rules.md"), "Preserve the established voice.\n");
  await writeFile(
    path.join(root, ".pi/writer.yaml"),
    "spec:\n  validator: .pi/validator.py\ncontinuity:\n  require_on_commit: false\n",
  );
  await writeFile(
    path.join(root, ".pi/validator.py"),
    'import json, sys\nassert "--existing-beats" in sys.argv\nprint(json.dumps({"ok": True, "status": "pass", "word_count": 3, "target_words": 3, "warnings": [], "errors": []}))\n',
  );
  await saveSessionState(root, { activeSpec: selected });
  return { root, spec, exec, target };
}

async function gate(root: string, target: string, verdict: "pass" | "fail" = "pass") {
  return recordGate(root, {
    manuscript_sha256: digestText(await readFile(target, "utf8")),
    reviewer: "independent-prose-review",
    model: "local/prose-reviewer",
    verdict,
    rulesets: [
      { path: "rules.md", sha256: digestText(await readFile(path.join(root, "rules.md"), "utf8")) },
    ],
    report:
      verdict === "pass"
        ? "No unresolved findings. Severity tally: 0. Pass."
        : "[MINOR] Tighten arrival. Fail.",
  });
}

test("numbered identities pair artifacts and sort revisions naturally", async () => {
  const { root, spec, exec } = await fixture();
  assert.deepEqual(storyIdentity(spec), { chapter: "1.04", version: 1, identity: "1.04.1" });
  assert.equal(exec, path.join(root, "Specs/1.04.1/1.04.1-20-Exec.md"));
  assert.equal(artifactPath(spec, "exec"), exec);
  assert.throws(() => artifactPath("1.04-v1-Spec.md", "exec"), /numbered story spec/);
  for (const version of [10, 2]) {
    await mkdir(path.join(root, `Specs/1.04.${version}`));
    await writeFile(
      path.join(root, `Specs/1.04.${version}/1.04.${version}-10-Spec.md`),
      specSource,
    );
  }
  const found = await listStorySpecs(root, "Specs");
  assert.deepEqual(
    found.map((name) => storyIdentity(name)?.version),
    [1, 2, 10],
  );
  for (const file of [spec, exec, artifactPath(spec, "gate"), artifactPath(spec, "changes")])
    assert.equal((await guardWriterMutation(root, "write", { path: file })).block, true);
});

test("same-version repair archives checkpoints, preserves later prose, and needs fresh evidence and gate", async () => {
  const { root, spec, exec, target } = await fixture();
  await gate(root, target);
  const secondCheckpoint = (await loadLedgerBeatCheckpoint(exec, 1)).source;
  await openCorrection(root, 1, "Make the arrival direct.");
  await openCorrection(root, 1, "Make the arrival direct.");
  assert.deepEqual((await loadLedger(exec)).states, ["validating", "passed"]);
  assert.doesNotMatch(await readFile(exec, "utf8"), /Old final evidence/);
  await assert.rejects(() => openCorrection(root, 2, "Skip ahead"), /Finish the open correction/);
  await assert.rejects(() => commitActiveBeat(root), /no recorded passing/);
  await replaceActiveBeat(root, target, 0, "Mara arrives decisively.", {
    location: "Gate",
    time: "08:00",
  });
  assert.ok(
    (await readFile(target, "utf8")).endsWith(
      manuscript.slice(manuscript.indexOf("> [!tip] Hall")),
    ),
  );
  await validateActiveBeat(root);
  await assert.rejects(() => commitActiveBeat(root), /needs evidence/);
  await acceptActiveBeat(root, 1, "Mara arrives decisively.");
  await commitActiveBeat(root);
  assert.equal((await loadSessionState(root)).correction, undefined);
  assert.equal((await loadSessionState(root)).activeSpec, selected);
  assert.equal(await readFile(spec, "utf8"), specSource);
  assert.equal((await loadLedgerBeatCheckpoint(exec, 1)).source, secondCheckpoint);
  await assert.rejects(
    () => finalizeExecution(root, finalEvidence),
    /current passing quality gate/,
  );
  await gate(root, target);
  await finalizeExecution(root, finalEvidence);
  assert.equal((await loadLedger(exec)).runStatus, "complete");
  const history = await readFile(artifactPath(spec, "changes"), "utf8");
  assert.match(history, /Old final evidence/);
  assert.equal((history.match(/"status": "opened"/g) ?? []).length, 1);
  assert.match(history, /Mara arrives quietly/);
  assert.match(history, /Mara arrives decisively/);
  assert.match(history, /"status": "verified"/);
  const reviews = await readFile(artifactPath(spec, "gate"), "utf8");
  assert.equal((reviews.match(/^## Gate-/gm) ?? []).length, 2);
  await resetActiveSpec(root);
  assert.ok((await readFile(artifactPath(spec, "changes"), "utf8")).startsWith(history.trimEnd()));
  assert.match(await readFile(artifactPath(spec, "gate"), "utf8"), /status: stale/);
});

test("operational execution checks may reword and expand the sealed criteria", async () => {
  const { root, spec, exec, target } = await fixture();
  await writeFile(
    spec,
    specSource.replace(
      "- Mara arrives.",
      "- Mara arrives.\n- She reaches the gate.\n- Her arrival is unambiguous.",
    ),
  );
  const source = await readFile(exec, "utf8");
  await writeFile(
    exec,
    source.replace(
      "- [x] Mara arrives.\n  - Evidence: Mara arrives.",
      "- [x] Show Mara physically entering the location.\n  - Evidence: Mara arrives quietly.\n- [x] Make her arrival unambiguous.\n  - Evidence: The arrival is explicit.",
    ),
  );

  await openCorrection(root, 1, "Make the arrival direct.");
  await replaceActiveBeat(root, target, 0, "Mara arrives decisively.", {
    location: "Gate",
    time: "08:00",
  });
  await validateActiveBeat(root);
  await acceptActiveBeat(root, 1, "Mara arrives decisively.");
  await assert.rejects(() => commitActiveBeat(root), /needs evidence/);
  await acceptActiveBeat(root, 2, "The direct statement makes the arrival unambiguous.");
  await commitActiveBeat(root);
  await gate(root, target);
  await finalizeExecution(root, finalEvidence);

  const checkpoint = await loadLedgerBeatCheckpoint(exec, 0);
  assert.deepEqual(checkpoint.criteria, [
    "Show Mara physically entering the location.",
    "Make her arrival unambiguous.",
  ]);
  assert.equal(checkpoint.completeEvidence, true);
});

test("quality gate rejects stale manuscript, changed rules, failure, and missing final evidence", async () => {
  const { root, target } = await fixture();
  await gate(root, target, "fail");
  await assert.rejects(
    () => finalizeExecution(root, finalEvidence),
    /current passing quality gate/,
  );
  await gate(root, target);
  await assert.rejects(() => finalizeExecution(root, []), /Final evidence/);
  await writeFile(target, `${manuscript}\nChanged.\n`);
  await assert.rejects(
    () => finalizeExecution(root, finalEvidence),
    /current passing quality gate/,
  );
  await gate(root, target);
  await writeFile(path.join(root, "rules.md"), "New rules.\n");
  await assert.rejects(() => finalizeExecution(root, finalEvidence), /ruleset digest/);
});

test("new contract revisions live in sibling folders and need no separate Rev file", async () => {
  const { root, spec, exec } = await fixture();
  const candidate = "Specs/1.04.2/1.04.2-10-Spec.md";
  await mkdir(path.dirname(path.join(root, candidate)));
  const nextSource = specSource
    .replace(
      "status: sealed",
      `base_spec: ${selected}\naffected_beats: [1]\ncontract_changed: true\nstatus: sealed`,
    )
    .replace("Mara arrives.", "Mara arrives loudly.");
  await writeFile(path.join(root, candidate), nextSource);
  const ledger = (await readFile(exec, "utf8"))
    .replace("Status: passed", "Status: pending")
    .replace("Mara arrives.", "Mara arrives loudly.");
  await writeFile(artifactPath(path.join(root, candidate), "exec"), ledger);
  assert.equal(await activateNextRevision(root, candidate), candidate);
  assert.equal(await readFile(spec, "utf8"), specSource);
  await saveSessionState(root, { activeSpec: selected });
  await writeFile(
    path.join(root, candidate),
    nextSource.replace("contract_changed: true", "contract_changed: false"),
  );
  await assert.rejects(() => activateNextRevision(root, candidate), /same-version correction/);
});
