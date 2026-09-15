import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { activateNextRevision, loadRevisionRequest } from "../../src/project/revision.js";
import { loadSessionState } from "../../src/project/session.js";

const baseSpecPath = "Specs/1.11.1/1.11.1-10-Spec.md";
const nextSpecPath = "Specs/1.11.2/1.11.2-10-Spec.md";
const nextExecPath = "Specs/1.11.2/1.11.2-20-Exec.md";

const spec = (secondTitle = "Choice", revisionFields = "") => `---
status: sealed
sealed: 2026-08-23
target: Scenes/1.11.md
${revisionFields}---

### Beat 1: Revision (~100 words)

**Acceptance Criteria:**

- The revision is shown.

### Beat 2: ${secondTitle} (~100 words)

**Acceptance Criteria:**

- The choice is made.
`;

const revisionFields = (fields = "affected_beats: [1]\ncontract_changed: true") =>
  `base_spec: ${baseSpecPath}\n${fields}\n`;

const ledger = (first = "pending", second = "passed") => `---
spec: 1.11.2-10-Spec.md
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

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-revision-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs", "1.11.1"), { recursive: true }),
    mkdir(path.join(root, "Specs", "1.11.2"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(path.join(root, baseSpecPath), spec()),
    writeFile(path.join(root, "Specs/1.11.1/1.11.1-20-Exec.md"), ledger("passed", "passed")),
    writeFile(path.join(root, nextSpecPath), spec("Choice", revisionFields())),
    writeFile(path.join(root, nextExecPath), ledger()),
    writeFile(
      path.join(root, ".writer", "session.json"),
      `{"activeSpec":"${baseSpecPath}","mode":"draft"}\n`,
    ),
  ]);
  return root;
}

test("loads revision metadata from the numbered sealed spec", async () => {
  const root = await project();
  const request = await loadRevisionRequest(root, nextSpecPath);
  assert.equal(request.baseSpec, path.join(root, baseSpecPath));
  assert.deepEqual(request.affectedBeats, [1]);
  assert.equal(request.contractChanged, true);
  assert.match(request.instruction, /Beat 1: Revision/);
});

test("activates a materialized revision with a selective ledger", async () => {
  const root = await project();
  const original = await readFile(path.join(root, baseSpecPath), "utf8");
  await writeFile(
    path.join(root, nextExecPath),
    ledger().replace(
      "- [ ] The revision is shown.",
      "- [ ] Show the requested change on the page.\n- [ ] Make the result unmistakable.",
    ),
  );
  assert.equal(await activateNextRevision(root, nextSpecPath), nextSpecPath);
  assert.deepEqual(await loadSessionState(root), {
    activeSpec: nextSpecPath,
    mode: "rewrite",
  });
  assert.equal(await readFile(path.join(root, baseSpecPath), "utf8"), original);
  await assert.rejects(() => activateNextRevision(root, nextSpecPath), /Expected revision 3/);
});

test("rejects a dishonest selective ledger", async () => {
  const root = await project();
  await writeFile(
    path.join(root, nextSpecPath),
    spec("Choice", revisionFields("affected_beats: [2]\ncontract_changed: true")),
  );
  await assert.rejects(() => activateNextRevision(root, nextSpecPath), /Beat 1 must be passed/);

  await writeFile(path.join(root, nextSpecPath), spec("Choice", revisionFields()));
  await writeFile(path.join(root, nextExecPath), ledger("pending", "pending"));
  await assert.rejects(() => activateNextRevision(root, nextSpecPath), /Beat 2 must be passed/);
});

test("requires inherited ledger checkpoints to be copied exactly", async () => {
  const root = await project();
  await writeFile(
    path.join(root, nextExecPath),
    ledger().replace("The protagonist makes the choice.", "Invented replacement evidence."),
  );
  await assert.rejects(
    () => activateNextRevision(root, nextSpecPath),
    /copy its base ledger checkpoint exactly/,
  );
});

test("requires exact inherited contracts", async () => {
  const root = await project();
  await writeFile(path.join(root, nextSpecPath), spec("Different choice", revisionFields()));
  await assert.rejects(
    () => activateNextRevision(root, nextSpecPath),
    /Unchanged Beat 2 must match/,
  );
});

test("rejects affected beats outside the materialized spec", async () => {
  const root = await project();
  await writeFile(
    path.join(root, nextSpecPath),
    spec("Choice", revisionFields("affected_beats: [3]\ncontract_changed: true")),
  );
  await assert.rejects(() => activateNextRevision(root, nextSpecPath), /affected beat outside/);
});
