import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig } from "../../.pi/extensions/writer/src/config.js";
import { compileWriterPrompt } from "../../.pi/extensions/writer/src/prompt.js";

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-novel-writer-"));
  await mkdir(path.join(root, "Lore"), { recursive: true });
  await mkdir(path.join(root, "Scenes"), { recursive: true });
  await mkdir(path.join(root, "Specs"), { recursive: true });
  const spec = path.join(root, "Specs", "Chapter-01-v1-Spec.md");
  const target = path.join(root, "Scenes", "Chapter-01.md");
  await writeFile(
    spec,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: Arrival (~100 words)\n\n[[Mara]] arrives.\n",
  );
  await writeFile(target, "Earlier prose.");
  await writeFile(path.join(root, "WREN.md"), "Avoid purple prose. Keep dialogue natural.");
  return { root, spec, target };
}

test("compiles a bounded, source-cited writer brief", async () => {
  const { root, spec, target } = await fixture();
  const result = await compileWriterPrompt({
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["WREN.md"] } },
    mode: "draft",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
  });
  assert.match(result.text, /Mode: draft/);
  assert.match(result.text, /Avoid purple prose/);
  assert.match(result.text, /\[\[Mara\]\] arrives/);
  assert.ok(result.sources.includes("WREN.md"));
  assert.ok(result.estimatedTokens > 0);
});

test("does not duplicate a prose rules file Pi already loaded", async () => {
  const { root, spec, target } = await fixture();
  const result = await compileWriterPrompt({
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["WREN.md"] } },
    mode: "draft",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
    loadedContextPaths: [path.join(root, "WREN.md")],
  });
  assert.doesNotMatch(result.text, /Avoid purple prose/);
  assert.ok(!result.sources.includes("WREN.md"));
});

test("respects the remaining total prompt budget", async () => {
  const { root, spec, target } = await fixture();
  const result = await compileWriterPrompt({
    root,
    config: {
      ...defaultConfig,
      prompt: { ...defaultConfig.prompt, maxTotalChars: 1_010, maxInjectedChars: 500 },
    },
    mode: "draft",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
  });
  assert.ok(result.chars <= 10);
  assert.equal(result.truncated, true);
});
