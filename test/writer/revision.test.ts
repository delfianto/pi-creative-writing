import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  activateNextRevision,
  loadRevisionRequest,
  revisionPathFor,
} from "../../src/project/revision.js";
import { loadSessionState } from "../../src/project/session.js";

const spec = (secondTitle = "Choice") => `---
status: sealed
sealed: 2026-08-23
target: Scenes/1.11.md
---

### Beat 1: Revision (~100 words)

**Acceptance Criteria:**

- The revision is shown.

### Beat 2: ${secondTitle} (~100 words)

**Acceptance Criteria:**

- The choice is made.
`;

const ledger = (first = "pending", second = "passed") => `---
spec: 1.11-v2-Spec.md
target: Scenes/1.11.md
---

## Beat 1: Revision

- Status: ${first}

### Acceptance

- [ ] The revision is shown.

## Beat 2: Choice

- Status: ${second}

### Validation

- Result: pass
- Word Count: 100 / ~100

### Acceptance

- [x] The choice is made.
  - Evidence: The protagonist makes the choice.
`;

const revision = (fields = "affected_beats: [1]\ncontract_changed: false") => `---
status: sealed
sealed: 2026-08-23
base_spec: 1.11-v1-Spec.md
${fields}
---

Expand Beat 1 with more dialogue while preserving its contract.
`;

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-revision-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(path.join(root, "Specs", "1.11-v1-Spec.md"), spec()),
    writeFile(path.join(root, "Specs", "1.11-v1-Run.md"), ledger("passed", "passed")),
    writeFile(path.join(root, "Specs", "1.11-v2-Rev.md"), revision()),
    writeFile(path.join(root, "Specs", "1.11-v2-Spec.md"), spec()),
    writeFile(path.join(root, "Specs", "1.11-v2-Run.md"), ledger()),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.11-v1-Spec.md","mode":"draft"}\n',
    ),
  ]);
  return root;
}

test("loads the sealed adjacent Rev delta", async () => {
  const root = await project();
  const request = await loadRevisionRequest(root, "Specs/1.11-v2-Rev.md");
  assert.equal(request.baseSpec, path.join(root, "Specs", "1.11-v1-Spec.md"));
  assert.deepEqual(request.affectedBeats, [1]);
  assert.equal(request.contractChanged, false);
  assert.match(request.instruction, /more dialogue/);
  assert.equal(
    revisionPathFor(path.join(root, "Specs", "1.11-v2-Spec.md")),
    path.join(root, "Specs", "1.11-v2-Rev.md"),
  );
});

test("activates a materialized revision with a selective ledger", async () => {
  const root = await project();
  const original = await readFile(path.join(root, "Specs", "1.11-v1-Spec.md"), "utf8");
  assert.equal(await activateNextRevision(root, "Specs/1.11-v2-Spec.md"), "Specs/1.11-v2-Spec.md");
  assert.deepEqual(await loadSessionState(root), {
    activeSpec: "Specs/1.11-v2-Spec.md",
    mode: "rewrite",
  });
  assert.equal(await readFile(path.join(root, "Specs", "1.11-v1-Spec.md"), "utf8"), original);
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /Expected revision v3/,
  );
});

test("rejects a dishonest selective ledger", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "Specs", "1.11-v2-Rev.md"),
    revision("affected_beats: [2]\ncontract_changed: false"),
  );
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /Beat 1 must be passed/,
  );

  await writeFile(path.join(root, "Specs", "1.11-v2-Rev.md"), revision());
  await writeFile(path.join(root, "Specs", "1.11-v2-Run.md"), ledger("pending", "pending"));
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /Beat 2 must be passed/,
  );
});

test("requires inherited ledger checkpoints to be copied exactly", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "Specs", "1.11-v2-Run.md"),
    ledger().replace("The protagonist makes the choice.", "Invented replacement evidence."),
  );
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /copy its base ledger checkpoint exactly/,
  );
});

test("requires exact inherited contracts", async () => {
  const root = await project();
  await writeFile(path.join(root, "Specs", "1.11-v2-Spec.md"), spec("Different choice"));
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /Unchanged Beat 2 must match/,
  );

  await writeFile(
    path.join(root, "Specs", "1.11-v2-Rev.md"),
    revision("affected_beats: [1]\ncontract_changed: true"),
  );
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /Unchanged Beat 2 must match/,
  );
});

test("rejects affected beats outside the materialized spec", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "Specs", "1.11-v2-Rev.md"),
    revision("affected_beats: [3]\ncontract_changed: false"),
  );
  await assert.rejects(
    () => activateNextRevision(root, "Specs/1.11-v2-Spec.md"),
    /affected beat outside/,
  );
});
