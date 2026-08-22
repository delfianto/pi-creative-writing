import { type BuildSystemPromptOptions } from "@earendil-works/pi-coding-agent";
import {
  type ContextOperation,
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
  if (turn.compilation.text) return;
  throw new Error(
    `Effective system prompt (${turn.compilation.basePromptChars} chars) leaves no room beneath prompt.max_total_chars for the required writer harness and instruction assets. Increase prompt.max_total_chars or reduce Pi context files/skills.`,
  );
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
  const [replacement, writerAppend] = await Promise.all([
    readPromptAsset(options.root, assets.system),
    readPromptAsset(options.root, assets.append),
  ]);
  if (assets.system && !replacement.trim())
    throw new Error(`System prompt asset is empty: ${assets.system}.`);
  const systemPrompt = assets.system
    ? buildReplacedSystemPrompt(replacement, writerAppend, options.systemPromptOptions)
    : appendSystemInstruction(options.baseSystemPrompt, writerAppend);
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
