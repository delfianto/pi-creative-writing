export const writerHelp = [
  "Writer commands:",
  "/writer init — create configured Lore, Scenes, and Specs directories",
  "/writer status — show the active spec and beat state",
  "/writer config — audit configuration, directories, and configured file paths",
  "/writer mode <name> — set brainstorm, spec, draft, rewrite, critique, or lore mode",
  "/writer spec [path] — select a story spec, or set one by project-relative path or @file",
  "/writer preset list|use [name]|status|clear — manage writing loadouts",
  "/writer context — show bounded context for the active beat",
  "/writer prompt — show the resolved writer brief",
  "/writer beat open|validate|accept|commit — run the active-beat transaction",
  "/writer resume — show the safe next action",
].join("\n");
