import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { stringify } from "yaml";
import { loadConfig } from "../../src/project/config.js";
import {
  defaultWorkflowPrompts,
  parseWorkflowPrompts,
  renderWorkflowPrompt,
  type WorkflowPromptName,
} from "../../src/project/workflow-prompts.js";

test("all centralized defaults validate and render without unresolved placeholders", () => {
  const prompts = parseWorkflowPrompts(defaultWorkflowPrompts);
  for (const name of Object.keys(prompts) as WorkflowPromptName[]) {
    const rendered = renderWorkflowPrompt(prompts, name, {
      spec: "Specs/1.md",
      beat: 2,
      instruction: "Tighten the dialogue.",
    });
    assert.match(rendered, /Specs\/1.md/);
    assert.doesNotMatch(rendered, /\{\{/);
  }
});

test("workflow overrides merge by name with defaults and project-local precedence", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-prompts-"));
  await mkdir(path.join(root, ".pi"));
  const base = {
    workflow_prompts: {
      polish: "Base {{spec}} {{beat}} {{instruction}}",
      line_edit: "Edit {{spec}}: {{instruction}}",
    },
  };
  await writeFile(path.join(root, ".pi", "writer.yaml"), stringify(base));
  await writeFile(
    path.join(root, "writer.override.yaml"),
    stringify({ workflow_prompts: { polish: "Local {{spec}} {{beat}} {{instruction}}" } }),
  );
  const config = await loadConfig(root);
  assert.equal(config.workflowPrompts.polish, "Local {{spec}} {{beat}} {{instruction}}");
  assert.equal(config.workflowPrompts.line_edit, base.workflow_prompts.line_edit);
  assert.equal(config.workflowPrompts.execute_next, defaultWorkflowPrompts.execute_next);
  assert.equal(defaultWorkflowPrompts.polish.startsWith("Polish only"), true);
});

test("invalid workflow mappings, names, values and placeholders fail configuration loading", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-prompts-"));
  await mkdir(path.join(root, ".pi"));
  for (const value of [
    null,
    [],
    "text",
    { typo: "text" },
    { polish: 2 },
    { polish: " " },
    { polish: null },
    { polish: "{{spec}} {{beat}} {{instruction}} {{typo}}" },
    { polish: "{{spec}} {{beat}}" },
    { polish: "{{spec}} {{beat}} {{instruction}} {{broken" },
    { line_edit: "{{spec}} {{instruction}} {{beat}}" },
  ]) {
    await writeFile(path.join(root, ".pi", "writer.yaml"), stringify({ workflow_prompts: value }));
    await assert.rejects(loadConfig(root), /workflow_prompts/);
  }
});

test("substitution is literal, single-pass and checks required runtime values", () => {
  const prompts = parseWorkflowPrompts({ polish: "{{ spec }} {{beat}}: {{instruction}}" });
  assert.equal(
    renderWorkflowPrompt(prompts, "polish", {
      spec: "Specs/$&.md",
      beat: 2,
      instruction: "Keep {{beat}} and $& literally.",
    }),
    "Specs/$&.md 2: Keep {{beat}} and $& literally.",
  );
  assert.throws(
    () => renderWorkflowPrompt(prompts, "polish", { spec: "Specs/1.md", beat: 2 }),
    /missing a value/,
  );
});
