import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { compileWriterPrompt } from "../../src/prompt/compiler.js";
import { appendSystemInstruction, buildReplacedSystemPrompt } from "../../src/prompt/system.js";
import { assertWriterBriefAvailable } from "../../src/prompt/turn.js";
import { defaultConfig } from "../../src/project/config.js";

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, "Lore"), { recursive: true });
  await mkdir(path.join(root, "Scenes"), { recursive: true });
  await mkdir(path.join(root, "Specs"), { recursive: true });
  const spec = path.join(root, "Specs", "1.1-10-Spec.md");
  const target = path.join(root, "Scenes", "Chapter-01.md");
  await writeFile(
    spec,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: Arrival (~100 words)\n\n[[Mara]] arrives.\n",
  );
  await writeFile(target, "Earlier prose.");
  await writeFile(path.join(root, "prose.md"), "Avoid purple prose. Keep dialogue natural.");
  return { root, spec, target };
}

test("compiles a bounded, source-cited writer brief", async () => {
  const { root, spec, target } = await fixture();
  const result = await compileWriterPrompt({
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["prose.md"] } },
    mode: "draft",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
  });
  assert.match(result.text, /Mode: draft/);
  assert.match(result.text, /Avoid purple prose/);
  assert.match(result.text, /\[\[Mara\]\] arrives/);
  assert.match(result.systemText, /Avoid purple prose/);
  assert.doesNotMatch(result.systemText, /\[\[Mara\]\] arrives/);
  assert.match(result.contextText, /\[\[Mara\]\] arrives/);
  assert.doesNotMatch(result.contextText, /Avoid purple prose/);
  assert.match(result.text, /adult, violent, or otherwise graphic fiction/);
  assert.match(result.text, /Do not invent extra content restrictions/);
  assert.match(result.text, /Do your best to achieve the goal inside the specification/);
  assert.doesNotMatch(result.text, /non-graphic/);
  assert.ok(result.sources.includes("prose.md"));
  assert.ok(result.estimatedTokens > 0);
});

test("does not duplicate a prose rules file Pi already loaded", async () => {
  const { root, spec, target } = await fixture();
  const result = await compileWriterPrompt({
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["prose.md"] } },
    mode: "draft",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
    loadedContextPaths: [path.join(root, "prose.md")],
  });
  assert.doesNotMatch(result.text, /Avoid purple prose/);
  assert.ok(!result.sources.includes("prose.md"));
});

test("keeps the system segment identical while beat context changes", async () => {
  const { root, spec, target } = await fixture();
  await writeFile(
    spec,
    "---\nstatus: sealed\nsealed: 2026-08-22\ntarget: Scenes/Chapter-01.md\n---\n\n### Beat 1: Arrival (~100 words)\n\nFirst contract.\n\n### Beat 2: Choice (~100 words)\n\nSecond contract.\n",
  );
  await writeFile(target, "> [!tip] Gate, 08:00\n\nFirst beat prose.\n");
  const options = {
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["prose.md"] } },
    mode: "draft" as const,
    spec: { path: spec, target, sealed: true },
    basePromptChars: 1_000,
    operation: "draft" as const,
  };
  const first = await compileWriterPrompt({ ...options, beatIndex: 0 });
  const second = await compileWriterPrompt({ ...options, beatIndex: 1 });
  assert.equal(first.systemText, second.systemText);
  assert.notEqual(first.contextText, second.contextText);
  assert.doesNotMatch(first.systemText, /First contract|Second contract|First beat prose/);
  assert.match(first.contextText, /First contract/);
  assert.match(second.contextText, /Second contract|First beat prose/);
});

test("compiles active prose and prose rules for a polish operation", async () => {
  const { root, spec, target } = await fixture();
  await writeFile(target, "> [!tip] Observatory, 09:00\n\nMara crosses the room.\n");
  const result = await compileWriterPrompt({
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["prose.md"] } },
    mode: "draft",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
    operation: "polish",
  });
  assert.equal(result.operation, "polish");
  assert.match(result.text, /completed-beat polish transaction/);
  assert.match(result.text, /ACTIVE BEAT PROSE:\nMara crosses the room/);
  assert.match(result.text, /Avoid purple prose/);
});

test("compiles scene line-edit tool boundaries and prose rules", async () => {
  const { root, spec, target } = await fixture();
  await writeFile(target, "> [!tip] Observatory, 09:00\n\nMara crosses the room.\n");
  const result = await compileWriterPrompt({
    root,
    config: { ...defaultConfig, style: { ...defaultConfig.style, rules: ["prose.md"] } },
    mode: "rewrite",
    spec: { path: spec, target, sealed: true },
    beatIndex: 0,
    basePromptChars: 1_000,
    operation: "line-edit",
  });
  assert.equal(result.operation, "line-edit");
  assert.match(result.text, /completed-scene line-edit transaction/);
  assert.match(result.text, /writer_get_scene_for_edit/);
  assert.match(result.text, /writer_apply_scene_line_edit/);
  assert.match(result.text, /Avoid purple prose/);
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

test("rebuilds Pi-managed context after a system replacement", () => {
  const result = buildReplacedSystemPrompt("WRITER_SYSTEM\n", "WRITER_APPEND\n", {
    cwd: "/project/novel",
    appendSystemPrompt: "PI_APPEND",
    contextFiles: [{ path: "AGENTS.md", content: "PROJECT_RULES" }],
    selectedTools: [],
    skills: [],
  });
  assert.match(result, /^WRITER_SYSTEM\n\nPI_APPEND\n\nWRITER_APPEND/);
  assert.match(result, /<project_instructions path="AGENTS\.md">\nPROJECT_RULES/);
  assert.match(result, /Current working directory: \/project\/novel/);
});

test("an append-only preset retains the current Pi system prompt without duplication", () => {
  assert.equal(
    appendSystemInstruction("PI_SYSTEM", "WRITER_APPEND\n"),
    "PI_SYSTEM\n\nWRITER_APPEND",
  );
  assert.equal(
    appendSystemInstruction("PI_SYSTEM\n\nWRITER_APPEND", "WRITER_APPEND"),
    "PI_SYSTEM\n\nWRITER_APPEND",
  );
});

test("blocks a model turn when the effective system leaves no writer-brief budget", () => {
  assert.throws(
    () =>
      assertWriterBriefAvailable({
        systemPrompt: "base",
        assets: { instructions: ["prose.md"] },
        compilation: {
          operation: "draft",
          text: "",
          systemText: "",
          contextText: "",
          chars: 0,
          basePromptChars: 50_000,
          availableChars: 0,
          estimatedTokens: 0,
          truncated: true,
          sources: [],
          manifest: [],
        },
      }),
    /leaves no room.*prompt\.max_total_chars/,
  );
});
