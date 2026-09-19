import { readFile } from "node:fs/promises";
import path from "node:path";
import { type ContextOperation, type WriterConfig, type WriterMode } from "../project/config.js";
import { assembleContext, type ContextSnapshot } from "./context.js";
import { resolveOperation } from "./operation.js";
import { type StorySpec } from "../workflow/spec.js";

export interface PromptCompilation {
  operation: ContextOperation;
  text: string;
  systemText: string;
  contextText: string;
  chars: number;
  basePromptChars: number;
  availableChars: number;
  estimatedTokens: number;
  truncated: boolean;
  sources: string[];
  manifest: Array<{ source: string; reason: string; chars: number; excluded?: string }>;
}

function truncate(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (maxChars <= 0) return { text: "", truncated: text.length > 0 };
  if (text.length <= maxChars) return { text, truncated: false };
  if (maxChars < 43) return { text: text.slice(0, maxChars), truncated: true };
  return {
    text: `${text.slice(0, Math.max(0, maxChars - 43))}\n[… truncated by writer prompt budget …]`,
    truncated: true,
  };
}

async function optional(pathname: string): Promise<string> {
  try {
    return await readFile(pathname, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function formatContext(snapshot: ContextSnapshot): string {
  const lore = snapshot.lore.map((item) => `SOURCE: ${item.path}\n${item.content}`).join("\n\n");
  return [
    `ACTIVE BEAT: ${snapshot.beat}`,
    "SEALED BEAT CONTRACT:",
    snapshot.contract || "(No beat contract was found.)",
    lore ? `RELEVANT LORE:\n${lore}` : "RELEVANT LORE: (No linked lore notes found.)",
  ].join("\n");
}

export async function compileWriterPrompt(options: {
  root: string;
  config: WriterConfig;
  mode: WriterMode;
  spec: StorySpec;
  beatIndex: number;
  basePromptChars: number;
  loadedContextPaths?: readonly string[];
  operation?: ContextOperation;
  assetPaths?: string[];
}): Promise<PromptCompilation> {
  const snapshot = await assembleContext(options);
  const operation = options.operation ?? resolveOperation(options.mode, "drafting");
  const profile = options.config.profiles[operation];
  const loaded = new Set(
    (options.loadedContextPaths ?? []).map((item) => path.resolve(options.root, item)),
  );
  const rulePaths = (
    options.assetPaths ?? (profile.proseRules ? [...options.config.style.rules] : [])
  ).map((item) => path.resolve(options.root, item));
  const available = Math.max(
    0,
    Math.min(
      options.config.prompt.maxInjectedChars,
      options.config.prompt.maxTotalChars - options.basePromptChars,
    ),
  );
  const ruleChunks = await Promise.all(
    rulePaths.map(async (file) => ({
      file,
      content: loaded.has(file) ? "" : await optional(file),
    })),
  );
  const rules = truncate(
    ruleChunks
      .filter((item) => item.content)
      .map((item) => `RULES: ${path.relative(options.root, item.file)}\n${item.content}`)
      .join("\n\n"),
    options.config.prompt.maxRuleChars,
  );
  const core = [
    "<writer-harness>",
    `Operation: ${operation}. Mode: ${options.mode}. Work on fiction as an assistant to the author; preserve author control and follow applicable provider policies. Write the material the sealed contract and active prose contract call for, including adult, violent, or otherwise graphic fiction those sources require.`,
    "Use explicit story state. Never alter a sealed spec. For drafting, show the complete prose to the author, then use writer_submit_active_beat to perform the guarded write, validation, evidence, continuity, and commit sequence.",
    "If a submission fails validation, repair the prose and resubmit it through writer_submit_active_beat; do not try to reopen the beat.",
    "For a new manuscript, the configured target may not exist yet. This is normal: do not read, touch, or create it with generic filesystem tools. writer_submit_active_beat safely creates the in-project target and its parent directories on the first draft.",
    "After the manuscript exists, generic edit may update or add valid YAML frontmatter only. The writer guard permits it only when the manuscript body after frontmatter remains byte-for-byte identical; prose changes require a writer-owned prose tool in an explicit transaction.",
    ...(operation === "polish"
      ? [
          "This is a completed-beat polish transaction. Preserve the sealed contract, canon, chronology, callout, and acceptance outcomes. Apply only exact localized replacements through writer_apply_polish; use a versioned revision for any contract or continuity change.",
        ]
      : []),
    ...(operation === "line-edit"
      ? [
          "This is a completed-scene line-edit transaction. Review the whole target through writer_get_scene_for_edit, preserve the sealed contract, canon, chronology, callouts, narrative events, and acceptance outcomes, then submit every changed beat together through writer_apply_scene_line_edit. Do not use generic filesystem mutation tools.",
        ]
      : []),
    `Continuity recording before commit is ${options.config.continuity.requireOnCommit ? "required" : "optional"} for this project.`,
    "Do not invent extra content restrictions the sealed contract and prose contract do not state. Do your best to achieve the goal inside the specification and if you are unable to do so state the reason why.",
    "</writer-harness>",
  ].join("\n");
  const context = [
    profile.contract ? `SEALED BEAT CONTRACT:\n${snapshot.contract}` : "",
    profile.prose
      ? `${operation === "draft" ? "PRECEDING BEAT PROSE" : "ACTIVE BEAT PROSE"}:\n${operation === "draft" ? snapshot.precedingProse : snapshot.activeProse}`
      : "",
    profile.lore ? formatContext({ ...snapshot, contract: "" }) : "",
    operation === "draft" ||
    operation === "review" ||
    operation === "polish" ||
    operation === "line-edit"
      ? snapshot.continuity
        ? `BOUNDED CONTINUITY:\n${snapshot.continuity}`
        : ""
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const stable = [core, rules.text ? `PROSE RULES:\n${rules.text}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const dynamic = context ? `<writer-context>\n${context}\n</writer-context>` : "";
  const stableCapped = truncate(stable, available);
  const dynamicCapped = truncate(dynamic, Math.max(0, available - stableCapped.text.length));
  const text = [stableCapped.text, dynamicCapped.text].filter(Boolean).join("\n\n");
  return {
    operation,
    text,
    systemText: stableCapped.text,
    contextText: dynamicCapped.text,
    chars: text.length,
    basePromptChars: options.basePromptChars,
    availableChars: available,
    estimatedTokens: Math.ceil(text.length / 4),
    truncated:
      stableCapped.truncated ||
      dynamicCapped.truncated ||
      rules.truncated ||
      options.basePromptChars + stable.length + dynamic.length >
        options.config.prompt.maxTotalChars,
    sources: [
      ...(profile.contract ? [path.relative(options.root, options.spec.path)] : []),
      ...(profile.lore ? snapshot.lore.map((item) => item.path) : []),
      ...(snapshot.continuity ? [options.config.continuity.timeline] : []),
      ...ruleChunks
        .filter((item) => item.content)
        .map((item) => path.relative(options.root, item.file)),
    ],
    manifest: [
      {
        source: path.relative(options.root, options.spec.path),
        reason: "sealed beat contract",
        chars: profile.contract ? snapshot.contract.length : 0,
        excluded: profile.contract ? undefined : "not required",
      },
      {
        source: path.relative(options.root, options.spec.target),
        reason: operation === "draft" ? "preceding beat prose" : "active beat prose",
        chars: profile.prose
          ? operation === "draft"
            ? snapshot.precedingProse.length
            : snapshot.activeProse.length
          : 0,
        excluded: profile.prose ? undefined : "not required",
      },
      ...snapshot.lore.map((item) => ({
        source: item.path,
        reason: "linked lore",
        chars: profile.lore ? item.content.length : 0,
        excluded: profile.lore ? undefined : "not required",
      })),
      {
        source: options.config.continuity.timeline,
        reason: "bounded continuity",
        chars:
          operation === "draft" ||
          operation === "review" ||
          operation === "polish" ||
          operation === "line-edit"
            ? snapshot.continuity.length
            : 0,
        excluded:
          operation === "draft" ||
          operation === "review" ||
          operation === "polish" ||
          operation === "line-edit"
            ? snapshot.continuity
              ? undefined
              : "not initialized"
            : "not required",
      },
      ...ruleChunks.map((item) => ({
        source: path.relative(options.root, item.file),
        reason: "instruction asset",
        chars: item.content.length,
        excluded: loaded.has(item.file)
          ? "already loaded by Pi"
          : item.content
            ? undefined
            : "missing or empty",
      })),
    ],
  };
}
