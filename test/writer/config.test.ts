import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig, presetAssets } from "../../src/config.js";
import { loadWorkspace } from "../../src/workspace.js";

test("uses defaults when writer.yaml is absent", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  assert.equal((await loadConfig(root)).mode, "draft");
});

test("reports a missing configured project directory", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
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

test("resolves paths from Pi's project directory and skips empty preset asset slots", async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const root = path.join(vault, "BarProject");
  await mkdir(path.join(root, ".pi"), { recursive: true });
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    `paths:
  lore: Vault/./Lore
  scenes: Vault/Scenes
  specs: Vault/Specs
  memory: Vault/Memory
style:
  system: .pi/styles/system.md
  append_system: .pi/styles/append.md
  rules: [.pi/styles/rules.md]
presets:
  focused:
    model: null
    assets:
      system: .pi/presets/focused/system.md
      append: null
      prose: ""
      spec: .pi/presets/focused/spec.md
      review: "   "
      lore: .pi/presets/focused/lore.md
  empty:
    model: ""
    assets: null
`,
  );

  const config = await loadConfig(root);
  assert.deepEqual(config.paths, {
    lore: "Vault/Lore",
    scenes: "Vault/Scenes",
    specs: "Vault/Specs",
    memory: "Vault/Memory",
  });
  assert.deepEqual(config.style, {
    system: ".pi/styles/system.md",
    appendSystem: ".pi/styles/append.md",
    rules: [".pi/styles/rules.md"],
  });
  assert.equal(config.presets.focused.model, undefined);
  assert.deepEqual(config.presets.focused.assets, {
    system: ".pi/presets/focused/system.md",
    spec: ".pi/presets/focused/spec.md",
    lore: ".pi/presets/focused/lore.md",
  });
  assert.deepEqual(presetAssets(config, "focused", "draft"), [".pi/presets/focused/system.md"]);
  assert.deepEqual(presetAssets(config, "focused", "spec"), [".pi/presets/focused/spec.md"]);
  assert.deepEqual(presetAssets(config, "focused", "review"), [".pi/presets/focused/system.md"]);
  assert.equal(config.presets.empty.model, undefined);
  assert.deepEqual(presetAssets(config, "empty", "draft"), []);
});

test("rejects configured paths that are absolute or escape the project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(configPath, "paths:\n  lore: ../outside\n");
  await assert.rejects(
    () => loadConfig(root),
    /paths\.lore must stay within the project directory/,
  );

  await writeFile(configPath, "presets:\n  unsafe:\n    assets:\n      prose: /tmp/outside.md\n");
  await assert.rejects(
    () => loadConfig(root),
    /presets\.unsafe\.assets\.prose must be relative to the project directory/,
  );
});
