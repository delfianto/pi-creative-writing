import {
  applyGeminiSafetySettings,
  isGeminiModelId,
  isNativeGooglePayload,
  isOpenAICompatPayload,
  isGeminiPayloadRecord,
  type GeminiSafetyThreshold,
} from "./gemini-safety.js";

export const geminiServiceTiers = ["flex", "priority", "standard", "inherit"] as const;
export type GeminiServiceTier = (typeof geminiServiceTiers)[number];
export const defaultGeminiServiceTier: GeminiServiceTier = "flex";

export interface GeminiRequestPolicy {
  safetyThreshold: GeminiSafetyThreshold;
  serviceTier: GeminiServiceTier;
}

export function isGeminiServiceTier(value: unknown): value is GeminiServiceTier {
  return typeof value === "string" && (geminiServiceTiers as readonly string[]).includes(value);
}

function isPinnedServiceTier(tier: GeminiServiceTier): tier is "flex" | "priority" {
  return tier === "flex" || tier === "priority";
}

export function applyGeminiServiceTier(payload: unknown, tier: GeminiServiceTier): unknown {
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
  if (isOpenAICompatPayload(payload)) {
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
  return applyGeminiServiceTier(
    applyGeminiSafetySettings(payload, policy.safetyThreshold, provider),
    policy.serviceTier,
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

export function isolatedGeminiRequestOptions(
  provider: string | undefined,
  policy: GeminiRequestPolicy,
): {
  onPayload: (payload: unknown) => unknown;
  headers?: Record<string, string>;
} {
  return {
    onPayload: (payload) => applyGeminiRequestPolicy(payload, policy, provider),
    ...(provider === "google-vertex"
      ? { headers: vertexServiceTierHeaders(policy.serviceTier) }
      : {}),
  };
}
