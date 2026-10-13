import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { WriterConfigError } from "../shared/errors.js";
import {
  defaultGeminiOpenrouterServiceTier,
  defaultGeminiServiceTier,
  geminiServiceTiers,
  isGeminiServiceTier,
  type GeminiServiceTier,
} from "./gemini-request.js";
import {
  defaultWriterLogLevel,
  isWriterLogLevel,
  writerLogLevels,
  type WriterLogLevel,
} from "./logs.js";
import {
  defaultGeminiSafetyThreshold,
  geminiSafetyThresholds,
  isGeminiSafetyThreshold,
  type GeminiSafetyThresholdValue,
} from "./gemini-safety.js";
import {
  defaultWorkflowPrompts,
  parseWorkflowPrompts,
  type WorkflowPrompts,
} from "./workflow-prompts.js";

export type WriterMode = "brainstorm" | "spec" | "draft" | "rewrite" | "critique" | "lore";
export type ContextOperation =
  | "spec"
  | "draft"
  | "validate"
  | "accept"
  | "commit"
  | "review"
  | "polish"
  | "line-edit";
export type PiContextScope = "project" | "inherited";
export interface PromptProfile {
  contract: boolean;
  prose: boolean;
  lore: boolean;
  proseRules: boolean;
}
export type AssetSlot = "system" | "append" | "prose" | "spec" | "review" | "lore";
export const writerThinkingLevels = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type WriterThinkingLevel = (typeof writerThinkingLevels)[number];
export interface WriterPreset {
  model?: string;
  thinkingLevel?: WriterThinkingLevel;
  assets: Partial<Record<AssetSlot, string>>;
}
export interface WriterExecutionConfig {
  maxEstimatedInputTokens: number;
  maxOutputTokens: number;
  repairAttempts: 0 | 1;
}
export interface ConversationConfig {
  enabled: boolean;
  maxHistoryChars: number;
  maxAuthorChars: number;
  recentTurns: number;
  maxRequestChars: number;
  authorNotes: string;
}
export interface WriterProviderConfig {
  gemini: {
    safety: {
      enabled: boolean;
      threshold: GeminiSafetyThresholdValue;
    };
    serviceTier: GeminiServiceTier;
    openrouterServiceTier: GeminiServiceTier;
  };
}
const instructionSlots: Record<ContextOperation, AssetSlot[]> = {
  spec: ["spec"],
  draft: ["prose"],
  validate: [],
  accept: [],
  commit: [],
  review: ["prose", "review"],
  polish: ["prose"],
  "line-edit": ["prose"],
};

export interface ResolvedPromptAssets {
  system?: string;
  append?: string;
  instructions: string[];
}

export interface WriterConfig {
  mode: WriterMode;
  pi: { context: PiContextScope };
  paths: { lore: string; scenes: string; specs: string };
  manuscript: { template: string | null };
  style: { system: string; appendSystem: string; rules: string[] };
  context: { recentScenes: number; maxLoreChars: number };
  continuity: { timeline: string; maxContextChars: number; requireOnCommit: boolean };
  prompt: { maxTotalChars: number; maxInjectedChars: number; maxRuleChars: number };
  execution: WriterExecutionConfig;
  conversation: ConversationConfig;
  provider: WriterProviderConfig;
  logs: { level: WriterLogLevel };
  workflowPrompts: WorkflowPrompts;
  profiles: Record<ContextOperation, PromptProfile>;
  thinkingLevel: WriterThinkingLevel;
  presets: Record<string, WriterPreset>;
  spec: {
    requireSealed: boolean;
    validator: string | null;
    calloutType: string;
    calloutSeparator: string;
  };
}

const modes = new Set<WriterMode>(["brainstorm", "spec", "draft", "rewrite", "critique", "lore"]);
const operations: ContextOperation[] = [
  "spec",
  "draft",
  "validate",
  "accept",
  "commit",
  "review",
  "polish",
  "line-edit",
];
const defaultProfiles: Record<ContextOperation, PromptProfile> = {
  spec: { contract: false, prose: false, lore: true, proseRules: false },
  draft: { contract: true, prose: false, lore: false, proseRules: true },
  validate: { contract: true, prose: true, lore: false, proseRules: false },
  accept: { contract: true, prose: true, lore: false, proseRules: false },
  commit: { contract: true, prose: false, lore: false, proseRules: false },
  review: { contract: true, prose: true, lore: true, proseRules: true },
  polish: { contract: true, prose: true, lore: true, proseRules: true },
  "line-edit": { contract: true, prose: true, lore: true, proseRules: true },
};

export const defaultConfig: WriterConfig = {
  mode: "draft",
  pi: { context: "project" },
  paths: { lore: "Lore", scenes: "Scenes", specs: "Specs" },
  manuscript: { template: null },
  style: { system: ".pi/SYSTEM.md", appendSystem: ".pi/APPEND_SYSTEM.md", rules: [] },
  context: { recentScenes: 2, maxLoreChars: 24_000 },
  continuity: { timeline: "Timeline.md", maxContextChars: 10_000, requireOnCommit: false },
  prompt: { maxTotalChars: 40_000, maxInjectedChars: 12_000, maxRuleChars: 6_000 },
  execution: {
    maxEstimatedInputTokens: 16_000,
    maxOutputTokens: 8_192,
    repairAttempts: 1,
  },
  profiles: defaultProfiles,
  conversation: {
    enabled: true,
    maxHistoryChars: 64_000,
    maxAuthorChars: 6_000,
    recentTurns: 2,
    maxRequestChars: 160_000,
    authorNotes: "",
  },
  provider: {
    gemini: {
      safety: { enabled: true, threshold: defaultGeminiSafetyThreshold },
      serviceTier: defaultGeminiServiceTier,
      openrouterServiceTier: defaultGeminiOpenrouterServiceTier,
    },
  },
  logs: { level: defaultWriterLogLevel },
  workflowPrompts: defaultWorkflowPrompts,
  thinkingLevel: "medium",
  presets: {},
  spec: { requireSealed: true, validator: null, calloutType: "tip", calloutSeparator: ", " },
};

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WriterConfigError(`${field} must be a mapping.`);
  return value as Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeConfig(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(override)])].map((key) => {
      const baseValue = base[key];
      const overrideValue = override[key];
      return [
        key,
        isObject(baseValue) && isObject(overrideValue)
          ? mergeConfig(baseValue, overrideValue)
          : overrideValue === undefined
            ? baseValue
            : overrideValue,
      ];
    }),
  );
}

async function readConfigFile(configPath: string): Promise<Record<string, unknown> | undefined> {
  let raw: unknown;
  try {
    raw = parse(await readFile(configPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new WriterConfigError(`Cannot read ${configPath}: ${(error as Error).message}`);
  }
  return object(raw, configPath);
}

function string(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new WriterConfigError(`${field} must be a non-empty string.`);
  return value;
}

function projectPath(root: string, value: unknown, field: string): string {
  const pathname = string(value, field).trim();
  if (path.isAbsolute(pathname) || path.win32.isAbsolute(pathname))
    throw new WriterConfigError(`${field} must be relative to the project directory.`);
  const projectRoot = path.resolve(root);
  const relative = path.relative(projectRoot, path.resolve(projectRoot, pathname));
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new WriterConfigError(`${field} must stay within the project directory.`);
  return relative || ".";
}

function number(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new WriterConfigError(`${field} must be a non-negative integer.`);
  return value;
}

function positiveNumber(value: unknown, field: string): number {
  const resolved = number(value, field);
  if (resolved === 0) throw new WriterConfigError(`${field} must be greater than zero.`);
  return resolved;
}

function projectPaths(root: string, value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim()))
    throw new WriterConfigError(`${field} must be a list of non-empty strings.`);
  return value.map((item, index) => projectPath(root, item, `${field}[${index}]`));
}

function profiles(value: unknown): Record<ContextOperation, PromptProfile> {
  const source = value === undefined ? {} : object(value, "profiles");
  return Object.fromEntries(
    operations.map((operation) => {
      const item =
        source[operation] === undefined ? {} : object(source[operation], `profiles.${operation}`);
      const fallback = defaultProfiles[operation];
      const flag = (name: keyof PromptProfile) =>
        typeof item[name] === "boolean" ? item[name] : fallback[name];
      return [
        operation,
        {
          contract: flag("contract"),
          prose: flag("prose"),
          lore: flag("lore"),
          proseRules: flag("proseRules"),
        },
      ];
    }),
  ) as Record<ContextOperation, PromptProfile>;
}

function isWriterThinkingLevel(value: unknown): value is WriterThinkingLevel {
  return (
    typeof value === "string" &&
    (writerThinkingLevels as readonly string[]).includes(value)
  );
}

function parseThinkingLevel(
  value: unknown,
  field: string,
  fallback: WriterThinkingLevel,
): WriterThinkingLevel {
  if (value === undefined) return fallback;
  if (!isWriterThinkingLevel(value))
    throw new WriterConfigError(`${field} must be one of: ${writerThinkingLevels.join(", ")}.`);
  return value;
}

function parseOptionalThinkingLevel(
  value: unknown,
  field: string,
): WriterThinkingLevel | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isWriterThinkingLevel(value))
    throw new WriterConfigError(`${field} must be one of: ${writerThinkingLevels.join(", ")}.`);
  return value;
}

function presets(root: string, value: unknown): Record<string, WriterPreset> {
  if (value === undefined) return {};
  const source = object(value, "presets");
  return Object.fromEntries(
    Object.entries(source).map(([name, raw]) => {
      const preset = object(raw, `presets.${name}`);
      const assets = object(preset.assets ?? {}, `presets.${name}.assets`);
      const entries = Object.entries(assets).flatMap(([slot, file]) => {
        if (!(["system", "append", "prose", "spec", "review", "lore"] as string[]).includes(slot))
          throw new WriterConfigError(`presets.${name}.assets has unknown slot: ${slot}.`);
        if (file === null || (typeof file === "string" && !file.trim())) return [];
        return [[slot, projectPath(root, file, `presets.${name}.assets.${slot}`)]];
      });
      if (preset.model !== undefined && preset.model !== null && typeof preset.model !== "string")
        throw new WriterConfigError(`presets.${name}.model must be a string, null, or omitted.`);
      return [
        name,
        {
          model:
            typeof preset.model === "string" && preset.model.trim()
              ? preset.model.trim()
              : undefined,
          thinkingLevel: parseOptionalThinkingLevel(
            preset.thinking_level,
            `presets.${name}.thinking_level`,
          ),
          assets: Object.fromEntries(entries),
        },
      ];
    }),
  );
}

/**
 * Legacy `safety_threshold` accepted the threshold enum (or `inherit`/null) directly;
 * the modern schema is a boolean toggle plus `safety_threshold_value`. Map the legacy
 * string onto the toggle so existing vaults keep their behavior.
 */
function parseGeminiSafety(gemini: Record<string, unknown>): {
  enabled: boolean;
  threshold: GeminiSafetyThresholdValue;
} {
  const rawToggle = gemini.safety_threshold;
  const rawValue = gemini.safety_threshold_value;
  const thresholdValue = (() => {
    if (rawValue === undefined || rawValue === null) return undefined;
    if (!isGeminiSafetyThreshold(rawValue) || rawValue === "inherit")
      throw new WriterConfigError(
        `provider.gemini.safety_threshold_value must be one of: ${geminiSafetyThresholds.filter((value) => value !== "inherit").join(", ")}.`,
      );
    return rawValue;
  })();
  if (rawToggle === undefined) {
    if (rawValue !== undefined)
      throw new WriterConfigError(
        "provider.gemini.safety_threshold_value requires provider.gemini.safety_threshold to be a boolean.",
      );
    return { enabled: true, threshold: defaultGeminiSafetyThreshold };
  }
  if (typeof rawToggle === "boolean") {
    return { enabled: rawToggle, threshold: thresholdValue ?? defaultGeminiSafetyThreshold };
  }
  // Legacy string form: an explicit threshold enables injection, `inherit`/null disables it.
  if (rawToggle === null) {
    if (thresholdValue !== undefined)
      throw new WriterConfigError(
        "provider.gemini.safety_threshold must be a boolean when safety_threshold_value is set.",
      );
    return { enabled: false, threshold: thresholdValue ?? defaultGeminiSafetyThreshold };
  }
  if (!isGeminiSafetyThreshold(rawToggle))
    throw new WriterConfigError(
      `provider.gemini.safety_threshold must be true or false, one of: ${geminiSafetyThresholds.join(", ")}, or null.`,
    );
  if (thresholdValue !== undefined)
    throw new WriterConfigError(
      "provider.gemini.safety_threshold must be a boolean when safety_threshold_value is set.",
    );
  if (rawToggle === "inherit") return { enabled: false, threshold: defaultGeminiSafetyThreshold };
  return { enabled: true, threshold: rawToggle };
}

function parseGeminiServiceTier(raw: unknown): GeminiServiceTier {
  if (raw === undefined) return defaultGeminiServiceTier;
  if (raw === null) return "inherit";
  if (!isGeminiServiceTier(raw))
    throw new WriterConfigError(
      `provider.gemini.service_tier must be one of: ${geminiServiceTiers.join(", ")}, or null.`,
    );
  return raw;
}

function parseGeminiOpenrouterServiceTier(raw: unknown): GeminiServiceTier {
  if (raw === undefined || raw === null) return defaultGeminiOpenrouterServiceTier;
  if (!isGeminiServiceTier(raw))
    throw new WriterConfigError(
      `provider.gemini.or_service_tier must be one of: ${geminiServiceTiers.join(", ")}, or null.`,
    );
  return raw;
}

function providerConfig(value: unknown): WriterProviderConfig {
  const gemini = object(object(value ?? {}, "provider").gemini ?? {}, "provider.gemini");
  return {
    gemini: {
      safety: parseGeminiSafety(gemini),
      serviceTier: parseGeminiServiceTier(gemini.service_tier),
      openrouterServiceTier: parseGeminiOpenrouterServiceTier(gemini.or_service_tier),
    },
  };
}

function logsConfig(value: unknown): { level: WriterLogLevel } {
  const logs = object(value ?? {}, "logs");
  const level = logs.level ?? defaultWriterLogLevel;
  if (!isWriterLogLevel(level))
    throw new WriterConfigError(`logs.level must be one of: ${writerLogLevels.join(", ")}.`);
  return { level };
}

export async function loadConfig(root: string): Promise<WriterConfig> {
  const configPath = path.join(root, ".pi", "writer.yaml");
  const overridePath = path.join(root, "writer.override.yaml");
  const [base, override] = await Promise.all([
    readConfigFile(configPath),
    readConfigFile(overridePath),
  ]);
  if (!base && !override) return defaultConfig;
  const source = mergeConfig(base ?? {}, override ?? {});
  const pi = object(source.pi ?? {}, "pi");
  const paths = object(source.paths ?? defaultConfig.paths, "paths");
  const manuscript = object(source.manuscript ?? {}, "manuscript");
  const style = object(source.style ?? {}, "style");
  const context = object(source.context ?? {}, "context");
  const continuity = object(source.continuity ?? {}, "continuity");
  const prompt = object(source.prompt ?? {}, "prompt");
  const execution = object(source.execution ?? {}, "execution");
  const conversation = object(source.conversation ?? {}, "conversation");
  if (conversation.enabled !== undefined && typeof conversation.enabled !== "boolean")
    throw new WriterConfigError("conversation.enabled must be a boolean.");
  if (conversation.author_notes !== undefined && typeof conversation.author_notes !== "string")
    throw new WriterConfigError("conversation.author_notes must be a string.");
  const spec = object(source.spec ?? {}, "spec");
  const profileConfig = profiles(source.profiles);
  const presetConfig = presets(root, source.presets);
  const mode = source.mode ?? defaultConfig.mode;
  if (typeof mode !== "string" || !modes.has(mode as WriterMode))
    throw new WriterConfigError(`mode must be one of: ${[...modes].join(", ")}.`);
  const piContext = pi.context ?? defaultConfig.pi.context;
  if (piContext !== "project" && piContext !== "inherited")
    throw new WriterConfigError("pi.context must be one of: project, inherited.");
  const validator = spec.validator ?? null;
  if (validator !== null && typeof validator !== "string")
    throw new WriterConfigError("spec.validator must be a path string or null.");
  const calloutType = spec.callout_type ?? defaultConfig.spec.calloutType;
  if (typeof calloutType !== "string" || !/^[A-Za-z][\w-]*$/.test(calloutType))
    throw new WriterConfigError(
      "spec.callout_type must be an Obsidian callout type identifier (letters, digits, hyphen, underscore).",
    );
  const calloutSeparator = spec.callout_separator ?? defaultConfig.spec.calloutSeparator;
  if (
    typeof calloutSeparator !== "string" ||
    !calloutSeparator.trim() ||
    /[\r\n]/.test(calloutSeparator)
  )
    throw new WriterConfigError("spec.callout_separator must be a non-empty single-line string.");
  const template = manuscript.template ?? null;
  if (template !== null && typeof template !== "string")
    throw new WriterConfigError("manuscript.template must be a path string or null.");
  return {
    mode: mode as WriterMode,
    pi: { context: piContext },
    paths: {
      lore: projectPath(root, paths.lore ?? defaultConfig.paths.lore, "paths.lore"),
      scenes: projectPath(root, paths.scenes ?? defaultConfig.paths.scenes, "paths.scenes"),
      specs: projectPath(root, paths.specs ?? defaultConfig.paths.specs, "paths.specs"),
    },
    manuscript: {
      template:
        typeof template === "string" && template.trim()
          ? projectPath(root, template, "manuscript.template")
          : null,
    },
    style: {
      system: projectPath(root, style.system ?? defaultConfig.style.system, "style.system"),
      appendSystem: projectPath(
        root,
        style.append_system ?? defaultConfig.style.appendSystem,
        "style.append_system",
      ),
      rules: projectPaths(root, style.rules ?? defaultConfig.style.rules, "style.rules"),
    },
    context: {
      recentScenes: number(
        context.recent_scenes ?? defaultConfig.context.recentScenes,
        "context.recent_scenes",
      ),
      maxLoreChars: number(
        context.max_lore_chars ?? defaultConfig.context.maxLoreChars,
        "context.max_lore_chars",
      ),
    },
    continuity: {
      timeline: projectPath(
        root,
        continuity.timeline ?? defaultConfig.continuity.timeline,
        "continuity.timeline",
      ),
      maxContextChars: number(
        continuity.max_context_chars ?? defaultConfig.continuity.maxContextChars,
        "continuity.max_context_chars",
      ),
      requireOnCommit:
        typeof continuity.require_on_commit === "boolean"
          ? continuity.require_on_commit
          : defaultConfig.continuity.requireOnCommit,
    },
    prompt: {
      maxTotalChars: number(
        prompt.max_total_chars ?? defaultConfig.prompt.maxTotalChars,
        "prompt.max_total_chars",
      ),
      maxInjectedChars: number(
        prompt.max_injected_chars ?? defaultConfig.prompt.maxInjectedChars,
        "prompt.max_injected_chars",
      ),
      maxRuleChars: number(
        prompt.max_rule_chars ?? defaultConfig.prompt.maxRuleChars,
        "prompt.max_rule_chars",
      ),
    },
    execution: {
      maxEstimatedInputTokens: positiveNumber(
        execution.max_estimated_input_tokens ?? defaultConfig.execution.maxEstimatedInputTokens,
        "execution.max_estimated_input_tokens",
      ),
      maxOutputTokens: positiveNumber(
        execution.max_output_tokens ?? defaultConfig.execution.maxOutputTokens,
        "execution.max_output_tokens",
      ),
      repairAttempts: (() => {
        const value = execution.repair_attempts ?? defaultConfig.execution.repairAttempts;
        if (value !== 0 && value !== 1)
          throw new WriterConfigError("execution.repair_attempts must be 0 or 1.");
        return value;
      })(),
    },
    profiles: profileConfig,
    conversation: {
      enabled: (conversation.enabled as boolean | undefined) ?? defaultConfig.conversation.enabled,
      maxHistoryChars: positiveNumber(
        conversation.max_history_chars ?? defaultConfig.conversation.maxHistoryChars,
        "conversation.max_history_chars",
      ),
      maxAuthorChars: number(
        conversation.max_author_chars ?? defaultConfig.conversation.maxAuthorChars,
        "conversation.max_author_chars",
      ),
      recentTurns: positiveNumber(
        conversation.recent_turns ?? defaultConfig.conversation.recentTurns,
        "conversation.recent_turns",
      ),
      maxRequestChars: positiveNumber(
        conversation.max_request_chars ?? defaultConfig.conversation.maxRequestChars,
        "conversation.max_request_chars",
      ),
      authorNotes:
        (conversation.author_notes as string | undefined) ?? defaultConfig.conversation.authorNotes,
    },
    provider: providerConfig(source.provider),
    logs: logsConfig(source.logs),
    workflowPrompts: parseWorkflowPrompts(source.workflow_prompts),
    thinkingLevel: parseThinkingLevel(
      source.thinking_level,
      "thinking_level",
      defaultConfig.thinkingLevel,
    ),
    presets: presetConfig,
    spec: {
      requireSealed:
        typeof spec.require_sealed === "boolean"
          ? spec.require_sealed
          : defaultConfig.spec.requireSealed,
      validator,
      calloutType,
      calloutSeparator,
    },
  };
}

export function resolvePromptAssets(
  config: WriterConfig,
  presetName: string | undefined,
  operation: ContextOperation,
): ResolvedPromptAssets {
  const preset = presetName ? config.presets[presetName] : undefined;
  if (presetName && !preset) throw new WriterConfigError(`Unknown writer preset: ${presetName}.`);
  const globalRules =
    config.profiles[operation].proseRules &&
    (operation === "draft" ||
      operation === "review" ||
      operation === "polish" ||
      operation === "line-edit")
      ? config.style.rules
      : [];
  if (!preset)
    return {
      system: config.style.system,
      append: config.style.appendSystem,
      instructions: [...globalRules],
    };
  return {
    system: preset.assets.system,
    append: preset.assets.append,
    instructions: [
      ...new Set([
        ...globalRules,
        ...instructionSlots[operation].flatMap((slot) =>
          preset.assets[slot] ? [preset.assets[slot]!] : [],
        ),
      ]),
    ],
  };
}
