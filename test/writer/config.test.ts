import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig, loadConfig, resolvePromptAssets } from "../../src/project/config.js";
import { loadWorkspace } from "../../src/project/workspace.js";

test("uses defaults when writer.yaml is absent", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const config = await loadConfig(root);
  assert.equal(config.mode, "draft");
  assert.deepEqual(config.pi, { context: "project" });
  assert.deepEqual(config.paths, { lore: "Lore", scenes: "Scenes", specs: "Specs" });
  assert.deepEqual(config.manuscript, { template: null });
  assert.deepEqual(config.execution, {
    maxEstimatedInputTokens: 16_000,
    maxOutputTokens: 8_192,
    repairAttempts: 1,
  });
  assert.deepEqual(config.continuity, {
    timeline: "Timeline.md",
    maxContextChars: 10_000,
    requireOnCommit: false,
  });
  assert.deepEqual(config.profiles.draft, {
    contract: true,
    prose: false,
    lore: false,
    proseRules: true,
  });
  assert.deepEqual(config.provider, {
    gemini: {
      safety: { enabled: true, threshold: "BLOCK_NONE" },
      serviceTier: "inherit",
      openrouterServiceTier: "flex",
    },
  });
  assert.equal(config.thinkingLevel, "medium");
});

test("loads thinking_level and optional per-preset overrides", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    "thinking_level: high\npresets:\n  literary:\n    thinking_level: low\n    assets: {}\n",
  );
  const config = await loadConfig(root);
  assert.equal(config.thinkingLevel, "high");
  assert.equal(config.presets.literary.thinkingLevel, "low");

  await writeFile(path.join(root, ".pi", "writer.yaml"), "thinking_level: nope\n");
  await assert.rejects(
    () => loadConfig(root),
    /thinking_level must be one of: off, minimal, low, medium, high, xhigh, max/,
  );
});

test("loads and validates Gemini safety settings", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");

  // Modern toggle + value schema.
  await writeFile(
    configPath,
    "provider:\n  gemini:\n    safety_threshold: true\n    safety_threshold_value: OFF\n",
  );
  assert.deepEqual((await loadConfig(root)).provider.gemini.safety, {
    enabled: true,
    threshold: "OFF",
  });
  await writeFile(configPath, "provider:\n  gemini:\n    safety_threshold: false\n");
  assert.deepEqual((await loadConfig(root)).provider.gemini.safety, {
    enabled: false,
    threshold: "BLOCK_NONE",
  });

  // Legacy threshold-string form still parses (backward compatibility).
  await writeFile(configPath, "provider:\n  gemini:\n    safety_threshold: OFF\n");
  assert.deepEqual((await loadConfig(root)).provider.gemini.safety, {
    enabled: true,
    threshold: "OFF",
  });
  await writeFile(configPath, "provider:\n  gemini:\n    safety_threshold: inherit\n");
  assert.deepEqual((await loadConfig(root)).provider.gemini.safety, {
    enabled: false,
    threshold: "BLOCK_NONE",
  });
  await writeFile(configPath, "provider:\n  gemini:\n    safety_threshold: null\n");
  assert.deepEqual((await loadConfig(root)).provider.gemini.safety, {
    enabled: false,
    threshold: "BLOCK_NONE",
  });

  // Validation.
  await writeFile(configPath, "provider:\n  gemini:\n    safety_threshold: BLOCK_EVERYTHING\n");
  await assert.rejects(
    () => loadConfig(root),
    /provider\.gemini\.safety_threshold must be true or false/,
  );
  await writeFile(
    configPath,
    "provider:\n  gemini:\n    safety_threshold: true\n    safety_threshold_value: BLOCK_EVERYTHING\n",
  );
  await assert.rejects(
    () => loadConfig(root),
    /provider\.gemini\.safety_threshold_value must be one of/,
  );
  await writeFile(configPath, "provider:\n  gemini:\n    safety_threshold_value: OFF\n");
  await assert.rejects(
    () => loadConfig(root),
    /safety_threshold_value requires provider\.gemini\.safety_threshold to be a boolean/,
  );
  await writeFile(
    configPath,
    "provider:\n  gemini:\n    safety_threshold: OFF\n    safety_threshold_value: OFF\n",
  );
  await assert.rejects(
    () => loadConfig(root),
    /safety_threshold must be a boolean when safety_threshold_value is set/,
  );
});

test("loads and validates Gemini service tiers", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(configPath, "provider:\n  gemini:\n    service_tier: priority\n");
  assert.equal((await loadConfig(root)).provider.gemini.serviceTier, "priority");
  assert.deepEqual((await loadConfig(root)).provider.gemini.safety, {
    enabled: true,
    threshold: "BLOCK_NONE",
  });
  await writeFile(configPath, "provider:\n  gemini:\n    service_tier: inherit\n");
  assert.equal((await loadConfig(root)).provider.gemini.serviceTier, "inherit");
  await writeFile(configPath, "provider:\n  gemini:\n    service_tier: null\n");
  assert.equal((await loadConfig(root)).provider.gemini.serviceTier, "inherit");
  await writeFile(configPath, "provider:\n  gemini:\n    service_tier: turbo\n");
  await assert.rejects(() => loadConfig(root), /provider\.gemini\.service_tier must be one of/);
});

test("loads and validates the OpenRouter service tier override", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(
    configPath,
    "provider:\n  gemini:\n    service_tier: inherit\n    or_service_tier: flex\n",
  );
  const config = await loadConfig(root);
  assert.equal(config.provider.gemini.serviceTier, "inherit");
  assert.equal(config.provider.gemini.openrouterServiceTier, "flex");
  await writeFile(configPath, "provider:\n  gemini:\n    or_service_tier: null\n");
  assert.equal((await loadConfig(root)).provider.gemini.openrouterServiceTier, "flex");
  await writeFile(configPath, "provider:\n  gemini:\n    or_service_tier: turbo\n");
  await assert.rejects(() => loadConfig(root), /provider\.gemini\.or_service_tier must be one of/);
});

test("loads and validates the writer log level", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(configPath, "logs:\n  level: full\n");
  assert.equal((await loadConfig(root)).logs.level, "full");
  await writeFile(configPath, "logs:\n  level: off\n");
  assert.equal((await loadConfig(root)).logs.level, "off");
  await writeFile(configPath, "logs:\n  level: null\n");
  assert.equal((await loadConfig(root)).logs.level, "errors");
  await writeFile(configPath, "logs: {}\n");
  assert.equal((await loadConfig(root)).logs.level, "errors");
  await writeFile(configPath, "logs:\n  level: verbose\n");
  await assert.rejects(() => loadConfig(root), /logs\.level must be one of/);
});

test("loads and validates isolated execution limits", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(
    configPath,
    "execution:\n  max_estimated_input_tokens: 12000\n  max_output_tokens: 6000\n  repair_attempts: 0\n",
  );
  assert.deepEqual((await loadConfig(root)).execution, {
    maxEstimatedInputTokens: 12_000,
    maxOutputTokens: 6_000,
    repairAttempts: 0,
  });
  await writeFile(configPath, "execution:\n  repair_attempts: 2\n");
  await assert.rejects(() => loadConfig(root), /execution\.repair_attempts must be 0 or 1/);
  await writeFile(configPath, "execution:\n  max_output_tokens: 0\n");
  await assert.rejects(() => loadConfig(root), /must be greater than zero/);
});

test("loads and validates the Pi context inheritance policy", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(configPath, "pi:\n  context: inherited\n");
  assert.deepEqual((await loadConfig(root)).pi, { context: "inherited" });

  await writeFile(configPath, "pi:\n  context: repository\n");
  await assert.rejects(() => loadConfig(root), /pi\.context must be one of: project, inherited/);
});

test("defaults and validates the configurable beat callout grammar", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  assert.deepEqual((await loadConfig(root)).spec, {
    requireSealed: true,
    validator: null,
    calloutType: "tip",
    calloutSeparator: ", ",
  });

  await mkdir(path.join(root, ".pi"));
  const configPath = path.join(root, ".pi", "writer.yaml");
  await writeFile(configPath, "spec:\n  callout_type: scene\n  callout_separator: ' -> '\n");
  const config = await loadConfig(root);
  assert.equal(config.spec.calloutType, "scene");
  assert.equal(config.spec.calloutSeparator, " -> ");

  await writeFile(configPath, "spec:\n  callout_type: '[bad]'\n");
  await assert.rejects(() => loadConfig(root), /spec\.callout_type must be/);

  await writeFile(configPath, "spec:\n  callout_separator: ''\n");
  await assert.rejects(() => loadConfig(root), /spec\.callout_separator must be/);
});

test("reports a missing configured project directory", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    "paths:\n  lore: Missing\n  scenes: Scenes\n  specs: Specs\n",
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
manuscript:
  template: .pi/templates/chapter.md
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
  });
  assert.deepEqual(config.manuscript, { template: ".pi/templates/chapter.md" });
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
  assert.deepEqual(resolvePromptAssets(config, "focused", "draft"), {
    system: ".pi/presets/focused/system.md",
    append: undefined,
    instructions: [".pi/styles/rules.md"],
  });
  assert.deepEqual(resolvePromptAssets(config, "focused", "spec"), {
    system: ".pi/presets/focused/system.md",
    append: undefined,
    instructions: [".pi/presets/focused/spec.md"],
  });
  assert.deepEqual(resolvePromptAssets(config, "focused", "review"), {
    system: ".pi/presets/focused/system.md",
    append: undefined,
    instructions: [".pi/styles/rules.md"],
  });
  assert.deepEqual(resolvePromptAssets(config, "focused", "polish"), {
    system: ".pi/presets/focused/system.md",
    append: undefined,
    instructions: [".pi/styles/rules.md"],
  });
  assert.deepEqual(resolvePromptAssets(config, "focused", "line-edit"), {
    system: ".pi/presets/focused/system.md",
    append: undefined,
    instructions: [".pi/styles/rules.md"],
  });
  assert.equal(config.presets.empty.model, undefined);
  assert.deepEqual(resolvePromptAssets(config, "empty", "draft"), {
    system: undefined,
    append: undefined,
    instructions: [".pi/styles/rules.md"],
  });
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

  await writeFile(configPath, "continuity:\n  timeline: ../Timeline.md\n");
  await assert.rejects(
    () => loadConfig(root),
    /continuity\.timeline must stay within the project directory/,
  );

  await writeFile(configPath, "manuscript:\n  template: ../chapter.md\n");
  await assert.rejects(
    () => loadConfig(root),
    /manuscript\.template must stay within the project directory/,
  );
});

test("proseRules disables global style rules without removing preset prose instructions", async () => {
  const config = {
    ...defaultConfig,
    style: { ...defaultConfig.style, rules: ["global.md"] },
    profiles: {
      ...defaultConfig.profiles,
      draft: { ...defaultConfig.profiles.draft, proseRules: false },
    },
    presets: { focused: { assets: { prose: "preset-prose.md" } } },
  };
  assert.deepEqual(resolvePromptAssets(config, "focused", "draft").instructions, [
    "preset-prose.md",
  ]);
});

test("loads project-relative continuity settings", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  await mkdir(path.join(root, ".pi"));
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    "continuity:\n  timeline: Notes/Continuity.md\n  max_context_chars: 4200\n  require_on_commit: true\n",
  );
  const config = await loadConfig(root);
  assert.deepEqual(config.continuity, {
    timeline: "Notes/Continuity.md",
    maxContextChars: 4200,
    requireOnCommit: true,
  });
});

test("applies the project-root writer override to a shared .pi configuration", async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), "pi-creative-writing-"));
  const root = path.join(vault, "BarProject");
  await mkdir(path.join(root, ".pi"), { recursive: true });
  await writeFile(
    path.join(root, ".pi", "writer.yaml"),
    `style:
  system: .pi/shared/base-system.md
  append_system: .pi/shared/base-append.md
  rules: [.pi/shared/base-rules.md]
presets:
  creative:
    model: provider/base-model
    assets:
      system: .pi/shared/base-system.md
      prose: .pi/shared/base-prose.md
      review: .pi/shared/base-review.md
`,
  );
  await writeFile(
    path.join(root, "writer.override.yaml"),
    `style:
  rules: [.pi/shared/bar-language.md, .pi/shared/bar-style.md]
presets:
  creative:
    assets:
      prose: .pi/shared/bar-prose.md
      review: null
`,
  );

  const config = await loadConfig(root);
  assert.deepEqual(config.style, {
    system: ".pi/shared/base-system.md",
    appendSystem: ".pi/shared/base-append.md",
    rules: [".pi/shared/bar-language.md", ".pi/shared/bar-style.md"],
  });
  assert.equal(config.presets.creative.model, "provider/base-model");
  assert.deepEqual(config.presets.creative.assets, {
    system: ".pi/shared/base-system.md",
    prose: ".pi/shared/bar-prose.md",
  });
  assert.deepEqual(resolvePromptAssets(config, "creative", "draft"), {
    system: ".pi/shared/base-system.md",
    append: undefined,
    instructions: [
      ".pi/shared/bar-language.md",
      ".pi/shared/bar-style.md",
      ".pi/shared/bar-prose.md",
    ],
  });
  assert.deepEqual(resolvePromptAssets(config, "creative", "review"), {
    system: ".pi/shared/base-system.md",
    append: undefined,
    instructions: [
      ".pi/shared/bar-language.md",
      ".pi/shared/bar-style.md",
      ".pi/shared/bar-prose.md",
    ],
  });
});
