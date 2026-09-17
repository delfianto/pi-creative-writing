import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWriterCommand } from "./pi/commands/register.js";
import { registerWriterHooks } from "./pi/hooks.js";
import { registerWriterTools } from "./pi/tools/register.js";
import { TimelineBootstrapController } from "./timeline/bootstrap/controller.js";

export default function writerExtension(pi: ExtensionAPI): void {
  const timelineBootstrap = new TimelineBootstrapController();
  registerWriterCommand(pi, timelineBootstrap);
  registerWriterTools(pi);
  registerWriterHooks(pi, timelineBootstrap);
}
