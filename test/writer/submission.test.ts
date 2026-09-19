import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { submitActiveBeat } from "../../src/workflow/beat-transaction.js";
import { loadLedger } from "../../src/workflow/spec.js";

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-submission-"));
  await Promise.all([
    mkdir(path.join(root, ".pi")),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await writeFile(
    path.join(root, ".pi", "validator.py"),
    'import json\nprint(json.dumps({"ok": True, "status": "pass", "word_count": 5, "target_words": 5, "warnings": [], "errors": []}))\n',
  );
  await writeFile(path.join(root, ".pi", "writer.yaml"), "spec:\n  validator: .pi/validator.py\n");
  await writeFile(
    path.join(root, "Specs", "1.1-10-Spec.md"),
    "---\nstatus: sealed\nsealed: 2026-09-19\ntarget: Scenes/1.md\n---\n\n### Beat 1: Arrival (~5 words)\n\n### Acceptance\n\n- Mara arrives.\n- The bell rings.\n",
  );
  await writeFile(
    path.join(root, "Specs", "1.1-20-Exec.md"),
    "---\nspec: 1.1-10-Spec.md\ntarget: Scenes/1.md\n---\n\n## Beat 1: Arrival\n\n- Status: pending\n\n### Acceptance\n\n- [ ] Mara arrives.\n- [ ] The bell rings.\n",
  );
  await writeFile(
    path.join(root, ".writer", "session.json"),
    '{"activeSpec":"Specs/1.1-10-Spec.md","mode":"draft","executionScope":"next"}\n',
  );
  return root;
}

test("one guarded submission writes, validates, records all evidence, and commits", async () => {
  const root = await project();
  const result = await submitActiveBeat(root, {
    location: "Station",
    time: "08:15",
    prose: "Mara arrives. The brass bell rings.",
    evidence: [
      { criterion: 1, evidence: "Mara arrives at the station." },
      { criterion: 2, evidence: "The brass bell rings." },
    ],
  });
  assert.equal(result.validation.ok, true);
  assert.equal(result.complete, true);
  assert.deepEqual((await loadLedger(path.join(root, "Specs", "1.1-20-Exec.md"))).states, [
    "passed",
  ]);
  assert.match(await readFile(path.join(root, "Scenes", "1.md"), "utf8"), /Mara arrives/);
  const ledger = await readFile(path.join(root, "Specs", "1.1-20-Exec.md"), "utf8");
  assert.match(ledger, /Evidence: Mara arrives at the station/);
  assert.match(ledger, /Evidence: The brass bell rings/);
});

test("submission rejects incomplete evidence before opening or writing the beat", async () => {
  const root = await project();
  await assert.rejects(
    submitActiveBeat(root, {
      location: "Station",
      time: "08:15",
      prose: "Mara arrives. The brass bell rings.",
      evidence: [{ criterion: 1, evidence: "Mara arrives." }],
    }),
    /cover criteria 1-2 exactly once/,
  );
  assert.deepEqual((await loadLedger(path.join(root, "Specs", "1.1-20-Exec.md"))).states, [
    "pending",
  ]);
  await assert.rejects(readFile(path.join(root, "Scenes", "1.md")), { code: "ENOENT" });
});
