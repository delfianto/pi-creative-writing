import assert from "node:assert/strict";
import { mkdtemp, mkdir, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectExecutionReadiness } from "../../src/workflow/readiness.js";

test("checks only the selected operation loadout while requiring execution gates", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-readiness-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(path.join(root, ".pi", "active.md"), "active"),
    writeFile(path.join(root, ".pi", "chapter.md"), "chapter template"),
    writeFile(path.join(root, ".pi", "validator.py"), "validator"),
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      "manuscript:\n  template: .pi/chapter.md\npresets:\n  active:\n    assets:\n      prose: .pi/active.md\n  unused:\n    assets:\n      prose: .pi/missing.md\nspec:\n  validator: .pi/validator.py\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.1-10-Spec.md"),
      "---\nstatus: sealed\nsealed: now\ntarget: Scenes/1.md\n---\n\n### Beat 1: Test (~10 words)\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.1-20-Exec.md"),
      "---\nspec: 1.1-10-Spec.md\n---\n\n## Beat 1: Test\n\n- Status: pending\n",
    ),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.1-10-Spec.md","activePreset":"active","mode":"draft"}\n',
    ),
  ]);
  assert.deepEqual(await inspectExecutionReadiness(root), { ready: true, issues: [] });

  await unlink(path.join(root, ".pi", "chapter.md"));
  const missingTemplate = await inspectExecutionReadiness(root);
  assert.equal(missingTemplate.ready, false);
  assert.match(missingTemplate.issues.join("\n"), /Manuscript template does not exist/);
  await writeFile(path.join(root, ".pi", "chapter.md"), "chapter template");

  await writeFile(
    path.join(root, ".writer", "session.json"),
    '{"activeSpec":"Specs/1.1-10-Spec.md","activePreset":"missing","mode":"critique"}\n',
  );
  const result = await inspectExecutionReadiness(root);
  assert.equal(result.ready, false);
  assert.match(result.issues.join("\n"), /Active preset is not configured/);
  assert.match(result.issues.join("\n"), /mode must be draft or rewrite/);
});
