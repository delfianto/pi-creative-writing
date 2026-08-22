import path from "node:path";
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { compileWriterPrompt } from "../prompt/compiler.js";
import { resolveOperation } from "../prompt/operation.js";
import { loadConfig, presetAssets } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import { loadWorkspace } from "../project/workspace.js";
import { TimelineBootstrapController } from "../timeline/bootstrap/controller.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../workflow/spec.js";
import { refreshWriterStatus } from "./ui.js";
import { guardWriterMutation } from "./mutation-guard.js";

export function writerFailurePrompt(message: string): string {
  return [
    "<writer-harness-error>",
    "An active writer project failed to load. Do not draft, replace manuscript prose, claim continuity validation, or advance writing state until the project error is repaired.",
    `Error: ${message}`,
    "Recommend /writer config or /writer status.",
    "</writer-harness-error>",
  ].join("\n");
}

export function registerWriterHooks(
  pi: ExtensionAPI,
  timelineBootstrap: TimelineBootstrapController,
): void {
  pi.on("tool_call", async (event, ctx) => {
    try {
      const decision = await guardWriterMutation(ctx.cwd, event.toolName, event.input);
      return decision.block ? { block: true, reason: decision.reason, terminate: true } : undefined;
    } catch (error) {
      return {
        block: true,
        reason: `Writer mutation guard could not verify the target: ${(error as Error).message}`,
        terminate: true,
      };
    }
  });

  pi.on("before_agent_start", async (event, ctx) => {
    let state;
    try {
      state = await loadSessionState(ctx.cwd);
    } catch (error) {
      const message = (error as Error).message;
      ctx.ui.setWidget("writer-status", ["Writer · state error"], { placement: "aboveEditor" });
      return { systemPrompt: `${event.systemPrompt}\n\n${writerFailurePrompt(message)}` };
    }
    if (!state.activeSpec) return;
    try {
      const config = await loadConfig(ctx.cwd);
      await loadWorkspace(ctx.cwd, config);
      const spec = await loadSpec(
        path.resolve(ctx.cwd, state.activeSpec),
        ctx.cwd,
        config.spec.requireSealed,
      );
      const ledger = await loadLedger(ledgerPathFor(spec.path));
      if (ledger.activeBeat === null) return;
      const operation = resolveOperation(
        state.mode ?? config.mode,
        ledger.states[ledger.activeBeat],
      );
      const compiled = await compileWriterPrompt({
        root: ctx.cwd,
        config,
        mode: state.mode ?? config.mode,
        spec,
        beatIndex: ledger.activeBeat,
        basePromptChars: event.systemPrompt.length,
        operation,
        assetPaths: presetAssets(config, state.activePreset, operation),
        loadedContextPaths: event.systemPromptOptions.contextFiles?.map((file) => file.path),
      });
      if (!compiled.text) return;
      return { systemPrompt: `${event.systemPrompt}\n\n${compiled.text}` };
    } catch (error) {
      const message = (error as Error).message;
      ctx.ui.setWidget("writer-status", ["Writer · blocked by project error"], {
        placement: "aboveEditor",
      });
      return { systemPrompt: `${event.systemPrompt}\n\n${writerFailurePrompt(message)}` };
    }
  });

  pi.on("session_start", async (_event, ctx) => {
    await refreshWriterStatus(ctx);
  });

  pi.on("session_shutdown", async () => {
    timelineBootstrap.dispose();
  });
}
