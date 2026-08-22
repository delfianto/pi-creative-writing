import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWriterCommand } from "./commands/register.js";
import { TimelineBootstrapController } from "./timeline/bootstrap/controller.js";
import { registerWriterTools } from "./tools/register.js";
import { registerWriterHooks } from "./writer-hooks.js";

export default function writerExtension(pi: ExtensionAPI): void {
  const timelineBootstrap = new TimelineBootstrapController();
  registerWriterCommand(pi, timelineBootstrap);
  registerWriterTools(pi);
  registerWriterHooks(pi, timelineBootstrap);
}
