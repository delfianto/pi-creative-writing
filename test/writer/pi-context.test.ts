import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { applyPiContextPolicy } from "../../src/prompt/pi-context.js";

const project = path.resolve("/vault/FooProject");
const options = {
  cwd: project,
  selectedTools: [],
  skills: [],
  contextFiles: [
    { path: "/vault/AGENTS.md", content: "VAULT_CONTEXT_MARKER" },
    { path: path.join(project, "AGENTS.md"), content: "PROJECT_CONTEXT_MARKER" },
    { path: "notes/CLAUDE.md", content: "NESTED_CONTEXT_MARKER" },
  ],
};

test("project context policy removes ancestor files from the rebuilt system prompt", () => {
  const originalSystem = `ORIGINAL_SYSTEM

<project_context>

Project-specific instructions and guidelines:

<project_instructions path="/vault/AGENTS.md">
VAULT_CONTEXT_MARKER
</project_instructions>

<project_instructions path="${path.join(project, "AGENTS.md")}">
PROJECT_CONTEXT_MARKER
</project_instructions>

<project_instructions path="notes/CLAUDE.md">
NESTED_CONTEXT_MARKER
</project_instructions>

</project_context>
`;
  const result = applyPiContextPolicy(project, "project", originalSystem, options);
  assert.deepEqual(result.discoveredContextPaths, [
    "/vault/AGENTS.md",
    path.join(project, "AGENTS.md"),
    "notes/CLAUDE.md",
  ]);
  assert.deepEqual(result.excludedContextPaths, ["/vault/AGENTS.md"]);
  assert.deepEqual(result.deliveredContextPaths, [
    path.join(project, "AGENTS.md"),
    "notes/CLAUDE.md",
  ]);
  assert.doesNotMatch(result.systemPrompt, /VAULT_CONTEXT_MARKER/);
  assert.match(result.systemPrompt, /ORIGINAL_SYSTEM/);
  assert.match(result.systemPrompt, /PROJECT_CONTEXT_MARKER/);
  assert.match(result.systemPrompt, /NESTED_CONTEXT_MARKER/);
});

test("inherited context policy preserves Pi's prompt and context files", () => {
  const result = applyPiContextPolicy(project, "inherited", "ORIGINAL_SYSTEM", options);
  assert.equal(result.systemPrompt, "ORIGINAL_SYSTEM");
  assert.deepEqual(result.excludedContextPaths, []);
  assert.equal(result.options.contextFiles?.length, 3);
});

test("project context policy removes an empty project-context wrapper", () => {
  const onlyAncestor = {
    ...options,
    contextFiles: [{ path: "/vault/AGENTS.md", content: "VAULT_CONTEXT_MARKER" }],
  };
  const result = applyPiContextPolicy(
    project,
    "project",
    `BASE

<project_context>

Project-specific instructions and guidelines:

<project_instructions path="/vault/AGENTS.md">
VAULT_CONTEXT_MARKER
</project_instructions>

</project_context>
`,
    onlyAncestor,
  );
  assert.equal(result.systemPrompt, "BASE");
  assert.deepEqual(result.options.contextFiles, []);
});
