import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateBeat } from "../../src/workflow/validation.js";

test("runs the configured story-spec validator and parses its JSON result", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await writeFile(target, "> [!tip] Observatory, 07:15\n\nThree words here.");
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

test("passes the configured callout grammar to the validator as explicit flags", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const target = path.join(root, "Chapter-01.md");
  await writeFile(target, "> [!scene] Observatory -> 07:15\n\nThree words here.");
  await writeFile(
    path.join(root, "validator.py"),
    "import json, sys\n" +
      "print(json.dumps({'ok': '--callout-type=scene' in sys.argv and '--separator= -> ' in sys.argv, " +
      "'status': 'pass', 'word_count': 3, 'target_words': 3, 'warnings': [], 'errors': []}))\n",
  );
  const result = await validateBeat({
    root,
    validator: "validator.py",
    target,
    beatIndex: 0,
    targetWords: 3,
    grammar: { type: "scene", separator: " -> " },
  });
  assert.equal(result.ok, true);
});

test("requires a validator path instead of silently skipping validation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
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
