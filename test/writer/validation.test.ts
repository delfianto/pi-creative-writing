import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateBeat } from "../../.pi/extensions/writer/src/validation.js";

test("runs the configured story-spec validator and parses its JSON result", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  const target = path.join(root, "Chapter-01.md");
  await writeFile(
    target,
    "<!-- story-spec:beat=1:start -->\nThree words here.\n<!-- story-spec:beat=1:end -->",
  );
  await writeFile(
    path.join(root, "validator.py"),
    "import json\nprint(json.dumps({'ok': True, 'status': 'pass', 'word_count': 3, 'target_words': 3, 'warnings': [], 'errors': []}))\n",
  );
  const result = await validateBeat({
    root,
    validator: "validator.py",
    target,
    beatIndex: 0,
    targetWords: 3,
  });
  assert.deepEqual(result, {
    ok: true,
    status: "pass",
    word_count: 3,
    target_words: 3,
    warnings: [],
    errors: [],
  });
});

test("requires a validator path instead of silently skipping validation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  await assert.rejects(
    () =>
      validateBeat({
        root,
        validator: null,
        target: path.join(root, "missing.md"),
        beatIndex: 0,
        targetWords: 3,
      }),
    /spec\.validator is not configured/,
  );
});
