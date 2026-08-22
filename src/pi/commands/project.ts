import { mkdir } from "node:fs/promises";
import path from "node:path";
import { compileWriterPrompt } from "../../prompt/compiler.js";
import { assembleContext } from "../../prompt/context.js";
import { resolveOperation } from "../../prompt/operation.js";
import { inspectProject } from "../../project/audit.js";
import { loadConfig, presetAssets } from "../../project/config.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../../workflow/transaction.js";
import { assertNoArguments, type WriterCommand } from "./types.js";

const usages = {
  init: "/writer init",
  status: "/writer status",
  config: "/writer config",
  context: "/writer context",
  prompt: "/writer prompt",
  resume: "/writer resume",
} as const;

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
    summary: "show bounded context for the active beat",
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
    summary: "show the resolved writer brief",
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.prompt);
      const transaction = await loadActiveTransaction(ctx.cwd);
      const mode = transaction.state.mode ?? transaction.config.mode;
      const operation = resolveOperation(mode, transaction.ledger.states[transaction.beatIndex]);
      const result = await compileWriterPrompt({
        root: ctx.cwd,
        config: transaction.config,
        mode,
        spec: transaction.spec,
        beatIndex: transaction.beatIndex,
        basePromptChars: 0,
        operation,
        assetPaths: presetAssets(transaction.config, transaction.state.activePreset, operation),
      });
      ctx.ui.notify(
        renderJson({
          chars: result.chars,
          operation: result.operation,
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
    path: ["resume"],
    usage: usages.resume,
    summary: "show the safe next action",
    async execute(args, { ctx }) {
      assertNoArguments(args, usages.resume);
      const current = await loadWriterStatus(ctx.cwd);
      const action =
        current.beatState === "pending"
          ? "Run /writer beat open."
          : current.beatState === "drafting"
            ? "Draft only the active beat, then run /writer beat validate."
            : current.beatState === "validating"
              ? "Repair the active beat if needed, validate again, record each acceptance criterion, then commit."
              : "Select a spec or inspect /writer status.";
      ctx.ui.notify(`${renderJson(current)}\n\nSafe next action: ${action}`, "info");
    },
  },
] satisfies readonly WriterCommand[];
