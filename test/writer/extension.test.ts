import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import writerExtension from "../../src/index.js";

interface CapturedCommand {
  description?: string;
  handler(args: string, ctx: ExtensionCommandContext): Promise<void>;
}

interface CapturedTool {
  name: string;
}

type Hook = (event: unknown, ctx: ExtensionContext) => Promise<unknown>;

function harness() {
  const commands = new Map<string, CapturedCommand>();
  const tools: CapturedTool[] = [];
  const hooks = new Map<string, Hook>();
  const selectedModels: unknown[] = [];
  const thinkingLevels: unknown[] = [];
  const api = {
    registerCommand(name: string, command: CapturedCommand) {
      commands.set(name, command);
    },
    registerTool(tool: CapturedTool) {
      tools.push(tool);
    },
    on(name: string, hook: Hook) {
      hooks.set(name, hook);
    },
    async setModel(model: unknown) {
      selectedModels.push(model);
      return true;
    },
    setThinkingLevel(level: unknown) {
      thinkingLevels.push(level);
    },
  } as unknown as ExtensionAPI;
  writerExtension(api);
  return { commands, tools, hooks, selectedModels, thinkingLevels };
}

function context(root: string) {
  const notifications: Array<{ message: string; level?: string }> = [];
  const widgets: Array<{ id: string; lines: string[] }> = [];
  const ctx = {
    cwd: root,
    model: undefined,
    getSystemPrompt() {
      return "PI_BASE_SYSTEM";
    },
    getSystemPromptOptions() {
      return { cwd: root, contextFiles: [], selectedTools: ["read"], skills: [] };
    },
    ui: {
      notify(message: string, level?: string) {
        notifications.push({ message, level });
      },
      setWidget(id: string, lines: string[]) {
        widgets.push({ id, lines });
      },
      setStatus() {},
    },
  } as unknown as ExtensionCommandContext;
  return { ctx, notifications, widgets };
}

test("entry point registers one command, guarded tools, and lifecycle hooks", () => {
  const registered = harness();
  assert.deepEqual([...registered.commands.keys()], ["writer"]);
  assert.deepEqual(
    registered.tools.map((tool) => tool.name),
    [
      "writer_get_scene_for_edit",
      "writer_get_status",
      "writer_get_context",
      "writer_get_timeline",
      "writer_begin_correction",
      "writer_manage_active_beat",
      "writer_activate_revision",
      "writer_submit_active_beat",
      "writer_complete_active_beat",
      "writer_apply_scene_line_edit",
      "writer_apply_polish",
      "writer_record_continuity",
      "writer_replace_active_beat",
      "writer_record_gate",
      "writer_finalize",
    ],
  );
  assert.deepEqual(
    [...registered.hooks.keys()],
    [
      "tool_call",
      "before_agent_start",
      "session_before_compact",
      "context",
      "before_provider_headers",
      "before_provider_request",
      "message_end",
      "session_start",
      "session_shutdown",
    ],
  );
});

test("session start restores the active preset model when Pi starts with another model", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-extension-model-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
  ]);
  await Promise.all([
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      "presets:\n  literary:\n    model: provider/prose-model\n    assets: {}\n",
    ),
    writeFile(path.join(root, ".writer", "session.json"), '{"activePreset":"literary"}\n'),
  ]);
  const registered = harness();
  const hook = registered.hooks.get("session_start");
  assert.ok(hook);
  const observed = context(root);
  const presetModel = { provider: "provider", id: "prose-model" };
  Object.assign(observed.ctx, {
    model: { provider: "provider", id: "default-model" },
    modelRegistry: {
      find(provider: string, modelId: string) {
        return provider === presetModel.provider && modelId === presetModel.id
          ? presetModel
          : undefined;
      },
    },
  });

  await hook(
    { type: "session_start", reason: "startup" },
    observed.ctx as unknown as ExtensionContext,
  );

  assert.deepEqual(registered.selectedModels, [presetModel]);
  assert.deepEqual(registered.thinkingLevels, ["medium"]);
});

test("session start does not reselect an already restored preset model", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-extension-model-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
  ]);
  await Promise.all([
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      "presets:\n  literary:\n    model: provider/prose-model\n    assets: {}\n",
    ),
    writeFile(path.join(root, ".writer", "session.json"), '{"activePreset":"literary"}\n'),
  ]);
  const registered = harness();
  const hook = registered.hooks.get("session_start");
  assert.ok(hook);
  const observed = context(root);
  const presetModel = { provider: "provider", id: "prose-model" };
  Object.assign(observed.ctx, {
    model: presetModel,
    modelRegistry: { find: () => presetModel },
  });

  await hook(
    { type: "session_start", reason: "resume" },
    observed.ctx as unknown as ExtensionContext,
  );

  assert.deepEqual(registered.selectedModels, []);
  assert.deepEqual(registered.thinkingLevels, ["medium"]);
});

test("writer command routes help and reports unknown commands through one error boundary", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-extension-"));
  const registered = harness();
  const writer = registered.commands.get("writer");
  assert.ok(writer);
  const observed = context(root);
  await writer.handler("", observed.ctx);
  assert.match(observed.notifications.at(-1)?.message ?? "", /\/writer preset/);
  assert.match(observed.notifications.at(-1)?.message ?? "", /\/writer execute/);
  assert.doesNotMatch(observed.notifications.at(-1)?.message ?? "", /\/writer resume/);
  await writer.handler("unknown", observed.ctx);
  assert.equal(observed.notifications.at(-1)?.level, "error");
  assert.match(observed.notifications.at(-1)?.message ?? "", /^Usage: \/writer help/);
});

test("prompt hook ignores inactive workspaces but blocks turns for a broken active writer project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-extension-"));
  const registered = harness();
  const hook = registered.hooks.get("before_agent_start");
  assert.ok(hook);
  const inactive = context(root);
  assert.equal(
    await hook(
      { systemPrompt: "base", systemPromptOptions: {} },
      inactive.ctx as unknown as ExtensionContext,
    ),
    undefined,
  );

  await mkdir(path.join(root, ".writer"));
  await writeFile(
    path.join(root, ".writer", "session.json"),
    '{"activeSpec":"Specs/1.1-10-Spec.md"}\n',
  );
  const active = context(root);
  const result = (await hook(
    { systemPrompt: "base", systemPromptOptions: {} },
    active.ctx as unknown as ExtensionContext,
  )) as { systemPrompt: string };
  assert.match(result.systemPrompt, /<writer-harness-error>/);
  assert.match(result.systemPrompt, /Do not draft/);
  assert.deepEqual(active.widgets.at(-1)?.lines, ["Writer · blocked by project error"]);
});

test("prompt hook removes ancestor context even when no spec is active", async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), "writer-extension-vault-"));
  const root = path.join(vault, "NovelProject");
  await mkdir(root);
  const registered = harness();
  const hook = registered.hooks.get("before_agent_start");
  assert.ok(hook);
  const observed = context(root);
  const projectAgents = path.join(root, "AGENTS.md");
  const result = (await hook(
    {
      systemPrompt: `PI_BASE

<project_context>

Project-specific instructions and guidelines:

<project_instructions path="${path.join(vault, "AGENTS.md")}">
VAULT_AGENT_MARKER
</project_instructions>

<project_instructions path="${projectAgents}">
PROJECT_AGENT_MARKER
</project_instructions>

</project_context>
`,
      systemPromptOptions: {
        cwd: root,
        selectedTools: [],
        skills: [],
        contextFiles: [
          { path: path.join(vault, "AGENTS.md"), content: "VAULT_AGENT_MARKER" },
          { path: projectAgents, content: "PROJECT_AGENT_MARKER" },
        ],
      },
    },
    observed.ctx as unknown as ExtensionContext,
  )) as { systemPrompt: string; message: { content: string } };
  assert.doesNotMatch(result.systemPrompt, /VAULT_AGENT_MARKER/);
  assert.match(result.systemPrompt, /PROJECT_AGENT_MARKER/);
});

test("prompt hook replaces Pi's base prompt with the preset system asset", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-extension-preset-"));
  await Promise.all([
    mkdir(path.join(root, ".pi"), { recursive: true }),
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Lore")),
    mkdir(path.join(root, "Scenes")),
    mkdir(path.join(root, "Specs")),
  ]);
  await Promise.all([
    writeFile(
      path.join(root, ".pi", "writer.yaml"),
      "style:\n  rules: [.pi/global-prose.md]\nprofiles:\n  draft:\n    prose: true\npresets:\n  precise:\n    assets:\n      system: .pi/preset-system.md\n      append: .pi/preset-append.md\n",
    ),
    writeFile(
      path.join(root, ".pi", "preset-system.md"),
      "PRESET_SYSTEM_MARKER: Narration must remain in close third person.\r\nSECOND_SYSTEM_LINE\r\n",
    ),
    writeFile(path.join(root, ".pi", "preset-append.md"), "PRESET_APPEND_MARKER\n"),
    writeFile(path.join(root, ".pi", "global-prose.md"), "GLOBAL_PROSE_MARKER\n"),
    writeFile(
      path.join(root, "Specs", "1.1-10-Spec.md"),
      "---\nstatus: sealed\nsealed: now\ntarget: Scenes/1.md\n---\n\n### Beat 1: Arrival (~10 words)\n\n### Acceptance\n\n- Arrival is shown.\n",
    ),
    writeFile(
      path.join(root, "Specs", "1.1-20-Exec.md"),
      "---\nspec: 1.1-10-Spec.md\n---\n\n## Beat 1: Arrival\n\n- Status: drafting\n\n### Acceptance\n\n- [ ] Arrival is shown.\n",
    ),
    writeFile(path.join(root, "Scenes", "1.md"), ""),
    writeFile(
      path.join(root, ".writer", "session.json"),
      '{"activeSpec":"Specs/1.1-10-Spec.md","activePreset":"precise","mode":"draft"}\n',
    ),
  ]);
  const registered = harness();
  const hook = registered.hooks.get("before_agent_start");
  assert.ok(hook);
  const observed = context(root);
  const result = (await hook(
    {
      systemPrompt: "PI_BASE_SYSTEM",
      systemPromptOptions: {
        cwd: root,
        selectedTools: ["read"],
        appendSystemPrompt: "PI_APPEND_SYSTEM",
        contextFiles: [{ path: "AGENTS.md", content: "PROJECT_AGENT_MARKER" }],
        skills: [],
      },
    },
    observed.ctx as unknown as ExtensionContext,
  )) as { systemPrompt: string; message: { content: string } };
  assert.doesNotMatch(result.systemPrompt, /PI_BASE_SYSTEM/);
  assert.match(result.systemPrompt, /^PRESET_SYSTEM_MARKER/);
  assert.match(
    result.systemPrompt,
    /PRESET_SYSTEM_MARKER: Narration must remain in close third person/,
  );
  assert.match(result.systemPrompt, /PI_APPEND_SYSTEM/);
  assert.match(result.systemPrompt, /PRESET_APPEND_MARKER/);
  assert.match(result.systemPrompt, /PROJECT_AGENT_MARKER/);
  assert.match(result.systemPrompt, /GLOBAL_PROSE_MARKER/);
  assert.match(result.systemPrompt, /<writer-harness>/);
  assert.doesNotMatch(result.systemPrompt, /PRECEDING BEAT/);
  assert.match(result.message.content, /PRECEDING BEAT/);

  await writeFile(
    path.join(root, "Specs", "1.1-20-Exec.md"),
    "---\nspec: 1.1-10-Spec.md\n---\n\n## Beat 1: Arrival\n\n- Status: passed\n\n### Acceptance\n\n- [x] Arrival is shown.\n",
  );
  const completed = (await hook(
    {
      systemPrompt: "PI_BASE_SYSTEM",
      systemPromptOptions: {
        cwd: root,
        selectedTools: ["read"],
        appendSystemPrompt: "PI_APPEND_SYSTEM",
        contextFiles: [{ path: "AGENTS.md", content: "PROJECT_AGENT_MARKER" }],
        skills: [],
      },
    },
    observed.ctx as unknown as ExtensionContext,
  )) as { systemPrompt: string; message?: { content: string } };
  assert.doesNotMatch(completed.systemPrompt, /<writer-harness>|PRECEDING BEAT/);
  assert.equal(completed.message, undefined);
  await writeFile(
    path.join(root, "Specs", "1.1-20-Exec.md"),
    "---\nspec: 1.1-10-Spec.md\n---\n\n## Beat 1: Arrival\n\n- Status: drafting\n\n### Acceptance\n\n- [ ] Arrival is shown.\n",
  );

  const writer = registered.commands.get("writer");
  assert.ok(writer);
  await writer.handler("debug revise the arrival", observed.ctx);
  const debug = observed.notifications.at(-1)?.message ?? "";
  assert.match(debug, /userPrompt: revise the arrival/);
  assert.match(
    debug,
    /stableSystemPrompt:\n\s+delivery: system\n\s+chars: \d+\n\s+containsWriterHarness: true\n\s+containsBeatProse: false/,
  );
  assert.match(
    debug,
    /transientWriterContext:\n\s+delivery: hidden custom message converted by Pi to user-role context\n\s+chars: \d+\n\s+containsWriterHarness: false\n\s+containsBeatProse: true/,
  );
  assert.match(
    debug,
    /\n\n# ={40,}\n# STABLE SYSTEM PROMPT — CACHEABLE FOR THE ACTIVE OPERATION AND LOADOUT\n# ={40,}\nsystemPrompt:/,
  );
  assert.match(debug, /# TRANSIENT WRITER CONTEXT — REFRESHED FROM FILES FOR THIS TURN/);
  assert.match(
    debug,
    /\n\n# ={40,}\n# SIMULATED USER PROMPT — OPTIONAL DEBUG INPUT; NO MODEL TURN WAS SENT\n# ={40,}\nuserPrompt:/,
  );
  assert.match(debug, /systemPrompt: \|-?\n  PRESET_SYSTEM_MARKER/);
  assert.match(debug, /\n  SECOND_SYSTEM_LINE/);
  assert.match(debug, /<writer-harness>/);
  assert.match(debug, /GLOBAL_PROSE_MARKER/);
  assert.doesNotMatch(debug, /PI_BASE_SYSTEM/);
  assert.match(debug, /supplemental:\n\s+- \.pi\/global-prose\.md/);
  assert.doesNotMatch(debug, /\\n/);
  assert.doesNotMatch(debug, /\\r|\r/);

  await writer.handler("debug", observed.ctx);
  assert.match(observed.notifications.at(-1)?.message ?? "", /userPrompt: ""/);
});

test("debug previews system composition without an active spec", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-extension-debug-"));
  await mkdir(path.join(root, ".pi"), { recursive: true });
  await Promise.all([
    writeFile(path.join(root, ".pi", "SYSTEM.md"), "SYSTEM_WITHOUT_SPEC\n"),
    writeFile(path.join(root, ".pi", "APPEND_SYSTEM.md"), "APPEND_WITHOUT_SPEC\n"),
  ]);
  const registered = harness();
  const writer = registered.commands.get("writer");
  assert.ok(writer);
  const observed = context(root);
  await writer.handler("debug", observed.ctx);
  const debug = observed.notifications.at(-1)?.message ?? "";
  assert.match(debug, /activeSpec: null/);
  assert.match(debug, /contextStatus: omitted because no active spec is selected/);
  assert.match(debug, /containsWriterHarness: false/);
  assert.match(debug, /containsBeatProse: false/);
  assert.match(debug, /systemPrompt: \|-?\n  SYSTEM_WITHOUT_SPEC/);
  assert.match(debug, /contextMessage: ""/);
});

test("context hook removes all legacy transient writer context messages", async () => {
  const hook = harness().hooks.get("context");
  assert.ok(hook);
  const messages = [
    { role: "user", content: "draft" },
    { role: "custom", customType: "pi-creative-writing-context", content: "old" },
    { role: "assistant", content: [] },
    { role: "custom", customType: "pi-creative-writing-context", content: "current" },
  ];
  const result = (await hook({ messages }, context("/").ctx as unknown as ExtensionContext)) as {
    messages: Array<{ content: unknown }>;
  };
  assert.deepEqual(
    result.messages.map((message) => message.content),
    ["draft", []],
  );
});
