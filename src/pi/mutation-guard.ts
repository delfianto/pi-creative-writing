import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { loadConfig } from "../project/config.js";
import { loadSessionState } from "../project/session.js";
import { ledgerPathFor, loadSpec } from "../workflow/spec.js";
import { artifactPath } from "../project/artifacts.js";

export interface MutationDecision {
  block: boolean;
  reason?: string;
}

function resolveToolPath(root: string, input: Record<string, unknown>): string | null {
  const value = input.path ?? input.file_path;
  if (typeof value !== "string" || !value.trim()) return null;
  return path.resolve(root, value);
}

async function isSealedStoryArtifact(pathname: string): Promise<boolean> {
  if (!pathname.endsWith("-Spec.md") && !pathname.endsWith("-Rev.md")) return false;
  try {
    const source = await readFile(pathname, "utf8");
    const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/i)?.[1] ?? "";
    return /^status:\s*sealed\s*$/im.test(frontmatter) && /^sealed:\s*\S+/im.test(frontmatter);
  } catch {
    return false;
  }
}

interface RequestedEdit {
  oldText: string;
  newText: string;
}

function requestedEdits(input: Record<string, unknown>): RequestedEdit[] | null {
  let edits = input.edits;
  if (typeof edits === "string") {
    try {
      edits = JSON.parse(edits);
    } catch {
      return null;
    }
  }
  if (Array.isArray(edits)) {
    if (
      !edits.length ||
      edits.some(
        (edit) =>
          !edit ||
          typeof edit !== "object" ||
          typeof (edit as Record<string, unknown>).oldText !== "string" ||
          typeof (edit as Record<string, unknown>).newText !== "string",
      )
    )
      return null;
    return edits as RequestedEdit[];
  }
  return typeof input.oldText === "string" && typeof input.newText === "string"
    ? [{ oldText: input.oldText, newText: input.newText }]
    : null;
}

function normalizedText(value: string): string {
  return value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function frontmatterBody(markdown: string): string | null {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(markdown);
  if (!match) return null;
  let value: unknown;
  try {
    value = parse(match[1]);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return markdown.slice(match[0].length);
}

async function isFrontmatterOnlyEdit(
  pathname: string,
  input: Record<string, unknown>,
): Promise<boolean> {
  const edits = requestedEdits(input);
  if (!edits) return false;
  let source: string;
  try {
    source = normalizedText(await readFile(pathname, "utf8"));
  } catch {
    return false;
  }
  const originalBody = frontmatterBody(source) ?? source;
  const replacements = edits.flatMap((edit) => {
    const oldText = normalizedText(edit.oldText);
    const newText = normalizedText(edit.newText);
    if (!oldText) return [];
    const index = source.indexOf(oldText);
    if (index < 0 || source.indexOf(oldText, index + 1) >= 0) return [];
    return [{ index, end: index + oldText.length, newText }];
  });
  if (replacements.length !== edits.length) return false;
  replacements.sort((left, right) => left.index - right.index);
  if (replacements.some((item, index) => index > 0 && item.index < replacements[index - 1].end))
    return false;
  let updated = source;
  for (const replacement of [...replacements].reverse())
    updated = `${updated.slice(0, replacement.index)}${replacement.newText}${updated.slice(replacement.end)}`;
  return frontmatterBody(updated) === originalBody;
}

export async function guardWriterMutation(
  root: string,
  toolName: string,
  input: Record<string, unknown>,
): Promise<MutationDecision> {
  if (toolName !== "write" && toolName !== "edit") return { block: false };
  const target = resolveToolPath(root, input);
  if (!target) return { block: false };
  if (await isSealedStoryArtifact(target))
    return {
      block: true,
      reason:
        "Sealed story specs and revision requests are immutable. Create the next revision through story-spec.",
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
  if (target === artifactPath(activeSpec, "changes") || target === artifactPath(activeSpec, "gate"))
    return {
      block: true,
      reason:
        "Changes and quality-gate history are writer-owned. Use correction tools or writer_record_gate.",
    };
  try {
    const config = await loadConfig(root);
    spec = await loadSpec(activeSpec, root, config.spec.requireSealed);
  } catch {
    return { block: false };
  }
  if (target === spec.target) {
    if (toolName === "edit" && (await isFrontmatterOnlyEdit(target, input)))
      return { block: false };
    return {
      block: true,
      reason:
        "The active manuscript prose is beat-guarded. Use writer_replace_active_beat for prose; generic edit is allowed only when valid YAML frontmatter changes and the manuscript body remains identical.",
    };
  }
  return { block: false };
}
