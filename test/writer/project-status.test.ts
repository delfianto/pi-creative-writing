import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectProject } from "../../src/project/audit.js";

async function writeProjectFile(root: string, relative: string, content = ""): Promise<void> {
  const pathname = path.join(root, relative);
  await mkdir(path.dirname(pathname), { recursive: true });
  await writeFile(pathname, content);
}

test("reports readiness for configured project directories and assets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await Promise.all([
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
    writeProjectFile(root, ".pi/styles/system.md"),
    writeProjectFile(root, ".pi/styles/append.md"),
    writeProjectFile(root, ".pi/templates/chapter.md"),
    writeProjectFile(root, ".pi/presets/creative/prose.md"),
    writeProjectFile(root, ".pi/validator.py"),
  ]);
  await writeProjectFile(
    root,
    ".pi/writer.yaml",
    `style:
  system: .pi/styles/system.md
  append_system: .pi/styles/append.md
manuscript:
  template: .pi/templates/chapter.md
presets:
  creative:
    assets:
      prose: .pi/presets/creative/prose.md
spec:
  validator: .pi/validator.py
`,
  );

  const status = await inspectProject(root);
  assert.equal(status.ready, true);
  assert.equal(
    status.checks.some((check) => check.state === "fail"),
    false,
  );
  assert.deepEqual(
    status.checks.find((check) => check.name === "manuscript.template"),
    {
      name: "manuscript.template",
      state: "pass",
      path: ".pi/templates/chapter.md",
      message: "file is available",
    },
  );
  assert.deepEqual(
    status.checks.find((check) => check.name === "provider.gemini.safety_threshold"),
    {
      name: "provider.gemini.safety_threshold",
      state: "pass",
      message:
        "Native Google/Vertex Gemini requests use BLOCK_NONE for harassment, hate speech, sexually explicit, and dangerous content; chat-compatible gateway safety settings are unchanged",
    },
  );
  assert.deepEqual(
    status.checks.find((check) => check.name === "provider.gemini.service_tier"),
    {
      name: "provider.gemini.service_tier",
      state: "pass",
      message:
        "Gemini service tiers: direct Google/Vertex requests use inherit, OpenRouter-routed requests use flex; other chat-compatible gateways are never sent a tier",
    },
  );
  assert.deepEqual(
    status.checks.find((check) => check.name === "presets.creative.assets.prose"),
    {
      name: "presets.creative.assets.prose",
      state: "pass",
      path: ".pi/presets/creative/prose.md",
      message: "file is available",
    },
  );
});

test("reports each missing configured file without stopping the audit", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await Promise.all([
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await writeProjectFile(
    root,
    ".pi/writer.yaml",
    `style:
  system: .pi/missing-system.md
  append_system: .pi/missing-append.md
manuscript:
  template: .pi/missing-template.md
presets:
  creative:
    assets:
      prose: .pi/missing-prose.md
spec:
  validator: .pi/missing-validator.py
`,
  );

  const status = await inspectProject(root);
  assert.equal(status.ready, false);
  assert.deepEqual(
    status.checks
      .filter((check) => check.state === "fail")
      .map((check) => check.name)
      .sort(),
    [
      "manuscript.template",
      "presets.creative.assets.prose",
      "spec.validator",
      "style.append_system",
      "style.system",
    ],
  );
});
