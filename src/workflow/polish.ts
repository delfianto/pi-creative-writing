import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig, type WriterConfig } from "../project/config.js";
import {
  loadSessionState,
  saveSessionState,
  type WriterPolishCandidate,
  type WriterPolishEdit,
  type WriterPolishState,
  type WriterSessionState,
} from "../project/session.js";
import { loadWorkspace } from "../project/workspace.js";
import {
  refreshPolishedContinuityDigests,
  type ContinuityDigestSync,
} from "../timeline/continuity.js";
import { digestText } from "../timeline/model.js";
import {
  beatCalloutGrammar,
  containsBeatMarker,
  findBeatSpans,
  type BeatCalloutGrammar,
  type BeatSpan,
} from "./markers.js";
import {
  loadBeatTargetWords,
  loadLedger,
  loadLedgerBeatCheckpoint,
  loadSpec,
  loadSpecAcceptanceCriteria,
  ledgerPathFor,
  type RunLedger,
  type StorySpec,
} from "./spec.js";
import { validateBeat, type BeatValidationResult } from "./validation.js";
import { openCorrection, recordCorrectionWrite } from "./correction.js";
import { recordBeatValidation } from "./spec.js";

export interface PolishTransaction {
  root: string;
  config: WriterConfig;
  state: WriterSessionState;
  polish: WriterPolishState;
  spec: StorySpec;
  ledger: RunLedger;
  source: string;
  span: BeatSpan;
}

export interface PolishResult {
  id: string;
  beat: number;
  validation: BeatValidationResult;
  continuity: ContinuityDigestSync;
}

async function atomicWrite(pathname: string, content: string): Promise<void> {
  await mkdir(path.dirname(pathname), { recursive: true });
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temporary, content, "utf8");
    await rename(temporary, pathname);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function normalizedEdits(edits: WriterPolishEdit[]): WriterPolishEdit[] {
  if (!edits.length) throw new Error("A polish requires at least one exact replacement.");
  return edits.map((edit, index) => {
    if (!edit.oldText) throw new Error(`Polish edit ${index + 1} needs non-empty old_text.`);
    if (edit.oldText === edit.newText)
      throw new Error(`Polish edit ${index + 1} does not change the manuscript.`);
    if (containsBeatMarker(edit.oldText) || containsBeatMarker(edit.newText))
      throw new Error("A polish cannot add, remove, or change a beat callout.");
    return { oldText: edit.oldText, newText: edit.newText };
  });
}

function polishedSource(
  source: string,
  beat: number,
  edits: WriterPolishEdit[],
  grammar: BeatCalloutGrammar,
): string {
  const span = findBeatSpans(source, grammar).get(beat);
  if (!span) throw new Error(`The manuscript has no canonical Beat ${beat} span.`);
  if (edits.length > 12) throw new Error("A polish is limited to 12 localized replacements.");
  const changedChars = edits.reduce(
    (total, edit) => total + Math.max(edit.oldText.length, edit.newText.length),
    0,
  );
  const replacementLimit = Math.max(120, Math.floor(span.prose.length * 0.35));
  if (changedChars > replacementLimit)
    throw new Error(
      "The requested changes are too broad for polish; use /writer beat edit for a same-version repair or contract revision.",
    );
  const replacements = edits.map((edit, index) => {
    const found = source.indexOf(edit.oldText, span.contentStart);
    if (found < span.contentStart || found + edit.oldText.length > span.end)
      throw new Error(`Polish edit ${index + 1} old_text was not found inside the selected beat.`);
    const duplicate = source.indexOf(edit.oldText, found + 1);
    if (duplicate >= span.contentStart && duplicate + edit.oldText.length <= span.end)
      throw new Error(`Polish edit ${index + 1} old_text is ambiguous inside the selected beat.`);
    return { start: found, end: found + edit.oldText.length, text: edit.newText };
  });
  replacements.sort((left, right) => left.start - right.start);
  if (replacements.some((item, index) => index > 0 && item.start < replacements[index - 1].end))
    throw new Error("Polish edits cannot overlap.");
  let candidate = source;
  for (const replacement of [...replacements].reverse())
    candidate = `${candidate.slice(0, replacement.start)}${replacement.text}${candidate.slice(replacement.end)}`;
  const before = findBeatSpans(source, grammar);
  const after = findBeatSpans(candidate, grammar);
  if (
    before.size !== after.size ||
    [...before.keys()].some((beat) => !after.has(beat)) ||
    !after.get(beat)?.prose.trim()
  )
    throw new Error("A polish must preserve every canonical beat and non-empty selected prose.");
  for (const [number, original] of before) {
    const updated = after.get(number)!;
    if (number === beat) {
      if (original.callout !== updated.callout)
        throw new Error("A polish cannot change the selected beat callout.");
    } else if (original.callout !== updated.callout || original.prose !== updated.prose) {
      throw new Error(`A polish cannot change Beat ${number} outside the selected span.`);
    }
  }
  return candidate;
}

async function validateCandidate(
  transaction: PolishTransaction,
  candidate: string,
): Promise<BeatValidationResult> {
  const targetWords = await loadBeatTargetWords(transaction.spec.path, transaction.polish.beat - 1);
  const temporary = path.join(
    path.dirname(transaction.spec.target),
    `.${path.basename(transaction.spec.target)}.${process.pid}.${Date.now()}.polish.md`,
  );
  await writeFile(temporary, candidate, "utf8");
  const grammar = beatCalloutGrammar(transaction.config);
  try {
    return await validateBeat({
      root: transaction.root,
      validator: transaction.config.spec.validator,
      target: temporary,
      beatIndex: transaction.polish.beat - 1,
      targetWords,
      existingBeats: findBeatSpans(candidate, grammar).size,
      grammar,
    });
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

function recordPayload(polish: WriterPolishState, candidate: WriterPolishCandidate): string {
  return JSON.stringify(
    {
      instruction: polish.instruction,
      summary: candidate.summary,
      edits: candidate.edits.map((edit) => ({
        old_text: edit.oldText,
        new_text: edit.newText,
      })),
    },
    null,
    2,
  );
}

function appendPolishRecord(
  source: string,
  polish: WriterPolishState,
  candidate: WriterPolishCandidate,
  continuity: ContinuityDigestSync,
): string {
  if (source.includes(`- ID: ${candidate.id}`)) return source;
  const payload = recordPayload(polish, candidate);
  const longestFence = Math.max(0, ...[...payload.matchAll(/~+/g)].map((match) => match[0].length));
  const fence = "~".repeat(Math.max(3, longestFence + 1));
  const heading = /^## Polish Log\s*$/m.test(source) ? "" : "## Polish Log\n\n";
  const record = [
    `### ${candidate.id}`,
    "",
    `- ID: ${candidate.id}`,
    `- Applied: ${new Date().toISOString()}`,
    `- Beat: ${polish.beat}`,
    `- Before Digest: ${polish.sourceDigest}`,
    `- After Digest: ${candidate.afterDigest}`,
    `- Mechanical Validation: ${candidate.validation.status}`,
    `- Word Count: ${candidate.validation.word_count} / ~${candidate.validation.target_words}`,
    `- Continuity Digest: ${continuity}`,
    `- Contract: unchanged (${path.basename(polish.spec)})`,
    "",
    `${fence}json`,
    payload,
    fence,
    "",
  ].join("\n");
  return `${source.trimEnd()}\n\n${heading}${record}`;
}

export async function openPolishTransaction(
  root: string,
  beat: number,
  instruction: string,
  now = new Date(),
): Promise<WriterPolishState> {
  if (!instruction.trim()) throw new Error("A polish instruction cannot be empty.");
  const [config, state] = await Promise.all([loadConfig(root), loadSessionState(root)]);
  await loadWorkspace(root, config);
  if (!state.activeSpec) throw new Error("No active spec. Use /writer spec first.");
  if (state.correction) throw new Error("Finish the open correction before opening polish.");
  if (state.polish)
    throw new Error("A polish is already open. Apply it or use /writer polish cancel.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.activeBeat !== null)
    throw new Error("Polish is available only after every beat has passed.");
  if (!Number.isSafeInteger(beat) || beat < 1 || beat > ledger.states.length)
    throw new Error(`Spec has no Beat ${beat}.`);
  const [criteria, checkpoint] = await Promise.all([
    loadSpecAcceptanceCriteria(spec.path, beat - 1),
    loadLedgerBeatCheckpoint(ledger.path, beat - 1),
  ]);
  if (
    !checkpoint.passingValidation ||
    !checkpoint.completeEvidence ||
    criteria.length !== checkpoint.criteria.length ||
    criteria.some((criterion, index) => criterion !== checkpoint.criteria[index])
  )
    throw new Error(`Beat ${beat} does not have a complete verified checkpoint to polish.`);
  const source = await readFile(spec.target, "utf8");
  if (!findBeatSpans(source, beatCalloutGrammar(config)).has(beat))
    throw new Error(`The manuscript has no canonical Beat ${beat} span.`);
  const polish: WriterPolishState = {
    spec: path.relative(root, spec.path),
    beat,
    instruction: instruction.trim(),
    sourceDigest: digestText(source),
    openedAt: now.toISOString(),
  };
  await saveSessionState(root, { ...state, executionScope: undefined, polish });
  return polish;
}

export async function cancelPolishTransaction(root: string): Promise<boolean> {
  const state = await loadSessionState(root);
  if (!state.polish) return false;
  await saveSessionState(root, { ...state, polish: undefined });
  return true;
}

export async function loadPolishTransaction(root: string): Promise<PolishTransaction> {
  const [config, state] = await Promise.all([loadConfig(root), loadSessionState(root)]);
  await loadWorkspace(root, config);
  if (!state.activeSpec || !state.polish) throw new Error("No polish transaction is open.");
  if (state.activeSpec !== state.polish.spec)
    throw new Error("The active spec changed after the polish transaction opened.");
  const spec = await loadSpec(
    path.resolve(root, state.activeSpec),
    root,
    config.spec.requireSealed,
  );
  const ledger = await loadLedger(ledgerPathFor(spec.path));
  if (ledger.activeBeat !== null && state.correction?.beat !== state.polish.beat)
    throw new Error("A polish cannot run while a beat transaction is active.");
  const source = await readFile(spec.target, "utf8");
  const digest = digestText(source);
  if (digest !== state.polish.sourceDigest && digest !== state.polish.candidate?.afterDigest)
    throw new Error(
      "The manuscript changed after the polish transaction opened; cancel and retry.",
    );
  const span = findBeatSpans(source, beatCalloutGrammar(config)).get(state.polish.beat);
  if (!span) throw new Error(`The manuscript has no canonical Beat ${state.polish.beat} span.`);
  return { root, config, state, polish: state.polish, spec, ledger, source, span };
}

export async function applyPolish(
  root: string,
  edits: WriterPolishEdit[],
  summary: string,
): Promise<PolishResult> {
  if (!summary.trim()) throw new Error("A polish summary cannot be empty.");
  let transaction = await loadPolishTransaction(root);
  let candidate = transaction.polish.candidate;
  const grammar = beatCalloutGrammar(transaction.config);
  if (!candidate) {
    const normalized = normalizedEdits(edits);
    const updated = polishedSource(transaction.source, transaction.polish.beat, normalized, grammar);
    const validation = await validateCandidate(transaction, updated);
    if (!validation.ok)
      throw new Error(`Polish failed mechanical validation: ${validation.errors.join(" | ")}`);
    const updatedSpan = findBeatSpans(updated, grammar).get(transaction.polish.beat)!;
    const afterDigest = digestText(updated);
    candidate = {
      id: `Polish-${digestText(`${transaction.polish.sourceDigest}\0${afterDigest}\0${transaction.polish.beat}`).slice(0, 12)}`,
      summary: summary.trim(),
      edits: normalized,
      afterDigest,
      beforeBeatDigest: digestText(transaction.span.prose),
      afterBeatDigest: digestText(updatedSpan.prose),
      validation,
    };
    await saveSessionState(root, {
      ...transaction.state,
      polish: { ...transaction.polish, candidate },
    });
    transaction = await loadPolishTransaction(root);
  }
  if (digestText(transaction.source) === transaction.polish.sourceDigest) {
    const updated = polishedSource(
      transaction.source,
      transaction.polish.beat,
      candidate.edits,
      grammar,
    );
    if (digestText(updated) !== candidate.afterDigest)
      throw new Error("The journaled polish no longer produces its validated manuscript digest.");
    await openCorrection(root, transaction.polish.beat, transaction.polish.instruction);
    await recordCorrectionWrite(
      root,
      transaction.spec.target,
      transaction.source,
      updated,
      "prepared",
    );
    await atomicWrite(transaction.spec.target, updated);
    await recordCorrectionWrite(
      root,
      transaction.spec.target,
      transaction.source,
      updated,
      "applied",
    );
    transaction = await loadPolishTransaction(root);
  }
  const continuity = await refreshPolishedContinuityDigests({
    root,
    config: transaction.config,
    target: transaction.spec.target,
    beat: transaction.polish.beat,
    beforeSourceDigest: transaction.polish.sourceDigest,
    beforeBeatDigest: candidate.beforeBeatDigest,
    afterSourceDigest: candidate.afterDigest,
    afterBeatDigest: candidate.afterBeatDigest,
  });
  const ledgerSource = await readFile(transaction.ledger.path, "utf8");
  await atomicWrite(
    transaction.ledger.path,
    appendPolishRecord(ledgerSource, transaction.polish, candidate, continuity),
  );
  await recordBeatValidation(
    transaction.ledger.path,
    transaction.polish.beat - 1,
    candidate.validation,
  );
  await saveSessionState(root, { ...transaction.state, polish: undefined });
  return {
    id: candidate.id,
    beat: transaction.polish.beat,
    validation: candidate.validation as BeatValidationResult,
    continuity,
  };
}
