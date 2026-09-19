import { mkdir } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import { assembleContext } from "../../prompt/context.js";
import { resolveOperation } from "../../prompt/operation.js";
import { applyPiContextPolicy } from "../../prompt/pi-context.js";
import { buildWriterSystemPrompt, buildWriterTurnPrompt } from "../../prompt/turn.js";
import { appendSystemInstruction } from "../../prompt/system.js";
import { inspectProject } from "../../project/audit.js";
import { loadConfig, resolvePromptAssets } from "../../project/config.js";
import { loadSessionState } from "../../project/session.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { loadPolishTransaction } from "../../workflow/polish.js";
import { assertNoArguments, type WriterCommand } from "./types.js";
import { getConversationDiagnostics } from "../conversation.js";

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

const debugBanner = `# ${"=".repeat(94)}`;

function debugYamlSection(label: string, value: Record<string, unknown>): string {
  return [
    debugBanner,
    `# ${label}`,
    debugBanner,
    stringify(value, { lineWidth: 0 }).trimEnd(),
  ].join("\n");
}

function formatDebugYaml(
  summary: Record<string, unknown>,
  systemPrompt: string,
  contextMessage: string,
  userPrompt: string,
): string {
  return `${[
    stringify(summary, { lineWidth: 0 }).trimEnd(),
    debugYamlSection("STABLE SYSTEM PROMPT — CACHEABLE FOR THE ACTIVE OPERATION AND LOADOUT", {
      systemPrompt,
    }),
    debugYamlSection("TRANSIENT WRITER CONTEXT — REFRESHED FROM FILES FOR THIS TURN", {
      contextMessage,
    }),
    debugYamlSection("SIMULATED USER PROMPT — OPTIONAL DEBUG INPUT; NO MODEL TURN WAS SENT", {
      userPrompt,
    }),
  ].join("\n\n")}\n`;
}

export const projectCommands = [
  {
    path: ["context", "status"],
    usage: "/writer context status",
    summary: "inspect outgoing history size, author directions, and provider request size",
    async execute(args, { ctx }) {
      assertNoArguments(args, "/writer context status");
      ctx.ui.notify(
        renderJson(
          getConversationDiagnostics(ctx) ?? {
            message: "No bounded writer request recorded in this Pi session yet.",
          },
        ),
        "info",
      );
    },
  },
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
      const state = await loadSessionState(ctx.cwd);
      const transaction = state.polish
        ? await loadPolishTransaction(ctx.cwd)
        : await loadActiveTransaction(ctx.cwd);
      ctx.ui.notify(
        renderJson(
          await assembleContext({
            root: ctx.cwd,
            config: transaction.config,
            spec: transaction.spec,
            beatIndex:
              "beatIndex" in transaction ? transaction.beatIndex : transaction.polish.beat - 1,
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
      const state = await loadSessionState(ctx.cwd);
      const transaction = state.polish
        ? await loadPolishTransaction(ctx.cwd)
        : await loadActiveTransaction(ctx.cwd);
      const mode = transaction.state.mode ?? transaction.config.mode;
      const beatIndex =
        "beatIndex" in transaction ? transaction.beatIndex : transaction.polish.beat - 1;
      const operation =
        "beatIndex" in transaction
          ? resolveOperation(mode, transaction.ledger.states[transaction.beatIndex])
          : "polish";
      const piContext = applyPiContextPolicy(
        ctx.cwd,
        transaction.config.pi.context,
        ctx.getSystemPrompt(),
        ctx.getSystemPromptOptions(),
      );
      const turn = await buildWriterTurnPrompt({
        root: ctx.cwd,
        config: transaction.config,
        mode,
        presetName: transaction.state.activePreset,
        spec: transaction.spec,
        beatIndex,
        operation,
        baseSystemPrompt: piContext.systemPrompt,
        systemPromptOptions: piContext.options,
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
      const [config, state] = await Promise.all([loadConfig(ctx.cwd), loadSessionState(ctx.cwd)]);
      const transaction = state.activeSpec
        ? state.polish
          ? await loadPolishTransaction(ctx.cwd)
          : await loadActiveTransaction(ctx.cwd)
        : undefined;
      const mode = transaction?.state.mode ?? state.mode ?? config.mode;
      const operation = transaction
        ? "beatIndex" in transaction
          ? resolveOperation(mode, transaction.ledger.states[transaction.beatIndex])
          : "polish"
        : resolveOperation(mode, "drafting");
      const assets = resolvePromptAssets(config, state.activePreset, operation);
      const rawSystemPromptOptions = ctx.getSystemPromptOptions();
      const piContext = applyPiContextPolicy(
        ctx.cwd,
        config.pi.context,
        ctx.getSystemPrompt(),
        rawSystemPromptOptions,
      );
      const turn = transaction
        ? await buildWriterTurnPrompt({
            root: ctx.cwd,
            config: transaction.config,
            mode,
            presetName: transaction.state.activePreset,
            spec: transaction.spec,
            beatIndex:
              "beatIndex" in transaction ? transaction.beatIndex : transaction.polish.beat - 1,
            operation,
            baseSystemPrompt: piContext.systemPrompt,
            systemPromptOptions: piContext.options,
          })
        : undefined;
      const systemPrompt =
        turn?.systemPrompt ??
        (await buildWriterSystemPrompt({
          root: ctx.cwd,
          assets,
          baseSystemPrompt: piContext.systemPrompt,
          systemPromptOptions: piContext.options,
        }));
      const stableWriterInstruction = turn?.compilation.systemText ?? "";
      const contextMessage = turn?.compilation.contextText ?? "";
      const effectiveSystemPrompt = appendSystemInstruction(systemPrompt, stableWriterInstruction);
      const writerAvailable =
        turn?.compilation.availableChars ??
        Math.max(
          0,
          Math.min(
            config.prompt.maxInjectedChars,
            config.prompt.maxTotalChars - systemPrompt.length,
          ),
        );
      ctx.ui.notify(
        formatDebugYaml(
          {
            warning:
              "Dry run before later extension hooks and provider-level payload rewriting; no model turn was sent.",
            operation,
            activeSpec: state.activeSpec ?? null,
            contextStatus: transaction
              ? "compiled for the active beat"
              : "omitted because no active spec is selected",
            routing: {
              stableSystemPrompt: {
                delivery: "system",
                chars: effectiveSystemPrompt.length,
                containsWriterHarness: effectiveSystemPrompt.includes("<writer-harness>"),
                containsBeatProse:
                  effectiveSystemPrompt.includes("PRECEDING BEAT PROSE") ||
                  effectiveSystemPrompt.includes("ACTIVE BEAT PROSE"),
              },
              transientWriterContext: {
                delivery: "hidden custom message converted by Pi to user-role context",
                chars: contextMessage.length,
                containsWriterHarness: contextMessage.includes("<writer-harness>"),
                containsBeatProse:
                  contextMessage.includes("PRECEDING BEAT PROSE") ||
                  contextMessage.includes("ACTIVE BEAT PROSE"),
              },
            },
            assets: {
              system: assets.system ?? null,
              append: assets.append ?? null,
              supplemental: assets.instructions,
            },
            chars: {
              baseSystem: systemPrompt.length,
              writerAvailable,
              writerInjected: turn?.compilation.chars ?? 0,
              writerSystem: stableWriterInstruction.length,
              writerContext: contextMessage.length,
              effectiveSystem: effectiveSystemPrompt.length,
              user: userPrompt.length,
              estimatedSystemTokens: Math.ceil(effectiveSystemPrompt.length / 4),
            },
            piContext: {
              scope: config.pi.context,
              discoveredContextFiles:
                rawSystemPromptOptions.contextFiles?.map((file) => ({
                  path: file.path,
                  chars: file.content.length,
                })) ?? [],
              deliveredContextFiles:
                piContext.options.contextFiles?.map((file) => ({
                  path: file.path,
                  chars: file.content.length,
                })) ?? [],
              excludedContextFiles: piContext.excludedContextPaths,
              skills:
                rawSystemPromptOptions.skills?.map((skill) => ({
                  name: skill.name,
                  location: skill.filePath,
                })) ?? [],
            },
            truncated: turn?.compilation.truncated ?? false,
            manifest: turn?.compilation.manifest ?? [],
          },
          debugText(effectiveSystemPrompt),
          debugText(contextMessage),
          debugText(userPrompt),
        ),
        "info",
      );
    },
  },
] satisfies readonly WriterCommand[];
