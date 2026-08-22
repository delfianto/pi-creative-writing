import { mkdir } from "node:fs/promises";
import path from "node:path";
import { type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { loadConfig, presetAssets } from "../config.js";
import { assembleContext } from "../context.js";
import { resolveOperation } from "../operation.js";
import { inspectProject } from "../project-status.js";
import { compileWriterPrompt } from "../prompt.js";
import { loadActiveTransaction, loadWriterStatus, renderJson } from "../writer-runtime.js";

export async function handleProjectCommand(
  command: string,
  rest: string[],
  ctx: ExtensionCommandContext,
): Promise<boolean> {
  if (command === "init") {
    const config = await loadConfig(ctx.cwd);
    await Promise.all(
      Object.values(config.paths).map((relative) =>
        mkdir(path.resolve(ctx.cwd, relative), { recursive: true }),
      ),
    );
    ctx.ui.notify("Writing-project directories are ready.", "info");
    return true;
  }
  if (command === "status") {
    ctx.ui.notify(renderJson(await loadWriterStatus(ctx.cwd)), "info");
    return true;
  }
  if (command === "config") {
    if (rest.length) throw new Error("Usage: /writer config");
    ctx.ui.notify(renderJson(await inspectProject(ctx.cwd)), "info");
    return true;
  }
  if (command === "context") {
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
    return true;
  }
  if (command === "prompt") {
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
    return true;
  }
  if (command === "resume") {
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
    return true;
  }
  return false;
}
