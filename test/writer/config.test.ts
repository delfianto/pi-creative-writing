import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../../.pi/extensions/writer/src/config.js";
import { loadWorkspace } from "../../.pi/extensions/writer/src/workspace.js";

test("uses defaults when writer.yaml is absent", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  assert.equal((await loadConfig(root)).mode, "draft");
});

test("reports a missing configured vault directory", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  await mkdir(path.join(root, ".pi"));
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    "paths:\n  lore: Missing\n  scenes: Scenes\n  specs: Specs\n  memory: Memory\n",
  );
  await assert.rejects(
    async () => loadWorkspace(root, await loadConfig(root)),
    /Configured lore directory does not exist/,
  );
});
