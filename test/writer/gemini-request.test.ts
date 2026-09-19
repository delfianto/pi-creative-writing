import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGeminiRequestPolicy,
  applyGeminiServiceTier,
  isolatedGeminiRequestOptions,
  vertexServiceTierHeaders,
} from "../../src/project/gemini-request.js";
import { geminiPassthroughSafetySettings } from "../../src/project/gemini-safety.js";

test("pins Flex on native Google SDK and OpenRouter Gemini payloads", () => {
  const abortSignal = new AbortController().signal;
  const native = applyGeminiServiceTier(
    {
      model: "gemini-2.5-flash",
      contents: [],
      config: { abortSignal },
    },
    "flex",
  ) as { config: { abortSignal: AbortSignal; serviceTier: string } };
  assert.equal(native.config.abortSignal, abortSignal);
  assert.equal(native.config.serviceTier, "flex");

  const routed = applyGeminiServiceTier(
    { model: "google/gemini-2.5-flash", messages: [], stream: true },
    "flex",
  ) as { service_tier: string; stream: boolean };
  assert.equal(routed.stream, true);
  assert.equal(routed.service_tier, "flex");
});

test("does not overwrite an explicit service tier or non-Gemini payloads", () => {
  const openrouter = { model: "google/gemini-2.5-flash", messages: [], service_tier: "priority" };
  assert.equal(applyGeminiServiceTier(openrouter, "flex"), openrouter);
  const native = {
    model: "gemini-2.5-flash",
    contents: [],
    config: { serviceTier: "priority" },
  };
  assert.equal(applyGeminiServiceTier(native, "flex"), native);
  const other = { model: "anthropic/claude-sonnet-4", messages: [] };
  assert.equal(applyGeminiServiceTier(other, "flex"), other);
  const inherited = { model: "google/gemini-2.5-flash", messages: [] };
  assert.equal(applyGeminiServiceTier(inherited, "inherit"), inherited);
});

test("Vertex Flex headers request shared Flex PayGo with a long timeout", () => {
  assert.deepEqual(vertexServiceTierHeaders("flex"), {
    "X-Vertex-AI-LLM-Request-Type": "shared",
    "X-Vertex-AI-LLM-Shared-Request-Type": "flex",
    "X-Server-Timeout": "600",
  });
  assert.equal(vertexServiceTierHeaders("inherit"), undefined);
});

test("isolated Vertex complete options include Flex headers and the payload rewriter", () => {
  const options = isolatedGeminiRequestOptions("google-vertex", {
    safetyThreshold: "BLOCK_NONE",
    serviceTier: "flex",
  });
  assert.equal(options.headers?.["X-Vertex-AI-LLM-Shared-Request-Type"], "flex");
  const rewritten = options.onPayload({
    model: "gemini-2.5-flash",
    contents: [],
    config: {},
  }) as { config: { serviceTier: string } };
  assert.equal(rewritten.config.serviceTier, "flex");
  assert.equal(
    isolatedGeminiRequestOptions("openrouter", {
      safetyThreshold: "BLOCK_NONE",
      serviceTier: "flex",
    }).headers,
    undefined,
  );
});

test("request policy applies safety and Flex together", () => {
  const rewritten = applyGeminiRequestPolicy(
    { model: "gemini-3.8-flash", contents: [], config: {} },
    { safetyThreshold: "BLOCK_NONE", serviceTier: "flex" },
  ) as { config: { serviceTier: string; safetySettings: { threshold: string }[] } };
  assert.equal(rewritten.config.serviceTier, "flex");
  assert.equal(rewritten.config.safetySettings[0]?.threshold, "BLOCK_NONE");
});

test("request policy routes OpenRouter Gemini safety settings and Flex together", () => {
  const rewritten = applyGeminiRequestPolicy(
    { model: "google/gemini-3.8-flash", messages: [], stream: true },
    { safetyThreshold: "OFF", serviceTier: "flex" },
    "openrouter",
  ) as { stream: boolean; service_tier: string; safety_settings: { threshold: string }[] };
  assert.equal(rewritten.stream, true);
  assert.equal(rewritten.service_tier, "flex");
  assert.deepEqual(rewritten.safety_settings, geminiPassthroughSafetySettings("OFF"));
});

test("non-passthrough providers keep chat-compatible safety fields untouched", () => {
  const payload = { model: "google/gemini-3.8-flash", messages: [] };
  assert.equal(
    applyGeminiRequestPolicy(payload, { safetyThreshold: "OFF", serviceTier: "inherit" }, "openai"),
    payload,
  );
});
