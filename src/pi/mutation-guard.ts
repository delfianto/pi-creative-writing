import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import { ledgerPathFor, loadSpec } from "../workflow/spec.js";

export interface MutationDecision {
  block: boolean;
  reason?: string;
}

function resolveToolPath(root: string, input: Record<string, unknown>): string | null {
  const value = input.path ?? input.file_path;
  if (typeof value !== "string" || !value.trim()) return null;
  return path.resolve(root, value);
}

async function isSealedSpec(pathname: string): Promise<boolean> {
  if (!pathname.endsWith("-Spec.md")) return false;
  try {
    const source = await readFile(pathname, "utf8");
    const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/i)?.[1] ?? "";
    return /^status:\s*sealed\s*$/im.test(frontmatter) && /^sealed:\s*\S+/im.test(frontmatter);
  } catch {
    return false;
  }
}

export async function guardWriterMutation(
  root: string,
  toolName: string,
  input: Record<string, unknown>,
): Promise<MutationDecision> {
  if (toolName !== "write" && toolName !== "edit") return { block: false };
  const target = resolveToolPath(root, input);
  if (!target) return { block: false };
  if (await isSealedSpec(target))
    return {
      block: true,
      reason: "Sealed story specs are immutable. Create the next revision through story-spec.",
    };
  let state;
  try {
    state = await loadSessionState(root);
  } catch {
    return { block: false };
  }
  if (!state.activeSpec) return { block: false };
  const activeSpec = path.resolve(root, state.activeSpec);
  if (target === activeSpec)
    return { block: true, reason: "The active sealed story spec is immutable." };
  if (target === ledgerPathFor(activeSpec))
    return {
      block: true,
      reason: "The active run ledger is extension-owned. Use writer_manage_active_beat.",
    };
  let spec;
  try {
    const config = await loadConfig(root);
    spec = await loadSpec(activeSpec, root, config.spec.requireSealed);
  } catch {
    return { block: false };
  }
  if (target === spec.target)
    return {
      block: true,
      reason: "The active manuscript is beat-guarded. Use writer_replace_active_beat.",
    };
  return { block: false };
}
