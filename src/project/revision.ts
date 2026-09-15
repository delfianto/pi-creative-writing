import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { storyIdentity } from "./artifacts.js";
import { loadSessionState, saveSessionState } from "./session.js";
import {
  loadLedger,
  loadLedgerBeatCheckpoint,
  loadSpec,
  loadSpecAcceptanceCriteria,
  loadSpecBeatContracts,
  ledgerPathFor,
} from "../workflow/spec.js";

interface RevisionName {
  stem: string;
  version: number;
}

export interface RevisionRequest {
  path: string;
  baseSpec: string;
  affectedBeats: number[];
  contractChanged: boolean;
  instruction: string;
}

function revisionName(pathname: string): RevisionName {
  const identity = storyIdentity(pathname);
  if (identity) return { stem: identity.chapter, version: identity.version };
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

export function revisionPathFor(specPath: string): string {
  if (storyIdentity(specPath)) return specPath;
  if (!specPath.endsWith("-Spec.md"))
    throw new Error(`Expected a story spec ending in -Spec.md: ${specPath}`);
  return specPath.replace(/-Spec\.md$/, "-Rev.md");
}

export async function loadRevisionRequest(
  root: string,
  revisionPath: string,
): Promise<RevisionRequest> {
  const relative =
    path.isAbsolute(revisionPath) || path.win32.isAbsolute(revisionPath)
      ? path.relative(root, revisionPath)
      : revisionPath;
  const resolved = containedPath(root, relative);
  const numbered = storyIdentity(resolved);
  if (!numbered && !resolved.endsWith("-Rev.md"))
    throw new Error(`Expected a revision request ending in -Rev.md: ${revisionPath}`);
  const source = await readFile(resolved, "utf8");
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error(`${path.relative(root, resolved)} needs YAML frontmatter.`);
  const data = parse(match[1]);
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error(`${path.relative(root, resolved)} frontmatter must be a mapping.`);
  const fields = data as Record<string, unknown>;
  if (fields.status !== "sealed" || typeof fields.sealed !== "string" || !fields.sealed.trim())
    throw new Error(`${path.relative(root, resolved)} must be sealed before activation.`);
  if (
    typeof fields.base_spec !== "string" ||
    (!numbered && path.basename(fields.base_spec) !== fields.base_spec)
  )
    throw new Error(`${path.relative(root, resolved)} base_spec must name an adjacent -Spec.md.`);
  const affected = fields.affected_beats;
  if (
    !Array.isArray(affected) ||
    !affected.length ||
    affected.some((beat) => !Number.isSafeInteger(beat) || Number(beat) < 1)
  )
    throw new Error(`${path.relative(root, resolved)} affected_beats must be positive integers.`);
  const affectedBeats = affected.map(Number);
  if (new Set(affectedBeats).size !== affectedBeats.length)
    throw new Error(`${path.relative(root, resolved)} affected_beats cannot contain duplicates.`);
  if (typeof fields.contract_changed !== "boolean")
    throw new Error(`${path.relative(root, resolved)} contract_changed must be true or false.`);
  const instruction = source.slice(match[0].length).trim();
  if (!instruction)
    throw new Error(`${path.relative(root, resolved)} must describe the requested revision.`);
  return {
    path: resolved,
    baseSpec: numbered
      ? containedPath(root, fields.base_spec)
      : path.resolve(path.dirname(resolved), fields.base_spec),
    affectedBeats: [...affectedBeats].sort((left, right) => left - right),
    contractChanged: fields.contract_changed,
    instruction,
  };
}

export async function activateNextRevision(root: string, candidate: string): Promise<string> {
  const state = await loadSessionState(root);
  if (state.correction || state.polish)
    throw new Error("Finish the open correction or polish before activating a revision.");
  if (!state.activeSpec) throw new Error("No active spec exists to revise.");
  const currentPath = containedPath(root, state.activeSpec);
  const candidatePath = containedPath(root, candidate);
  const current = revisionName(currentPath);
  const next = revisionName(candidatePath);
  const currentIdentity = storyIdentity(currentPath);
  const nextIdentity = storyIdentity(candidatePath);
  const sameFamily =
    currentIdentity && nextIdentity
      ? path.dirname(path.dirname(candidatePath)) === path.dirname(path.dirname(currentPath)) &&
        path.basename(path.dirname(candidatePath)) === nextIdentity.identity &&
        path.basename(path.dirname(currentPath)) === currentIdentity.identity
      : !currentIdentity &&
        !nextIdentity &&
        path.dirname(candidatePath) === path.dirname(currentPath);
  if (!sameFamily || next.stem !== current.stem)
    throw new Error("A revision must remain beside the active spec and use the same chapter name.");
  if (next.version !== current.version + 1)
    throw new Error(`Expected revision v${current.version + 1}, received v${next.version}.`);
  const [currentSpec, spec, revision, currentContracts, candidateContracts, currentLedger] =
    await Promise.all([
      loadSpec(currentPath, root, true),
      loadSpec(candidatePath, root, true),
      loadRevisionRequest(root, revisionPathFor(candidatePath)),
      loadSpecBeatContracts(currentPath),
      loadSpecBeatContracts(candidatePath),
      loadLedger(ledgerPathFor(currentPath)),
    ]);
  if (spec.target !== currentSpec.target)
    throw new Error("A correction revision must retain the active spec's manuscript target.");
  if (nextIdentity && !revision.contractChanged)
    throw new Error("Unchanged contracts use a same-version correction, not a new revision.");
  if (revision.baseSpec !== currentPath)
    throw new Error("The revision request must name the currently active spec as base_spec.");
  if (candidateContracts.length !== currentContracts.length)
    throw new Error("A focused correction revision must retain the existing beat count.");
  if (currentLedger.states.length !== currentContracts.length)
    throw new Error("The base run ledger must contain every base spec beat.");
  const affected = new Set(revision.affectedBeats.map((beat) => beat - 1));
  if ([...affected].some((beat) => beat >= candidateContracts.length))
    throw new Error("The revision request names an affected beat outside the materialized spec.");
  for (let index = 0; index < candidateContracts.length; index += 1) {
    if (
      (!revision.contractChanged || !affected.has(index)) &&
      candidateContracts[index] !== currentContracts[index]
    )
      throw new Error(`Unchanged Beat ${index + 1} must match the base spec exactly.`);
  }
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.states.length !== candidateContracts.length)
    throw new Error("The correction run ledger must contain every materialized spec beat.");
  for (let index = 0; index < ledger.states.length; index += 1) {
    const isAffected = affected.has(index);
    const inherited = !isAffected && currentLedger.states[index] === "passed";
    const expected = inherited ? "passed" : "pending";
    if (ledger.states[index] !== expected)
      throw new Error(`Beat ${index + 1} must be ${expected} in the selective correction ledger.`);
    const [sealedCriteria, checkpoint, baseCheckpoint] = await Promise.all([
      loadSpecAcceptanceCriteria(spec.path, index),
      loadLedgerBeatCheckpoint(ledger.path, index),
      inherited ? loadLedgerBeatCheckpoint(currentLedger.path, index) : undefined,
    ]);
    if (
      sealedCriteria.length !== checkpoint.criteria.length ||
      sealedCriteria.some(
        (criterion, criterionIndex) => criterion !== checkpoint.criteria[criterionIndex],
      )
    )
      throw new Error(`Beat ${index + 1} acceptance criteria must match the materialized spec.`);
    if (inherited && (!checkpoint.passingValidation || !checkpoint.completeEvidence))
      throw new Error(
        `Inherited Beat ${index + 1} needs passing validation and complete acceptance evidence.`,
      );
    if (inherited && checkpoint.source !== baseCheckpoint?.source)
      throw new Error(`Inherited Beat ${index + 1} must copy its base ledger checkpoint exactly.`);
  }
  const relative = path.relative(root, spec.path);
  await saveSessionState(root, {
    ...state,
    activeSpec: relative,
    mode: "rewrite",
    executionScope: undefined,
    polish: undefined,
  });
  return relative;
}
