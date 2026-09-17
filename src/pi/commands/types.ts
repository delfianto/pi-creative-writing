import { type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { type TimelineBootstrapController } from "../../timeline/bootstrap/controller.js";
import { type WriterExecutionController } from "../../execution/controller.js";

export interface WriterCommandEnvironment {
  pi: ExtensionAPI;
  ctx: ExtensionCommandContext;
  timelineBootstrap: TimelineBootstrapController;
  writerExecution: WriterExecutionController;
}

export interface WriterCommand {
  path: readonly string[];
  usage: string;
  summary?: string;
  execute(args: string[], environment: WriterCommandEnvironment): Promise<void>;
}

export function assertNoArguments(args: string[], usage: string): void {
  if (args.length) throw new Error(`Usage: ${usage}`);
}
