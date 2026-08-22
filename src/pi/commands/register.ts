import { type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { TimelineBootstrapController } from "../../timeline/bootstrap/controller.js";
import { writerCommandDescription, writerCommandRegistry } from "./registry.js";

export async function dispatchWriterCommand(
  args: string,
  ctx: ExtensionCommandContext,
  dependencies: { pi: ExtensionAPI; timelineBootstrap: TimelineBootstrapController },
): Promise<void> {
  await writerCommandRegistry.dispatch(args, {
    pi: dependencies.pi,
    ctx,
    timelineBootstrap: dependencies.timelineBootstrap,
  });
}

export function registerWriterCommand(
  pi: ExtensionAPI,
  timelineBootstrap: TimelineBootstrapController,
): void {
  pi.registerCommand("writer", {
    description: writerCommandDescription,
    handler: async (args, ctx) => {
      try {
        await dispatchWriterCommand(args, ctx, { pi, timelineBootstrap });
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  });
}
