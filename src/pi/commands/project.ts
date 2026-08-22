import { mkdir } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import { assembleContext } from "../../prompt/context.js";
import { resolveOperation } from "../../prompt/operation.js";
import { buildWriterTurnPrompt } from "../../prompt/turn.js";
import { inspectProject } from "../../project/audit.js";
import { loadConfig } from "../../project/config.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { assertNoArguments, type WriterCommand } from "./types.js";

const usages = {
  init: "/writer init",
  status: "/writer status",
  config: "/writer config",
  context: "/writer context",
  prompt: "/writer prompt",
  debug: "/writer debug [user-input]",
} as const;

function debugText(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

export const projectCommands = [
  {
    path: ["init"],
    usage: usages.init,
    summary: "create configured Lore, Scenes, and Specs directories",
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.init);
      const config = await loadConfig(ctx.cwd);
      await Promise.all(
        Object.values(config.paths).map((relative) =>
          mkdir(path.resolve(ctx.cwd, relative), { recursive: true }),
        ),
      );
      ctx.ui.notify("Writing-project directories are ready.", "info");
    },
  },
  {
    path: ["status"],
    usage: usages.status,
    summary: "show the active spec and beat state",
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.status);
      ctx.ui.notify(renderJson(await loadWriterStatus(ctx.cwd)), "info");
    },
  },
  {
    path: ["config"],
    usage: usages.config,
    summary: "audit configuration, directories, and configured file paths",
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.config);
      ctx.ui.notify(renderJson(await inspectProject(ctx.cwd)), "info");
    },
  },
  {
    path: ["context"],
    usage: usages.context,
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.context);
      const transaction = await loadActiveTransaction(ctx.cwd);
      ctx.ui.notify(
        renderJson(
          await assembleContext({
            root: ctx.cwd,
            config: transaction.config,
            spec: transaction.spec,
            beatIndex: transaction.beatIndex,
          }),
        ),
        "info",
      );
    },
  },
  {
    path: ["prompt"],
    usage: usages.prompt,
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.prompt);
      const transaction = await loadActiveTransaction(ctx.cwd);
      const mode = transaction.state.mode ?? transaction.config.mode;
      const operation = resolveOperation(mode, transaction.ledger.states[transaction.beatIndex]);
      const turn = await buildWriterTurnPrompt({
        root: ctx.cwd,
        config: transaction.config,
        mode,
        presetName: transaction.state.activePreset,
        spec: transaction.spec,
        beatIndex: transaction.beatIndex,
        operation,
        baseSystemPrompt: ctx.getSystemPrompt(),
        systemPromptOptions: ctx.getSystemPromptOptions(),
      });
      const result = turn.compilation;
      ctx.ui.notify(
        renderJson({
          chars: result.chars,
          basePromptChars: result.basePromptChars,
          availableChars: result.availableChars,
          operation: result.operation,
          system: turn.assets.system ?? null,
          append: turn.assets.append ?? null,
          estimatedTokens: result.estimatedTokens,
          truncated: result.truncated,
          manifest: result.manifest,
          text: result.text,
        }),
        "info",
      );
    },
  },
  {
    path: ["debug"],
    usage: usages.debug,
    summary: "preview the effective writer system prompt for simulated user input",
    async execute(args, { ctx }) {
      const userPrompt = args.join(" ").trim();
      const transaction = await loadActiveTransaction(ctx.cwd);
      const mode = transaction.state.mode ?? transaction.config.mode;
      const operation = resolveOperation(mode, transaction.ledger.states[transaction.beatIndex]);
      const turn = await buildWriterTurnPrompt({
        root: ctx.cwd,
        config: transaction.config,
        mode,
        presetName: transaction.state.activePreset,
        spec: transaction.spec,
        beatIndex: transaction.beatIndex,
        operation,
        baseSystemPrompt: ctx.getSystemPrompt(),
        systemPromptOptions: ctx.getSystemPromptOptions(),
      });
      ctx.ui.notify(
        stringify(
          {
            warning:
              "Dry run before later extension hooks and provider-level payload rewriting; no model turn was sent.",
            operation,
            routing: {
              stableSystemPrompt: {
                delivery: "system",
                chars: turn.systemPrompt.length,
                containsWriterHarness: turn.systemPrompt.includes("<writer-harness>"),
                containsBeatProse:
                  turn.systemPrompt.includes("PRECEDING BEAT PROSE") ||
                  turn.systemPrompt.includes("ACTIVE BEAT PROSE"),
              },
              transientWriterContext: {
                delivery: "hidden custom message converted by Pi to user-role context",
                chars: turn.compilation.text.length,
                containsWriterHarness: turn.compilation.text.includes("<writer-harness>"),
                containsBeatProse:
                  turn.compilation.text.includes("PRECEDING BEAT PROSE") ||
                  turn.compilation.text.includes("ACTIVE BEAT PROSE"),
              },
            },
            assets: {
              system: turn.assets.system ?? null,
              append: turn.assets.append ?? null,
              supplemental: turn.assets.instructions,
            },
            chars: {
              baseSystem: turn.compilation.basePromptChars,
              writerAvailable: turn.compilation.availableChars,
              writerInjected: turn.compilation.chars,
              effectiveSystem: turn.systemPrompt.length,
              user: userPrompt.length,
              estimatedSystemTokens: Math.ceil(turn.systemPrompt.length / 4),
            },
            piContext: {
              contextFiles:
                ctx.getSystemPromptOptions().contextFiles?.map((file) => ({
                  path: file.path,
                  chars: file.content.length,
                })) ?? [],
              skills:
                ctx.getSystemPromptOptions().skills?.map((skill) => ({
                  name: skill.name,
                  location: skill.filePath,
                })) ?? [],
            },
            truncated: turn.compilation.truncated,
            manifest: turn.compilation.manifest,
            systemPrompt: debugText(turn.systemPrompt),
            contextMessage: debugText(turn.compilation.text),
            userPrompt: debugText(userPrompt),
          },
          { lineWidth: 0 },
        ),
        "info",
      );
    },
  },
] satisfies readonly WriterCommand[];
