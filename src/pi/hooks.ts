import path from "node:path";
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveOperation } from "../prompt/operation.js";
import { applyPiContextPolicy } from "../prompt/pi-context.js";
import {
  assertWriterBriefAvailable,
  buildWriterSystemPrompt,
  buildWriterTurnPrompt,
} from "../prompt/turn.js";
import { defaultConfig, loadConfig, resolvePromptAssets } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import { loadWorkspace } from "../project/workspace.js";
import { TimelineBootstrapController } from "../timeline/bootstrap/controller.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../workflow/spec.js";
import { loadPolishTransaction } from "../workflow/polish.js";
import { loadLineEditTransaction } from "../workflow/line-edit.js";
import { refreshWriterStatus } from "./ui.js";
import { guardWriterMutation } from "./mutation-guard.js";
import { applyPresetModel } from "./preset.js";
import { appendSystemInstruction } from "../prompt/system.js";
import { WriterExecutionController } from "../execution/controller.js";

const writerContextType = "pi-creative-writing-context";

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
  writerExecution: WriterExecutionController,
): void {
  pi.on("tool_call", async (event, ctx) => {
    if (writerExecution.isRunning(ctx.cwd) && event.toolName.startsWith("writer_"))
      return {
        block: true,
        reason:
          "An isolated writer execution is running; cancel it before using writer mutation tools.",
        terminate: true,
      };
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
    const safePiContext = applyPiContextPolicy(
      ctx.cwd,
      defaultConfig.pi.context,
      event.systemPrompt,
      event.systemPromptOptions,
    );
    let state;
    let config;
    try {
      [state, config] = await Promise.all([loadSessionState(ctx.cwd), loadConfig(ctx.cwd)]);
    } catch (error) {
      const message = (error as Error).message;
      ctx.ui.setWidget("writer-status", ["Writer · state error"], { placement: "aboveEditor" });
      return {
        systemPrompt: appendSystemInstruction(
          safePiContext.systemPrompt,
          writerFailurePrompt(message),
        ),
      };
    }
    const piContext = applyPiContextPolicy(
      ctx.cwd,
      config.pi.context,
      event.systemPrompt,
      event.systemPromptOptions,
    );
    if (!state.activeSpec) {
      return piContext.systemPrompt === event.systemPrompt
        ? undefined
        : { systemPrompt: piContext.systemPrompt };
    }
    try {
      await loadWorkspace(ctx.cwd, config);
      const spec = await loadSpec(
        path.resolve(ctx.cwd, state.activeSpec),
        ctx.cwd,
        config.spec.requireSealed,
      );
      const ledger = await loadLedger(ledgerPathFor(spec.path));
      if (state.lineEdit) {
        const transaction = await loadLineEditTransaction(ctx.cwd);
        const turn = await buildWriterTurnPrompt({
          root: ctx.cwd,
          config: transaction.config,
          mode: state.mode ?? config.mode,
          presetName: state.activePreset,
          spec: transaction.spec,
          beatIndex: (transaction.lineEdit.currentBeat ?? state.correction?.beat ?? 1) - 1,
          operation: "line-edit",
          baseSystemPrompt: piContext.systemPrompt,
          systemPromptOptions: piContext.options,
        });
        assertWriterBriefAvailable(turn);
        return {
          systemPrompt: appendSystemInstruction(turn.systemPrompt, turn.compilation.text),
        };
      }
      if (state.polish) {
        const transaction = await loadPolishTransaction(ctx.cwd);
        const turn = await buildWriterTurnPrompt({
          root: ctx.cwd,
          config: transaction.config,
          mode: state.mode ?? config.mode,
          presetName: state.activePreset,
          spec: transaction.spec,
          beatIndex: transaction.polish.beat - 1,
          operation: "polish",
          baseSystemPrompt: piContext.systemPrompt,
          systemPromptOptions: piContext.options,
        });
        assertWriterBriefAvailable(turn);
        return {
          systemPrompt: appendSystemInstruction(turn.systemPrompt, turn.compilation.text),
        };
      }
      if (ledger.activeBeat === null) {
        const assets = resolvePromptAssets(config, state.activePreset, "commit");
        const systemPrompt = await buildWriterSystemPrompt({
          root: ctx.cwd,
          assets,
          baseSystemPrompt: piContext.systemPrompt,
          systemPromptOptions: piContext.options,
        });
        return systemPrompt === event.systemPrompt ? undefined : { systemPrompt };
      }
      const operation = resolveOperation(
        state.mode ?? config.mode,
        ledger.states[ledger.activeBeat],
      );
      const turn = await buildWriterTurnPrompt({
        root: ctx.cwd,
        config,
        mode: state.mode ?? config.mode,
        presetName: state.activePreset,
        spec,
        beatIndex: ledger.activeBeat,
        operation,
        baseSystemPrompt: piContext.systemPrompt,
        systemPromptOptions: piContext.options,
      });
      assertWriterBriefAvailable(turn);
      return {
        systemPrompt: appendSystemInstruction(turn.systemPrompt, turn.compilation.text),
      };
    } catch (error) {
      const message = (error as Error).message;
      ctx.ui.setWidget("writer-status", ["Writer · blocked by project error"], {
        placement: "aboveEditor",
      });
      return {
        systemPrompt: appendSystemInstruction(piContext.systemPrompt, writerFailurePrompt(message)),
      };
    }
  });

  pi.on("context", async (event) => {
    const hasLegacyContext = event.messages.some(
      (message) => (message as { customType?: string }).customType === writerContextType,
    );
    if (!hasLegacyContext) return;
    return {
      messages: event.messages.filter((message) => {
        const candidate = message as { customType?: string };
        return candidate.customType !== writerContextType;
      }),
    };
  });

  pi.on("session_start", async (_event, ctx) => {
    try {
      const [state, config] = await Promise.all([loadSessionState(ctx.cwd), loadConfig(ctx.cwd)]);
      if (state.activePreset) {
        await applyPresetModel(
          pi,
          ctx,
          state.activePreset,
          config.presets[state.activePreset]?.model,
        );
      }
    } catch (error) {
      ctx.ui.notify(`Writer preset model was not restored: ${(error as Error).message}`, "warning");
    }
    await refreshWriterStatus(ctx);
  });

  pi.on("session_shutdown", async () => {
    timelineBootstrap.dispose();
    writerExecution.dispose();
  });
}
