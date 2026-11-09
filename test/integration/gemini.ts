import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { type Model, type Message, normalizeContext } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { stream } from "@earendil-works/pi-ai/api/google-generative-ai";
import { stream as routerStream } from "@earendil-works/pi-ai/api/openai-completions";
import { defaultConfig } from "../../src/project/config.js";
import { applyGeminiRequestPolicy, isGeminiServiceTier } from "../../src/project/gemini-request.js";
import { selectWriterHistory } from "../../src/prompt/history.js";

// Opt-in live test: synthetic tool results only; no manuscript or session is loaded.
const router = process.argv.includes("--openrouter");
const apiKey = router
  ? (process.env.OPENROUTER_API_KEY ??
    JSON.parse(
      await readFile(
        path.join(
          process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), ".pi", "agent"),
          "auth.json",
        ),
        "utf8",
      ),
    ).openrouter?.key)
  : (process.env.GEMINI_API_KEY ??
    (await readFile(process.env.GEMINI_KEY_FILE ?? "gemini.test.key", "utf8")).trim());
assert.ok(typeof apiKey === "string" && apiKey.length > 0, "Missing provider API key");
const tier = process.env.GEMINI_SERVICE_TIER ?? defaultConfig.provider.gemini.serviceTier;
assert.ok(isGeminiServiceTier(tier), "Invalid GEMINI_SERVICE_TIER");
const policy = { ...defaultConfig.provider.gemini, serviceTier: tier };
const model: Model<"google-generative-ai"> = {
  id: process.env.GEMINI_MODEL ?? "gemini-3.8-flash",
  name: "Gemini signature test",
  api: "google-generative-ai",
  provider: "google",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  reasoning: true,
  input: ["text"],
  contextWindow: 1048576,
  maxTokens: 8192,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const tools = [
  {
    name: "writer_manage_active_beat",
    description: "Commit the synthetic beat",
    parameters: Type.Object({ action: Type.Literal("commit") }),
  },
];
const history: Message[] = [
  {
    role: "user",
    content:
      "Plan a mystery with three characters whose alibis conflict. Consider each possible culprit, then call writer_manage_active_beat to commit. After each result, follow the tool-choice setting; otherwise say done.",
    timestamp: 1,
  },
];
const reasoning = process.argv.includes("--high") ? "high" : "low";

async function request(label: string, messages: Message[], applyPolicy: boolean, call = false) {
  const before = JSON.stringify(messages);
  const options = {
    apiKey,
    maxTokens: 4096,
    signal: AbortSignal.timeout(55_000),
    onPayload: applyPolicy
      ? (payload: unknown) => applyGeminiRequestPolicy(payload, policy)
      : undefined,
  };
  const response = await (
    router
      ? routerStream(
          {
            ...model,
            id: `google/${model.id}`,
            provider: "openrouter",
            api: "openai-completions",
            baseUrl: "https://openrouter.ai/api/v1",
          },
          normalizeContext({ messages, tools }),
          { ...options, toolChoice: call ? "required" : "none", reasoningEffort: reasoning },
        )
      : stream(model, normalizeContext({ messages, tools }), {
          ...options,
          toolChoice: call ? "any" : "none",
          thinking: { enabled: true, level: reasoning === "high" ? "HIGH" : "LOW" },
        })
  ).result();
  // Never print credentials, signatures, or raw payloads.
  console.log(
    JSON.stringify({
      provider: router ? "openrouter" : "google",
      model: model.id,
      label,
      stopReason: response.stopReason,
      error: response.errorMessage?.replaceAll(apiKey, "[REDACTED]"),
    }),
  );
  assert.equal(JSON.stringify(messages), before, "Provider adapter mutated history");
  assert.ok(
    response.stopReason === "stop" || response.stopReason === "toolUse",
    `${label}: request failed (see sanitized status above)`,
  );
  return response;
}

for (let beat = 1; beat <= 2; beat++) {
  const response = await request(`tool-step-${beat}`, history, true, true);
  const calls = response.content.filter((part) => part.type === "toolCall");
  assert.ok(calls.length, "Expected a live tool call");
  assert.ok(
    response.content.some(
      (part) =>
        (part.type === "toolCall" && part.thoughtSignature) ||
        (part.type === "thinking" && part.thinkingSignature) ||
        (part.type === "text" && part.textSignature),
    ),
    "Expected live signed replay metadata",
  );
  history.push(response);
  for (const call of calls)
    history.push({
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: "text", text: `Synthetic beat ${beat} committed.` }],
      details: { beat, complete: false, nextBeat: beat + 1 },
      isError: false,
      timestamp: beat + 1,
    });
}
await request("unfiltered-without-policy", history, false);
await request("unfiltered-with-policy", history, true);
const selected = selectWriterHistory(history, defaultConfig.conversation, "Beat 3 pending");
assert.deepEqual(
  selected.messages.slice(1),
  history,
  "Signed steps were discarded at a commit boundary",
);
await request("filtered-with-policy", selected.messages as Message[], true);
console.log(
  "PASS: sequential signed calls survive commits, filtering, and provider policy changes.",
);
