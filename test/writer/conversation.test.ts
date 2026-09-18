import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  registerConversationHooks,
  getConversationDiagnostics,
} from "../../src/pi/conversation.js";
import { loadConfig } from "../../src/project/config.js";
import { stream } from "@earendil-works/pi-ai/api/openai-completions";
import { type Model } from "@earendil-works/pi-ai";

async function project() {
  const root = await mkdtemp(path.join(os.tmpdir(), "writer-conversation-"));
  await Promise.all([
    mkdir(path.join(root, ".writer")),
    mkdir(path.join(root, "Specs")),
    mkdir(path.join(root, "Scenes")),
  ]);
  await writeFile(
    path.join(root, ".writer", "session.json"),
    JSON.stringify({ activeSpec: "Specs/1.1-10-Spec.md" }),
  );
  await writeFile(
    path.join(root, "Specs", "1.1-10-Spec.md"),
    "---\nstatus: sealed\nsealed: 2026-09-18\ntarget: Scenes/1.md\n---\n### Beat 1: Arrival (~100 words)\n\nMara arrives.\n",
  );
  await writeFile(
    path.join(root, "Specs", "1.1-20-Exec.md"),
    "---\nspec: 1.1-10-Spec.md\n---\n## Beat 1: Arrival\n\n- Status: drafting\n\n### Acceptance\n\n- [ ] Mara arrives.\n",
  );
  await writeFile(
    path.join(root, "Scenes", "1.md"),
    "> [!tip] Gate, 08:00\n\nCURRENT_FILE_PROSE\n",
  );
  return root;
}

function harness(root: string) {
  const hooks = new Map<string, (event: any, ctx: ExtensionContext) => Promise<any>>();
  registerConversationHooks({
    on: (name: string, hook: any) => hooks.set(name, hook),
  } as unknown as ExtensionAPI);
  const controller = new AbortController();
  const notices: string[] = [];
  const ctx = {
    cwd: root,
    abort: () => controller.abort(),
    sessionManager: { getSessionId: () => "session" },
    ui: { notify: (text: string) => notices.push(text), setStatus() {} },
  } as unknown as ExtensionContext;
  return {
    ctx,
    controller,
    notices,
    call: (name: string, event: any) => hooks.get(name)!(event, ctx),
  };
}

test("context hook refreshes filesystem prose on every request without altering story files", async () => {
  const root = await project();
  const h = harness(root);
  const ledgerPath = path.join(root, "Specs", "1.1-20-Exec.md");
  const before = await readFile(ledgerPath, "utf8");
  const messages = [{ role: "user", content: "Polish this", timestamp: 1 }];
  const output = await h.call("context", { messages });
  assert.match(JSON.stringify(output), /CURRENT_FILE_PROSE/);
  await writeFile(
    path.join(root, "Scenes", "1.md"),
    "> [!tip] Gate, 08:00\n\nUPDATED_FILE_PROSE\n",
  );
  const refreshed = await h.call("context", { messages });
  assert.match(JSON.stringify(refreshed), /UPDATED_FILE_PROSE/);
  assert.doesNotMatch(JSON.stringify(refreshed), /CURRENT_FILE_PROSE/);
  assert.equal(await readFile(ledgerPath, "utf8"), before);
  assert.equal(messages.length, 1);
  assert.equal(h.controller.signal.aborted, false);
  assert.equal(getConversationDiagnostics(h.ctx)?.blocked, false);
});

test("disabled and inactive writer sessions leave normal Pi history untouched", async () => {
  const root = await project();
  const h = harness(root);
  const messages = [{ role: "user", content: "hello", timestamp: 1 }];
  await writeFile(path.join(root, "writer.override.yaml"), "conversation:\n  enabled: false\n");
  assert.equal(await h.call("context", { messages }), undefined);
  await h.call("before_provider_request", { payload: "x".repeat(200_000) });
  assert.equal(h.controller.signal.aborted, false);
  await writeFile(path.join(root, ".writer", "session.json"), "{}");
  assert.equal(await h.call("context", { messages }), undefined);
});

test("fresh working context preserves ledger validation and accepted evidence after history trimming", async () => {
  const root = await project();
  const h = harness(root);
  await writeFile(
    path.join(root, "Specs", "1.1-20-Exec.md"),
    "---\nspec: 1.1-10-Spec.md\n---\n## Beat 1: Arrival\n\n- Status: validating\n\n### Validation\n\n- Result: pass\n\n### Acceptance\n\n- [x] Mara arrives.\n  - Evidence: CURRENT_FILE_PROSE shows Mara arriving.\n",
  );
  const output = await h.call("context", {
    messages: [{ role: "user", content: "Continue", timestamp: 1 }],
  });
  const text = JSON.stringify(output);
  assert.match(text, /passingValidation\\":true/);
  assert.match(text, /completeEvidence\\":true/);
  assert.match(text, /Evidence: CURRENT_FILE_PROSE shows Mara arriving/);
});

test("budget and config failures abort explicitly instead of falling back to unfiltered history", async () => {
  const root = await project();
  const h = harness(root);
  const output = await h.call("context", {
    messages: [{ role: "user", content: "x".repeat(100_000), timestamp: 1 }],
  });
  assert.equal(h.controller.signal.aborted, true);
  assert.deepEqual(output.messages, []);
  assert.match(h.notices[0], /max_history_chars/);
  const other = harness(root);
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "conversation:\n  max_history_chars: 0\n",
  );
  await other.call("context", { messages: [] });
  assert.equal(other.controller.signal.aborted, true);
});

test("provider request guard counts system and tool schemas as well as history", async () => {
  const root = await project();
  const h = harness(root);
  const payload = { messages: [], tools: [{ description: "x".repeat(170_000) }] };
  await h.call("before_provider_request", { payload });
  assert.equal(h.controller.signal.aborted, true);
  assert.equal(getConversationDiagnostics(h.ctx)?.payloadChars, JSON.stringify(payload).length);
  assert.match(h.notices[0], /max_request_chars/);
});

test("OpenAI-compatible provider adapter does not dispatch an oversized request after the guard aborts", async () => {
  const h = harness(await project());
  let fetches = 0;
  const model: Model<"openai-completions"> = {
    id: "test",
    name: "Test",
    api: "openai-completions",
    provider: "openrouter",
    baseUrl: "https://example.invalid/v1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 300_000,
    maxTokens: 100,
  };
  const response = await stream(
    model,
    {
      systemPrompt: "x".repeat(170_000),
      messages: [{ role: "user", content: "write", timestamp: 1 }],
    },
    {
      apiKey: "test-key",
      signal: h.controller.signal,
      maxRetries: 0,
      onPayload: async (payload) => {
        await h.call("before_provider_request", { payload });
      },
      fetch: async () => {
        fetches++;
        throw new Error("Network must not be reached");
      },
    },
  ).result();
  assert.equal(h.controller.signal.aborted, true);
  assert.equal(fetches, 0);
  assert.equal(response.stopReason, "aborted");
});

test("bounded writer sessions skip automatic whole-history summarization but allow manual compaction", async () => {
  const h = harness(await project());
  assert.deepEqual(await h.call("session_before_compact", { reason: "threshold" }), {
    cancel: true,
  });
  assert.deepEqual(await h.call("session_before_compact", { reason: "overflow" }), {
    cancel: true,
  });
  assert.equal(await h.call("session_before_compact", { reason: "manual" }), undefined);
});

test("conversation configuration validates budgets and literal pinned notes", async () => {
  const root = await project();
  for (const line of [
    "enabled: nope",
    "max_history_chars: -1",
    "recent_turns: 0",
    "max_request_chars: 0",
    "max_author_chars: -1",
    "author_notes: []",
  ]) {
    await writeFile(path.join(root, "writer.override.yaml"), `conversation:\n  ${line}\n`);
    await assert.rejects(loadConfig(root), /conversation\./);
  }
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "conversation:\n  recent_turns: 3\n  author_notes: Use British spelling.\n",
  );
  const config = await loadConfig(root);
  assert.equal(config.conversation.recentTurns, 3);
  assert.equal(config.conversation.authorNotes, "Use British spelling.");
});
