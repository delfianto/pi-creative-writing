import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { type AssistantMessage, normalizeContext } from "@earendil-works/pi-ai";
import { stream } from "@earendil-works/pi-ai/api/google-generative-ai";
import { applyGeminiRequestPolicy } from "../../src/project/gemini-request.js";
import {
  applyGeminiSafetySettings,
  geminiPassthroughSafetySettings,
  geminiSafetySettings,
} from "../../src/project/gemini-safety.js";
import { createPiTimelineAnalyzer } from "../../src/timeline/bootstrap/analyzer.js";

const settings = geminiSafetySettings("BLOCK_NONE");

test("native Google adapter serializes safety and Flex into the actual HTTP body", async () => {
  let body: Record<string, unknown> | undefined;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    body = JSON.parse(Buffer.concat(chunks).toString());
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(
      `data: ${JSON.stringify({
        candidates: [
          { content: { role: "model", parts: [{ text: "Hello" }] }, finishReason: "STOP" },
        ],
      })}\n\n`,
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const result = await stream(
      {
        id: "gemini-2.5-flash",
        name: "Gemini",
        api: "google-generative-ai",
        provider: "google",
        baseUrl: `http://127.0.0.1:${address.port}`,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 100,
      },
      normalizeContext({ messages: [{ role: "user", content: "Hello", timestamp: 1 }] }),
      {
        apiKey: "test-key",
        maxRetries: 0,
        onPayload: (payload) =>
          applyGeminiRequestPolicy(payload, {
            safety: { enabled: true, threshold: "BLOCK_NONE" },
            serviceTier: "flex",
            openrouterServiceTier: "flex",
          }),
      },
    ).result();
    assert.equal(result.stopReason, "stop", result.errorMessage ?? "Native Google request failed");
    assert.deepEqual(body?.safetySettings, settings);
    assert.equal(body?.serviceTier, "flex");
    assert.equal(body?.config, undefined);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
});

test("rewrites native Google and Vertex SDK payloads without dropping abortSignal", () => {
  const abortSignal = new AbortController().signal;
  const payload = {
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: "write" }] }],
    config: { abortSignal, systemInstruction: "author" },
  };
  const next = applyGeminiSafetySettings(payload, {
    enabled: true,
    threshold: "BLOCK_NONE",
  }) as typeof payload & {
    config: { safetySettings: unknown };
  };
  assert.notEqual(next, payload);
  assert.equal(next.config.abortSignal, abortSignal);
  assert.equal(next.config.systemInstruction, "author");
  assert.deepEqual(next.config.safetySettings, settings);
});

test("leaves unrouted chat-compatible Gemini payloads to the gateway", () => {
  const payload = {
    model: "google/gemini-2.5-flash",
    messages: [{ role: "user", content: "write" }],
    stream: true,
    temperature: 0.8,
  };
  assert.equal(
    applyGeminiSafetySettings(payload, { enabled: true, threshold: "BLOCK_NONE" }),
    payload,
  );
  assert.equal(
    applyGeminiSafetySettings(payload, { enabled: true, threshold: "BLOCK_NONE" }, "openai"),
    payload,
  );
});

test("passes safety settings through OpenRouter's documented Gemini envelope", () => {
  const payload = {
    model: "google/gemini-3.1-pro-preview",
    messages: [{ role: "user", content: "write" }],
    stream: true,
    temperature: 0.8,
  };
  const next = applyGeminiSafetySettings(
    payload,
    { enabled: true, threshold: "OFF" },
    "openrouter",
  ) as typeof payload & {
    safety_settings: { category: string; threshold: string }[];
  };
  assert.notEqual(next, payload);
  assert.equal(next.stream, true);
  assert.equal(next.temperature, 0.8);
  assert.deepEqual(next.safety_settings, [
    { category: "HARM_CATEGORY_HARASSMENT", threshold: "OFF" },
    { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "OFF" },
    { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "OFF" },
    { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "OFF" },
    { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "OFF" },
  ]);
});

test("does not inject or replace vendor fields in Google-compatible chat requests", () => {
  const payload = {
    model: "gemini-2.5-flash",
    messages: [],
    extra_body: { google: { cached_content: "cachedContents/test" } },
    safety_settings: [{ category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_ONLY_HIGH" }],
  };
  assert.equal(applyGeminiSafetySettings(payload, { enabled: true, threshold: "OFF" }), payload);
  assert.equal(
    applyGeminiSafetySettings(payload, { enabled: true, threshold: "OFF" }, "openrouter"),
    payload,
  );
});

test("leaves non-Gemini payloads and inherit mode unchanged", () => {
  const openai = { model: "openai/gpt-5", messages: [] };
  const claude = { model: "anthropic/claude-sonnet-4", messages: [] };
  const gemini = {
    model: "gemini-2.5-flash",
    contents: [],
    config: {},
  };
  assert.equal(
    applyGeminiSafetySettings(openai, { enabled: true, threshold: "BLOCK_NONE" }),
    openai,
  );
  assert.equal(
    applyGeminiSafetySettings(claude, { enabled: true, threshold: "BLOCK_NONE" }),
    claude,
  );
  assert.equal(
    applyGeminiSafetySettings("not-a-payload", { enabled: true, threshold: "BLOCK_NONE" }),
    "not-a-payload",
  );
  assert.equal(
    applyGeminiSafetySettings(gemini, { enabled: false, threshold: "BLOCK_NONE" }),
    gemini,
  );
});

test("does not clone a payload that already has the requested settings", () => {
  const payload = {
    model: "gemini-2.5-flash",
    contents: [],
    config: { safetySettings: settings },
  };
  assert.equal(
    applyGeminiSafetySettings(payload, { enabled: true, threshold: "BLOCK_NONE" }),
    payload,
  );
  const routed = {
    model: "google/gemini-2.5-flash",
    messages: [],
    safety_settings: geminiPassthroughSafetySettings("BLOCK_NONE"),
  };
  assert.equal(
    applyGeminiSafetySettings(routed, { enabled: true, threshold: "BLOCK_NONE" }, "openrouter"),
    routed,
  );
});

test("timeline analyzer applies the rewriter on isolated complete payloads", async () => {
  let rewritten: unknown;
  const analyzer = await createPiTimelineAnalyzer({
    model: { provider: "google", id: "gemini-2.5-flash" } as never,
    modelRegistry: {
      async complete(
        _model: unknown,
        _context: unknown,
        options: { onPayload?: (payload: unknown) => unknown },
      ) {
        rewritten = options.onPayload?.({
          model: "gemini-2.5-flash",
          contents: [],
          config: {},
        });
        return {
          role: "assistant",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                title: "Arrival",
                story_time: null,
                locations: [],
                pov: [],
                summary: "Mara arrives.",
                changes: [],
                threads: { opened: [], advanced: [], resolved: [] },
                entities: [],
                warnings: [],
                segments: [],
              }),
            },
          ],
          api: "google-generative-ai",
          provider: "google",
          model: "gemini-2.5-flash",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: "stop",
          timestamp: Date.now(),
        } as AssistantMessage;
      },
    } as never,
    onPayload: (payload) =>
      applyGeminiRequestPolicy(payload, {
        safety: { enabled: true, threshold: "BLOCK_NONE" },
        serviceTier: "flex",
        openrouterServiceTier: "flex",
      }),
  });
  await analyzer({
    kind: "source",
    source: "Scenes/1.md",
    title: "Arrival",
    label: "Chapter",
    content: "Mara arrives.",
    priorContinuity: "",
  });
  assert.deepEqual(
    (rewritten as { config: { safetySettings: unknown; serviceTier: string } }).config
      .safetySettings,
    settings,
  );
  assert.equal((rewritten as { config: { serviceTier: string } }).config.serviceTier, "flex");
});
