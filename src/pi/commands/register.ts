import { type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { storySpecLabel } from "../../project/artifacts.js";
import { TimelineBootstrapController } from "../../timeline/bootstrap/controller.js";
import { WriterExecutionController } from "../../execution/controller.js";
import { loadWriterStatus } from "../../workflow/transaction.js";
import { inspectExecutionReadiness } from "../../workflow/readiness.js";
import {
  writerArgumentCompletions,
  writerCommandDescription,
  writerCommandRegistry,
  writerHelp,
} from "./registry.js";

async function showWriterDashboard(
  ctx: ExtensionCommandContext,
  dependencies: {
    pi: ExtensionAPI;
    timelineBootstrap: TimelineBootstrapController;
    writerExecution: WriterExecutionController;
  },
): Promise<void> {
  if (!ctx.hasUI || !ctx.ui.select) {
    ctx.ui.notify(writerHelp, "info");
    return;
  }
  let status;
  try {
    status = await loadWriterStatus(ctx.cwd);
  } catch (error) {
    const selected = await ctx.ui.select(`Writer — ${(error as Error).message}`, [
      "Initialize directories",
      "Configuration audit",
      "Help",
    ]);
    const recoveryRoutes: Record<string, string> = {
      "Initialize directories": "init",
      "Configuration audit": "config",
      Help: "help",
    };
    if (selected) await dispatchWriterCommand(recoveryRoutes[selected], ctx, dependencies);
    return;
  }
  const readiness = await inspectExecutionReadiness(ctx.cwd);
  const choices = status.activeSpec
    ? [
        ...(status.lineEdit ? ["Cancel scene line edit"] : []),
        ...(status.polish ? ["Cancel open polish"] : []),
        ...(status.beatState === "complete"
          ? []
          : ["Execute next beat", "Execute all remaining beats"]),
        "Reset selected spec",
        "Select story spec",
        "Select preset",
        "Select mode",
        "Timeline",
        "Detailed status",
        "Configuration audit",
        "Help",
      ]
    : ["Select story spec", "Select preset", "Select mode", "Configuration audit", "Help"];
  const selected = await ctx.ui.select(
    `Writer ${readiness.ready ? "✓" : "— not ready"} · ${status.activeSpec ? storySpecLabel(status.activeSpec) : "no spec"}${status.activeBeat ? ` · Beat ${status.activeBeat} ${status.beatState}` : ""}`,
    choices,
  );
  const routes: Record<string, string> = {
    "Cancel scene line edit": "line-edit cancel",
    "Cancel open polish": "polish cancel",
    "Execute next beat": "execute",
    "Execute all remaining beats": "execute all",
    "Reset selected spec": "reset",
    "Select story spec": "spec",
    "Select preset": "preset",
    "Select mode": "mode",
    Timeline: "timeline",
    "Detailed status": "status",
    "Configuration audit": "config",
    Help: "help",
  };
  if (selected) await dispatchWriterCommand(routes[selected], ctx, dependencies);
}

export async function dispatchWriterCommand(
  args: string,
  ctx: ExtensionCommandContext,
  dependencies: {
    pi: ExtensionAPI;
    timelineBootstrap: TimelineBootstrapController;
    writerExecution: WriterExecutionController;
  },
): Promise<void> {
  const command = args.trim().replace(/\s+/g, " ");
  if (
    dependencies.writerExecution.isRunning(ctx.cwd) &&
    command !== "execute status" &&
    command !== "execute cancel" &&
    command !== "status"
  )
    throw new Error(
      "An isolated writer execution is running. Use /writer execute status or /writer execute cancel.",
    );
  await writerCommandRegistry.dispatch(command, {
    pi: dependencies.pi,
    ctx,
    timelineBootstrap: dependencies.timelineBootstrap,
    writerExecution: dependencies.writerExecution,
  });
}

export function registerWriterCommand(
  pi: ExtensionAPI,
  timelineBootstrap: TimelineBootstrapController,
  writerExecution: WriterExecutionController,
): void {
  pi.registerCommand("writer", {
    description: writerCommandDescription,
    getArgumentCompletions: writerArgumentCompletions,
    handler: async (args, ctx) => {
      try {
        const dependencies = { pi, timelineBootstrap, writerExecution };
        if (!args.trim()) await showWriterDashboard(ctx, dependencies);
        else await dispatchWriterCommand(args, ctx, dependencies);
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  });
}
