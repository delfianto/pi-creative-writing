export interface WriterCommandHelp {
  usage: string;
  summary: string;
}

export const writerCommands: readonly WriterCommandHelp[] = [
  { usage: "/writer init", summary: "create configured Lore, Scenes, and Specs directories" },
  { usage: "/writer status", summary: "show the active spec and beat state" },
  {
    usage: "/writer config",
    summary: "audit configuration, directories, and configured file paths",
  },
  {
    usage: "/writer mode <name>",
    summary: "set brainstorm, spec, draft, rewrite, critique, or lore mode",
  },
  {
    usage: "/writer spec [path]|clear",
    summary: "select, set, or clear the active story spec",
  },
  {
    usage: "/writer preset list|use [name]|status|clear",
    summary: "manage writing loadouts",
  },
  { usage: "/writer context", summary: "show bounded context for the active beat" },
  { usage: "/writer prompt", summary: "show the resolved writer brief" },
  {
    usage: "/writer timeline [status|audit]",
    summary: "inspect the derived continuity index",
  },
  {
    usage: "/writer timeline init [status|resume|cancel|rebuild]",
    summary: "bootstrap or manage indexing",
  },
  {
    usage: "/writer beat open|validate|accept|commit",
    summary: "run the active-beat transaction",
  },
  { usage: "/writer resume", summary: "show the safe next action" },
] as const;

export const writerHelp = [
  "Writer commands:",
  ...writerCommands.map((command) => `${command.usage} — ${command.summary}`),
].join("\n");

export const writerUsage = [
  "Usage: /writer help",
  ...writerCommands.map((item) => item.usage),
].join(" | ");

export const writerCommandDescription =
  "Structured fiction workflow, loadouts, continuity, validation, and recovery. Run /writer for help.";
