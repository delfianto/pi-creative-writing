import { type BuildSystemPromptOptions } from "@earendil-works/pi-coding-agent";
import {
  type ContextOperation,
  type ResolvedPromptAssets,
  resolvePromptAssets,
  type WriterConfig,
  type WriterMode,
} from "../project/config.js";
import { type StorySpec } from "../workflow/spec.js";
import { compileWriterPrompt, type PromptCompilation } from "./compiler.js";
import { appendSystemInstruction, buildReplacedSystemPrompt, readPromptAsset } from "./system.js";

export interface WriterTurnPrompt {
  systemPrompt: string;
  compilation: PromptCompilation;
  assets: ReturnType<typeof resolvePromptAssets>;
}

export function assertWriterBriefAvailable(turn: WriterTurnPrompt): void {
  if (turn.compilation.systemText) return;
  throw new Error(
    `Effective system prompt (${turn.compilation.basePromptChars} chars) leaves no room beneath prompt.max_total_chars for the required writer harness and instruction assets. Increase prompt.max_total_chars or reduce Pi context files/skills.`,
  );
}

export async function buildWriterSystemPrompt(options: {
  root: string;
  assets: ResolvedPromptAssets;
  baseSystemPrompt: string;
  systemPromptOptions: BuildSystemPromptOptions;
}): Promise<string> {
  const [replacement, writerAppend] = await Promise.all([
    readPromptAsset(options.root, options.assets.system),
    readPromptAsset(options.root, options.assets.append),
  ]);
  if (options.assets.system && !replacement.trim())
    throw new Error(`System prompt asset is empty: ${options.assets.system}.`);
  return options.assets.system
    ? buildReplacedSystemPrompt(replacement, writerAppend, options.systemPromptOptions)
    : appendSystemInstruction(options.baseSystemPrompt, writerAppend);
}

export async function buildWriterTurnPrompt(options: {
  root: string;
  config: WriterConfig;
  mode: WriterMode;
  presetName?: string;
  spec: StorySpec;
  beatIndex: number;
  operation: ContextOperation;
  baseSystemPrompt: string;
  systemPromptOptions: BuildSystemPromptOptions;
}): Promise<WriterTurnPrompt> {
  const assets = resolvePromptAssets(options.config, options.presetName, options.operation);
  const systemPrompt = await buildWriterSystemPrompt({
    root: options.root,
    assets,
    baseSystemPrompt: options.baseSystemPrompt,
    systemPromptOptions: options.systemPromptOptions,
  });
  const compilation = await compileWriterPrompt({
    root: options.root,
    config: options.config,
    mode: options.mode,
    spec: options.spec,
    beatIndex: options.beatIndex,
    basePromptChars: systemPrompt.length,
    operation: options.operation,
    assetPaths: assets.instructions,
    loadedContextPaths: options.systemPromptOptions.contextFiles?.map((file) => file.path),
  });
  return { systemPrompt, compilation, assets };
}
