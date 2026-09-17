import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWriterCommand } from "./pi/commands/register.js";
import { registerWriterHooks } from "./pi/hooks.js";
import { registerWriterTools } from "./pi/tools/register.js";
import { TimelineBootstrapController } from "./timeline/bootstrap/controller.js";
import { WriterExecutionController } from "./execution/controller.js";

export default function writerExtension(pi: ExtensionAPI): void {
  const timelineBootstrap = new TimelineBootstrapController();
  const writerExecution = new WriterExecutionController();
  registerWriterCommand(pi, timelineBootstrap, writerExecution);
  registerWriterTools(pi);
  registerWriterHooks(pi, timelineBootstrap, writerExecution);
}
