import {
  applyGeminiSafetySettings,
  isGeminiModelId,
  isGeminiPayloadRecord,
  isGeminiSafetyPassthroughProvider,
  isNativeGooglePayload,
  isOpenAICompatPayload,
  type GeminiSafetyPolicy,
} from "./gemini-safety.js";

export const geminiServiceTiers = ["flex", "priority", "standard", "inherit"] as const;
export type GeminiServiceTier = (typeof geminiServiceTiers)[number];
/**
 * Direct Google/Vertex requests: omitted by default, matching the documented Gemini API
 * default (standard). OpenRouter forwards its own tier (`or_service_tier`, default flex)
 * because the gateway genuinely honors it for Gemini models.
 */
export const defaultGeminiServiceTier: GeminiServiceTier = "inherit";
export const defaultGeminiOpenrouterServiceTier: GeminiServiceTier = "flex";

/**
 * Which provider actually carries a Gemini request. The routes differ in what they
 * honor, so each gets its own policy application:
 *
 * - `native`: the direct Google Generative AI / Vertex SDK shape (`contents` + `config`).
 *   Receives `config.safetySettings` and `config.serviceTier` (documented native fields).
 * - `openrouter`: OpenAI-compatible body routed through OpenRouter. Receives top-level
 *   `safety_settings` and `service_tier`, both of which OpenRouter forwards to Google.
 * - `other-gateway`: any other chat-compatible body. No documented contract for either
 *   field, so nothing is injected.
 */
export type GeminiRequestRoute = "native" | "openrouter" | "other-gateway";

export interface GeminiRequestPolicy {
  safety: GeminiSafetyPolicy;
  /** Service tier for direct Google/Vertex Gemini requests. */
  serviceTier: GeminiServiceTier;
  /** Service tier for OpenRouter-routed Gemini requests. */
  openrouterServiceTier: GeminiServiceTier;
}

export function isGeminiServiceTier(value: unknown): value is GeminiServiceTier {
  return typeof value === "string" && (geminiServiceTiers as readonly string[]).includes(value);
}

export function geminiRequestRoute(payload: unknown, provider?: string): GeminiRequestRoute {
  if (!isGeminiPayloadRecord(payload) || !isGeminiModelId(payload.model)) return "other-gateway";
  if (isNativeGooglePayload(payload)) return "native";
  if (isOpenAICompatPayload(payload) && isGeminiSafetyPassthroughProvider(provider)) {
    return "openrouter";
  }
  return "other-gateway";
}

function isPinnedServiceTier(tier: GeminiServiceTier): tier is "flex" | "priority" {
  return tier === "flex" || tier === "priority";
}

export function applyGeminiServiceTier(
  payload: unknown,
  tier: GeminiServiceTier,
  provider?: string,
): unknown {
  if (
    !isPinnedServiceTier(tier) ||
    !isGeminiPayloadRecord(payload) ||
    !isGeminiModelId(payload.model)
  )
    return payload;
  if (isNativeGooglePayload(payload)) {
    if (payload.config.serviceTier != null || payload.config.service_tier != null) return payload;
    return { ...payload, config: { ...payload.config, serviceTier: tier } };
  }
  if (isOpenAICompatPayload(payload) && isGeminiSafetyPassthroughProvider(provider)) {
    if (payload.service_tier != null) return payload;
    return { ...payload, service_tier: tier };
  }
  return payload;
}

export function applyGeminiRequestPolicy(
  payload: unknown,
  policy: GeminiRequestPolicy,
  provider?: string,
): unknown {
  const route = geminiRequestRoute(payload, provider);
  if (route === "other-gateway") return payload;
  const tier = route === "openrouter" ? policy.openrouterServiceTier : policy.serviceTier;
  return applyGeminiServiceTier(
    applyGeminiSafetySettings(payload, policy.safety, provider),
    tier,
    provider,
  );
}

export function vertexServiceTierHeaders(
  tier: GeminiServiceTier,
): Record<string, string> | undefined {
  if (tier === "flex")
    return {
      "X-Vertex-AI-LLM-Request-Type": "shared",
      "X-Vertex-AI-LLM-Shared-Request-Type": "flex",
      "X-Server-Timeout": "600",
    };
  if (tier === "priority") return { "X-Vertex-AI-LLM-Shared-Request-Type": "priority" };
  return undefined;
}

/**
 * Direct Gemini API Flex requests queue for minutes before generating; the documented
 * server patience hint keeps the stream alive while they wait.
 * See https://ai.google.dev/gemini-api/docs/generate-content/flex-inference
 */
export function directServiceTierHeaders(
  tier: GeminiServiceTier,
): Record<string, string> | undefined {
  if (tier === "flex") return { "X-Server-Timeout": "600" };
  return undefined;
}

export function isolatedGeminiRequestOptions(
  provider: string | undefined,
  policy: GeminiRequestPolicy,
): {
  onPayload: (payload: unknown) => unknown;
  headers?: Record<string, string>;
} {
  const headers =
    provider === "google-vertex"
      ? vertexServiceTierHeaders(policy.serviceTier)
      : provider === "google"
        ? directServiceTierHeaders(policy.serviceTier)
        : undefined;
  return {
    onPayload: (payload) => applyGeminiRequestPolicy(payload, policy, provider),
    ...(headers ? { headers } : {}),
  };
}
