import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writerCommandRegistry } from "../../src/pi/commands/registry.js";
import { type WriterCommandEnvironment } from "../../src/pi/commands/types.js";
import { loadSessionState } from "../../src/project/session.js";
import { acceptActiveBeat, commitActiveBeat } from "../../src/workflow/beat-transaction.js";
import {
  applyLineEdit,
  cancelLineEditTransaction,
  openLineEditTransaction,
} from "../../src/workflow/line-edit.js";

const spec = `---
status: sealed
sealed: 2026-09-17
target: Scenes/1.md
---

### Beat 1: Arrival (~10 words)

**Acceptance Criteria:**

- Mara arrives at the gate.

### Beat 2: Choice (~10 words)

**Acceptance Criteria:**

- Mara chooses the left door.
`;

const ledger = `---
spec: 1.1-10-Spec.md
target: Scenes/1.md
status: reviewing
---

## Beat 1: Arrival

- Status: passed

### Validation

- Result: pass
- Word Count: 7 / ~10

### Acceptance

- [x] Mara arrives at the gate.
  - Evidence: Mara arrives very quietly at the gate.

## Beat 2: Choice

- Status: passed

### Validation

- Result: pass
- Word Count: 7 / ~10

### Acceptance

- [x] Mara chooses the left door.
  - Evidence: Mara chooses the left door without hesitation.
`;

const manuscript = `> [!tip] Gate, 08:00

Mara arrives very quietly at the gate.

> [!tip] Hall, 08:05

Mara chooses the left door without hesitation.
`;

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-line-edit-"));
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
      'import json\nprint(json.dumps({"ok": True, "status": "pass", "word_count": 7, "target_words": 10, "warnings": [], "errors": []}))\n',
    ),
    writeFile(path.join(root, "Specs", "1.1-10-Spec.md"), spec),
    writeFile(path.join(root, "Specs", "1.1-20-Exec.md"), ledger),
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

test("line-edit command uses its configured workflow prompt", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    'workflow_prompts:\n  line_edit: "Custom {{spec}}: {{instruction}}"\n',
  );
  const messages: string[] = [];
  await writerCommandRegistry.dispatch("line-edit tighten dialogue", environment(root, messages));
  assert.deepEqual(messages, ["Custom Specs/1.1-10-Spec.md: tighten dialogue"]);
});

test("scene line-edit command opens one whole-scene editorial transaction", async () => {
  const root = await project();
  const messages: string[] = [];
  await writerCommandRegistry.dispatch(
    "line-edit remove repetition without changing the narrative",
    environment(root, messages),
  );
  assert.equal(
    (await loadSessionState(root)).lineEdit?.instruction,
    "remove repetition without changing the narrative",
  );
  assert.match(messages[0], /writer_get_scene_for_edit/);
  assert.match(messages[0], /writer_apply_scene_line_edit once/);
  assert.equal(await cancelLineEditTransaction(root), true);
});

test("prevalidates a multi-beat scene edit and applies its corrections sequentially", async () => {
  const root = await project();
  await openLineEditTransaction(root, "remove repetition and tighten sentences");
  const result = await applyLineEdit(
    root,
    [
      { beat: 1, prose: "Mara arrives quietly at the gate." },
      { beat: 2, prose: "Without hesitation, Mara chooses the left door." },
    ],
    "Tightened repetitive phrasing across the complete scene.",
  );
  assert.deepEqual(result.changedBeats, [1, 2]);
  assert.equal(result.currentBeat, 1);
  assert.match(await readFile(path.join(root, "Scenes", "1.md"), "utf8"), /arrives quietly/);
  assert.match(
    await readFile(path.join(root, "Scenes", "1.md"), "utf8"),
    /chooses the left door without hesitation/,
  );
  assert.equal((await loadSessionState(root)).lineEdit?.currentBeat, 1);

  await acceptActiveBeat(root, 1, "Mara arrives quietly at the gate.");
  const first = await commitActiveBeat(root);
  assert.equal(first.complete, false);
  assert.equal(first.nextBeat, 2);
  assert.match(
    await readFile(path.join(root, "Scenes", "1.md"), "utf8"),
    /Without hesitation, Mara chooses the left door/,
  );
  assert.equal((await loadSessionState(root)).lineEdit?.currentBeat, 2);

  await acceptActiveBeat(root, 1, "Mara chooses the left door.");
  const second = await commitActiveBeat(root);
  assert.equal(second.complete, true);
  assert.equal(second.nextBeat, null);
  assert.equal((await loadSessionState(root)).lineEdit, undefined);
  assert.match(
    await readFile(path.join(root, "Specs", "1.1-40-Changes.md"), "utf8"),
    /Tightened repetitive phrasing across the complete scene/,
  );
});

test("rejects a scene proposal that injects or changes canonical callouts", async () => {
  const root = await project();
  await openLineEditTransaction(root, "tighten the scene");
  await assert.rejects(
    () =>
      applyLineEdit(
        root,
        [{ beat: 1, prose: "Mara arrives.\n\n> [!tip] Elsewhere, 09:00\n\nShe waits." }],
        "Unsafe marker change.",
      ),
    /preserve every canonical beat callout/,
  );
  assert.equal(await readFile(path.join(root, "Scenes", "1.md"), "utf8"), manuscript);
});
