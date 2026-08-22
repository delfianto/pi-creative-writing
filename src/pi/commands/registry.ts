import { beatCommands } from "./beat.js";
import { projectCommands } from "./project.js";
import { WriterCommandRegistry } from "./router.js";
import { selectionCommands } from "./selection.js";
import { timelineCommands } from "./timeline.js";

export const writerCommands = [
  ...projectCommands,
  ...selectionCommands,
  ...timelineCommands,
  ...beatCommands,
] as const;

export const writerCommandRegistry = new WriterCommandRegistry(writerCommands);
export const writerHelp = writerCommandRegistry.help;

export const writerCommandDescription =
  "Structured fiction workflow, loadouts, continuity, validation, and recovery. Run /writer for help.";
