import { type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { writerCommandDescription, writerHelp, writerUsage } from "../command-catalog.js";
import { TimelineJobManager } from "../timeline-job-manager.js";
import { handleBeatCommand } from "./beat.js";
import { handleProjectCommand } from "./project.js";
import { handleSelectionCommand } from "./selection.js";
import { handleTimelineCommand } from "./timeline.js";

export async function dispatchWriterCommand(
  args: string,
  ctx: ExtensionCommandContext,
  dependencies: { pi: ExtensionAPI; timelineJobs: TimelineJobManager },
): Promise<void> {
  const [command, ...rest] = args.trim().split(/\s+/);
  if (!command || command === "help") {
    ctx.ui.notify(writerHelp, "info");
    return;
  }
  if (await handleProjectCommand(command, rest, ctx)) return;
  if (await handleSelectionCommand(command, rest, ctx, dependencies.pi)) return;
  if (command === "beat") {
    await handleBeatCommand(rest, ctx);
    return;
  }
  if (command === "timeline") {
    await handleTimelineCommand(rest, ctx, dependencies.timelineJobs);
    return;
  }
  throw new Error(writerUsage);
}

export function registerWriterCommand(pi: ExtensionAPI, timelineJobs: TimelineJobManager): void {
  pi.registerCommand("writer", {
    description: writerCommandDescription,
    handler: async (args, ctx) => {
      try {
        await dispatchWriterCommand(args, ctx, { pi, timelineJobs });
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  });
}
