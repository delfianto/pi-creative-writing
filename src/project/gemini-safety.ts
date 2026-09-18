export const geminiHarmCategories = [
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
] as const;

export const geminiSafetyThresholds = [
  "BLOCK_NONE",
  "OFF",
  "BLOCK_ONLY_HIGH",
  "BLOCK_MEDIUM_AND_ABOVE",
  "BLOCK_LOW_AND_ABOVE",
  "inherit",
] as const;

export type GeminiHarmCategory = (typeof geminiHarmCategories)[number];
export type GeminiSafetyThreshold = (typeof geminiSafetyThresholds)[number];
export type GeminiSafetySetting = {
  category: GeminiHarmCategory;
  threshold: Exclude<GeminiSafetyThreshold, "inherit">;
};

export const defaultGeminiSafetyThreshold: GeminiSafetyThreshold = "BLOCK_NONE";

export function geminiSafetySettings(
  threshold: Exclude<GeminiSafetyThreshold, "inherit">,
): GeminiSafetySetting[] {
  return geminiHarmCategories.map((category) => ({ category, threshold }));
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
  threshold: GeminiSafetyThreshold,
): unknown {
  if (threshold === "inherit" || !isRecord(payload) || !isGeminiModelId(payload.model))
    return payload;
  const settings = geminiSafetySettings(threshold);
  if (isNativeGooglePayload(payload)) {
    if (sameSettings(payload.config.safetySettings, settings)) return payload;
    return {
      ...payload,
      config: { ...payload.config, safetySettings: settings },
    };
  }
  // Chat-compatible gateways do not share a documented safety-settings contract.
  // Only the native Google/Vertex SDK shape supports this policy here.
  return payload;
}
