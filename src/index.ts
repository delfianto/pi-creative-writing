import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerWriterCommand } from "./commands/register.js";
import { TimelineJobManager } from "./timeline-job-manager.js";
import { registerWriterTools } from "./tools/register.js";
import { registerWriterHooks } from "./writer-hooks.js";

export default function writerExtension(pi: ExtensionAPI): void {
  const timelineJobs = new TimelineJobManager();
  registerWriterCommand(pi, timelineJobs);
  registerWriterTools(pi);
  registerWriterHooks(pi, timelineJobs);
}
