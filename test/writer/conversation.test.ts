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
import {
  geminiPassthroughSafetySettings,
  geminiSafetySettings,
} from "../../src/project/gemini-safety.js";
import { stream } from "@earendil-works/pi-ai/api/openai-completions";
import { type Model, normalizeContext } from "@earendil-works/pi-ai";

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
    call: (name: string, event: any, context: ExtensionContext = ctx) =>
      hooks.get(name)!(event, context),
  };
}

test("context hook retains fresh workflow state without duplicating story context", async () => {
  const root = await project();
  const h = harness(root);
  const ledgerPath = path.join(root, "Specs", "1.1-20-Exec.md");
  const before = await readFile(ledgerPath, "utf8");
  const messages = [{ role: "user", content: "Polish this", timestamp: 1 }];
  const output = await h.call("context", { messages });
  assert.doesNotMatch(JSON.stringify(output), /CURRENT_FILE_PROSE/);
  await writeFile(
    path.join(root, "Scenes", "1.md"),
    "> [!tip] Gate, 08:00\n\nUPDATED_FILE_PROSE\n",
  );
  const refreshed = await h.call("context", { messages });
  assert.doesNotMatch(JSON.stringify(refreshed), /UPDATED_FILE_PROSE/);
  assert.doesNotMatch(JSON.stringify(refreshed), /CURRENT_FILE_PROSE/);
  assert.equal(await readFile(ledgerPath, "utf8"), before);
  assert.equal(messages.length, 1);
  assert.equal(h.controller.signal.aborted, false);
  assert.equal(getConversationDiagnostics(h.ctx)?.blocked, false);
});

test("context hook keeps only the latest transient writer context for an active project", async () => {
  const h = harness(await project());
  const output = await h.call("context", {
    messages: [
      { role: "user", content: "Draft", timestamp: 1 },
      {
        role: "custom",
        customType: "pi-creative-writing-context",
        content: "STALE_WRITER_CONTEXT",
        timestamp: 2,
      },
      {
        role: "custom",
        customType: "pi-creative-writing-context",
        content: "CURRENT_WRITER_CONTEXT",
        timestamp: 3,
      },
    ],
  });
  const text = JSON.stringify(output);
  assert.match(text, /CURRENT_WRITER_CONTEXT/);
  assert.doesNotMatch(text, /STALE_WRITER_CONTEXT/);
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

test("before_provider_request scopes safety settings and service tiers by route", async () => {
  const h = harness(await project());
  const abortSignal = new AbortController().signal;
  const native = {
    model: "gemini-2.5-pro",
    contents: [],
    config: { abortSignal, maxOutputTokens: 1024 },
  };
  const rewritten = await h.call("before_provider_request", { payload: native });
  assert.equal(rewritten.config.abortSignal, abortSignal);
  assert.equal(rewritten.config.serviceTier, undefined);
  assert.deepEqual(rewritten.config.safetySettings, geminiSafetySettings("BLOCK_NONE"));
  const openrouter = {
    model: "google/gemini-2.5-flash",
    messages: [{ role: "user", content: "write" }],
    stream: true,
  };
  const routed = await h.call("before_provider_request", { payload: openrouter }, {
    ...h.ctx,
    model: { provider: "openrouter", id: "google/gemini-2.5-flash" },
  } as ExtensionContext);
  assert.equal(routed.stream, true);
  assert.equal(routed.service_tier, "flex");
  assert.deepEqual(routed.safety_settings, geminiPassthroughSafetySettings("BLOCK_NONE"));
  const diagnostics = getConversationDiagnostics(h.ctx);
  assert.equal(diagnostics?.geminiRoute, "openrouter");
  assert.equal(diagnostics?.geminiSafetyApplied, true);
  assert.equal(diagnostics?.geminiServiceTierApplied, true);
  const other = { model: "anthropic/claude-sonnet-4", messages: [] };
  assert.equal(await h.call("before_provider_request", { payload: other }), undefined);
});

test("Gemini safety rewrite still runs when conversation filtering is disabled", async () => {
  const root = await project();
  await writeFile(path.join(root, "writer.override.yaml"), "conversation:\n  enabled: false\n");
  const h = harness(root);
  const routed = await h.call("before_provider_request", {
    payload: { model: "gemini-2.5-flash", contents: [], config: {} },
  });
  assert.equal(routed.config.serviceTier, undefined);
  assert.deepEqual(routed.config.safetySettings, geminiSafetySettings("BLOCK_NONE"));
});

test("Gemini safety rewrite is skipped when the threshold is inherit", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "provider:\n  gemini:\n    safety_threshold: inherit\n",
  );
  const h = harness(root);
  const payload = { model: "google/gemini-2.5-flash", messages: [] };
  const routed = await h.call("before_provider_request", { payload }, {
    ...h.ctx,
    model: { provider: "openrouter", id: "google/gemini-2.5-flash" },
  } as ExtensionContext);
  assert.equal(routed.safety_settings, undefined);
  assert.equal(routed.service_tier, "flex");
});

test("Gemini Flex routing is skipped when every service tier is inherit", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "provider:\n  gemini:\n    safety_threshold: inherit\n    service_tier: inherit\n    or_service_tier: inherit\n",
  );
  const h = harness(root);
  const payload = { model: "google/gemini-2.5-flash", messages: [] };
  assert.equal(await h.call("before_provider_request", { payload }), undefined);
});

test("Vertex Gemini Flex requests receive PayGo headers", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "provider:\n  gemini:\n    service_tier: flex\n",
  );
  const h = harness(root);
  const headers: Record<string, string | null> = {};
  await h.call("before_provider_headers", { headers }, {
    ...h.ctx,
    model: { provider: "google-vertex", id: "gemini-2.5-flash" },
  } as ExtensionContext);
  assert.equal(headers["X-Vertex-AI-LLM-Shared-Request-Type"], "flex");
  assert.equal(headers["X-Vertex-AI-LLM-Request-Type"], "shared");
  assert.equal(headers["X-Server-Timeout"], "600");
  const ignored: Record<string, string | null> = {};
  await h.call("before_provider_headers", { headers: ignored }, {
    ...h.ctx,
    model: { provider: "openrouter", id: "google/gemini-2.5-flash" },
  } as ExtensionContext);
  assert.deepEqual(ignored, {});
});

test("direct Google Gemini Flex requests receive the server timeout header", async () => {
  const root = await project();
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "provider:\n  gemini:\n    service_tier: flex\n",
  );
  const h = harness(root);
  const headers: Record<string, string | null> = {};
  await h.call("before_provider_headers", { headers }, {
    ...h.ctx,
    model: { provider: "google", id: "gemini-3.8-flash" },
  } as ExtensionContext);
  assert.equal(headers["X-Server-Timeout"], "600");
  assert.equal(headers["X-Vertex-AI-LLM-Shared-Request-Type"], undefined);
  const inherited: Record<string, string | null> = {};
  await writeFile(
    path.join(root, "writer.override.yaml"),
    "provider:\n  gemini:\n    service_tier: inherit\n",
  );
  await h.call("before_provider_headers", { headers: inherited }, {
    ...h.ctx,
    model: { provider: "google", id: "gemini-3.8-flash" },
  } as ExtensionContext);
  assert.deepEqual(inherited, {});
});

test("Vertex headers preserve explicit values and deletion markers regardless of casing", async () => {
  const h = harness(await project());
  for (const value of ["priority", null]) {
    const headers = {
      "x-vertex-ai-llm-shared-request-type": value,
      "X-VERTEX-AI-LLM-REQUEST-TYPE": null,
      "x-server-timeout": "120",
    };
    const before = { ...headers };
    await h.call("before_provider_headers", { headers }, {
      ...h.ctx,
      model: { provider: "google-vertex", id: "gemini-2.5-flash" },
    } as ExtensionContext);
    assert.deepEqual(headers, before);
  }
});

test("OpenAI-compatible adapter sends the OpenRouter tier and safety envelope", async () => {
  const h = harness(await project());
  let body: { safety_settings?: unknown; service_tier?: unknown } | undefined;
  const model: Model<"openai-completions"> = {
    id: "google/gemini-2.5-flash",
    name: "Gemini",
    api: "openai-completions",
    provider: "openrouter",
    baseUrl: "https://example.invalid/v1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 100,
  };
  await stream(
    model,
    normalizeContext({ messages: [{ role: "user", content: "write", timestamp: 1 }] }),
    {
      apiKey: "test-key",
      maxRetries: 0,
      onPayload: async (payload) => {
        const next = await h.call("before_provider_request", { payload }, {
          ...h.ctx,
          model: { provider: "openrouter", id: "google/gemini-2.5-flash" },
        } as ExtensionContext);
        return next ?? payload;
      },
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return new Response("data: [DONE]\n\n", {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    },
  ).result();
  assert.deepEqual(body?.safety_settings, geminiPassthroughSafetySettings("BLOCK_NONE"));
  assert.equal(body?.service_tier, "flex");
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
    normalizeContext({
      systemPrompt: "x".repeat(170_000),
      messages: [{ role: "user", content: "write", timestamp: 1 }],
    }),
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
