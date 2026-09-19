export const geminiHarmCategories = [
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
] as const;
// OpenRouter forwards top-level snake_case `safety_settings` to Google for its Gemini
// models and also accepts the civic-integrity category there.
export const geminiPassthroughHarmCategories = [
  ...geminiHarmCategories,
  "HARM_CATEGORY_CIVIC_INTEGRITY",
] as const;

// Chat-compatible gateways with a proven Gemini safety-settings pass-through contract.
export const geminiSafetyPassthroughProviders = ["openrouter"] as const;

export const geminiSafetyThresholds = [
  "BLOCK_NONE",
  "OFF",
  "BLOCK_ONLY_HIGH",
  "BLOCK_MEDIUM_AND_ABOVE",
  "BLOCK_LOW_AND_ABOVE",
  "inherit",
] as const;

export type GeminiHarmCategory = (typeof geminiHarmCategories)[number];
export type GeminiPassthroughHarmCategory = (typeof geminiPassthroughHarmCategories)[number];
export type GeminiSafetyThreshold = (typeof geminiSafetyThresholds)[number];
/** A concrete Google threshold; `inherit` is config syntax for the safety toggle, not a value. */
export type GeminiSafetyThresholdValue = Exclude<GeminiSafetyThreshold, "inherit">;
export interface GeminiSafetyPolicy {
  /** Whether writer-owned safetySettings are injected into Gemini requests at all. */
  enabled: boolean;
  /** Threshold used when `enabled` is true. */
  threshold: GeminiSafetyThresholdValue;
}
export type GeminiSafetySetting = {
  category: GeminiHarmCategory;
  threshold: Exclude<GeminiSafetyThreshold, "inherit">;
};
export type GeminiPassthroughSafetySetting = {
  category: GeminiPassthroughHarmCategory;
  threshold: Exclude<GeminiSafetyThreshold, "inherit">;
};

export const defaultGeminiSafetyThreshold: GeminiSafetyThresholdValue = "BLOCK_NONE";

export function geminiSafetySettings(threshold: GeminiSafetyThresholdValue): GeminiSafetySetting[] {
  return geminiHarmCategories.map((category) => ({ category, threshold }));
}

export function geminiPassthroughSafetySettings(
  threshold: GeminiSafetyThresholdValue,
): GeminiPassthroughSafetySetting[] {
  return geminiPassthroughHarmCategories.map((category) => ({ category, threshold }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isGeminiModelId(model: unknown): boolean {
  return typeof model === "string" && /gemini/i.test(model);
}

export function isGeminiSafetyThreshold(value: unknown): value is GeminiSafetyThreshold {
  return typeof value === "string" && (geminiSafetyThresholds as readonly string[]).includes(value);
}

export function isGeminiSafetyPassthroughProvider(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (geminiSafetyPassthroughProviders as readonly string[]).includes(value)
  );
}

function sameSettings(value: unknown, settings: GeminiSafetySetting[]): boolean {
  return Array.isArray(value) && JSON.stringify(value) === JSON.stringify(settings);
}

export function isNativeGooglePayload(
  payload: Record<string, unknown>,
): payload is Record<string, unknown> & { config: Record<string, unknown> } {
  return Array.isArray(payload.contents) && isRecord(payload.config);
}

export function isOpenAICompatPayload(payload: Record<string, unknown>): boolean {
  return Array.isArray(payload.messages);
}

export { isRecord as isGeminiPayloadRecord };

export function applyGeminiSafetySettings(
  payload: unknown,
  safety: GeminiSafetyPolicy,
  provider?: string,
): unknown {
  if (!safety.enabled || !isRecord(payload) || !isGeminiModelId(payload.model)) return payload;
  const settings = geminiSafetySettings(safety.threshold);
  if (isNativeGooglePayload(payload)) {
    if (sameSettings(payload.config.safetySettings, settings)) return payload;
    return {
      ...payload,
      config: { ...payload.config, safetySettings: settings },
    };
  }
  // OpenRouter forwards top-level snake_case safety_settings to Google for Gemini models.
  // Other chat-compatible gateways do not share a documented safety-settings contract;
  // only the native Google/Vertex SDK shape supports this policy there.
  if (isOpenAICompatPayload(payload) && isGeminiSafetyPassthroughProvider(provider)) {
    if (payload.safety_settings != null) return payload;
    return { ...payload, safety_settings: geminiPassthroughSafetySettings(safety.threshold) };
  }
  return payload;
}
