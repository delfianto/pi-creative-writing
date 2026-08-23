import path from "node:path";
import { type BuildSystemPromptOptions } from "@earendil-works/pi-coding-agent";
import { type PiContextScope } from "../project/config.js";

export interface AppliedPiContextPolicy {
  options: BuildSystemPromptOptions;
  systemPrompt: string;
  discoveredContextPaths: string[];
  deliveredContextPaths: string[];
  excludedContextPaths: string[];
}

function isWithinProject(root: string, pathname: string): boolean {
  const projectRoot = path.resolve(root);
  const candidate = path.resolve(
    path.isAbsolute(pathname) ? pathname : path.join(projectRoot, pathname),
  );
  const relative = path.relative(projectRoot, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}

function removeContextFiles(
  systemPrompt: string,
  excluded: BuildSystemPromptOptions["contextFiles"],
): string {
  let result = systemPrompt;
  for (const file of excluded ?? []) {
    const section = `<project_instructions path="${file.path}">\n${file.content}\n</project_instructions>\n\n`;
    result = result.replace(section, "");
  }
  const emptyContext =
    "\n\n<project_context>\n\nProject-specific instructions and guidelines:\n\n</project_context>\n";
  return result.replace(emptyContext, "");
}

export function applyPiContextPolicy(
  root: string,
  scope: PiContextScope,
  currentSystemPrompt: string,
  source: BuildSystemPromptOptions,
): AppliedPiContextPolicy {
  const discovered = source.contextFiles ?? [];
  const delivered =
    scope === "project"
      ? discovered.filter((file) => isWithinProject(root, file.path))
      : discovered;
  const deliveredPaths = new Set(delivered.map((file) => file.path));
  const excluded = discovered.filter((file) => !deliveredPaths.has(file.path));
  const options: BuildSystemPromptOptions = {
    ...source,
    cwd: source.cwd || root,
    contextFiles: delivered,
  };
  return {
    options,
    systemPrompt:
      scope === "project" ? removeContextFiles(currentSystemPrompt, excluded) : currentSystemPrompt,
    discoveredContextPaths: discovered.map((file) => file.path),
    deliveredContextPaths: delivered.map((file) => file.path),
    excludedContextPaths: excluded.map((file) => file.path),
  };
}
