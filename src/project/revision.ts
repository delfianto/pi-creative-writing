import path from "node:path";
import { loadSessionState, saveSessionState } from "./session.js";
import { loadLedger, loadSpec, ledgerPathFor } from "../workflow/spec.js";

interface RevisionName {
  stem: string;
  version: number;
}

function revisionName(pathname: string): RevisionName {
  const match = path.basename(pathname).match(/^(.+)-v(\d+)-Spec\.md$/);
  if (!match) throw new Error(`Expected a versioned story spec name: ${path.basename(pathname)}.`);
  return { stem: match[1], version: Number(match[2]) };
}

function containedPath(root: string, value: string): string {
  if (!value.trim() || path.isAbsolute(value) || path.win32.isAbsolute(value))
    throw new Error("Revision path must be project-relative.");
  const resolved = path.resolve(root, value);
  const relative = path.relative(path.resolve(root), resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new Error("Revision path must stay within the project directory.");
  return resolved;
}

export async function activateNextRevision(root: string, candidate: string): Promise<string> {
  const state = await loadSessionState(root);
  if (!state.activeSpec) throw new Error("No active spec exists to revise.");
  const currentPath = containedPath(root, state.activeSpec);
  const candidatePath = containedPath(root, candidate);
  const current = revisionName(currentPath);
  const next = revisionName(candidatePath);
  if (path.dirname(candidatePath) !== path.dirname(currentPath) || next.stem !== current.stem)
    throw new Error("A revision must remain beside the active spec and use the same chapter name.");
  if (next.version !== current.version + 1)
    throw new Error(`Expected revision v${current.version + 1}, received v${next.version}.`);
  const [currentSpec, spec] = await Promise.all([
    loadSpec(currentPath, root, true),
    loadSpec(candidatePath, root, true),
  ]);
  if (spec.target !== currentSpec.target)
    throw new Error("A correction revision must retain the active spec's manuscript target.");
  await loadLedger(ledgerPathFor(spec.path));
  const relative = path.relative(root, spec.path);
  await saveSessionState(root, {
    ...state,
    activeSpec: relative,
    mode: "rewrite",
    executionScope: undefined,
  });
  return relative;
}
