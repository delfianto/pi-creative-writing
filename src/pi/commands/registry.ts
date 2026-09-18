import { beatCommands } from "./beat.js";
import { executionCommands } from "./execution.js";
import { projectCommands } from "./project.js";
import { WriterCommandRegistry } from "./router.js";
import { selectionCommands } from "./selection.js";
import { timelineCommands } from "./timeline.js";

export const writerCommands = [
  ...projectCommands,
  ...executionCommands,
  ...selectionCommands,
  ...timelineCommands,
  ...beatCommands,
] as const;

export const writerCommandRegistry = new WriterCommandRegistry(writerCommands);
export const writerHelp = writerCommandRegistry.help;

export const writerCommandDescription =
  "Structured fiction workflow, loadouts, continuity, validation, and recovery. Run /writer for the dashboard.";

const completionValues = [
  "execute",
  "execute next",
  "execute all",
  "execute status",
  "execute cancel",
  "reset",
  "line-edit",
  "line-edit cancel",
  "polish",
  "polish cancel",
  "status",
  "config",
  "context status",
  "debug",
  "spec",
  "spec clear",
  "preset",
  "preset list",
  "preset clear",
  "mode",
  "mode brainstorm",
  "mode spec",
  "mode draft",
  "mode rewrite",
  "mode critique",
  "mode lore",
  "beat edit",
  "timeline",
  "timeline init",
  "timeline resume",
  "timeline cancel",
  "timeline rebuild",
  "timeline audit",
  "help",
] as const;

export function writerArgumentCompletions(prefix: string) {
  const values = completionValues.filter((value) => value.startsWith(prefix));
  return values.length ? values.map((value) => ({ value, label: value })) : null;
}
