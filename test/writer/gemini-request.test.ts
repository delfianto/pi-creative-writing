import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGeminiRequestPolicy,
  applyGeminiServiceTier,
  directServiceTierHeaders,
  geminiRequestRoute,
  isolatedGeminiRequestOptions,
  vertexServiceTierHeaders,
} from "../../src/project/gemini-request.js";
import { geminiPassthroughSafetySettings } from "../../src/project/gemini-safety.js";

const flexPolicy = {
  safety: { enabled: true, threshold: "BLOCK_NONE" as const },
  serviceTier: "flex" as const,
  openrouterServiceTier: "flex" as const,
};

test("routes payloads by provider shape before applying any policy", () => {
  assert.equal(
    geminiRequestRoute({ model: "gemini-2.5-flash", contents: [], config: {} }),
    "native",
  );
  assert.equal(
    geminiRequestRoute({ model: "google/gemini-2.5-flash", messages: [] }, "openrouter"),
    "openrouter",
  );
  assert.equal(
    geminiRequestRoute({ model: "google/gemini-2.5-flash", messages: [] }, "opencode-go"),
    "other-gateway",
  );
  assert.equal(
    geminiRequestRoute({ model: "anthropic/claude-sonnet-4", messages: [] }),
    "other-gateway",
  );
  assert.equal(geminiRequestRoute("not-a-payload"), "other-gateway");
});

test("pins the direct tier only on native Google SDK payloads", () => {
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
});

test("pins the OpenRouter tier only on OpenRouter chat payloads", () => {
  const routed = applyGeminiServiceTier(
    { model: "google/gemini-2.5-flash", messages: [], stream: true },
    "flex",
    "openrouter",
  ) as { service_tier: string; stream: boolean };
  assert.equal(routed.stream, true);
  assert.equal(routed.service_tier, "flex");
});

test("never injects a service tier into other gateways' chat payloads", () => {
  const other = { model: "google/gemini-2.5-flash", messages: [] };
  assert.equal(applyGeminiServiceTier(other, "flex", "opencode-go"), other);
  const noProvider = applyGeminiServiceTier(other, "flex");
  assert.deepEqual(noProvider, other);
});

test("does not overwrite an explicit service tier or non-Gemini payloads", () => {
  const openrouter = { model: "google/gemini-2.5-flash", messages: [], service_tier: "priority" };
  assert.equal(applyGeminiServiceTier(openrouter, "flex", "openrouter"), openrouter);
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

test("direct Flex headers request the documented server patience window", () => {
  assert.deepEqual(directServiceTierHeaders("flex"), { "X-Server-Timeout": "600" });
  assert.equal(directServiceTierHeaders("priority"), undefined);
  assert.equal(directServiceTierHeaders("inherit"), undefined);
});

test("isolated Vertex complete options include Flex headers and the payload rewriter", () => {
  const options = isolatedGeminiRequestOptions("google-vertex", flexPolicy);
  assert.equal(options.headers?.["X-Vertex-AI-LLM-Shared-Request-Type"], "flex");
  const rewritten = options.onPayload({
    model: "gemini-2.5-flash",
    contents: [],
    config: {},
  }) as { config: { serviceTier: string } };
  assert.equal(rewritten.config.serviceTier, "flex");
  assert.equal(isolatedGeminiRequestOptions("openrouter", flexPolicy).headers, undefined);
});

test("isolated direct Google options include the Flex server timeout header", () => {
  const options = isolatedGeminiRequestOptions("google", flexPolicy);
  assert.equal(options.headers?.["X-Server-Timeout"], "600");
  assert.equal(
    isolatedGeminiRequestOptions("google", { ...flexPolicy, serviceTier: "inherit" }).headers,
    undefined,
  );
});

test("request policy applies safety and the direct tier together on native payloads", () => {
  const rewritten = applyGeminiRequestPolicy(
    { model: "gemini-3.8-flash", contents: [], config: {} },
    flexPolicy,
  ) as { config: { serviceTier: string; safetySettings: { threshold: string }[] } };
  assert.equal(rewritten.config.serviceTier, "flex");
  assert.equal(rewritten.config.safetySettings[0]?.threshold, "BLOCK_NONE");
});

test("request policy routes OpenRouter Gemini safety settings and its own tier together", () => {
  const rewritten = applyGeminiRequestPolicy(
    { model: "google/gemini-3.8-flash", messages: [], stream: true },
    { ...flexPolicy, safety: { enabled: true, threshold: "OFF" } },
    "openrouter",
  ) as { stream: boolean; service_tier: string; safety_settings: { threshold: string }[] };
  assert.equal(rewritten.stream, true);
  assert.equal(rewritten.service_tier, "flex");
  assert.deepEqual(rewritten.safety_settings, geminiPassthroughSafetySettings("OFF"));
});

test("request policy keeps direct and OpenRouter tiers independent", () => {
  const policy = {
    ...flexPolicy,
    safety: { enabled: true, threshold: "OFF" as const },
    serviceTier: "priority" as const,
    openrouterServiceTier: "flex" as const,
  };
  const native = applyGeminiRequestPolicy(
    { model: "gemini-3.8-flash", contents: [], config: {} },
    policy,
  ) as { config: { serviceTier: string } };
  assert.equal(native.config.serviceTier, "priority");
  const routed = applyGeminiRequestPolicy(
    { model: "google/gemini-3.8-flash", messages: [] },
    policy,
    "openrouter",
  ) as { service_tier: string };
  assert.equal(routed.service_tier, "flex");
});

test("request policy leaves other gateways' payloads untouched", () => {
  const payload = { model: "google/gemini-3.8-flash", messages: [] };
  assert.equal(
    applyGeminiRequestPolicy(
      payload,
      { ...flexPolicy, safety: { enabled: true, threshold: "OFF" } },
      "openai",
    ),
    payload,
  );
});
