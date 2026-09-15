import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { artifactPath, storyIdentity } from "../project/artifacts.js";
import { NoActiveSpecError, UnsealedSpecError, WriterError } from "../shared/errors.js";
import {
  assertActiveBeat,
  type BeatState,
  activeBeatIndex,
  transitionBeat,
} from "./state-machine.js";

export interface StorySpec {
  path: string;
  target: string;
  sealed: boolean;
}
export interface RunLedger {
  path: string;
  states: BeatState[];
  activeBeat: number | null;
  runStatus: RunStatus | null;
}

export type RunStatus = "pending" | "executing" | "reviewing" | "complete" | "blocked";

const runStatuses = new Set<RunStatus>([
  "pending",
  "executing",
  "reviewing",
  "complete",
  "blocked",
]);

export interface LedgerBeatCheckpoint {
  criteria: string[];
  passingValidation: boolean;
  completeEvidence: boolean;
  source: string;
}

function frontmatter(markdown: string): Record<string, unknown> {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) throw new WriterError("Expected YAML frontmatter.");
  const value = parse(match[1]);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WriterError("Frontmatter must be a mapping.");
  return value as Record<string, unknown>;
}

export async function loadSpec(
  specPath: string,
  root: string,
  requireSealed: boolean,
): Promise<StorySpec> {
  const projectRoot = path.resolve(root);
  const resolvedSpec = path.resolve(specPath);
  const relativeSpec = path.relative(projectRoot, resolvedSpec);
  if (
    relativeSpec === ".." ||
    relativeSpec.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeSpec)
  )
    throw new WriterError("Story spec path must stay within the project directory.");
  specPath = resolvedSpec;
  const source = await readFile(specPath, "utf8");
  const data = frontmatter(source);
  const sealed = data.status === "sealed" && typeof data.sealed === "string";
  if (requireSealed && !sealed)
    throw new UnsealedSpecError(`${path.relative(root, specPath)} is not sealed.`);
  if (typeof data.target !== "string")
    throw new WriterError(`${path.relative(root, specPath)} must declare a string target.`);
  const target = data.target.trim();
  if (!target || path.isAbsolute(target) || path.win32.isAbsolute(target))
    throw new WriterError(`${path.relative(root, specPath)} target must be project-relative.`);
  const resolvedTarget = path.resolve(projectRoot, target);
  const relativeTarget = path.relative(projectRoot, resolvedTarget);
  if (
    relativeTarget === ".." ||
    relativeTarget.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeTarget)
  )
    throw new WriterError(`${path.relative(root, specPath)} target must stay within the project.`);
  return { path: specPath, target: resolvedTarget, sealed };
}

/**
 * Approximate word target closing a beat heading, e.g. `(~600 words)`. Only the `~` and the whole
 * number are the contract: the label after the number may be in any language or omitted
 * (`(~600)`, `(~500 kata)`, `(~600字)`), and the number may use 3-digit group separators
 * (`1,200`, `1.200`, `1 200`, `1'200`). Decimals or stray digits after the number are rejected
 * rather than silently truncated.
 */
const beatWordTarget =
  /\(\s*[~～〜≈]\s*(\d{1,3}(?:[ .,'\u00A0\u202F\u2009]\d{3})+|\d+)(?!\d)(?![ .,'\u00A0\u202F\u2009]\d)[^)\r\n]*\)\s*$/;

export async function loadBeatTargetWords(specPath: string, beatIndex: number): Promise<number> {
  const source = await readFile(specPath, "utf8");
  const number = beatIndex + 1;
  const match = source.match(new RegExp(`^### Beat ${number}:.*?${beatWordTarget.source}`, "mi"));
  if (!match)
    throw new WriterError(
      `Cannot find a "### Beat ${number}: … (~X words)" heading in ${specPath}. ` +
        `The heading must end with an approximate whole-number word target such as ` +
        `"(~600 words)", "(~600)", or "(~500 kata)"; the label after the number is optional.`,
    );
  return Number(match[1].replace(/\D/g, ""));
}

export async function loadLedger(ledgerPath: string): Promise<RunLedger> {
  const source = await readFile(ledgerPath, "utf8");
  const data = frontmatter(source);
  const states = ledgerStates(source, ledgerPath);
  const status = data.status;
  if (status !== undefined && (typeof status !== "string" || !runStatuses.has(status as RunStatus)))
    throw new WriterError(`${ledgerPath} has an invalid run status.`);
  return {
    path: ledgerPath,
    states,
    activeBeat: activeBeatIndex(states),
    runStatus: (status as RunStatus | undefined) ?? null,
  };
}

function ledgerStates(source: string, ledgerPath: string): BeatState[] {
  frontmatter(source);
  const states = [
    ...source.matchAll(/^\s*- Status:\s*(pending|drafting|validating|passed|blocked)\s*$/gim),
  ].map((match) => match[1] as BeatState);
  if (!states.length) throw new WriterError(`${ledgerPath} has no beat statuses.`);
  return states;
}

/** Persist one legal state transition without touching any other ledger content. */
export async function transitionLedgerBeat(
  ledgerPath: string,
  beatIndex: number,
  target: BeatState,
): Promise<RunLedger> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  transitionBeat(states[beatIndex], target);
  const matches = [
    ...source.matchAll(/^(\s*- Status:\s*)(pending|drafting|validating|passed|blocked)(\s*)$/gim),
  ];
  const match = matches[beatIndex];
  if (!match || match.index === undefined)
    throw new WriterError(`Cannot locate Beat ${beatIndex + 1} status in ${ledgerPath}.`);
  const stateOffset = match.index + match[1].length;
  const updated = `${source.slice(0, stateOffset)}${target}${source.slice(stateOffset + match[2].length)}`;
  await writeFile(ledgerPath, updated, "utf8");
  const updatedStates = [...states];
  updatedStates[beatIndex] = target;
  return {
    path: ledgerPath,
    states: updatedStates,
    activeBeat: activeBeatIndex(updatedStates),
    runStatus: (frontmatter(updated).status as RunStatus | undefined) ?? null,
  };
}

export async function loadSpecAcceptanceCriteria(
  specPath: string,
  beatIndex: number,
): Promise<string[]> {
  const source = await readFile(specPath, "utf8");
  return acceptanceCriteria(locateSpecBeatBlock(source, specPath, beatIndex), specPath, beatIndex);
}

/**
 * The sealed criteria remain the contract and must lead the execution checklist unchanged.
 * A ledger may append stricter, run-local checks, which become evidence-gated like every other
 * acceptance item without changing the sealed spec.
 */
export function ledgerAcceptanceCoversSpec(sealed: string[], ledger: string[]): boolean {
  return (
    ledger.length >= sealed.length &&
    sealed.every((criterion, index) => criterion === ledger[index])
  );
}

/** Load complete materialized beat contracts for revision inheritance checks. */
export async function loadSpecBeatContracts(specPath: string): Promise<string[]> {
  const source = await readFile(specPath, "utf8");
  const headings = [...source.matchAll(/^### Beat (\d+):.*$/gim)];
  if (!headings.length) throw new WriterError(`${specPath} has no beat contracts.`);
  return headings.map((heading, index) => {
    const number = Number(heading[1]);
    if (number !== index + 1)
      throw new WriterError(`${specPath} must number beat contracts sequentially from Beat 1.`);
    const start = heading.index ?? 0;
    const end = headings[index + 1]?.index ?? source.length;
    return source.slice(start, end).trim().replace(/\r\n?/g, "\n");
  });
}

/** Inspect an inherited ledger checkpoint without making it the active transaction. */
export async function loadLedgerBeatCheckpoint(
  ledgerPath: string,
  beatIndex: number,
): Promise<LedgerBeatCheckpoint> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  if (beatIndex < 0 || beatIndex >= states.length)
    throw new WriterError(`Cannot find Beat ${beatIndex + 1} in ${ledgerPath}.`);
  const { beatBlock } = locateBeatBlock(source, ledgerPath, beatIndex);
  const criteria = acceptanceCriteria(beatBlock, ledgerPath, beatIndex);
  const checked = [...beatBlock.matchAll(/^- \[x\] (.+?)\s*$/gim)];
  const evidence = [...beatBlock.matchAll(/^\s+- Evidence:\s*(\S.*)\s*$/gim)];
  return {
    criteria,
    passingValidation: /^### Validation\s*$[\s\S]*?^- Result: pass\s*$/im.test(beatBlock),
    completeEvidence: checked.length === criteria.length && evidence.length >= criteria.length,
    source: beatBlock.trim().replace(/\r\n?/g, "\n"),
  };
}

export async function loadLedgerAcceptanceCriteria(
  ledgerPath: string,
  beatIndex: number,
): Promise<string[]> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  if (states[beatIndex] !== "validating")
    throw new WriterError(
      `Beat ${beatIndex + 1} must be validating before acceptance can be recorded.`,
    );
  return acceptanceCriteria(
    locateBeatBlock(source, ledgerPath, beatIndex).beatBlock,
    ledgerPath,
    beatIndex,
  );
}

export async function recordCriterionEvidence(
  ledgerPath: string,
  beatIndex: number,
  criterionIndex: number,
  evidence: string,
): Promise<void> {
  if (!evidence.trim()) throw new WriterError("Acceptance evidence cannot be empty.");
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  if (states[beatIndex] !== "validating")
    throw new WriterError(
      `Beat ${beatIndex + 1} must be validating before acceptance can be recorded.`,
    );
  const { afterHeading, beatBlock } = locateBeatBlock(source, ledgerPath, beatIndex);
  const matches = [...beatBlock.matchAll(/^- \[([ x])\] ([^\r\n]+?)[ \t]*$/gim)];
  const match = matches[criterionIndex];
  if (!match || match.index === undefined)
    throw new WriterError(
      `Beat ${beatIndex + 1} has no acceptance criterion ${criterionIndex + 1}.`,
    );
  if (match[1] === "x")
    throw new WriterError(
      `Beat ${beatIndex + 1} acceptance criterion ${criterionIndex + 1} already has evidence.`,
    );
  const start = afterHeading + match.index;
  const replacement = `- [x] ${match[2].trim()}\n  - Evidence: ${evidence.replace(/\s+/g, " ").trim()}`;
  const updated = `${source.slice(0, start)}${replacement}${source.slice(start + match[0].length)}`;
  await writeFile(ledgerPath, updated, "utf8");
}

export async function allAcceptanceCriteriaMet(
  ledgerPath: string,
  beatIndex: number,
): Promise<boolean> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  const criteria = acceptanceCriteria(
    locateBeatBlock(source, ledgerPath, beatIndex).beatBlock,
    ledgerPath,
    beatIndex,
  );
  const checked = [
    ...locateBeatBlock(source, ledgerPath, beatIndex).beatBlock.matchAll(/^\s*- \[x\] .+$/gim),
  ];
  return criteria.length > 0 && checked.length === criteria.length;
}

export interface ValidationRecord {
  ok: boolean;
  status: string;
  word_count: number;
  target_words: number;
  warnings: string[];
  errors: string[];
}

const validationSection =
  /^### Validation[ \t]*\r?\n(?:\r?\n)?- Result:[^\r\n]*\r?\n- Word Count:[^\r\n]*(?:\r?\n- Warnings:[^\r\n]*)?(?:\r?\n- Errors:[^\r\n]*)?\r?\n?/im;

export async function recordBeatValidation(
  ledgerPath: string,
  beatIndex: number,
  result: ValidationRecord,
): Promise<void> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  if (states[beatIndex] !== "validating")
    throw new WriterError(
      `Beat ${beatIndex + 1} must be validating before validation can be recorded.`,
    );
  const { afterHeading, beatBlock } = locateBeatBlock(source, ledgerPath, beatIndex);
  const lines = [
    "### Validation",
    "",
    `- Result: ${result.ok ? "pass" : "fail"}`,
    `- Word Count: ${result.word_count} / ~${result.target_words}`,
  ];
  if (result.warnings.length) lines.push(`- Warnings: ${result.warnings.join(" | ")}`);
  if (result.errors.length) lines.push(`- Errors: ${result.errors.join(" | ")}`);
  const section = `${lines.join("\n")}\n\n`;
  const existing = validationSection.exec(beatBlock);
  const updated =
    existing && existing.index !== undefined
      ? `${source.slice(0, afterHeading + existing.index)}${section}${source.slice(afterHeading + existing.index + existing[0].length)}`
      : `${source.slice(0, afterHeading)}\n${section}${source.slice(afterHeading)}`;
  await writeFile(ledgerPath, updated, "utf8");
}

export async function hasPassingValidation(
  ledgerPath: string,
  beatIndex: number,
): Promise<boolean> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  const { beatBlock } = locateBeatBlock(source, ledgerPath, beatIndex);
  return /^### Validation\s*$[\s\S]*?^- Result: pass\s*$/im.test(beatBlock);
}

export async function invalidateBeatVerification(
  ledgerPath: string,
  beatIndex: number,
): Promise<void> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  assertActiveBeat(states, beatIndex);
  if (states[beatIndex] !== "validating" && states[beatIndex] !== "blocked")
    throw new WriterError(
      `Beat ${beatIndex + 1} must be validating or blocked before verification is invalidated.`,
    );
  const { afterHeading, boundary, beatBlock } = locateBeatBlock(source, ledgerPath, beatIndex);
  const withoutValidation = beatBlock.replace(validationSection, "");
  const withoutEvidence = withoutValidation
    .replace(/^- \[x\] (.+?)\s*\r?\n[ \t]+- Evidence:.*(?:\r?\n|$)/gim, "- [ ] $1\n")
    .replace(/^- \[x\] /gim, "- [ ] ");
  await writeFile(
    ledgerPath,
    `${source.slice(0, afterHeading)}${withoutEvidence}${source.slice(boundary)}`,
    "utf8",
  );
}

/** Return a run ledger to its pre-execution state without changing its copied contract text. */
export async function resetRunLedger(ledgerPath: string, now = new Date()): Promise<RunLedger> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  const timestamp = now.toISOString();
  let updated = source
    .replace(/^## Polish Log\s*$[\s\S]*$/im, "")
    .replace(/^(status:\s*)(pending|executing|reviewing|complete|blocked)\s*$/im, "$1pending")
    .replace(/^(active_beat:\s*).+$/im, (_match, prefix: string) => `${prefix}1`)
    .replace(/^(started:\s*).+$/im, `$1${timestamp}`)
    .replace(/^(updated:\s*).+$/im, `$1${timestamp}`)
    .replace(
      /^(\s*- Status:\s*)(pending|drafting|validating|passed|blocked)(\s*)$/gim,
      "$1pending$3",
    )
    .replace(/^(\s*- Actual Words:\s*).+$/gim, (_match, prefix: string) => `${prefix}0`)
    .replace(/^(\s*- )\[x\](\s+)/gim, "$1[ ]$2")
    .replace(/^\s+- Evidence:.*(?:\r?\n|$)/gim, "")
    .replace(new RegExp(validationSection.source, "gim"), "");
  for (const heading of ["Evidence", "Notes"]) {
    updated = updated.replace(
      new RegExp(
        `(^### ${heading}[ \\t]*\\r?\\n)(?:\\r?\\n)?[\\s\\S]*?(?=^#{2,3} |$(?![\\s\\S]))`,
        "gim",
      ),
      "",
    );
  }
  await writeFile(ledgerPath, updated, "utf8");
  const reset = await loadLedger(ledgerPath);
  if (reset.states.length !== states.length || reset.states.some((state) => state !== "pending"))
    throw new WriterError(`Failed to reset every beat in ${ledgerPath}.`);
  return reset;
}

function locateBeatBlock(
  source: string,
  ledgerPath: string,
  beatIndex: number,
): { number: number; afterHeading: number; boundary: number; beatBlock: string } {
  const number = beatIndex + 1;
  const heading = new RegExp(`^## Beat ${number}:.*$`, "mi").exec(source);
  if (!heading || heading.index === undefined)
    throw new WriterError(`Cannot find Beat ${number} in ${ledgerPath}.`);
  const afterHeading = heading.index + heading[0].length;
  const followingSection = /^## (?:Beat \d+:|Final Verification|Polish Log)\s*.*$/gim;
  followingSection.lastIndex = afterHeading;
  const boundary = followingSection.exec(source)?.index ?? source.length;
  return { number, afterHeading, boundary, beatBlock: source.slice(afterHeading, boundary) };
}

/** Explicit correction attempt; ordinary state-machine transitions remain forward-only. */
export async function reopenLedgerBeat(ledgerPath: string, beatIndex: number): Promise<void> {
  const source = await readFile(ledgerPath, "utf8");
  const states = ledgerStates(source, ledgerPath);
  if (
    states[beatIndex] !== "passed" ||
    states.slice(0, beatIndex).some((state) => state !== "passed")
  )
    throw new WriterError(
      "Only a passed beat before the first unfinished beat can open a correction.",
    );
  const { afterHeading, boundary, beatBlock } = locateBeatBlock(source, ledgerPath, beatIndex);
  const updated = beatBlock.replace(/(- Status:\s*)passed/i, "$1validating");
  await writeFile(
    ledgerPath,
    `${source.slice(0, afterHeading)}${updated}${source.slice(boundary)}`,
    "utf8",
  );
  await invalidateBeatVerification(ledgerPath, beatIndex);
}

function acceptanceCriteria(block: string, source: string, beatIndex: number): string[] {
  const heading = /^(?:\*\*Acceptance Criteria:\*\*|### Acceptance)\s*$/im.exec(block);
  if (!heading || heading.index === undefined)
    throw new WriterError(`Beat ${beatIndex + 1} has no Acceptance Criteria section in ${source}.`);
  const followingHeading = /^#{1,4} /gim;
  followingHeading.lastIndex = heading.index + heading[0].length;
  const section = block.slice(
    heading.index + heading[0].length,
    followingHeading.exec(block)?.index ?? block.length,
  );
  const criteria = [...section.matchAll(/^- (?:\[[ x]\] )?(.+?)\s*$/gim)].map((match) =>
    match[1].trim(),
  );
  if (!criteria.length)
    throw new WriterError(`Beat ${beatIndex + 1} has no acceptance criteria in ${source}.`);
  return criteria;
}

function locateSpecBeatBlock(source: string, specPath: string, beatIndex: number): string {
  const number = beatIndex + 1;
  const heading = new RegExp(`^### Beat ${number}:.*$`, "im").exec(source);
  if (!heading || heading.index === undefined)
    throw new WriterError(`Cannot find Beat ${number} in ${specPath}.`);
  const next = /^### Beat \d+:/gim;
  next.lastIndex = heading.index + heading[0].length;
  return source.slice(heading.index + heading[0].length, next.exec(source)?.index ?? source.length);
}

export function ledgerPathFor(specPath: string): string {
  if (!storyIdentity(specPath))
    throw new NoActiveSpecError(
      `Expected a numbered story-spec filename ending in -10-Spec.md: ${specPath}`,
    );
  return artifactPath(specPath, "exec");
}
